require('dotenv').config();
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const axios = require('axios');
const path = require('path');
const pino = require('pino');
const qrcode = require('qrcode-terminal');
const QRCode = require('qrcode'); // npm i qrcode  (QR as data URL for the app)
const crypto = require('crypto');
const { Client, GatewayIntentBits, Partials } = require('discord.js');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');

const app = express();
const PORT = process.env.PORT || 3000;
const ENV_PATH = path.join(__dirname, '.env');
const WA_AUTH_DIR = path.join(__dirname, 'wa_auth_info');
const IS_RENDER = Boolean(process.env.RENDER || process.env.RENDER_EXTERNAL_URL);

app.use(cors());
app.use(express.json());
// Serve ONLY the app files. (express.static(__dirname) would expose wa_auth_info/ and the source code.)
const PUBLIC_FILES = new Set(['index.html', 'style.css', 'app.js', 'manifest.json', 'legal.html']);
app.get(['/', '/:file'], (req, res, next) => {
  const f = req.params.file || 'index.html';
  if (!PUBLIC_FILES.has(f)) return next();
  res.sendFile(path.join(__dirname, f));
});
app.set('trust proxy', 1);
app.use('/api/auth', require('./auth').router);

function canWriteLocalEnv() {
  if (IS_RENDER) return false;
  try {
    fs.accessSync(__dirname, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

async function saveSecretKey(key, value) {
  if (!key || typeof value !== 'string' || !value.trim()) return;
  const cleanVal = value.trim();
  process.env[key] = cleanVal;

  if (canWriteLocalEnv()) {
    try {
      let content = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '';
      const line = `${key}=${cleanVal}`;
      const regex = new RegExp(`^${key}=.*$`, 'm');
      content = regex.test(content)
        ? content.replace(regex, line)
        : `${content.trimEnd()}\n${line}\n`;
      fs.writeFileSync(ENV_PATH, content, 'utf8');
    } catch (err) {
      console.warn(`Local .env write skipped for ${key}:`, err.message);
    }
  }

  if (mongoose.connection.readyState === 1) {
    try {
      await SecretStore.findOneAndUpdate(
        { key },
        { $set: { key, value: cleanVal } },
        { upsert: true, returnDocument: 'after' }
      );
    } catch (err) {
      console.warn(`Mongo SecretStore save failed for ${key}:`, err.message);
    }
  }
}

const secretStoreSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  value: { type: String, required: true }
}, { timestamps: true });

const SecretStore = mongoose.model('SecretStore', secretStoreSchema);

const configSchema = new mongoose.Schema({
  key: { type: String, default: 'default', unique: true },
  brand: { type: String, default: 'THUNDER.LAB' },
  systemPrompt: {
    type: String,
    default: 'You are OMNI AI by THUNDER.LAB. Keep replies helpful, concise, and clear.'
  },
  passInterval: { type: Number, default: 25 },
  channels: {
    discord: { type: Boolean, default: true },
    whatsapp: { type: Boolean, default: true },
    youtube: { type: Boolean, default: true },
    instagram: { type: Boolean, default: true }
  }
}, { timestamps: true });

const Config = mongoose.model('Config', configSchema);

const repliedItemSchema = new mongoose.Schema({
  platform: { type: String, enum: ['youtube', 'instagram', 'whatsapp'], required: true },
  targetId: { type: String, required: true, unique: true },
  parentId: { type: String, default: '' },
  author: { type: String, default: '' },
  originalText: { type: String, default: '' },
  aiReply: { type: String, default: '' },
  posted: { type: Boolean, default: false }
}, { timestamps: true });

const RepliedItem = mongoose.model('RepliedItem', repliedItemSchema);

let activeConfig = {
  brand: 'THUNDER.LAB',
  systemPrompt: 'You are OMNI AI by THUNDER.LAB. Keep replies helpful, concise, and clear.',
  passInterval: Number(process.env.PASS_INTERVAL_MIN) || 25,
  channels: {
    discord: true,
    whatsapp: true,
    youtube: true,
    instagram: true
  }
};

app.get('/health', (req, res) => {
  res.json({
    ok: true,
    service: 'OMNI AI',
    brand: activeConfig.brand,
    dbConnected: mongoose.connection.readyState === 1,
    whatsapp: waStateInfo
  });
});

async function askOmniBrain(userPrompt, contextLabel = 'General') {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return 'GEMINI_API_KEY configure nahi hai. Server environment variables check karo.';
  }

  const modelsToTry = [
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite'
  ];

  const instruction = `${activeConfig.systemPrompt}\nBrand: ${activeConfig.brand}\nChannel: ${contextLabel}`;

  for (const model of modelsToTry) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      const res = await axios.post(
        url,
        {
          systemInstruction: {
            parts: [{ text: instruction }]
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: userPrompt }]
            }
          ]
        },
        { timeout: 12000 }
      );

      const replyText = res.data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (replyText) {
        console.log(`AI Reply generated using: ${model}`);
        return replyText;
      }
    } catch (err) {
      const errMsg = err.response?.data?.error?.message || err.message;
      console.warn(`Fallback triggered -> ${model} failed: ${errMsg}`);
    }
  }

  return 'Abhi AI response generate nahi ho paya, thodi der baad try karo.';
}

