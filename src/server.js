// Beat Lights: your mixer's audio -> light show -> DMX interface, with a control page on port 8080.
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { loadAll, ProfileError } = require('./profiles.js');
const { createAnalyser, FFT_SIZE } = require('./audio.js');
const TESTS = require('./testmode.js');
const SHOWS = { rows: require('./rows_engine.js'), grid: require('./grid_engine.js') };
const { bandsFromSpectrum } = SHOWS.rows;

const APP = path.join(__dirname, '..');
const CONFIG_DIR = path.resolve(process.env.BEATLIGHTS_CONFIG || path.join(APP, 'config'));
const log = (msg) => console.log(new Date().toTimeString().slice(0, 8) + '  ' + msg);

// ---- config: config/config.json, every part optional
const DEFAULTS = {
  port: 8080,
  audio: { device: 'default', channels: 2, format: 'S16_LE', rate: 48000, left: 1, right: 2, setup: [], playSilence: false, label: 'the audio input' },
  dmx: { driver: 'soundswitch-micro' },
  network: {},
  defaultRig: null
};
function loadConfig() {
  let user = {};
  try { user = JSON.parse(fs.readFileSync(path.join(CONFIG_DIR, 'config.json'), 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') { console.error('config/config.json: ' + e.message); process.exit(1); } }
  const c = { ...DEFAULTS, ...user, audio: { ...DEFAULTS.audio, ...(user.audio || {}) }, dmx: { ...DEFAULTS.dmx, ...(user.dmx || {}) }, network: { ...DEFAULTS.network, ...(user.network || {}) } };
  c.port = Number(process.env.PORT || c.port);
  const BYTES = { S16_LE: 2, S24_3LE: 3, S32_LE: 4 };
  const a = c.audio;
  if (!BYTES[a.format]) { console.error(`config.json: audio.format must be one of ${Object.keys(BYTES).join(', ')}`); process.exit(1); }
  if (!(Number.isInteger(a.channels) && a.channels >= 1 && a.channels <= 32 && Number.isInteger(a.left) && Number.isInteger(a.right)
    && a.left >= 1 && a.left <= a.channels && a.right >= 1 && a.right <= a.channels)) {
    console.error('config.json: audio.left and audio.right must be channel numbers from 1 to audio.channels'); process.exit(1);
  }
  if (!['soundswitch-micro', 'none'].includes(c.dmx.driver)) { console.error('config.json: dmx.driver must be "soundswitch-micro" or "none"'); process.exit(1); }
  c.bytes = BYTES[a.format];
  // the hotspot's name: config.json, else what scripts/wifi-hotspot.sh wrote down, else the default
  if (!c.network.apName) {
    try { c.network.apName = /^AP_NAME=(.*)$/m.exec(fs.readFileSync(process.env.BEATLIGHTS_WIFI_CONF || '/etc/beatlights-wifi.conf', 'utf8'))[1].trim(); } catch (e) { /* not set up */ }
    c.network.apName = c.network.apName || 'BeatLights';
  }
  return c;
}
const CONFIG = loadConfig();

let LOADED;
try { LOADED = loadAll(CONFIG_DIR, APP); }
catch (e) { console.error(e instanceof ProfileError ? e.message : e); process.exit(1); }
const RIG_IDS = Object.keys(LOADED.rigs);
if (!RIG_IDS.length) { console.error('No rigs found. Put a rig file in config/rigs/ (see docs/FIXTURES.md).'); process.exit(1); }
if (LOADED.usingExamples) log('No rigs in config/rigs yet, so the example rig is showing. See docs/FIXTURES.md to add your own lights.');

// ---- rigs: only the active rig's engine ever writes DMX; all other channels get zeros
const num = (lo, hi) => (v) => typeof v === 'number' && v >= lo && v <= hi;
const bool = (v) => typeof v === 'boolean';
const common = (api) => ({
  mode: (v) => Object.keys(api.MODES).includes(v), effect: (v) => v === 'Auto' || api.EFFECTS.includes(v),
  palette: (v) => Object.keys(api.PALETTES).includes(v), brightness: num(0, 1), sensitivity: num(0, 1),
  dropLength: num(0.5, 4), strobeSpeed: num(10, 255), autoStrobe: bool, allowStrobe: bool, strobe: bool, blackout: bool,
  headPanCenter: num(0, 255), headTiltCenter: num(0, 255), headRange: num(0, 127), headTiltRange: num(0, 127), headSpeed: num(0, 255),
  reverseHeadPan: bool, reverseHeadTilt: bool, moveHeads: bool
});
const RULES = {
  rows: (api) => ({ ...common(api), flipSides: bool, moveSpiders: bool, smoothing: num(0, 1), contrast: num(0, 1), reverseSpiderTilt: bool }),
  grid: (api, rig) => ({ ...common(api), flip: (v) => Array.isArray(v) && v.length === rig.fixtures.filter((f) => f.kind === 'bar').length && v.every(bool) })
};
const RIGS = {};
for (const id of RIG_IDS) {
  const def = LOADED.rigs[id], api = SHOWS[def.show];
  RIGS[id] = { id, def, label: def.name, api, engine: api.createEngine(def), rules: RULES[def.show](api, def), forget: ['strobe', 'blackout'], channels: def.channels };
}
let rig = RIGS[CONFIG.defaultRig] ? CONFIG.defaultRig : RIG_IDS[0];
const cur = () => RIGS[rig];
const engine = { step: (b, t) => cur().engine.step(b, t), drop: () => cur().engine.drop() };

let version = 1, saveTimer = null, strobeTimer = null;
const SETTINGS_FILE = path.join(CONFIG_DIR, 'settings.json');
// fixture test: hand-picked colors and positions replace the show. It ends by itself 60 seconds after the last tap or ping.
let test = null;
const testOn = () => {
  if (test && (test.rig !== rig || Date.now() - test.last > 60000)) test = null;
  return !!test;
};
function setValues(id, changes) {
  const r = RIGS[id], S = r.engine.settings;
  for (const [key, value] of Object.entries(changes)) {
    if (Object.prototype.hasOwnProperty.call(r.rules, key) && r.rules[key](value)) S[key] = value;
  }
}
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const keep = { rig, rigs: {} };
    for (const [id, r] of Object.entries(RIGS)) {
      keep.rigs[id] = Object.fromEntries(Object.keys(r.rules).filter((k) => !r.forget.includes(k)).map((k) => [k, r.engine.settings[k]]));
    }
    fs.mkdir(CONFIG_DIR, { recursive: true }, () => fs.writeFile(SETTINGS_FILE, JSON.stringify(keep, null, 2), (err) => err && log('Could not save settings: ' + err.message)));
  }, 500);
}
function switchRig(id) {
  if (id === rig) return;
  rig = id;
  test = null;
  const r = cur();
  r.engine.reset();
  for (const k of ['strobe', 'blackout']) if (k in r.engine.settings) r.engine.settings[k] = false; // never come up blacked out or strobing
  tick.drops = undefined;
  log('Rig: ' + r.label + ' (the other rigs now get zeros on every channel)');
}
function apply(changes) {
  if (typeof changes.rig === 'string' && RIGS[changes.rig]) switchRig(changes.rig);
  setValues(rig, changes);
  version++;
  clearTimeout(strobeTimer);
  if (cur().engine.settings.strobe) strobeTimer = setTimeout(() => apply({ strobe: false }), 10000); // in case a phone drops off mid-press
  save();
}
try {
  const saved = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  for (const id of RIG_IDS) {
    const part = (saved.rigs && saved.rigs[id]) || {};
    for (const k of RIGS[id].forget) delete part[k];
    setValues(id, part);
  }
  if (RIGS[saved.rig]) rig = saved.rig;
} catch (e) { /* first run */ }

