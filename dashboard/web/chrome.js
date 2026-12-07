window.OL = window.OL || {};
OL.chrome = (function () {
  'use strict';

  const PREFS_KEY = 'hermes-office-prefs-v1';
  const BOOT_KEY = 'hermes-office-boot-v1';
  const DEFAULT_PREFS = { crt: true, pixelScale: 1, sound: true };
  let prefs = Object.assign({}, DEFAULT_PREFS);
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) prefs = Object.assign({}, DEFAULT_PREFS, JSON.parse(raw));
  } catch (e) { /* storage unavailable — non-fatal */ }
  function savePrefs() { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (e) {} }
  const reducedMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // The renderer lives in app.js; it registers its pixel-scale applier here so
  // the DISPLAY panel and the debug setPref hook can re-apply it without a
  // direct dependency on the renderer.
  let applyPixelScaleHook = null;
  function setPixelScaleApplier(fn) { applyPixelScaleHook = fn; }

  // ================= Retro chrome: chiptune SFX, CRT, boot, toasts =================
  // ---- Chiptune SFX (WebAudio, first user gesture only) ----
  // Autoplay policy: the AudioContext is created lazily on the first
  // pointerdown/keydown. window.__sfxState is 'idle' before that gesture and
  // 'ready' after — never create a context at load.
  window.__sfxState = 'idle';
  let sfxCtx = null, sfxGain = null;
  const SFX_DEFS = {
    hover:  { type: 'square',   f0: 740,  f1: 880,  dur: 0.045, vol: 0.10 },
    select: { type: 'square',   f0: 523,  f1: 784,  dur: 0.07,  vol: 0.16 },
    place:  { type: 'square',   f0: 392,  f1: 523,  dur: 0.09,  vol: 0.20 },
    delete: { type: 'sawtooth', f0: 330,  f1: 110,  dur: 0.14,  vol: 0.16 },
    error:  { type: 'sawtooth', f0: 160,  f1: 80,   dur: 0.18,  vol: 0.20 },
    undo:   { type: 'triangle', f0: 660,  f1: 330,  dur: 0.09,  vol: 0.16 },
    redo:   { type: 'triangle', f0: 330,  f1: 660,  dur: 0.09,  vol: 0.16 },
    seat:   { type: 'square',   f0: 587,  f1: 880,  dur: 0.12,  vol: 0.18 }
  };
  function sfxEnsure() {
    if (sfxCtx || window.__sfxState === 'ready') return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      sfxCtx = new AC();
      sfxGain = sfxCtx.createGain();
      sfxGain.gain.value = 0.06;                 // master gain low
      sfxGain.connect(sfxCtx.destination);
      window.__sfxState = 'ready';
    } catch (e) { /* audio unavailable — non-fatal */ }
  }
  function sfx(kind) {
    if (!prefs.sound) return;
    sfxEnsure();
    if (!sfxCtx || !sfxGain) return;
    const d = SFX_DEFS[kind];
    if (!d) return;
    const t0 = sfxCtx.currentTime;
    const osc = sfxCtx.createOscillator();
    osc.type = d.type;
    osc.frequency.setValueAtTime(d.f0, t0);
    osc.frequency.exponentialRampToValueAtTime(d.f1, t0 + d.dur);
    const g = sfxCtx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(d.vol, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + d.dur);
    osc.connect(g); g.connect(sfxGain);
    osc.start(t0); osc.stop(t0 + d.dur + 0.02);
  }
  // Arm the AudioContext on the first gesture only.
  window.addEventListener('pointerdown', sfxEnsure, { once: true, capture: true });
  window.addEventListener('keydown', sfxEnsure, { once: true, capture: true });

  // ---- CRT overlay + DISPLAY panel (persisted prefs) ----
  function applyCrt() {
    let crt = document.getElementById('crt');
    if (prefs.crt) {
      if (!crt) {
        crt = document.createElement('div');
        crt.id = 'crt';
        crt.setAttribute('aria-hidden', 'true');
        document.body.appendChild(crt);
      }
    } else if (crt) {
      crt.remove();
    }
    const btn = document.getElementById('disp-crt');
    if (btn) btn.classList.toggle('active', !!prefs.crt);
  }
  function applyPixelButton() {
    const btn = document.getElementById('disp-pix');
    if (btn) {
      btn.textContent = prefs.pixelScale === 0.5 ? 'Pix 2x' : 'Pix 1x';
      btn.classList.toggle('active', prefs.pixelScale === 0.5);
    }
  }
  function applySoundButton() {
    const btn = document.getElementById('disp-snd');
    if (btn) btn.classList.toggle('active', !!prefs.sound);
  }
  const dispCrt = document.getElementById('disp-crt');
  const dispPix = document.getElementById('disp-pix');
  const dispSnd = document.getElementById('disp-snd');
  if (dispCrt) dispCrt.addEventListener('click', () => { prefs.crt = !prefs.crt; savePrefs(); applyCrt(); sfx('select'); });
  if (dispPix) dispPix.addEventListener('click', () => { prefs.pixelScale = prefs.pixelScale === 0.5 ? 1 : 0.5; savePrefs(); if (applyPixelScaleHook) applyPixelScaleHook(); applyPixelButton(); sfx('select'); });
  if (dispSnd) dispSnd.addEventListener('click', () => { prefs.sound = !prefs.sound; savePrefs(); applySoundButton(); sfx('select'); });
  applyCrt(); applyPixelButton(); applySoundButton();

  // Throttled hover blips over UI rows/tiles (short, quiet).
  let _lastHoverBlip = 0;
  document.addEventListener('pointerover', e => {
    if (window.__sfxState !== 'ready') return;
    const t = e.target;
    if (!t || !t.closest) return;
    if (!t.closest('.sel-row, .r-item, .model-btn, .cat-tab, .tab, .top-btn')) return;
    const now = performance.now();
    if (now - _lastHoverBlip < 120) return;
    _lastHoverBlip = now;
    sfx('hover');
  }, true);

  // ---- Boot splash (first load only, persisted dismissal) ----
  const bootEl = document.getElementById('boot');
  const bootTitle = document.getElementById('boot-title');
  function initBoot() {
    if (!bootEl) return;
    let seen = false;
    try { seen = localStorage.getItem(BOOT_KEY) === '1'; } catch (e) {}
    if (seen) return;
    bootEl.hidden = false;
    const TEXT = 'HERMES OFFICE';
    let i = 0;
    if (reducedMotion) { bootTitle.textContent = TEXT; }
    else {
      const iv = setInterval(() => {
        i++;
        bootTitle.textContent = TEXT.slice(0, i);
        if (i >= TEXT.length) clearInterval(iv);
      }, 110);
    }
    const dismiss = () => {
      if (bootEl.hidden) return;
      bootEl.hidden = true;
      try { localStorage.setItem(BOOT_KEY, '1'); } catch (e) {}
      sfx('select');
    };
    window.addEventListener('keydown', dismiss, { once: true });
    window.addEventListener('pointerdown', dismiss, { once: true });
  }
  initBoot();

  // ---- Game-style toast banners (max 2, auto-dismiss ~2s, stepped slide) ----
  const toastBox = document.getElementById('toasts');
  function toast(text) {
    if (!toastBox) return;
    while (toastBox.children.length >= 2) toastBox.firstChild.remove();
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = text;
    toastBox.appendChild(t);
    setTimeout(() => t.classList.add('out'), 2000);
    setTimeout(() => { if (t.parentNode) t.parentNode.removeChild(t); }, 2400);
  }

  function setPref(k, v) {
    if (!(k in prefs)) return;
    prefs[k] = v;
    savePrefs();
    if (k === 'crt') applyCrt();
    if (k === 'pixelScale') { if (applyPixelScaleHook) applyPixelScaleHook(); applyPixelButton(); }
    if (k === 'sound') applySoundButton();
  }

  return {
    sfx: sfx,
    toast: toast,
    get prefs() { return prefs; },
    bootKey: BOOT_KEY,
    setPref: setPref,
    setPixelScaleApplier: setPixelScaleApplier,
  };
})();