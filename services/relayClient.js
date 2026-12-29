// services/relayClient.js
// Resilient WebSocket Reverse Relay Client compatible with ludus-relay
const http = require('http');
const WebSocket = require('ws');

const CHUNK_SIZE = 32 * 1024; // 32KB base64 chunks
const BACKOFF_STEPS_MS = [1000, 2000, 5000, 15000];
const HEARTBEAT_INTERVAL_MS = 20000;

class RelayClient {
  constructor() {
    this.ws = null;
    this.started = false;
    this.stopping = false;
    this.reconnectAttempt = 0;
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
    this.isAlive = false;
    this.state = {
      enabled: false,
      connected: false,
      status: 'disabled',
      relayUrl: '',
      mount: '/',
      serverName: '',
      localPort: 3227,
      lastConnectedAt: null,
      lastDisconnectedAt: null,
      lastError: null,
      reconnectAttempts: 0,
      requestsForwarded: 0,
      bytesSent: 0,
      lastPongAt: null,
    };
  }

  getConfig() {
    const enabled = String(process.env.RELAY_ENABLED || 'false').toLowerCase() === 'true';
    const relayUrl = (process.env.RELAY_WS_URL || process.env.RELAY_URL || 'ws://144.217.64.5:9339/_relay/connect').trim();
    const secret = (process.env.RELAY_SECRET || '').trim();
    const rawMount = (process.env.RELAY_MOUNT || process.env.RELAY_MOUNT_PATH || '/').trim();
    const mount = '/' + rawMount.replace(/^\/+|\/+$/g, '');
    const normalizedMount = mount === '/' ? '/' : mount;
    const serverName = (process.env.SERVER_NAME || 'Castle Hunt').trim();
    const localPort = parseInt(process.env.LOCAL_PORT || process.env.PORT || '3227', 10) || 3227;
    return { enabled, relayUrl, secret, mount: normalizedMount, serverName, localPort };
  }

  start() {
    const cfg = this.getConfig();
    this.state.enabled = cfg.enabled;
    this.state.relayUrl = cfg.relayUrl;
    this.state.mount = cfg.mount;
    this.state.serverName = cfg.serverName;
    this.state.localPort = cfg.localPort;

    if (!cfg.enabled) {
      this.state.status = 'disabled';
      console.log('[Relay] Disabled (RELAY_ENABLED != true)');
      return;
    }
    if (this.started) return;
    this.started = true;
    this.stopping = false;
    this.connect();
  }

  stop() {
    this.stopping = true;
    this.started = false;
    clearTimeout(this.reconnectTimer);
    clearInterval(this.heartbeatTimer);
    if (this.ws) {
      try {
        this.ws.close(1000, 'Server shutting down');
      } catch (_) {}
      this.ws = null;
    }
    this.state.connected = false;
    this.state.status = 'stopped';
  }

  connect() {
    if (this.stopping) return;
    const cfg = this.getConfig();
    this.state.relayUrl = cfg.relayUrl;
    this.state.mount = cfg.mount;
    this.state.serverName = cfg.serverName;
    this.state.localPort = cfg.localPort;
    this.state.status = 'connecting';

    clearInterval(this.heartbeatTimer);

    const headers = {
      'X-Relay-Mount': cfg.mount,
      'X-Relay-Name': cfg.serverName,
    };
    if (cfg.secret) {
      headers['X-Relay-Secret'] = cfg.secret;
    }

    let ws;
    try {
      ws = new WebSocket(cfg.relayUrl, {
        headers,
        perMessageDeflate: false,
      });
    } catch (err) {
      this.state.lastError = err.message;
      this.state.status = 'error';
      console.error(`[Relay] Failed to initialize WebSocket: ${err.message}`);
      this.scheduleReconnect();
      return;
    }

    this.ws = ws;

    ws.on('open', () => {
      this.reconnectAttempt = 0;
      this.isAlive = true;
      this.state.connected = true;
      this.state.status = 'connected';
      this.state.lastConnectedAt = new Date().toISOString();
      this.state.lastError = null;
      console.log(`[Relay] ✅ Connected to ${cfg.relayUrl} as "${cfg.serverName}" on mount "${cfg.mount}" -> 127.0.0.1:${cfg.localPort}`);

      this.heartbeatTimer = setInterval(() => {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        if (!this.isAlive) {
          console.warn('[Relay] Heartbeat timeout (missed pong). Reconnecting...');
          try {
            this.ws.terminate();
          } catch (_) {}
          return;
        }
        this.isAlive = false;
        try {
          this.ws.ping();
        } catch (_) {}
      }, HEARTBEAT_INTERVAL_MS);
    });

    ws.on('pong', () => {
      this.isAlive = true;
      this.state.lastPongAt = new Date().toISOString();
    });

    ws.on('message', (raw) => {
      let frame;
      try {
        frame = JSON.parse(raw.toString());
      } catch (_) {
        return;
      }
      if (frame && frame.type === 'req') {
        this.forwardRequest(ws, frame, cfg.localPort);
      }
    });

    ws.on('unexpected-response', (_req, res) => {
      const code = res ? res.statusCode : 'unknown';
      this.state.lastError = `Unexpected HTTP response ${code}`;
      console.warn(`[Relay] Handshake rejected (HTTP ${code})`);
    });

    ws.on('error', (err) => {
      this.state.lastError = err.message;
      console.warn(`[Relay] Socket error: ${err.message}`);
    });

    ws.on('close', (code, reasonBuf) => {
      clearInterval(this.heartbeatTimer);
      const reason = reasonBuf ? reasonBuf.toString() : '';
      this.state.connected = false;
      this.state.lastDisconnectedAt = new Date().toISOString();
      if (!this.stopping) {
        this.state.status = 'reconnecting';
        console.warn(`[Relay] Disconnected (code=${code}${reason ? `, reason=${reason}` : ''})`);
        this.scheduleReconnect();
      }
    });
  }

