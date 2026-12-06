const API_BASE = (window.OMNI_API_BASE || '').replace(/\/+$/, '');
const PRESETS = {
  friendly: 'You are OMNI AI by THUNDER.LAB. Reply in a warm, friendly, polite tone. Keep answers clear, short, and helpful.',
  hinglish: 'You are OMNI AI by THUNDER.LAB. Reply in natural, friendly Hinglish (easy Hindi + English mix). Keep replies short and helpful.',
  sales: 'You are OMNI AI by THUNDER.LAB. Help customers politely, answer questions clearly, and guide them smoothly toward booking or contacting us.'
};
const state = { brand: 'THUNDER.LAB', systemPrompt: PRESETS.friendly, passInterval: 25,
  channels: { discord: true, whatsapp: true, youtube: true, instagram: true } };
const $ = (id) => document.getElementById(id);
const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} }
};

/* ---------- anime effects ---------- */
function burst(x, y, word, small) {
  if (RM) return;
  const mk = (cls, txt) => { const e = document.createElement('div'); e.className = 'fx ' + cls; if (txt) e.textContent = txt; document.body.appendChild(e); return e; };
  const end = (a, e) => a.finished.then(() => e.remove()).catch(() => e.remove());
  if (word && !small) {
    const w = mk('fx-word', word); w.style.left = x - 40 + 'px'; w.style.top = y - 80 + 'px';
    end(w.animate([{ transform: 'scale(.2) rotate(-14deg)', opacity: 0 },
      { transform: 'scale(1.15) rotate(-8deg)', opacity: 1, offset: .3 },
      { transform: 'scale(1) rotate(-8deg) translateY(-16px)', opacity: 0 }], { duration: 950, easing: 'cubic-bezier(.2,.9,.3,1.2)' }), w);
  }
  const n = small ? 5 : 9;
  for (let i = 0; i < n; i++) {
    const p = mk(small ? 'fx-spark' : 'fx-puff'), s = small ? 10 + Math.random() * 12 : 14 + Math.random() * 20;
    p.style.width = p.style.height = s + 'px'; p.style.left = x - s / 2 + 'px'; p.style.top = y - s / 2 + 'px';
    const a = (i / n) * Math.PI * 2 + Math.random() * .6, d = 40 + Math.random() * 55;
    end(p.animate([{ transform: 'translate(0,0) scale(.3)', opacity: 1 },
      { transform: `translate(${Math.cos(a) * d}px,${Math.sin(a) * d - 14}px) scale(1)`, opacity: 0 }],
      { duration: 700 + Math.random() * 300, easing: 'ease-out' }), p);
  }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('.btn-a, .chip'); if (!b) return;
  const r = b.getBoundingClientRect();
  burst(r.left + r.width / 2, r.top + r.height / 2, b.dataset.fx || 'ドン!', b.classList.contains('chip'));
});

/* ---------- helpers ---------- */
function showToast(msg) {
  const box = $('toastBox'); box.textContent = msg; box.classList.add('show');
  clearTimeout(window.__t); window.__t = setTimeout(() => box.classList.remove('show'), 2600);
}
function addActivity(title, detail) {
  const feed = $('activityFeed');
  if (feed.querySelector('strong')?.textContent === 'No activity yet') feed.innerHTML = '';
  const el = document.createElement('div'); el.className = 'feed-item';
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  el.innerHTML = '<i></i><div><strong></strong><small></small></div>';
  el.querySelector('strong').textContent = title; el.querySelector('small').textContent = `${detail} at ${time}`;
  feed.prepend(el);
}
const validEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);

/* ---------- auth (real accounts + email OTP) ---------- */
const A = { mode: 'signup', email: '', draft: null, user: null, timer: null };
let token = ''; try { token = localStorage.getItem('omni_token') || ''; } catch {}
const saveToken = (t) => { token = t; try { t ? localStorage.setItem('omni_token', t) : localStorage.removeItem('omni_token'); } catch {} };

