const BACKEND_URL = "https://ai-bot-backend-1d6o.onrender.com";

// --- ASCII DIGITAL RAIN (OPENING BACKGROUND ONLY) ---
const RAIN_DEFAULTS = {
  headColor: "#F7F2EA",
  trailColor: "#D5851F",
  glyphSize: 10,
  speed: 6,
  angle: 0,
  density: 50,
  trail: 18,
  glyphs: "ｱｲｳｴｵｶｷｸ0123456789ABCDEFｸｿﾝ",
  shuffle: true,
  shuffleGlyphs: "ｱｲｳｴｵｶｷｸ0123456789ABCDEFｸｿﾝ"
};

const MIN_BURNOUT = 0.75;
const CROSSING_SHARE = 0.35;
const MIN_RELEASE = 0.3;
const MAX_RELEASE = 0.8;

function createAsciiRainController(wrapId, canvasId, options = {}) {
  const cfg = { ...RAIN_DEFAULTS, ...options };
  const wrap = document.getElementById(wrapId);
  const rainCanvas = document.getElementById(canvasId);
  if (!wrap || !rainCanvas) return { start: () => {}, stop: () => {} };

  const rctx = rainCanvas.getContext("2d");
  if (!rctx) return { start: () => {}, stop: () => {} };

  const source = cfg.shuffle
    ? cfg.shuffleGlyphs || RAIN_DEFAULTS.shuffleGlyphs
    : cfg.glyphs || RAIN_DEFAULTS.glyphs;
  const chars = [...source];
  const pick = () => chars[Math.floor(Math.random() * chars.length)];
  const rad = (cfg.angle * Math.PI) / 180;
  const rate = cfg.speed * cfg.glyphSize;
  const gap = cfg.glyphSize * (1 + (50 - cfg.density) / 12);
  const tailLength = Math.max(1, Math.round(cfg.trail));

  let active = false;
  let raf = 0;
  let last = 0;
  let w = 0;
  let h = 0;
  let span = 0;
  let cols = 0;
  let columns = [];
  let ro = null;

  function spawn(y) {
    return {
      y,
      rate: rate * (0.75 + Math.random() * 0.5),
      burnout:
        Math.random() < CROSSING_SHARE
          ? Infinity
          : MIN_BURNOUT + Math.random() * (1 - MIN_BURNOUT),
      alpha: 1,
      chars: Array.from({ length: tailLength }, pick)
    };
  }

  function nextRelease() {
    return span * (MIN_RELEASE + Math.random() * (MAX_RELEASE - MIN_RELEASE));
  }

  function layout() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    w = wrap.clientWidth || window.innerWidth || 360;
    h = wrap.clientHeight || window.innerHeight || 320;
    rainCanvas.width = Math.round(w * dpr);
    rainCanvas.height = Math.round(h * dpr);
    rctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    span = Math.hypot(w, h);
    cols = Math.max(1, Math.ceil(span / gap));
    columns = Array.from({ length: cols }, () => ({
      streams: [spawn(Math.random() * span)],
      releaseAt: nextRelease()
    }));
  }

  function draw(dt) {
    rctx.clearRect(0, 0, w, h);
    rctx.save();
    rctx.translate(w / 2, h / 2);
    rctx.rotate(rad);
    rctx.font = `${cfg.glyphSize}px ui-monospace, Menlo, monospace`;
    rctx.textAlign = "center";
    rctx.textBaseline = "middle";

    const lead = tailLength * cfg.glyphSize;

    for (let i = 0; i < cols; i++) {
      const column = columns[i];
      const x = -span / 2 + i * gap + gap / 2;

      for (const stream of column.streams) {
        stream.y += stream.rate * dt;
        const travelled = stream.y / span;
        if (stream.burnout !== Infinity && travelled > stream.burnout) {
          stream.alpha -= dt * 1.5;
        }

        if (cfg.shuffle && Math.random() < 0.25) {
          stream.chars[Math.floor(Math.random() * stream.chars.length)] = pick();
        }

        const headY = -span / 2 + stream.y;
        const columnAlpha = Math.max(0, Math.min(1, stream.alpha));

        for (let j = 0; j < tailLength; j++) {
          const y = headY - j * cfg.glyphSize;
          if (y < -span / 2 - cfg.glyphSize || y > span / 2 + cfg.glyphSize) {
            continue;
          }
          const taper = j === 0 ? 1 : 1 - j / tailLength;
          rctx.globalAlpha = columnAlpha * taper;
          rctx.fillStyle = j === 0 ? cfg.headColor : cfg.trailColor;
          rctx.fillText(stream.chars[j], x, y);
        }
      }

      column.streams = column.streams.filter(
        (stream) => stream.alpha > 0 && stream.y - lead <= span
      );

      const newest = column.streams[column.streams.length - 1];
      if (!newest || newest.y >= column.releaseAt) {
        column.streams.push(spawn(-lead));
        column.releaseAt = nextRelease();
      }
    }

    rctx.globalAlpha = 1;
    rctx.restore();
  }

  function loop(time) {
    if (!active) return;
    const dt = last ? Math.min((time - last) / 1000, 0.05) : 1 / 60;
    last = time;
    draw(dt);
    raf = requestAnimationFrame(loop);
  }

  function start() {
    stop();
    active = true;
    last = 0;
    layout();
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(layout);
      ro.observe(wrap);
    }
    raf = requestAnimationFrame(loop);
  }

  function stop() {
    active = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    ro?.disconnect();
    ro = null;
    rctx.clearRect(0, 0, rainCanvas.width, rainCanvas.height);
  }

  return { start, stop };
}

