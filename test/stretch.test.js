// node test/stretch.test.js
const assert = require('assert');
const { SlomoEngine, SlomoMixer } = require('../stretch.js');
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

// overgang mellem to sange: samme styrke hele vejen, tiden løber videre, og den nye er alene til sidst
for (const speed of [1, 40]) {
  const mk = (hz, sec) => { const d = new Float32Array(sr * sec); for (let i = 0; i < d.length; i++) d[i] = 0.2 * Math.sin(2 * Math.PI * hz * i / sr) + 0.1 * Math.sin(2 * Math.PI * hz * 1.5 * i / sr); return d; };
  const m = new SlomoMixer(sr);
  m.setSpeed(speed, 0);
  const A = mk(330, 6), B = mk(523, 9);
  m.setTrack(A, 'a', 0);
  m.render(new Float32Array(sr * 3));
  const before = m.state().elapsed;
  m.setTrack(B, 'b', 4);
  m.setTrack(mk(700, 5), 'c', 2); // kommer midt i overgangen: venter
  assert.strictEqual(m.state().key, 'a');
  assert.strictEqual(m.state().nextKey, 'b');
  const lv = [], block = new Float32Array(128);
  let jump = 0, last = null;
  for (let s = 0; s < 8; s++) {
    let sum = 0, n = 0;
    for (let i = 0; i < sr / 2; i += 128) { m.render(block); for (const v of block) { if (last !== null) jump = Math.max(jump, Math.abs(v - last)); last = v; sum += v * v; n++; } }
    lv.push(Math.sqrt(sum / n));
  }
  console.log(speed + '×: styrke under skift', lv.map((v) => v.toFixed(3)).join(' '), 'største spring', jump.toFixed(3));
  assert(Math.min(...lv) > 0.09 && Math.max(...lv) < 0.24, 'jævn styrke');
  assert(jump < 0.12, 'ingen klik');
  for (let i = 0; i < sr * 0.1; i += 128) m.render(block);
  assert.strictEqual(m.state().key, 'b');
  assert.strictEqual(m.state().nextKey, 'c');
  assert(Math.abs(m.state().elapsed - before - 4.1) < 0.3 || speed === 40, 'tiden springer ikke');
  for (let i = 0; i < sr * 2.1; i += 128) m.render(block);
  assert.strictEqual(m.state().key, 'c');
}
// forfra: når farten sættes op, og igen når den ægte lyd toner ind ved 40×
{
  const m = new SlomoMixer(sr), d = new Float32Array(sr * 20), block = new Float32Array(128);
  for (let i = 0; i < d.length; i++) d[i] = 0.3 * Math.sin(2 * Math.PI * 440 * i / sr);
  let last = null, jump = 0;
  const run = (sec) => { for (let i = 0; i < sr * sec; i += 128) { m.render(block); for (const v of block) { if (last !== null) jump = Math.max(jump, Math.abs(v - last)); last = v; } } };
  m.setSpeed(10, 0);
  m.setTrack(d, 'a', 0);
  run(4);
  assert(m.cur.pos / sr > 0.9);
  m.restart();
  assert.strictEqual(m.state().elapsed, 0);
  m.setSpeed(39, 1); // langsomt træk opad: der når at gå lidt lyd
  run(2);
  assert(m.cur.pos / sr > 0.8);
  m.setSpeed(40, 0.15);
  run(1);
  const at = m.cur.dpos / sr;
  console.log('40× fra starten:', at.toFixed(2) + ' s inde efter 1 s, største spring', jump.toFixed(3));
  assert(at > 0.8 && at <= 1.01, 'den ægte lyd begynder ved 0:00');
  assert(jump < 0.12, 'ingen klik');
}
console.log('ok');
