// android-app/www/js/intro-engine.js
// Cinematic startup animation controller with particle field & dynamic SERVER_NAME
(function (window) {
  'use strict';

  const IntroEngine = {
    overlay: null,
    canvas: null,
    ctx: null,
    rafId: null,
    particles: [],
    dismissed: false,
    onDone: null,

    init(initialBrand, primaryColor) {
      this.overlay = document.getElementById('ch-intro-overlay');
      this.canvas = document.getElementById('ch-intro-canvas');
      if (!this.overlay || !this.canvas) return;

      this.setBranding(initialBrand || 'Castle Hunt', 'Tactical Command Center', primaryColor || '#6366f1');
      this.setupCanvas();
      this.startParticles();

      this.overlay.addEventListener('click', () => this.finish());
      this.overlay.addEventListener('touchstart', () => this.finish(), { passive: true });
    },

    setBranding(name, tagline, primaryColor) {
      const titleEl = document.getElementById('ch-intro-title');
      const subEl = document.getElementById('ch-intro-subtitle');
      if (titleEl && name) titleEl.textContent = String(name).toUpperCase();
      if (subEl && tagline) subEl.textContent = String(tagline).toUpperCase();
      if (primaryColor) {
        document.documentElement.style.setProperty('--ch-primary', primaryColor);
      }
    },

    setProgress(pct, label) {
      const fill = document.getElementById('ch-intro-progress-fill');
      const pctEl = document.getElementById('ch-intro-pct');
      const statusEl = document.getElementById('ch-intro-status');
      const clamped = Math.max(0, Math.min(100, Math.round(pct)));
      if (fill) fill.style.width = `${clamped}%`;
      if (pctEl) pctEl.textContent = `${clamped}%`;
      if (statusEl && label) statusEl.textContent = label;
    },

    setupCanvas() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.canvas.width = w * dpr;
      this.canvas.height = h * dpr;
      this.ctx = this.canvas.getContext('2d');
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      this.particles = Array.from({ length: 56 }, () => ({
        x: Math.random() * w,
        y: Math.random() * h,
        r: Math.random() * 1.9 + 0.5,
        vx: (Math.random() - 0.5) * 0.45,
        vy: -Math.random() * 0.55 - 0.15,
        alpha: Math.random() * 0.65 + 0.2,
      }));
    },

    startParticles() {
      if (!this.ctx) return;
      const step = () => {
        if (this.dismissed) return;
        const w = window.innerWidth;
        const h = window.innerHeight;
        const ctx = this.ctx;
        ctx.clearRect(0, 0, w, h);

        for (const p of this.particles) {
          p.x += p.vx;
          p.y += p.vy;
          if (p.y < -10) { p.y = h + 10; p.x = Math.random() * w; }
          if (p.x < -10) p.x = w + 10;
          if (p.x > w + 10) p.x = -10;

          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(165, 180, 252, ${p.alpha})`;
          ctx.fill();
        }
        this.rafId = requestAnimationFrame(step);
      };
      this.rafId = requestAnimationFrame(step);
    },

    finish() {
      if (this.dismissed) return;
      this.dismissed = true;
      if (this.rafId) cancelAnimationFrame(this.rafId);
      if (this.overlay) {
        this.overlay.classList.add('ch-intro-exit');
        setTimeout(() => {
          this.overlay.style.display = 'none';
          if (typeof this.onDone === 'function') this.onDone();
        }, 560);
      } else if (typeof this.onDone === 'function') {
        this.onDone();
      }
    },
  };

  window.CastleIntro = IntroEngine;
})(window);
