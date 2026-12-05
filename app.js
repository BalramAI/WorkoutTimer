'use strict';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);
const pad = (n) => String(n).padStart(2, '0');
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Seconds -> "MM:SS" (rounds up so the display hits 00:00 exactly at the end). */
function fmt(sec) {
  sec = Math.max(0, Math.ceil(sec - 1e-6));
  return `${pad(Math.floor(sec / 60))}:${pad(sec % 60)}`;
}

function loadJSON(key, defaults) {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(key) || '{}') }; }
  catch { return { ...defaults }; }
}
function saveJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
}

/* =========================================================
   Tabs
   ========================================================= */
$$('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    $$('.tab').forEach((t) => {
      const on = t === tab;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', String(on));
    });
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === tab.dataset.view));
    $('#viewTitle').textContent = tab.querySelector('span').textContent;
  });
});

/** Small message that slides up above the tab bar for a moment. */
let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

// Browsers only allow audio after a user gesture.
document.addEventListener('pointerdown', () => AudioEngine.unlock(), { passive: true });

/* =========================================================
   Sound settings
   ========================================================= */
const SOUND_KEY = 'workout-timer-sounds';
const sound = loadJSON(SOUND_KEY, {
  music: true,
  track: 'powerup',
  musicVol: 0.6,
  voice: true,
  voiceURI: '',
  shouts: true,
  ticking: false,
  interval: true,
  intervalStyle: 'beep',
});
const saveSound = () => saveJSON(SOUND_KEY, sound);
AudioEngine.music.setVolume(sound.musicVol);

const vibrate = (pattern) => { try { navigator.vibrate?.(pattern); } catch { /* ignore */ } };

/* ---------- Voice coach (speech synthesis) ---------- */
const Voice = {
  supported: 'speechSynthesis' in window,
  list: [],
  // force: speak even if the workout voice coach is off (used by stretch counting).
  say(text, { rate = 1.05, pitch = 1, volume = 1, force = false } = {}) {
    if ((!sound.voice && !force) || !this.supported) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = this.list.find((x) => x.voiceURI === sound.voiceURI);
    if (v) { u.voice = v; u.lang = v.lang; }
    u.rate = rate;
    u.pitch = pitch;
    u.volume = volume;
    u.onstart = () => AudioEngine.music.duck(true);
    u.onend = u.onerror = () => setTimeout(() => {
      if (!speechSynthesis.speaking) AudioEngine.music.duck(false);
    }, 150);
    speechSynthesis.speak(u);
  },
  quiet() {
    if (this.supported) speechSynthesis.cancel();
    AudioEngine.music.duck(false);
  },
};

function loadVoices() {
  if (!Voice.supported) return;
  const all = speechSynthesis.getVoices();
  // English voices first, then the rest.
  Voice.list = [...all].sort((a, b) =>
    (b.lang.startsWith('en') - a.lang.startsWith('en')) || a.name.localeCompare(b.name));
  const sel = $('#voiceSelect');
  sel.innerHTML = '<option value="">System default</option>';
  Voice.list.forEach((v) => {
    const o = document.createElement('option');
    o.value = v.voiceURI;
    o.textContent = `${v.name} (${v.lang})`;
    sel.appendChild(o);
  });
  sel.value = Voice.list.some((v) => v.voiceURI === sound.voiceURI) ? sound.voiceURI : '';
}
if (Voice.supported) {
  loadVoices();
  speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
}

/* ---------- Interval sound + ticking ---------- */
function intervalCue(kind) {
  if (sound.interval) AudioEngine.cue(kind, sound.intervalStyle);
}

/* ---------- Background music ---------- */
let previewing = false;

function musicWanted() {
  return sound.music && (previewing || timerState === 'running' || sw.running || stActive() || rtActive());
}
function syncMusic() {
  if (musicWanted()) AudioEngine.music.play(sound.track);
  else AudioEngine.music.stop();
}

/* ---------- Settings sheet UI ---------- */
const dlg = $('#sounds');
const ui = {
  music: $('#optMusic'), voice: $('#optVoice'), tick: $('#optTick'), interval: $('#optInterval'),
  vol: $('#musicVol'), preview: $('#previewMusic'), files: $('#musicFiles'),
  customRow: $('#customRow'), customInfo: $('#customInfo'),
};

const trackList = $('#trackList');
[...AudioEngine.TRACKS, { id: 'custom', name: 'My music', style: 'Your own files' }].forEach((tr) => {
  const label = document.createElement('label');
  label.className = 'track';
  label.innerHTML =
    `<input type="radio" name="track" value="${tr.id}">` +
    `<span class="t-name">${tr.name}</span>` +
    `<span class="t-meta">${tr.style}${tr.bpm ? ` · ${tr.bpm} BPM` : ''}</span>`;
  trackList.appendChild(label);
});

function renderSoundUI() {
  ui.music.checked = sound.music;
  ui.voice.checked = sound.voice;
  $('#optShouts').checked = sound.shouts;
  ui.tick.checked = sound.ticking;
  ui.interval.checked = sound.interval;
  ui.vol.value = sound.musicVol;
  $('#grpMusic').classList.toggle('off', !sound.music);
  $('#grpVoice').classList.toggle('off', !sound.voice);
  $('#grpInterval').classList.toggle('off', !sound.interval);
  const tr = trackList.querySelector(`input[value="${sound.track}"]`);
  if (tr) tr.checked = true;
  const is = document.querySelector(`input[name="istyle"][value="${sound.intervalStyle}"]`);
  if (is) is.checked = true;
  ui.customRow.hidden = sound.track !== 'custom';
  const n = AudioEngine.music.customCount;
  ui.customInfo.textContent = n ? `${n} file${n > 1 ? 's' : ''} loaded` : 'No files chosen';
  ui.preview.textContent = previewing ? '■ Stop preview' : '▶ Preview music';
  ui.preview.classList.toggle('on', previewing);
  if (!Voice.supported) {
    ui.voice.disabled = true;
    $('#grpVoice small').textContent = 'Not supported in this browser';
  }
}