const openingAsciiRain = createAsciiRainController(
  "ascii-rain-wrap",
  "ascii-rain-canvas",
  {
    headColor: "#F7F2EA",
    trailColor: "#D5851F",
    glyphSize: 10,
    speed: 6,
    angle: 0,
    density: 50,
    trail: 18,
    shuffle: true
  }
);

// --- PARTICLE FIELD (WARM DUST SCATTER) ---
const canvas = document.getElementById("particle-field");
const ctx = canvas.getContext("2d");
let particles = [];
let rafId = null;

function resizeField() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
}
window.addEventListener("resize", resizeField);
resizeField();

const paletteTones = [
  [213, 133, 31],
  [135, 169, 107],
  [247, 242, 234]
];

function seedDustParticles() {
  particles = [];
  const count = 240;
  for (let i = 0; i < count; i++) {
    const spreadX = (Math.random() - 0.5) * Math.min(canvas.width * 0.85, 680);
    const spreadY = (Math.random() - 0.5) * 210;
    const [r, g, b] = paletteTones[i % paletteTones.length];
    particles.push({
      x: canvas.width / 2 + spreadX,
      y: canvas.height / 2 + spreadY,
      vx: (Math.random() - 0.5) * 3.2,
      vy: -0.6 - Math.random() * 2.2,
      size: 0.8 + Math.random() * 2.1,
      alpha: 0.35 + Math.random() * 0.65,
      r,
      g,
      b
    });
  }
}