// ---- DMX out, through a small helper process
let dmx = null, dmxReady = false, lastDmxNote = '', stopping = false;
function startDmx() {
  if (CONFIG.dmx.driver === 'none') return;
  dmx = spawn('python3', [path.join(__dirname, 'drivers', 'soundswitch_micro.py')], { stdio: ['pipe', 'pipe', 'pipe'] });
  const note = (data) => {
    const text = data.toString().trim();
    if (text === 'ready') { dmxReady = true; log('DMX: interface connected'); lastDmxNote = ''; }
    else if (text && text !== lastDmxNote) { lastDmxNote = text; log('DMX: ' + text); }
  };
  dmx.stdout.on('data', note);
  dmx.stderr.on('data', note);
  dmx.stdin.on('error', () => {});
  dmx.on('error', (e) => log('DMX: ' + e.message));
  dmx.on('close', () => { dmxReady = false; dmx = null; if (!stopping) setTimeout(startDmx, 2000); });
}

// ---- audio in
const A = CONFIG.audio, BPS = CONFIG.bytes, RATE = A.rate, FRAME = A.channels * BPS, HOP = Math.round(RATE / 60);
const analyse = createAnalyser();
const ring = new Float32Array(FFT_SIZE), ordered = new Float32Array(FFT_SIZE);
let write = 0;
const silent = { bass: 0, mid: 0, high: 0 };
let clock = 0, latest = null, lastHop = 0, lastData = 0, since = 0, rest = Buffer.alloc(0);
let audioOk = false, recorder = null, silence = null, lastAudioNote = '', peak = 0;

