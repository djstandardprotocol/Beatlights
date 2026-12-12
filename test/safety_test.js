// Safety: whatever the show or the fixture test does, a channel the profile does not name (reset channels, built-in
// programs, anything unlisted) must stay 0, unless the profile says "fixed". Checked for every rig in a config folder.
//   node test/safety_test.js [config-folder]
'use strict';
const path = require('path');
const { loadAll } = require('../src/profiles');
const TESTS = require('../src/testmode');
const engines = { rows: require('../src/rows_engine'), grid: require('../src/grid_engine') };
const { rigs } = loadAll(path.resolve(process.argv[2] || '/nonexistent'), path.join(__dirname, '..'));

function allowed(def) {            // channels (1-based, within the fixture) the profile lets us write
  const s = new Set();
  const add = (n) => n && s.add(n);
  Object.values(def.map || {}).forEach(add);
  if (def.dimmer) add(typeof def.dimmer === 'object' ? def.dimmer.channel : def.dimmer);
  if (def.strobe) add(def.strobe.channel);
  (def.tilt || []).forEach(add); add(def.master);
  (def.beams || []).forEach((b) => add(b.channel));
  (def.rows || []).forEach((r) => { for (let k = 0; k < r.count * 3; k++) add(r.rgb + k); });
  if (def.white) for (let k = 0; k < def.white.count; k++) add(def.white.start + k);
  if (def.pixels) for (let k = 0; k < def.pixels.count * 3; k++) add(def.pixels.start + k);
  for (const n in def.fixed) add(Number(n));
  return s;
}
let bad = 0, checked = 0;
const fail = (m) => { bad++; if (bad < 8) console.log('FAIL ' + m); };
const stream = () => { let seed = 7; return () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296; };
for (const [id, rig] of Object.entries(rigs)) {
  const ok = new Uint8Array(513);
  for (const f of rig.fixtures) { for (const n of allowed(f.def)) ok[f.address + n - 1] = 1; }
  const check = (frame, what) => {
    checked++;
    for (let c = 1; c <= 512; c++) if (frame[c - 1] && !ok[c]) fail(`${id}: ${what} wrote channel ${c}, which no profile names`);
    for (const f of rig.fixtures) for (const n in f.def.fixed) if (frame[f.address + Number(n) - 2] !== f.def.fixed[n]) fail(`${id}: ${what}: ${f.name} fixed channel ${n} is not held at ${f.def.fixed[n]}`);
  };
  // the show, under every effect and a few settings
  const api = engines[rig.show];
  for (const effect of api.EFFECTS) for (const extra of [{}, { strobe: true, palette: 'Rainbow' }, { blackout: true }]) {
    const e = api.createEngine(rig, stream());
    Object.assign(e.settings, { effect }, extra);
    let t = 0;
    for (let i = 0; i < 120; i++) { t += 1 / 60; check(e.step({ bass: i % 24 === 0 ? 0.9 : 0.1, mid: 0.3, high: 0.2 }, t).dmx, `${effect} ${JSON.stringify(extra)}`); }
  }
  // every step of the guided fixture test, and the "everything" step
  const settings = api.defaults();
  settings.flip = [];
  for (const step of TESTS.sequence(rig)) {
    const frame = TESTS.frame(rig, step.state, settings);
    check(frame, 'test step "' + step.title + '"');
    // a head that shares one channel between dimmer and strobe must stay in its dimmer range during the fixture test
    for (const f of rig.fixtures) {
      const d = f.def.dimmer, h = f.def.strobe;
      if (f.kind === 'head' && d && h && d.channel === h.channel && frame[f.address + d.channel - 2] > d.max) fail(`${id}: step "${step.title}" put ${f.name} in its strobe range`);
    }
    // each step lights only its own fixture, except the last one
    if (step.title !== 'Everything white at once') {
      const names = Object.keys(step.state);
      rig.fixtures.forEach((f, i) => {
        if (names.includes('fx' + i)) return;
        for (let c = f.address; c < f.address + f.def.channels; c++) {
          const n = c - f.address + 1, m = f.def.map || {};
          // positions, motor speed, master and dimmer channels may hold a value without any light being made
          const quiet = [m.pan, m.tilt, m.speed, ...(f.def.tilt || []), f.def.master, typeof f.def.dimmer === 'object' && f.def.dimmer ? f.def.dimmer.channel : f.def.dimmer];
          if (frame[c - 1] && !quiet.includes(n) && !(f.def.fixed && f.def.fixed[n] !== undefined)) fail(`${id}: step "${step.title}" lit ${f.name} too (channel ${n})`);
        }
      });
    }
  }
}
console.log(bad ? `SAFETY FAIL (${bad})` : `SAFETY PASS: ${checked} frames, ${Object.keys(rigs).length} rigs, only named channels ever written`);
process.exit(bad ? 1 : 0);