async function getExistingRecord(targetId) {
  if (!targetId || mongoose.connection.readyState !== 1) return null;
  return RepliedItem.findOne({ targetId }).lean();
}

async function recordReplyLog(data) {
  if (mongoose.connection.readyState !== 1 || !data.targetId) return;
  await RepliedItem.findOneAndUpdate(
    { targetId: data.targetId },
    { $set: data },
    { upsert: true, returnDocument: 'after' }
  );
}

// --- YOUTUBE OAUTH ROUTES ---
function getBaseUrl(req) {
  if (process.env.APP_BASE_URL) return process.env.APP_BASE_URL.replace(/\/+$/, '');
  if (process.env.RENDER_EXTERNAL_URL) return process.env.RENDER_EXTERNAL_URL.replace(/\/+$/, '');
  const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.get('host') || `localhost:${PORT}`;
  return `${protocol}://${host}`;
}

const YT_SCOPE = 'https://www.googleapis.com/auth/youtube.force-ssl';

app.get('/auth/google', (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    return res.status(400).send(
      '<h3>GOOGLE_CLIENT_ID missing</h3><p>Environment variables mein <code>GOOGLE_CLIENT_ID</code> aur <code>GOOGLE_CLIENT_SECRET</code> set karo.</p>'
    );
  }

  const redirectUri = process.env.YT_REDIRECT_URI || `${getBaseUrl(req)}/auth/google/callback`;
  const authUrl =
    'https://accounts.google.com/o/oauth2/v2/auth' +
    `?client_id=${encodeURIComponent(clientId)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&response_type=code` +
    `&scope=${encodeURIComponent(YT_SCOPE)}` +
    `&access_type=offline` +
    `&prompt=consent`;

  res.redirect(authUrl);
});

app.get('/auth/google/callback', async (req, res) => {
  const { code, error } = req.query;
  if (error || !code) {
    return res.status(400).send(`YouTube OAuth failed: ${error || 'No code received'}`);
  }

  try {
    const redirectUri = process.env.YT_REDIRECT_URI || `${getBaseUrl(req)}/auth/google/callback`;
    const tokenRes = await axios.post('https://oauth2.googleapis.com/token', {
      code,
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code'
    });

    const { access_token, refresh_token } = tokenRes.data || {};
    if (!access_token) {
      return res.status(500).send('Access token receive nahi hua.');
    }

    await saveSecretKey('YT_ACCESS_TOKEN', access_token);
    if (refresh_token) {
      await saveSecretKey('YT_REFRESH_TOKEN', refresh_token);
    }

    console.log('YouTube OAuth connected! YT_ACCESS_TOKEN saved.');
    await pollYouTube();

    res.redirect('/?connected=youtube');
  } catch (err) {
    console.error('OAuth token exchange error:', err.response?.data || err.message);
    res.status(500).send('Token exchange mein error aaya, server logs check karo.');
  }
});

