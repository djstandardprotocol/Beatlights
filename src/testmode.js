// Fixture test: hand-picked colors and positions for each light of the active rig, sent instead of the show.
// Works from the rig and the fixture profiles, so it fits whatever lights you have.
'use strict';
const COLORS = { red: [255, 0, 0], green: [0, 255, 0], blue: [0, 0, 255], white: [255, 255, 255] };
const byte = (v) => Math.max(0, Math.min(255, Math.round(v)));
const opts = (pairs) => pairs.map(([id, label]) => ({ id, label }));
const group = (id, label, options, multi = false) => ({ id, label, multi, options: opts(options) });
const COLOR = group('color', 'Color', [['red', 'Red'], ['green', 'Green'], ['blue', 'Blue'], ['white', 'White']]);
const PAN = group('pan', 'Pan', [['left', 'Left'], ['center', 'Center'], ['right', 'Right']]);
const TILT = group('tilt', 'Tilt', [['down', 'Down'], ['center', 'Center'], ['up', 'Up']]);
const fid = (i) => 'fx' + i;

function groupsFor(f) {
  const d = f.def;
  if (f.kind === 'light') return [COLOR];
  if (f.kind === 'head') return [COLOR, PAN, ...(d.map.tilt ? [TILT] : [])];
  if (f.kind === 'beams') {
    const list = d.beams.map((_, n) => [String(n + 1), String(n + 1)]);
    return [group('beams', 'Beams', [...list, ['all', 'All'], ['none', 'None']], true), group('arm', 'Arm tilt', [['low', 'Low'], ['mid', 'Middle'], ['high', 'High']])];
  }
  if (f.kind === 'pixels') {
    const zones = [['all', 'Everywhere'], ['left', 'Left half'], ['right', 'Right half']];
    if (d.rows.length > 1) zones.push(['top', 'First row'], ['bottom', 'Other rows']);
    return [COLOR, group('zone', 'Where', zones)];
  }
  return [COLOR, group('pixel', 'Pixels', [['all', 'All'], ['first', 'First'], ['middle', 'Middle'], ['last', 'Last']])];   // bar
}

// writes one light's channels (b is its first channel, counting from 0)
function build(f, d, b, st, S) {
  const def = f.def, m = def.map;
  const c = COLORS[st.color];
  const put = (n, v) => { d[b + n - 1] = v; };
  const rgbOrWhite = () => {
    if (st.color === 'white' && m.white) put(m.white, 255);
    else { put(m.red, c[0]); put(m.green, c[1]); put(m.blue, c[2]); }
  };
  if (f.kind === 'light') {
    if (c) { if (m.dimmer) put(m.dimmer, 255); rgbOrWhite(); }
  } else if (f.kind === 'head') {
    const pan = { left: -1, center: 0, right: 1 }[st.pan] || 0, tilt = { down: -1, center: 0, up: 1 }[st.tilt] || 0;
    put(m.pan, byte(S.headPanCenter + (S.reverseHeadPan ? -1 : 1) * pan * S.headRange));
    if (m.tilt) put(m.tilt, byte(S.headTiltCenter + (S.reverseHeadTilt ? -1 : 1) * tilt * S.headTiltRange));
    if (m.speed) put(m.speed, byte(S.headSpeed));
    if (c) {
      if (def.dimmer) put(def.dimmer.channel, def.dimmer.max);       // the top of the dimmer range, never the strobe range
      if (m.red) rgbOrWhite();
    }
  } else if (f.kind === 'beams') {
    const arm = { low: 0.1, mid: 0.5, high: 0.9 }[st.arm] || 0.5;
    for (const t of def.tilt) put(t, byte((S.reverseSpiderTilt ? 1 - arm : arm) * 255));
    if (def.master) put(def.master, 255);
    for (const n of st.beams || []) if (def.beams[n - 1]) put(def.beams[n - 1].channel, 255);
  } else if (f.kind === 'pixels') {
    if (!c) return;
    if (def.dimmer) put(def.dimmer, 255);
    const zone = st.zone || 'all';
    def.rows.forEach((row, r) => {
      if (zone === 'top' && r !== 0) return;
      if (zone === 'bottom' && r === 0) return;
      for (let k = 0; k < row.count; k++) {
        const u = row.count > 1 ? k / (row.count - 1) : 0.5;
        if (zone === 'left' && u > 0.5) continue;
        if (zone === 'right' && u <= 0.5) continue;
        if (st.color === 'white' && def.white) continue;
        for (let j = 0; j < 3; j++) put(row.rgb + k * 3 + j, c[j]);
      }
    });
    if (st.color === 'white' && def.white) {
      for (let k = 0; k < def.white.count; k++) {
        const u = def.white.count > 1 ? k / (def.white.count - 1) : 0.5;
        if ((zone === 'left' && u > 0.5) || (zone === 'right' && u <= 0.5) || zone === 'bottom') continue;
        put(def.white.start + k, 255);
      }
    }
  } else {                                                    // bar
    if (!c) return;
    if (def.dimmer) put(def.dimmer, 200);
    const n = def.pixels.count, which = st.pixel || 'all';
    for (let i = 0; i < n; i++) {
      if (which === 'first' && i !== 0) continue;
      if (which === 'last' && i !== n - 1) continue;
      if (which === 'middle' && i !== Math.floor((n - 1) / 2)) continue;
      for (let j = 0; j < 3; j++) put(def.pixels.start + i * 3 + def.pixels.order.indexOf('rgb'[j]), c[j]);
    }
  }
}

