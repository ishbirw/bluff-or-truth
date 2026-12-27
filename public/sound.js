// Sound effects, synthesized with the Web Audio API so there are no audio files.
// Plain browser script: load before host.js / play.js. Exposes window.BluffSound.
(function () {
  'use strict';

  const MUTE_KEY = 'bluffOrTruthMuted';
  let ctx = null;
  let muted = localStorage.getItem(MUTE_KEY) === '1';

  // Browsers only allow audio after a user gesture. The context is created on
  // first use, which happens after the first tap or click in practice.
  function audio() {
    if (!ctx) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  // One note: a short envelope on an oscillator, optionally sliding to another pitch.
  function tone(freq, start, dur, type = 'sine', volume = 0.15, slideTo = null) {
    const c = audio();
    if (!c) return;
    const t = c.currentTime + start;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(c.destination);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  const SOUNDS = {
    join: () => { tone(660, 0, 0.12, 'triangle'); tone(990, 0.09, 0.16, 'triangle'); },
    start: () => [523, 659, 784].forEach((f, i) => tone(f, i * 0.1, 0.2, 'square', 0.07)),
    round: () => { tone(392, 0, 0.12, 'triangle'); tone(523, 0.12, 0.18, 'triangle'); },
    vote: () => tone(880, 0, 0.08, 'sine', 0.12),
    drumroll: () => tone(180, 0, 0.45, 'sawtooth', 0.06, 420),
    correct: () => [784, 988, 1319].forEach((f, i) => tone(f, i * 0.08, 0.22, 'triangle', 0.14)),
    wrong: () => tone(220, 0, 0.35, 'sawtooth', 0.08, 110),
    skip: () => tone(330, 0, 0.2, 'square', 0.05, 220),
    win: () => {
      [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.14, 0.3, 'triangle', 0.15));
      tone(1047, 0.6, 0.7, 'triangle', 0.15);
    },
  };

  function play(name) {
    if (muted) return;
    const make = SOUNDS[name];
    if (!make) return;
    try {
      make();
    } catch (err) {
      // Audio is decoration. A failure here must never break the game screen.
    }
  }

  function isMuted() {
    return muted;
  }

  function toggle() {
    muted = !muted;
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
    if (!muted) play('vote');
    return muted;
  }

  window.BluffSound = { play, isMuted, toggle };
})();
