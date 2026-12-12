/* Everything the two control pages share: the controls, the live link to the Pi, warnings, Wi-Fi and shutdown.
   A page calls  const app = await boot(RowsEngine)  (or GridEngine), then draws its own preview from app.buffer. */
'use strict';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const MODE_NOTES = {
  Chill: 'Dimmer, slow effects. Never strobes by itself.',
  Club: 'Rotates all effects and reacts to builds and drops.',
  Peak: 'Faster, harder effects that change more often.'
};
// slider id, setting, scale (slider value / scale = setting), how to show it
const SLIDERS = [
  ['brightness', 'brightness', 100, (v) => Math.round(v) + '%'], ['sensitivity', 'sensitivity', 100, (v) => Math.round(v) + '%'],
  ['droplen', 'dropLength', 10, (v) => (v / 10).toFixed(1) + ' s'], ['contrast', 'contrast', 100, (v) => Math.round(v) + '%'],
  ['smooth', 'smoothing', 100, (v) => Math.round(v) + '%'], ['speed', 'strobeSpeed', 1, (v) => v],
  ['pancenter', 'headPanCenter', 1, (v) => v], ['panrange', 'headRange', 1, (v) => v], ['tiltcenter', 'headTiltCenter', 1, (v) => v],
  ['tiltrange', 'headTiltRange', 1, (v) => v], ['headspeed', 'headSpeed', 1, (v) => v]
];
const TOGGLES = [['autostrobe', 'autoStrobe'], ['moveheads', 'moveHeads'], ['movespiders', 'moveSpiders'], ['flip', 'flipSides'],
  ['revpan', 'reverseHeadPan'], ['revtilt', 'reverseHeadTilt'], ['revspider', 'reverseSpiderTilt'], ['blackout', 'blackout'], ['strobe', 'strobe']];

function sliderHtml(id, label, min, max, value, unit) {
  return `<label for="${id}">${label} <span id="v-${id}">${value}${unit || ''}</span></label><input id="${id}" type="range" min="${min}" max="${max}" value="${value}">`;
}