function tick(bands) {
  clock += HOP / RATE;
  latest = engine.step(bands, clock);
  if (testOn()) latest = { ...latest, dmx: TESTS.frame(cur().def, test.state, cur().engine.settings), strobing: false, active: 'Test' };
  if (dmx && dmx.stdin.writable && dmx.stdin.writableLength < 4096) dmx.stdin.write(Buffer.from(latest.dmx));
  if (latest.drops !== tick.drops) { if (tick.drops !== undefined) log('Drop!'); tick.drops = latest.drops; }
}

function feed(chunk) {
  const data = rest.length ? Buffer.concat([rest, chunk]) : chunk;
  const frames = Math.floor(data.length / FRAME);
  for (let i = 0; i < frames; i++) {
    const at = i * FRAME;
    // the two chosen channels, added together as mono
    const sample = (data.readIntLE(at + (A.left - 1) * BPS, BPS) + data.readIntLE(at + (A.right - 1) * BPS, BPS)) / Math.pow(2, 8 * BPS);
    if (Math.abs(sample) > peak) peak = Math.abs(sample);
    ring[write] = sample;
    write = (write + 1) % FFT_SIZE;
    if (++since >= HOP) {
      since = 0;
      lastHop = Date.now();
      ordered.set(ring.subarray(write));
      ordered.set(ring.subarray(0, write), FFT_SIZE - write);
      tick(bandsFromSpectrum(analyse(ordered), RATE, FFT_SIZE));
    }
  }
  rest = Buffer.from(data.subarray(frames * FRAME));
}

// If the audio source is off or unplugged, keep the lights running on silence.
setInterval(() => {
  if (Date.now() - lastHop > 250) tick(silent);
  if (audioOk && Date.now() - lastData > 3000) recorder.kill(); // stuck: start the audio over
}, 1000 * HOP / RATE);

function runSetup(list, done) {
  const next = () => {
    const cmd = list.shift();
    if (!cmd) return done();
    if (!Array.isArray(cmd) || !cmd.every((x) => typeof x === 'string')) { log('config.json: audio.setup needs a list of commands, each a list of words'); return next(); }
    execFile(cmd[0], cmd.slice(1), () => next());      // a failing command is not fatal: the audio may work without it
  };
  next();
}
function startAudio() {
  runSetup([...A.setup], () => {
    const format = ['-q', '-D', A.device, '-f', A.format, '-c', String(A.channels), '-r', String(RATE), '-t', 'raw'];
    // some USB mixers only send audio while they are also receiving some, so play them silence
    if (A.playSilence) { silence = spawn('aplay', [...format, '/dev/zero'], { stdio: 'ignore' }); silence.on('error', () => {}); }
    setTimeout(() => {
      if (stopping) return;
      recorder = spawn('arecord', [...format, '--period-time=10000', '--buffer-time=200000'], { stdio: ['ignore', 'pipe', 'pipe'] });
      let problem = '';
      recorder.stdout.on('data', (chunk) => {
        if (!audioOk) { audioOk = true; lastAudioNote = ''; log('Audio: listening to ' + A.label); }
        lastData = Date.now();
        feed(chunk);
      });
      recorder.stderr.on('data', (d) => problem = (problem + d).slice(-300));
      recorder.on('error', (e) => problem = e.message);
      recorder.on('close', () => {
        audioOk = false; rest = Buffer.alloc(0); ring.fill(0);
        if (silence) silence.kill();
        if (stopping) return;
        const note = problem.trim().split('\n').pop() || 'recording stopped';
        if (note !== lastAudioNote) { lastAudioNote = note; log('Audio: waiting for the audio input (' + note + ')'); }
        setTimeout(startAudio, 2000);
      });
    }, 500);
  });
}

