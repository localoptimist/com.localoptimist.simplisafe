'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { mapRestState, normaliseRestState } = require('../lib/simplisafe/state');

test('normalises camelCase and snake_case states', () => {
  assert.strictEqual(normaliseRestState('homeCount'), 'HOME_COUNT');
  assert.strictEqual(normaliseRestState('HOME_COUNT'), 'HOME_COUNT');
  assert.strictEqual(normaliseRestState('off'), 'OFF');
  assert.strictEqual(normaliseRestState(null), null);
});

test('maps REST states per the CLAUDE.md table', () => {
  const cases = {
    OFF: 'disarmed',
    TEST: 'disarmed',
    HOME: 'partially_armed',
    HOME_COUNT: 'partially_armed',
    AWAY: 'armed',
    AWAY_COUNT: 'armed',
    EXIT_DELAY: null,
    ENTRY_DELAY: null,
    ALARM_COUNT: null,
    ALARM: null,
    SOMETHING_NEW: null,
  };
  for (const [raw, expected] of Object.entries(cases)) {
    assert.strictEqual(mapRestState(raw, false).homealarmState, expected, raw);
  }
});

test('alarming follows isAlarming or the ALARM state', () => {
  assert.strictEqual(mapRestState('AWAY', true).alarming, true);
  assert.strictEqual(mapRestState('ALARM', false).alarming, true);
  assert.strictEqual(mapRestState('AWAY', false).alarming, false);
});

test('alarm tokens from a live event and from polling', () => {
  const { alarmTokens } = require('../lib/simplisafe/state');
  assert.deepStrictEqual(alarmTokens({
    cid: 1134, sensorName: 'Front Door', sensorType: 5, info: 'Entry Alarm triggered by Front Door',
  }), {
    alarm_type: 'Entry', sensor_name: 'Front Door', sensor_type: 'Entry sensor', details: 'Entry Alarm triggered by Front Door',
  });
  assert.strictEqual(alarmTokens({ cid: 1162, sensorType: 7 }).alarm_type, 'Carbon monoxide');
  assert.strictEqual(alarmTokens(null).alarm_type, 'Unknown');
});
