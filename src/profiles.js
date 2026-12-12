// Fixture profiles and rig files: loading, checking, and turning them into one plain "rig" object.
//
//   fixtures/<id>.json   what one fixture model (in one DMX mode) looks like: which channel does what
//   rigs/<id>.json       which fixtures you own, at which DMX addresses, and where they hang
//
// Everything is checked here so a typo gives a plain message ("Wash L: address 510 runs past channel 512")
// instead of a light that quietly does the wrong thing.
'use strict';
const fs = require('fs');
const path = require('path');

const KINDS = ['light', 'head', 'beams', 'pixels', 'bar'];
const SHOWS = { rows: ['light', 'head', 'beams', 'pixels'], grid: ['bar', 'head'] };
const SHOW_LABELS = { rows: 'Lights in a row', grid: 'Pixel bars' };
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

class ProfileError extends Error {}

// ---- one fixture profile ----
function checkProfile(id, p) {
  const fail = (msg) => { throw new ProfileError(`Fixture profile "${id}": ${msg}`); };
  if (!isObj(p)) fail('the file is not a JSON object');
  if (typeof p.name !== 'string' || !p.name.trim()) fail('it needs a "name"');
  if (!KINDS.includes(p.kind)) fail(`"kind" must be one of ${KINDS.join(', ')}`);
  if (!isInt(p.channels, 1, 512)) fail('"channels" must be a whole number from 1 to 512');
  const ch = (v, what) => { if (!isInt(v, 1, p.channels)) fail(`${what} must be a channel from 1 to ${p.channels} (this mode has ${p.channels} channels)`); return v; };
  const range = (o, what, defaults) => {
    if (!isObj(o)) fail(`${what} needs to look like { "channel": 5, "min": 10, "max": 255 }`);
    const out = { channel: ch(o.channel, `${what}.channel`), ...defaults, ...o };
    if (!isInt(out.min, 0, 255) || !isInt(out.max, 0, 255) || out.min > out.max) fail(`${what}: "min" and "max" must be 0 to 255, with min not above max`);
    return out;
  };
  const used = new Map();
  const claim = (n, what) => {
    if (used.has(n)) fail(`channel ${n} is used twice (${used.get(n)} and ${what})`);
    used.set(n, what);
  };
  const out = { id, name: p.name.trim(), kind: p.kind, channels: p.channels, notes: p.notes || '', fixed: {} };

  if (p.fixed !== undefined) {
    if (!isObj(p.fixed)) fail('"fixed" needs to look like { "6": 0, "7": 255 }');
    for (const [k, v] of Object.entries(p.fixed)) {
      const n = Number(k);
      if (!isInt(v, 0, 255)) fail(`"fixed" channel ${k} needs a value from 0 to 255`);
      out.fixed[ch(n, `"fixed" channel ${k}`)] = v;
    }
  }
  const strobe = (def) => p.strobe === undefined ? null : range(p.strobe, '"strobe"', def);
  const colorMap = (m, names, required) => {
    if (!isObj(m)) fail('it needs a "map" listing the channels');
    const res = {};
    for (const n of names) {
      if (m[n] === undefined) { if (required.includes(n)) fail(`"map" needs a "${n}" channel`); continue; }
      res[n] = ch(m[n], `map.${n}`); claim(res[n], n);
    }
    for (const k of Object.keys(m)) if (!names.includes(k)) fail(`"map.${k}" is not something this kind of fixture uses (use ${names.join(', ')})`);
    return res;
  };

  if (p.kind === 'light') {
    out.map = colorMap(p.map, ['dimmer', 'red', 'green', 'blue', 'white'], ['red', 'green', 'blue']);
    out.strobe = strobe({ min: 10, max: 255 });
    if (out.strobe) claim(out.strobe.channel, 'strobe');
  } else if (p.kind === 'head') {
    out.map = colorMap(p.map, ['pan', 'tilt', 'speed', 'red', 'green', 'blue', 'white'], ['pan']);
    if (['red', 'green', 'blue'].some((c) => out.map[c]) && !['red', 'green', 'blue'].every((c) => out.map[c])) fail('"map" needs red, green and blue together, or none of them');
    out.dimmer = p.dimmer === undefined ? null : range(p.dimmer, '"dimmer"', { min: 1, max: 255 });
    out.strobe = strobe({ min: 10, max: 255 });
    if (out.dimmer) claim(out.dimmer.channel, 'dimmer');
    // a strobe on the same channel as the dimmer (a different value range) is common on moving heads
    if (out.strobe && !(out.dimmer && out.dimmer.channel === out.strobe.channel)) claim(out.strobe.channel, 'strobe');
    if (out.strobe && out.dimmer && out.dimmer.channel === out.strobe.channel && !(out.dimmer.max < out.strobe.min || out.strobe.max < out.dimmer.min)) fail('dimmer and strobe share a channel, so their value ranges must not overlap');
  } else if (p.kind === 'beams') {
    if (!Array.isArray(p.tilt) || p.tilt.length !== 2) fail('"tilt" needs two channels, one for each arm, like [1, 2]');
    out.tilt = p.tilt.map((n, i) => { ch(n, `tilt[${i}]`); claim(n, 'tilt ' + (i + 1)); return n; });
    out.master = p.master === undefined ? null : ch(p.master, '"master"');
    if (out.master) claim(out.master, 'master');
    out.strobe = strobe({ min: 10, max: 255 });
    if (out.strobe) claim(out.strobe.channel, 'strobe');
    if (!Array.isArray(p.beams) || p.beams.length < 2 || p.beams.length > 32 || p.beams.length % 2) fail('"beams" needs an even number of beams, from 2 to 32: [{ "channel": 5, "color": [255, 0, 0] }, ...]');
    out.beams = p.beams.map((b, i) => {
      if (!isObj(b) || !Array.isArray(b.color) || b.color.length !== 3 || !b.color.every((v) => isInt(v, 0, 255))) fail(`beams[${i}] needs "color": [red, green, blue] from 0 to 255`);
      claim(ch(b.channel, `beams[${i}].channel`), 'beam ' + (i + 1));
      return { channel: b.channel, color: b.color };
    });
  } else if (p.kind === 'pixels') {
    if (!Array.isArray(p.rows) || !p.rows.length || p.rows.length > 4) fail('"rows" needs 1 to 4 rows: [{ "rgb": 1, "count": 16 }, { "rgb": 49, "count": 16, "mirror": true }]');
    out.rows = p.rows.map((r, i) => {
      if (!isObj(r) || !isInt(r.count, 1, 128)) fail(`rows[${i}] needs "count" (how many RGB cells, 1 to 128)`);
      const start = ch(r.rgb, `rows[${i}].rgb`);
      for (let k = 0; k < r.count * 3; k++) { ch(start + k, `rows[${i}] cell ${Math.floor(k / 3) + 1}`); claim(start + k, `row ${i + 1} cell ${Math.floor(k / 3) + 1}`); }
      return { rgb: start, count: r.count, mirror: !!r.mirror };
    });
    if (p.white !== undefined) {
      if (!isObj(p.white) || !isInt(p.white.count, 1, 128)) fail('"white" needs to look like { "start": 97, "count": 16 }');
      out.white = { start: ch(p.white.start, 'white.start'), count: p.white.count };
      for (let k = 0; k < p.white.count; k++) { ch(out.white.start + k, `white cell ${k + 1}`); claim(out.white.start + k, `white cell ${k + 1}`); }
    }
    out.dimmer = p.dimmer === undefined ? null : ch(p.dimmer, '"dimmer"');
    if (out.dimmer) claim(out.dimmer, 'dimmer');
  } else if (p.kind === 'bar') {
    if (!isObj(p.pixels) || !isInt(p.pixels.count, 1, 170)) fail('"pixels" needs to look like { "start": 2, "count": 20 }');
    const order = p.pixels.order === undefined ? 'rgb' : p.pixels.order;
    if (typeof order !== 'string' || order.length !== 3 || [...'rgb'].some((c) => !order.includes(c))) fail('"pixels.order" must use r, g and b once each, like "rgb" or "grb"');
    out.pixels = { start: ch(p.pixels.start, 'pixels.start'), count: p.pixels.count, order };
    for (let k = 0; k < p.pixels.count * 3; k++) { ch(out.pixels.start + k, `pixel ${Math.floor(k / 3) + 1}`); claim(out.pixels.start + k, `pixel ${Math.floor(k / 3) + 1}`); }
    out.dimmer = p.dimmer === undefined ? null : ch(p.dimmer, '"dimmer"');
    if (out.dimmer) claim(out.dimmer, 'dimmer');
    out.strobe = strobe({ min: 10, max: 255 });
    if (out.strobe) claim(out.strobe.channel, 'strobe');
  }
  for (const n of Object.keys(out.fixed)) if (used.has(Number(n))) fail(`channel ${n} is both "fixed" and used as ${used.get(Number(n))}`);
  return out;
}