function controlsHtml(RIG, Engine) {
  const kinds = new Set(RIG.fixtures.map((f) => f.kind));
  const heads = RIG.fixtures.filter((f) => f.kind === 'head');
  const hasTilt = heads.some((f) => f.def.map.tilt), hasSpeed = heads.some((f) => f.def.map.speed);
  const rows = RIG.show === 'rows', bars = RIG.fixtures.filter((f) => f.kind === 'bar');
  let h = '';
  if (RIG.rigs.length > 1) {
    h += `<section><h2>Rig</h2><div class="row" id="rigs">${RIG.rigs.map((r) => `<button data-rig="${esc(r.id)}">${esc(r.name)}</button>`).join('')}</div>
    <p class="note">Only one rig is ever driven. Switching sends zeros to the other rigs. Power off the other rigs' lights too, wireless fixtures especially.</p></section>`;
  }
  h += `<section><h2>Tools</h2><div class="row"><a class="file" href="/test" style="text-decoration:none">Fixture test</a><button id="poweroff">Shut down the Pi</button></div>
    <p class="note" id="powernote">Shut the Pi down here before unplugging it, so the SD card is not damaged. Wait about 15 seconds after.</p></section>
  <section id="netsec" hidden><h2>Network</h2>
    <div class="row" id="netmodes"><button data-mode="dev">Developer mode</button><button data-mode="deploy">Deployment mode</button></div>
    <p class="note" id="netstatus">Checking the Wi-Fi...</p>
    <p class="note">Developer joins your home Wi-Fi, and only makes its own network if home is out of range. Deployment always makes its own network and ignores home Wi-Fi.</p></section>
  <section><h2>Status</h2><div id="link" role="status">Connecting to the Pi...</div>
    <p class="note">Listening to ${esc(RIG.audioLabel)}. This page shows what the Pi is sending to the lights.</p></section>
  <section><h2>Show mode</h2><div class="row" id="modes"></div><p class="note" id="modenote"></p></section>
  <section><h2>Effect</h2><div class="row" id="effects"></div></section>
  <section><h2>Colors</h2><div class="row" id="palettes"></div></section>
  <section>${sliderHtml('brightness', 'Brightness', 0, 100, 80, '%')}${sliderHtml('sensitivity', 'Beat sensitivity', 0, 100, 50, '%')}
    ${sliderHtml('droplen', 'Drop strobe length', 5, 40, 20, '')}${rows ? sliderHtml('contrast', 'Dark to bright', 0, 100, 80, '%') + sliderHtml('smooth', 'Smoothness', 0, 100, 60, '%') : ''}
    ${sliderHtml('speed', 'Strobe speed', 10, 255, 180, '')}</section>
  <section><div class="row"><button id="allowstrobe" aria-pressed="true">Strobes on</button><button id="autostrobe" aria-pressed="true">Strobe on drops</button>
    <button id="dropnow">Drop now</button><button id="strobe">Hold to strobe</button>
    <button id="blackout" aria-pressed="false" style="flex:1;border-color:var(--danger)">Blackout (B)</button></div>
    <p class="note">The on-screen strobe is slowed to 3 flashes a second. The real lights flash at their own rate.</p></section>`;
  if (heads.length || kinds.has('beams') || bars.length > 1) {
    h += '<section><h2>' + (kinds.has('beams') ? 'Heads and beam bars' : heads.length ? 'Moving heads' : 'Bars') + '</h2><div class="row">';
    if (heads.length) h += '<button id="moveheads" aria-pressed="true">Move heads</button>';
    if (kinds.has('beams')) h += '<button id="movespiders" aria-pressed="true">Move beam bars</button>';
    if (rows) h += '<button id="flip" aria-pressed="false">Swap left and right</button>';
    h += '</div>';
    if (!rows && bars.length > 1) h += `<p class="note" style="margin-top:12px">If an effect runs the wrong way along a bar, flip that bar:</p><div class="row" id="flips">${bars.map((f, i) => `<button data-bar="${i}" aria-pressed="false">Flip ${esc(f.name)}</button>`).join('')}</div>`;
    if (heads.length) {
      h += `<p class="note">Turn the movement off to try the colors alone.</p>
      ${sliderHtml('pancenter', 'Head pan center', 0, 255, 128, '')}
      <label for="panrange">Head sweep width: <span id="v-panrange">40</span> steps (about <span id="v-deg">85</span>&deg; each way)</label>
      <input id="panrange" type="range" min="0" max="127" value="40">`;
      if (hasTilt) h += `${sliderHtml('tiltcenter', 'Head tilt center', 0, 255, 128, '')}
      <label for="tiltrange">Head tilt range: <span id="v-tiltrange">45</span> steps (about <span id="v-tiltdeg">48</span>&deg; up from the center)</label>
      <input id="tiltrange" type="range" min="0" max="127" value="45">`;
      if (hasSpeed) h += sliderHtml('headspeed', 'Head motor speed', 0, 255, 0, '');
      h += `<div class="row" style="margin-top:8px"><button id="revpan" aria-pressed="false">Reverse head pan</button>${hasTilt ? '<button id="revtilt" aria-pressed="false">Reverse head tilt</button>' : ''}`;
      if (kinds.has('beams')) h += '<button id="revspider" aria-pressed="false">Reverse beam bar tilt</button>';
      h += `</div><p class="note">Set the tilt center until the heads point straight out at the back of the room, then the effects lift them from there. If a head swings the wrong way, reverse it. Angles assume 540&deg; of pan and 270&deg; of tilt, so they are a guide only.</p>`;
    }
    h += '</section>';
  }
  return h;
}

function group(el, names, current, pick) {
  names.forEach((n) => {
    const b = document.createElement('button');
    b.textContent = n;
    b.setAttribute('aria-pressed', n === current);
    b.onclick = () => { pick(n); [...el.children].forEach((c) => c.setAttribute('aria-pressed', c === b)); };
    el.append(b);
  });
}

