'use strict';

const test = require('node:test');
const assert = require('node:assert');
const EventEmitter = require('events');
const {
  SimpliSafeWebsocket, parseEvent, identifyMessage, retryDelayMs,
} = require('../lib/simplisafe/websocket');
const { InvalidCredentialsError } = require('../lib/simplisafe/errors');
const { mapEvent } = require('../lib/simplisafe/state');

class FakeWS extends EventEmitter {
  constructor(url, opts) {
    super();
    this.url = url;
    this.opts = opts;
    this.sent = [];
    this.readyState = 0;
    FakeWS.instances.push(this);
  }

  send(data) { this.sent.push(JSON.parse(data)); }

  ping() {}

  terminate() { this.terminated = true; }

  open() { this.readyState = 1; this.emit('open'); }
}
FakeWS.instances = [];

function fakeTimers() {
  const pending = [];
  return {
    pending,
    setTimeout: (fn, ms) => { const t = { fn, ms }; pending.push(t); return t; },
    clearTimeout: (t) => { const i = pending.indexOf(t); if (i >= 0) pending.splice(i, 1); },
    setInterval: () => ({}),
    clearInterval: () => {},
  };
}

const tick = () => new Promise((r) => setImmediate(r));

test('parses a standard event (fixture from simplipy tests)', () => {
  const e = parseEvent({
    eventTimestamp: 1632957286, eventCid: 1400, sid: 12345, info: 'System Disarmed by Master PIN', pinName: 'Master PIN', sensorName: '', sensorType: 1,
  });
  assert.strictEqual(e.eventType, 'disarmed_by_keypad');
  assert.strictEqual(e.sid, '12345');
  assert.strictEqual(e.changedBy, 'Master PIN');
  assert.deepStrictEqual(mapEvent(e.eventType), { homealarmState: 'disarmed', alarming: false });
});

test('event mapping', () => {
  assert.deepStrictEqual(mapEvent('armed_home'), { homealarmState: 'partially_armed' });
  assert.deepStrictEqual(mapEvent('away_exit_delay_by_remote'), { homealarmState: 'armed' });
  assert.deepStrictEqual(mapEvent('alarm_triggered'), { alarming: true });
  assert.deepStrictEqual(mapEvent('entry_delay'), {});
  assert.deepStrictEqual(mapEvent(null), {});
});

test('identify message matches simplipy', () => {
  const m = identifyMessage('TOKEN', 42);
  assert.strictEqual(m.type, 'com.simplisafe.connection.identify');
  assert.deepStrictEqual(m.data, { auth: { schema: 'bearer', token: 'TOKEN' }, join: ['uid:42'] });
  assert.match(m.id, /^ts:\d+$/);
});

test('backoff doubles from 5 s and caps at 5 min', () => {
  assert.deepStrictEqual([1, 2, 3, 4, 7, 20].map(retryDelayMs), [5000, 10000, 20000, 40000, 300000, 300000]);
});

test('connects, identifies, emits events, reconnects with backoff', async () => {
  FakeWS.instances = [];
  const timers = fakeTimers();
  const ws = new SimpliSafeWebsocket({
    getAccessToken: async () => 'TOKEN', getUserId: () => 7, timers, WebSocket: FakeWS,
  });
  const events = [];
  ws.on('event', (e) => events.push(e));
  ws.start();
  await tick();
  const sock = FakeWS.instances[0];
  assert.strictEqual(sock.url, 'wss://socketlink.prd.aser.simplisafe.com');
  sock.open();
  assert.strictEqual(sock.sent[0].data.join[0], 'uid:7');
  sock.emit('message', Buffer.from(JSON.stringify({ type: 'com.simplisafe.event.standard', data: { eventCid: 3441, sid: 1 } })));
  assert.strictEqual(events[0].eventType, 'armed_home');

  sock.emit('close', 1006);
  const retry = timers.pending.find((t) => t.ms === 5000);
  assert.ok(retry, 'retry scheduled after 5 s');
  retry.fn();
  await tick();
  assert.strictEqual(FakeWS.instances.length, 2);
  FakeWS.instances[1].emit('close', 1006);
  assert.ok(timers.pending.find((t) => t.ms === 10000), 'second retry after 10 s');
  ws.stop();
});

test('watchdog reconnects after silence; reconnectNow swaps the socket', async () => {
  FakeWS.instances = [];
  const timers = fakeTimers();
  const ws = new SimpliSafeWebsocket({
    getAccessToken: async () => 'T', getUserId: () => 1, timers, WebSocket: FakeWS,
  });
  ws.start();
  await tick();
  FakeWS.instances[0].open();
  const watchdog = timers.pending.find((t) => t.ms === 300000);
  assert.ok(watchdog);
  watchdog.fn();
  await tick();
  assert.strictEqual(FakeWS.instances.length, 2);
  assert.ok(FakeWS.instances[0].terminated);
  FakeWS.instances[1].open();
  ws.reconnectNow('token refreshed');
  await tick();
  assert.strictEqual(FakeWS.instances.length, 3);
  ws.stop();
  assert.ok(FakeWS.instances[2].terminated);
});

test('dead login stops the socket and emits auth_error', async () => {
  const ws = new SimpliSafeWebsocket({
    getAccessToken: async () => { throw new InvalidCredentialsError('dead'); },
    getUserId: () => 1,
    timers: fakeTimers(),
    WebSocket: FakeWS,
  });
  let authError = false;
  ws.on('auth_error', () => { authError = true; });
  ws.start();
  await tick();
  assert.ok(authError);
});