// ---- control page
const clients = new Set();
const FILES = {
  '/common.js': ['web/common.js', 'text/javascript'], '/style.css': ['web/style.css', 'text/css'], '/rows_engine.js': ['src/rows_engine.js', 'text/javascript'],
  '/grid_engine.js': ['src/grid_engine.js', 'text/javascript'], '/test': ['web/test.html', 'text/html']
};
function sendFile(res, rel, type) {
  res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
  fs.createReadStream(path.join(APP, rel)).pipe(res);
}
function json(res, data, code = 200) { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(data)); }
function rigInfo() {
  const r = cur();
  return {
    id: rig, name: r.label, show: r.def.show, channels: r.channels, audioLabel: A.label, dmxDriver: CONFIG.dmx.driver,
    rigs: RIG_IDS.map((id) => ({ id, name: RIGS[id].label, show: RIGS[id].def.show })), examples: LOADED.usingExamples,
    fixtures: r.def.fixtures.map((f) => ({ name: f.name, kind: f.kind, address: f.address, x: f.x, def: f.def }))
  };
}
const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/') sendFile(res, 'web/' + (cur().def.show === 'rows' ? 'rows.html' : 'grid.html'), 'text/html');
  else if (req.method === 'GET' && FILES[req.url]) sendFile(res, ...FILES[req.url]);
  else if (req.method === 'GET' && req.url === '/favicon.ico') res.writeHead(204).end();
  else if (req.method === 'GET' && req.url === '/rig.json') json(res, rigInfo());
  else if (req.method === 'GET' && req.url === '/test.json') {
    json(res, { rig, label: cur().label, fixtures: TESTS.describe(cur().def), sequence: TESTS.sequence(cur().def), active: testOn(), state: testOn() ? test.state : {} });
  } else if (req.method === 'GET' && req.url === '/netmode.json') netStatus((st) => json(res, st));
  else if (req.method === 'GET' && req.url === '/stream') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    const client = { res, version: 0 };
    clients.add(client);
    req.on('close', () => clients.delete(client));
  } else if (req.method === 'POST' && /^application\/json/.test(req.headers['content-type'] || '') && ['/set', '/test', '/shutdown', '/netmode'].includes(req.url)) {
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 4000) req.destroy(); });
    req.on('end', () => {
      let tap;
      try { tap = JSON.parse(body); } catch (e) { res.writeHead(400).end(); return; }
      if (req.url === '/set') { if (tap.drop) engine.drop(); else apply(tap); res.writeHead(204).end(); }
      else if (req.url === '/test') handleTest(tap, res);
      else if (req.url === '/netmode') handleNetMode(tap, res);
      else handleShutdown(tap, res);
    });
  } else res.writeHead(404).end('Not found');
});

function reply(res, code, data) { res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(data)); }

function handleTest(tap, res) {
  if (tap.exit) test = null;
  else if (tap.ping) { if (test) test.last = Date.now(); }
  else {
    const def = cur().def;
    if (!test) test = { rig, state: {}, last: 0 };
    test.last = Date.now();
    if (tap.off) test.state = {};
    else if (tap.set) test.state = TESTS.clean(def, tap.set);
    else if (!TESTS.apply(def, test.state, tap)) return reply(res, 400, { error: 'Unknown test button' });
  }
  reply(res, 200, { active: testOn(), state: testOn() ? test.state : {} });
}

