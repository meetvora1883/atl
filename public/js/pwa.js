/**
 * pwa.js – Production version with robust install flow + PWA status reporting
 */
console.log('[PWA] Initializing...');

// ---------- Debug flag ----------
const DEBUG = false;
function debugLog(...args) {
  if (DEBUG) console.log(...args);
}
function getBrandName() {
  return (window.__APP_BRANDING__ && window.__APP_BRANDING__.serverName) || 'Castle Hunt';
}

// ---------- Service Worker ----------
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const swUrl = (window.__BASE_PATH__ || '') + '/service-worker.js';
    navigator.serviceWorker.register(swUrl, { updateViaCache: 'none' })
      .then(reg => {
        console.log('[PWA] SW registered');
        
        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              if (window.showToast) {
                window.showToast('success', 'Update Ready', 'A new version has been downloaded. Refresh the page to use it.');
              }
              console.log('[PWA] New version ready – refresh to update');
            }
          });
        });

        setInterval(() => reg.update(), 60 * 60 * 1000);
      })
      .catch(err => console.error('[PWA] SW registration failed', err));
  });

  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });
}

// ---------- Browser Detection (improved ordering) ----------
const ua = navigator.userAgent;
let browser = 'Unknown';
if (ua.includes('Edg')) browser = 'Edge';
else if (ua.includes('Opera') || ua.includes('OPR')) browser = 'Opera';
else if (ua.includes('SamsungBrowser')) browser = 'Samsung Internet';
else if (ua.includes('Kiwi')) browser = 'Kiwi';
else if (ua.includes('Firefox')) browser = 'Firefox';
else if (ua.includes('Chrome')) browser = 'Chrome';
else if (/Safari/.test(ua)) browser = 'Safari';

let os = 'Unknown';
if (/Android/i.test(ua)) os = 'Android';
else if (/iPhone|iPad/i.test(ua)) os = 'iOS';
else if (/Windows/i.test(ua)) os = 'Windows';
else if (/Mac/i.test(ua)) os = 'macOS';
else if (/Linux/i.test(ua)) os = 'Linux';

debugLog('[PWA] Browser:', browser, 'OS:', os);

// ---------- Helper: get current user ID from various sources ----------
function getUserId() {
  // 1. From data attribute on body (most reliable)
  if (document.body.dataset.userId) {
    return document.body.dataset.userId;
  }

  // 2. From a meta tag (fallback)
  const meta = document.querySelector('meta[name="user-id"]');
  if (meta) {
    return meta.getAttribute('content');
  }

  // 3. From a global variable (if set by EJS)
  if (window.__user && window.__user.id) {
    return window.__user.id;
  }

  // 4. From a cookie (optional)
  const match = document.cookie.match(/userId=([^;]+)/);
  if (match) {
    return match[1];
  }

  return null;
}

// ---------- Helper: get CSRF token ----------
function getCsrfToken() {
  // 1. From meta tag (recommended – now added to head.ejs)
  const meta = document.querySelector('meta[name="csrf-token"]');
  if (meta) {
    const token = meta.getAttribute('content');
    if (token) return token;
  }

  // 2. From a global variable (set in head.ejs)
  if (window.__CSRF_TOKEN__) {
    return window.__CSRF_TOKEN__;
  }

  // 3. From a cookie (if your server sets one)
  const match = document.cookie.match(/(^|;)\s*csrfToken=([^;]+)/);
  if (match) {
    return decodeURIComponent(match[2]);
  }

  console.warn('[PWA] CSRF token not found');
  return null;
}

// ---------- Install Button Logic ----------
let deferredPrompt = null;
const installBtn = document.getElementById('installAppBtn');
let installSupported = false;
let installInProgress = false;

function isAppInstalled() {
  const displayModes = ['standalone', 'fullscreen', 'minimal-ui'];
  const isInstalled = displayModes.some(mode =>
    window.matchMedia(`(display-mode: ${mode})`).matches
  );
  return (
    isInstalled ||
    window.navigator.standalone === true ||
    document.referrer.startsWith('android-app://') ||
    document.referrer.startsWith('android-browser://')
  );
}

function isSecureContext() {
  const protocol = window.location.protocol;
  const hostname = window.location.hostname;
  return protocol === 'https:' ||
         hostname === 'localhost' ||
         hostname === '127.0.0.1' ||
         hostname === '0.0.0.0';
}

function hideButton() {
  if (installBtn) {
    installBtn.hidden = true;
    installBtn.style.display = 'none';
  }
  if (!document.body.classList.contains('app-installed')) {
    document.body.classList.add('app-installed');
  }
}

function showButton() {
  if (installBtn && installSupported && !isAppInstalled() && isSecureContext()) {
    installBtn.hidden = false;
    installBtn.style.display = '';
    document.body.classList.remove('app-installed');
  }
}

if (isAppInstalled()) {
  deferredPrompt = null;
  hideButton();
  console.log('[PWA] App already installed – button hidden');
} else {
  hideButton();
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  installSupported = true;
  if (isSecureContext() && !isAppInstalled()) {
    showButton();
  } else {
    hideButton();
    if (isAppInstalled()) {
      deferredPrompt = null;
    }
  }
});

