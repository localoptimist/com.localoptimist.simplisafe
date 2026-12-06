'use strict';

const Homey = require('homey');
const { SimpliSafeClient } = require('../../lib/simplisafe/client');
const { InvalidCredentialsError, EndpointUnavailableError } = require('../../lib/simplisafe/errors');
const {
  mapRestState, mapEvent, alarmTokens, SIMPLISAFE_STATE_FOR_HOMEY, FLOW_NAME,
} = require('../../lib/simplisafe/state');
const { EVENT_TYPES } = require('../../lib/simplisafe/constants');
const { SimpliSafeWebsocket } = require('../../lib/simplisafe/websocket');
const { safe } = require('../../lib/redact');

const DEFAULT_POLL_SECONDS = 5 * 60;
const STATE_CHANGE_QUIET_MS = 15 * 1000; // simplipy DEFAULT_LOCK_STATE_CHANGE_WINDOW
const FAILURES_BEFORE_WARNING = 3;
// After a live alarm event, don't let a lagging status check clear the alarm unless the
// system reports Off.
const LIVE_ALARM_GRACE_MS = 2 * 60 * 1000;

class SystemDevice extends Homey.Device {
  async onInit() {
    this.sid = this.getData().id;
    this.loginExpired = false;
    this.failures = 0;
    this.lastStateChangeAt = 0;
    this.lastLoggedState = null;

    const env = Homey.env || {};
    const pollSeconds = Number(env.POLL_INTERVAL_SECONDS) || DEFAULT_POLL_SECONDS;
    this.debugExpireToken = Boolean(env.DEBUG_EXPIRE_ACCESS_TOKEN);
    this.debugEvents = Boolean(env.DEBUG_EVENTS);
    this.debugSimulate = Boolean(env.DEBUG_SIMULATE);
    this.lastLiveAlarmAt = 0;

    this.client = new SimpliSafeClient({
      tokens: {
        accessToken: this.getStoreValue('accessToken'),
        refreshToken: this.getStoreValue('refreshToken'),
        accessTokenExpiresAt: this.getStoreValue('accessTokenExpiresAt'),
      },
      userId: this.getStoreValue('userId'),
      onTokens: (tokens) => this.saveTokens(tokens),
      log: (msg) => this.log(msg),
    });

    if (this.getCapabilityValue('alarm_generic') === null) {
      await this.setCapabilityValue('alarm_generic', false).catch(this.error);
    }

    this.log(`Initialised system ${this.sid} (v${this.getStoreValue('systemVersion')}), `
      + `stored login: ${this.client.refreshToken ? 'yes' : 'no'}, poll every ${pollSeconds} s`);

    this.registerCapabilityListener('homealarm_state', (value) => this.setAlarmState(value));

    this.pollSeconds = pollSeconds;
    await this.startServices();
  }

  /** Start polling and the live feed. */
  async startServices() {
    this.stopTimers();
    this.pollTimer = this.homey.setInterval(() => this.poll(), this.pollSeconds * 1000);
    await this.poll();
    this.startWebsocket();
  }

  /**
   * Called by the driver's Repair flow with a fresh login for the same account.
   * Saves it, makes the device available again and restarts everything.
   */
  async repairLogin({ tokens, userId }) {
    this.stopTimers();
    this.client.accessToken = tokens.accessToken;
    this.client.refreshToken = tokens.refreshToken;
    this.client.accessTokenExpiresAt = tokens.accessTokenExpiresAt;
    this.client.userId = userId;
    await this.setStoreValue('refreshToken', tokens.refreshToken);
    await this.setStoreValue('accessToken', tokens.accessToken);
    await this.setStoreValue('accessTokenExpiresAt', tokens.accessTokenExpiresAt);
    await this.setStoreValue('userId', userId);
    this.loginExpired = false;
    this.failures = 0;
    await this.setAvailable();
    await this.unsetWarning().catch(this.error);
    this.log('SimpliSafe login repaired; restarting');
    await this.startServices();
  }

  /** Developer-only: replace the stored login with an invalid one to test expiry. */
  async breakLogin() {
    if (!this.debugSimulate) {
      throw new Error('Simulation is off. Set "DEBUG_SIMULATE": "1" in env.json and run again.');
    }
    this.log('Developer: breaking the stored SimpliSafe login');
    this.client.refreshToken = 'invalid-for-testing';
    this.client.accessTokenExpiresAt = 0;
    await this.setStoreValue('refreshToken', 'invalid-for-testing');
    await this.setStoreValue('accessTokenExpiresAt', 0);
    // Run the check shortly after the Flow card returns, so the card itself succeeds.
    this.homey.setTimeout(() => {
      this.lastStateChangeAt = 0;
      this.poll();
    }, 1000);
  }

