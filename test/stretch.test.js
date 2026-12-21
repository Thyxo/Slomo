// node test/stretch.test.js
const assert = require('assert');
const { SlomoEngine } = require('../stretch.js');
const sr = 44100;
const data = new Float32Array(sr * 2);
for (let i = 0; i < data.length; i++) data[i] = 0.5 * Math.sin(2 * Math.PI * 440 * i / sr);
const rms = (a) => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length);
function freq(a) { // nulgennemgange
  let z = 0; for (let i = 1; i < a.length; i++) if (a[i - 1] < 0 && a[i] >= 0) z++;
  return z / (a.length / sr);
}
const e = new SlomoEngine(sr);
assert.strictEqual(e.N, 8192);
e.setData(data);
const out = new Float32Array(sr * 2);
const t0 = Date.now();
e.render(out);
const ms = Date.now() - t0;
const tail = out.subarray(sr / 2);
console.log('1×: rms', rms(tail).toFixed(3), 'Hz', freq(tail).toFixed(0), 'pos', (e.pos / sr).toFixed(3) + ' s', ms + ' ms for 2 s lyd');
assert(Math.abs(rms(tail) - rms(data)) < 0.12, 'niveau bevares');
assert(Math.abs(freq(tail) - 440) < 25, 'tonen bevares');
assert(Math.abs(e.pos / sr - 2 / 40) < 0.02, 'input går 40 gange langsommere');
const s = e.state();
assert(Math.abs(s.total - 80) < 0.01, 'total = 2 s × 40');
// fuld fart → ægte lyd
e.setSpeed(40, 0);
const o2 = new Float32Array(sr);
e.render(o2);
const end = o2.subarray(sr * 0.6);
const j0 = Math.floor(e.dpos) - end.length;
let maxErr = 0;
for (let i = 0; i < end.length; i++) maxErr = Math.max(maxErr, Math.abs(end[i] - data[(j0 + i + data.length) % data.length]));
console.log('40×: maks afvigelse fra original', maxErr.toExponential(2));
assert(maxErr < 1e-6, 'ved 40× er lyden den ægte');
// ramp tilbage
e.setSpeed(1, 0.5);
e.render(new Float32Array(sr));
assert.strictEqual(e.speed, 1);
assert(e.mix === 0);
console.log('ok');
