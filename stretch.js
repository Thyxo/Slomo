// Slomo-motoren: strækker lyden op til 40 gange uden at sænke tonen (Paulstretch-princippet:
// vindue → FFT → tilfældige faser → tilbage, lagt ovenpå hinanden). Ved fuld fart (40×)
// tones der over i den ægte lyd, så sangen høres præcis som den er.
//
// Samme fil bruges tre steder:
//   - som AudioWorklet-modul (registerProcessor findes)
//   - som almindeligt <script> (fallback med ScriptProcessor): window.SlomoMixer
//   - i Node-testen: module.exports

class SlomoEngine {
  constructor(sampleRate, opts = {}) {
    this.sr = sampleRate;
    this.max = opts.max || 40; // 1× = 40 gange langsommere, 40× = normal fart
    let N = 1;
    while (N < sampleRate * 0.17) N <<= 1; // ca. 0,17-0,34 s (8192 ved 44,1/48 kHz)
    this.N = N;
    this.H = N >> 1;
    this.win = new Float32Array(N);
    for (let i = 0; i < N; i++) this.win[i] = Math.sin(Math.PI * (i + 0.5) / N); // √Hann: summen af w² = 1
    this.gain = Math.SQRT2;
    this.re = new Float64Array(N);
    this.im = new Float64Array(N);
    this.cos = new Float64Array(N >> 1);
    this.sin = new Float64Array(N >> 1);
    for (let i = 0; i < N >> 1; i++) { this.cos[i] = Math.cos(-2 * Math.PI * i / N); this.sin[i] = Math.sin(-2 * Math.PI * i / N); }
    this.rev = new Uint32Array(N);
    const bits = Math.log2(N);
    for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); this.rev[i] = r; }
    this.acc = new Float32Array(N); // overlap-add
    this.ready = new Float32Array(this.H);
    this.readyAt = this.H; // alt brugt
    this.data = null;
    this.pos = 0; // læseposition i den originale lyd (samples)
    this.speed = 1;
    this.target = 1;
    this.rampPerSample = 0; // log-hastighed pr. sample
    this.mix = 0; // 0 = strakt, 1 = ægte lyd
    this.dpos = 0;
    this.seed = 12345;
  }

  // Ny lyd fra et bestemt sted (sekunder). phase forskyder FFT-rammerne, så to motorer ikke regner samtidig.
  setData(data, atSec = 0, phase = this.H) {
    this.data = data && data.length > this.N ? data : null;
    const L = this.data ? this.data.length : 1;
    this.pos = Math.floor(atSec * this.sr) % L;
    this.dpos = this.pos;
    this.acc.fill(0);
    this.ready.fill(0);
    this.readyAt = phase;
    this.mix = 0;
  }

  // Hastighed 1…max. ramp = sekunder til at nå målet (0 = straks).
  setSpeed(s, ramp = 0) {
    this.target = Math.min(this.max, Math.max(1, s));
    if (!ramp) { this.speed = this.target; this.rampPerSample = 0; return; }
    const d = Math.abs(Math.log(this.target) - Math.log(this.speed));
    this.rampPerSample = d / (ramp * this.sr) || 0;
  }

  // Tilbage til 0:00. Klikker ikke: de strakte rammer har tilfældige faser og ligger over hinanden.
  restart() { if (this.mix === 0) this.pos = 0; }

  get stretch() { return this.max / this.speed; }
  get duration() { return this.data ? this.data.length / this.sr : 0; }

  rand() { // hurtig, deterministisk (xorshift)
    let x = this.seed; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; this.seed = x >>> 0;
    return this.seed / 4294967296;
  }

  fft(re, im, inverse) {
    const N = this.N, rev = this.rev;
    for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    const sgn = inverse ? -1 : 1;
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1, step = N / size;
      for (let s = 0; s < N; s += size) {
        for (let k = 0; k < half; k++) {
          const c = this.cos[k * step], si = sgn * this.sin[k * step];
          const a = s + k, b = a + half;
          const tr = re[b] * c - im[b] * si, ti = re[b] * si + im[b] * c;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
      }
    }
  }

  frame() {
    const N = this.N, H = this.H, d = this.data, L = d.length, re = this.re, im = this.im, w = this.win;
    let p = Math.floor(this.pos) % L;
    for (let i = 0; i < N; i++) { re[i] = d[p] * w[i]; im[i] = 0; if (++p >= L) p = 0; }
    this.fft(re, im, false);
    re[0] = Math.abs(re[0]); im[0] = 0;
    for (let k = 1; k < N >> 1; k++) {
      const m = Math.hypot(re[k], im[k]), ph = this.rand() * 2 * Math.PI;
      re[k] = m * Math.cos(ph); im[k] = m * Math.sin(ph);
      re[N - k] = re[k]; im[N - k] = -im[k];
    }
    re[N >> 1] = Math.abs(re[N >> 1]); im[N >> 1] = 0;
    this.fft(re, im, true);
    const acc = this.acc, g = this.gain / N;
    for (let i = 0; i < N; i++) acc[i] += re[i] * w[i] * g;
    this.ready.set(acc.subarray(0, H));
    acc.copyWithin(0, H);
    acc.fill(0, N - H);
    this.readyAt = 0;
    this.pos = (this.pos + H / this.stretch) % L;
  }

  // Fylder out (Float32Array) med n samples.
  render(out, n = out.length) {
    const d = this.data;
    if (!d) { out.fill(0, 0, n); return; }
    const L = d.length, fade = 1 / (0.45 * this.sr);
    for (let i = 0; i < n; i++) {
      if (this.rampPerSample && this.speed !== this.target) {
        const ls = Math.log(this.speed), lt = Math.log(this.target);
        const nl = ls < lt ? Math.min(lt, ls + this.rampPerSample) : Math.max(lt, ls - this.rampPerSample);
        this.speed = Math.exp(nl);
        if (this.speed === this.target) this.rampPerSample = 0;
      }
      const full = this.speed >= this.max * 0.999;
      if (full && this.mix === 0) this.dpos = this.pos = 0; // den ægte lyd høres altid fra starten
      this.mix = full ? Math.min(1, this.mix + fade) : Math.max(0, this.mix - fade);
      let s = 0;
      if (this.mix < 1) {
        if (this.readyAt >= this.H) this.frame();
        s = this.ready[this.readyAt++] * (1 - this.mix);
      }
      if (this.mix > 0) {
        const j = Math.floor(this.dpos);
        s += d[j] * this.mix;
        this.dpos += 1;
        if (this.dpos >= L) this.dpos -= L;
        if (this.mix >= 1) this.pos = this.dpos; // går vi ned i fart igen, fortsætter vi herfra
      }
      out[i] = s > 1 ? 1 : s < -1 ? -1 : s;
    }
  }

  state() {
    const dur = this.duration, st = this.stretch;
    const p = this.mix >= 1 ? this.dpos : this.pos;
    return { speed: this.speed, elapsed: (p / this.sr) * st, total: dur * st, mix: this.mix };
  }
}