// ---- one rig ----
function checkRig(id, r, profiles) {
  const fail = (msg) => { throw new ProfileError(`Rig "${id}": ${msg}`); };
  if (!isObj(r)) fail('the file is not a JSON object');
  if (typeof r.name !== 'string' || !r.name.trim()) fail('it needs a "name"');
  if (!SHOWS[r.show]) fail(`"show" must be one of ${Object.keys(SHOWS).join(', ')} (rows = lights hung in a row, grid = pixel bars side by side)`);
  if (!Array.isArray(r.fixtures) || !r.fixtures.length || r.fixtures.length > 32) fail('"fixtures" needs 1 to 32 entries');
  const owner = new Array(513).fill(null);
  const fixtures = r.fixtures.map((f, i) => {
    const label = isObj(f) && f.name ? String(f.name) : `Fixture ${i + 1}`;
    if (!isObj(f)) fail(`${label}: it needs to look like { "name": "...", "profile": "...", "address": 1 }`);
    const prof = profiles[f.profile];
    if (!prof) fail(`${label}: there is no fixture profile called "${f.profile}". Profiles found: ${Object.keys(profiles).join(', ') || 'none'}`);
    if (!SHOWS[r.show].includes(prof.kind)) fail(`${label}: a "${prof.kind}" fixture can't be used in a "${r.show}" rig (it takes: ${SHOWS[r.show].join(', ')})`);
    if (!isInt(f.address, 1, 512)) fail(`${label}: "address" must be a whole number from 1 to 512`);
    if (f.address + prof.channels - 1 > 512) fail(`${label}: address ${f.address} with ${prof.channels} channels runs past channel 512`);
    for (let c = f.address; c < f.address + prof.channels; c++) {
      if (owner[c]) fail(`${label} and ${owner[c]} both use DMX channel ${c}. Give them addresses at least ${prof.channels} apart`);
      owner[c] = label;
    }
    if (f.x !== undefined && !(typeof f.x === 'number' && f.x >= -1 && f.x <= 1)) fail(`${label}: "x" is where it hangs from -1 (far left) to 1 (far right), as seen from the crowd`);
    return { name: label, profile: prof.id, kind: prof.kind, address: f.address, x: f.x, def: prof };
  });
  if (r.show === 'rows') {
    // left to right across the room; without an "x", the order in the file is the order on the truss
    const n = fixtures.length;
    fixtures.forEach((f, i) => { if (f.x === undefined) f.x = n === 1 ? 0 : -1 + 2 * i / (n - 1); });
    fixtures.sort((a, b) => a.x - b.x);
  }
  const last = Math.max(...fixtures.map((f) => f.address + f.def.channels - 1));
  return { id, name: r.name.trim(), show: r.show, fixtures, channels: last, notes: r.notes || '' };
}

// ---- reading folders ----
function readJsonDir(dir, check) {
  const out = {};
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort(); } catch (e) { return out; }
  for (const n of names) {
    const id = n.slice(0, -5);
    let data;
    try { data = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); }
    catch (e) { throw new ProfileError(`${path.join(dir, n)} is not valid JSON: ${e.message}`); }
    out[id] = check(id, data);
  }
  return out;
}

// Looks in your config folder first, then in the profiles that ship with the app.
function loadAll(configDir, appDir) {
  const profiles = {};
  for (const dir of [path.join(appDir, 'fixtures'), path.join(configDir, 'fixtures')]) Object.assign(profiles, readJsonDir(dir, checkProfile));
  let rigs = readJsonDir(path.join(configDir, 'rigs'), (id, r) => checkRig(id, r, profiles));
  let usingExamples = false;
  if (!Object.keys(rigs).length) { rigs = readJsonDir(path.join(appDir, 'examples', 'rigs'), (id, r) => checkRig(id, r, profiles)); usingExamples = true; }
  return { profiles, rigs, usingExamples };
}

module.exports = { loadAll, checkProfile, checkRig, ProfileError, KINDS, SHOWS, SHOW_LABELS };
