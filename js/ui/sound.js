// Sound: every effect is synthesized with the Web Audio API (no audio files). Off by default; the choice is kept
// in this browser. The ambience is soft wind (filtered noise) with an occasional bird.

const KEY = 'asgl.sound.v1';
let ctx = null, master = null, amb = null, on = (() => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } })();
const last = {};

function audio() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain(); master.gain.value = 0.5; master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}
function noiseBuffer(sec = 1) {
  const c = audio(), b = c.createBuffer(1, c.sampleRate * sec, c.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}
let NOISE = null;
function tone(freq, dur, { type = 'sine', vol = 0.2, slide = 0, delay = 0 } = {}) {
  const c = audio(), t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t); if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master); o.start(t); o.stop(t + dur + 0.05);
}
function burst(dur, { freq = 1200, q = 1, vol = 0.25, type = 'bandpass', delay = 0 } = {}) {
  const c = audio(), t = c.currentTime + delay, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
  NOISE ??= noiseBuffer(1); s.buffer = NOISE; f.type = type; f.frequency.value = freq; f.Q.value = q;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(g).connect(master); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
}

const FX = {
  click: () => tone(880, 0.06, { type: 'triangle', vol: 0.08 }),
  order: () => { tone(660, 0.07, { type: 'triangle', vol: 0.09 }); tone(990, 0.08, { type: 'triangle', vol: 0.07, delay: 0.05 }); },
  phase: () => tone(520, 0.18, { type: 'sine', vol: 0.06, slide: 140 }),
  hit: () => { burst(0.12, { freq: 1800, q: 0.8, vol: 0.22 }); tone(180, 0.1, { type: 'square', vol: 0.05, slide: -80 }); },
  build: () => { for (let k = 0; k < 3; k++) { burst(0.06, { freq: 500, q: 4, vol: 0.25, delay: k * 0.14 }); tone(220, 0.05, { type: 'triangle', vol: 0.06, delay: k * 0.14 }); } },
  train: () => { tone(440, 0.1, { type: 'triangle', vol: 0.08 }); tone(660, 0.14, { type: 'triangle', vol: 0.08, delay: 0.09 }); },
  death: () => { tone(300, 0.4, { type: 'sawtooth', vol: 0.05, slide: -220 }); burst(0.25, { freq: 400, q: 0.7, vol: 0.12, type: 'lowpass' }); },
  map: () => burst(0.6, { freq: 200, q: 0.5, vol: 0.2, type: 'lowpass' }),
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.35, { type: 'triangle', vol: 0.1, delay: i * 0.12 })),
  lose: () => [392, 330, 262].forEach((f, i) => tone(f, 0.45, { type: 'sine', vol: 0.09, delay: i * 0.18 })),
};

/** Play an effect by name; the same effect at most every 70 ms, so a big fight is not a wall of noise. */
export function sfx(name) {
  if (!on || !FX[name]) return;
  const now = performance.now(); if (now - (last[name] || 0) < 70) return; last[name] = now;
  try { FX[name](); } catch { /* audio unavailable */ }
}

function startAmbience() {
  if (amb || !on) return;
  const c = audio(), s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), lfo = c.createOscillator(), lg = c.createGain();
  s.buffer = noiseBuffer(4); s.loop = true; f.type = 'lowpass'; f.frequency.value = 420; g.gain.value = 0.035;
  lfo.frequency.value = 0.07; lg.gain.value = 0.02; lfo.connect(lg).connect(g.gain);
  s.connect(f).connect(g).connect(master); s.start(); lfo.start();
  const bird = setInterval(() => { if (on && !document.hidden && Math.random() < 0.35) { const b = 2400 + Math.random() * 1200; tone(b, 0.08, { vol: 0.025, slide: 600 }); tone(b * 1.1, 0.07, { vol: 0.02, slide: 500, delay: 0.12 }); } }, 4000);
  amb = { stop() { try { s.stop(); lfo.stop(); } catch { /* stopped */ } clearInterval(bird); } };
}

export function soundOn() { return on; }
export function setSound(v) {
  on = !!v;
  try { on ? localStorage.setItem(KEY, '1') : localStorage.removeItem(KEY); } catch { /* ignore */ }
  if (on) { audio(); startAmbience(); sfx('click'); } else { amb?.stop(); amb = null; }
}
/** Browsers start audio only after a user gesture: call from a click. */
export function wakeSound() { if (on) { audio(); startAmbience(); } }