  scheduleReconnect() {
    if (this.stopping) return;
    clearTimeout(this.reconnectTimer);
    const idx = Math.min(this.reconnectAttempt, BACKOFF_STEPS_MS.length - 1);
    const delay = BACKOFF_STEPS_MS[idx];
    this.reconnectAttempt += 1;
    this.state.reconnectAttempts += 1;
    console.log(`[Relay] Reconnecting in ${delay / 1000}s (attempt #${this.reconnectAttempt})...`);
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }

  safeSend(ws, obj) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(obj));
      return true;
    } catch (_) {
      return false;
    }
  }

  forwardRequest(ws, frame, localPort) {
    const rid = String(frame.id || '');
    const method = String(frame.method || 'GET').toUpperCase();
    const reqPath = String(frame.path || '/');
    const query = frame.query ? `?${frame.query}` : '';
    const targetPath = `${reqPath}${query}`;

    const reqHeaders = {};
    for (const [k, v] of Object.entries(frame.headers || {})) {
      const lower = k.toLowerCase();
      if (['host', 'connection', 'content-length', 'transfer-encoding'].includes(lower)) continue;
      reqHeaders[k] = v;
    }

    const bodyBuf = frame.body_b64 ? Buffer.from(frame.body_b64, 'base64') : null;
    if (bodyBuf && bodyBuf.length > 0) {
      reqHeaders['content-length'] = String(bodyBuf.length);
    }

    this.state.requestsForwarded += 1;

    const upstream = http.request(
      {
        host: '127.0.0.1',
        port: localPort,
        path: targetPath,
        method,
        headers: reqHeaders,
        timeout: 30000,
      },
      (resp) => {
        this.safeSend(ws, {
          type: 'resp_start',
          id: rid,
          status: resp.statusCode || 200,
          headers: resp.headers || {},
        });

        resp.on('data', (chunk) => {
          for (let offset = 0; offset < chunk.length; offset += CHUNK_SIZE) {
            const slice = chunk.subarray(offset, offset + CHUNK_SIZE);
            this.state.bytesSent += slice.length;
            this.safeSend(ws, {
              type: 'resp_chunk',
              id: rid,
              b64: slice.toString('base64'),
            });
          }
        });

        resp.on('end', () => {
          this.safeSend(ws, { type: 'resp_end', id: rid });
        });

        resp.on('error', (err) => {
          this.safeSend(ws, { type: 'resp_err', id: rid, error: err.message });
        });
      }
    );

    upstream.on('timeout', () => {
      upstream.destroy(new Error('Local upstream request timed out'));
    });

    upstream.on('error', (err) => {
      this.safeSend(ws, {
        type: 'resp_err',
        id: rid,
        error: err.message || 'Upstream connection failed',
      });
    });

    if (bodyBuf && bodyBuf.length > 0) {
      upstream.write(bodyBuf);
    }
    upstream.end();
  }

  getStatus() {
    const cfg = this.getConfig();
    return {
      ...this.state,
      enabled: cfg.enabled,
      relayUrl: cfg.relayUrl,
      mount: cfg.mount,
      serverName: cfg.serverName,
      localPort: cfg.localPort,
      uptimeSec: this.state.lastConnectedAt && this.state.connected
        ? Math.max(0, Math.floor((Date.now() - Date.parse(this.state.lastConnectedAt)) / 1000))
        : 0,
    };
  }
}

module.exports = new RelayClient();
