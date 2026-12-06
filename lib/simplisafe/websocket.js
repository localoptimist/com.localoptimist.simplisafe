'use strict';

// Port of simplipy/websocket.py plus HA's reconnect loop (simplisafe/__init__.py),
// with two changes: reconnect forever (polling covers gaps) and cap the delay at 5 min.

const EventEmitter = require('events');
const {
  WEBSOCKET_SERVER_URL,
  DEFAULT_USER_AGENT,
  EVENT_TYPES,
  WEBSOCKET_PING_MS,
  WEBSOCKET_WATCHDOG_MS,
  WEBSOCKET_RETRY_BASE_MS,
  WEBSOCKET_RETRY_MAX_MS,
} = require('./constants');
const { InvalidCredentialsError } = require('./errors');

/** Parse the data of a com.simplisafe.event.standard message (websocket_event_from_payload). */
function parseEvent(data) {
  const cid = Number(data.eventCid);
  return {
    cid,
    eventType: EVENT_TYPES[cid] || null,
    sid: data.sid != null ? String(data.sid) : null,
    info: data.info || '',
    changedBy: data.pinName || null,
    sensorName: data.sensorName || null,
    sensorType: data.sensorType != null ? data.sensorType : null,
    timestamp: data.eventTimestamp ? new Date(data.eventTimestamp * 1000) : new Date(),
  };
}

function identifyMessage(accessToken, userId) {
  const now = new Date();
  return {
    datacontenttype: 'application/json',
    type: 'com.simplisafe.connection.identify',
    time: now.toISOString(),
    id: `ts:${now.getTime()}`,
    specversion: '1.0',
    source: DEFAULT_USER_AGENT,
    data: {
      auth: { schema: 'bearer', token: accessToken },
      join: [`uid:${userId}`],
    },
  };
}

function retryDelayMs(failures) {
  return Math.min(WEBSOCKET_RETRY_BASE_MS * 2 ** Math.max(0, failures - 1), WEBSOCKET_RETRY_MAX_MS);
}

/**
 * Events: 'connected', 'disconnected', 'event' (parsed event), 'auth_error' (login dead).
 */
class SimpliSafeWebsocket extends EventEmitter {
  /**
   * @param {object} opts
   * @param {() => Promise<string>} opts.getAccessToken returns a valid access token (may refresh)
   * @param {() => number|string} opts.getUserId
   * @param {(msg: string) => void} [opts.log] never receives secrets
   * @param {object} [opts.timers] { setTimeout, clearTimeout, setInterval, clearInterval }
   * @param {Function} [opts.WebSocket] constructor, defaults to the `ws` package
   */
  constructor({ getAccessToken, getUserId, log = () => {}, timers, WebSocket } = {}) {
    super();
    this._getAccessToken = getAccessToken;
    this._getUserId = getUserId;
    this._log = log;
    this._timers = timers || {
      setTimeout, clearTimeout, setInterval, clearInterval,
    };
    // eslint-disable-next-line global-require
    this._WebSocket = WebSocket || require('ws');
    this._ws = null;
    this._stopped = true;
    this._connecting = false;
    this._failures = 0;
    this._gotMessage = false;
    this._pingTimer = null;
    this._watchdogTimer = null;
    this._retryTimer = null;
  }

  get connected() {
    return Boolean(this._ws && this._ws.readyState === 1);
  }

  get connecting() {
    return this._connecting;
  }

  start() {
    if (!this._stopped) return;
    this._stopped = false;
    this._failures = 0;
    this._connect();
  }

  stop() {
    this._stopped = true;
    this._clearRetry();
    this._teardown();
  }

  /** Drop the current socket and connect again now (e.g. after a token refresh). */
  reconnectNow(reason) {
    if (this._stopped || this._connecting) return;
    this._log(`Websocket reconnecting (${reason})`);
    this._clearRetry();
    this._teardown();
    this._failures = 0;
    this._connect();
  }

  async _connect() {
    if (this._stopped || this._connecting) return;
    this._connecting = true;
    let token;
    try {
      token = await this._getAccessToken();
    } catch (err) {
      this._connecting = false;
      if (err instanceof InvalidCredentialsError) {
        this.stop();
        this.emit('auth_error', err);
        return;
      }
      this._log(`Websocket could not get a token: ${err.name}`);
      this._scheduleReconnect();
      return;
    }
    if (this._stopped) {
      this._connecting = false;
      return;
    }

    const ws = new this._WebSocket(WEBSOCKET_SERVER_URL, { headers: { 'User-Agent': DEFAULT_USER_AGENT } });
    this._ws = ws;
    this._gotMessage = false;

    ws.on('open', () => {
      if (ws !== this._ws) return;
      this._connecting = false;
      ws.send(JSON.stringify(identifyMessage(token, this._getUserId())));
      token = null;
      this._pingTimer = this._timers.setInterval(() => {
        try { ws.ping(); } catch (err) { /* close handler deals with it */ }
      }, WEBSOCKET_PING_MS);
      this._armWatchdog();
      this._log('Websocket connected');
      this.emit('connected');
    });

    ws.on('message', (raw) => {
      if (ws !== this._ws) return;
      this._armWatchdog();
      if (!this._gotMessage) {
        this._gotMessage = true;
        this._failures = 0; // a working connection resets the backoff
      }
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch (err) {
        this._log('Websocket sent invalid JSON; ignoring');
        return;
      }
      if (msg && msg.type === 'com.simplisafe.event.standard' && msg.data) {
        this.emit('event', parseEvent(msg.data));
      } else if (msg && msg.type) {
        this._log(`Websocket message ${msg.type}`);
      }
    });

    ws.on('pong', () => {
      if (ws === this._ws) this._armWatchdog();
    });

    ws.on('error', (err) => {
      if (ws !== this._ws) return;
      this._log(`Websocket error: ${err.code || err.name}`);
    });

    ws.on('close', (code) => {
      if (ws !== this._ws) return;
      this._connecting = false;
      this._log(`Websocket closed (${code})`);
      this._teardown();
      this.emit('disconnected');
      this._scheduleReconnect();
    });
  }

  _armWatchdog() {
    if (this._watchdogTimer) this._timers.clearTimeout(this._watchdogTimer);
    this._watchdogTimer = this._timers.setTimeout(() => {
      this._watchdogTimer = null;
      this.reconnectNow('no messages for 5 minutes');
    }, WEBSOCKET_WATCHDOG_MS);
  }

  _scheduleReconnect() {
    if (this._stopped || this._retryTimer) return;
    this._failures += 1;
    const delay = retryDelayMs(this._failures);
    this._log(`Websocket retry ${this._failures} in ${Math.round(delay / 1000)} s`);
    this._retryTimer = this._timers.setTimeout(() => {
      this._retryTimer = null;
      this._connect();
    }, delay);
  }

  _clearRetry() {
    if (this._retryTimer) this._timers.clearTimeout(this._retryTimer);
    this._retryTimer = null;
  }

  _teardown() {
    if (this._pingTimer) this._timers.clearInterval(this._pingTimer);
    if (this._watchdogTimer) this._timers.clearTimeout(this._watchdogTimer);
    this._pingTimer = null;
    this._watchdogTimer = null;
    const ws = this._ws;
    this._ws = null;
    this._connecting = false;
    if (ws) {
      ws.removeAllListeners('message');
      ws.on('error', () => {});
      try { ws.terminate(); } catch (err) { /* already closed */ }
    }
  }
}

module.exports = {
  SimpliSafeWebsocket, parseEvent, identifyMessage, retryDelayMs,
};
