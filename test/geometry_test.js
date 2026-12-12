// The shows must cope with any number of fixtures of any size: no NaN, nothing outside 0-255, nothing outside the
// fixtures' own channels, and every fixture actually gets light during a normal show.
'use strict';
const { checkProfile, checkRig } = require('../src/profiles');
const rows = require('../src/rows_engine'), grid = require('../src/grid_engine');
const P = {};
const add = (id, p) => { P[id] = checkProfile(id, p); };
add('par', { name: 'par', kind: 'light', channels: 4, map: { red: 1, green: 2, blue: 3 }, fixed: { 4: 0 } });
add('par-w', { name: 'par rgbw', kind: 'light', channels: 6, map: { dimmer: 1, red: 2, green: 3, blue: 4, white: 5 }, strobe: { channel: 6, min: 20, max: 200 } });
add('head', { name: 'head', kind: 'head', channels: 9, map: { pan: 1, tilt: 2, red: 3, green: 4, blue: 5 }, dimmer: { channel: 6, min: 1, max: 255 }, strobe: { channel: 7, min: 10, max: 255 } });
add('pan-only', { name: 'white head, pan only', kind: 'head', channels: 4, map: { pan: 1 }, dimmer: { channel: 2, min: 1, max: 255 } });
add('beams2', { name: 'beams', kind: 'beams', channels: 6, tilt: [1, 2], beams: [{ channel: 3, color: [255, 0, 0] }, { channel: 4, color: [0, 0, 255] }] });
add('beams16', { name: 'beams16', kind: 'beams', channels: 20, tilt: [1, 2], master: 3, beams: Array.from({ length: 16 }, (_, i) => ({ channel: 4 + i, color: [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]][i % 4] })) });
add('panel1', { name: 'panel', kind: 'pixels', channels: 30, rows: [{ rgb: 1, count: 10 }] });
add('bar1', { name: 'bar1', kind: 'bar', channels: 4, dimmer: 1, pixels: { start: 2, count: 1 } });
add('bar8', { name: 'bar8', kind: 'bar', channels: 26, dimmer: 1, pixels: { start: 2, count: 8 }, strobe: { channel: 26, min: 10, max: 255 } });
add('bar60g', { name: 'bar30 grb', kind: 'bar', channels: 90, pixels: { start: 1, count: 30, order: 'grb' } });
const rig = (id, show, list) => checkRig(id, { name: id, show, fixtures: list.map(([profile, address, x], i) => ({ name: profile + i, profile, address, ...(x === undefined ? {} : { x }) })) }, P);
let addr = 1;
const place = (names) => names.map((p) => { const a = addr; addr += P[p].channels; return [p, a]; });
const cases = [];
const mk = (id, show, names) => { addr = 1; cases.push(rig(id, show, place(names))); };
mk('one light', 'rows', ['par']);
mk('two lights', 'rows', ['par', 'par-w']);
mk('three, mixed', 'rows', ['par', 'head', 'beams2']);
mk('pan-only heads and a panel', 'rows', ['pan-only', 'panel1', 'pan-only']);
mk('ten lights', 'rows', ['par', 'par-w', 'head', 'beams2', 'beams16', 'panel1', 'head', 'par', 'par-w', 'pan-only']);
mk('one bar of 1 pixel', 'grid', ['bar1']);
mk('two bars of 8', 'grid', ['bar8', 'bar8']);
mk('five long bars and a head', 'grid', ['bar60g', 'bar60g', 'bar60g', 'bar60g', 'bar60g', 'head']);
mk('bars of different sizes', 'grid', ['bar1', 'bar8', 'bar60g', 'pan-only']);
let bad = 0;
const fail = (m) => { bad++; if (bad < 10) console.log('FAIL ' + m); };
const stream = () => { let seed = 5; return () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296; };
for (const r of cases) {
  const api = r.show === 'rows' ? rows : grid;
  const mine = new Uint8Array(513);
  for (const f of r.fixtures) for (let c = 0; c < f.def.channels; c++) mine[f.address + c] = 1;
  const lit = r.fixtures.map(() => 0);
  for (const effect of api.EFFECTS) {
    const e = api.createEngine(r, stream());
    e.settings.effect = effect;
    let t = 0;
    for (let i = 0; i < 360; i++) {
      t += 1 / 60;
      const out = e.step({ bass: i % 24 === 0 ? 0.9 : 0.1, mid: 0.3, high: 0.2 }, t).dmx;
      for (let c = 0; c < 512; c++) {
        if (Number.isNaN(out[c])) fail(`${r.name}: NaN on channel ${c + 1}`);
        if (out[c] && !mine[c + 1]) fail(`${r.name}, ${effect}: channel ${c + 1} is outside every fixture`);
      }
      r.fixtures.forEach((f, k) => {
        const m = f.def.map || {};
        const skip = [m.pan, m.tilt, m.speed, ...(f.def.tilt || []), f.def.master];
        for (let n = 1; n <= f.def.channels; n++) if (out[f.address + n - 2] && !skip.includes(n)) lit[k]++;
      });
    }
  }
  lit.forEach((n, k) => { if (!n) fail(`${r.name}: ${r.fixtures[k].name} never lit in any effect`); });
}
console.log(bad ? `GEOMETRY FAIL (${bad})` : `GEOMETRY PASS: ${cases.length} rig shapes, ${rows.EFFECTS.length + grid.EFFECTS.length} effects, all fixtures light, nothing stray`);
process.exit(bad ? 1 : 0);
