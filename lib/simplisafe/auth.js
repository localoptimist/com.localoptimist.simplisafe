'use strict';

// Port of simplipy/util/auth.py plus the code clean-up from HA's config_flow.py.

const crypto = require('crypto');
const {
  AUTH_URL_LOGIN,
  DEFAULT_AUDIENCE,
  DEFAULT_AUTH0_CLIENT,
  DEFAULT_CLIENT_ID,
  DEFAULT_REDIRECT_URI,
  DEFAULT_SCOPE,
  AUTH_CODE_LENGTH,
} = require('./constants');
const { InvalidAuthCodeError } = require('./errors');

function base64url(buffer) {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
}

/** Random PKCE code verifier: base64url of 40 random bytes, non-alphanumerics removed. */
function generateCodeVerifier() {
  return base64url(crypto.randomBytes(40)).replace(/[^a-zA-Z0-9]+/g, '');
}

/** S256 code challenge for a verifier, without padding. */
function getCodeChallenge(codeVerifier) {
  const digest = crypto.createHash('sha256').update(codeVerifier, 'utf8').digest();
  return base64url(digest).replace(/=/g, '');
}

/** The SimpliSafe login URL the user opens in a browser. */
function getAuthUrl(codeChallenge, { deviceId } = {}) {
  const params = new URLSearchParams({
    audience: DEFAULT_AUDIENCE,
    auth0Client: DEFAULT_AUTH0_CLIENT,
    client_id: DEFAULT_CLIENT_ID,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    device: 'iPhone',
    device_id: (deviceId || crypto.randomUUID()).toUpperCase(),
    redirect_uri: DEFAULT_REDIRECT_URI,
    response_type: 'code',
    scope: DEFAULT_SCOPE,
  });
  return `${AUTH_URL_LOGIN}?${params.toString()}`;
}

/** A fresh verifier + login URL pair. Keep the verifier for the code exchange. */
function createLoginSession() {
  const codeVerifier = generateCodeVerifier();
  return { codeVerifier, authUrl: getAuthUrl(getCodeChallenge(codeVerifier)) };
}

/**
 * Turn whatever the user pasted into a bare authorization code.
 * Accepts the bare code, "=code", "code=…", or the whole com.simplisafe.mobile:// URL
 * (optionally surrounded by quotes or a browser error message).
 */
function parseAuthCode(input) {
  let value = String(input || '').trim();
  if (!value) {
    throw new InvalidAuthCodeError('Paste the authorization code first.', { code: 'empty' });
  }

  const match = value.match(/[?&]code=([^&\s"'#]+)/) || value.match(/^code=([^&\s"'#]+)/);
  if (match) {
    [, value] = match;
  } else {
    value = value.replace(/^["']+|["']+$/g, '');
    if (value.startsWith('=')) value = value.slice(1);
  }

  try {
    value = decodeURIComponent(value);
  } catch (err) {
    // leave as-is
  }

  if (value.length !== AUTH_CODE_LENGTH) {
    throw new InvalidAuthCodeError(
      `SimpliSafe authorization codes are ${AUTH_CODE_LENGTH} characters long. `
      + `What you pasted is ${value.length}. Copy only the part after "code=".`,
      { code: 'invalid_length' },
    );
  }
  return value;
}

module.exports = {
  generateCodeVerifier,
  getCodeChallenge,
  getAuthUrl,
  createLoginSession,
  parseAuthCode,
};
