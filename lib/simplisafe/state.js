'use strict';

// SimpliSafe → Homey state mapping. See the table in CLAUDE.md.
// REST states come from simplipy SystemStates; the HA mapping is in
// homeassistant/components/simplisafe/alarm_control_panel.py.

const HOMEY = {
  OFF: 'disarmed',
  HOME: 'partially_armed',
  AWAY: 'armed',
};

const FLOW_NAME = {
  disarmed: 'Off',
  partially_armed: 'Home',
  armed: 'Away',
};

const SIMPLISAFE_STATE_FOR_HOMEY = {
  disarmed: 'off',
  partially_armed: 'home',
  armed: 'away',
};

const REST_STATE_TO_HOMEY = {
  OFF: HOMEY.OFF,
  TEST: HOMEY.OFF,
  HOME: HOMEY.HOME,
  HOME_COUNT: HOMEY.HOME,
  AWAY: HOMEY.AWAY,
  AWAY_COUNT: HOMEY.AWAY,
  // EXIT_DELAY, ENTRY_DELAY, ALARM_COUNT, ALARM, ERROR: keep the current value
};

/** "homeCount" / "HOME_COUNT" / "home_count" → "HOME_COUNT" (simplipy convert_to_underscore) */
function normaliseRestState(raw) {
  if (!raw) return null;
  return String(raw).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase();
}

/**
 * @returns {{ homealarmState: string|null, alarming: boolean, state: string|null }}
 *   homealarmState is null when the capability should be left as it is.
 */
function mapRestState(alarmState, isAlarming) {
  const state = normaliseRestState(alarmState);
  return {
    state,
    homealarmState: REST_STATE_TO_HOMEY[state] || null,
    alarming: Boolean(isAlarming) || state === 'ALARM',
  };
}

// HA alarm_control_panel.py STATE_MAP_FROM_WEBSOCKET_EVENT, adapted to Homey.
const EVENT_EFFECTS = {
  disarmed_by_keypad: { homealarmState: HOMEY.OFF, alarming: false },
  disarmed_by_remote: { homealarmState: HOMEY.OFF, alarming: false },
  alarm_canceled: { homealarmState: HOMEY.OFF, alarming: false },
  user_initiated_test: { homealarmState: HOMEY.OFF },
  armed_home: { homealarmState: HOMEY.HOME },
  home_exit_delay: { homealarmState: HOMEY.HOME },
  armed_away: { homealarmState: HOMEY.AWAY },
  armed_away_by_keypad: { homealarmState: HOMEY.AWAY },
  armed_away_by_remote: { homealarmState: HOMEY.AWAY },
  away_exit_delay_by_keypad: { homealarmState: HOMEY.AWAY },
  away_exit_delay_by_remote: { homealarmState: HOMEY.AWAY },
  alarm_triggered: { alarming: true },
  secret_alert_triggered: { alarming: true },
};

/**
 * What a websocket event does to the device.
 * @returns {{ homealarmState?: string, alarming?: boolean }} empty object = no change
 */
function mapEvent(eventType) {
  return EVENT_EFFECTS[eventType] || {};
}

// Contact ID alarm codes used by SimpliSafe (event CID 1xxx = new alarm).
const ALARM_TYPE_BY_CID = {
  1110: 'Fire',
  1120: 'Panic',
  1132: 'Burglary (interior)',
  1134: 'Entry',
  1154: 'Water leak',
  1159: 'Freeze',
  1162: 'Carbon monoxide',
  1409: 'Silent alert',
};

// simplipy/device/__init__.py DeviceTypes
const SENSOR_TYPE_NAMES = {
  0: 'Remote',
  1: 'Keypad',
  2: 'Keychain remote',
  3: 'Panic button',
  4: 'Motion sensor',
  5: 'Entry sensor',
  6: 'Glass break sensor',
  7: 'CO detector',
  8: 'Smoke detector',
  9: 'Water sensor',
  10: 'Temperature sensor',
  12: 'Camera',
  13: 'Siren',
  14: 'Smoke and CO detector',
  15: 'Doorbell',
  16: 'Lock',
  17: 'Outdoor camera',
  20: 'Motion sensor',
  22: 'Outdoor siren',
  253: 'Lock keypad',
};

/** Flow tokens for the "Alarm triggered" card. event may be null (alarm seen by polling). */
function alarmTokens(event) {
  if (!event) {
    return {
      alarm_type: 'Unknown', sensor_name: '', sensor_type: '', details: 'Alarm reported by SimpliSafe status check',
    };
  }
  return {
    alarm_type: ALARM_TYPE_BY_CID[event.cid] || 'Alarm',
    sensor_name: event.sensorName || '',
    sensor_type: SENSOR_TYPE_NAMES[event.sensorType] || '',
    details: event.info || '',
  };
}

module.exports = {
  alarmTokens,
  ALARM_TYPE_BY_CID,
  SENSOR_TYPE_NAMES,
  mapEvent,
  HOMEY,
  FLOW_NAME,
  SIMPLISAFE_STATE_FOR_HOMEY,
  normaliseRestState,
  mapRestState,
};
