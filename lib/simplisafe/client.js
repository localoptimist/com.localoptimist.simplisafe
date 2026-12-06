'use strict';

// Port of simplipy/api.py: token exchange and refresh, REST requests with the same
// retry rules (401 → refresh and retry, 409 → base station busy, retry with backoff).

const {
  AUTH_URL_HOSTNAME,
  AUTH_URL_TOKEN,
  API_URL_BASE,
  API_URL_HOSTNAME,
  DEFAULT_CLIENT_ID,
  DEFAULT_REDIRECT_URI,
  DEFAULT_USER_AGENT,
  REQUEST_TIMEOUT_MS,
} = require('./constants');
const {
  InvalidCredentialsError,
  RequestError,
  EndpointUnavailableError,
  SimpliSafeError,
} = require('./errors');

const MAX_TRIES = 4;
const REFRESH_MARGIN_MS = 5 * 60 * 1000; // refresh this long before expiry
const REFRESH_DEBOUNCE_MS = 5 * 1000; // simplipy DEFAULT_TOKEN_EXPIRATION_WINDOW

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function backoffMs(attempt) {
  // 1 s, 2 s, 4 s … plus up to 1 s jitter (simplipy uses backoff.expo + random_jitter)
  return 1000 * 2 ** (attempt - 1) + Math.floor(Math.random() * 1000);
}

async function readBody(res) {
  const text = await res.text();
  if (!text) return {};
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    return { type: 'DataParsingError' };
  }
  // SimpliSafe sometimes returns a JSON string such as "Unauthorized".
  if (typeof data === 'string') return { error: data };
  return data;
}

class SimpliSafeClient {
  /**
   * @param {object} opts
   * @param {object} [opts.tokens] { accessToken, refreshToken, accessTokenExpiresAt }
   * @param {number} [opts.userId]
   * @param {(tokens: object) => Promise<void>|void} [opts.onTokens] called after tokens change
   * @param {(msg: string) => void} [opts.log] debug logger; never receives secrets
   */
  constructor({ tokens = {}, userId = null, onTokens = null, log = () => {} } = {}) {
    this.accessToken = tokens.accessToken || null;
    this.refreshToken = tokens.refreshToken || null;
    this.accessTokenExpiresAt = tokens.accessTokenExpiresAt || 0;
    this.userId = userId;
    this._onTokens = onTokens;
    this._log = log;
    this._refreshing = null;
    this._lastRefreshAt = 0;
    this._sleep = sleep;
  }

  /** True when the access token is missing or expires within the margin. */
  get accessTokenStale() {
    return !this.accessToken || Date.now() >= this.accessTokenExpiresAt - REFRESH_MARGIN_MS;
  }

  get tokens() {
    return {
      accessToken: this.accessToken,
      refreshToken: this.refreshToken,
      accessTokenExpiresAt: this.accessTokenExpiresAt,
    };
  }

  async _saveTokenResponse(data) {
    if (!data || !data.access_token) {
      throw new RequestError('SimpliSafe returned no access token');
    }
    this.accessToken = data.access_token;
    this.lastRefreshRotated = Boolean(data.refresh_token && data.refresh_token !== this.refreshToken);
    if (data.refresh_token) this.refreshToken = data.refresh_token;
    this._lastRefreshAt = Date.now();
    const expiresIn = Number(data.expires_in) || 3600;
    this.accessTokenExpiresAt = Date.now() + expiresIn * 1000;
    if (this._onTokens) await this._onTokens(this.tokens);
  }