$('#soundBtn').addEventListener('click', () => { renderSoundUI(); dlg.showModal(); });
dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });  // tap backdrop
dlg.addEventListener('close', () => { previewing = false; syncMusic(); });

ui.music.addEventListener('change', () => {
  sound.music = ui.music.checked;
  if (!sound.music) previewing = false;
  saveSound(); renderSoundUI(); syncMusic();
});
$('#optShouts').addEventListener('change', (e) => {
  sound.shouts = e.target.checked;
  saveSound();
  if (sound.shouts) shout(30);
});
ui.voice.addEventListener('change', () => {
  sound.voice = ui.voice.checked;
  if (!sound.voice) Voice.quiet();
  saveSound(); renderSoundUI();
});
ui.tick.addEventListener('change', () => {
  sound.ticking = ui.tick.checked;
  saveSound();
  if (sound.ticking) AudioEngine.tick(false);
});
ui.interval.addEventListener('change', () => {
  sound.interval = ui.interval.checked;
  saveSound(); renderSoundUI();
  intervalCue('work');
});

trackList.addEventListener('change', (e) => {
  sound.track = e.target.value;
  saveSound();
  if (sound.track === 'custom' && !AudioEngine.music.customCount) ui.files.click();
  else { previewing = true; }   // tapping a track lets you hear it right away
  renderSoundUI(); syncMusic();
});

$('#chooseFiles').addEventListener('click', () => ui.files.click());
ui.files.addEventListener('change', () => {
  if (!ui.files.files.length) return;
  AudioEngine.music.setCustomFiles(ui.files.files);
  previewing = true;
  renderSoundUI(); syncMusic();
});

ui.vol.addEventListener('input', () => {
  sound.musicVol = Number(ui.vol.value);
  AudioEngine.music.setVolume(sound.musicVol);
  saveSound();
});

ui.preview.addEventListener('click', () => {
  previewing = !previewing;
  renderSoundUI(); syncMusic();
});

$('#voiceSelect').addEventListener('change', (e) => {
  sound.voiceURI = e.target.value;
  saveSound();
  Voice.say('Round one. Go!');
});
$('#testVoice').addEventListener('click', () => Voice.say('Round one. Go!'));

$$('input[name="istyle"]').forEach((r) => r.addEventListener('change', () => {
  sound.intervalStyle = r.value;
  saveSound();
  intervalCue('work');
}));

/* =========================================================
   Screen wake lock
   ========================================================= */
let wakeLock = null;
async function keepScreenOn() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* ignore */ }
}
function releaseScreen() {
  if (timerState === 'running' || stActive() || rtActive()) return;   // something still needs it
  try { wakeLock?.release(); } catch { /* ignore */ }
  wakeLock = null;
}

/* =========================================================
   Workout timer – settings
   ========================================================= */
const DEFAULTS = { prepare: 10, work: 30, rest: 15, rounds: 8 };
const STORAGE_KEY = 'workout-timer-settings';
const settings = loadJSON(STORAGE_KEY, DEFAULTS);
const saveSettings = () => saveJSON(STORAGE_KEY, settings);

function renderTotal() {
  const { prepare, work, rest, rounds } = settings;
  $('#total').textContent = fmt(prepare + rounds * work + (rounds - 1) * rest);
  highlightWoPreset();
}
const settingRenderers = [];
const renderAllSettings = () => settingRenderers.forEach((r) => r());

/** Press-and-hold repeats (and speeds up) the action. */
function holdRepeat(btn, action) {
  let timer = null;
  const stop = () => { clearTimeout(timer); timer = null; };
  btn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    action();
    // Tap = 1 step. Hold = repeats, getting faster (down to ~25 steps/second).
    let delay = 350;
    const loop = () => {
      timer = setTimeout(() => { action(); delay = Math.max(40, delay * 0.75); loop(); }, delay);
    };
    loop();
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => btn.addEventListener(ev, stop));
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); action(); }
  });
}

/** Builds a time row: separate minute and second steppers, each moving by 1. */
function buildTimeRow(row) {
  const name = row.dataset.label;
  const part = (unit, cls, word) => `
    <div class="stepper" data-unit="${unit}">
      <button class="minus" aria-label="${name} minus 1 ${word}">−</button>
      <span class="val"><output class="${cls}"></output><small>${word === 'minute' ? 'min' : 'sec'}</small></span>
      <button class="plus" aria-label="${name} plus 1 ${word}">+</button>
    </div>`;
  row.innerHTML = `<span class="label">${name}</span>
    <div class="mmss">${part(60, 'mm', 'minute')}<span class="colon">:</span>${part(1, 'ss', 'second')}</div>`;
}

$$('#setup .setting').forEach((row) => {
  const key = row.dataset.key;
  const min = Number(row.dataset.min);
  const max = Number(row.dataset.max);
  const isTime = row.classList.contains('time-row');
  if (isTime) buildTimeRow(row);

  settings[key] = clamp(Math.round(Number(settings[key])) || DEFAULTS[key], min, max);

  const render = () => {
    const v = settings[key];
    if (isTime) {
      row.querySelector('.mm').textContent = pad(Math.floor(v / 60));
      row.querySelector('.ss').textContent = pad(v % 60);
    } else {
      row.querySelector('output').textContent = v;
    }
    renderTotal();
  };

  row.querySelectorAll('.stepper').forEach((stepper) => {
    const unit = Number(stepper.dataset.unit);   // 60 = minutes, 1 = seconds/rounds
    const change = (dir) => {
      settings[key] = clamp(settings[key] + dir * unit, min, max);
      render();
      saveSettings();
    };
    holdRepeat(stepper.querySelector('.minus'), () => change(-1));
    holdRepeat(stepper.querySelector('.plus'), () => change(1));
  });
  settingRenderers.push(render);
  render();
});