async function boot(Engine) {
  const RIG = await (await fetch('/rig.json', { cache: 'no-store' })).json();
  const local = Engine.defaults();
  let queue = {}, sending = false;
  async function flush() {
    if (sending) return;
    sending = true;
    while (Object.keys(queue).length) {
      const body = queue.drop ? { drop: true } : queue;
      if (queue.drop) delete queue.drop; else queue = {};
      try { await fetch('/set', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
      catch (e) { /* the banner shows a lost connection */ }
    }
    sending = false;
  }
  const S = new Proxy(local, { set(o, key, value) { o[key] = value; queue[key] = value; flush(); return true; } });
  const app = { RIG, Engine, local, S, now: null, heard: 0, buffer: new Uint8Array(512), onSettings: () => {}, draw: null, shuttingDown: false,
    drop: () => { queue.drop = true; flush(); } };
  $('rigname').textContent = RIG.name;
  document.title = 'Beat Lights: ' + RIG.name;
  $('side').innerHTML = controlsHtml(RIG, Engine);
  wireControls(app);
  wireTools(app);
  startStream(app);
  setInterval(() => updateAlert(app), 400);
  requestAnimationFrame(function frame(ms) {
    const { now } = app, live = now && performance.now() - app.heard < 1500;
    if (now) {
      if (app.draw) app.draw(app.buffer, ms / 1000, now.strobing);
      for (const k of ['bass', 'mid', 'high']) $('m-' + k).style.width = (now.level[k] * 100) + '%';
      setText('status', local.blackout ? 'Blackout' : now.active === 'Idle' ? 'Idle. Play something on the mixer.' : `${local.mode} · ${now.active} · ${now.drops} drops`);
    }
    setText('link', !live ? 'Not connected to the Pi'
      : `Audio: ${now.audio ? 'listening' : 'not found'}` + (RIG.dmxDriver === 'none' ? ' · No DMX output (preview only)' : ` · DMX box: ${now.interface ? 'connected' : 'not found'}`));
    requestAnimationFrame(frame);
  });
  return app;
}
const setText = (id, v) => { if ($(id).textContent !== v) $(id).textContent = v; };

function wireControls(app) {
  const { RIG, Engine, local, S } = app;
  const rigs = $('rigs');
  let armed = null;
  if (rigs) for (const b of rigs.children) {
    const id = b.dataset.rig, name = b.textContent;
    b.setAttribute('aria-pressed', id === RIG.id);
    b.onclick = () => {
      if (id === RIG.id) return;
      if (armed !== b) { armed = b; b.textContent = 'Tap again to switch'; setTimeout(() => { if (armed === b) { armed = null; b.textContent = name; } }, 3000); return; }
      S.rig = id;
    };
  }
  group($('modes'), Object.keys(Engine.MODES), 'Club', (n) => { S.mode = n; $('modenote').textContent = MODE_NOTES[n]; });
  $('modenote').textContent = MODE_NOTES.Club;
  group($('effects'), ['Auto', ...Engine.EFFECTS], 'Auto', (n) => S.effect = n);
  group($('palettes'), Object.keys(Engine.PALETTES), 'Neon', (n) => S.palette = n);
  for (const [id, key, scale] of SLIDERS) {
    const el = $(id);
    if (el) el.oninput = () => { S[key] = el.value / scale; };
  }
  for (const [id, key] of TOGGLES) {
    const el = $(id);
    if (el && !['blackout', 'strobe'].includes(id)) el.onclick = () => { S[key] = !S[key]; el.setAttribute('aria-pressed', S[key]); };
  }
  $('dropnow').onclick = () => app.drop();
  const blackout = () => { S.blackout = !S.blackout; $('blackout').setAttribute('aria-pressed', S.blackout); };
  $('blackout').onclick = blackout;
  document.addEventListener('keydown', (e) => { if (e.key.toLowerCase() === 'b' && !e.repeat) blackout(); });
  const strobe = $('strobe'), strobeOn = (on) => { S.strobe = on; strobe.setAttribute('aria-pressed', on); };
  strobe.onpointerdown = () => strobeOn(true);
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) strobe.addEventListener(ev, () => strobeOn(false));
  strobe.onkeydown = (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); strobeOn(true); } };
  strobe.onkeyup = () => strobeOn(false);
  $('allowstrobe').onclick = () => { S.allowStrobe = !S.allowStrobe; };
  const flips = $('flips');
  if (flips) for (const b of flips.children) b.onclick = () => { const f = local.flip.slice(); f[+b.dataset.bar] = !f[+b.dataset.bar]; S.flip = f; };
}