const describe = (rig) => rig.fixtures.map((f, i) => ({ id: fid(i), name: f.name, address: f.address, groups: groupsFor(f) }));

function frame(rig, state, settings) {
  const d = new Uint8Array(512);
  rig.fixtures.forEach((f, i) => {
    const b = f.address - 1;
    build(f, d, b, state[fid(i)] || {}, settings);
    for (const n in f.def.fixed) d[b + Number(n) - 1] = f.def.fixed[n];
  });
  return d;
}

// one tap: { fixture, group, option }. Returns false if it makes no sense.
function apply(rig, state, tap) {
  const i = rig.fixtures.findIndex((_, n) => fid(n) === tap.fixture);
  if (i < 0) return false;
  const f = rig.fixtures[i];
  const g = groupsFor(f).find((x) => x.id === tap.group);
  if (!g || !g.options.some((o) => o.id === tap.option)) return false;
  const st = state[fid(i)] || (state[fid(i)] = {});
  if (g.multi) {
    const all = f.def.beams.map((_, n) => n + 1);
    let list = st[g.id] || [];
    if (tap.option === 'all') list = all;
    else if (tap.option === 'none') list = [];
    else { const n = Number(tap.option); list = list.includes(n) ? list.filter((x) => x !== n) : [...list, n]; }
    st[g.id] = list;
  } else if (st[g.id] === tap.option) delete st[g.id];
  else st[g.id] = tap.option;
  return true;
}

// keeps only valid choices from a whole state sent by the page
function clean(rig, state) {
  const out = {};
  rig.fixtures.forEach((f, i) => {
    const st = state && state[fid(i)];
    if (!st || typeof st !== 'object') return;
    for (const g of groupsFor(f)) {
      const v = st[g.id];
      if (g.multi) {
        if (Array.isArray(v)) (out[fid(i)] = out[fid(i)] || {})[g.id] = [...new Set(v.filter((n) => Number.isInteger(n) && n >= 1 && n <= f.def.beams.length))];
      } else if (typeof v === 'string' && g.options.some((o) => o.id === v)) (out[fid(i)] = out[fid(i)] || {})[g.id] = v;
    }
  });
  return out;
}

// the guided run: every light, one thing at a time, left to right across the rig
function sequence(rig) {
  const steps = [];
  const add = (title, state, hint) => steps.push({ title, hint: hint || '', state });
  const colors = ['red', 'green', 'blue', 'white'];
  rig.fixtures.forEach((f, i) => {
    const one = (st) => ({ [fid(i)]: st });
    if (f.kind === 'light') {
      for (const c of colors) add(`${f.name}: ${c}`, one({ color: c }), 'Is the whole light this color, with no dead or odd LEDs?');
    } else if (f.kind === 'bar') {
      for (const c of colors) add(`${f.name}: ${c}`, one({ color: c, pixel: 'all' }), 'Is the whole bar this color, with no dead pixels?');
      if (f.def.pixels.count > 1) {
        add(`${f.name}: first pixel only`, one({ color: 'white', pixel: 'first' }), 'Which end of the bar lights? Note it: this is the start of the effects.');
        add(`${f.name}: last pixel only`, one({ color: 'white', pixel: 'last' }), 'Is it the opposite end?');
      }
    } else if (f.kind === 'pixels') {
      for (const c of colors) add(`${f.name}: all ${c}`, one({ color: c, zone: 'all' }), 'Do all the cells light, with nothing missing?');
      add(`${f.name}: left half white`, one({ color: 'white', zone: 'left' }), 'Which half lights?');
      add(`${f.name}: right half white`, one({ color: 'white', zone: 'right' }), 'Which half lights?');
      if (f.def.rows.length > 1) {
        add(`${f.name}: first row red`, one({ color: 'red', zone: 'top' }), 'Which row lights?');
        add(`${f.name}: other rows blue`, one({ color: 'blue', zone: 'bottom' }), 'Which rows light?');
      }
    } else if (f.kind === 'head') {
      for (const c of colors) add(`${f.name}: ${c}`, one({ color: c, pan: 'center', tilt: 'center' }), 'Is the color right?');
      for (const p of ['left', 'center', 'right']) add(`${f.name}: pan ${p}`, one({ color: 'white', pan: p, tilt: 'center' }), p === 'center' ? 'Pointing straight out at the back of the room?' : `Does the beam move toward the crowd's ${p}?`);
      if (f.def.map.tilt) for (const t of ['down', 'center', 'up']) add(`${f.name}: tilt ${t}`, one({ color: 'white', pan: 'center', tilt: t }), t === 'center' ? 'Pointing straight out at the back of the room?' : `Does the beam go ${t}?`);
    } else if (f.kind === 'beams') {
      f.def.beams.forEach((_, n) => add(`${f.name}: beam ${n + 1} alone`, one({ beams: [n + 1], arm: 'mid' }), "Note this beam's color and where it sits."));
      for (const a of ['low', 'mid', 'high']) add(`${f.name}: arms ${a}`, one({ beams: f.def.beams.map((_, n) => n + 1), arm: a }), 'Which way do the beams lean?');
    }
  });
  const all = {};
  rig.fixtures.forEach((f, i) => {
    if (f.kind === 'beams') all[fid(i)] = { beams: f.def.beams.map((_, n) => n + 1), arm: 'mid' };
    else all[fid(i)] = { color: 'white', pan: 'center', tilt: 'center', zone: 'all', pixel: 'all' };
  });
  add('Everything white at once', clean(rig, all), 'Does the whole rig light up together?');
  return steps;
}

module.exports = { describe, frame, apply, clean, sequence };