// Powering off and switching Wi-Fi need root, so install.sh allows exactly those commands in sudoers.
// POWEROFF_TEST and NETMODE_TEST replace the real commands when testing.
function canPowerOff(cb) {
  if (process.env.POWEROFF_TEST) return cb(true);
  execFile('sudo', ['-n', '-l', '/usr/bin/systemctl', 'poweroff'], (err) => cb(!err));
}
const NET_FILE = process.env.NETMODE_FILE || '/etc/beatlights-netmode';
const NET_HELPER = '/usr/local/sbin/beatlights-netmode';
function netStatus(cb) {
  let mode = 'dev';
  try { mode = fs.readFileSync(NET_FILE, 'utf8').trim() === 'deploy' ? 'deploy' : 'dev'; } catch (e) { /* not set up: developer */ }
  execFile(process.env.NMCLI || 'nmcli', ['-t', '-f', 'NAME,DEVICE', 'connection', 'show', '--active'], (err, out) => {
    let active = null;
    if (!err) for (const line of String(out).split('\n')) { const i = line.lastIndexOf(':'); if (line.slice(i + 1) === 'wlan0') active = line.slice(0, i).replace(/\\:/g, ':'); }
    const setUp = fs.existsSync(NET_FILE) || !!process.env.NETMODE_TEST;
    execFile('hostname', ['-I'], (e2, ips) => cb({
      mode, active, own: active === CONFIG.network.apName, apName: CONFIG.network.apName, known: !err && setUp, ip: e2 ? '' : String(ips).trim().split(' ')[0],
      host: os.hostname() + '.local', port: CONFIG.port
    }));
  });
}
function handleNetMode(tap, res) {
  if (tap.confirm !== true || !['dev', 'deploy'].includes(tap.mode)) return reply(res, 400, { error: 'Not confirmed' });
  const run = process.env.NETMODE_TEST ? (cb) => cb(true) : (cb) => execFile('sudo', ['-n', '-l', NET_HELPER, tap.mode], (err) => cb(!err));
  run((ok) => {
    if (!ok) return reply(res, 501, { error: 'The network switch is not set up yet. On the Pi, run: sudo sh scripts/wifi-hotspot.sh' });
    reply(res, 200, { ok: true, mode: tap.mode });
    log('Network mode: ' + (tap.mode === 'deploy' ? 'deployment (own Wi-Fi)' : 'developer (home Wi-Fi)'));
    if (process.env.NETMODE_TEST) execFile('sh', ['-c', process.env.NETMODE_TEST.replace('MODE', tap.mode)]);
    else execFile('sudo', ['-n', NET_HELPER, tap.mode], (err) => err && log('Network switch failed: ' + err.message));
  });
}

function handleShutdown(tap, res) {
  if (tap.confirm !== true) return reply(res, 400, { error: 'Not confirmed' });
  canPowerOff((ok) => {
    if (!ok) return reply(res, 501, { error: 'Shutdown is not set up yet. On the Pi, run: sudo sh install.sh' });
    reply(res, 200, { ok: true });
    log('Shutdown requested from the page');
    test = null;
    apply({ blackout: true });
    setTimeout(() => {
      if (process.env.POWEROFF_TEST) execFile('sh', ['-c', process.env.POWEROFF_TEST]);
      else execFile('sudo', ['-n', '/usr/bin/systemctl', 'poweroff'], (err) => err && log('Shutdown failed: ' + err.message));
    }, 900);
  });
}

setInterval(() => {
  if (!latest || !clients.size) return;
  const base = {
    rig, dmx: Buffer.from(latest.dmx.subarray(0, cur().channels)).toString('base64'), level: latest.level,
    active: latest.active, drops: latest.drops, strobing: latest.strobing, audio: audioOk, interface: dmxReady, test: testOn(), version
  };
  for (const client of clients) {
    if (client.res.writableLength > 20000) continue; // slow connection: skip frames
    const msg = client.version === version ? base : { ...base, settings: cur().engine.settings };
    client.version = version;
    client.res.write('data: ' + JSON.stringify(msg) + '\n\n');
  }
}, 33);

setInterval(() => {
  if (audioOk) {
    const db = peak > 0 ? Math.round(20 * Math.log10(peak)) + ' dB' : 'silent';
    log(`level ${db} · ${latest ? latest.active : '-'} · ${latest ? latest.beats : 0} beats · ${latest ? latest.drops : 0} drops`);
  }
  peak = 0;
}, 10000);

// ---- start and stop
function stop() {
  if (stopping) return;
  stopping = true;
  log('Stopping, lights out.');
  if (recorder) recorder.kill();
  if (silence) silence.kill();
  if (dmx) dmx.stdin.end(); // the helper blacks out before it quits
  setTimeout(() => process.exit(0), 300);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.on('SIGHUP', stop);
process.stdout.on('error', () => {}); // the SSH window was closed

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? 'Beat Lights is already running (in another window, or as a service).' : e.message);
  process.exit(1);
});
server.listen(CONFIG.port, () => {
  const ips = Object.values(os.networkInterfaces()).flat().filter((n) => n && n.family === 'IPv4' && !n.internal);
  log(`Open http://${os.hostname()}.local:${CONFIG.port}` + ips.map((n) => ` or http://${n.address}:${CONFIG.port}`).join(''));
  log(`Rig: ${cur().label} (${RIG_IDS.length} rig${RIG_IDS.length > 1 ? 's' : ''} found)`);
  startDmx();
  startAudio();
});