// To motorer, så en ny sang kan glide ind over den gamle (lige kraftigt hele vejen).
class SlomoMixer {
  constructor(sampleRate, opts = {}) {
    this.sr = sampleRate;
    this.cur = new SlomoEngine(sampleRate, opts);
    this.next = new SlomoEngine(sampleRate, opts);
    this.next.seed = 987654;
    this.key = null;      // den sang, der spiller helt alene
    this.nextKey = null;  // den, der er på vej ind
    this.x = 0;           // hvor langt overgangen er (0…1)
    this.step = 0;
    this.pending = null;
    this.tmp = new Float32Array(4096);
  }

  setTrack(data, key, fade = 0) {
    const c = this.cur;
    if (!c.data || !fade) {
      const sec = c.data ? c.pos / c.sr : 0;
      c.setData(data, sec); // tiden på skærmen løber videre
      if (c.speed >= c.max * 0.999) c.mix = 1;
      this.key = key; this.nextKey = null; this.x = 0; this.pending = null; this.next.data = null;
      return;
    }
    if (this.nextKey != null) { this.pending = { data, key, fade }; return; } // vent på den igangværende
    this.begin(data, key, fade);
  }

  begin(data, key, fade) {
    const c = this.cur, n = this.next;
    n.setData(data, (c.mix >= 1 ? c.dpos : c.pos) / c.sr, (c.readyAt + (c.H >> 1)) % c.H);
    n.speed = c.speed; n.target = c.target; n.rampPerSample = c.rampPerSample;
    if (c.speed >= c.max * 0.999) n.mix = 1;
    this.nextKey = key; this.x = 0; this.step = 1 / (fade * this.sr);
  }

  setSpeed(s, ramp) { this.cur.setSpeed(s, ramp); this.next.setSpeed(s, ramp); }
  restart() { this.cur.restart(); this.next.restart(); }

  render(out, n = out.length) {
    this.cur.render(out, n);
    if (this.nextKey == null) return;
    const t = this.tmp;
    this.next.render(t, n);
    let x = this.x;
    for (let i = 0; i < n; i++) {
      x = Math.min(1, x + this.step);
      const a = (x * x * (3 - 2 * x)) * Math.PI / 2; // blød start og slut, samme styrke undervejs
      const s = out[i] * Math.cos(a) + t[i] * Math.sin(a);
      out[i] = s > 1 ? 1 : s < -1 ? -1 : s;
    }
    this.x = x;
    if (x >= 1) {
      const old = this.cur;
      this.cur = this.next; this.next = old; old.data = null;
      this.key = this.nextKey; this.nextKey = null; this.x = 0;
      if (this.pending) { const p = this.pending; this.pending = null; this.begin(p.data, p.key, p.fade); }
    }
  }

  state() { return { ...this.cur.state(), key: this.key, nextKey: this.nextKey, fade: this.x }; }
}

if (typeof registerProcessor === 'function') {
  registerProcessor('slomo', class extends AudioWorkletProcessor {
    constructor() {
      super();
      this.e = new SlomoMixer(sampleRate);
      this.n = 0;
      this.port.onmessage = (ev) => {
        const m = ev.data;
        if (m.restart) this.e.restart();
        if (m.speed != null) this.e.setSpeed(m.speed, m.ramp || 0);
        if (m.data) this.e.setTrack(m.data, m.key, m.fade || 0);
      };
    }
    process(_in, outputs) {
      const out = outputs[0];
      this.e.render(out[0]);
      for (let c = 1; c < out.length; c++) out[c].set(out[0]);
      if ((this.n += out[0].length) > sampleRate / 5) { this.n = 0; this.port.postMessage(this.e.state()); }
      return true;
    }
  });
} else if (typeof module === 'object' && module.exports) {
  module.exports = { SlomoEngine, SlomoMixer };
} else if (typeof window === 'object') {
  window.SlomoMixer = SlomoMixer;
}
