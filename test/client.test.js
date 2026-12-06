'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { SimpliSafeClient } = require('../lib/simplisafe/client');
const { InvalidCredentialsError, RequestError } = require('../lib/simplisafe/errors');

function mockFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    const call = { url: String(url), method: opts.method, body: opts.body ? JSON.parse(opts.body) : null };
    calls.push(call);
    const [status, body] = await handler(call, calls);
    return { status, ok: status < 300, text: async () => JSON.stringify(body) };
  };
  return calls;
}

const fresh = () => ({ accessToken: 'A1', refreshToken: 'R1', accessTokenExpiresAt: Date.now() + 3600e3 });
const tokenOk = (n) => [200, { access_token: `A${n}`, refresh_token: `R${n}`, expires_in: 3600 }];

function makeClient(tokens = fresh()) {
  const saved = [];
  const client = new SimpliSafeClient({ tokens, userId: 1, onTokens: (t) => saved.push(t) });
  client._sleep = async () => {};
  return { client, saved };
}

test('refreshes before a request when the token is about to expire', async () => {
  const calls = mockFetch((c) => (c.url.endsWith('/oauth/token') ? tokenOk(2) : [200, { userId: 1 }]));
  const { client, saved } = makeClient({ ...fresh(), accessTokenExpiresAt: Date.now() + 60e3 });
  await client.request('get', 'api/authCheck');
  assert.strictEqual(calls[0].body.grant_type, 'refresh_token');
  assert.strictEqual(saved.length, 1);
  assert.strictEqual(saved[0].refreshToken, 'R2');
  assert.strictEqual(client.lastRefreshRotated, true);
});

test('401 → refresh once → retry succeeds', async () => {
  let n = 0;
  const calls = mockFetch((c) => {
    if (c.url.endsWith('/oauth/token')) return tokenOk(2);
    n += 1;
    return n === 1 ? [401, 'Unauthorized'] : [200, { ok: true }];
  });
  const { client } = makeClient();
  assert.deepStrictEqual(await client.request('get', 'x'), { ok: true });
  assert.strictEqual(calls.filter((c) => c.url.endsWith('/oauth/token')).length, 1);
  assert.strictEqual(client.accessToken, 'A2');
});

test('dead refresh token → InvalidCredentialsError', async () => {
  mockFetch((c) => (c.url.endsWith('/oauth/token')
    ? [403, { error: 'invalid_grant', error_description: 'Unknown or invalid refresh token.' }]
    : [401, 'Unauthorized']));
  const { client } = makeClient();
  await assert.rejects(client.request('get', 'x'), InvalidCredentialsError);
});

test('409 is retried, then gives up after 4 tries', async () => {
  const calls = mockFetch(() => [409, {}]);
  const { client } = makeClient();
  await assert.rejects(client.request('get', 'x'), RequestError);
  assert.strictEqual(calls.length, 4);
});

test('other 4xx fail at once', async () => {
  const calls = mockFetch(() => [404, {}]);
  const { client } = makeClient();
  await assert.rejects(client.request('get', 'x'), RequestError);
  assert.strictEqual(calls.length, 1);
});

test('concurrent refreshes share one token request', async () => {
  const calls = mockFetch(() => tokenOk(2));
  const { client } = makeClient();
  await Promise.all([client.refreshAccessToken(), client.refreshAccessToken(), client.refreshAccessToken()]);
  assert.strictEqual(calls.length, 1);
});

test('getSystem picks the right subscription', async () => {
  mockFetch(() => [200, {
    subscriptions: [
      { sid: 1, status: { hasBaseStation: false }, location: { system: { version: 3 } } },
      { sid: 2, status: { hasBaseStation: true }, location: { street1: 'Main', system: { version: 3, alarmState: 'HOME', isAlarming: false } } },
    ],
  }]);
  const { client } = makeClient();
  const system = await client.getSystem('2');
  assert.strictEqual(system.alarmState, 'HOME');
  assert.strictEqual(await client.getSystem(1), null);
});

test('setState uses the v3 and v2 endpoints', async () => {
  const calls = mockFetch(() => [200, { success: true, state: 'HOME', exitDelay: 0 }]);
  const { client } = makeClient();
  assert.deepStrictEqual(await client.setState(5, 'home'), { state: 'HOME', exitDelay: 0 });
  await client.setState(5, 'away', 2);
  assert.strictEqual(calls[0].method, 'POST');
  assert.ok(calls[0].url.endsWith('/v1/ss3/subscriptions/5/state/home'));
  assert.ok(calls[1].url.endsWith('/v1/subscriptions/5/state?state=away'));
});

test('setState surfaces NoRemoteManagement and success:false', async () => {
  const { EndpointUnavailableError } = require('../lib/simplisafe/errors');
  mockFetch(() => [403, { type: 'NoRemoteManagement', message: 'nope' }]);
  const { client } = makeClient();
  await assert.rejects(client.setState(5, 'off'), EndpointUnavailableError);
  mockFetch(() => [200, { success: false, reason: 'Sensor open' }]);
  await assert.rejects(client.setState(5, 'off'), /Sensor open/);
  await assert.rejects(client.setState(5, 'bogus'), /Unknown state/);
});
