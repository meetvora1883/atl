/**
 * ============================================================================
 * AuthManager â€” proactive session/auth lifecycle manager
 * ============================================================================
 *
 * This builds on the original reactive design (intercept fetch -> handle 401 ->
 * refresh -> retry) and adds a PROACTIVE layer so the app checks session
 * validity on its own, instead of waiting for a network request to fail:
 *
 *   1. Immediate session check on page load
 *   2. Session check when tab becomes visible / window gains focus
 *   3. Session check on bfcache restore ("back/forward" wake-up, e.g. after
 *      laptop sleep or tab was frozen)
 *   4. Lightweight heartbeat via GET /auth/status (no refresh side-effects)
 *   5. Refresh scheduled against REAL token expiry (expiresIn from the
 *      status endpoint), falling back to a fixed interval if unavailable
 *   6. Cross-tab logout via BroadcastChannel (with localStorage fallback
 *      for older browsers)
 *   7. Socket.IO "force logout" listener for server-initiated revocation
 *   8. Public event bus (auth:status, auth:warning, auth:expired,
 *      auth:refreshed, auth:logout) so the UI layer can render a countdown,
 *      a "session expiring soon" banner, or a blurred "session expired"
 *      overlay instead of silently redirecting mid-interaction
 *   9. Small public API: window.AuthManager.checkStatus() / logout() /
 *      refreshNow() / on() / off()
 *
 * NOTE ON CACHING: item #14 from the review ("Cache-Control: no-store" on
 * authenticated pages so the back button / bfcache never shows a stale
 * dashboard) MUST be set by the server on the HTML response â€” it cannot be
 * done from client JS. Send these headers on every authenticated route:
 *
 *   Cache-Control: no-store
 *   Pragma: no-cache
 *   Expires: 0
 *
 * This file still fixes the *symptom* client-side (pageshow/bfcache check +
 * instant redirect on invalid session), but the header is the real fix and
 * should be added on the server.
 * ============================================================================
 */
