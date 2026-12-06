'use strict';

const test = require('node:test');
const assert = require('node:assert');
const auth = require('../lib/simplisafe/auth');
const { InvalidAuthCodeError } = require('../lib/simplisafe/errors');

const CODE = 'A'.repeat(20) + 'b'.repeat(20) + '-_123'; // 45 chars

test('code challenge matches RFC 7636 appendix B vector', () => {
  assert.strictEqual(
    auth.getCodeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),
    'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
  );
});

test('code verifier is alphanumeric only', () => {
  for (let i = 0; i < 50; i += 1) {
    assert.match(auth.generateCodeVerifier(), /^[A-Za-z0-9]{40,}$/);
  }
});

test('auth URL has the simplipy parameters', () => {
  const url = new URL(auth.getAuthUrl('challenge123', { deviceId: 'abc-def' }));
  assert.strictEqual(url.origin + url.pathname, 'https://auth.simplisafe.com/authorize');
  assert.strictEqual(url.searchParams.get('client_id'), '42aBZ5lYrVW12jfOuu3CQROitwxg9sN5');
  assert.strictEqual(url.searchParams.get('code_challenge'), 'challenge123');
  assert.strictEqual(url.searchParams.get('code_challenge_method'), 'S256');
  assert.strictEqual(url.searchParams.get('response_type'), 'code');
  assert.strictEqual(url.searchParams.get('device_id'), 'ABC-DEF');
  assert.strictEqual(
    url.searchParams.get('redirect_uri'),
    'com.simplisafe.mobile://auth.simplisafe.com/ios/com.simplisafe.mobile/callback',
  );
});

test('createLoginSession pairs a verifier with its challenge', () => {
  const { codeVerifier, authUrl } = auth.createLoginSession();
  const url = new URL(authUrl);
  assert.strictEqual(url.searchParams.get('code_challenge'), auth.getCodeChallenge(codeVerifier));
});

test('parseAuthCode accepts the usual paste formats', () => {
  assert.strictEqual(auth.parseAuthCode(CODE), CODE);
  assert.strictEqual(auth.parseAuthCode(`  ${CODE}\n`), CODE);
  assert.strictEqual(auth.parseAuthCode(`=${CODE}`), CODE);
  assert.strictEqual(auth.parseAuthCode(`code=${CODE}`), CODE);
  assert.strictEqual(auth.parseAuthCode(`"${CODE}"`), CODE);
  assert.strictEqual(
    auth.parseAuthCode(`com.simplisafe.mobile://auth.simplisafe.com/ios/com.simplisafe.mobile/callback?code=${CODE}`),
    CODE,
  );
  assert.strictEqual(
    auth.parseAuthCode(`Failed to launch 'com.simplisafe.mobile://auth.simplisafe.com/ios/com.simplisafe.mobile/callback?code=${CODE}&state=x' because the scheme does not have a registered handler.`),
    CODE,
  );
});

test('parseAuthCode rejects empty and wrong-length input', () => {
  assert.throws(() => auth.parseAuthCode(''), InvalidAuthCodeError);
  assert.throws(() => auth.parseAuthCode('tooshort'), /45 characters/);
  assert.throws(() => auth.parseAuthCode(`${CODE}x`), /45 characters/);
});
