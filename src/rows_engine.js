/* Rows show: audio band levels in, DMX channels out. No browser APIs.
   The effects play on a row of seven "virtual" lights. Each real fixture takes the look of the virtual light at its
   place in the row (left to right), so any mix of up to 32 fixtures works. What each fixture's channels mean comes from
   its fixture profile (see profiles.js and docs/FIXTURES.md): this file never mentions a brand or a model. */
(function (root) {
  const N = 7;                                              // virtual lights, left to right; light 3 is the middle
  const PALETTES = {
    Neon:  [[255, 0, 160], [0, 220, 255], [130, 40, 255]],
    Rainbow: [[255, 0, 0], [255, 0, 0], [255, 0, 0]], // hue comes from position
    Fire:  [[255, 30, 0], [255, 120, 0], [255, 200, 20]],
    Ice:   [[0, 70, 255], [0, 200, 255], [170, 220, 255]],
    Toxic: [[60, 255, 0], [160, 0, 255], [230, 255, 0]],
    Blood: [[255, 0, 0], [140, 0, 20], [255, 60, 40]],
    White: [[255, 255, 255], [150, 170, 210], [255, 230, 190]]
  };
  const EFFECTS = ['Pulse', 'Chase', 'Ping pong', 'Out in', 'Center out', 'Sides', 'Checker', 'Wave',
    'Spectrum', 'Sparkle', 'Heartbeat', 'Fireworks', 'Scanner', 'Slosh', 'Split', 'Lightning', 'Fill'];
  const MODES = {
    Chill: { list: ['Slosh', 'Wave', 'Scanner', 'Spectrum', 'Fill', 'Sides'], hits: 32, secs: 45, gain: 0.55, punch: 0.4, drops: false },
    Club:  { list: EFFECTS, hits: 16, secs: 25, gain: 1, punch: 1, drops: true },
    Peak:  { list: ['Pulse', 'Chase', 'Out in', 'Center out', 'Checker', 'Sparkle', 'Fireworks', 'Heartbeat',
                   'Lightning', 'Ping pong', 'Split', 'Scanner'],
             hits: 8, secs: 14, gain: 1, punch: 1, drops: true }
  };
  const BAND_HZ = { bass: [35, 150], mid: [250, 2000], high: [4000, 12000] };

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

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const byte = (v) => Math.round(clamp(v, 0, 255));
  function hsv(h) {
    const k = (n) => (n + ((h % 1) + 1) % 1 * 6) % 6;
    return [5, 3, 1].map((n) => 255 * (1 - Math.max(0, Math.min(k(n), 4 - k(n), 1))));
  }
  // which of the four beam colors a palette color is closest to: 0 red, 1 green, 2 blue, 3 white
  const BEAM_CLASSES = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]];
  function beamClass(c) {
    let best = 0, bestD = Infinity;
    BEAM_CLASSES.forEach((b, k) => {
      const d = (c[0] - b[0]) ** 2 + (c[1] - b[1]) ** 2 + (c[2] - b[2]) ** 2;
      if (d < bestD) { bestD = d; best = k; }
    });
    return best;
  }

  const defaults = () => ({
    mode: 'Club', effect: 'Auto', palette: 'Neon', brightness: 0.8, sensitivity: 0.5,
    autoStrobe: true, allowStrobe: true, dropLength: 2, strobe: false, strobeSpeed: 180, blackout: false,
    flipSides: false, moveHeads: true, moveSpiders: true,
    headPanCenter: 128, headTiltCenter: 128, headRange: 40, headTiltRange: 45, smoothing: 0.6, contrast: 0.8,
    reverseHeadPan: false, reverseHeadTilt: false, headSpeed: 0, reverseSpiderTilt: false
  });
  const strobeValue = (s, speed) => s.min + Math.round((Math.max(10, Math.min(255, speed)) - 10) / 245 * (s.max - s.min));

  function createEngine(rig, random) {
    const rnd = random || Math.random;
    const settings = defaults();
    const fx = rig.fixtures.map((f, rank, all) => ({
      ...f, slot: all.length === 1 ? 3 : rank * (N - 1) / (all.length - 1),
      pan: 0, tilt: 0, arm: [0.5, 0.5],
      beamClass: f.kind === 'beams' ? f.def.beams.map((b) => beamClass(b.color)) : null,
      sb: new Float32Array(f.kind === 'beams' ? f.def.beams.length : 0),
      sz: new Float32Array(f.kind === 'pixels' ? f.def.rows.reduce((s, r) => s + r.count * 3, 0) + (f.def.white ? f.def.white.count : 0) : 0)
    }));
    const dmx = new Uint8Array(512);
    const lc = Array.from({ length: N }, () => [0, 0, 0]);   // color per light
    const la = new Float32Array(N);                           // brightness per light, 0 to 1
    const glow = new Float32Array(N);
    const look = { spider: 'all', tilt: 'closed', move: 'center', zonePos: 0.5, zoneWidth: 1, white: 0 };
    const peak = { bass: 0, mid: 0, high: 0 };
    const level = { bass: 0, mid: 0, high: 0 };
    let flux = [], prevBass = 0, last = null, lastBeat = -10, lastSound = -10;
    let beats = 0, flash = 0, intervals = [], hue = 0, hit = 1;
    let recentBass = [], bassRef = 0, lowSince = null, lastLow = -10, armedSince = null;
    let dropUntil = -1, lastDrop = -100, drops = 0, wantDrop = false;
    let slot = 0, slotBeats = 0, slotTime = null, slotMode = null;
    let booms = [], second = -10, scan = 0, lightning = 0;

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
    const rainbow = () => settings.palette === 'Rainbow';
    const colorAt = (n) => colors()[((n % 3) + 3) % 3];
    const colorFor = (n, i) => rainbow() ? hsv(hue + i / N * 0.8) : colorAt(n);
    const lamp = (i, c, a) => { lc[i] = c; la[i] = a; };
    const each = (fn) => { for (let i = 0; i < N; i++) { const r = fn(i); lamp(i, r[0], r[1]); } };
    const tempo = () => {
      const s = [...intervals].sort((a, b) => a - b);
      return s.length ? Math.min(1.2, Math.max(0.3, s[Math.floor(s.length / 2)])) : 0.47;
    };
    const fade = (dt, k) => { const m = Math.pow(k, dt); for (let i = 0; i < N; i++) glow[i] *= m; };
    const dist = (i) => Math.abs(i - 3);                       // steps from the center light
    function plain(spider, tilt, move) {
      look.spider = spider; look.tilt = tilt; look.move = move;
      look.zonePos = 0.5; look.zoneWidth = 1; look.white = 0;
    }

    const render = {
      Pulse(dt, beat) {
        plain('all', 'closed', 'center');
        each((i) => [colorFor(beats, i), 0.12 + 0.88 * flash]);
        look.white = flash * 0.4;
      },
      Chase(dt, beat) {
        plain('run', 'fan', 'sweep');
        fade(dt, 0.12);
        if (beat) glow[beats % N] = hit;
        each((i) => [colorFor(beats - 1, i), 0.06 + 0.94 * glow[i]]);
        look.zonePos = ((beats % N) / (N - 1)); look.zoneWidth = 0.5;
      },
      'Ping pong'(dt, beat) {
        plain('alt', 'alt', 'mirror');
        fade(dt, 0.12);
        const k = beats % (2 * (N - 1)), p = k < N ? k : 2 * (N - 1) - k;
        if (beat) glow[p] = hit;
        each((i) => [colorFor(beats, i), 0.06 + 0.94 * glow[i]]);
        look.zonePos = p / (N - 1); look.zoneWidth = 0.5;
      },
      'Out in'(dt, beat) {
        plain('all', 'open', 'open');
        fade(dt, 0.12);
        if (beat) { const ring = 3 - (beats % 4); for (let i = 0; i < N; i++) if (dist(i) === ring) glow[i] = hit; }
        each((i) => [colorFor(beats, i), 0.06 + 0.94 * glow[i]]);
        look.zoneWidth = 1;
      },
      'Center out'(dt, beat) {
        plain('all', 'fan', 'cross');
        fade(dt, 0.12);
        if (beat) { const ring = beats % 4; for (let i = 0; i < N; i++) if (dist(i) === ring) glow[i] = hit; }
        each((i) => [colorFor(beats, i), 0.06 + 0.94 * glow[i]]);
        look.zonePos = 0.5; look.zoneWidth = 0.3 + 0.7 * ((beats % 4) / 3);
      },
      Sides(dt, beat) {
        plain('alt', 'alt', 'mirror');
        fade(dt, 0.1);
        if (beat) { const left = beats % 2 === 0; for (let i = 0; i < N; i++) if (i !== 3 && (i < 3) === left) glow[i] = hit; glow[3] = 0.6 * hit; }
        each((i) => [colorFor(beats, i), 0.06 + 0.94 * glow[i]]);
        look.zonePos = beats % 2 ? 0.8 : 0.2; look.zoneWidth = 0.6;
      },
      Checker(dt, beat) {
        plain('alt', 'alt', 'open');
        fade(dt, 0.1);
        if (beat) for (let i = 0; i < N; i++) if (i % 2 === beats % 2) glow[i] = hit;
        each((i) => [colorFor(beats + (i % 2), i), 0.06 + 0.94 * glow[i]]);
      },
      Wave(dt, beat, t) {
        plain('run', 'fan', 'mirror');
        const speed = 0.5 / tempo() / 2;
        each((i) => [colorFor(Math.floor(t * speed), i), 0.12 + 0.88 * (0.5 + 0.5 * Math.sin(2 * Math.PI * (t * speed - i * 0.12)))]);
        look.zonePos = 0.5 + 0.5 * Math.sin(2 * Math.PI * t * speed); look.zoneWidth = 0.6;
      },
      Spectrum(dt) {
        plain('all', 'fan', 'nod');
        const lv = (v) => 0.08 + 0.92 * v;
        each((i) => i === 3 || i === 0 || i === 6 ? [colorAt(0), lv(level.bass)]
          : i === 1 || i === 5 ? [colorAt(1), lv(level.mid)] : [colorAt(2), lv(level.high)]);
        look.zoneWidth = 1; look.white = level.high * 0.3;
      },
      Sparkle(dt, beat) {
        plain('alt', 'open', 'fan');
        fade(dt, 0.06);
        if (beat || level.high > 0.7 && rnd() < dt * 12) glow[Math.floor(rnd() * N)] = Math.max(hit, 0.5);
        each((i) => [colorFor(beats + i, i), 0.06 + 0.94 * glow[i]]);
        look.zonePos = rnd(); look.zoneWidth = 0.25; look.white = 0.2;
      },
      Heartbeat(dt, beat, t) {
        plain('all', 'closed', 'nod');
        if (beat) second = t + 0.18;
        const bump = t >= second && t < second + dt * 1.5 ? 0.7 : 0;
        flash = Math.max(flash, bump);
        each((i) => [colorFor(beats, i), 0.08 + 0.92 * flash]);
        look.white = flash * 0.3;
      },
      Fireworks(dt, beat, t) {
        plain('all', 'open', 'fan');
        if (beat) booms.push({ x: Math.floor(rnd() * N), t0: t, c: colorFor(beats + Math.floor(rnd() * 3), Math.floor(rnd() * N)) });
        booms = booms.filter((b) => t - b.t0 < 1.2);
        each(() => [[0, 0, 0], 0]);
        for (const b of booms) {
          const r = (t - b.t0) * 5;
          for (let i = 0; i < N; i++) {
            const a = Math.exp(-((Math.abs(i - b.x) - r) ** 2) / 0.5) * Math.max(0, 1 - (t - b.t0) / 1.2);
            if (a > la[i]) lamp(i, b.c, a);
          }
        }
        const lead = booms[booms.length - 1];
        look.zonePos = lead ? lead.x / (N - 1) : 0.5; look.zoneWidth = 0.4;
      },
      Scanner(dt, beat, t) {
        plain('run', 'fan', 'sweep');
        scan = (scan + dt / (tempo() * 6)) % 1;
        const p = 0.5 + 0.5 * Math.sin(2 * Math.PI * scan);        // 0 left to 1 right
        each((i) => [colorFor(beats, i), 0.06 + 0.94 * Math.exp(-(((i / (N - 1)) - p) ** 2) / 0.012)]);
        look.zonePos = p; look.zoneWidth = 0.35; look.white = flash * 0.3;
      },
      Slosh(dt, beat, t) {
        plain('all', 'fan', 'mirror');
        const k = 0.5 + 0.5 * Math.sin(2 * Math.PI * t / 10);
        each((i) => {
          const m = clamp(((i / (N - 1)) + k) / 2 + 0.25 * Math.sin(t * 0.7), 0, 1);
          const a = colorFor(Math.floor(t / 10), i), b = colorFor(Math.floor(t / 10) + 1, i);
          return [[0, 1, 2].map((j) => a[j] + (b[j] - a[j]) * m), 0.25 + 0.5 * flash + 0.25 * Math.sin(t + i)];
        });
        look.zonePos = 0.5; look.zoneWidth = 1;
      },
      Split(dt, beat) {
        plain('alt', 'alt', 'cross');
        const flip = Math.floor(beats / 8) % 2;
        each((i) => [colorFor(i < 3 ? flip : flip + 1, i), i === 3 ? 0.2 + 0.8 * flash : 0.15 + 0.85 * flash]);
        look.zonePos = 0.5; look.zoneWidth = 1; look.white = flash * 0.3;
      },
      Lightning(dt, beat, t) {
        plain('alt', 'up', 'up');
        fade(dt, 0.0005);
        if (beat && rnd() < 0.6) lightning = t + 0.25;
        if (t < lightning) {
          const start = Math.floor(rnd() * (N - 2));
          for (let i = start; i < start + 3; i++) glow[i] = rnd() < 0.7 ? 1 : 0.2;
        }
        each((i) => [colorFor(beats, i), 0.04 + 0.96 * glow[i]]);
        look.white = t < lightning ? 0.8 : 0;
        look.zonePos = rnd(); look.zoneWidth = 0.5;
      },
      Fill(dt, beat) {
        plain('run', 'fan', 'open');
        const step = beats % 5;                                  // outside in over four beats, then off
        each((i) => [colorFor(beats, i), step > 0 && 3 - dist(i) < step ? 0.35 + 0.65 * flash : 0.04]);
        look.zoneWidth = 0.25 + step * 0.2;
      }
    };

    // Between sets, a breath of color.
    function idleLook(t) {
      plain('all', 'closed', 'center');
      each((i) => [colorFor(Math.floor(t / 12), i), 0.06 + 0.1 * (0.5 + 0.5 * Math.sin(t * 0.8 + i * 0.5))]);
    }
    // The breakdown before a drop: rising from the middle, getting faster.
    function buildLook(t) {
      plain('run', 'fan', 'up');
      const k = clamp((t - armedSince) / 8, 0, 1);
      const rate = 3 + k * 12;
      each((i) => [colorFor(beats, i), (0.1 + 0.6 * k) * (0.5 + 0.5 * Math.sin(t * rate - dist(i))) + 0.1 * k]);
      look.zoneWidth = 0.2 + 0.8 * k; look.white = k * 0.4;
    }
    function dropLook(t) {
      plain('all', 'up', 'up');
      const odd = Math.floor(t * 8) % 2;
      each((i) => [colorFor(odd + Math.floor(t * 4), i), 1]);
      look.white = 0.8;
    }

    let runPos = 0, holdUntil = 0;
    // smoothed copies of what the effects ask for: quick to light, slower to let go, colors cross-fade
    const as = new Float32Array(N), cs = Array.from({ length: N }, () => [0, 0, 0]);
    const slew = (arr, i, target, kA, kR) => {
      const cur = arr[i];
      arr[i] = cur + (target - cur) * (target > cur ? kA : kR);
      return arr[i];
    };
    const armTarget = (kind, side, t) => {
      const ph = 2 * Math.PI * t / (settings.mode === 'Chill' ? 9 : tempo() * 8);
      switch (kind) {
        case 'open': return [0.2, 0.8];
        case 'fan': return [0.5 + 0.35 * Math.sin(ph * side), 0.5 - 0.35 * Math.sin(ph * side)];
        case 'alt': return beats % 2 ? [0.2, 0.8] : [0.8, 0.2];
        case 'up': return [0.85, 0.85];
        default: return [0.5, 0.5];
      }
    };
    // pan and tilt, each -1 to 1 from the crowd's view; positive pan is toward the crowd's right
    const aimTarget = (kind, side, t) => {
      const ph = 2 * Math.PI * t / (settings.mode === 'Chill' ? 9 : tempo() * 8);
      switch (kind) {
        case 'open': return [side * 0.7, 0.3];
        case 'cross': return [-side * 0.6, 0.3];
        case 'fan': return [side * 0.75 * Math.sin(ph), 0.35 + 0.4 * Math.sin(ph * 0.5)];
        case 'sweep': return [0.8 * Math.sin(ph), 0.3 + 0.25 * Math.sin(ph * 0.5)];
        case 'mirror': return [side * 0.8 * Math.sin(ph), 0.25 + 0.2 * Math.sin(ph * 0.5)];
        case 'nod': return [side * 0.25, 0.1 + 0.7 * flash];
        case 'up': return [side * 0.3, 1];
        default: return [0, 0.15];
      }
    };

    function step(bands, t) {
      const dt = last === null ? 1 / 60 : Math.min(0.1, Math.max(0, t - last));
      last = t;
      const beat = analyse(bands, t, dt);
      // a soft kick lights less than a big one: the hit is how loud the bass is against its recent peak
      if (beat) hit = 1 - clamp(settings.contrast, 0, 1) * (1 - clamp(level.bass / 0.8, 0.4, 1));
      if (beat) holdUntil = t + 0.07 * clamp(settings.contrast, 0, 1);  // stay at full a moment so the light really gets there
      flash = beat ? hit : t < holdUntil ? flash : flash * Math.pow(0.03 - 0.026 * clamp(settings.contrast, 0, 1), dt);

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
        : armedSince !== null && mode.drops ? 'Build'
        : idle ? 'Idle'
        : settings.effect === 'Auto' ? mode.list[slot % mode.list.length]
        : settings.effect;
      flash *= beat ? mode.punch : 1;
      runPos = (runPos + dt / (tempo() / 2)) % 8;
      if (active === 'Drop') dropLook(t);
      else if (active === 'Build') buildLook(t);
      else if (active === 'Idle') idleLook(t);
      else render[active](dt, beat, t);
      hue = (hue + dt * 0.12 + (beat ? 0.05 : 0)) % 1;

      dmx.fill(0);
      const gain = settings.blackout ? 0 : settings.brightness * (dropping ? 1 : mode.gain);
      const strobing = settings.allowStrobe && !settings.blackout && (settings.strobe || (dropping && settings.autoStrobe));
      const speed = clamp(Math.round(settings.strobeSpeed), 10, 255);
      const flicker = !strobing || Math.floor(t * (4 + (speed - 10) / 245 * 16) * 2) % 2 === 0;
      const ease = 1 - Math.exp(-dt * 5);
      // smoothing 0 to 1: how long a light takes to come up, to let go, and to change color
      const depth0 = clamp(settings.contrast, 0, 1), quick = dropping ? 0.3 : 1, sm = clamp(settings.smoothing, 0, 1) * quick;
      const snap = settings.blackout || sm === 0;
      const kA = snap ? 1 : 1 - Math.exp(-dt / ((0.01 + 0.09 * sm) * (1 - 0.65 * depth0)));
      const kR = snap ? 1 : 1 - Math.exp(-dt / (0.04 + 0.4 * sm * (1 - 0.7 * depth0)));
      const kC = snap ? 1 : 1 - Math.exp(-dt / (0.03 + 0.25 * sm));
      const depth = clamp(settings.contrast, 0, 1), lo = depth * 0.14, bend = 1 + depth * 0.9;
      const shaped = (x) => active === 'Idle' ? x : Math.pow(clamp((x - lo) / (1 - lo), 0, 1), bend);
      for (let i = 0; i < N; i++) {
        const want = shaped(la[i]);
        as[i] += (want - as[i]) * (want > as[i] ? kA : kR);
        const k = want < 0.15 && as[i] < 0.15 ? 1 : kC;           // a dark light takes its next color at once
        for (let j = 0; j < 3; j++) cs[i][j] += (lc[i][j] - cs[i][j]) * k;
      }
      if (settings.blackout) { as.fill(0); for (const f of fx) { f.sb.fill(0); f.sz.fill(0); } }
      const lit = new Set(rainbow() ? [0, 1, 2, 3] : colors().map(beamClass));

      const mixAt = (arr, v) => {                               // value at a place in the virtual row
        const near = Math.round(v);
        if (Math.abs(v - near) < 1e-9) return arr[near];
        const lo = Math.floor(v), f = v - lo;
        return Array.isArray(arr[lo]) ? arr[lo].map((x, j) => x + (arr[lo + 1][j] - x) * f) : arr[lo] + (arr[lo + 1] - arr[lo]) * f;
      };
      fx.forEach((f) => {
        const v = settings.flipSides ? N - 1 - f.slot : f.slot;   // the virtual light this fixture plays
        const side = v < 3 ? -1 : 1;
        const b = f.address - 1, d = f.def;
        const a = mixAt(as, v) * gain, c = mixAt(cs, v);
        const hw = d.strobe;
        const soft = !hw ? (flicker ? 1 : 0) : 1;               // no strobe channel: flash the light itself
        if (f.kind === 'light') {
          const m = d.map;
          if (m.dimmer) dmx[b + m.dimmer - 1] = settings.blackout ? 0 : 255;
          const w = m.white ? Math.min(c[0], c[1], c[2]) : 0;
          dmx[b + m.red - 1] = byte((c[0] - w) * a * soft);
          dmx[b + m.green - 1] = byte((c[1] - w) * a * soft);
          dmx[b + m.blue - 1] = byte((c[2] - w) * a * soft);
          if (m.white) dmx[b + m.white - 1] = byte(w * a * soft);
          if (hw) dmx[b + hw.channel - 1] = strobing ? strobeValue(hw, speed) : 0;
        } else if (f.kind === 'head') {
          const m = d.map;
          const aim = settings.moveHeads ? aimTarget(look.move, side, t) : [0, 0];
          f.pan += (aim[0] - f.pan) * ease;
          f.tilt += (aim[1] - f.tilt) * ease;
          dmx[b + m.pan - 1] = byte(settings.headPanCenter + (settings.reverseHeadPan ? -1 : 1) * f.pan * settings.headRange);
          if (m.tilt) dmx[b + m.tilt - 1] = byte(settings.headTiltCenter + (settings.reverseHeadTilt ? -1 : 1) * f.tilt * settings.headTiltRange);
          if (m.speed) dmx[b + m.speed - 1] = byte(settings.headSpeed);
          const dim = d.dimmer;
          // with a dimmer channel the color stays at full and the dimmer does the fading; without one the color is scaled
          const k = (dim ? 1 : a * soft) * (settings.blackout ? 0 : 1);
          if (m.red) {
            const w = m.white ? Math.min(c[0], c[1], c[2]) : 0;
            dmx[b + m.red - 1] = byte((c[0] - w) * k);
            dmx[b + m.green - 1] = byte((c[1] - w) * k);
            dmx[b + m.blue - 1] = byte((c[2] - w) * k);
            if (m.white) dmx[b + m.white - 1] = byte(w * k);
          }
          if (hw) dmx[b + hw.channel - 1] = strobing && !settings.blackout ? strobeValue(hw, speed) : 0;
          if (dim && !(hw && hw.channel === dim.channel && strobing && !settings.blackout)) {
            dmx[b + dim.channel - 1] = a < 0.02 ? 0 : dim.min + Math.round(clamp(a, 0, 1) * (dim.max - dim.min));
          }
        } else if (f.kind === 'beams') {
          const arm = settings.moveSpiders ? armTarget(look.tilt, side, t) : [0.5, 0.5];
          for (let k = 0; k < 2; k++) {
            f.arm[k] += (arm[k] - f.arm[k]) * ease;
            dmx[b + d.tilt[k] - 1] = byte((settings.reverseSpiderTilt ? 1 - f.arm[k] : f.arm[k]) * 255);
          }
          if (d.master) dmx[b + d.master - 1] = settings.blackout ? 0 : 255;
          if (hw) dmx[b + hw.channel - 1] = strobing ? strobeValue(hw, speed) : 0;
          const mine = beamClass(c), nb = d.beams.length;
          for (let j = 0; j < nb; j++) {
            const j8 = j * 8 / nb;                               // the effects think in eight beams
            let p = 1;
            if (look.spider === 'alt') p = (j + beats + (side > 0 ? 1 : 0)) % 2 === 0 ? 1 : 0.12;
            else if (look.spider === 'run') {
              const r = side < 0 ? runPos : 7 - runPos;
              const dd = Math.min(Math.abs(j8 - r), 8 - Math.abs(j8 - r));
              p = 0.1 + 0.9 * Math.exp(-(dd * dd) / 1.5);
            }
            const cls = f.beamClass[j];
            const fits = rainbow() || cls === mine || (lit.has(cls) && dropping);
            dmx[b + d.beams[j].channel - 1] = byte(slew(f.sb, j, 255 * clamp(a, 0, 1) * p * (fits ? 1 : 0) * soft, kA, kR));
          }
        } else {                                                 // pixels: rows of RGB cells, lit as a moving band
          if (d.dimmer) dmx[b + d.dimmer - 1] = settings.blackout ? 0 : 255;
          const flick = flicker ? 1 : 0, half = Math.max(0.05, look.zoneWidth / 2);
          const weight = (u, mirror) => look.zoneWidth >= 1 ? 1 : clamp(1 - Math.abs((mirror ? 1 - u : u) - look.zonePos) / half, 0, 1);
          let at = 0;
          d.rows.forEach((row) => {
            for (let k = 0; k < row.count; k++) {
              const wgt = weight(row.count > 1 ? k / (row.count - 1) : 0.5, row.mirror);
              for (let j = 0; j < 3; j++) dmx[b + row.rgb - 1 + k * 3 + j] = byte(slew(f.sz, at + k * 3 + j, c[j] * a * wgt, kA, kR) * flick);
            }
            at += row.count * 3;
          });
          if (d.white) {
            for (let k = 0; k < d.white.count; k++) {
              const wgt = weight(d.white.count > 1 ? k / (d.white.count - 1) : 0.5, false);
              dmx[b + d.white.start - 1 + k] = byte(slew(f.sz, at + k, 255 * look.white * gain * wgt, kA, kR) * flick);
            }
          }
        }
        for (const n in d.fixed) dmx[b + Number(n) - 1] = d.fixed[n];
      });
      return { dmx, beat, beats, active, level, drops, strobing };
    }
    const drop = () => { wantDrop = true; };
    const reset = () => { bassRef = 0; recentBass = []; lowSince = armedSince = null; };
    return { settings, step, drop, reset };
  }

  const api = { createEngine, defaults, bandsFromSpectrum, PALETTES, EFFECTS, MODES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RowsEngine = api;
})(this);
