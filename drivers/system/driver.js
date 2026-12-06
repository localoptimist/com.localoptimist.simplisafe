'use strict';

const Homey = require('homey');
const { createLoginSession, parseAuthCode } = require('../../lib/simplisafe/auth');
const { SimpliSafeClient } = require('../../lib/simplisafe/client');
const { InvalidAuthCodeError, InvalidCredentialsError, SimpliSafeError } = require('../../lib/simplisafe/errors');
const { safe } = require('../../lib/redact');
const { HOMEY } = require('../../lib/simplisafe/state');

const DROPDOWN_TO_HOMEY = { off: HOMEY.OFF, home: HOMEY.HOME, away: HOMEY.AWAY };

class SystemDriver extends Homey.Driver {
  async onInit() {
    this.log('SimpliSafe system driver initialised');

    this.homey.flow.getConditionCard('state_is')
      .registerRunListener(({ device, state }) => device.getCapabilityValue('homealarm_state') === DROPDOWN_TO_HOMEY[state]);

    this.homey.flow.getActionCard('set_state')
      .registerRunListener(({ device, state }) => device.setAlarmState(DROPDOWN_TO_HOMEY[state]));

    // Developer-only cards (see dev/dev-flow-actions.json). Not in release builds.
    // this.homey.flow.getActionCard('simulate_event')
    //   .registerRunListener(({ device, cid }) => device.simulateEvent(cid));
    // this.homey.flow.getActionCard('break_login')
    //   .registerRunListener(({ device }) => device.breakLogin());
  }

  /** Exchange a pasted code for a logged-in client and the account's systems. */
  async loginWithPastedCode(code, codeVerifier) {
    let authCode;
    try {
      authCode = parseAuthCode(code);
    } catch (err) {
      throw new Error(err.message);
    }
    const client = new SimpliSafeClient({ log: (msg) => this.log(msg) });
    let systems;
    try {
      await client.loginWithAuthCode(authCode, codeVerifier);
      systems = await client.getSystems();
    } catch (err) {
      this.error('SimpliSafe login failed:', safe(err));
      if (err instanceof InvalidCredentialsError) {
        throw new Error(this.homey.__('pair.code_rejected'));
      }
      if (err instanceof InvalidAuthCodeError || err instanceof SimpliSafeError) {
        throw new Error(this.homey.__('pair.login_failed', { reason: err.message }));
      }
      throw new Error(this.homey.__('pair.login_failed', { reason: 'unexpected error' }));
    }
    this.log(`SimpliSafe login OK, ${systems.length} system(s) found`);
    return { client, systems };
  }

  /**
   * Repair: same login screen, then hand the new login to the existing device.
   * Like HA's reauth step, refuse a different SimpliSafe account.
   */
  async onRepair(session, device) {
    let login = createLoginSession();

    session.setHandler('get_login_link', async ({ fresh } = {}) => {
      if (fresh) login = createLoginSession();
      return login.authUrl;
    });

    session.setHandler('submit_code', async ({ code } = {}) => {
      const { client, systems } = await this.loginWithPastedCode(code, login.codeVerifier);
      const storedUserId = device.getStoreValue('userId');
      if (storedUserId != null && String(storedUserId) !== String(client.userId)) {
        throw new Error(this.homey.__('repair.wrong_account'));
      }
      if (!systems.some((s) => String(s.sid) === String(device.getData().id))) {
        throw new Error(this.homey.__('repair.system_missing'));
      }
      await device.repairLogin({ tokens: client.tokens, userId: client.userId });
      return { repair: true };
    });
  }

  /**
   * Login flow, ported from HA's simplisafe config_flow.py:
   * show the login link (PKCE), the user copies the code from the failed redirect,
   * we exchange it for tokens and list the systems on the account.
   */
  async onPair(session) {
    // One verifier per pair session. Only replaced when the user asks for a new link,
    // so the code from a link opened earlier still matches.
    let login = createLoginSession();
    let client = null;
    let systems = [];

    session.setHandler('get_login_link', async ({ fresh } = {}) => {
      if (fresh) login = createLoginSession();
      return login.authUrl;
    });

    session.setHandler('submit_code', async ({ code } = {}) => {
      client = null;
      const result = await this.loginWithPastedCode(code, login.codeVerifier);
      if (!result.systems.length) {
        throw new Error(this.homey.__('pair.no_systems'));
      }
      ({ client, systems } = result);

      // Web-app friendly re-login: if a system on this account is already paired,
      // hand it the new login (same as Repair) instead of listing it again.
      const existing = this.getDevices()
        .filter((device) => systems.some((s) => String(s.sid) === String(device.getData().id)));
      if (existing.length) {
        for (const device of existing) {
          await device.repairLogin({ tokens: client.tokens, userId: client.userId });
        }
        const remaining = systems.filter((s) => !existing.some((d) => String(d.getData().id) === String(s.sid)));
        if (!remaining.length) return { updated: existing.length };
        systems = remaining;
      }
      return { systems: systems.length };
    });

    session.setHandler('list_devices', async () => {
      if (!client) throw new Error(this.homey.__('pair.login_first'));
      const { tokens, userId } = client;
      return systems.map((system) => ({
        name: system.address || `SimpliSafe ${system.sid}`,
        data: { id: String(system.sid) },
        store: {
          refreshToken: tokens.refreshToken,
          accessToken: tokens.accessToken,
          accessTokenExpiresAt: tokens.accessTokenExpiresAt,
          userId,
          systemVersion: system.version,
        },
      }));
    });
  }
}

module.exports = SystemDriver;
