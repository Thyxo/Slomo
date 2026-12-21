// Slomo: "hypnotisk lyd" = tilskuerens sang strakt 40 gange. Skrues farten op til 40×, høres sangen.
// Sangen kommer fra relæets musik-kanal (feltet "music" i rummet, som relæet selv udfylder,
// når SecretKeys skriver sangnavnet, fx i Spotify). Se README.md.
(() => {
  'use strict';

  const params = new URLSearchParams(location.search);
  const CONFIG = {
    relay: 'https://relay-production-03f5.up.railway.app',
    room: (params.get('r') || 'keys').toLowerCase(),
    max: 40,
  };
  const testSrc = params.get('src'); // egen lydfil (til test)
  const fixedQ = params.get('q'); // sang i URL'en i stedet for relæet
  if (params.has('r') || params.has('q')) history.replaceState(null, '', location.pathname); // ryd URL'en

  const $ = (id) => document.getElementById(id);
  const app = $('app'), playBtn = $('play'), slider = $('speed');
  const loadedAt = Date.now();

  // ---------- lyd ----------
  let ctx = null, node = null, engine = null, analyser = null, gainNode = null;
  let ready = false, playing = false, wantPlay = false;
  let currentKey = null, loadingKey = null;
  let engineState = { speed: 1, elapsed: 0, total: 0, mix: 0 };
  let speed = 1;

  function setupContext() {
    if (ctx) return ctx;
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* ældre iOS */ }
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC({ latencyHint: 'playback' });
    gainNode = ctx.createGain();
    gainNode.gain.value = 0;
    analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    gainNode.connect(analyser);
    analyser.connect(ctx.destination);
    return ctx;
  }

  let nodeReady = null;
  function setupNode() {
    if (nodeReady) return nodeReady;
    setupContext();
    nodeReady = (async () => {
      if (ctx.audioWorklet && window.AudioWorkletNode) {
        try {
          await ctx.audioWorklet.addModule('stretch.js?v=2');
          node = new AudioWorkletNode(ctx, 'slomo', { numberOfInputs: 0, outputChannelCount: [2] });
          node.port.onmessage = (ev) => { engineState = ev.data; };
          node.connect(gainNode);
          return;
        } catch (e) { console.warn('worklet', e); }
      }
      // Fallback: ScriptProcessor på hovedtråden
      engine = new window.SlomoEngine(ctx.sampleRate, { max: CONFIG.max });
      node = ctx.createScriptProcessor(4096, 0, 2);
      node.onaudioprocess = (ev) => {
        const L = ev.outputBuffer.getChannelData(0);
        engine.render(L);
        ev.outputBuffer.getChannelData(1).set(L);
        engineState = engine.state();
      };
      node.connect(gainNode);
    })();
    return nodeReady;
  }

  function send(msg, transfer) {
    if (engine) {
      if (msg.data) engine.setData(msg.data);
      if (msg.speed != null) engine.setSpeed(msg.speed, msg.ramp || 0);
    } else if (node && node.port) node.port.postMessage(msg, transfer || []);
  }

  function mono(buf) {
    const n = buf.length, out = new Float32Array(n), ch = buf.numberOfChannels;
    for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) out[i] += d[i] / ch; }
    // Normalisér let, så alle sange ligger på samme niveau
    let peak = 0;
    for (let i = 0; i < n; i++) { const a = Math.abs(out[i]); if (a > peak) peak = a; }
    if (peak > 0.01) { const g = Math.min(4, 0.9 / peak); for (let i = 0; i < n; i++) out[i] *= g; }
    return out;
  }

  async function loadTrack(key, url) {
    if (key === currentKey || key === loadingKey) return;
    loadingKey = key;
    setupContext();
    try {
      const [res] = await Promise.all([fetch(url), setupNode()]);
      if (!res.ok) throw new Error('lyd ' + res.status);
      const raw = await res.arrayBuffer();
      const buf = await new Promise((ok, bad) => ctx.decodeAudioData(raw, ok, bad));
      if (loadingKey !== key) return; // en nyere sang er på vej
      const data = mono(buf);
      if (playing) { fade(0, 0.2); await new Promise((ok) => setTimeout(ok, 220)); }
      send({ data, speed }, [data.buffer]);
      if (playing) fade(1, 0.6);
      currentKey = key;
      ready = true;
      engineState = { speed, elapsed: 0, total: buf.duration * (CONFIG.max / speed), mix: 0 };
      updateUI();
      status();
      if (wantPlay) start();
    } catch (e) {
      console.warn('loadTrack', e);
      diag('Fejl: ' + e.message);
    } finally {
      if (loadingKey === key) loadingKey = null;
    }
  }

  function fade(to, sec) {
    const t = ctx.currentTime;
    gainNode.gain.cancelScheduledValues(t);
    gainNode.gain.setValueAtTime(gainNode.gain.value, t);
    gainNode.gain.linearRampToValueAtTime(to, t + sec);
  }

  async function start() {
    wantPlay = true;
    setupContext();
    try { await ctx.resume(); } catch { /* */ }
    if (!ready) { updateUI(); status(); return; }
    playing = true;
    fade(1, 1.2);
    updateUI();
    status();
  }

  function pause() {
    wantPlay = false;
    playing = false;
    if (ctx) {
      fade(0, 0.25);
      setTimeout(() => { if (!playing && !wantPlay && ctx.state === 'running') ctx.suspend(); }, 350);
    }
    updateUI();
    status();
  }

  playBtn.addEventListener('click', () => {
    // iOS: kontekst og lyd skal låses op inde i trykket
    setupContext();
    ctx.resume();
    setupNode();
    if (playing || wantPlay) pause(); else start();
  });

  // ---------- hastighed ----------
  const toSpeed = (v) => (v >= 990 ? CONFIG.max : Math.pow(CONFIG.max, v / 1000));
  const toSlider = (s) => Math.round((Math.log(s) / Math.log(CONFIG.max)) * 1000);
  function fmtSpeed(s) {
    if (s >= CONFIG.max - 0.05) return CONFIG.max + '×';
    if (s < 9.95) return (Math.round(s * 10) / 10).toString().replace('.', ',') + '×';
    return Math.round(s) + '×';
  }
  function setSpeed(s, ramp = 0, fromSlider = false) {
    speed = Math.min(CONFIG.max, Math.max(1, s));
    send({ speed, ramp });
    if (!fromSlider) slider.value = toSlider(speed);
    if (!ramp) engineState = { ...engineState, speed };
    updateUI();
    status();
  }
  slider.addEventListener('input', () => setSpeed(toSpeed(+slider.value), 0.15, true));

  // ---------- visning ----------
  function fmtTime(sec) {
    if (!isFinite(sec) || sec <= 0) return '0:00';
    sec = Math.floor(sec);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
  }
  function updateUI() {
    app.classList.toggle('loading', !ready);
    app.classList.toggle('playing', playing);
    app.classList.toggle('waiting', wantPlay && !ready);
    playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Afspil');
    const shown = engineState.speed || speed;
    $('speedVal').textContent = fmtSpeed(shown);
    slider.style.setProperty('--p', (+slider.value / 10) + '%');
    $('elapsed').textContent = fmtTime(engineState.elapsed);
    $('total').textContent = ready ? fmtTime(engineState.total) : '--:--';
  }

  const lvlData = new Uint8Array(256);
  let lvl = 1;
  setInterval(() => {
    if (engine) engineState = engine.state();
    if (analyser && playing) {
      analyser.getByteTimeDomainData(lvlData);
      let s = 0;
      for (let i = 0; i < lvlData.length; i++) { const v = (lvlData[i] - 128) / 128; s += v * v; }
      const rms = Math.sqrt(s / lvlData.length);
      lvl += (1 + Math.min(0.35, rms * 1.6) - lvl) * 0.25;
    } else lvl += (1 - lvl) * 0.1;
    app.style.setProperty('--lvl', lvl.toFixed(3));
    if (ready) updateUI();
  }, 80);

  // ---------- relæ ----------
  const base = `${CONFIG.relay}/r/${encodeURIComponent(CONFIG.room)}`;
  let roomState = {};
  const handled = new Set(JSON.parse(sessionStorage.getItem('slomo_done') || '[]'));

  function onState(state) {
    roomState = state || {};
    const m = roomState.music;
    if (!testSrc && !fixedQ && m && m.ok && m.id) {
      loadTrack('id:' + m.id, `${CONFIG.relay}/music/audio?id=${encodeURIComponent(m.id)}`);
      $('now').textContent = `Nu: ${m.title} – ${m.artist}` + (m.q ? ` (skrevet: "${m.q}")` : '');
    }
    if (!sheet.hidden && !$('q').value.trim()) showList(altsOf(m), m && m.q);
    const c = roomState.slomoCmd;
    if (c && c.id && !handled.has(c.id) && typeof c.at === 'number' && c.at > loadedAt - 2000) {
      handled.add(c.id);
      sessionStorage.setItem('slomo_done', JSON.stringify([...handled].slice(-30)));
      if (c.speed != null) setSpeed(+c.speed, +c.ramp || 0);
      if (c.play === true && ctx && ctx.state === 'running') start();
      if (c.play === false) pause();
    }
  }

  let es = null, sseOk = false;
  function connect() {
    try {
      es = new EventSource(`${base}/events?c=Slomo`);
      es.onopen = () => { sseOk = true; };
      es.onmessage = (ev) => { try { onState(JSON.parse(ev.data).state); } catch { /* */ } };
      es.onerror = () => { sseOk = false; };
    } catch { sseOk = false; }
  }
  async function poll() {
    if (sseOk) return;
    try { const r = await fetch(`${base}?c=Slomo`, { cache: 'no-store' }); onState((await r.json()).state); } catch { /* tavs */ }
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (!es || es.readyState === 2) connect(); poll(); } });

  // Status til dashboardet / andre apps (feltet "slomo")
  let statusTimer = null, lastStatus = 0;
  function status() {
    clearTimeout(statusTimer);
    const wait = Math.max(0, 1000 - (Date.now() - lastStatus));
    statusTimer = setTimeout(() => {
      lastStatus = Date.now();
      const state = playing ? 'spiller' : wantPlay ? 'venter' : ready ? 'klar' : 'henter';
      const body = JSON.stringify({ slomo: { state, speed: Math.round(speed * 10) / 10, track: currentKey, at: Date.now() } });
      fetch(`${base}?c=Slomo`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body }).catch(() => {});
    }, wait);
  }

  // ---------- skjult ark: hold 1 sek. på overskriften ----------
  const sheet = $('sheet');
  let holdT = null;
  $('title').addEventListener('pointerdown', () => { holdT = setTimeout(openSheet, 1000); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((t) => $('title').addEventListener(t, () => clearTimeout(holdT)));
  let openedAt = 0;
  function openSheet() {
    openedAt = Date.now();
    sheet.hidden = false;
    $('q').value = '';
    const m = roomState.music;
    showList(altsOf(m), m && m.q);
    diag();
  }
  // De 5 bud fra relæet (tilskueren kan have trykket på et af Spotifys forslag)
  const altsOf = (m) => (m && Array.isArray(m.alts) ? m.alts : []);
  $('sheetDone').addEventListener('click', () => { if (Date.now() - openedAt > 1000) sheet.hidden = true; });
  function diag(extra) {
    $('diag').textContent = `Rum ${CONFIG.room} · relæ ${sseOk ? 'live' : 'henter'} · ${ctx ? ctx.sampleRate + ' Hz' : 'lyd ikke startet'}` + (engine ? ' · fallback' : '') + (extra ? ' · ' + extra : '');
  }
  let searchT = null;
  $('q').addEventListener('input', () => {
    clearTimeout(searchT);
    const q = $('q').value.trim();
    if (q.length < 2) { $('results').innerHTML = ''; return; }
    searchT = setTimeout(async () => {
      try {
        const r = await fetch(`${CONFIG.relay}/music/search?q=${encodeURIComponent(q)}&limit=8`);
        const { tracks } = await r.json();
        showList(tracks, q);
      } catch { diag('søgning fejlede'); }
    }, 300);
  });
  function showList(tracks, q) {
    const ul = $('results');
    ul.innerHTML = '';
    const cur = roomState.music && roomState.music.id;
    for (const t of tracks) {
      const li = document.createElement('li');
      const img = document.createElement('img');
      img.src = (t.art || '').replace('600x600', '100x100');
      img.alt = '';
      const div = document.createElement('div');
      div.textContent = (t.id === cur ? '✓ ' : '') + t.title;
      const small = document.createElement('small');
      small.textContent = t.artist;
      div.appendChild(small);
      li.append(img, div);
      li.addEventListener('click', () => pick(t, q || t.title));
      ul.appendChild(li);
    }
  }
  function pick(t, q) {
    const old = roomState.music;
    const alts = altsOf(old).length ? altsOf(old) : [];
    const music = { q, at: Date.now(), src: 'slomo', ok: true, id: t.id, title: t.title, artist: t.artist, album: t.album || '', art: t.art || '', alts };
    fetch(`${base}?c=Slomo`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ music }) }).catch(() => {});
    onState({ ...roomState, music });
    sheet.hidden = true;
  }

  // ---------- start ----------
  if (testSrc) loadTrack('src:' + testSrc, testSrc);
  else if (fixedQ) loadTrack('q:' + fixedQ, `${CONFIG.relay}/music/audio?q=${encodeURIComponent(fixedQ)}`);
  connect();
  poll();
  setInterval(poll, 4000);
  updateUI();

  if ('mediaSession' in navigator) {
    try { navigator.mediaSession.metadata = new MediaMetadata({ title: 'Hypnotisk lyd', artist: '' }); } catch { /* */ }
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