async function api(path, body, method = 'POST') {
  let r;
  try {
    r = await fetch(`${API_BASE}/api/auth${path}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
  } catch { throw new Error("Can't reach the server. Check your internet and that the server is running."); }
  const d = await r.json().catch(() => null);
  if (!r.ok) {
    if (!d) { let o = ''; try { o = new URL(r.url).origin; } catch {} throw Object.assign(new Error(`${o || 'This address'} answered ${r.status}, but it is not the OMNI AI server. Start it with "node index.js" and open http://localhost:3000 in your browser.`), { status: r.status }); }
    throw Object.assign(new Error(d.error || 'Something went wrong. Try again.'), { status: r.status, code: d.code, email: d.email });
  }
  return d || {};
}
const CARD_VIEWS = ['signin', 'signup', 'forgot'];
function setScreen(name) {
  const isCard = CARD_VIEWS.includes(name);
  document.querySelectorAll('.scr').forEach((s) => s.classList.toggle('on', s.dataset.s === (isCard ? 'card' : name)));
  if (isCard) {
    $('card').classList.toggle('right', name === 'signin');
    document.querySelectorAll('.fm,.ptxt').forEach((el) => el.classList.toggle('on', el.dataset.v === name));
  }
  $('auth').dataset.mode = isCard ? 'light' : 'dark';
  document.querySelectorAll('.err').forEach((e) => (e.textContent = '')); window.scrollTo(0, 0);
}
const setView = setScreen;
const fail = (el, e) => { (el.closest('.fm') || el.closest('.scr')).querySelector('.err').textContent = e.message; };
const busy = (b, on) => { b.disabled = on; if (on) { b.dataset.l = b.textContent; b.textContent = 'Please wait…'; } else b.textContent = b.dataset.l || b.textContent; };
const mask = (e) => e.replace(/^(.{2})[^@]*(@.*)$/, '$1•••$2');
const isAdult = (m, y) => { const end = new Date(y, m, 0); return new Date(end.getFullYear() + 18, end.getMonth(), end.getDate()) <= new Date(); };
const boxes = () => [...$('otpBoxes').children];

function startTimer(sec = 60) {
  clearInterval(A.timer); const w = $('resendWrap');
  const draw = () => { w.innerHTML = sec > 0 ? `Resend in <b>0${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}</b>` : '<button type="button" class="glink" id="resendBtn">Resend code</button>'; };
  draw(); A.timer = setInterval(() => { sec--; draw(); if (sec <= 0) clearInterval(A.timer); }, 1000);
}
function showOtp(mode, email) {
  A.mode = mode; A.email = email; $('otpTo').textContent = mask(email); $('npWrap').hidden = mode !== 'reset';
  $('otpBtn').textContent = mode === 'reset' ? 'Reset password →' : 'Verify & Proceed →';
  boxes().forEach((b) => (b.value = '')); $('npPass').value = ''; setScreen('otp'); startTimer(60); boxes()[0].focus();
}
function afterAuth(d) {
  saveToken(d.token); A.user = d.user;
  d.user.termsAccepted ? runBoot(() => enterApp(d.user)) : setScreen('terms');
}
function runBoot(cb) {
  const el = $('boot'), fill = $('bootFill'), log = $('bootLog'), steps = ['POWERING CORE .... OK', 'LOADING AI ENGINE .. OK', 'SYNCING CHANNELS ... OK', 'SYSTEM ONLINE'];
  el.hidden = false; log.textContent = ''; fill.style.width = '0%'; let i = 0;
  const t = setInterval(() => {
    log.textContent += (i ? '\n' : '') + '> ' + steps[i]; i++; fill.style.width = (i / steps.length) * 100 + '%';
    if (i === steps.length) { clearInterval(t); setTimeout(() => { el.hidden = true; cb(); }, RM ? 0 : 350); }
  }, RM ? 60 : 380);
}
function enterApp(u) {
  $('auth').hidden = true; $('app').hidden = false;
  $('meName').textContent = u.username; $('meEmail').textContent = u.email;
  $('meAvatar').textContent = u.username[0].toUpperCase(); $('greeting').textContent = `Hello, ${u.username}!`;
  renderState(); loadConfig(); loadConnections(); pollQr(); handleReturn();
}
function leaveApp() { saveToken(''); A.user = null; $('app').hidden = true; $('auth').hidden = false; setScreen('signin'); }
async function bootSession() {
  setScreen('signin'); if (!token) return;
  try { const { user } = await api('/me', null, 'GET'); A.user = user; user.termsAccepted ? enterApp(user) : setScreen('terms'); }
  catch (e) { if (e.status === 401) saveToken(''); }
}

function initAuth() {
  document.querySelectorAll('.show').forEach((b) => b.addEventListener('click', () => {
    const i = b.parentElement.querySelector('input'), s = i.type === 'password'; i.type = s ? 'text' : 'password'; b.textContent = s ? 'HIDE' : 'SHOW';
  }));
  document.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => window.open(`legal.html#${b.dataset.open}`, '_blank', 'noopener')));

  const M = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], yr = new Date().getFullYear();
  $('aMonth').innerHTML = '<option value="" disabled selected>Month</option>' + M.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('');
  $('aYear').innerHTML = '<option value="" disabled selected>Year</option>' + Array.from({ length: 100 }, (_, i) => `<option>${yr - i}</option>`).join('');

  const ob = $('otpBoxes');
  for (let i = 0; i < 6; i++) { const b = document.createElement('input'); b.inputMode = 'numeric'; b.maxLength = 1; b.autocomplete = i ? 'off' : 'one-time-code'; b.setAttribute('aria-label', `Digit ${i + 1}`); ob.appendChild(b); }
  ob.addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, ''); const n = e.target.nextElementSibling; if (e.target.value && n) n.focus(); });
  ob.addEventListener('keydown', (e) => { if (e.key === 'Backspace' && !e.target.value && e.target.previousElementSibling) { e.target.previousElementSibling.focus(); e.target.previousElementSibling.value = ''; } });
  ob.addEventListener('paste', (e) => { const d = (e.clipboardData.getData('text') || '').replace(/\D/g, '').slice(0, 6); if (!d) return; e.preventDefault(); boxes().forEach((b, i) => (b.value = d[i] || '')); boxes()[Math.min(d.length, 5)].focus(); });

  $('resendWrap').addEventListener('click', async (e) => {
    if (e.target.id !== 'resendBtn') return;
    try { A.mode === 'reset' ? await api('/forgot', { email: A.email }) : await api('/resend', { email: A.email }); startTimer(60); showToast('New code sent'); }
    catch (x) { fail($('otpForm'), x); }
  });
  $('otpBack').addEventListener('click', () => { clearInterval(A.timer); setScreen(A.mode === 'reset' ? 'forgot' : 'signup'); });

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target, b = f.querySelector('[type=submit]'), id = $('lId').value.trim(), password = $('lPass').value;
    if (!id || !password) return fail(f, new Error('Enter your username or email and your password.'));
    busy(b, true);
    try { afterAuth(await api('/login', { id, password })); }
    catch (x) { x.code === 'UNVERIFIED' ? showOtp('signup', x.email) : fail(f, x); } finally { busy(b, false); }
  });

  $('signupForm').addEventListener('submit', (e) => {
    e.preventDefault(); const f = e.target, username = $('sName').value.trim(), email = $('sEmail').value.trim().toLowerCase(), password = $('sPass').value;
    if (!/^[A-Za-z0-9_.]{3,20}$/.test(username)) return fail(f, new Error('Username: 3-20 letters, numbers, _ or .'));
    if (!validEmail(email)) return fail(f, new Error('Enter a valid email address.'));
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) return fail(f, new Error('Password: 8+ characters with a letter and a number.'));
    if (!$('sConsent').checked) return fail(f, new Error('Please accept the Privacy Policy consent to continue.'));
    A.draft = { username, email, password }; setScreen('age');
  });

  $('ageForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target, b = f.querySelector('[type=submit]'), m = +$('aMonth').value, y = +$('aYear').value;
    if (!m || !y) return fail(f, new Error('Choose your birth month and year.'));
    if (!isAdult(m, y)) return fail(f, new Error('OMNI AI is for people aged 18 and above.'));
    if (!$('aConfirm').checked) return fail(f, new Error('Please confirm that you are 18 or older.'));
    if (!A.draft) return setScreen('signup');
    busy(b, true);
    try { await api('/register', { ...A.draft, birthMonth: m, birthYear: y, confirm18: true, consentPrivacy: true }); const em = A.draft.email; A.draft = null; showOtp('signup', em); }
    catch (x) { fail(f, x); } finally { busy(b, false); }
  });

  $('otpForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target, b = $('otpBtn'), code = boxes().map((x) => x.value).join('');
    if (code.length < 6) return fail(f, new Error('Enter all 6 digits of the code.'));
    busy(b, true);
    try {
      if (A.mode === 'reset') {
        const password = $('npPass').value; if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) throw new Error('Password: 8+ characters with a letter and a number.');
        await api('/reset', { email: A.email, code, password }); setScreen('signin'); showToast('Password updated. Sign in with your new password.');
      } else afterAuth(await api('/verify', { email: A.email, code }));
    } catch (x) { fail(f, x); } finally { busy(b, false); }
  });

  $('forgotForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target, b = f.querySelector('[type=submit]'), email = $('fEmail').value.trim().toLowerCase();
    if (!validEmail(email)) return fail(f, new Error('Enter a valid email address.'));
    busy(b, true); try { await api('/forgot', { email }); showOtp('reset', email); } catch (x) { fail(f, x); } finally { busy(b, false); }
  });

  $('termsBtn').addEventListener('click', async (e) => {
    const b = e.currentTarget; if (!$('tAgree').checked) return fail(b, new Error('Please agree to the Terms and the Privacy Policy to continue.'));
    busy(b, true);
    try { const { user } = await api('/accept-terms', {}); A.user = user; runBoot(() => enterApp(user)); } catch (x) { fail(b, x); } finally { busy(b, false); }
  });
}

