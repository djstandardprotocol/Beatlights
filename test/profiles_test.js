// Fixture profile and rig checks: good files load, and each kind of mistake gets a plain message that names the problem.
'use strict';
const { checkProfile, checkRig, ProfileError } = require('../src/profiles');
let bad = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.log('FAIL ' + m); } };
const throwsWith = (fn, text, label) => {
  n++;
  try { fn(); bad++; console.log('FAIL (no error) ' + label); }
  catch (e) { if (!(e instanceof ProfileError) || !e.message.includes(text)) { bad++; console.log(`FAIL ${label}: got "${e.message}"`); } }
};
const light = { name: 'par', kind: 'light', channels: 5, map: { dimmer: 1, red: 2, green: 3, blue: 4 } };
const head = { name: 'head', kind: 'head', channels: 8, map: { pan: 1, tilt: 2 }, dimmer: { channel: 3, min: 8, max: 134 }, strobe: { channel: 3, min: 135, max: 239 } };
ok(checkProfile('par', light).kind === 'light', 'light loads');
ok(checkProfile('head', head).strobe.channel === 3, 'head with shared dimmer/strobe channel loads');
throwsWith(() => checkProfile('x', { ...head, strobe: { channel: 3, min: 100, max: 200 } }), 'must not overlap', 'overlapping ranges');
throwsWith(() => checkProfile('x', { ...light, kind: 'lamp' }), '"kind" must be one of', 'unknown kind');
throwsWith(() => checkProfile('x', { ...light, map: { dimmer: 1, red: 2, green: 2, blue: 4 } }), 'used twice', 'channel reused');
throwsWith(() => checkProfile('x', { ...light, map: { red: 9, green: 3, blue: 4 } }), 'this mode has 5 channels', 'channel past the end');
throwsWith(() => checkProfile('x', { ...light, map: { red: 2, green: 3 } }), 'needs a "blue" channel', 'missing color');
throwsWith(() => checkProfile('x', { ...light, fixed: { 2: 0 } }), 'both "fixed"', 'fixed on a used channel');
throwsWith(() => checkProfile('x', { name: 'b', kind: 'beams', channels: 6, tilt: [1, 2], beams: [{ channel: 3, color: [1, 2, 3] }, { channel: 4, color: [1, 2, 3] }, { channel: 5, color: [1, 2, 3] }] }), 'even number of beams', 'odd beams');
throwsWith(() => checkProfile('x', { name: 'b', kind: 'bar', channels: 10, pixels: { start: 2, count: 8 } }), 'pixel', 'bar too short for its pixels');
const profiles = { par: checkProfile('par', light), head: checkProfile('head', head), bar: checkProfile('bar', { name: 'bar', kind: 'bar', channels: 10, pixels: { start: 1, count: 3 } }) };
const rig = (show, fixtures) => () => checkRig('r', { name: 'r', show, fixtures }, profiles);
ok(checkRig('r', { name: 'r', show: 'rows', fixtures: [{ name: 'b', profile: 'par', address: 10, x: 1 }, { name: 'a', profile: 'par', address: 1, x: -1 }] }, profiles).fixtures[0].name === 'a', 'rows rigs are sorted left to right');
throwsWith(rig('rows', [{ name: 'A', profile: 'nope', address: 1 }]), 'no fixture profile called "nope"', 'unknown profile');
throwsWith(rig('rows', [{ name: 'A', profile: 'par', address: 1 }, { name: 'B', profile: 'par', address: 3 }]), 'both use DMX channel', 'overlap');
throwsWith(rig('rows', [{ name: 'A', profile: 'par', address: 510 }]), 'runs past channel 512', 'past 512');
throwsWith(rig('rows', [{ name: 'A', profile: 'bar', address: 1 }]), "can't be used", 'bar in a rows rig');
throwsWith(rig('grid', [{ name: 'A', profile: 'par', address: 1 }]), "can't be used", 'par in a grid rig');
throwsWith(rig('rows', [{ name: 'A', profile: 'par', address: 0 }]), '"address" must be', 'address 0');
throwsWith(rig('circle', [{ name: 'A', profile: 'par', address: 1 }]), '"show" must be', 'unknown show');
console.log(bad ? `PROFILES FAIL (${bad} of ${n})` : `PROFILES PASS: ${n} checks`);
process.exit(bad ? 1 : 0);