  startWebsocket() {
    if (this.loginExpired) return;
    let connectedBefore = false;
    this.websocket = new SimpliSafeWebsocket({
      getAccessToken: () => this.client.getValidAccessToken(),
      getUserId: () => this.client.userId,
      log: (msg) => this.log(msg),
      timers: {
        setTimeout: (...a) => this.homey.setTimeout(...a),
        clearTimeout: (t) => this.homey.clearTimeout(t),
        setInterval: (...a) => this.homey.setInterval(...a),
        clearInterval: (t) => this.homey.clearInterval(t),
      },
    });
    this.websocket.on('event', (event) => {
      this.onWebsocketEvent(event).catch((err) => this.error(`Event handling failed: ${safe(err)}`));
    });
    this.websocket.on('connected', () => {
      // Catch up on anything missed while disconnected.
      if (connectedBefore) this.poll();
      connectedBefore = true;
    });
    this.websocket.on('auth_error', () => this.markLoginExpired());
    this.websocket.start();
  }

  async onWebsocketEvent(event) {
    if (event.sid && event.sid !== String(this.sid)) return;
    const name = event.eventType || 'unknown';
    if (this.debugEvents) {
      this.log(`Event ${event.cid} ${name}: ${event.info}${event.changedBy ? ` (by ${event.changedBy})` : ''}`);
    }
    const { homealarmState, alarming } = mapEvent(event.eventType);
    if (homealarmState === undefined && alarming === undefined) return;

    this.log(`Live event ${event.cid} ${name} → ${homealarmState || '(state unchanged)'}`
      + `${alarming !== undefined ? `, alarm ${alarming ? 'on' : 'off'}` : ''}`);
    if (alarming) this.lastLiveAlarmAt = Date.now();
    await this.updateCapabilities({
      homealarmState, alarming, event, changedBy: event.changedBy,
    });
  }

  /** Developer-only: feed a fake event through the real handler (Flow card, DEBUG_SIMULATE). */
  async simulateEvent(cid) {
    if (!this.debugSimulate) {
      throw new Error('Simulation is off. Set "DEBUG_SIMULATE": "1" in env.json and run again.');
    }
    const event = {
      cid: Number(cid),
      eventType: EVENT_TYPES[Number(cid)] || null,
      sid: String(this.sid),
      info: `Simulated event ${cid}`,
      changedBy: 'Simulation',
      sensorName: 'Simulated sensor',
      sensorType: 5,
      timestamp: new Date(),
    };
    this.log(`Simulating event ${cid} (${event.eventType || 'unknown'})`);
    await this.onWebsocketEvent(event);
  }

  /**
   * Single place where capabilities change and Flow triggers fire.
   * @param {object} change
   * @param {string} [change.homealarmState] new Homey value, or undefined/null = unchanged
   * @param {boolean} [change.alarming] new alarm value, or undefined = unchanged
   * @param {object} [change.event] the live event that caused it, for tokens
   * @param {string} [change.changedBy]
   */
  async updateCapabilities({
    homealarmState, alarming, event = null, changedBy = null,
  }) {
    const flow = this.homey.flow;
    const prevState = this.getCapabilityValue('homealarm_state');
    if (homealarmState && prevState !== homealarmState) {
      await this.setCapabilityValue('homealarm_state', homealarmState);
      if (prevState !== null) {
        await flow.getDeviceTriggerCard('state_changed')
          .trigger(this, { state: FLOW_NAME[homealarmState], changed_by: changedBy || '' })
          .catch((err) => this.error(`state_changed trigger failed: ${safe(err)}`));
      }
    }

    if (alarming !== undefined && this.getCapabilityValue('alarm_generic') !== alarming) {
      await this.setCapabilityValue('alarm_generic', alarming);
      const card = alarming ? 'alarm_triggered' : 'alarm_cleared';
      const tokens = alarming ? alarmTokens(event) : { cleared_by: changedBy || '' };
      this.log(`Flow: ${card}${alarming ? ` (${tokens.alarm_type})` : ''}`);
      await flow.getDeviceTriggerCard(card).trigger(this, tokens)
        .catch((err) => this.error(`${card} trigger failed: ${safe(err)}`));
    }
  }