/* ---------- dashboard ---------- */
function switchTab(tab) {
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('active', p.id === `tab-${tab}`));
  window.scrollTo(0, 0);
  if (tab === 'channels') { loadConnections(); pollQr(); }
}
function setRange(v) {
  const r = $('intervalRange'); r.value = v;
  const t = (v - r.min) / (r.max - r.min);
  r.style.setProperty('--t', t); r.parentElement.style.setProperty('--t', t);
  $('intervalBubble').textContent = `${v} min`;
}
function renderState() {
  const ch = state.channels || {};
  $('brandBadge').textContent = state.brand; $('mobileSubTitle').textContent = state.brand;
  $('brandInput').value = state.brand; $('promptInput').value = state.systemPrompt;
  setRange(state.passInterval || 25); $('intervalDisplay').textContent = `${state.passInterval || 25} min`;
  $('toggleYoutube').checked = !!ch.youtube; $('toggleInstagram').checked = !!ch.instagram;
  $('toggleDiscord').checked = !!ch.discord; $('toggleWhatsapp').checked = !!ch.whatsapp;
  $('activeCount').textContent = `${[ch.youtube, ch.instagram, ch.discord, ch.whatsapp].filter(Boolean).length} / 4`;
}
async function loadConfig() {
  try {
    const res = await fetch(`${API_BASE}/api/config`); if (!res.ok) throw 0;
    const { discordInviteUrl, ...cfg } = await res.json();
    Object.assign(state, cfg); hub.invite = discordInviteUrl || hub.invite; renderState(); updateDiscord();
  }
  catch { console.warn('Could not load config'); }
}
async function saveConfig() {
  try {
    const res = await fetch(`${API_BASE}/api/config`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(state) });
    const d = await res.json();
    if (d.ok) { renderState(); showToast('Saved successfully!'); addActivity('Settings saved', `Brand: ${state.brand}, every ${state.passInterval} min`); }
  } catch { showToast("Couldn't save. Check your connection and try again."); }
}
/* ---------- connections hub ---------- */
const hub = { invite: '', dcOnline: false, wa: null, qr: '' };
const openExternal = (u) => window.open(u, '_blank', 'noopener');
const startOAuth = (path) => { const u = `${API_BASE}${path}`; API_BASE ? openExternal(u) : (location.href = u); };