/* =========================================================
   Workout presets + saved workouts
   ========================================================= */
const WO_KEYS = ['prepare', 'work', 'rest', 'rounds'];
const WO_PRESETS = [
  { name: 'Tabata', icon: '🔥', prepare: 10, work: 20, rest: 10, rounds: 8 },
  { name: 'HIIT 40/20', icon: '⚡', prepare: 10, work: 40, rest: 20, rounds: 10 },
  { name: 'Beginner', icon: '🌱', prepare: 10, work: 30, rest: 30, rounds: 8 },
  { name: 'Boxing', icon: '🥊', prepare: 10, work: 180, rest: 60, rounds: 3 },
  { name: 'EMOM 10', icon: '⏱️', prepare: 10, work: 60, rest: 0, rounds: 10 },
  { name: 'Sprints', icon: '🏃', prepare: 10, work: 30, rest: 90, rounds: 6 },
  { name: 'Core 45/15', icon: '💪', prepare: 10, work: 45, rest: 15, rounds: 8 },
];
const SAVED_KEY = 'workout-timer-saved';
let savedWorkouts = (() => {
  try { const v = JSON.parse(localStorage.getItem(SAVED_KEY) || '[]'); return Array.isArray(v) ? v : []; }
  catch { return []; }
})();
const persistSaved = () => { try { localStorage.setItem(SAVED_KEY, JSON.stringify(savedWorkouts)); } catch { /* ignore */ } };