  /** Persist tokens as soon as they change, so a rotated refresh token is never lost. */
  async saveTokens({ accessToken, refreshToken, accessTokenExpiresAt }) {
    await this.setStoreValue('refreshToken', refreshToken);
    await this.setStoreValue('accessToken', accessToken);
    await this.setStoreValue('accessTokenExpiresAt', accessTokenExpiresAt);
    const minutes = Math.round((accessTokenExpiresAt - Date.now()) / 60000);
    this.log(`Access token refreshed (valid ${minutes} min, refresh token rotated: `
      + `${this.client.lastRefreshRotated ? 'yes' : 'no'})`);
    // The socket identified with the old token; open a new one (as HA does).
    if (this.websocket) this.websocket.reconnectNow('token refreshed');
  }

  async poll() {
    if (this.loginExpired || this.polling) return;
    if (Date.now() - this.lastStateChangeAt < STATE_CHANGE_QUIET_MS) {
      this.log('Skipping poll right after a state change');
      return;
    }
    this.polling = true;
    try {
      if (this.debugExpireToken) this.client.accessTokenExpiresAt = 0;
      const system = await this.client.getSystem(this.sid);
      if (!system) {
        throw new Error(`System ${this.sid} is no longer on this SimpliSafe account`);
      }
      await this.applyRestState(system);
      if (this.failures >= FAILURES_BEFORE_WARNING) await this.unsetWarning().catch(this.error);
      this.failures = 0;
    } catch (err) {
      await this.handleError(err, 'Poll');
    } finally {
      this.polling = false;
    }
  }

  /**
   * Arm/disarm from Homey (capability listener, and the Flow action in step 6).
   * @param {'disarmed'|'partially_armed'|'armed'} value
   */
  async setAlarmState(value) {
    const target = SIMPLISAFE_STATE_FOR_HOMEY[value];
    if (!target) throw new Error(`Unknown alarm state ${value}`);
    if (this.loginExpired) throw new Error(this.homey.__('device.login_expired'));

    this.log(`Setting SimpliSafe state to ${target}`);
    try {
      const result = await this.client.setState(this.sid, target, this.getStoreValue('systemVersion'));
      this.lastStateChangeAt = Date.now();
      await this.updateCapabilities({ homealarmState: value, changedBy: 'Homey' });
      this.log(`SimpliSafe accepted ${target}`
        + `${result.state ? ` (reports ${result.state})` : ''}`
        + `${result.exitDelay ? `, exit delay ${result.exitDelay} s` : ''}`);
    } catch (err) {
      if (err instanceof InvalidCredentialsError) {
        await this.markLoginExpired();
        throw new Error(this.homey.__('device.login_expired'));
      }
      this.error(`Setting state to ${target} failed: ${safe(err)}`);
      if (err instanceof EndpointUnavailableError) {
        throw new Error(this.homey.__('device.no_remote_control'));
      }
      throw new Error(this.homey.__('device.set_state_failed', { reason: safe(err.message) }));
    }
  }

  async applyRestState({ alarmState, isAlarming }) {
    const { state, homealarmState, alarming } = mapRestState(alarmState, isAlarming);
    const summary = `${state} alarming=${alarming}`;
    if (summary !== this.lastLoggedState) {
      this.log(`SimpliSafe state ${summary} → ${homealarmState || '(unchanged)'}`);
      this.lastLoggedState = summary;
    }
    let alarmingUpdate = alarming;
    if (!alarming && state !== 'OFF' && Date.now() - this.lastLiveAlarmAt < LIVE_ALARM_GRACE_MS) {
      alarmingUpdate = undefined; // trust the recent live alarm over a lagging status check
    }
    await this.updateCapabilities({ homealarmState, alarming: alarmingUpdate });
  }

  async handleError(err, what) {
    if (err instanceof InvalidCredentialsError) {
      await this.markLoginExpired();
      return;
    }
    this.failures += 1;
    this.error(`${what} failed (${this.failures} in a row): ${safe(err)}`);
    if (this.failures === FAILURES_BEFORE_WARNING) {
      await this.setWarning(this.homey.__('device.cloud_unreachable')).catch(this.error);
    }
  }

  async markLoginExpired() {
    if (this.loginExpired) return;
    this.loginExpired = true;
    this.error('SimpliSafe login expired; marking device unavailable');
    this.stopTimers();
    await this.setUnavailable(this.homey.__('device.login_expired')).catch(this.error);
  }

  stopTimers() {
    if (this.pollTimer) this.homey.clearInterval(this.pollTimer);
    this.pollTimer = null;
    if (this.websocket) {
      this.websocket.removeAllListeners();
      this.websocket.stop();
      this.websocket = null;
    }
  }

  async onUninit() {
    this.stopTimers();
  }

  async onDeleted() {
    this.stopTimers();
    this.log(`System ${this.sid} removed`);
  }
}

module.exports = SystemDevice;
