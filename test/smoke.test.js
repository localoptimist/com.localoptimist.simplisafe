'use strict';

const test = require('node:test');
const assert = require('node:assert');
const app = require('../.homeycompose/app.json');

test('app id is correct', () => {
  assert.strictEqual(app.id, 'com.localoptimist.simplisafe');
  assert.strictEqual(app.sdk, 3);
});
