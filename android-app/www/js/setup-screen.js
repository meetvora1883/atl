// android-app/www/js/setup-screen.js
// First-Time Server Connection Onboarding + Switch Server modal
(function (window) {
  'use strict';

  const SetupScreen = {
    el: null,
    urlInput: null,
    testBtn: null,
    saveBtn: null,
    cancelBtn: null,
    resultEl: null,
    verifiedBranding: null,
    onSaved: null,
    onCancelled: null,

    init() {
      this.el = document.getElementById('ch-setup-screen');
      this.urlInput = document.getElementById('ch-setup-url');
      this.testBtn = document.getElementById('ch-setup-test');
      this.saveBtn = document.getElementById('ch-setup-save');
      this.cancelBtn = document.getElementById('ch-setup-cancel');
      this.resultEl = document.getElementById('ch-setup-result');
      const pasteBtn = document.getElementById('ch-setup-paste');

      if (!this.el) return;

      document.querySelectorAll('[data-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.urlInput.value = btn.getAttribute('data-preset') || '';
          this.resetVerification();
        });
      });

      this.urlInput.addEventListener('input', () => this.resetVerification());

      if (pasteBtn) {
        pasteBtn.addEventListener('click', async () => {
          try {
            if (navigator.clipboard && navigator.clipboard.readText) {
              const txt = await navigator.clipboard.readText();
              if (txt) {
                this.urlInput.value = txt.trim();
                this.resetVerification();
              }
            }
          } catch (_) {
            window.CastleApp?.toast?.('warning', 'Clipboard unavailable', 'Paste manually into the URL box.');
          }
        });
      }

      this.testBtn.addEventListener('click', () => this.testConnection());
      this.saveBtn.addEventListener('click', () => this.saveAndLaunch());
      this.cancelBtn.addEventListener('click', () => {
        this.hide();
        if (typeof this.onCancelled === 'function') this.onCancelled();
      });
    },

    resetVerification() {
      this.verifiedBranding = null;
      this.saveBtn.disabled = true;
      this.resultEl.classList.add('hidden');
      this.resultEl.innerHTML = '';
    },

    async show({ allowCancel = false, currentUrl = '' } = {}) {
      if (!this.el) return;
      this.resetVerification();
      if (currentUrl) this.urlInput.value = currentUrl;
      this.cancelBtn.classList.toggle('hidden', !allowCancel);
      this.el.classList.remove('hidden');
    },

    hide() {
      if (this.el) this.el.classList.add('hidden');
    },

    normalizeUrl(val) {
      let u = String(val || '').trim();
      if (!u) return '';
      if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
      return u.replace(/\/+$/, '');
    },

    async testConnection() {
      const url = this.normalizeUrl(this.urlInput.value);
      if (!url) {
        this.showResult(false, 'Enter a valid server or relay URL.');
        return;
      }
      this.urlInput.value = url;
      this.testBtn.disabled = true;
      this.testBtn.innerHTML = '<i class="bi bi-arrow-repeat ch-spin"></i> Testing...';

      const t0 = performance.now();
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 7000);
        const r = await fetch(`${url}/api/system/branding`, { signal: ctrl.signal, cache: 'no-store' });
        clearTimeout(timer);
        const latencyMs = Math.max(1, Math.round(performance.now() - t0));

        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const branding = await r.json();
        if (!branding || !branding.serverName) throw new Error('Invalid branding response');

        let relayTxt = 'Direct Server';
        try {
          const rr = await fetch(`${url}/api/system/relay-status`, { cache: 'no-store' });
          if (rr.ok) {
            const rs = await rr.json();
            relayTxt = rs.connected ? `Relay Online (${rs.mount})` : `Relay: ${rs.status}`;
          }
        } catch (_) {}

        this.verifiedBranding = { ...branding, url, latencyMs, relayTxt };
        this.saveBtn.disabled = false;
        this.showResult(
          true,
          `<div class="ch-setup-badge-row">
             <span class="ch-pill-ok"><i class="bi bi-check-circle-fill"></i> Connected · ${latencyMs} ms</span>
             <span class="ch-pill-brand">${this.esc(branding.serverName)}</span>
           </div>
           <div class="ch-muted" style="margin-top:6px;">${this.esc(branding.serverTagline || 'Tactical Command Center')} · ${this.esc(relayTxt)} · v${this.esc(branding.serverVersion || '1.0.0')}</div>`
        );
      } catch (err) {
        this.verifiedBranding = null;
        this.saveBtn.disabled = true;
        this.showResult(false, `Connection failed: ${this.esc(err.message || 'Unreachable')}`);
      } finally {
        this.testBtn.disabled = false;
        this.testBtn.innerHTML = '<i class="bi bi-wifi"></i> Test Connection';
      }
    },

    showResult(ok, html) {
      this.resultEl.classList.remove('hidden', 'ok', 'err');
      this.resultEl.classList.add(ok ? 'ok' : 'err');
      this.resultEl.innerHTML = html;
    },

    async saveAndLaunch() {
      if (!this.verifiedBranding) return;
      const b = this.verifiedBranding;
      await window.CastleSync.prefSet('server_url', b.url);
      await window.CastleSync.prefSet('cached_server_name', b.serverName);
      await window.CastleSync.prefSet('cached_tagline', b.serverTagline || 'Tactical Command Center');
      await window.CastleSync.prefSet('cached_primary_color', b.primaryColor || '#6366f1');
      if (b.githubOwner) await window.CastleSync.prefSet('github_owner', b.githubOwner);
      if (b.githubRepo) await window.CastleSync.prefSet('github_repo', b.githubRepo);

      window.dispatchEvent(new CustomEvent('ch:branding-updated', { detail: b }));
      this.hide();
      if (typeof this.onSaved === 'function') this.onSaved(b);
    },

    esc(s) {
      return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    },
  };

  window.CastleSetup = SetupScreen;
})(window);