(function () {
  'use strict';

  // ----- Prevent double initialization --------------------------------------
  if (window.__AUTH_MANAGER_INITIALIZED__) {
    return;
  }
  window.__AUTH_MANAGER_INITIALIZED__ = true;

  const BASE_PATH = window.__BASE_PATH__ || '';
  function withBase(u) {
    if (!BASE_PATH || typeof u !== 'string') return u;
    if (u.startsWith('/') && !u.startsWith('//') && u !== BASE_PATH && !u.startsWith(BASE_PATH + '/')) {
      return BASE_PATH + u;
    }
    return u;
  }

  // ----- Configuration ------------------------------------------------------
  const CONFIG = Object.freeze({
    REFRESH_INTERVAL: 12 * 60 * 1000,        // 12 minutes (fallback only)
    REFRESH_URL: withBase('/auth/refresh'),
    STATUS_URL: withBase('/auth/status'),
    SESSION_EXPIRED_URL: withBase('/?sessionExpired=1'),
    REFRESH_TIMEOUT: 15000,                  // 15 seconds
    STATUS_TIMEOUT: 8000,                    // 8 seconds
    MAX_REFRESH_FAILURES: 3,
    EXPIRY_BUFFER: 2 * 60 * 1000,             // refresh 2 min before real expiry
    WARNING_THRESHOLD: 5 * 60 * 1000,         // warn user 5 min before expiry
    MIN_FOCUS_CHECK_GAP: 15 * 1000,           // don't spam /auth/status on rapid focus events
    BROADCAST_CHANNEL_NAME: 'hypercity-auth',
    LOGOUT_STORAGE_KEY: '__HYPERCITY_LOGOUT__',
    DEBUG: false,                             // set to true for verbose logging
  });

  // Authentication error status codes
  const AUTH_ERROR_STATUSES = new Set([401, 419, 440]);

  // ----- Private state ------------------------------------------------------
  let isRefreshing = false;
  let refreshPromise = null;
  let pendingRequests = [];
  let lastRefreshAttempt = 0;
  let lastStatusCheck = 0;
  let refreshFailureCount = 0;
  let backgroundTimerId = null;
  let warningTimerId = null;
  let uploadInProgress = false;
  let tokenExpiresAt = null;   // epoch ms, from /auth/status, if server provides it
  let sessionEnded = false;    // guards against multiple redirect/logout races

  // Store the original fetch
  const originalFetch = window.fetch;

  // ----- Public event bus -----------------------------------------------------
  // Lets the UI layer render countdowns / banners / a blurred "session expired"
  // overlay instead of the manager silently redirecting mid-interaction.
  const authEvents = new EventTarget();

  function emit(name, detail) {
    return authEvents.dispatchEvent(new CustomEvent(name, { detail, cancelable: true }));
  }

  // ----- Cross-tab channel ----------------------------------------------------
  let broadcastChannel = null;
  if ('BroadcastChannel' in window) {
    broadcastChannel = new BroadcastChannel(CONFIG.BROADCAST_CHANNEL_NAME);
    broadcastChannel.onmessage = (event) => {
      const msg = event.data;
      if (!msg || !msg.type) return;
      if (msg.type === 'logout') {
        handleRemoteLogout();
      } else if (msg.type === 'refreshed') {
        // Another tab refreshed successfully; reset our local backoff state.
        refreshFailureCount = 0;
        lastRefreshAttempt = Date.now();
      }
    };
  }

  function broadcast(type, payload) {
    if (broadcastChannel) {
      try {
        broadcastChannel.postMessage({ type, ...payload });
      } catch (_) { /* ignore */ }
    }
    // Fallback for browsers without BroadcastChannel: 'storage' event fires
    // in *other* tabs when localStorage changes.
    try {
      localStorage.setItem(CONFIG.LOGOUT_STORAGE_KEY, String(Date.now()));
    } catch (_) { /* ignore (private browsing, quota, etc.) */ }
  }

  // Helper to get CSRF token (may be updated later)
  function getCsrfToken() {
    return window.__CSRF_TOKEN__ || '';
  }

  // Helper to determine if the current page is public (no session needed)
  function isPublicPage() {
    let path = window.location.pathname || '/';
    if (BASE_PATH && (path === BASE_PATH || path.startsWith(BASE_PATH + '/'))) {
      path = path.slice(BASE_PATH.length) || '/';
    }
    return (
      path === '/' ||
      path.startsWith('/auth/') ||
      path.startsWith('/css/') ||
      path.startsWith('/js/') ||
      path.startsWith('/icons/') ||
      path.startsWith('/health')
    );
  }

  // Helper to check if user is logged in (server-provided flag)
  function isLoggedIn() {
    return window.__USER_LOGGED_IN__ === true;
  }

  // Helper to extract pathname and full URL (path + query) from a Request or URL string
  function getRequestInfo(input) {
    const raw = input instanceof Request ? input.url : input;
    try {
      const parsed = new URL(raw, window.location.origin);
      return {
        pathname: parsed.pathname,
        fullUrl: parsed.pathname + parsed.search
      };
    } catch {
      return {
        pathname: raw,
        fullUrl: raw
      };
    }
  }

  // Helper to detect if a fetch body is an upload (FormData, Blob, File)
  function isUploadBody(body) {
    return body instanceof FormData || body instanceof Blob || body instanceof File;
  }

  // ----- Logging wrapper ----------------------------------------------------
  function log(...args) {
    if (CONFIG.DEBUG) console.log('[AuthManager]', ...args);
  }

  // ----- Session termination (single source of truth) -----------------------
  // Every "kick the user out" path (401 that fails refresh, /auth/status says
  // unauthenticated, socket says revoked, another tab logged out) funnels
  // through here so we only ever act once and always give the UI a chance to
  // show something (e.g. a blurred overlay) before navigating away.
  function endSession(reason, { alreadyBroadcast = false } = {}) {
    if (sessionEnded) return;
    sessionEnded = true;

    clearTimersOnEnd();

    const queue = pendingRequests.slice();
    pendingRequests = [];
    const err = new Error('Session ended: ' + reason);
    queue.forEach(({ reject }) => reject(err));

    if (!alreadyBroadcast) {
      broadcast('logout', { reason });
    }

    // cancelable: if a listener calls event.preventDefault(), the manager
    // will NOT auto-redirect â€” it assumes the UI is handling navigation
    // itself (e.g. after showing an overlay with a "Login" button).
    const notCancelled = emit('auth:expired', { reason });
    if (notCancelled) {
      window.location.replace(CONFIG.SESSION_EXPIRED_URL);
    }
  }

  function handleRemoteLogout() {
    if (sessionEnded) return;
    endSession('remote-logout', { alreadyBroadcast: true });
  }

  function clearTimersOnEnd() {
    if (backgroundTimerId) {
      clearTimeout(backgroundTimerId);
      backgroundTimerId = null;
    }
    if (warningTimerId) {
      clearTimeout(warningTimerId);
      warningTimerId = null;
    }
  }

  // ----- Core refresh logic ------------------------------------------------
  async function performRefresh() {
    if (isRefreshing && refreshPromise) {
      return refreshPromise;
    }

    isRefreshing = true;
    refreshPromise = (async () => {
      const abortController = new AbortController();
      const timeoutId = setTimeout(() => {
        abortController.abort();
      }, CONFIG.REFRESH_TIMEOUT);

      try {
        const response = await originalFetch(CONFIG.REFRESH_URL, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'x-csrf-token': getCsrfToken(),
            'Content-Type': 'application/json'
          },
          signal: abortController.signal
        });

        clearTimeout(timeoutId);

        if (response.ok) {
          refreshFailureCount = 0;

          // Server may return the new expiry alongside the refresh result.
          let expiresIn = null;
          try {
            const data = await response.clone().json();
            if (data && typeof data.expiresIn === 'number') {
              expiresIn = data.expiresIn;
            } else if (data && data.expiresAt) {
              expiresIn = (new Date(data.expiresAt).getTime() - Date.now()) / 1000;
            }
          } catch (_) { /* body may be empty/non-JSON, that's fine */ }

          if (expiresIn !== null) {
            applyExpiry(expiresIn);
          } else {
            // No expiry info from the server: fall back to the fixed interval.
            scheduleNextBackground(CONFIG.REFRESH_INTERVAL);
          }

          // Retry all queued requests
          const queue = pendingRequests.slice();
          pendingRequests = [];

          const retryPromises = queue.map(async ({ request }) => {
            let reqInput = request.url;        // full URL (including query)
            let reqOptions = request.options;

            if (request.clonedRequest) {
              reqInput = request.clonedRequest;
              reqOptions = undefined;
            } else {
              reqOptions = {
                credentials: 'include',
                ...reqOptions
              };
            }

            return originalFetch(reqInput, reqOptions)
              .then(request.resolve)
              .catch(request.reject);
          });

          // Use allSettled so one failure doesn't stop others from retrying
          await Promise.allSettled(retryPromises);

          // Reconnect Socket.IO if available and disconnected
          if (window.socket && typeof window.socket.connect === 'function' && !window.socket.connected) {
            window.socket.connect();
            log('Socket.IO reconnected after refresh');
          }

          broadcast('refreshed', {});
          emit('auth:refreshed', { expiresIn });

          return true;
        } else {
          if (AUTH_ERROR_STATUSES.has(response.status)) {
            endSession('refresh-' + response.status);
            return false;
          } else {
            const err = new Error('Refresh server error: ' + response.status);
            const queue = pendingRequests.slice();
            pendingRequests = [];
            queue.forEach(({ reject }) => reject(err));
            throw err;
          }
        }
      } catch (error) {
        const queue = pendingRequests.slice();
        pendingRequests = [];
        queue.forEach(({ reject }) => reject(error));
        throw error;
      } finally {
        clearTimeout(timeoutId);
        isRefreshing = false;
        refreshPromise = null;
        lastRefreshAttempt = Date.now();
      }
    })();

    return refreshPromise;
  }

  // ----- Lightweight heartbeat: GET /auth/status -----------------------------
  // Cheaper than hitting /auth/refresh: just asks "am I still valid, and for
  // how long", without side effects. Used for: page-load check, visibility/
  // focus check, bfcache-restore check, and periodic heartbeat.
  async function checkSessionStatus({ source = 'manual' } = {}) {
    if (sessionEnded) return;
    if (isPublicPage() || !isLoggedIn()) return;

    lastStatusCheck = Date.now();
    const abortController = new AbortController();
    const timeoutId = setTimeout(() => abortController.abort(), CONFIG.STATUS_TIMEOUT);

    try {
      const response = await originalFetch(CONFIG.STATUS_URL, {
        method: 'GET',
        credentials: 'include',
        headers: { 'x-csrf-token': getCsrfToken() },
        signal: abortController.signal,
        cache: 'no-store'
      });

      if (!response.ok) {
        // Status endpoint itself errored (5xx, network hiccup) â€” don't treat
        // this as "logged out", just log it and let the next check retry.
        log('Status check failed with', response.status, '(source:', source + ')');
        return;
      }

      const data = await response.json();
      emit('auth:status', { ...data, source });

      if (data.authenticated === false) {
        log('Status reported unauthenticated, attempting refresh before ending session');
        try {
          const refreshed = await refreshAccessToken();
          if (refreshed) return;
        } catch (_) {}
        endSession('status-check-' + source);
        return;
      }

      let expiresIn = null;
      if (typeof data.expiresIn === 'number') {
        expiresIn = data.expiresIn;
      } else if (data.expiresAt) {
        expiresIn = (new Date(data.expiresAt).getTime() - Date.now()) / 1000;
      }
      if (expiresIn !== null) {
        applyExpiry(expiresIn);
      }

      log('Status OK (source:', source + ')', expiresIn !== null ? expiresIn + 's left' : '');
    } catch (error) {
      // Network error / timeout: stay quiet, don't log the user out just
      // because one status ping failed â€” that's what /auth/refresh + the
      // 401 handler is for. This check is advisory/proactive, not the
      // final word on auth state.
      log('Status check error (source:', source + '):', error.message);
    } finally {
      clearTimeout(timeoutId);
    }
  }

  // ----- Expiry-aware scheduling ---------------------------------------------
  function applyExpiry(expiresInSeconds) {
    if (typeof expiresInSeconds !== 'number' || isNaN(expiresInSeconds)) return;

    tokenExpiresAt = Date.now() + expiresInSeconds * 1000;

    // Schedule the refresh itself: fire EXPIRY_BUFFER before real expiry,
    // but never negative/immediate-looping if expiry is already very close.
    const refreshDelay = Math.max(5000, expiresInSeconds * 1000 - CONFIG.EXPIRY_BUFFER);
    scheduleNextBackground(refreshDelay);

    // Schedule the "session expiring soon" warning.
    if (warningTimerId) {
      clearTimeout(warningTimerId);
      warningTimerId = null;
    }
    const warningDelay = expiresInSeconds * 1000 - CONFIG.WARNING_THRESHOLD;
    if (warningDelay > 0) {
      warningTimerId = setTimeout(() => {
        const remainingMs = tokenExpiresAt - Date.now();
        emit('auth:warning', { remainingSeconds: Math.max(0, Math.round(remainingMs / 1000)) });
      }, warningDelay);
    } else if (expiresInSeconds * 1000 <= CONFIG.WARNING_THRESHOLD) {
      // Already inside the warning window â€” fire immediately.
      emit('auth:warning', { remainingSeconds: Math.max(0, Math.round(expiresInSeconds)) });
    }
  }

  // ----- 401 handler â€“ queue request & trigger refresh ---------------------
  function handleUnauthorized(input, options, resolve, reject) {
    let clonedRequest = null;
    const { fullUrl } = getRequestInfo(input);

    if (input instanceof Request) {
      try {
        clonedRequest = input.clone();
      } catch (_) {
        clonedRequest = null;
      }
    }

    const requestEntry = {
      url: fullUrl,
      options: { ...options, credentials: options.credentials || 'include' },
      clonedRequest: clonedRequest,
      resolve,
      reject
    };

    pendingRequests.push({ request: requestEntry });
    log('Request queued:', fullUrl);

    if (!isRefreshing) {
      performRefresh().catch(() => {});
    }
  }

  // ----- Fetch interceptor -------------------------------------------------
  function interceptedFetch(input, options = {}) {
    // ----- Skip non-HTTP URLs (data:, blob:, about:, etc.) -----
    const rawUrl = input instanceof Request ? input.url : input;
    if (typeof rawUrl === 'string') {
      const ignoredSchemes = ['data:', 'blob:', 'about:'];
      if (ignoredSchemes.some(scheme => rawUrl.startsWith(scheme))) {
        return originalFetch(input, options);
      }
      if (BASE_PATH && rawUrl.startsWith('/') && !rawUrl.startsWith('//')) {
        input = withBase(rawUrl);
      }
    }

    // Don't intercept the refresh/status endpoints
    const { pathname } = getRequestInfo(input);
    if (pathname === CONFIG.REFRESH_URL || pathname === CONFIG.STATUS_URL) {
      return originalFetch(input, options);
    }

    const fetchOptions = { ...options };
    // Preserve credentials from Request if present, otherwise default to "include"
    if (!fetchOptions.credentials) {
      fetchOptions.credentials =
        input instanceof Request ? input.credentials : 'include';
    }

    // ----- Automatic upload detection (works for both string+options and Request) -----
    let uploadBody = fetchOptions.body;
    if (!uploadBody && input instanceof Request) {
      uploadBody = input.body;
    }
    const isUpload = isUploadBody(uploadBody);
    if (isUpload) {
      uploadInProgress = true;
    }

    return new Promise((resolve, reject) => {
      originalFetch(input, fetchOptions)
        .then(response => {
          if (AUTH_ERROR_STATUSES.has(response.status)) {
            handleUnauthorized(input, fetchOptions, resolve, reject);
          } else {
            resolve(response);
          }
        })
        .catch(error => {
          reject(error);
        })
        .finally(() => {
          if (isUpload) {
            uploadInProgress = false;
          }
        });
    });
  }

  // ----- Background refresh (chained setTimeout with guaranteed scheduling) --
  async function backgroundRefresh() {
    try {
      // Conditions to skip this particular attempt
      if (!navigator.onLine) return;
      if (document.visibilityState !== 'visible') return;
      if (isPublicPage()) return;
      if (!isLoggedIn()) return;
      if (uploadInProgress) return;
      if (isRefreshing) return;

      if (refreshFailureCount >= CONFIG.MAX_REFRESH_FAILURES) {
        log('Too many refresh failures, backing off until user interaction');
        return;
      }

      log('Background refresh triggered');
      await performRefresh();
    } catch (err) {
      refreshFailureCount++;
      log('Background refresh failed, failure count:', refreshFailureCount);
    } finally {
      // Always schedule the next attempt, regardless of skip conditions or errors.
      // Only fall back to the fixed interval if applyExpiry() hasn't already
      // scheduled something more precise (performRefresh does that on success).
      if (!backgroundTimerId) {
        scheduleNextBackground(CONFIG.REFRESH_INTERVAL);
      }
    }
  }

  function scheduleNextBackground(delay) {
    if (backgroundTimerId) {
      clearTimeout(backgroundTimerId);
      backgroundTimerId = null;
    }
    backgroundTimerId = setTimeout(() => {
      backgroundTimerId = null;
      backgroundRefresh();
    }, delay);
  }

  // ----- Proactive checks: load, visibility, focus, bfcache, network --------
  function maybeCheckNow(source) {
    if (sessionEnded || isPublicPage() || !isLoggedIn()) return;
    const now = Date.now();
    if (now - lastStatusCheck < CONFIG.MIN_FOCUS_CHECK_GAP) return; // debounce
    checkSessionStatus({ source });
  }

  function startProactiveChecks() {
    // 1. Immediate check on page load â€” the single biggest fix for the
    //    "stale dashboard visible after reopening the browser" symptom.
    if (document.visibilityState === 'visible') {
      checkSessionStatus({ source: 'page-load' });
    }

    // 2. Tab becomes visible again (user switched back, or reopened browser
    //    with the tab restored).
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        maybeCheckNow('visibility');
      }
    });

    // 3. Window regains OS-level focus (covers some cases visibilitychange
    //    misses, e.g. multi-monitor / some window managers).
    window.addEventListener('focus', () => {
      maybeCheckNow('focus');
    });

    // 4. bfcache restore / wake from sleep: pageshow fires with
    //    event.persisted === true when the page comes from the
    //    back/forward cache instead of a fresh load.
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) {
        checkSessionStatus({ source: 'bfcache-restore' });
      }
    });

    // 5. Network recovery: re-validate as soon as connectivity returns.
    window.addEventListener('online', () => {
      emit('auth:network', { online: true });
      checkSessionStatus({ source: 'online' });
      if (!isRefreshing && !backgroundTimerId) {
        scheduleNextBackground(5000);
      }
    });
    window.addEventListener('offline', () => {
      emit('auth:network', { online: false });
    });

    const resetFailures = () => {
      if (refreshFailureCount >= CONFIG.MAX_REFRESH_FAILURES) {
        refreshFailureCount = 0;
        log('Refresh failure counter reset by user interaction');
        if (!backgroundTimerId) {
          scheduleNextBackground(5000);
        }
      }
    };
    ['click', 'keydown', 'touchstart'].forEach(event => {
      window.addEventListener(event, resetFailures, { passive: true });
    });
  }

  function startBackgroundRefresh() {
    scheduleNextBackground(CONFIG.REFRESH_INTERVAL);
  }

  // ----- Socket.IO server-initiated logout -----------------------------------
  // If the app has a Socket.IO client on window.socket, listen for a
  // server-pushed "session revoked" event (e.g. owner force-logs-out a user
  // from an admin panel) and end the session immediately, without waiting
  // for any fetch or poll.
  function setupSocketLogoutListener() {
    if (!window.socket || typeof window.socket.on !== 'function') return;
    ['session:revoked', 'auth:logout', 'force-logout'].forEach((eventName) => {
      window.socket.on(eventName, (payload) => {
        log('Socket reported session revoked:', eventName, payload);
        endSession('socket:' + eventName);
      });
    });
  }

  // ----- Cross-tab logout sync (storage fallback) -----------------------------
  function setupCrossTabLogout() {
    window.addEventListener('storage', (e) => {
      if (e.key === CONFIG.LOGOUT_STORAGE_KEY && e.newValue) {
        handleRemoteLogout();
      }
    });
  }

  // ----- Public API ------------------------------------------------------------
  window.AuthManager = {
    /** Force an immediate lightweight session check. */
    checkStatus: () => checkSessionStatus({ source: 'manual' }),
    /** Force an immediate token refresh (e.g. from a "Stay logged in" button). */
    refreshNow: () => performRefresh(),
    /** End the session and redirect, as if the server had rejected a request. */
    logout: (reason = 'manual') => endSession(reason),
    /** Subscribe to auth lifecycle events: auth:status, auth:warning,
     *  auth:expired, auth:refreshed, auth:network */
    on: (eventName, handler) => authEvents.addEventListener(eventName, handler),
    off: (eventName, handler) => authEvents.removeEventListener(eventName, handler),
    /** Read-only snapshot, handy for a countdown widget. */
    getState: () => ({
      tokenExpiresAt,
      isRefreshing,
      refreshFailureCount,
      sessionEnded,
    }),
  };

  // ----- Initialisation ----------------------------------------------------
  function init() {
    window.fetch = interceptedFetch;
    startBackgroundRefresh();
    startProactiveChecks();
    setupCrossTabLogout();
    setupSocketLogoutListener();
    log('Initialized');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();