if (installBtn) {
  installBtn.addEventListener('click', async () => {
    if (installInProgress) return;
    installInProgress = true;

    try {
      if (!isSecureContext()) {
        installInProgress = false;
        window.showToast('error', 'HTTPS Required', 'App installation requires a secure HTTPS connection.');
        hideButton();
        return;
      }

      if (isAppInstalled()) {
        installInProgress = false;
        window.showToast('info', 'Already Installed', `${getBrandName()} is already installed on this device.`);
        deferredPrompt = null;
        hideButton();
        return;
      }

      if (!deferredPrompt) {
        installInProgress = false;
        window.showToast('info', 'Installation Unavailable', 'The install prompt is not available right now. Try again later or use your browser menu.');
        if (installBtn) {
          installBtn.disabled = false;
          installBtn.innerHTML = '<i class="bi bi-download"></i> Install App';
        }
        return;
      }

      installBtn.disabled = true;
      installBtn.innerHTML = '<i class="bi bi-arrow-repeat spin"></i> Installing…';
      window.showToast('info', 'Opening Install Dialog', 'Please follow the browser prompts.');

      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      deferredPrompt = null;

      debugLog('[PWA] Install outcome:', outcome);

      if (outcome === 'accepted') {
        window.showToast('info', 'Installing', 'The app is being installed…');
      } else {
        installInProgress = false;
        window.showToast('warning', 'Installation Cancelled', 'You can try again later.');
        if (!installBtn.hidden) {
          installBtn.disabled = false;
          installBtn.innerHTML = '<i class="bi bi-download"></i> Install App';
        }
      }
    } catch (err) {
      console.warn('[PWA] Install error:', err);
      installInProgress = false;
      window.showToast('warning', 'Installation Unavailable', 'The install dialog did not appear. Please try again or use the browser menu to install.');
      if (!installBtn.hidden) {
        installBtn.disabled = false;
        installBtn.innerHTML = '<i class="bi bi-download"></i> Install App';
      }
    }
  });
}

window.addEventListener('appinstalled', () => {
  deferredPrompt = null;
  installInProgress = false;
  hideButton();

  reportInstall();

  const card = document.querySelector('.card');
  const icon = document.querySelector('.icon');
  const checkmark = document.getElementById('checkmark');
  const titleText = document.getElementById('titleText');
  const statusEl = document.getElementById('status');

  if (card) card.classList.add('install-success');
  if (icon) icon.classList.add('logo-success');
  if (checkmark) checkmark.classList.add('show');
  if (titleText) titleText.textContent = 'App Installed!';
  if (statusEl) {
    statusEl.textContent = `Installation completed successfully. Launch ${getBrandName()} from your Home Screen for the best experience.`;
    statusEl.className = 'online';
  }

  window.showToast('success', 'Installation Complete', `🎉 ${getBrandName()} has been installed successfully!`);

  if (!isAppInstalled()) {
    setTimeout(() => {
      if (!isAppInstalled() && !document.body.classList.contains('app-installed')) {
        window.showToast('info', 'Launch from Home Screen', `Close this tab and launch ${getBrandName()} from your Home Screen for the best experience.`);
      }
    }, 2000);
  }

  console.log('[PWA] App installed – success animation triggered');
});

// ---------- PWA Status Reporting ----------
function reportPWAStatus() {
  const userId = getUserId();
  if (!userId) {
    console.warn('[PWA] No userId found – user not logged in');
    return;
  }

  const isPWA = window.matchMedia('(display-mode: standalone)').matches ||
                window.navigator.standalone === true;

  const payload = {
    isPWA,
    browser,
    os,
  };

  const csrfToken = getCsrfToken();
  const headers = { 'Content-Type': 'application/json' };
  if (csrfToken) {
    headers['x-csrf-token'] = csrfToken;
    debugLog('[PWA] CSRF token found, sending with request');
  } else {
    console.warn('[PWA] CSRF token missing – request may be rejected');
  }

  fetch('/api/users/pwa-status', {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify(payload),
  })
    .then(res => {
      if (res.ok) {
        debugLog('[PWA] Status reported successfully');
      } else {
        console.warn('[PWA] Failed to report status:', res.status);
        res.text().then(text => console.warn('[PWA] Response:', text));
      }
    })
    .catch(err => console.warn('[PWA] Error reporting status:', err));
}

function reportInstall() {
  const userId = getUserId();
  if (!userId) return;

  const csrfToken = getCsrfToken();
  const headers = { 'Content-Type': 'application/json' };
  if (csrfToken) headers['x-csrf-token'] = csrfToken;

  fetch('/api/users/pwa-install', {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify({}),
  })
    .then(res => {
      if (res.ok) debugLog('[PWA] Install date recorded');
      else console.warn('[PWA] Failed to record install:', res.status);
    })
    .catch(err => console.warn('[PWA] Error recording install:', err));
}

// --- Report status on page load ---
window.addEventListener('load', reportPWAStatus);

// Also report when display-mode changes
const pwaMedia = window.matchMedia('(display-mode: standalone)');
if (pwaMedia.addEventListener) {
  pwaMedia.addEventListener('change', (e) => {
    if (e.matches && getUserId()) {
      reportPWAStatus();
    }
  });
}

// --- Continuous state checks ---
function checkInstalledState() {
  if (isAppInstalled()) {
    deferredPrompt = null;
    hideButton();
  } else if (deferredPrompt && isSecureContext() && installSupported) {
    showButton();
  } else {
    hideButton();
  }
}

document.addEventListener('DOMContentLoaded', checkInstalledState);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') checkInstalledState();
});
window.addEventListener('pageshow', checkInstalledState);

const media = window.matchMedia('(display-mode: standalone)');
if (media.addEventListener) {
  media.addEventListener('change', checkInstalledState);
} else if (media.addListener) {
  media.addListener(checkInstalledState);
}

setTimeout(checkInstalledState, 3000);

debugLog('[PWA] State:', {
  browser,
  os,
  userId: getUserId(),
  installed: isAppInstalled(),
  secure: isSecureContext(),
  prompt: !!deferredPrompt,
  supported: installSupported,
  buttonExists: !!installBtn,
  buttonVisible: installBtn ? !installBtn.hidden : false
});

console.log('[PWA] Initialization complete.');