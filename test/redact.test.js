'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { safe } = require('../lib/redact');

test('safe() removes token-like values', () => {
  const jwt = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.c2lnbmF0dXJlLXBhcnQ';
  const opaque = 'v1.MRrt9sdf8SDF7sdf6SDFsdf5SDFsdfQWERTYqwerty';
  const out = safe(`Bearer ${jwt} refresh_token="${opaque}" code=abc ${opaque}`);
  assert.ok(!out.includes(jwt));
  assert.ok(!out.includes('MRrt9sdf8SDF7sdf6SDFsdf5SDFsdfQWERTYqwerty'));
  assert.ok(!out.includes('code=abc'));
});

test('safe() keeps ordinary messages', () => {
  assert.strictEqual(safe(new Error('HTTP 409')), 'Error: HTTP 409');
});
