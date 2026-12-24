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
    fadeSlow: 12, // sek. overgang, mens lyden er langsom
    fadeFast: 4, // sek. overgang, når farten er skruet op (sangen kan genkendes)
    freshMs: 30 * 60000, // en sang, der er skrevet for længere siden, hører til et gammelt show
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
  let currentKey = null, loadingKey = null; // sendt til motoren / på vej fra nettet
  let heardKey = null, heardSince = 0; // den sang, der faktisk høres (overgangen er færdig)
  const DEFAULT_KEY = 'standard';
  const tracks = { [DEFAULT_KEY]: { title: 'Hypnotisk lyd', artist: '', typed: false, sign: 0 } };
  let signCount = 0;
  const SIGNS = ['/', '·', '–']; // tegnet mellem tiderne: standardlyd, skrevet sang, næste skrevne sang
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
          await ctx.audioWorklet.addModule('stretch.js?v=4');
          node = new AudioWorkletNode(ctx, 'slomo', { numberOfInputs: 0, outputChannelCount: [2] });
          node.port.onmessage = (ev) => { gotState(ev.data); };
          node.connect(gainNode);
          return;
        } catch (e) { console.warn('worklet', e); }
      }
      // Fallback: ScriptProcessor på hovedtråden
      engine = new window.SlomoMixer(ctx.sampleRate, { max: CONFIG.max });
      node = ctx.createScriptProcessor(4096, 0, 2);
      node.onaudioprocess = (ev) => {
        const L = ev.outputBuffer.getChannelData(0);
        engine.render(L);
        ev.outputBuffer.getChannelData(1).set(L);
        gotState(engine.state());
      };
      node.connect(gainNode);
    })();
    return nodeReady;
  }

  function send(msg, transfer) {
    if (engine) {
      if (msg.restart) engine.restart();
      if (msg.speed != null) engine.setSpeed(msg.speed, msg.ramp || 0);
      if (msg.data) engine.setTrack(msg.data, msg.key, msg.fade || 0);
    } else if (node && node.port) node.port.postMessage(msg, transfer || []);
  }

  function mono(buf) {
    const n = buf.length, out = new Float32Array(n), ch = buf.numberOfChannels;
    for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) out[i] += d[i] / ch; }
    return level(out);
  }

  // Samme lydstyrke (RMS) på alle sange, så et skift ikke kan høres på styrken
  function level(out) {
    let peak = 0, sum = 0;
    for (let i = 0; i < out.length; i++) { const a = Math.abs(out[i]); if (a > peak) peak = a; sum += a * a; }
    const rms = Math.sqrt(sum / out.length);
    if (rms > 0.001) { const g = Math.min(0.15 / rms, 0.95 / peak); for (let i = 0; i < out.length; i++) out[i] *= g; }
    return out;
  }

  // Giv motoren en ny lyd. Spiller der noget, glider den ind over den gamle.
  function play(key, data) {
    const fadeSec = playing ? (speed > 8 ? CONFIG.fadeFast : CONFIG.fadeSlow) : 0;
    const dur = data.length / ctx.sampleRate;
    currentKey = key;
    ready = true;
    send({ data, key, speed, fade: fadeSec }, [data.buffer]);
    if (!fadeSec) gotState({ speed, elapsed: engineState.elapsed || 0, total: dur * (CONFIG.max / speed), mix: 0, key, nextKey: null });
    updateUI();
    if (wantPlay && !playing) start();
  }

  function gotState(st) {
    // en besked sendt, før motoren fik den nye lyd, må ikke melde den gamle sang igen
    if (!playing && st.key !== currentKey) return;
    engineState = st;
    if (st.key && st.key !== heardKey) {
      heardKey = st.key;
      heardSince = Date.now();
      $('sep').textContent = SIGNS[(tracks[heardKey] || {}).sign || 0]; // diskret tegn: ny sang er helt inde
      status();
    }
  }

  async function loadTrack(key, url, info) {
    if (key === currentKey) { loadingKey = null; return; }
    if (key === loadingKey) return;
    loadingKey = key;
    setupContext();
    for (let attempt = 0; attempt < 4 && loadingKey === key; attempt++) {
      try {
        const [res] = await Promise.all([fetch(url), setupNode()]);
        if (!res.ok) throw new Error('lyd ' + res.status);
        const raw = await res.arrayBuffer();
        const buf = await new Promise((ok, bad) => ctx.decodeAudioData(raw, ok, bad));
        if (loadingKey !== key) return; // en nyere sang er på vej
        if (!tracks[key]) tracks[key] = { ...info, sign: 1 + (signCount++ % 2) }; // · – · …
        loadingKey = null;
        play(key, mono(buf));
        return;
      } catch (e) {
        console.warn('loadTrack', e);
        diag('Fejl: ' + e.message);
        await new Promise((ok) => setTimeout(ok, 1200 * (attempt + 1)));
      }
    }
    if (loadingKey === key) loadingKey = null;
  }

  // ---------- standardlyden: et lille roligt klaverstykke, der laves på telefonen (kræver ikke net) ----------
  // 24 sek. = 16:00 på skærmen ved 1×. Sange er ca. 30 sek. = 20:00, så længden viser også, om der er skiftet.
  async function loadDefault() {
    if (currentKey === DEFAULT_KEY) return;
    loadingKey = null;
    setupContext();
    const sr = ctx.sampleRate, dur = 24;
    const OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const o = new OC(1, dur * sr, sr);
    const bus = o.createBiquadFilter();
    bus.type = 'lowpass'; bus.frequency.value = 3600; bus.connect(o.destination);
    const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
    const note = (m, t, len, vol, type, attack) => {
      if (t >= dur) return;
      const osc = o.createOscillator(), g = o.createGain();
      osc.type = type; osc.frequency.value = hz(m);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vol, t + attack);
      g.gain.exponentialRampToValueAtTime(0.0008, t + len);
      osc.connect(g); g.connect(bus);
      osc.start(t); osc.stop(Math.min(dur, t + len));
    };
    const chords = [[57, 60, 64, 67], [53, 57, 60, 64], [48, 55, 60, 64], [55, 59, 62, 69]]; // Am7 F C G
    const tune = [76, 74, 72, 71, 72, 69, 67, 64, 76, 79, 76, 74, 71, 74, 72, 71];
    for (let bar = 0; bar < 8; bar++) {
      const t = bar * 3, c = chords[bar % 4];
      note(c[0] - 12, t, 3, 0.3, 'triangle', 0.02);
      c.forEach((m) => note(m, t, 3.2, 0.09, 'triangle', 0.35));
      for (let i = 0; i < 8; i++) note(c[[0, 2, 1, 3, 2, 1, 3, 2][i]] + 12, t + i * 0.375, 1.4, 0.13, 'triangle', 0.008);
      for (let i = 0; i < 2; i++) { note(tune[bar * 2 + i], t + i * 1.5, 2.2, 0.2, 'sine', 0.012); note(tune[bar * 2 + i] + 12, t + i * 1.5, 1, 0.05, 'sine', 0.008); }
    }
    const done = new Promise((ok) => { o.oncomplete = (e) => ok(e.renderedBuffer); });
    o.startRendering();
    const [buf] = await Promise.all([done, setupNode()]);
    if (currentKey) { if (!wantDefault) return; } // en rigtig sang nåede først
    wantDefault = false;
    play(DEFAULT_KEY, level(new Float32Array(buf.getChannelData(0))));
  }
  let wantDefault = false;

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
  // restart: lyden begynder forfra (0:00). Ved 40× starter motoren selv den ægte lyd fra starten.
  function setSpeed(s, ramp = 0, fromSlider = false, restart = false) {
    const old = engineState.speed || speed;
    speed = Math.min(CONFIG.max, Math.max(1, s));
    send({ speed, ramp, restart });
    if (!fromSlider) slider.value = toSlider(speed);
    // på pause melder motoren ikke noget: regn tiderne om her
    if (!ramp || !playing) engineState = { ...engineState, speed, elapsed: engineState.elapsed * old / speed, total: engineState.total * old / speed };
    if (restart) engineState = { ...engineState, elapsed: 0 };
    updateUI();
    status();
  }
  // Skubbes farten frem, starter lyden forfra: én gang pr. træk, og først når det tydeligt går opad
  let dragLow = null; // laveste fart i dette træk. 0 = allerede startet forfra
  const dragEnd = () => { dragLow = null; };
  slider.addEventListener('pointerdown', dragEnd);
  slider.addEventListener('change', dragEnd);
  slider.addEventListener('input', () => {
    const s = toSpeed(+slider.value);
    if (dragLow === null) dragLow = speed;
    const restart = dragLow > 0 && s > dragLow * 1.05;
    dragLow = restart || !dragLow ? 0 : Math.min(dragLow, s);
    setSpeed(s, 0.15, true, restart);
  });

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

  let ignoreBefore = 0; // sange skrevet før en nulstilling
  function onState(state) {
    roomState = state || {};
    const c = roomState.slomoCmd;
    if (c && c.id && !handled.has(c.id) && typeof c.at === 'number' && c.at > loadedAt - 2000) {
      handled.add(c.id);
      sessionStorage.setItem('slomo_done', JSON.stringify([...handled].slice(-30)));
      if (c.reset) { ignoreBefore = c.at; wantDefault = true; loadDefault(); }
      if (c.speed != null) setSpeed(+c.speed, +c.ramp || 0, false, +c.speed > speed);
      if (c.play === true && ctx && ctx.state === 'running') start();
      if (c.play === false) pause();
    }
    const m = roomState.music;
    const fresh = m && m.at > ignoreBefore && Date.now() - m.at < CONFIG.freshMs;
    if (!testSrc && !fixedQ && fresh && m.ok && m.id) {
      wantDefault = false;
      loadTrack('id:' + m.id, `${CONFIG.relay}/music/audio?id=${encodeURIComponent(m.id)}`, { title: m.title, artist: m.artist, typed: true });
      $('now').textContent = `Valgt: ${m.title} – ${m.artist}` + (m.q ? ` (skrevet: "${m.q}")` : '');
    }
    if (!sheet.hidden && !$('q').value.trim()) showList(altsOf(m), m && m.q);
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

  // Status til uret, dashboardet og andre apps (feltet "slomo"): hvilken sang der høres lige nu
  const dev = Math.random().toString(36).slice(2, 8);
  let statusTimer = null, lastStatus = 0;
  function statusBody() {
    const t = tracks[heardKey] || {};
    const r = (x) => Math.round((x || 0) * 10) / 10;
    return JSON.stringify({ slomo: {
      state: playing ? 'spiller' : wantPlay ? 'venter' : heardKey ? 'pause' : 'henter', speed: r(speed), track: heardKey,
      title: t.title || '', artist: t.artist || '', typed: !!t.typed, since: heardSince,
      elapsed: r(engineState.elapsed), total: r(engineState.total), dev, at: Date.now(),
    } });
  }
  function status() {
    // En side, der bare ligger åben, må ikke overskrive den telefon, der spiller
    const o = roomState.slomo;
    if (!playing && o && o.state === 'spiller' && o.dev !== dev && Date.now() - o.at < CONFIG.freshMs) return;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      lastStatus = Date.now();
      fetch(`${base}?c=Slomo`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: statusBody() }).catch(() => {});
    }, Math.max(30, 1000 - (Date.now() - lastStatus)));
  }
  window.addEventListener('pagehide', () => {
    if (!playing) return;
    pause();
    clearTimeout(statusTimer);
    try { navigator.sendBeacon(`${base}?c=Slomo`, statusBody()); } catch { /* */ }
  });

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
  if (testSrc) loadTrack('src:' + testSrc, testSrc, { title: testSrc, artist: '', typed: true });
  else if (fixedQ) loadTrack('q:' + fixedQ, `${CONFIG.relay}/music/audio?q=${encodeURIComponent(fixedQ)}`, { title: fixedQ, artist: '', typed: true });
  else loadDefault();
  connect();
  poll();
  setInterval(poll, 4000);
  updateUI();

  if ('mediaSession' in navigator) {
    try { navigator.mediaSession.metadata = new MediaMetadata({ title: 'Hypnotisk lyd', artist: '' }); } catch { /* */ }
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