function syncControls(app, settings) {
  const { local } = app;
  Object.assign(local, settings);
  for (const [id, value] of [['modes', local.mode], ['effects', local.effect], ['palettes', local.palette]]) {
    [...$(id).children].forEach((b) => b.setAttribute('aria-pressed', b.textContent === value));
  }
  setText('modenote', MODE_NOTES[local.mode]);
  for (const [id, key] of TOGGLES) { const el = $(id); if (el && key in local) el.setAttribute('aria-pressed', !!local[key]); }
  for (const [id, key, scale, label] of SLIDERS) {
    const el = $(id);
    if (!el || !(key in local)) continue;
    const value = Math.round(local[key] * scale);
    if (document.activeElement !== el) el.value = value;
    setText('v-' + id, String(label(value)));
  }
  if ($('v-deg')) setText('v-deg', String(Math.round(local.headRange / 255 * 540)));
  if ($('v-tiltdeg')) setText('v-tiltdeg', String(Math.round(local.headTiltRange / 255 * 270)));
  const flips = $('flips');
  if (flips && Array.isArray(local.flip)) [...flips.children].forEach((b) => b.setAttribute('aria-pressed', !!local.flip[+b.dataset.bar]));
  const on = local.allowStrobe !== false, allow = $('allowstrobe');
  allow.setAttribute('aria-pressed', on);
  allow.textContent = on ? 'Strobes on' : 'Strobes off';
  for (const id of ['strobe', 'autostrobe']) { const b = $(id); b.disabled = !on; b.style.opacity = on ? '' : '0.45'; }
}

function startStream(app) {
  new EventSource('/stream').onmessage = (e) => {
    const now = JSON.parse(e.data);
    if (now.rig !== app.RIG.id) { location.reload(); return; }
    app.now = now; app.heard = performance.now();
    if (now.settings) { syncControls(app, now.settings); app.onSettings(now.settings); }
    const raw = atob(now.dmx);
    for (let i = 0; i < raw.length; i++) app.buffer[i] = raw.charCodeAt(i);
  };
}

/* Warning banner */
function updateAlert(app) {
  const { now, RIG } = app, el = $('alert');
  let msg = '', info = false;
  if (app.shuttingDown) { msg = "Shutting down. Wait about 15 seconds, until the Pi's green light stops flashing, then unplug it."; info = true; }
  else if (!now) { if (performance.now() > 4000) msg = 'No connection to the Pi. Check the Wi-Fi, and that the Pi is on.'; }
  else if (performance.now() - app.heard > 2500) msg = 'Lost connection to the Pi. Check the Wi-Fi, and that the Pi is still on.';
  else {
    const parts = [];
    if (RIG.dmxDriver !== 'none' && !now.interface) parts.push('DMX box not found. No light is getting a signal. Check the USB cable to the DMX interface.');
    if (!now.audio) parts.push('No audio input. The lights will not follow the music. Check the USB cable and that the mixer is on.');
    info = !parts.length;
    if (RIG.examples) parts.push('This is the example rig, not your lights. See docs/FIXTURES.md to add your own.');
    if (now.test) parts.push('Test mode: the show is paused. Open Fixture test and tap Back to show.');
    msg = parts.join(' ');
  }
  el.hidden = !msg;
  if (el.textContent !== msg) el.textContent = msg;
  el.style.background = info ? 'var(--accent)' : 'var(--danger)';
  el.style.color = info ? '#1b1306' : '#16060a';
}