  async _tokenRequest(body, label) {
    let res;
    try {
      res = await fetch(AUTH_URL_TOKEN, {
        method: 'POST',
        headers: {
          Host: AUTH_URL_HOSTNAME,
          'Content-Type': 'application/json; charset=utf-8',
          'User-Agent': DEFAULT_USER_AGENT,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      throw new RequestError(`Could not reach SimpliSafe (${err.name})`);
    }
    const data = await readBody(res);
    const errCode = typeof data.error === 'string' ? data.error : undefined;
    this._log(`POST oauth/token (${label}) → ${res.status}${errCode ? ` ${errCode}` : ''}`);

    if (res.status === 401 || res.status === 403 || errCode === 'invalid_grant') {
      throw new InvalidCredentialsError(`SimpliSafe rejected the ${label}`, { status: res.status, code: errCode });
    }
    if (!res.ok) {
      throw new RequestError(`SimpliSafe login failed (HTTP ${res.status})`, { status: res.status, code: errCode });
    }
    return data;
  }

  /** Exchange a pasted authorization code (+ its verifier) for tokens. */
  async loginWithAuthCode(authCode, codeVerifier) {
    const data = await this._tokenRequest({
      grant_type: 'authorization_code',
      client_id: DEFAULT_CLIENT_ID,
      code_verifier: codeVerifier,
      code: authCode,
      redirect_uri: DEFAULT_REDIRECT_URI,
    }, 'authorization code');
    await this._saveTokenResponse(data);
    await this.authCheck();
  }

  /**
   * Get a new access token using the refresh token. Concurrent callers share one
   * refresh; pass { force: false } to skip if a refresh happened in the last 5 s.
   */
  async refreshAccessToken({ force = true } = {}) {
    if (this._refreshing) return this._refreshing;
    if (!force && Date.now() - this._lastRefreshAt < REFRESH_DEBOUNCE_MS) return undefined;
    if (!this.refreshToken) throw new InvalidCredentialsError('No stored SimpliSafe login');

    this._refreshing = (async () => {
      const data = await this._tokenRequest({
        grant_type: 'refresh_token',
        client_id: DEFAULT_CLIENT_ID,
        refresh_token: this.refreshToken,
      }, 'refresh token');
      await this._saveTokenResponse(data);
    })();
    try {
      return await this._refreshing;
    } finally {
      this._refreshing = null;
    }
  }

  /** A usable access token, refreshed first if it is about to expire. */
  async getValidAccessToken() {
    if (this.accessTokenStale) await this.refreshAccessToken({ force: false });
    return this.accessToken;
  }

  /**
   * REST call with simplipy's retry rules. Refreshes the access token first when it
   * is about to expire. 401 → refresh and retry; 409 and 5xx/network → back off and
   * retry; other 4xx fail at once. Up to 4 tries.
   */
  async request(method, endpoint, opts = {}) {
    if (this.accessTokenStale) await this.refreshAccessToken({ force: false });

    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this._requestOnce(method, endpoint, opts);
      } catch (err) {
        const status = err.status;
        const retriable = status === 401 || status === 409
          || (err instanceof RequestError && (status === undefined || status >= 500));
        if (!retriable || attempt >= MAX_TRIES) {
          if (status === 401) {
            throw new RequestError('SimpliSafe keeps rejecting the access token', { status });
          }
          throw err;
        }
        if (status === 401) {
          this._log('401 from SimpliSafe, refreshing access token');
          await this.refreshAccessToken({ force: false });
        } else {
          await this._sleep(backoffMs(attempt));
        }
      }
    }
  }

  async _requestOnce(method, endpoint, { query, body } = {}) {
    const url = new URL(`${API_URL_BASE}/${endpoint}`);
    if (query) {
      for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v));
    }
    let res;
    try {
      res = await fetch(url, {
        method: method.toUpperCase(),
        headers: {
          Host: API_URL_HOSTNAME,
          'Content-Type': 'application/json; charset=utf-8',
          'User-Agent': DEFAULT_USER_AGENT,
          ...(this.accessToken ? { Authorization: `Bearer ${this.accessToken}` } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      throw new RequestError(`Could not reach SimpliSafe (${err.name})`);
    }
    const data = await readBody(res);
    this._log(`${method.toUpperCase()} ${endpoint.replace(/\d{3,}/g, '…')} → ${res.status}`);

    if (data && data.type === 'NoRemoteManagement') {
      throw new EndpointUnavailableError('Your SimpliSafe plan does not allow remote control', { status: res.status });
    }
    if (!res.ok) {
      throw new RequestError(`SimpliSafe request failed (HTTP ${res.status})`, { status: res.status });
    }
    return data;
  }

  async authCheck() {
    const data = await this._requestOnce('get', 'api/authCheck');
    if (!data || data.userId == null) throw new SimpliSafeError('SimpliSafe did not return a user ID');
    this.userId = data.userId;
    return this.userId;
  }

  /** Raw active subscriptions for this user. */
  async getSubscriptions() {
    if (this.userId == null) await this.authCheck();
    const data = await this.request('get', `users/${this.userId}/subscriptions`, { query: { activeOnly: 'true' } });
    return Array.isArray(data.subscriptions) ? data.subscriptions : [];
  }

  /**
   * Systems that have a base station, simplified.
   * Mirrors the filter in simplipy API.async_get_systems().
   */
  async getSystems() {
    const subs = await this.getSubscriptions();
    return subs
      .filter((s) => s.status && s.status.hasBaseStation && s.location && s.location.system)
      .map((s) => ({
        sid: s.sid,
        version: s.location.system.version,
        address: s.location.street1 || null,
        serial: s.location.system.serial || null,
        alarmState: s.location.system.alarmState || null,
        isAlarming: Boolean(s.location.system.isAlarming),
      }));
  }

  /**
   * Arm/disarm. state is 'off' | 'home' | 'away'.
   * v3: POST ss3/subscriptions/{sid}/state/{state}   (simplipy system/v3.py)
   * v2: POST subscriptions/{sid}/state?state={state}  (simplipy system/v2.py, untested)
   * @returns {{ state: string|null, exitDelay: number|null }}
   */
  async setState(sid, state, version = 3) {
    if (!['off', 'home', 'away'].includes(state)) throw new Error(`Unknown state ${state}`);
    const data = Number(version) === 2
      ? await this.request('post', `subscriptions/${sid}/state`, { query: { state } })
      : await this.request('post', `ss3/subscriptions/${sid}/state/${state}`);
    if (data && data.success === false) {
      throw new RequestError(`SimpliSafe refused: ${data.reason || 'no reason given'}`);
    }
    return {
      state: (data && (data.state || data.requestedState)) || null,
      exitDelay: data && Number.isFinite(data.exitDelay) ? data.exitDelay : null,
    };
  }

  /** One system by subscription ID, or null if it's no longer on the account. */
  async getSystem(sid) {
    const systems = await this.getSystems();
    return systems.find((s) => String(s.sid) === String(sid)) || null;
  }
}

module.exports = { SimpliSafeClient, REFRESH_MARGIN_MS };
