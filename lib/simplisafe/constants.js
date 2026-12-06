'use strict';

// Ported from simplipy/util/auth.py, simplipy/api.py, simplipy/const.py and
// simplipy/websocket.py (bachya/simplisafe-python).

const AUTH_URL_HOSTNAME = 'auth.simplisafe.com';
const AUTH_URL_BASE = `https://${AUTH_URL_HOSTNAME}`;
const AUTH_URL_LOGIN = `${AUTH_URL_BASE}/authorize`;
const AUTH_URL_TOKEN = `${AUTH_URL_BASE}/oauth/token`;

const API_URL_HOSTNAME = 'api.simplisafe.com';
const API_URL_BASE = `https://${API_URL_HOSTNAME}/v1`;

const WEBSOCKET_SERVER_URL = 'wss://socketlink.prd.aser.simplisafe.com';

const DEFAULT_AUTH0_CLIENT = 'eyJ2ZXJzaW9uIjoiMi4zLjIiLCJuYW1lIjoiQXV0aDAuc3dpZnQiLCJlbnYiOnsic3dpZnQiOiI1LngiLC'
  + 'JpT1MiOiIxNi4zIn19';
const DEFAULT_CLIENT_ID = '42aBZ5lYrVW12jfOuu3CQROitwxg9sN5';
const DEFAULT_REDIRECT_URI = 'com.simplisafe.mobile://auth.simplisafe.com/ios/com.simplisafe.mobile/callback';
const DEFAULT_SCOPE = 'offline_access email openid https://api.simplisafe.com/scopes/user:platform';
const DEFAULT_AUDIENCE = 'https://api.simplisafe.com/';

const DEFAULT_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) '
  + 'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.0 Safari/605.1.15';

const AUTH_CODE_LENGTH = 45;
const REQUEST_TIMEOUT_MS = 10000;

// simplipy/websocket.py EVENT_MAPPING (event CID → event type)
const EVENT_TYPES = {
  1110: 'alarm_triggered',
  1120: 'alarm_triggered',
  1132: 'alarm_triggered',
  1134: 'alarm_triggered',
  1154: 'alarm_triggered',
  1159: 'alarm_triggered',
  1162: 'alarm_triggered',
  1170: 'camera_motion_detected',
  1301: 'power_outage',
  1344: 'rf_interference_detected',
  1350: 'connection_lost',
  1381: 'sensor_not_responding',
  1400: 'disarmed_by_keypad',
  1406: 'alarm_canceled',
  1407: 'disarmed_by_remote',
  1409: 'secret_alert_triggered',
  1429: 'entry_delay',
  1458: 'doorbell_detected',
  1531: 'sensor_paired_and_named',
  1601: 'user_initiated_test',
  1602: 'automatic_test',
  1604: 'device_test',
  1609: 'user_initiated_camera_recording',
  3301: 'power_restored',
  3344: 'rf_interference_stopped',
  3350: 'connection_restored',
  3381: 'sensor_restored',
  3401: 'armed_away_by_keypad',
  3407: 'armed_away_by_remote',
  3441: 'armed_home',
  3481: 'armed_away',
  3487: 'armed_away',
  3491: 'armed_home',
  9401: 'away_exit_delay_by_keypad',
  9407: 'away_exit_delay_by_remote',
  9441: 'home_exit_delay',
  9700: 'lock_unlocked',
  9701: 'lock_locked',
  9703: 'lock_error',
  9903: 'base_station_update_succeeded',
};

const WEBSOCKET_PING_MS = 55 * 1000; // aiohttp heartbeat=55
const WEBSOCKET_WATCHDOG_MS = 5 * 60 * 1000; // simplipy DEFAULT_WATCHDOG_TIMEOUT
const WEBSOCKET_RETRY_BASE_MS = 5 * 1000; // HA WEBSOCKET_RETRY_DELAY
const WEBSOCKET_RETRY_MAX_MS = 5 * 60 * 1000;

module.exports = {
  EVENT_TYPES,
  WEBSOCKET_PING_MS,
  WEBSOCKET_WATCHDOG_MS,
  WEBSOCKET_RETRY_BASE_MS,
  WEBSOCKET_RETRY_MAX_MS,
  AUTH_URL_HOSTNAME,
  AUTH_URL_BASE,
  AUTH_URL_LOGIN,
  AUTH_URL_TOKEN,
  API_URL_HOSTNAME,
  API_URL_BASE,
  WEBSOCKET_SERVER_URL,
  DEFAULT_AUTH0_CLIENT,
  DEFAULT_CLIENT_ID,
  DEFAULT_REDIRECT_URI,
  DEFAULT_SCOPE,
  DEFAULT_AUDIENCE,
  DEFAULT_USER_AGENT,
  AUTH_CODE_LENGTH,
  REQUEST_TIMEOUT_MS,
};