function stepParticles() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    p.x += p.vx;
    p.y += p.vy;
    p.alpha -= 0.006;

    if (p.alpha > 0) {
      ctx.fillStyle = `rgba(${p.r}, ${p.g}, ${p.b}, ${p.alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  rafId = requestAnimationFrame(stepParticles);
}

// --- TIMED OPENING SEQUENCE ---
let introTimers = [];

function clearIntroTimers() {
  introTimers.forEach((id) => clearTimeout(id));
  introTimers = [];
}

function startOpeningSequence() {
  clearIntroTimers();
  particles = [];
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  openingAsciiRain.start();

  const overlay = document.getElementById("opening-overlay");
  const shell = document.getElementById("appShell");
  const markGroup = document.getElementById("markGroup");
  const heroTitle = document.getElementById("heroTitle");
  const creditWrap = document.getElementById("creditWrap");
  const aura = document.querySelector(".ambient-aura");
  const ring = document.getElementById("shockwaveRing");

  overlay.classList.remove("done");
  shell.classList.remove("ready");
  markGroup.classList.remove("dot-active", "stem-active", "tilt-exit");
  heroTitle.classList.remove("visible", "settled");
  creditWrap.classList.remove("visible");
  aura.classList.remove("lit");
  ring.classList.remove("burst");

  if (!rafId) stepParticles();

  introTimers.push(setTimeout(() => {
    markGroup.classList.add("dot-active");
  }, 250));

  introTimers.push(setTimeout(() => {
    markGroup.classList.add("stem-active");
  }, 1250));

  introTimers.push(setTimeout(() => {
    markGroup.classList.add("tilt-exit");
    aura.classList.add("lit");
    ring.classList.add("burst");
    heroTitle.classList.add("visible");
  }, 2350));

  introTimers.push(setTimeout(() => {
    heroTitle.classList.add("settled");
    creditWrap.classList.add("visible");
  }, 4550));

  introTimers.push(setTimeout(() => {
    seedDustParticles();
  }, 7500));

  introTimers.push(setTimeout(() => {
    overlay.classList.add("done");
    shell.classList.add("ready");
    openingAsciiRain.stop();
  }, 9300));
}

// --- 4-PAGE NAVIGATION ---
function switchPage(pageId) {
  document.querySelectorAll(".page-view").forEach((view) => {
    view.classList.remove("active");
  });
  document.querySelectorAll(".tab-btn, .mob-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.page === pageId);
  });

  const target = document.getElementById(pageId);
  if (target) {
    requestAnimationFrame(() => target.classList.add("active"));
  }
}

document.querySelectorAll(".tab-btn, .mob-btn").forEach((btn) => {
  btn.addEventListener("click", () => switchPage(btn.dataset.page));
});

// --- PASS INTERVAL & SUMMARY SYNC ---
const passSelect = document.getElementById("passInterval");

function refreshIntervalLabels(minutes) {
  const mins = Number(minutes) || 30;
  document.getElementById("homeIntervalStat").textContent = `${mins} MIN`;
  document.getElementById("cfgYtInterval").textContent = `${mins}m`;
  document.getElementById("cfgIgInterval").textContent = `${mins}m`;
}

function refreshHomeSummary() {
  document.getElementById("sumDiscord").textContent =
    document.getElementById("cfgDiscord").checked ? "ON" : "OFF";
  document.getElementById("sumWhatsapp").textContent =
    document.getElementById("cfgWhatsapp").checked ? "ON" : "OFF";
  document.getElementById("sumYoutube").textContent =
    document.getElementById("cfgYoutube").checked ? "ON" : "OFF";
  document.getElementById("sumInstagram").textContent =
    document.getElementById("cfgInstagram").checked ? "ON" : "OFF";
}

passSelect.addEventListener("change", () => {
  refreshIntervalLabels(passSelect.value);
});

["cfgDiscord", "cfgWhatsapp", "cfgYoutube", "cfgInstagram"].forEach((id) => {
  document.getElementById(id).addEventListener("change", refreshHomeSummary);
});

async function loadConfig() {
  const statusEl = document.getElementById("apiStatus");
  try {
    const res = await fetch(`${BACKEND_URL}/api/config`);
    const cfg = await res.json();

    document.getElementById("cfgBrand").value = cfg.businessName || "";
    document.getElementById("cfgPrompt").value = cfg.systemPrompt || "";
    document.getElementById("cfgDiscord").checked = Boolean(cfg.discordEnabled);
    document.getElementById("cfgWhatsapp").checked = Boolean(cfg.whatsappEnabled);

    if (cfg.youtubeEnabled !== undefined) {
      document.getElementById("cfgYoutube").checked = Boolean(cfg.youtubeEnabled);
    }
    if (cfg.instagramEnabled !== undefined) {
      document.getElementById("cfgInstagram").checked = Boolean(cfg.instagramEnabled);
    }
    if (cfg.pollIntervalMinutes) {
      passSelect.value = String(cfg.pollIntervalMinutes);
      refreshIntervalLabels(cfg.pollIntervalMinutes);
    }

    refreshHomeSummary();
    statusEl.textContent = "Online";
    statusEl.classList.add("ok");
  } catch {
    statusEl.textContent = "Offline / Waking";
    refreshHomeSummary();
  }

  try {
    const waRes = await fetch(`${BACKEND_URL}/api/wa-status`);
    const waData = await waRes.json();
    document.getElementById("cfgWaStatus").textContent = waData.connected
      ? "Connected"
      : "Unlinked";
  } catch {
    document.getElementById("cfgWaStatus").textContent = "Offline";
  }
}

async function persistSettings(feedbackIds) {
  const targets = feedbackIds.map((id) => document.getElementById(id));
  targets.forEach((el) => {
    el.style.color = "#C7B9A5";
    el.textContent = "Saving...";
  });

  const payload = {
    businessName: document.getElementById("cfgBrand").value.trim(),
    systemPrompt: document.getElementById("cfgPrompt").value.trim(),
    discordEnabled: document.getElementById("cfgDiscord").checked,
    whatsappEnabled: document.getElementById("cfgWhatsapp").checked,
    youtubeEnabled: document.getElementById("cfgYoutube").checked,
    instagramEnabled: document.getElementById("cfgInstagram").checked,
    pollIntervalMinutes: Number(passSelect.value)
  };

  refreshIntervalLabels(payload.pollIntervalMinutes);
  refreshHomeSummary();

  try {
    const res = await fetch(`${BACKEND_URL}/api/config`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const out = await res.json();
    if (out.success) {
      targets.forEach((el) => {
        el.style.color = "#87A96B";
        el.textContent = "Saved & synced.";
      });
    } else {
      targets.forEach((el) => {
        el.style.color = "#D5851F";
        el.textContent = out.error || "Save failed.";
      });
    }
  } catch (err) {
    targets.forEach((el) => {
      el.style.color = "#D5851F";
      el.textContent = err.message;
    });
  }
}

document.getElementById("saveBrainBtn").addEventListener("click", () => persistSettings(["saveMsg"]));
document.getElementById("saveChannelsBtn").addEventListener("click", () => persistSettings(["channelMsg"]));
document.getElementById("savePassBtn").addEventListener("click", () => persistSettings(["passMsg"]));
document.getElementById("quickSaveBtn").addEventListener("click", () => persistSettings(["saveMsg", "channelMsg", "passMsg"]));
document.getElementById("replayIntroBtn").addEventListener("click", startOpeningSequence);

startOpeningSequence();
loadConfig();