async function refreshYouTubeTokenIfNeeded() {
  const refreshToken = process.env.YT_REFRESH_TOKEN;
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  if (!refreshToken || !clientId || !clientSecret) return false;

  try {
    const res = await axios.post('https://oauth2.googleapis.com/token', {
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token'
    });

    if (res.data?.access_token) {
      await saveSecretKey('YT_ACCESS_TOKEN', res.data.access_token);
      return true;
    }
  } catch (err) {
    console.warn('YouTube token refresh failed:', err.response?.data?.error_description || err.message);
  }
  return false;
}

// --- INSTAGRAM OAUTH (Facebook Login -> Instagram Business/Creator) ---
const IG_SCOPE = 'instagram_basic,instagram_manage_comments,pages_show_list,pages_read_engagement';
const igStates = new Map(); // CSRF state -> expiry timestamp

function igRedirectUri(req) {
  return process.env.IG_REDIRECT_URI || `${getBaseUrl(req)}/auth/instagram/callback`;
}

app.get('/auth/instagram', (req, res) => {
  const appId = process.env.META_APP_ID;
  if (!appId) {
    return res.status(400).send('<h3>META_APP_ID missing</h3><p>Set <code>META_APP_ID</code> and <code>META_APP_SECRET</code> in the server environment.</p>');
  }
  const state = crypto.randomBytes(16).toString('hex');
  igStates.set(state, Date.now() + 10 * 60 * 1000);
  for (const [k, exp] of igStates) if (exp < Date.now()) igStates.delete(k);

  res.redirect(
    'https://www.facebook.com/v21.0/dialog/oauth' +
    `?client_id=${encodeURIComponent(appId)}` +
    `&redirect_uri=${encodeURIComponent(igRedirectUri(req))}` +
    `&state=${state}` +
    `&scope=${encodeURIComponent(IG_SCOPE)}` +
    '&response_type=code'
  );
});

app.get('/auth/instagram/callback', async (req, res) => {
  const { code, state, error } = req.query;
  if (error || !code) return res.status(400).send(`Instagram OAuth failed: ${error || 'No code received'}`);
  if (!state || !igStates.has(state) || igStates.get(state) < Date.now()) {
    return res.status(400).send('Instagram OAuth failed: invalid or expired state. Please try again.');
  }
  igStates.delete(state);

  try {
    const graph = 'https://graph.facebook.com/v21.0';
    const short = await axios.get(`${graph}/oauth/access_token`, {
      params: { client_id: process.env.META_APP_ID, client_secret: process.env.META_APP_SECRET, redirect_uri: igRedirectUri(req), code }
    });
    const long = await axios.get(`${graph}/oauth/access_token`, {
      params: { grant_type: 'fb_exchange_token', client_id: process.env.META_APP_ID, client_secret: process.env.META_APP_SECRET, fb_exchange_token: short.data.access_token }
    });
    const userToken = long.data.access_token;

    const pages = await axios.get(`${graph}/me/accounts`, {
      params: { fields: 'name,instagram_business_account', access_token: userToken }
    });
    const page = (pages.data.data || []).find((p) => p.instagram_business_account && p.instagram_business_account.id);
    if (!page) {
      return res.status(400).send('No Instagram Business/Creator account is linked to your Facebook Pages. Link one in Instagram settings and try again.');
    }

    await saveSecretKey('IG_ACCESS_TOKEN', userToken);
    await saveSecretKey('IG_USER_ID', page.instagram_business_account.id);
    console.log('Instagram OAuth connected. IG_USER_ID saved.');
    res.redirect('/?connected=instagram');
  } catch (err) {
    console.error('Instagram OAuth error:', err.response?.data || err.message);
    res.status(500).send('Instagram token exchange failed. Check the server logs.');
  }
});

