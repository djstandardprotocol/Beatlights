/* Grid show: audio band levels in, DMX channels out. No browser APIs.
   The effects play on a virtual grid of 4 pixel bars with 20 segments each. Every real bar (any number of bars, any
   number of segments) takes the look of the grid at its place, left to right, so a rig of 2 bars of 8 pixels or 6 bars
   of 60 works with the same effects. What each bar's channels mean comes from its fixture profile. Moving heads in the
   rig follow the bars with a simple routine of their own. */
(function (root) {
  const TUBES = 4, SEGS = 20, PIXELS = TUBES * SEGS;      // the virtual grid
  const PALETTES = {
    Neon:  [[255, 0, 160], [0, 220, 255], [130, 40, 255]],
    Rainbow: [[255, 0, 0], [255, 0, 0], [255, 0, 0]], // hue comes from position, see paint()
    Fire:  [[255, 30, 0], [255, 120, 0], [255, 200, 20]],
    Ice:   [[0, 70, 255], [0, 200, 255], [170, 220, 255]],
    Toxic: [[60, 255, 0], [160, 0, 255], [230, 255, 0]],
    Blood: [[255, 0, 0], [140, 0, 20], [255, 60, 40]],
    White: [[255, 255, 255], [150, 170, 210], [255, 230, 190]]
  };
  const EFFECTS = ['Pulse', 'Hop', 'Snake', 'Spectrum', 'Rise', 'Rain', 'Burst',
    'Split', 'Checker', 'Ping pong', 'Wave', 'Theater', 'Sparkle', 'Glitch',
    'Fireworks', 'Flames', 'Stack', 'Slosh', 'Helix', 'Scanner', 'Bounce', 'Comets',
    'Zipper', 'Wipe', 'Orbit', 'Lightning', 'Warp', 'Slash', 'Heartbeat', 'Hourglass'];
  const MODES = {
    Chill: { list: ['Wave', 'Helix', 'Orbit', 'Rain', 'Slosh', 'Hourglass', 'Spectrum', 'Flames', 'Rise'], hits: 32, secs: 45, gain: 0.55, punch: 0.4, drops: false },
    Club:  { list: EFFECTS, hits: 16, secs: 25, gain: 1, punch: 1, drops: true },
    Peak:  { list: ['Hop', 'Fireworks', 'Split', 'Scanner', 'Checker', 'Stack', 'Burst', 'Comets',
                   'Glitch', 'Bounce', 'Snake', 'Theater', 'Pulse', 'Zipper', 'Lightning',
                   'Wipe', 'Warp', 'Slash', 'Heartbeat'],
             hits: 8, secs: 14, gain: 1, punch: 1, drops: true }
  };
  const BAND_HZ = { bass: [35, 150], mid: [250, 2000], high: [4000, 12000] };

  // linear FFT magnitudes -> RMS level per band
  function bandsFromSpectrum(mags, sampleRate, fftSize) {
    const out = {};
    for (const key in BAND_HZ) {
      const lo = Math.max(1, Math.round(BAND_HZ[key][0] * fftSize / sampleRate));
      const hi = Math.min(mags.length - 1, Math.round(BAND_HZ[key][1] * fftSize / sampleRate));
      let sum = 0;
      for (let i = lo; i <= hi; i++) sum += mags[i] * mags[i];
      out[key] = Math.sqrt(sum / (hi - lo + 1));
    }
    return out;
  }

  const defaults = () => ({
    mode: 'Club', effect: 'Auto', palette: 'Neon', brightness: 0.8, sensitivity: 0.5,
    autoStrobe: true, allowStrobe: true, dropLength: 2, strobe: false, strobeSpeed: 180,
    blackout: false, flip: [],
    moveHeads: true, headPanCenter: 128, headTiltCenter: 128, headRange: 40, headTiltRange: 45,
    reverseHeadPan: false, reverseHeadTilt: false, headSpeed: 0
  });
  const strobeValue = (s, speed) => s.min + Math.round((Math.max(10, Math.min(255, speed)) - 10) / 245 * (s.max - s.min));

  function createEngine(rig, random) {
    const rnd = random || Math.random;
    const settings = defaults();
    const bars = rig.fixtures.filter((f) => f.kind === 'bar');
    const heads = rig.fixtures.filter((f) => f.kind === 'head').map((f) => ({ ...f, pan: 0, tilt: 0 }));
    settings.flip = bars.map(() => false);
    const dmx = new Uint8Array(512);
    const px = Array.from({ length: PIXELS }, () => [0, 0, 0]);
    const peak = { bass: 0, mid: 0, high: 0 };
    const level = { bass: 0, mid: 0, high: 0 };
    const sparks = new Float32Array(PIXELS), sparkColor = new Uint8Array(PIXELS);
    let flux = [], prevBass = 0, last = null, lastBeat = -10, lastSound = -10;
    let beats = 0, flash = 0, intervals = [];
    let recentBass = [], bassRef = 0, lowSince = null, lastLow = -10, armedSince = null;
    let dropUntil = -1, lastDrop = -100, drops = 0, wantDrop = false;
    let slot = 0, slotBeats = 0, slotTime = null, slotMode = null;
    let waves = [], blocks = [], march = 0, drift = 0, head = 0, lastGlitch = 0;
    let comets = [], rockets = [], booms = [], falling = [], stacks = [[], [], [], []], wipe = 0;
    let spin = 0, tilt = 0, tiltSpeed = 0, burn = 0;
    const heat = Array.from({ length: TUBES }, () => new Float32Array(SEGS));
    const balls = Array.from({ length: TUBES }, () => ({ y: 0, v: 0 }));
    const trail = new Float32Array(PIXELS);
    let bolts = [], stars = [], orbit = 0, slide = 0, starDebt = 0, hue = 0;

    // A drop is: bass disappears for a while, then comes back hard.
    function findDrop(bands, t, dt) {
      recentBass.push({ t, v: bands.bass });
      while (t - recentBass[0].t > 1.2) recentBass.shift(); // longer than a half-time kick gap
      const recent = recentBass.reduce((m, r) => Math.max(m, r.v), 0);

      if (t - lastSound > 4) { lowSince = armedSince = null; return false; } // between tracks
      const low = bassRef > 0.004 && recent < 0.3 * bassRef;
      if (low) {
        if (lowSince === null) lowSince = t;
        lastLow = t;
        if (t - lowSince > 1.5 && armedSince === null) armedSince = lowSince;
        if (t - lowSince > 30) { bassRef = recent; lowSince = armedSince = null; } // just a quieter track
      } else {
        lowSince = null;
        bassRef = Math.max(recent, bassRef * Math.pow(0.5, dt / 45));
      }
      if (armedSince !== null && t - lastLow > 6) armedSince = null;
      if (armedSince !== null && bands.bass > 0.55 * bassRef) {
        armedSince = null;
        return t - lastDrop > 12;
      }
      return false;
    }

    function analyse(bands, t, dt) {
      const decay = Math.pow(0.5, dt / 6); // auto gain: peaks halve every 6 s
      for (const k in level) {
        peak[k] = Math.max(bands[k], peak[k] * decay, 0.002);
        const v = bands[k] < 0.0004 ? 0 : bands[k] / peak[k];
        level[k] = v > level[k] ? v : level[k] + (v - level[k]) * Math.min(1, dt * 12);
      }
      const raw = bands.bass < 0.0004 ? 0 : bands.bass / peak.bass;
      const rise = Math.max(0, raw - prevBass);
      prevBass = raw;
      if (bands.bass + bands.mid + bands.high > 0.0006) lastSound = t;

      const mean = flux.reduce((a, f) => a + f.v, 0) / (flux.length || 1);
      const sd = Math.sqrt(flux.reduce((a, f) => a + (f.v - mean) ** 2, 0) / (flux.length || 1));
      const k = 2.6 - settings.sensitivity * 2.2;
      const floor = 0.22 - settings.sensitivity * 0.16;
      flux.push({ t, v: rise });
      while (flux.length && t - flux[0].t > 1.5) flux.shift();

      const beat = rise > mean + k * sd && rise > floor && t - lastBeat > 0.28;
      if (beat) {
        if (t - lastBeat < 2) intervals.push(t - lastBeat);
        if (intervals.length > 12) intervals.shift();
        lastBeat = t;
        beats++;
      }
      return beat;
    }

    const colors = () => PALETTES[settings.palette];
    const phrase = () => Math.floor(beats / 8);
    const colorAt = (n) => colors()[((n % 3) + 3) % 3];
    function set(i, c, a) { px[i][0] = c[0] * a; px[i][1] = c[1] * a; px[i][2] = c[2] * a; }
    // x = tube 0-3 left to right, y = segment 0-19 bottom to top
    function each(fn) {
      for (let x = 0; x < TUBES; x++) for (let y = 0; y < SEGS; y++) {
        const r = fn(x, y);
        set(x * SEGS + y, r[0], r[1]);
      }
    }
    const bounceTube = () => [0, 1, 2, 3, 2, 1][beats % 6];
    const WHITE = [255, 255, 255];
    function paint(p, x, y) {
      const value = Math.max(p[0], p[1], p[2]);
      if (!value) return p;
      const white = Math.min(p[0], p[1], p[2]) / value;
      const h = (((y / SEGS) * 0.75 + x * 0.12 - hue) % 1 + 1) % 1 * 6;
      return [5, 3, 1].map((n) => {
        const k = (n + h) % 6;
        const full = 1 - Math.max(0, Math.min(k, 4 - k, 1));
        return value * (full + (1 - full) * white);
      });
    }
    const mix = (a, b, m) => [0, 1, 2].map((j) => a[j] + (b[j] - a[j]) * m);
    // typical seconds between recent beats
    const tempo = () => {
      const s = [...intervals].sort((a, b) => a - b);
      return s.length ? Math.min(1.2, Math.max(0.3, s[Math.floor(s.length / 2)])) : 0.47;
    };

    const render = {
      Pulse() { each(() => [colorAt(Math.floor(beats / 4)), 0.05 + flash * 0.95]); },
      Hop() {
        each((x) => {
          const age = ((beats - x) % 4 + 4) % 4; // beats since this tube was hit
          return [colorAt(beats - age), age === 0 ? 0.4 + flash * 0.6 : [0, 0.18, 0.07, 0.02][age]];
        });
      },
      Snake(dt, beat) {
        // up tube 1, down tube 2, up tube 3, down tube 4
        head = (head + dt * (22 + level.mid * 40) + (beat ? 4 : 0)) % PIXELS;
        each((x, y) => {
          const i = x * SEGS + (x % 2 ? SEGS - 1 - y : y);
          const d = ((head - i) % 40 + 40) % 40;
          return [colorAt(phrase() + Math.floor((((head - i) % 80 + 80) % 80) / 40)), d < 18 ? (1 - d / 18) ** 1.5 : 0];
        });
      },
      Spectrum() {
        // outer tubes follow bass, inner tubes follow mids, highs light the tips
        each((x, y) => {
          const outer = x === 0 || x === 3;
          const h = (outer ? level.bass ** 1.5 : level.mid) * SEGS;
          if (y >= SEGS - 2) return [colorAt(phrase() + 2), level.high ** 2];
          return [colorAt(phrase() + (outer ? 0 : 1)), y < h ? 1 : 0];
        });
      },
      Rise(dt, beat) {
        if (beat) waves.push({ y: 0, c: beats });
        waves.forEach((w) => w.y += dt * 34);
        waves = waves.filter((w) => w.y < SEGS + 4);
        each((x, y) => {
          let a = 0.03, c = colorAt(phrase());
          for (const w of waves) {
            const v = Math.exp(-((y - w.y) ** 2) / 5);
            if (v > a) { a = v; c = colorAt(w.c); }
          }
          return [c, a];
        });
      },
      Rain(dt) {
        drift += dt * (10 + level.mid * 22);
        each((x, y) => {
          const d = ((y + drift + x * 7) % 14 + 14) % 14;
          return [colorAt(phrase() + x % 2), d < 7 ? (1 - d / 7) ** 1.5 : 0];
        });
      },
      Burst() {
        // opens from the middle of each tube on every hit
        const size = 1 + flash ** 0.5 * 9;
        each((x, y) => [colorAt(beats + x % 2), Math.abs(y - 9.5) < size ? 0.15 + flash * 0.85 : 0.02]);
      },
      Split() {
        const inner = beats % 2 === 1;
        each((x) => {
          const mine = (x === 1 || x === 2) === inner;
          return [colorAt(phrase() + (x === 1 || x === 2 ? 1 : 0)), mine ? 0.2 + flash * 0.8 : 0.02];
        });
      },
      Checker() {
        each((x, y) => {
          const on = (Math.floor(y / 5) + x + beats) % 2 === 0;
          return [colorAt(phrase() + x % 2), on ? 0.3 + flash * 0.7 : 0];
        });
      },
      'Ping pong'() {
        each((x) => [colorAt(Math.floor(beats / 6)), x === bounceTube() ? 0.4 + flash * 0.6 : 0.03]);
      },
      Wave(dt) {
        drift += dt * (1.2 + level.mid * 3);
        each((x, y) => {
          const h = 9 + 7 * Math.sin(drift - x * 1.1) + level.bass * 4;
          return [colorAt(phrase() + (y > h - 4 ? 1 : 0)), y < h ? 0.85 : 0.04];
        });
      },
      Theater(dt, beat) {
        march += dt * 6 + (beat ? 2 : 0);
        const o = Math.floor(march);
        each((x, y) => {
          const k = ((y - o) % 6 + 6) % 6;
          return [colorAt(phrase() + x % 2), k < 2 ? 0.6 + flash * 0.4 : 0];
        });
      },
      Sparkle(dt) {
        const spawn = level.high * level.high * 70 * dt;
        const count = Math.floor(spawn) + (rnd() < spawn % 1 ? 1 : 0);
        for (let n = 0; n < count; n++) {
          const i = Math.floor(rnd() * PIXELS);
          sparks[i] = 1; sparkColor[i] = Math.floor(rnd() * 3);
        }
        const wash = colorAt(phrase());
        for (let i = 0; i < PIXELS; i++) {
          sparks[i] *= Math.pow(0.02, dt);
          const c = colorAt(sparkColor[i]);
          for (let j = 0; j < 3; j++) px[i][j] = Math.min(255, c[j] * sparks[i] + wash[j] * flash * 0.35);
        }
      },
      Glitch(dt, beat, t) {
        if (beat || t - lastGlitch > 0.5) {
          lastGlitch = t;
          blocks = Array.from({ length: 7 }, () => ({
            at: Math.floor(rnd() * PIXELS), len: 2 + Math.floor(rnd() * 7), c: Math.floor(rnd() * 3), a: 1
          }));
        }
        each(() => [[0, 0, 0], 0]);
        for (const k of blocks) {
          k.a *= Math.pow(0.1, dt);
          for (let n = 0; n < k.len; n++) set((k.at + n) % PIXELS, colorAt(k.c), k.a);
        }
      },
      Fireworks(dt, beat) {
        // a rocket climbs for one beat, then bursts across the tubes on the next
        const period = tempo();
        if (beat && beats % 2 === 0) {
          rockets.push({ x: Math.floor(rnd() * TUBES), age: 0, dur: period, top: 11 + rnd() * 6, c: Math.floor(beats / 2) });
        }
        rockets.forEach((r) => r.age += dt);
        for (const r of rockets) if (r.age >= r.dur) booms.push({ x: r.x, y: r.top, age: 0, c: r.c });
        rockets = rockets.filter((r) => r.age < r.dur);
        booms.forEach((b) => b.age += dt);
        booms = booms.filter((b) => b.age < 0.9);
        each((x, y) => {
          let a = 0.02, c = colorAt(phrase());
          for (const r of rockets) {
            if (r.x !== x) continue;
            const d = r.top * (1 - (1 - r.age / r.dur) ** 2) - y;
            if (d >= -0.5 && d < 5 && 0.8 * (1 - d / 5) > a) { a = 0.8 * (1 - d / 5); c = mix(colorAt(r.c), WHITE, 0.6); }
          }
          for (const b of booms) {
            const ring = Math.abs(Math.hypot((x - b.x) * 5, y - b.y) - b.age * 24);
            const v = Math.max(0, 1 - ring / 4) ** 0.7 * (1 - b.age / 0.9) ** 0.5 * (0.75 + 0.25 * rnd());
            if (v > a) { a = v; c = mix(colorAt(b.c), WHITE, Math.max(0, 0.8 - b.age * 4)); }
          }
          return [c, a];
        });
      },
      Flames(dt, beat) {
        burn += dt;
        for (let steps = 0; burn >= 1 / 30 && steps < 4; steps++) {
          burn -= 1 / 30;
          for (const h of heat) {
            for (let y = 0; y < SEGS; y++) h[y] = Math.max(0, h[y] - rnd() * (0.23 - level.bass * 0.11));
            for (let y = SEGS - 1; y >= 2; y--) h[y] = (h[y - 1] + h[y - 2] * 2) / 3;
            h[1] = h[0];
            h[0] = Math.min(1, 0.55 + rnd() * 0.35 + level.bass * 0.3);
          }
        }
        if (beat) heat.forEach((h) => { for (let y = 0; y < 6; y++) h[y] = 1; });
        each((x, y) => {
          const v = heat[x][y];
          if (v < 0.5) return [colorAt(phrase()), (v * 2) ** 1.5];
          return [mix(colorAt(phrase()), colorAt(phrase() + 1), (v - 0.5) * 2), 1];
        });
      },
      Stack(dt, beat) {
        // two blocks drop on every hit; when all four tubes are full they flash and clear
        if (beat) {
          const used = stacks.map((s, x) => s.length + falling.filter((f) => f.x === x).length);
          if (Math.min(...used) >= 5) {
            if (!falling.length) { stacks = [[], [], [], []]; wipe = 1; }
          } else {
            for (let n = 0; n < 2; n++) {
              const low = Math.min(...used);
              const open = [0, 1, 2, 3].filter((x) => used[x] === low && low < 5);
              if (!open.length) break;
              const x = open[Math.floor(rnd() * open.length)];
              used[x]++;
              falling.push({ x, y: SEGS + n * 4, c: beats + n });
            }
          }
        }
        for (const f of falling) {
          f.y -= dt * 55;
          if (f.y <= stacks[f.x].length * 4) { stacks[f.x].push(f.c); f.done = true; }
        }
        falling = falling.filter((f) => !f.done);
        wipe *= Math.pow(0.02, dt);
        each((x, y) => {
          const n = Math.floor(y / 4);
          let c = colorAt(phrase()), a = 0.02;
          if (n < stacks[x].length) { c = colorAt(stacks[x][n]); a = y % 4 === 3 ? 0.15 : 0.55 + flash * 0.45; }
          for (const f of falling) if (f.x === x && y >= f.y && y < f.y + 3) { c = colorAt(f.c); a = 1; }
          return wipe > a ? [WHITE, wipe] : [c, a];
        });
      },
      Slosh(dt, beat) {
        // liquid in the four tubes, tipped side to side by each hit
        if (beat) tiltSpeed += (beats % 2 ? 1 : -1) * 11;
        const step = Math.min(dt, 1 / 30);
        tiltSpeed += (-tilt * 45 - tiltSpeed * 3) * step;
        tilt += tiltSpeed * step;
        drift += dt * 6;
        each((x, y) => {
          const h = 8 + level.bass * 4 + tilt * (x - 1.5) * 4 + Math.sin(drift + x * 1.7) * 0.8;
          const d = h - y;
          if (d < 0) return [colorAt(phrase()), 0.02];
          if (d < 1.6) return [mix(colorAt(phrase() + 1), WHITE, 0.4), 1];
          return [colorAt(phrase()), Math.max(0.25, 0.85 - d * 0.045)];
        });
      },
      Helix(dt, beat) {
        spin += dt * (2 + level.mid * 3) + (beat ? 0.5 : 0);
        each((x, y) => {
          const angle = spin + x * 0.9;
          const p = 9.5 + 8.5 * Math.sin(angle), q = 19 - p;
          const front = 0.5 + 0.5 * Math.cos(angle); // dimmer when a strand is "behind"
          const a = Math.max(0, 1 - Math.abs(y - p) / 2.5) * (0.3 + 0.7 * front);
          const b = Math.max(0, 1 - Math.abs(y - q) / 2.5) * (1 - 0.7 * front);
          if (a >= b && a > 0.08) return [colorAt(phrase()), a];
          if (b > 0.08) return [colorAt(phrase() + 1), b];
          const rung = y > Math.min(p, q) && y < Math.max(p, q) && y % 3 === 0;
          return [colorAt(phrase() + 2), rung ? 0.12 + flash * 0.3 : 0.02];
        });
      },
      Scanner(dt, beat, t) {
        // one pass per beat, outer and inner tubes crossing each other
        const u = beats % 2 + Math.max(0, t - lastBeat) / tempo();
        const up = Math.floor(u) % 2 === 0, k = u % 1;
        each((x, y) => {
          const rising = up === (x === 0 || x === 3);
          const line = rising ? k * 19 : 19 - k * 19;
          const behind = rising ? line - y : y - line;
          const tail = behind > 0 && behind < 7 ? 0.5 * (1 - behind / 7) : 0;
          const core = Math.max(0, 1 - Math.abs(y - line) / 1.8);
          const c = colorAt(phrase() + (x === 0 || x === 3 ? 0 : 1));
          return [core > 0.7 ? mix(c, WHITE, 0.5) : c, Math.max(core, tail, 0.02)];
        });
      },
      Bounce(dt, beat) {
        // a ball in each tube, kicked up by the beat and pulled back by gravity
        if (beat) balls.forEach((b, x) => { if ((x + beats) % 2 === 0) b.v = 40 + rnd() * 8; });
        for (let i = 0; i < PIXELS; i++) trail[i] *= Math.pow(0.004, dt);
        balls.forEach((b, x) => {
          const from = b.y;
          b.v -= 65 * dt;
          b.y += b.v * dt;
          if (b.y < 0) { b.y = 0; b.v = b.v < -8 ? -b.v * 0.5 : 0; }
          if (b.y > SEGS - 2) { b.y = SEGS - 2; b.v = 0; }
          for (let y = Math.floor(Math.min(from, b.y)); y <= Math.ceil(Math.max(from, b.y)) + 1 && y < SEGS; y++) {
            trail[x * SEGS + y] = 1;
          }
        });
        each((x, y) => {
          const v = trail[x * SEGS + y];
          if (y < 2 && flash * 0.5 > v) return [colorAt(phrase() + 2), flash * 0.5];
          return [colorAt(phrase() + x % 2), Math.max(v, 0.02)];
        });
      },
      Comets(dt, beat) {
        // white-hot heads with long tails; they rise for 8 beats, then fall for 8
        if (beat) {
          const x = [0, 2, 1, 3][beats % 4], down = phrase() % 2 === 1;
          comets.push({ x, y: 0, c: beats, down }, { x: 3 - x, y: -5, c: beats + 1, down });
          if (beats % 4 === 0) for (const n of [0, 1, 2, 3]) if (n !== x && n !== 3 - x) comets.push({ x: n, y: -2, c: beats + 2, down });
        }
        comets.forEach((m) => m.y += dt * 30);
        comets = comets.filter((m) => m.y < SEGS + 11);
        each((x, y) => {
          let a = 0.02, c = colorAt(phrase());
          for (const m of comets) {
            if (m.x !== x) continue;
            const d = m.y - (m.down ? SEGS - 1 - y : y);
            if (d >= 0 && d < 11 && (1 - d / 11) ** 2 > a) {
              a = (1 - d / 11) ** 2;
              c = d < 1.5 ? mix(colorAt(m.c), WHITE, 0.7) : colorAt(m.c);
            }
          }
          return [c, a];
        });
      },
      Zipper(dt, beat, t) {
        // two heads close in from the ends and collide on the next beat
        const k = Math.min(1, Math.max(0, t - lastBeat) / tempo());
        const head = k * 9.5;
        each((x, y) => {
          const edge = Math.min(y, SEGS - 1 - y); // distance from the nearer end
          const behind = head - edge;
          const a = behind >= 0 && behind < 6 ? (1 - behind / 6) ** 1.5 : 0;
          const hit = Math.abs(y - 9.5) < 2 + (1 - flash) * 8 ? flash : 0;
          if (hit > a) return [mix(colorAt(beats + 1), WHITE, flash ** 3), hit];
          return [colorAt(beats), Math.max(a, 0.02)];
        });
      },
      Wipe(dt, beat, t) {
        // each hit pushes a new color through the tubes, one slightly after another
        const k = Math.max(0, t - lastBeat) / (tempo() * 0.55);
        const down = phrase() % 2 === 1;
        each((x, y) => {
          const front = (k - x * 0.12) * SEGS;
          const d = front - (down ? SEGS - 1 - y : y);
          if (d < 0) return [colorAt(beats - 1), 0.3];
          if (d < 1.5) return [mix(colorAt(beats), WHITE, 0.7), 1];
          return [colorAt(beats), 0.35 + flash * 0.65];
        });
      },
      Orbit(dt, beat) {
        // a spotlight circling the four tubes
        orbit += dt * (2.5 + level.mid * 3) + (beat ? 0.6 : 0);
        each((x, y) => {
          const near = (0.5 + 0.5 * Math.cos(orbit - x * Math.PI / 2)) ** 3;
          const size = 2 + near * 8;
          const d = Math.abs(y - 9.5);
          return [colorAt(phrase() + (near > 0.5 ? 0 : 1)), d < size ? Math.max(0.05, near) * (1 - 0.5 * d / size) : 0.02];
        });
      },
      Lightning(dt, beat, t) {
        // jagged strikes from the top over a dim storm sky
        if (beat) {
          const x = Math.floor(rnd() * TUBES);
          bolts.push({ x, to: Math.floor(rnd() * 8), age: 0, seed: rnd() * 9 });
          if (beats % 4 === 0) bolts.push({ x: (x + 2) % TUBES, to: 0, age: 0, seed: rnd() * 9 });
        }
        if (t - lastBeat > 1 && rnd() < dt * (1 + level.high * 3)) {
          bolts.push({ x: Math.floor(rnd() * TUBES), to: Math.floor(rnd() * 12), age: 0, seed: rnd() * 9 });
        }
        drift += dt * 1.3;
        bolts.forEach((b) => b.age += dt);
        bolts = bolts.filter((b) => b.age < 0.45);
        each((x, y) => {
          let a = 0.1 + 0.16 * Math.max(0, Math.sin(drift + y * 0.35 + x * 2)), c = colorAt(phrase());
          for (const b of bolts) {
            if (b.x !== x || y < b.to) continue;
            const gap = b.age > 0.08 && b.age < 0.15 ? 0.15 : 1; // the double flicker
            const v = (1 - b.age / 0.45) * gap * (0.55 + 0.45 * Math.abs(Math.sin(y * 2.3 + b.seed)));
            if (v > a) { a = v; c = mix(colorAt(phrase() + 1), WHITE, Math.max(0, 0.9 - b.age * 3)); }
          }
          return [c, a];
        });
      },
      Warp(dt, beat) {
        // streaks fly out from the middle, faster the further they get
        starDebt += dt * (5 + level.mid * 10) + (beat ? 5 : 0);
        for (; starDebt >= 1; starDebt--) {
          stars.push({ x: Math.floor(rnd() * TUBES), d: 0, v: 3 + rnd() * 5, up: rnd() < 0.5, c: Math.floor(rnd() * 3) });
        }
        stars.forEach((s) => { s.v *= Math.pow(9, dt); s.d += s.v * dt; });
        stars = stars.filter((s) => s.d < 18);
        each((x, y) => {
          const up = y >= 10, from = up ? y - 10 : 9 - y;
          let a = from < 1 ? 0.1 + flash * 0.5 : 0.02, c = colorAt(phrase());
          for (const s of stars) {
            if (s.x !== x || s.up !== up) continue;
            const d = s.d - from, len = 1 + s.v * 0.18;
            const v = d >= 0 && d < len ? Math.min(1, 0.25 + s.d / 8) * (1 - d / len) : 0;
            if (v > a) { a = v; c = colorAt(s.c); }
          }
          return [c, a];
        });
      },
      Slash(dt, beat) {
        // diagonal stripes cutting across all four tubes
        slide += (phrase() % 2 ? -1 : 1) * (dt * 12 + (beat ? 3 : 0));
        each((x, y) => {
          const v = ((y + x * 4 - slide) % 24 + 24) % 24;
          const on = v % 12 < 4;
          return [colorAt(phrase() + (v < 12 ? 0 : 1)), on ? 0.45 + flash * 0.55 : 0.02];
        });
      },
      Heartbeat(dt, beat, t) {
        const since = t - lastBeat > 1.3 ? t % 1.1 : Math.max(0, t - lastBeat);
        const second = since > 0.17 ? Math.pow(0.08, since - 0.17) * 0.75 : 0; // lub, then dub
        const first = Math.pow(0.04, since);
        const pump = Math.max(first, second);
        each((x, y) => {
          const reach = 3 + pump * (x === 1 || x === 2 ? 8 : 6);
          const d = Math.abs(y - 9.5);
          return [colorAt(phrase()), d < reach ? Math.max(0.3, pump) * (1 - 0.6 * d / reach) : 0.02];
        });
      },
      Hourglass(dt) {
        // the top half drains into the bottom over 16 hits, then it flips over
        drift += dt * 14;
        each((x, y) => {
          const done = ((beats + x * 2) % 16) / 16;
          const flipped = Math.floor((beats + x * 2) / 16) % 2 === 1;
          const h = flipped ? SEGS - 1 - y : y; // measured from whichever end is down
          const bottom = done * 8 + 1, top = 11 + (1 - done) * 8;
          if (h < bottom) return [colorAt(phrase()), 0.8];
          if (h >= 11 && h < top) return [colorAt(phrase() + 1), 0.8];
          if (h < 11 && ((h + drift) % 4 + 4) % 4 < 1) return [mix(colorAt(phrase() + 1), WHITE, 0.4), 0.5 + flash * 0.5];
          return [colorAt(phrase()), 0.02];
        });
      },
      Build(dt, beat, t) {
        const progress = Math.min(1, (t - armedSince) / 7);
        drift += dt * Math.PI * 2 * (1 + progress * 2);
        const a = 0.7 + 0.3 * Math.sin(drift);
        each((x, y) => [colorAt(phrase() + 1), y <= progress * (SEGS - 1) ? a : 0.02]);
      },
      Drop(dt, beat, t) {
        const a = settings.autoStrobe ? 1 : Math.max(0.15, 1 - (t - lastDrop) / settings.dropLength);
        each(() => [[255, 255, 255], a]);
      },
      Idle(dt, beat, t) {
        each((x, y) => {
          const v = ((y / SEGS + x / TUBES + t * 0.08) * 1.5) % 3;
          const a = colorAt(Math.floor(v)), b = colorAt(Math.floor(v) + 1), m = v % 1;
          return [[0, 1, 2].map((j) => a[j] + (b[j] - a[j]) * m), 0.35];
        });
      }
    };

    function step(bands, t) {
      const dt = last === null ? 1 / 60 : Math.min(0.1, Math.max(0, t - last));
      last = t;
      const beat = analyse(bands, t, dt);
      flash = beat ? 1 : flash * Math.pow(0.03, dt);

      const mode = MODES[settings.mode];
      const auto = findDrop(bands, t, dt) && mode.drops;
      if (auto || wantDrop) {
        lastDrop = t; dropUntil = t + settings.dropLength; drops++;
        wantDrop = false; armedSince = null;
        slot++; slotBeats = beats; slotTime = t; // new look after the drop
      }

      if (slotMode !== settings.mode) { slotMode = settings.mode; slot = 0; slotBeats = beats; slotTime = t; }
      if (beats - slotBeats >= mode.hits || t - slotTime >= mode.secs) { slot++; slotBeats = beats; slotTime = t; }

      const dropping = t < dropUntil;
      const idle = !dropping && t - lastSound > 2;
      const active = dropping ? 'Drop'
        : armedSince !== null && mode.drops ? 'Build' // a quiet breakdown is not idle
        : idle ? 'Idle'
        : settings.effect === 'Auto' ? mode.list[slot % mode.list.length]
        : settings.effect;
      flash *= beat ? mode.punch : 1;
      render[active](dt, beat, t);

      dmx.fill(0);
      hue = (hue + dt * 0.12 + (beat ? 0.05 : 0)) % 1;
      const rainbow = settings.palette === 'Rainbow';
      const gain = settings.blackout ? 0 : settings.brightness * (dropping ? 1 : mode.gain);
      const strobing = settings.allowStrobe && !settings.blackout && (settings.strobe || (dropping && settings.autoStrobe));
      // the virtual grid, with Rainbow colors painted in, then read off at each real bar's own place
      const fin = px.map((p, n) => rainbow ? paint(p, Math.floor(n / SEGS), n % SEGS) : p);
      const sample = (vx, vy) => {
        const x0 = Math.min(TUBES - 1, Math.floor(vx)), x1 = Math.min(TUBES - 1, x0 + 1), fx = vx - x0;
        const y0 = Math.min(SEGS - 1, Math.floor(vy)), y1 = Math.min(SEGS - 1, y0 + 1), fy = vy - y0;
        return [0, 1, 2].map((j) => {
          const top = fin[x0 * SEGS + y0][j] + (fin[x1 * SEGS + y0][j] - fin[x0 * SEGS + y0][j]) * fx;
          const bot = fin[x0 * SEGS + y1][j] + (fin[x1 * SEGS + y1][j] - fin[x0 * SEGS + y1][j]) * fx;
          return top + (bot - top) * fy;
        });
      };
      const speed = Math.max(10, Math.round(settings.strobeSpeed));
      const flicker = !strobing || Math.floor(t * (4 + (speed - 10) / 245 * 16) * 2) % 2 === 0;
      bars.forEach((f, j) => {
        const d = f.def, b = f.address - 1, n = d.pixels.count;
        const vx = bars.length === 1 ? (TUBES - 1) / 2 : j * (TUBES - 1) / (bars.length - 1);
        if (d.dimmer) dmx[b + d.dimmer - 1] = Math.round(gain * 255);
        const soft = d.strobe ? 1 : flicker ? 1 : 0;           // no strobe channel: flash the pixels themselves
        const k = d.dimmer ? 1 : gain;
        for (let y = 0; y < n; y++) {
          const seg = settings.flip[j] ? n - 1 - y : y;
          const p = sample(vx, n === 1 ? (SEGS - 1) / 2 : y * (SEGS - 1) / (n - 1));
          for (let c = 0; c < 3; c++) dmx[b + d.pixels.start - 1 + seg * 3 + d.pixels.order.indexOf('rgb'[c])] = Math.round(Math.min(255, p[c] * k * soft));
        }
        if (d.strobe) dmx[b + d.strobe.channel - 1] = strobing ? strobeValue(d.strobe, speed) : 0;
        for (const c in d.fixed) dmx[b + Number(c) - 1] = d.fixed[c];
      });
      movingHeads({ t, dt, active, gain, strobing, speed, flicker, rainbow });
      return { dmx, beat, beats, active, level, drops, strobing };
    }

    // ---- moving heads: aim at the bars that are lit, nod on the beat ----
    const lightOf = new Float32Array(TUBES);
    const TUBE_X = (x) => -1 + 2 * x / (TUBES - 1);
    function movingHeads({ t, dt, active, gain, strobing, speed, flicker, rainbow }) {
      if (!heads.length) return;
      const chill = settings.mode === 'Chill', peak = settings.mode === 'Peak';
      const idle = active === 'Idle', build = active === 'Build', drop = active === 'Drop';
      for (let x = 0; x < TUBES; x++) {
        let sum = 0;
        for (let y = 0; y < SEGS; y++) { const p = px[x * SEGS + y]; sum += Math.max(p[0], p[1], p[2]); }
        lightOf[x] += (sum / SEGS / 255 - lightOf[x]) * Math.min(1, dt * 10);
      }
      const total = lightOf.reduce((s, v) => s + v, 0);
      const centroid = total > 0.05 ? lightOf.reduce((s, v, x) => s + v * TUBE_X(x), 0) / total : 0;
      const spread = Math.max(...lightOf) - Math.min(...lightOf);
      const ease = 1 - Math.exp(-dt * (chill ? 2.5 : 9));
      const sway = Math.sin(t * (chill ? 0.4 : 1.1));
      const k = Math.min(1, Math.max(0, t - lastBeat) / tempo());
      heads.forEach((h, n) => {
        const m = h.def.map, d = h.def, b = h.address - 1;
        const mirror = n % 2 ? -1 : 1;
        // a pointed beam when some bars are brighter than others; a sweep when they are all lit alike
        let pan = spread > 0.15 ? centroid : 0.7 * sway * mirror;
        if (drop) pan = (Math.floor((t - lastDrop) * 3) % 2 ? 1 : -1) * mirror;
        if (idle) pan = 0.6 * Math.sin(t * 0.3 + n);
        const tiltWant = idle ? 0.1 : drop ? 0.8 : chill ? 0.2 : 0.15 + 0.6 * flash;
        const move = settings.moveHeads;
        h.pan += ((move ? pan : 0) - h.pan) * ease;
        h.tilt += ((move ? tiltWant : 0) - h.tilt) * ease;
        dmx[b + m.pan - 1] = Math.round(Math.max(0, Math.min(255, settings.headPanCenter + (settings.reverseHeadPan ? -1 : 1) * h.pan * settings.headRange)));
        if (m.tilt) dmx[b + m.tilt - 1] = Math.round(Math.max(0, Math.min(255, settings.headTiltCenter + (settings.reverseHeadTilt ? -1 : 1) * h.tilt * settings.headTiltRange)));
        if (m.speed) dmx[b + m.speed - 1] = Math.round(Math.max(0, Math.min(255, settings.headSpeed)));
        if (!settings.blackout) {
          const c = drop ? [255, 255, 255] : rainbow ? paint([255, 0, 0], n * 2, 0).map(Math.round) : colorAt(phrase() + n);
          const power = drop ? 1 : idle ? 0.25 : chill ? 0.6 : build ? 0.5 + k * 0.5 : 0.35 + flash * 0.65;
          const a = Math.max(0, Math.min(1, power)) * gain;
          const dim = d.dimmer, hw = d.strobe;
          const soft = hw ? 1 : flicker ? 1 : 0;
          const scale = (dim ? 1 : a) * soft;
          if (m.red) {
            const w = m.white ? Math.min(c[0], c[1], c[2]) : 0;
            dmx[b + m.red - 1] = Math.round((c[0] - w) * scale); dmx[b + m.green - 1] = Math.round((c[1] - w) * scale); dmx[b + m.blue - 1] = Math.round((c[2] - w) * scale);
            if (m.white) dmx[b + m.white - 1] = Math.round(w * scale);
          }
          if (hw) dmx[b + hw.channel - 1] = strobing ? strobeValue(hw, speed) : 0;
          if (dim && !(hw && hw.channel === dim.channel && strobing)) dmx[b + dim.channel - 1] = a < 0.02 ? 0 : dim.min + Math.round(Math.min(1, a) * (dim.max - dim.min));
        }
        for (const c in d.fixed) dmx[b + Number(c) - 1] = d.fixed[c];
      });
    }

    const drop = () => { wantDrop = true; };
    const reset = () => { bassRef = 0; recentBass = []; lowSince = armedSince = null; };
    return { settings, step, drop, reset };
  }

  const api = { createEngine, defaults, bandsFromSpectrum, PALETTES, EFFECTS, MODES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GridEngine = api;
})(this);