function setBadge(id, on, onText, offText) {
  const el = $(id); el.classList.toggle('on', !!on); el.textContent = on ? onText : offText;
}
function updateDiscord() {
  const has = !!hub.invite; $('dcInviteBtn').disabled = !has; $('dcNote').hidden = has;
  setBadge('dcBadge', hub.dcOnline, 'Bot online', 'Bot offline');
}
function setWa(on, status) {
  const box = $('waQrBox'), was = hub.wa; hub.wa = on;
  setBadge('waBadge', on, 'Connected', 'Not connected');
  $('waCard').dataset.state = on ? 'ok' : 'wait';
  $('waQuickState').textContent = on ? 'Connected' : (status || 'Offline');
  if (on) {
    box.dataset.state = 'ok'; $('waMsg').textContent = 'WhatsApp is linked and replying to new messages.';
    $('waLive').textContent = 'Scan again anytime from Linked devices if you ever log out.';
    if (was === false) { showToast('WhatsApp linked!'); const r = box.getBoundingClientRect(); burst(r.left + r.width / 2, r.top + r.height / 2, 'パッ!'); }
  }
}
async function loadConnections() {
  try {
    const d = await (await fetch(`${API_BASE}/api/connections`, { cache: 'no-store' })).json();
    setBadge('ytBadge', d.youtube.connected, 'Connected', 'Not connected');
    $('ytConnectBtn').textContent = d.youtube.connected ? 'Reconnect YouTube' : 'Connect YouTube';
    setBadge('igBadge', d.instagram.connected, 'Connected', 'Not connected');
    $('igConnectBtn').textContent = d.instagram.connected ? 'Reconnect Instagram' : 'Connect Instagram';
    hub.dcOnline = d.discord.connected; hub.invite = d.discord.inviteUrl || hub.invite; updateDiscord();
    setWa(d.whatsapp.connected, d.whatsapp.status);
  } catch { ['ytBadge', 'igBadge', 'dcBadge', 'waBadge'].forEach((id) => setBadge(id, false, '', 'Unreachable')); }
}
async function pollQr() {
  if (hub.wa) return;
  const box = $('waQrBox');
  try {
    const d = await (await fetch(`${API_BASE}/api/wa-qr`, { cache: 'no-store' })).json();
    if (d.connected) { setWa(true); return; }
    if (d.qr) {
      if (hub.qr !== d.qr) { hub.qr = d.qr; $('waQrImg').src = d.qr; }
      box.dataset.state = 'qr'; $('waMsg').textContent = 'Scan this code with WhatsApp to link your number.';
    } else {
      box.dataset.state = 'wait'; $('waQrPh').textContent = d.status || 'Waiting for QR code…'; $('waMsg').textContent = d.status || 'Waiting for QR code…';
    }
  } catch { box.dataset.state = 'err'; $('waQrPh').textContent = "Can't reach the server."; $('waMsg').textContent = "Can't reach the server. Check your connection."; }
}
function hubTick() {
  if (document.hidden || $('app').hidden || !$('tab-channels').classList.contains('active')) return;
  loadConnections(); pollQr();
}
function handleReturn() {
  const p = new URLSearchParams(location.search).get('connected'); if (!p) return;
  history.replaceState(null, '', location.pathname); switchTab('channels');
  showToast(`${p === 'instagram' ? 'Instagram' : 'YouTube'} connected!`); loadConnections();
}