// --- CONFIG & INSTANT POLL ROUTES ---
app.get('/api/config', (req, res) => {
  res.json({
    ...activeConfig,
    discordInviteUrl: process.env.DISCORD_INVITE_URL || ''
  });
});

app.post('/api/config', async (req, res) => {
  try {
    const incoming = req.body || {};
    activeConfig = {
      brand: typeof incoming.brand === 'string' && incoming.brand.trim() ? incoming.brand.trim() : activeConfig.brand,
      systemPrompt: typeof incoming.systemPrompt === 'string' && incoming.systemPrompt.trim() ? incoming.systemPrompt.trim() : activeConfig.systemPrompt,
      passInterval: Number(incoming.passInterval) || activeConfig.passInterval,
      channels: {
        ...activeConfig.channels,
        ...(incoming.channels || {})
      }
    };

    if (mongoose.connection.readyState === 1) {
      await Config.findOneAndUpdate(
        { key: 'default' },
        { $set: { ...activeConfig, key: 'default' } },
        { upsert: true, returnDocument: 'after' }
      );
    }

    restartPollingSchedule();
    res.json({ ok: true, config: activeConfig });
  } catch (err) {
    console.error('Config save error:', err.message);
    res.status(500).json({ ok: false, error: err.message });
  }
});

let isPollingNow = false;
async function runAllPollsOnce() {
  if (isPollingNow) return { ok: true, skipped: true, message: 'Poll already running' };
  isPollingNow = true;
  try {
    await pollYouTube();
    await pollInstagram();
    return { ok: true, message: 'Polled YouTube & Instagram' };
  } finally {
    isPollingNow = false;
  }
}

app.all('/api/poll-now', async (req, res) => {
  try {
    const result = await runAllPollsOnce();
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// --- WHATSAPP BAILEYS INTEGRATION ---
let waSock = null;
let waStateInfo = {
  connected: false,
  status: 'Starting Baileys...'
};
let waQrString = null;   // latest raw QR string from Baileys
let waQrDataUrl = null;  // cached PNG data URL for waQrString

app.get('/api/wa-status', (req, res) => {
  res.json(waStateInfo);
});

// Live QR for the Accounts page. Returns a PNG data URL while WhatsApp is waiting to be linked.
app.get('/api/wa-qr', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    if (waStateInfo.connected || !waQrString) {
      return res.json({ connected: !!waStateInfo.connected, status: waStateInfo.status, qr: null });
    }
    if (!waQrDataUrl) {
      waQrDataUrl = await QRCode.toDataURL(waQrString, { margin: 1, width: 320, errorCorrectionLevel: 'M' });
    }
    res.json({ connected: false, status: waStateInfo.status, qr: waQrDataUrl });
  } catch (err) {
    console.error('QR render error:', err.message);
    res.status(500).json({ connected: false, status: 'QR error', qr: null });
  }
});

// One call for every platform's live status (used by the Connections Hub).
app.get('/api/connections', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({
    youtube: { connected: Boolean(process.env.YT_ACCESS_TOKEN || process.env.YT_REFRESH_TOKEN) },
    instagram: { connected: Boolean(process.env.IG_ACCESS_TOKEN && process.env.IG_USER_ID) },
    discord: {
      connected: typeof discordClient.isReady === 'function' && discordClient.isReady(),
      inviteUrl: process.env.DISCORD_INVITE_URL || '',
      bot: discordClient.user ? discordClient.user.tag : 'LIGHTNING'
    },
    whatsapp: { connected: !!waStateInfo.connected, status: waStateInfo.status }
  });
});

function extractWhatsAppText(msg) {
  const m = msg?.message;
  if (!m) return '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    ''
  ).trim();
}