/** 20 -> "20s", 180 -> "3:00" */
const fmtShort = (s) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}:${pad(s % 60)}`);
const woSummary = (p) => `${fmtShort(p.work)} / ${fmtShort(p.rest)} × ${p.rounds}`;
const woMatches = (p) => WO_KEYS.every((k) => p[k] === settings[k]);

function applyWorkout(p) {
  WO_KEYS.forEach((k) => { settings[k] = p[k]; });
  saveSettings();
  renderAllSettings();
}

function highlightWoPreset() {
  $$('#woPresets .preset[data-idx]').forEach((b) => {
    const list = b.dataset.saved ? savedWorkouts : WO_PRESETS;
    const p = list[Number(b.dataset.idx)];
    b.classList.toggle('on', !!p && woMatches(p));
  });
}

function renderWoPresets() {
  const box = $('#woPresets');
  box.innerHTML = '';
  const card = (p, idx, saved) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'preset';
    b.dataset.idx = idx;
    if (saved) b.dataset.saved = '1';
    b.innerHTML =
      `<span class="p-icon" aria-hidden="true">${saved ? '⭐' : p.icon}</span>` +
      `<span class="p-name"></span><span class="p-meta">${woSummary(p)}</span>` +
      (saved ? '<span class="p-del" role="button" aria-label="Delete saved workout">✕</span>' : '');
    b.querySelector('.p-name').textContent = p.name;   // user-typed names: never as HTML
    b.addEventListener('click', (e) => {
      if (e.target.closest('.p-del')) {
        if (confirm(`Delete "${p.name}"?`)) {
          savedWorkouts.splice(idx, 1);
          persistSaved();
          renderWoPresets();
          toast('Workout deleted');
        }
        return;
      }
      applyWorkout(p);
    });
    return b;
  };
  savedWorkouts.forEach((p, i) => box.appendChild(card(p, i, true)));
  WO_PRESETS.forEach((p, i) => box.appendChild(card(p, i, false)));

  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'preset add';
  add.innerHTML = '<span class="p-icon" aria-hidden="true">＋</span><span class="p-name">Save current</span>';
  add.addEventListener('click', openSaveDialog);
  box.appendChild(add);
  highlightWoPreset();
}

const saveDlg = $('#saveDlg');
function openSaveDialog() {
  $('#saveSummary').textContent = `Prepare ${fmtShort(settings.prepare)} · ${woSummary(settings)}`;
  $('#saveName').value = '';
  saveDlg.showModal();
  $('#saveName').focus();
}
saveDlg.addEventListener('close', () => {
  const name = $('#saveName').value.trim();
  if (saveDlg.returnValue !== 'save' || !name) return;
  savedWorkouts.unshift({ name, prepare: settings.prepare, work: settings.work, rest: settings.rest, rounds: settings.rounds });
  savedWorkouts = savedWorkouts.slice(0, 20);
  persistSaved();
  renderWoPresets();
  $('#woPresets').scrollLeft = 0;
  toast(`Saved "${name}"`);
});
saveDlg.addEventListener('click', (e) => { if (e.target === saveDlg) saveDlg.close('cancel'); });

renderWoPresets();

/* =========================================================
   Workout timer – engine
   ========================================================= */
const RING = 2 * Math.PI * 45;
const els = {
  setup: $('#setup'), run: $('#run'), phase: $('#phase'), time: $('#time'),
  round: $('#round'), bar: $('#bar'), pause: $('#pause'), skip: $('#skip'), stop: $('#stop'),
};

let phases = [];
let idx = 0;
let phaseEnd = 0;        // performance.now() timestamp when current phase ends
let pausedLeft = null;   // ms remaining while paused
let ticker = null;
let lastSec = null;      // last whole second we reacted to
let tickAlt = false;
let timerState = 'idle'; // idle | running | paused | done

function buildPhases() {
  const { prepare, work, rest, rounds } = settings;
  const list = [];
  if (prepare > 0) list.push({ type: 'prepare', label: 'Get Ready', dur: prepare, round: 1 });
  for (let r = 1; r <= rounds; r++) {
    list.push({ type: 'work', label: 'Work', dur: work, round: r });
    if (r < rounds && rest > 0) list.push({ type: 'rest', label: 'Rest', dur: rest, round: r });
  }
  return list;
}

function announce(ph) {
  const total = settings.rounds;
  if (ph.type === 'prepare') {
    intervalCue('prepare');
    Voice.say(`Get ready. ${total} ${total === 1 ? 'round' : 'rounds'}.`);
  } else if (ph.type === 'work') {
    intervalCue('work');
    vibrate(400);
    Voice.say(ph.round === total && total > 1 ? 'Last round. Go!' : `Round ${ph.round}. Go!`);
  } else if (ph.type === 'rest') {
    intervalCue('rest');
    vibrate([150, 80, 150]);
    Voice.say(`Rest. Round ${ph.round + 1} is next.`);
  }
}

function enterPhase(i, startAt) {
  idx = i;
  if (idx >= phases.length) return finish();
  const ph = phases[idx];
  phaseEnd = startAt + ph.dur * 1000;
  lastSec = ph.dur;   // the phase-start cue covers the first second
  nextShoutAt = 5 + Math.floor(Math.random() * 3);   // first shout 5–7 s into a work phase
  document.body.dataset.phase = ph.type;
  els.phase.textContent = ph.label;
  els.round.textContent = `Round ${ph.round} / ${settings.rounds}`;
  announce(ph);
}

/* ---------- Motivational shouts ---------- */
const SHOUTS = [
  'Come on!', 'You are doing great!', 'Keep going!', 'Push it!', "Don't stop now!",
  'Stay strong!', "You've got this!", 'Looking good!', 'Dig deep!', 'Keep pushing!',
  "Let's go!", 'Nice work, keep it up!', 'Stronger every rep!', 'Breathe and push!',
  'Yeah! Keep moving!', 'No pain, no gain!', 'Power through!', 'Beast mode!',
];
const FINISH_SHOUTS = ['Almost there!', 'Finish strong!', 'Last push, come on!', 'Empty the tank!'];
let nextShoutAt = 6;
let lastShout = '';

/** Shouts a random line (never the same one twice in a row). */
function shout(secsLeft) {
  const pool = secsLeft <= 10 ? FINISH_SHOUTS : SHOUTS;
  let line;
  do { line = pool[Math.floor(Math.random() * pool.length)]; } while (line === lastShout && pool.length > 1);
  lastShout = line;
  Voice.say(line, { rate: 1.2, pitch: 1.3 });   // faster and higher = more energetic
}

/** Called once per whole second of countdown. */
function onSecond(secs, ph) {
  if (secs <= 3) {
    intervalCue('count');
    Voice.say(String(secs));
    return;
  }
  if (ph.type === 'work' && ph.dur >= 20 && secs === Math.ceil(ph.dur / 2)) {
    Voice.say('Halfway');
  } else if (sound.shouts && ph.type === 'work' && secs > 5 && ph.dur - secs >= nextShoutAt) {
    shout(secs);
    nextShoutAt = ph.dur - secs + 8 + Math.floor(Math.random() * 5);   // every 8–12 s
  }
  if (sound.ticking) {
    tickAlt = !tickAlt;
    AudioEngine.tick(tickAlt);
  }
}

function render(msLeft) {
  const ph = phases[idx];
  els.time.textContent = fmt(msLeft / 1000);
  const progress = clamp(msLeft / (ph.dur * 1000), 0, 1);
  els.bar.style.strokeDashoffset = String(RING * (1 - progress));
}

function tick() {
  const now = performance.now();
  // Chain phases off the previous end time so nothing drifts, even if the
  // browser throttled us in the background.
  while (timerState === 'running' && now >= phaseEnd) enterPhase(idx + 1, phaseEnd);
  if (timerState !== 'running') return;

  const left = phaseEnd - now;
  const secs = Math.ceil(left / 1000);
  if (secs !== lastSec && secs >= 1) {
    lastSec = secs;
    onSecond(secs, phases[idx]);
  }
  render(left);
}

function runTicker() {
  clearInterval(ticker);
  ticker = setInterval(tick, 100);
}

function startTimer() {
  AudioEngine.unlock();
  phases = buildPhases();
  timerState = 'running';
  els.setup.hidden = true;
  els.run.hidden = false;
  els.pause.textContent = 'Pause';
  els.skip.disabled = false;
  keepScreenOn();
  enterPhase(0, performance.now());
  tick();
  runTicker();
  syncMusic();
}

function togglePause() {
  if (timerState === 'done') return startTimer();
  if (timerState === 'running') {
    timerState = 'paused';
    pausedLeft = phaseEnd - performance.now();
    clearInterval(ticker);
    els.pause.textContent = 'Resume';
    els.phase.textContent = 'Paused';
    Voice.say('Paused');
  } else if (timerState === 'paused') {
    timerState = 'running';
    phaseEnd = performance.now() + pausedLeft;
    pausedLeft = null;
    els.pause.textContent = 'Pause';
    els.phase.textContent = phases[idx].label;
    Voice.say("Let's go");
    runTicker();
    tick();
  }
  syncMusic();
}

function skipPhase() {
  if (timerState !== 'running' && timerState !== 'paused') return;
  if (timerState === 'paused') {
    timerState = 'running';
    els.pause.textContent = 'Pause';
    runTicker();
  }
  enterPhase(idx + 1, performance.now());
  tick();
  syncMusic();
}

function finish() {
  timerState = 'done';
  clearInterval(ticker);
  document.body.dataset.phase = 'done';
  els.phase.textContent = 'Done!';
  els.round.textContent = 'Workout complete 💪';
  els.time.textContent = '00:00';
  els.bar.style.strokeDashoffset = '0';
  els.pause.textContent = 'Again';
  els.skip.disabled = true;
  intervalCue('finish');
  Voice.say('Workout complete. Great job!');
  vibrate([200, 100, 200, 100, 400]);
  releaseScreen();
  syncMusic();
}

function stopTimer() {
  timerState = 'idle';
  clearInterval(ticker);
  delete document.body.dataset.phase;
  els.run.hidden = true;
  els.setup.hidden = false;
  Voice.quiet();
  releaseScreen();
  syncMusic();
}

$('#start').addEventListener('click', startTimer);
els.pause.addEventListener('click', togglePause);
els.skip.addEventListener('click', skipPhase);
els.stop.addEventListener('click', stopTimer);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && (timerState === 'running' || stActive() || rtActive())) keepScreenOn();
});

/* =========================================================
   Stopwatch
   ========================================================= */
const sw = {
  time: $('#swTime'), start: $('#swStart'), lap: $('#swLap'), laps: $('#laps'),
  running: false, startedAt: 0, banked: 0, ticker: null, list: [], lastLapTotal: 0,
};

function fmtMs(ms) {
  const cs = Math.floor(ms / 10) % 100;
  const s = Math.floor(ms / 1000) % 60;
  const m = Math.floor(ms / 60000) % 60;
  const h = Math.floor(ms / 3600000);
  return `${h ? h + ':' : ''}${pad(m)}:${pad(s)}.${pad(cs)}`;
}

const swElapsed = () => sw.banked + (sw.running ? performance.now() - sw.startedAt : 0);
let swLastSec = 0;
function swRender() {
  const ms = swElapsed();
  sw.time.textContent = fmtMs(ms);
  const sec = Math.floor(ms / 1000);
  if (sw.running && sound.ticking && sec !== swLastSec) {
    tickAlt = !tickAlt;
    AudioEngine.tick(tickAlt);
  }
  swLastSec = sec;
}

function swRenderLaps() {
  const splits = sw.list.map((l) => l.split);
  const best = Math.min(...splits);
  const worst = Math.max(...splits);
  sw.laps.innerHTML = '';
  [...sw.list].reverse().forEach((lap) => {
    const li = document.createElement('li');
    if (sw.list.length >= 3 && lap.split === best) li.className = 'best';
    if (sw.list.length >= 3 && lap.split === worst) li.className = 'worst';
    li.innerHTML = `<span>Lap ${lap.n}</span><span>${fmtMs(lap.split)}</span><span class="total">${fmtMs(lap.total)}</span>`;
    sw.laps.appendChild(li);
  });
}

sw.start.addEventListener('click', () => {
  if (sw.running) {
    sw.banked += performance.now() - sw.startedAt;
    sw.running = false;
    clearInterval(sw.ticker);
    sw.start.textContent = 'Start';
    sw.start.classList.remove('running');
    sw.lap.textContent = 'Reset';
  } else {
    AudioEngine.unlock();
    sw.startedAt = performance.now();
    sw.running = true;
    sw.ticker = setInterval(swRender, 31);
    sw.start.textContent = 'Stop';
    sw.start.classList.add('running');
    sw.lap.textContent = 'Lap';
    sw.lap.disabled = false;
  }
  swRender();
  syncMusic();
});

sw.lap.addEventListener('click', () => {
  if (sw.running) {
    const total = swElapsed();
    sw.list.push({ n: sw.list.length + 1, split: total - sw.lastLapTotal, total });
    sw.lastLapTotal = total;
    swRenderLaps();
    if (sound.interval) AudioEngine.cue('count', sound.intervalStyle);
    Voice.say(`Lap ${sw.list.length}. ${fmtSpoken(sw.list.at(-1).split)}`);
  } else {
    sw.banked = 0;
    sw.list = [];
    sw.lastLapTotal = 0;
    sw.laps.innerHTML = '';
    sw.lap.textContent = 'Lap';
    sw.lap.disabled = true;
    swRender();
  }
});

/** 83 450 ms -> "1 minute 23 seconds" */
function fmtSpoken(ms) {
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  const parts = [];
  if (m) parts.push(`${m} minute${m > 1 ? 's' : ''}`);
  if (s || !m) parts.push(`${s} second${s === 1 ? '' : 's'}`);
  return parts.join(' ');
}

/* =========================================================
   Stretching counter
   ========================================================= */
const ST_KEY = 'workout-timer-stretch';
const stretch = loadJSON(ST_KEY, { count: 15, pace: 'medium', voice: true, rounds: 1, brk: 5, prep: 5 });
stretch.count = clamp(Math.round(Number(stretch.count)) || 15, 1, 30);
stretch.rounds = clamp(Math.round(Number(stretch.rounds)) || 1, 1, 20);
stretch.brk = clamp(Math.round(Number(stretch.brk)) || 0, 0, 60);
stretch.prep = clamp(Math.round(Number(stretch.prep)) || 0, 0, 60);
// Short lead-in so the voice can say "Round N" before counting (used after a break,
// or for round 1 when Prepare is 0).
const stReadyMs = () => (stretch.rounds > 1 ? 2000 : 1500);
const saveStretch = () => saveJSON(ST_KEY, stretch);

/* Quick-start presets for common kinds of stretching / holds. */
const ST_PRESETS = [
  { name: 'Warm-up', icon: '🔥', count: 10, pace: 'medium', rounds: 3, brk: 5, prep: 5 },
  { name: 'Static stretch', icon: '🧘', count: 30, pace: 'medium', rounds: 2, brk: 5, prep: 5 },
  { name: 'Deep hold', icon: '🌙', count: 30, pace: 'slow', rounds: 2, brk: 10, prep: 5 },
  { name: 'Dynamic reps', icon: '⚡', count: 20, pace: 'fast', rounds: 3, brk: 10, prep: 5 },
  { name: 'Plank / hold', icon: '💪', count: 30, pace: 'medium', rounds: 3, brk: 15, prep: 10 },
  { name: 'Cool-down', icon: '❄️', count: 20, pace: 'slow', rounds: 2, brk: 5, prep: 5 },
  { name: 'Breathing', icon: '🌬️', count: 10, pace: 'slow', rounds: 3, brk: 5, prep: 5 },
];
const PACE_NAMES = { slow: 'Slow', medium: 'Medium', fast: 'Fast' };
const PRESET_KEYS = ['count', 'pace', 'rounds', 'brk', 'prep'];

// ms between counts, and how fast the voice speaks at that pace.
const PACES = {
  slow: { ms: 2000, rate: 0.85 },
  medium: { ms: 1000, rate: 1.1 },
  fast: { ms: 700, rate: 1.35 },
};
const pace = () => PACES[stretch.pace] || PACES.medium;

const st = {
  state: 'idle',   // idle | prep | ready | running | break | paused | done
  resumeTo: 'running',
  round: 1,
  lastCountdownSec: null,
  roundEl: $('#stRound'),
  n: 0,
  nextAt: 0,
  pausedLeft: 0,
  ticker: null,
  setup: $('#stSetup'), run: $('#stRun'), num: $('#stNum'), of: $('#stOf'),
  phase: $('#stPhase'), bar: $('#stBar'), pause: $('#stPause'),
};

function stRenderSetup() {
  $('#stCount').textContent = stretch.count;
  $$('.seg.quick button').forEach((b) => b.classList.toggle('on', Number(b.dataset.count) === stretch.count));
  const p = document.querySelector(`input[name="pace"][value="${stretch.pace}"]`);
  if (p) p.checked = true;
  $('#stVoice').checked = stretch.voice;
  $('#stRounds').textContent = stretch.rounds;
  $('#stBreak').textContent = `${stretch.brk}s`;
  $('#stPrep').textContent = `${stretch.prep}s`;
  $('#stBreakTile').classList.toggle('off', stretch.rounds === 1);   // no breaks with 1 round
  const ready = stReadyMs() / 1000;
  const total = (stretch.prep > 0 ? stretch.prep : ready)
    + (stretch.rounds * stretch.count * pace().ms) / 1000
    + (stretch.rounds - 1) * (stretch.brk + ready);
  $('#stTotal').textContent = fmt(total);
  $$('#stPresets .preset').forEach((b, i) => {
    const p = ST_PRESETS[i];
    b.classList.toggle('on', PRESET_KEYS.every((k) => p[k] === stretch[k]));
  });
}

ST_PRESETS.forEach((p) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'preset';
  b.innerHTML =
    `<span class="p-icon" aria-hidden="true">${p.icon}</span>` +
    `<span class="p-name">${p.name}</span>` +
    `<span class="p-meta">${p.count} × ${p.rounds} · ${PACE_NAMES[p.pace]}</span>`;
  b.setAttribute('aria-label', `${p.name}: count to ${p.count}, ${p.rounds} rounds, ${PACE_NAMES[p.pace]} pace`);
  b.addEventListener('click', () => {
    PRESET_KEYS.forEach((k) => { stretch[k] = p[k]; });
    saveStretch();
    stRenderSetup();
  });
  $('#stPresets').appendChild(b);
});

const stAdjust = (key, d, lo, hi) => {
  stretch[key] = clamp(stretch[key] + d, lo, hi);
  saveStretch();
  stRenderSetup();
};
holdRepeat($('#stMinus'), () => stAdjust('count', -1, 1, 30));
holdRepeat($('#stPlus'), () => stAdjust('count', 1, 1, 30));
holdRepeat($('#stRMinus'), () => stAdjust('rounds', -1, 1, 20));
holdRepeat($('#stRPlus'), () => stAdjust('rounds', 1, 1, 20));
holdRepeat($('#stBMinus'), () => stAdjust('brk', -1, 0, 60));
holdRepeat($('#stBPlus'), () => stAdjust('brk', 1, 0, 60));
holdRepeat($('#stPMinus'), () => stAdjust('prep', -1, 0, 60));
holdRepeat($('#stPPlus'), () => stAdjust('prep', 1, 0, 60));
$$('.seg.quick button').forEach((b) => b.addEventListener('click', () => {
  stretch.count = Number(b.dataset.count); saveStretch(); stRenderSetup();
}));
$$('input[name="pace"]').forEach((r) => r.addEventListener('change', () => {
  stretch.pace = r.value; saveStretch(); stRenderSetup();
  if (stretch.voice) stSay('1, 2, 3');   // let the user hear the pace
}));
$('#stVoice').addEventListener('change', (e) => {
  stretch.voice = e.target.checked; saveStretch();
  if (!stretch.voice) Voice.quiet();
  else stSay('1');
});
stRenderSetup();

function stSay(text) {
  if (stretch.voice) Voice.say(text, { rate: pace().rate, force: true });
}

function stRing(fraction) {
  st.bar.style.strokeDashoffset = String(RING * (1 - clamp(fraction, 0, 1)));
}

function stShowCount(n) {
  st.num.textContent = n;
  st.num.classList.remove('pop');
  void st.num.offsetWidth;          // restart the pop animation
  st.num.classList.add('pop');
  st.of.textContent = `of ${stretch.count}`;
  stRing(n / stretch.count);
  if (stretch.voice) stSay(String(n));
  else AudioEngine.cue('count', sound.intervalStyle);   // a beep per count when voice is off
}

const ST_LABELS = { prep: 'Get Ready', ready: 'Get Ready', running: 'Hold', break: 'Break' };
function stActive() { return st.state in ST_LABELS; }

function stRoundText() {
  st.roundEl.hidden = stretch.rounds === 1;
  st.roundEl.textContent = `Round ${st.round} / ${stretch.rounds}`;
}

/** Starts round r. Round 1 opens with the Prepare countdown (if set);
    later rounds get a short "Round N. Ready" lead-in after their break. */
function stBeginRound(r) {
  st.round = r;
  st.n = 0;
  st.run.classList.remove('done', 'break');
  st.run.classList.add('ready');
  st.phase.textContent = ST_LABELS.ready;
  st.of.textContent = `Count to ${stretch.count}`;
  stRoundText();
  stRing(0);

  if (r === 1 && stretch.prep > 0) {
    st.state = 'prep';
    st.num.textContent = stretch.prep;
    st.lastCountdownSec = stretch.prep;
    if (sound.interval) AudioEngine.cue('prepare', sound.intervalStyle);
    stSay(stretch.rounds > 1 ? `Get ready. ${stretch.rounds} rounds.` : 'Get ready');
    st.nextAt = performance.now() + stretch.prep * 1000;
    return;
  }

  st.state = 'ready';
  st.num.textContent = '–';
  stSay(stretch.rounds > 1 ? `Round ${r}. Ready` : 'Ready');
  st.nextAt = performance.now() + stReadyMs();
}

/** Prepare countdown finished: start counting right away. */
function stStartCounting() {
  st.state = 'running';
  st.run.classList.remove('ready');
  st.phase.textContent = ST_LABELS.running;
  st.nextAt = performance.now();
}

/** After the last count of a round: break, next round, or finish. */
function stEndRound() {
  if (st.round >= stretch.rounds) return stFinish();
  if (stretch.brk <= 0) return stBeginRound(st.round + 1);
  st.state = 'break';
  st.run.classList.remove('ready');
  st.run.classList.add('break');
  st.phase.textContent = ST_LABELS.break;
  st.num.textContent = stretch.brk;
  st.of.textContent = `Next: round ${st.round + 1} of ${stretch.rounds}`;
  st.lastCountdownSec = stretch.brk;
  stRing(0);
  if (sound.interval) AudioEngine.cue('rest', sound.intervalStyle);
  stSay(`Rest. Round ${st.round + 1} is next.`);
  st.nextAt = performance.now() + stretch.brk * 1000;
}

function stLoop() {
  if (!(st.state in ST_LABELS)) return;
  const now = performance.now();

  // Prepare and Break are both plain countdowns shown in the ring.
  if (st.state === 'prep' || st.state === 'break') {
    const isPrep = st.state === 'prep';
    const left = st.nextAt - now;
    if (left <= 0) return isPrep ? stStartCounting() : stBeginRound(st.round + 1);
    const s = Math.ceil(left / 1000);
    if (s !== st.lastCountdownSec) {
      st.lastCountdownSec = s;
      st.num.textContent = s;
      if (s <= 3 && sound.interval) AudioEngine.cue('count', sound.intervalStyle);
    }
    stRing(1 - left / ((isPrep ? stretch.prep : stretch.brk) * 1000));
    return;
  }

  if (now < st.nextAt) return;
  if (st.state === 'ready') {
    st.state = 'running';
    st.run.classList.remove('ready');
    st.phase.textContent = 'Hold';
    syncMusic();
  }
  st.n++;
  if (st.n > stretch.count) return stEndRound();
  stShowCount(st.n);
  st.nextAt += pace().ms;
  if (st.nextAt < now) st.nextAt = now + pace().ms;   // tab was asleep: don't burst-count
}

function stStart() {
  AudioEngine.unlock();
  clearInterval(st.ticker);
  st.setup.hidden = true;
  st.run.hidden = false;
  st.pause.textContent = 'Pause';
  stBeginRound(1);
  st.ticker = setInterval(stLoop, 30);
  syncMusic();
  keepScreenOn();
}

function stFinish() {
  st.state = 'done';
  clearInterval(st.ticker);
  st.run.classList.remove('ready', 'break');
  st.run.classList.add('done');
  st.phase.textContent = 'Done!';
  st.num.textContent = stretch.count;
  st.of.textContent = stretch.rounds > 1 ? `All ${stretch.rounds} rounds done. Great stretch!` : 'Great stretch!';
  st.roundEl.hidden = true;
  st.pause.textContent = 'Again';
  stRing(1);
  if (sound.interval) AudioEngine.cue('finish', sound.intervalStyle);
  stSay(stretch.rounds > 1 ? 'All rounds done. And release.' : 'Done. And release.');
  releaseScreen();
  syncMusic();
}

function stTogglePause() {
  if (st.state === 'done') return stStart();
  const now = performance.now();
  if (st.state in ST_LABELS) {
    st.resumeTo = st.state;
    st.state = 'paused';
    st.pausedLeft = st.nextAt - now;
    clearInterval(st.ticker);
    st.pause.textContent = 'Resume';
    st.phase.textContent = 'Paused';
    Voice.quiet();
  } else if (st.state === 'paused') {
    st.state = st.resumeTo;
    st.nextAt = now + st.pausedLeft;
    st.pause.textContent = 'Pause';
    st.phase.textContent = ST_LABELS[st.state];
    st.ticker = setInterval(stLoop, 30);
  }
  syncMusic();
}

function stStop() {
  st.state = 'idle';
  clearInterval(st.ticker);
  st.run.hidden = true;
  st.setup.hidden = false;
  Voice.quiet();
  releaseScreen();
  syncMusic();
}

$('#stStart').addEventListener('click', stStart);
st.pause.addEventListener('click', stTogglePause);
$('#stStop').addEventListener('click', stStop);

/* =========================================================
   Rest timer (between sets)
   ========================================================= */
const RT_KEY = 'workout-timer-rest';
const restCfg = loadJSON(RT_KEY, { sets: 0, last: 90, custom: 75 });
restCfg.custom = clamp(Math.round(Number(restCfg.custom)) || 75, 5, 3599);
restCfg.sets = clamp(Math.round(Number(restCfg.sets)) || 0, 0, 999);
const saveRest = () => saveJSON(RT_KEY, restCfg);
const RT_TIMES = [30, 45, 60, 90, 120, 180];

const rt = {
  state: 'idle',   // idle | running | done
  end: 0, dur: 0, ticker: null, lastSec: null, autoBack: null,
  setup: $('#rtSetup'), run: $('#rtRun'), time: $('#rtTime'), bar: $('#rtBar'),
  phase: $('#rtPhase'), info: $('#rtInfo'), skip: $('#rtSkip'),
};
function rtActive() { return rt.state === 'running'; }

/** 90 -> "90 seconds", 120 -> "2 minutes", 75 -> "1 minute 15 seconds" */
const spokenSecs = (s) => fmtSpoken(s * 1000);

function rtRenderSetup() {
  $('#rtCustom').textContent = fmtShort(restCfg.custom).replace(/s$/, ' s');
  $('#rtSets').textContent = restCfg.sets;
  $$('.rt-btn').forEach((b) => b.classList.toggle('last', Number(b.dataset.sec) === restCfg.last));
}

RT_TIMES.forEach((sec) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'rt-btn';
  b.dataset.sec = sec;
  b.innerHTML = sec < 60
    ? `<b>${sec}</b><small>seconds</small>`
    : `<b>${fmtShort(sec)}</b><small>${sec === 60 ? 'minute' : 'minutes'}</small>`;
  b.setAttribute('aria-label', `Rest ${spokenSecs(sec)}`);
  b.addEventListener('click', () => rtStart(sec));
  $('#rtGrid').appendChild(b);
});

const rtAdjust = (key, d, lo, hi) => { restCfg[key] = clamp(restCfg[key] + d, lo, hi); saveRest(); rtRenderSetup(); };
holdRepeat($('#rtCMinus'), () => rtAdjust('custom', -1, 5, 3599));
holdRepeat($('#rtCPlus'), () => rtAdjust('custom', 1, 5, 3599));
holdRepeat($('#rtSetMinus'), () => rtAdjust('sets', -1, 0, 999));
holdRepeat($('#rtSetPlus'), () => rtAdjust('sets', 1, 0, 999));
$('#rtCustomGo').addEventListener('click', () => rtStart(restCfg.custom));
$('#rtSetReset').addEventListener('click', () => { restCfg.sets = 0; saveRest(); rtRenderSetup(); toast('Sets reset'); });
rtRenderSetup();

function rtRender(left) {
  rt.time.textContent = fmt(left / 1000);
  rt.bar.style.strokeDashoffset = String(RING * (1 - clamp(left / rt.dur, 0, 1)));
}

function rtTick() {
  if (rt.state !== 'running') return;
  const left = rt.end - performance.now();
  if (left <= 0) return rtFinish();
  const s = Math.ceil(left / 1000);
  if (s !== rt.lastSec) {
    rt.lastSec = s;
    rt.run.classList.toggle('warn', s <= 10);
    if (s === 10 && rt.dur > 15000) Voice.say('10 seconds');
    if (s <= 3) intervalCue('count');
  }
  rtRender(left);
}

function rtStart(sec) {
  AudioEngine.unlock();
  clearTimeout(rt.autoBack);
  clearInterval(rt.ticker);
  restCfg.last = sec;
  restCfg.sets = Math.min(999, restCfg.sets + 1);   // starting a rest = a set was just finished
  saveRest();
  rtRenderSetup();

  rt.state = 'running';
  rt.dur = sec * 1000;
  rt.end = performance.now() + rt.dur;
  rt.lastSec = sec;
  rt.setup.hidden = true;
  rt.run.hidden = false;
  rt.run.classList.remove('done', 'warn');
  rt.phase.textContent = 'Rest';
  rt.info.textContent = `Set ${restCfg.sets} done`;
  rt.skip.textContent = 'Skip rest';
  intervalCue('rest');
  Voice.say(`Rest. ${spokenSecs(sec)}.`);
  rtRender(rt.dur);
  rt.ticker = setInterval(rtTick, 100);
  keepScreenOn();
  syncMusic();
}

/** +15 s / −15 s while resting. */
function rtShift(deltaSec) {
  if (rt.state !== 'running') return;
  const now = performance.now();
  rt.end = Math.max(now + 1000, rt.end + deltaSec * 1000);
  rt.dur = Math.max(rt.dur + deltaSec * 1000, rt.end - now);
  rt.lastSec = null;
  rtTick();
}

function rtFinish() {
  rt.state = 'done';
  clearInterval(rt.ticker);
  rt.run.classList.remove('warn');
  rt.run.classList.add('done');
  rt.phase.textContent = 'Go!';
  rt.info.textContent = `Time for set ${restCfg.sets + 1} 💪`;
  rtRender(0);
  rt.skip.textContent = 'Done';
  intervalCue('work');
  vibrate([300, 100, 300, 100, 600]);
  Voice.say(`Rest over. Set ${restCfg.sets + 1}. Let's go!`);
  releaseScreen();
  syncMusic();
  rt.autoBack = setTimeout(rtBack, 8000);   // return to the time grid by itself
}

function rtBack() {
  clearTimeout(rt.autoBack);
  clearInterval(rt.ticker);
  const wasRunning = rt.state === 'running';
  rt.state = 'idle';
  rt.run.hidden = true;
  rt.setup.hidden = false;
  if (wasRunning) Voice.quiet();
  releaseScreen();
  syncMusic();
}

$('#rtMinus').addEventListener('click', () => rtShift(-15));
$('#rtPlus').addEventListener('click', () => rtShift(15));
rt.skip.addEventListener('click', rtBack);

/* =========================================================
   Offline support (service worker)
   ========================================================= */
// Skipped on localhost during development (so edits show up right away);
// add ?sw to the URL to test it locally.
if ('serviceWorker' in navigator &&
    (location.hostname !== 'localhost' || new URLSearchParams(location.search).has('sw'))) {
  window.addEventListener('load', () => {
    const firstInstall = !navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').then((reg) => {
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w?.addEventListener('statechange', () => {
          if (w.state === 'activated' && firstInstall) toast('Ready to work offline ✓');
        });
      });
    }).catch(() => { /* offline mode unavailable; app still works online */ });
  });
}
