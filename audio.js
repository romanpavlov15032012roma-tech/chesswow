'use strict';
// Звуки синтезируются на лету (WebAudio) - никаких файлов.
(function () {
  let ctx = null, master = null, noiseBuf = null;
  const lastPlayed = {};
  const state = { muted: false };
  try { state.muted = localStorage.getItem('cw_mute') === '1'; } catch (e) { /* ignore */ }

  function init() {
    if (ctx) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC(); master = ctx.createGain(); master.gain.value = 0.7; master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return true;
  }
  function tone(freq, dur, type = 'sine', vol = 0.15, to = null, delay = 0) {
    const t = ctx.currentTime + delay, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(dur, vol = 0.2, lp = 2000, delay = 0) {
    const t = ctx.currentTime + delay, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuf; f.type = 'lowpass'; f.frequency.value = lp;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(master); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
  }
  const SOUNDS = {
    move: () => { tone(520, 0.07, 'triangle', 0.14, 360); noise(0.04, 0.05, 3000); },
    capture: () => { noise(0.12, 0.18, 1400); tone(150, 0.14, 'sine', 0.2, 70); },
    kill: () => { tone(320, 0.11, 'triangle', 0.1, 90); noise(0.08, 0.06, 2500); },
    boom: () => { noise(0.8, 0.5, 450); tone(80, 0.7, 'sine', 0.4, 28); },
    gun: () => { noise(0.28, 0.45, 5000); tone(130, 0.22, 'square', 0.12, 40); },
    car: () => { tone(330, 0.2, 'square', 0.05); tone(415, 0.2, 'square', 0.05); tone(330, 0.2, 'square', 0.05, null, 0.26); tone(415, 0.2, 'square', 0.05, null, 0.26); },
    catapult: () => { tone(90, 0.14, 'sawtooth', 0.1, 220); noise(0.1, 0.08, 800); },
    portal: () => { tone(260, 0.35, 'sine', 0.12, 1000); tone(400, 0.35, 'triangle', 0.06, 1400); },
    upgrade: () => { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.16, 'triangle', 0.1, null, i * 0.07)); },
    timeout: () => { tone(120, 0.3, 'sawtooth', 0.12); },
    fanfare: () => { tone(110, 0.6, 'sawtooth', 0.06, 220); },
    win: () => { [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.22, 'triangle', 0.13, null, i * 0.1)); },
    lose: () => { [392, 330, 262, 196].forEach((f, i) => tone(f, 0.28, 'triangle', 0.12, null, i * 0.14)); },
    click: () => { tone(700, 0.04, 'triangle', 0.07); },
  };
  window.CW = Object.assign(window.CW || {}, {
    audio: {
      get muted() { return state.muted; },
      unlock() { if (init() && ctx.state === 'suspended') ctx.resume(); },
      toggle() { state.muted = !state.muted; try { localStorage.setItem('cw_mute', state.muted ? '1' : '0'); } catch (e) { /* ignore */ } return state.muted; },
      play(name) {
        if (state.muted || !ctx || ctx.state !== 'running') return;
        const now = performance.now();
        if (lastPlayed[name] && now - lastPlayed[name] < (name === 'kill' ? 70 : 40)) return;
        lastPlayed[name] = now;
        if (SOUNDS[name]) SOUNDS[name]();
      },
    },
  });
})();