/* Wi-Fi mode and shutdown */
function wireTools(app) {
  const netButtons = [...document.querySelectorAll('#netmodes button')];
  const NET_LABELS = { dev: 'Developer mode', deploy: 'Deployment mode' };
  let netArmed = null, netLocked = false;
  async function netRefresh() {
    if (netLocked) return;
    try {
      const j = await (await fetch('/netmode.json', { cache: 'no-store' })).json();
      $('netsec').hidden = !j.known;
      for (const b of netButtons) b.setAttribute('aria-pressed', b.dataset.mode === j.mode);
      const where = j.own ? `Running its own network, ${j.apName} (${j.ip}).` : j.active ? `Connected to ${j.active} (${j.ip}).` : 'Not connected to any Wi-Fi yet.';
      setText('netstatus', (j.mode === 'deploy' ? 'Deployment mode. ' : 'Developer mode. ') + where);
      app.net = j;
    } catch (e) { /* the banner shows a lost connection */ }
  }
  for (const b of netButtons) {
    b.onclick = async () => {
      const mode = b.dataset.mode, note = $('netstatus');
      if (b.getAttribute('aria-pressed') === 'true') return;
      if (netArmed !== b) {
        netArmed = b; b.textContent = 'Tap again to switch';
        setTimeout(() => { if (netArmed === b) { netArmed = null; b.textContent = NET_LABELS[mode]; } }, 3000);
        return;
      }
      netArmed = null; b.textContent = NET_LABELS[mode];
      try {
        const r = await fetch('/netmode', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode, confirm: true }) });
        if (!r.ok) { note.textContent = (await r.json()).error; return; }
        netLocked = true;
        for (const x of netButtons) x.setAttribute('aria-pressed', x === b);
        const n = app.net || {};
        note.textContent = mode === 'deploy'
          ? `Switching in a few seconds. This page will stop answering. Join the ${n.apName || 'hotspot'} Wi-Fi on your phone, then open http://10.42.0.1:${n.port || 8080}`
          : `Switching in a few seconds. This page will stop answering. Rejoin your home Wi-Fi, then open http://${n.host || 'your-pi.local'}:${n.port || 8080} (if home Wi-Fi is not in range, the Pi keeps its own network running).`;
      } catch (e) { note.textContent = 'Could not reach the Pi.'; }
    };
  }
  netRefresh(); setInterval(netRefresh, 20000);

  const power = $('poweroff');
  let powerArmed = false;
  power.onclick = async () => {
    if (!powerArmed) {
      powerArmed = true; power.textContent = 'Tap again to shut down';
      setTimeout(() => { powerArmed = false; power.textContent = 'Shut down the Pi'; }, 3000);
      return;
    }
    powerArmed = false; power.textContent = 'Shut down the Pi';
    try {
      const r = await fetch('/shutdown', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }) });
      if (r.ok) { app.shuttingDown = true; updateAlert(app); }
      else $('powernote').textContent = (await r.json()).error;
    } catch (e) { $('powernote').textContent = 'Could not reach the Pi.'; }
  };
}

/* Small drawing helpers for the previews */
const rgb = (c, a = 1) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;
const sum = (c, k) => [Math.min(255, c[0] * k), Math.min(255, c[1] * k), Math.min(255, c[2] * k)];
const lum = (c) => Math.max(c[0], c[1], c[2]) / 255;
function glow(ctx, x, y, r, c, a) {
  if (a < 0.02) return;
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, rgb(c, a)); g.addColorStop(1, rgb(c, 0));
  ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
}
// Reads a fixture's channels back out of a DMX frame the way the fixture itself would show them.
// v(n) is channel n of that fixture, 1-based. blink is true during the "off" half of a strobe flash.
function readColor(f, dmx, blink) {
  const d = f.def, v = (n) => dmx[f.address - 1 + n - 1] || 0, m = d.map || {};
  if (f.kind === 'light') {
    const k = (m.dimmer ? v(m.dimmer) / 255 : 1) * (d.strobe && v(d.strobe.channel) >= 10 && blink ? 0 : 1);
    return [Math.min(255, v(m.red) + v(m.white || 0)) * k, Math.min(255, v(m.green) + v(m.white || 0)) * k, Math.min(255, v(m.blue) + v(m.white || 0)) * k];
  }
  if (f.kind === 'head') {
    let on = 1;
    const dim = d.dimmer, hw = d.strobe;
    if (dim) {
      const x = v(dim.channel);
      if (hw && hw.channel === dim.channel && x >= hw.min && x <= hw.max) on = blink ? 0 : 1;
      else on = Math.max(0, Math.min(1, (x - dim.min) / (dim.max - dim.min || 1)));
    }
    if (hw && hw.channel !== (dim && dim.channel) && v(hw.channel) >= hw.min && blink) on = 0;
    const w = m.white ? v(m.white) : 0;
    return m.red ? [Math.min(255, v(m.red) + w) * on, Math.min(255, v(m.green) + w) * on, Math.min(255, v(m.blue) + w) * on] : [255 * on, 255 * on, 255 * on];
  }
  return [0, 0, 0];
}
