// Confetti bursts for wins and correct answers. Plain browser script.
// Exposes window.Fx.burst(count). Does nothing when the user prefers reduced motion.
(function () {
  'use strict';

  const COLORS = ['#ff5c8a', '#ffd23f', '#3ee6ff', '#9dff6a', '#ff8a3d', '#b388ff'];
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let layer = null;

  function burst(count = 60) {
    if (reduce) return;
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'fx';
      layer.setAttribute('aria-hidden', 'true');
      document.body.append(layer);
    }
    for (let i = 0; i < count; i += 1) {
      const piece = document.createElement('i');
      piece.className = 'confetti';
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.background = COLORS[i % COLORS.length];
      piece.style.animationDelay = `${Math.random() * 0.5}s`;
      piece.style.setProperty('--drift', `${Math.random() * 240 - 120}px`);
      piece.style.setProperty('--spin', `${Math.random() * 900 - 450}deg`);
      layer.append(piece);
      setTimeout(() => piece.remove(), 3500);
    }
  }

  window.Fx = { burst };
})();