async function triggerInstantPoll() {
  const scan = $('scan'), fill = $('barFill'), tag = $('barTag');
  if (scan.classList.contains('run')) return;
  switchTab('home'); scan.classList.add('run'); let p = 0; fill.style.width = '0%';
  const iv = setInterval(() => { p = Math.min(90, p + 3 + Math.random() * 6); fill.style.width = p + '%'; tag.textContent = Math.round(p) + '%'; }, 140);
  let ok = false, msg = '';
  try { const d = await (await fetch(`${API_BASE}/api/poll-now`, { method: 'POST' })).json(); ok = !!d.ok; msg = d.message || ''; } catch {}
  clearInterval(iv); scan.classList.remove('run'); fill.style.width = '100%';
  if (ok) { tag.textContent = 'Complete ✓'; showToast('Check complete!'); addActivity('Comment check finished', msg || 'YouTube and Instagram'); }
  else { tag.textContent = 'Failed'; showToast("Check failed. Try again in a moment."); }
  setTimeout(() => { fill.style.width = '0%'; tag.textContent = 'Ready'; }, 3000);
}

/* ---------- init ---------- */
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.go)));
  document.querySelectorAll('.nav-btn').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  initAuth();
  $('logoutBtn').addEventListener('click', () => setTimeout(leaveApp, 450));

  const map = { toggleYoutube: 'youtube', toggleInstagram: 'instagram', toggleDiscord: 'discord', toggleWhatsapp: 'whatsapp' };
  Object.entries(map).forEach(([id, key]) => $(id).addEventListener('change', (e) => {
    state.channels[key] = e.target.checked;
    const r = e.target.getBoundingClientRect(); burst(r.left + r.width / 2, r.top + r.height / 2, '', true);
    saveConfig();
  }));
  document.querySelectorAll('.chip[data-preset]').forEach((c) => c.addEventListener('click', () => {
    $('promptInput').value = PRESETS[c.dataset.preset]; showToast('Preset loaded. Select Save changes to apply it.');
  }));
  $('intervalRange').addEventListener('input', (e) => setRange(Number(e.target.value)));
  $('configForm').addEventListener('submit', (e) => {
    e.preventDefault();
    state.brand = $('brandInput').value.trim() || 'THUNDER.LAB';
    state.systemPrompt = $('promptInput').value.trim() || PRESETS.friendly;
    state.passInterval = Number($('intervalRange').value) || 25; saveConfig();
  });
  ['pollNowBtn', 'quickSyncBtn', 'activitySyncBtn'].forEach((id) => $(id).addEventListener('click', triggerInstantPoll));
  $('refreshAllBtn').addEventListener('click', () => { loadConnections(); pollQr(); showToast('Status refreshed'); });
  $('ytConnectBtn').addEventListener('click', () => startOAuth('/auth/google'));
  $('igConnectBtn').addEventListener('click', () => startOAuth('/auth/instagram'));
  $('dcInviteBtn').addEventListener('click', () => { if (hub.invite) openExternal(hub.invite); });
  setInterval(hubTick, 3000);
  $('copyDiscordCmdBtn').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText('!omni Hello! How can you help my business?'); showToast('Command copied'); }
    catch { showToast('Type !omni followed by your question in Discord'); }
  });

  bootSession();
});