async function startWhatsApp() {
  const waEnvEnabled = String(process.env.ENABLE_WHATSAPP || 'true').toLowerCase() !== 'false';
  if (!waEnvEnabled || !activeConfig.channels.whatsapp) {
    waStateInfo = { connected: false, status: 'Disabled in config/env' };
    return;
  }

  try {
    const { state, saveCreds } = await useMultiFileAuthState(WA_AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion();

    waSock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: 'silent' }),
      printQRInTerminal: false
    });

    waSock.ev.on('creds.update', saveCreds);

    waSock.ev.on('connection.update', (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        waQrString = qr;
        waQrDataUrl = null;
        waStateInfo = { connected: false, status: 'Scan the QR code' };
        console.log('\n=== WhatsApp QR Code (Scan via WhatsApp -> Linked Devices) ===');
        qrcode.generate(qr, { small: true });
      }

      if (connection === 'open') {
        waQrString = null;
        waQrDataUrl = null;
        waStateInfo = { connected: true, status: 'Connected' };
        console.log('WhatsApp Bot Online (Baileys Connected)');
      } else if (connection === 'close') {
        waStateInfo = { connected: false, status: 'Reconnecting...' };
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;
        if (!loggedOut) {
          setTimeout(() => startWhatsApp(), 3000);
        } else {
          waStateInfo = { connected: false, status: 'Logged out (delete wa_auth_info to re-scan)' };
          console.warn('WhatsApp logged out. Delete wa_auth_info folder to scan QR again.');
        }
      }
    });

    waSock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;
      if (!activeConfig.channels.whatsapp) return;

      for (const msg of messages || []) {
        if (!msg?.key || msg.key.fromMe) continue;
        const jid = msg.key.remoteJid;
        if (!jid || jid.endsWith('@g.us') || jid === 'status@broadcast') continue;

        const msgId = msg.key.id;
        const text = extractWhatsAppText(msg);
        if (!msgId || !text) continue;

        const waTargetKey = `wa_${msgId}`;
        const existing = await getExistingRecord(waTargetKey);
        if (existing && existing.posted) continue;

        const senderName = msg.pushName || jid.split('@')[0];
        const aiReply =
          existing?.aiReply ||
          (await askOmniBrain(
            `WhatsApp message from ${senderName}: "${text}". Give a short, natural, helpful reply.`,
            'WhatsApp DM'
          ));

        let posted = false;
        try {
          await waSock.sendPresenceUpdate('composing', jid);
          await waSock.sendMessage(jid, { text: aiReply.slice(0, 1500) });
          posted = true;
          console.log(`WhatsApp LIVE Reply Sent to ${senderName} (${jid})`);
        } catch (err) {
          console.warn(`WhatsApp reply failed for ${jid}:`, err.message);
        }

        await recordReplyLog({
          platform: 'whatsapp',
          targetId: waTargetKey,
          parentId: jid,
          author: senderName,
          originalText: text,
          aiReply,
          posted
        });
      }
    });
  } catch (err) {
    waStateInfo = { connected: false, status: 'Init error' };
    console.error('WhatsApp Baileys error:', err.message);
  }
}

// --- POLLING: YOUTUBE LIVE REPLY ---
let pollTimer = null;

async function sendYouTubeCommentReply(parentId, text, allowRefresh = true) {
  const oauthToken = process.env.YT_ACCESS_TOKEN || process.env.YOUTUBE_ACCESS_TOKEN;
  if (!oauthToken) {
    return { posted: false, reason: 'Open /auth/google to connect OAuth' };
  }

  try {
    await axios.post(
      'https://www.googleapis.com/youtube/v3/comments',
      {
        snippet: {
          parentId,
          textOriginal: text.slice(0, 500)
        }
      },
      {
        params: { part: 'snippet' },
        headers: {
          Authorization: `Bearer ${oauthToken}`,
          'Content-Type': 'application/json'
        }
      }
    );
    return { posted: true };
  } catch (err) {
    const status = err.response?.status;
    if (status === 401 && allowRefresh && (await refreshYouTubeTokenIfNeeded())) {
      return sendYouTubeCommentReply(parentId, text, false);
    }
    throw err;
  }
}

