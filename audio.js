'use strict';

/**
 * AudioEngine – everything that makes noise:
 *  - interval cues (beep / bell / boxing bell / whistle / buzzer)
 *  - ticking sound
 *  - background music: 8 built-in tracks synthesized live with Web Audio,
 *    plus "My music" (the user's own audio files).
 */
const AudioEngine = (() => {
  let ctx = null;
  let musicGain = null;
  let sfxGain = null;
  let noiseBuf = null;

  const mtof = (m) => 440 * 2 ** ((m - 69) / 12);

  function ensure() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 4;
      comp.connect(ctx.destination);

      musicGain = ctx.createGain();
      musicGain.gain.value = currentMusicLevel();
      musicGain.connect(comp);

      sfxGain = ctx.createGain();
      sfxGain.gain.value = 0.9;
      sfxGain.connect(ctx.destination);

      noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  /* ---------------- synthesis helpers ---------------- */

  /** Attack → hold → exponential decay envelope. */
  function envelope(g, t, peak, attack, hold, decay) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.setValueAtTime(peak, t + attack + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + decay);
    return t + attack + hold + decay;
  }

  function tone(dest, o) {
    const { t, freq, type = 'sine', peak = 0.3, attack = 0.005, hold = 0, decay = 0.2,
      endFreq, detune = 0, filter, lfo } = o;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.detune.value = detune;
    osc.frequency.setValueAtTime(freq, t);
    const g = ctx.createGain();
    const end = envelope(g, t, peak, attack, hold, decay);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, end);

    let node = osc;
    if (filter) {
      const f = ctx.createBiquadFilter();
      f.type = filter.type || 'lowpass';
      f.Q.value = filter.q || 1;
      f.frequency.setValueAtTime(filter.freq, t);
      if (filter.endFreq) f.frequency.exponentialRampToValueAtTime(filter.endFreq, end);
      osc.connect(f);
      node = f;
    }
    if (lfo) {
      const l = ctx.createOscillator();
      const lg = ctx.createGain();
      l.frequency.value = lfo.rate;
      lg.gain.value = lfo.depth;
      l.connect(lg).connect(osc.frequency);
      l.start(t);
      l.stop(end + 0.05);
    }
    node.connect(g).connect(dest);
    osc.start(t);
    osc.stop(end + 0.05);
  }

  function noise(dest, o) {
    const { t, peak = 0.3, attack = 0.001, hold = 0, decay = 0.1, type = 'highpass', freq = 5000, q = 1 } = o;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    const end = envelope(g, t, peak, attack, hold, decay);
    src.connect(f).connect(g).connect(dest);
    src.start(t, Math.random() * 0.5);
    src.stop(end + 0.05);
  }

  /* ---------------- interval cues ---------------- */

  const beep = (t, f, d) => tone(sfxGain, { t, freq: f, peak: 0.4, attack: 0.01, decay: d });
  const bell = (t, f, decay = 1.2, peak = 0.3) =>
    [[1, 1], [2.76, 0.45], [5.4, 0.25], [8.93, 0.12]].forEach(([r, a]) =>
      tone(sfxGain, { t, freq: f * r, peak: peak * a, attack: 0.002, decay: decay / Math.sqrt(r) }));
  const whistle = (t, len) =>
    tone(sfxGain, { t, freq: 2600, peak: 0.22, attack: 0.02, hold: len, decay: 0.05, lfo: { rate: 28, depth: 140 } });
  const buzz = (t, len, f = 150) => {
    tone(sfxGain, { t, freq: f, type: 'sawtooth', peak: 0.25, attack: 0.01, hold: len, decay: 0.08, filter: { freq: 1400 } });
    tone(sfxGain, { t, freq: f * 1.06, type: 'square', peak: 0.12, attack: 0.01, hold: len, decay: 0.08, filter: { freq: 1400 } });
  };

  const CUES = {
    beep: {
      prepare: (t) => beep(t, 880, 0.25),
      work: (t) => beep(t, 1320, 0.45),
      rest: (t) => beep(t, 520, 0.45),
      count: (t) => beep(t, 760, 0.12),
      finish: (t) => { beep(t, 1046, 0.18); beep(t + 0.2, 1318, 0.18); beep(t + 0.4, 1568, 0.5); },
    },
    bell: {
      prepare: (t) => bell(t, 880, 0.8),
      work: (t) => bell(t, 1046, 1.6),
      rest: (t) => bell(t, 659, 1.6),
      count: (t) => bell(t, 1318, 0.25, 0.2),
      finish: (t) => [0, 0.35, 0.7].forEach((d) => bell(t + d, 1046, 1.4)),
    },
    boxing: {
      prepare: (t) => bell(t, 1480, 1.2, 0.35),
      work: (t) => [0, 0.2, 0.4].forEach((d) => bell(t + d, 1480, 1.0, 0.35)),
      rest: (t) => bell(t, 1480, 1.6, 0.35),
      count: (t) => bell(t, 1480, 0.15, 0.15),
      finish: (t) => [0, 0.2, 0.4, 0.6, 0.8].forEach((d) => bell(t + d, 1480, 1.0, 0.35)),
    },
    whistle: {
      prepare: (t) => whistle(t, 0.3),
      work: (t) => whistle(t, 0.7),
      rest: (t) => { whistle(t, 0.15); whistle(t + 0.28, 0.15); },
      count: (t) => whistle(t, 0.06),
      finish: (t) => { whistle(t, 0.2); whistle(t + 0.35, 0.2); whistle(t + 0.7, 0.8); },
    },
    buzzer: {
      prepare: (t) => buzz(t, 0.3),
      work: (t) => buzz(t, 0.6),
      rest: (t) => { buzz(t, 0.2, 120); buzz(t + 0.32, 0.2, 120); },
      count: (t) => tone(sfxGain, { t, freq: 900, type: 'square', peak: 0.12, decay: 0.08, filter: { freq: 2500 } }),
      finish: (t) => buzz(t, 1.0),
    },
  };

  function cue(kind, style = 'beep') {
    if (!ensure()) return;
    const fn = (CUES[style] || CUES.beep)[kind];
    if (fn) fn(ctx.currentTime + 0.01);
  }

  function tick(alt) {
    if (!ensure()) return;
    tone(sfxGain, {
      t: ctx.currentTime + 0.005, freq: alt ? 1000 : 1500, type: 'square',
      peak: 0.07, attack: 0.001, decay: 0.03, filter: { freq: 3500 },
    });
  }

  /* ---------------- built-in music tracks ----------------
     16 steps per bar. Drums: x = hit, o = open hat.
     bass: x = root, o = octave up, 5 = fifth.  lead: 0-3 = chord tone.
     prog = root movement per bar (semitones), qual = m/M chord per bar. */
  const TRACKS = [
    { id: 'powerup', name: 'Power Up', style: 'House', bpm: 124, root: 45,
      prog: [0, -4, 3, -2], qual: 'mMMM',
      kick: 'x...x...x...x...', snare: '....x.......x...', snareType: 'clap',
      hat: '..o...o...o...o.', bass: '..x...x...x...xo',
      lead: '0..2..1.3..2..1.', leadWave: 'square', leadCut: 2500 },
    { id: 'ironpulse', name: 'Iron Pulse', style: 'Techno', bpm: 134, root: 43,
      prog: [0, 0, 3, -2], qual: 'mmMM',
      kick: 'x...x...x...x...', snare: '....x.......x...', snareType: 'clap',
      hat: 'xxoxxxoxxxoxxxox', bass: '.xxx.xxx.xxx.xxx', bassLen: 0.8, bassCut: 400,
      lead: '0.......0..2....', leadWave: 'sawtooth', leadCut: 1800, leadLen: 2 },
    { id: 'beastmode', name: 'Beast Mode', style: 'Hip-Hop', bpm: 92, swing: 0.18, root: 41,
      prog: [0, -4, -2, 0], qual: 'mMMm',
      kick: 'x......x.x......', snare: '....x.......x...',
      hat: 'x.x.x.x.x.x.x.x.', bass: 'x......x.x......', bassLen: 3, bassWave: 'triangle', bassCut: 900, bassVol: 0.4,
      lead: '2...1...0.....1.', leadWave: 'triangle', leadLen: 3, leadVol: 0.12, leadCut: 4000 },
    { id: 'sprint', name: 'Sprint', style: 'Drum & Bass', bpm: 172, root: 40,
      prog: [0, -4, 3, -2], qual: 'mMMM',
      kick: 'x.........x.....', snare: '....x.......x...',
      hat: 'x.x.x.xxx.x.x.xx', bass: 'x.....x...x.....', bassLen: 4, bassCut: 500,
      lead: '0...2...3...2...', leadWave: 'sawtooth', leadLen: 3, leadCut: 2200 },
    { id: 'cardio', name: 'Cardio Rush', style: 'Trance', bpm: 140, root: 45,
      prog: [0, -4, 3, -2], qual: 'mMMM',
      kick: 'x...x...x...x...', snare: '....x.......x...', snareType: 'clap',
      hat: '..o...o...o...o.', bass: '..xx..xx..xx..xx', bassLen: 0.8,
      lead: '0123210301232103', leadWave: 'sawtooth', leadLen: 0.9, leadVol: 0.06, leadCut: 3500 },
    { id: 'heavylift', name: 'Heavy Lift', style: 'Trap', bpm: 140, root: 38,
      prog: [0, 0, -4, -2], qual: 'mmMM',
      kick: 'x......x..x.....', snare: '........x.......',
      hat: 'x.x.x.x.xxx.x.xx', bass: 'x......x..x.....', bassWave: 'sine', bassLen: 6, bassCut: 0, bassVol: 0.55,
      lead: '0.......2...1...', leadWave: 'triangle', leadLen: 4, leadVol: 0.1 },
    { id: 'cooldown', name: 'Cool Down', style: 'Chill', bpm: 96, swing: 0.12, root: 48,
      prog: [0, -5, -3, -7], qual: 'MMmM',
      kick: 'x.......x.x.....', snare: '....x.......x...',
      hat: '..x...x...x...x.', bass: 'x.......x.......', bassWave: 'triangle', bassLen: 6, bassVol: 0.4,
      lead: '0...2...1...3...', leadWave: 'triangle', leadLen: 4, leadVol: 0.1 },
    { id: 'endurance', name: 'Endurance', style: 'Synthwave', bpm: 118, root: 41,
      prog: [0, -4, 3, -2], qual: 'mMMM',
      kick: 'x...x...x...x...', snare: '....x.......x...',
      hat: 'x.x.x.x.x.x.x.x.', bass: 'xoxoxoxoxoxoxoxo', bassLen: 0.9, bassCut: 800,
      lead: '0..1..2...1..0..', leadWave: 'square', leadLen: 2.5, leadCut: 2000 },
  ];

  let out = null;        // per-playback gain node (lets us cut notes already scheduled)
  let track = null;
  let step = 0;
  let nextTime = 0;
  let schedTimer = null;
  let current = null;    // id of what is playing, or null
  let volume = 0.6;
  let ducked = false;

  const drums = {
    kick: (t) => tone(out, { t, freq: 160, endFreq: 42, peak: 0.9, attack: 0.002, decay: 0.32 }),
    snare: (t, v = 1) => {
      noise(out, { t, peak: 0.35 * v, decay: 0.16, freq: 1800 });
      tone(out, { t, freq: 200, endFreq: 150, type: 'triangle', peak: 0.25 * v, decay: 0.09 });
    },
    clap: (t) => [0, 0.012, 0.024].forEach((d, i) =>
      noise(out, { t: t + d, peak: 0.3, decay: i === 2 ? 0.16 : 0.012, type: 'bandpass', freq: 1400, q: 0.9 })),
    hat: (t, v = 1) => noise(out, { t, peak: 0.12 * v, decay: 0.035, freq: 8000 }),
    openHat: (t) => noise(out, { t, peak: 0.1, decay: 0.22, freq: 7500 }),
  };

  function playStep(s, t) {
    const tr = track;
    const sd = 60 / tr.bpm / 4;
    const i = s % 16;
    const barNo = Math.floor(s / 16);
    const bar = barNo % tr.prog.length;
    if (tr.swing && i % 2) t += sd * tr.swing;

    const root = tr.root + tr.prog[bar];
    const chord = (tr.qual[bar] === 'm' ? [0, 3, 7, 12] : [0, 4, 7, 12]).map((x) => x + root);
    const fill = barNo % 8 === 7 && i >= 8;   // little snare fill every 8 bars

    if (tr.kick[i] === 'x' && !fill) drums.kick(t);
    if (fill) { if (i % 2 === 0) drums.snare(t, 0.4 + (i - 8) * 0.08); }
    else if (tr.snare[i] === 'x') drums[tr.snareType || 'snare'](t);

    const h = tr.hat[i];
    if (h === 'x') drums.hat(t, i % 4 === 0 ? 1 : 0.7);
    else if (h === 'o') drums.openHat(t);

    const b = tr.bass[i];
    if (b !== '.') {
      const m = root + (b === 'o' ? 12 : b === '5' ? 7 : 0);
      const cut = tr.bassCut ?? 600;
      tone(out, {
        t, freq: mtof(m), type: tr.bassWave || 'sawtooth', peak: tr.bassVol || 0.3,
        attack: 0.005, decay: sd * (tr.bassLen || 1.5),
        filter: cut ? { freq: cut, endFreq: 120 } : undefined,
      });
    }

    if (barNo >= 2) {   // two-bar intro without the melody
      const l = tr.lead[i];
      if (l !== '.') {
        const lead = {
          t, freq: mtof(chord[+l] + 24), type: tr.leadWave || 'square', peak: tr.leadVol || 0.08,
          attack: 0.005, decay: sd * (tr.leadLen || 1.5), filter: { freq: tr.leadCut || 3000, endFreq: 800 },
        };
        tone(out, lead);
        if (lead.type === 'sawtooth') tone(out, { ...lead, detune: 12 });
      }
    }
  }

  function schedule() {
    // Look further ahead when the tab is hidden: browsers throttle timers to ~1s there.
    const ahead = document.hidden ? 1.5 : 0.25;
    if (nextTime < ctx.currentTime - 0.1) nextTime = ctx.currentTime + 0.05;
    while (nextTime < ctx.currentTime + ahead) {
      playStep(step, nextTime);
      nextTime += 60 / track.bpm / 4;
      step++;
    }
    schedTimer = setTimeout(schedule, 50);
  }

  /* ---------------- user's own music ---------------- */
  const player = new Audio();
  player.preload = 'auto';
  let files = [];
  let fileIdx = 0;
  player.addEventListener('ended', () => {
    if (current !== 'custom' || !files.length) return;
    fileIdx = (fileIdx + 1) % files.length;
    player.src = files[fileIdx].url;
    player.play().catch(() => {});
  });

  function currentMusicLevel() { return volume * (ducked ? 0.3 : 1); }

  function applyVolume() {
    const v = currentMusicLevel();
    if (musicGain) musicGain.gain.setTargetAtTime(v, ctx.currentTime, 0.08);
    player.volume = Math.min(1, v);
  }

  function play(id) {
    if (current === id) return;
    stop();
    if (!ensure()) return;
    current = id;

    if (id === 'custom') {
      if (!files.length) return;
      const url = files[fileIdx].url;
      if (player.getAttribute('src') !== url) player.src = url;
      player.volume = Math.min(1, currentMusicLevel());
      player.play().catch(() => {});
      return;
    }

    track = TRACKS.find((t) => t.id === id) || TRACKS[0];
    out = ctx.createGain();
    out.connect(musicGain);
    step = 0;
    nextTime = ctx.currentTime + 0.06;
    schedule();
  }

  function stop() {
    clearTimeout(schedTimer);
    schedTimer = null;
    if (out) {
      const o = out;
      o.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.03);
      setTimeout(() => o.disconnect(), 400);
    }
    out = null;
    track = null;
    player.pause();
    current = null;
  }

  function setCustomFiles(list) {
    files.forEach((f) => URL.revokeObjectURL(f.url));
    files = [...list].map((f) => ({ name: f.name, url: URL.createObjectURL(f) }));
    fileIdx = 0;
    player.removeAttribute('src');
    if (current === 'custom') { current = null; play('custom'); }
  }

  return {
    TRACKS,
    unlock: ensure,
    cue,
    tick,
    music: {
      play,
      stop,
      get playing() { return current; },
      setVolume(v) { volume = v; applyVolume(); },
      duck(on) { ducked = on; applyVolume(); },
      setCustomFiles,
      get customCount() { return files.length; },
    },
  };
})();