async function pollYouTube() {
  if (!activeConfig.channels.youtube) return;
  const key = process.env.YOUTUBE_API_KEY;
  const channelId = process.env.YOUTUBE_CHANNEL_ID;
  if (!key || !channelId) return;

  try {
    const res = await axios.get('https://www.googleapis.com/youtube/v3/commentThreads', {
      params: {
        part: 'snippet',
        allThreadsRelatedToChannelId: channelId,
        maxResults: 10,
        key
      }
    });

    const items = Array.isArray(res.data?.items) ? res.data.items : [];
    console.log(`YouTube Comments Fetched: ${items.length}`);

    for (const thread of items) {
      const topComment = thread?.snippet?.topLevelComment;
      const commentId = topComment?.id;
      const snippet = topComment?.snippet;
      const text = snippet?.textOriginal || snippet?.textDisplay || '';
      const author = snippet?.authorDisplayName || 'Viewer';

      if (!commentId || !text) continue;

      const existing = await getExistingRecord(commentId);
      if (existing && existing.posted) continue;

      const aiReply =
        existing?.aiReply ||
        (await askOmniBrain(
          `YouTube comment by ${author}: "${text}". Give a short, friendly reply.`,
          'YouTube Comment'
        ));

      let posted = false;
      try {
        const result = await sendYouTubeCommentReply(commentId, aiReply);
        posted = result.posted;
        if (posted) {
          console.log(`YouTube LIVE Reply Sent to ${author} (${commentId})`);
        } else {
          console.log(`YouTube Reply Pending (${result.reason}) for ${author}`);
        }
      } catch (postErr) {
        console.warn(
          `YouTube LIVE reply failed for ${commentId}:`,
          postErr.response?.data?.error?.message || postErr.message
        );
      }

      await recordReplyLog({
        platform: 'youtube',
        targetId: commentId,
        parentId: thread.id || '',
        author,
        originalText: text,
        aiReply,
        posted
      });
    }
  } catch (err) {
    console.error('YouTube Poll Error:', err.response?.data?.error?.message || err.message);
  }
}

// --- POLLING: INSTAGRAM COMMENTS ---
async function tryPostInstagramCommentReply(commentId, text) {
  const token = process.env.IG_ACCESS_TOKEN;
  if (!token) return false;

  try {
    await axios.post(`https://graph.facebook.com/v21.0/${commentId}/replies`, null, {
      params: {
        message: text.slice(0, 500),
        access_token: token
      }
    });
    return true;
  } catch (err) {
    const code = err.response?.data?.error?.code;
    if (code !== 100) {
      console.warn(`IG comment reply failed (${commentId}):`, err.response?.data?.error?.message || err.message);
    }
    return false;
  }
}

async function pollInstagram() {
  if (!activeConfig.channels.instagram) return;
  const igUserId = process.env.IG_USER_ID;
  const token = process.env.IG_ACCESS_TOKEN;
  if (!igUserId || !token) return;

  try {
    const res = await axios.get(`https://graph.facebook.com/v21.0/${igUserId}/media`, {
      params: {
        fields: 'id,caption,timestamp',
        limit: 10,
        access_token: token
      }
    });

    const mediaList = Array.isArray(res.data?.data) ? res.data.data : [];
    console.log(`Instagram Media Fetched: ${mediaList.length}`);

    for (const media of mediaList.slice(0, 5)) {
      if (!media?.id) continue;

      try {
        const commentsRes = await axios.get(`https://graph.facebook.com/v21.0/${media.id}/comments`, {
          params: {
            fields: 'id,text,username,timestamp',
            access_token: token
          }
        });

        const comments = Array.isArray(commentsRes.data?.data) ? commentsRes.data.data : [];

        for (const comment of comments) {
          const commentId = comment?.id;
          const text = comment?.text || '';
          const author = comment?.username || 'IG User';

          if (!commentId || !text) continue;
          if (comment.from?.id === igUserId) continue;

          const existing = await getExistingRecord(commentId);
          if (existing && existing.posted) continue;

          const aiReply =
            existing?.aiReply ||
            (await askOmniBrain(
              `Instagram comment by @${author}: "${text}". Give a short, engaging reply.`,
              'Instagram Comment'
            ));

          const posted = await tryPostInstagramCommentReply(commentId, aiReply);
          if (posted) {
            console.log(`Instagram LIVE Comment Reply Sent to @${author} (${commentId})`);
          }

          await recordReplyLog({
            platform: 'instagram',
            targetId: commentId,
            parentId: media.id,
            author,
            originalText: text,
            aiReply,
            posted
          });
        }
      } catch (cErr) {
        console.warn(`Instagram comments skipped for media ${media.id}:`, cErr.response?.data?.error?.message || cErr.message);
      }
    }
  } catch (err) {
    console.error('Instagram Poll Error:', err.response?.data?.error?.message || err.message);
  }
}

function restartPollingSchedule() {
  if (pollTimer) clearInterval(pollTimer);
  const minutes = Number(activeConfig.passInterval) || 25;
  console.log(`Polling YouTube & Instagram (Interval: ${minutes}m)...`);

  runAllPollsOnce();

  pollTimer = setInterval(() => {
    runAllPollsOnce();
  }, minutes * 60 * 1000);
}

// --- DISCORD BOT ---
const discordClient = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages
  ],
  partials: [Partials.Channel]
});

discordClient.once('clientReady', () => {
  console.log(`Discord Bot Online as ${discordClient.user.tag}`);
});

discordClient.on('messageCreate', async (message) => {
  if (message.author.bot) return;
  if (!activeConfig.channels.discord) return;

  const content = message.content.trim();
  const isMentioned = discordClient.user ? message.mentions.has(discordClient.user.id) : false;
  const hasPrefix = content.toLowerCase().startsWith('!omni');

  if (!hasPrefix && !isMentioned) return;

  let prompt = content.replace(/^!omni\s*/i, '').trim();
  if (discordClient.user) {
    prompt = prompt.replace(new RegExp(`<@!?${discordClient.user.id}>`, 'g'), '').trim();
  }

  if (!prompt) {
    await message.reply('Boliye! `!omni <apna sawaal>` likho ya mujhe mention karo.');
    return;
  }

  try {
    if (message.channel && typeof message.channel.sendTyping === 'function') {
      await message.channel.sendTyping();
    }
    const aiReply = await askOmniBrain(prompt, `Discord (${message.author.username})`);
    await message.reply(aiReply.slice(0, 1950));
  } catch (err) {
    console.error('Discord reply error:', err.message);
    await message.reply('Reply bhejne mein dikkat aayi, thodi der baad try karo.');
  }
});

// --- BOOTSTRAP ---
async function startServer() {
  app.listen(PORT, () => {
    console.log(`OMNI AI Server running on port ${PORT}`);
  });

  if (process.env.MONGO_URI) {
    try {
      await mongoose.connect(process.env.MONGO_URI);
      console.log('MongoDB Connected');

      const storedSecrets = await SecretStore.find({}).lean();
      for (const item of storedSecrets) {
        if (!process.env[item.key] && item.value) {
          process.env[item.key] = item.value;
        }
      }

      const saved = await Config.findOne({ key: 'default' }).lean();
      if (saved) {
        activeConfig = {
          brand: saved.brand || activeConfig.brand,
          systemPrompt: saved.systemPrompt || activeConfig.systemPrompt,
          passInterval: saved.passInterval || activeConfig.passInterval,
          channels: {
            ...activeConfig.channels,
            ...(saved.channels || {})
          }
        };
      }
    } catch (err) {
      console.error('MongoDB connection error:', err.message);
    }
  }

  restartPollingSchedule();
  startWhatsApp();

  if (process.env.DISCORD_TOKEN) {
    discordClient.login(process.env.DISCORD_TOKEN).catch((err) => {
      console.error('Discord login error:', err.message);
    });
  }
}

startServer();