# Build plan: SimpliSafe app for Homey Pro

**Status (2026-12-06):** Steps 1–7 passed on real hardware. Step 8 delivered as v1.0.0;
waiting on the 24-hour `homey app install` soak test.

Eight steps. Each one ends with something you test with `homey app run` (and `npm test` where
there's logic). We move on only after you've confirmed the step works.

**Before step 1 (you):** Homey CLI installed (`npm i -g homey`), `homey login`, `homey select`
your Homey Pro, Docker running (for `homey app run`), Node 24+ locally (the current Homey CLI needs it), and **MFA turned on in
your SimpliSafe account** (no authorization code is issued without it). Use Chrome or another
Chromium browser for the login step.

---

## Step 1: App skeleton
**Build:** `.homeycompose/app.json` (id `com.localoptimist.simplisafe`, name SimpliSafe, SDK 3,
local platform), `app.js`, `locales/en.json`, driver `system` (class `homealarm`,
capabilities `homealarm_state` + `alarm_generic`), placeholder icon/images, `package.json`
with `ws`, `.gitignore` (`node_modules`, `env.json`, `.homeybuild`), `npm test` wired to `node --test`.
**Test:**
- `homey app validate` passes.
- `homey app run` starts and logs `SimpliSafe app started`.
- In the Homey app, *Add device → SimpliSafe* appears (pairing can be a stub that says "coming in step 2").

## Step 2: Login and pairing
**Build:** `lib/simplisafe/auth.js` (PKCE verifier/challenge, auth URL, code parsing),
token exchange + `api/authCheck` + `subscriptions` in a first cut of `client.js`,
`pair/login.html` custom view, then the `list_devices` template.
The view shows the SimpliSafe login link and step-by-step instructions (log in, finish MFA,
open Dev Tools, find the failed `com.simplisafe.mobile://…?code=…` redirect in Console or
Network, copy the code), plus a field that accepts the code or the whole URL. The driver keeps the
verifier in the pair session, exchanges the code, lists your system(s) named by street address,
and creates the device with tokens and `userId` in the **store**. The device just logs
`Initialised system <sid> (v3)` for now.
**Test:**
- `npm test`: PKCE challenge matches a known vector; code parsing handles bare code, `=code`, full URL, wrong length.
- Pair for real. You see your system with its address, and the device appears in Homey.
- Paste garbage → "SimpliSafe authorization codes are 45 characters". Reuse an old code → "That code was rejected or has expired. Open the link again for a new one."
- Read the terminal log: no tokens, codes or verifier anywhere.

## Step 3: Read state, polling and token refresh
**Build:** finish `client.js`: retries (401 refresh-and-retry, 409 backoff), proactive refresh
before expiry, rotated refresh tokens saved to the store immediately. `device.js` polls
`subscriptions` on start and every 5 minutes (`POLL_INTERVAL_SECONDS` in `env.json` for testing),
maps `alarmState`/`isAlarming` to `homealarm_state`/`alarm_generic` per the CLAUDE.md table.
**Test:**
- Set `POLL_INTERVAL_SECONDS=30` in `env.json`. Arm Home with the SimpliSafe app or keypad; Homey shows *Partially armed* within 30 s. Away → *Armed*. Off → *Disarmed*.
- Stop and restart `homey app run` (without `--clean`): the device comes back using the stored refresh token, no re-pair.
- Set `DEBUG_EXPIRE_ACCESS_TOKEN=1`: log shows `Access token refreshed` and polling continues.
- `npm test`: state mapping table.

## Step 4: Control from Homey
**Build:** capability listener on `homealarm_state` → `POST ss3/subscriptions/{sid}/state/{off|home|away}`;
update the capability on success, throw a readable error on failure (shown in the Homey app);
15 s poll pause after a state change.
**Test:**
- In the Homey app, set Disarmed / Partially armed / Armed. The SimpliSafe app and base station follow (Away starts the exit delay).
- Turn off Wi-Fi on the base station or disconnect your network briefly: the Homey app shows an error, not a silent failure.

## Step 5: Real-time websocket
**Build:** `lib/simplisafe/websocket.js`: connect, identify, ping every 55 s, 5-minute watchdog,
infinite reconnect with backoff (5 s → 5 min), reconnect after every token refresh. Device maps
events by CID (CLAUDE.md table) and keeps polling as the fallback. `DEBUG_EVENTS=1` logs
`event 3441 (armed home) sid …`.
**Test:**
- Arm/disarm with the keypad or SimpliSafe app; Homey updates within a few seconds (well before the next poll).
- Disconnect the dev machine's network for a minute, then reconnect: log shows reconnect attempts with growing delays, then `Websocket connected`, and state is correct.
- `DEBUG_EXPIRE_ACCESS_TOKEN=1`: after the refresh, the socket reconnects and still delivers events.

## Step 6: Flow cards
**Build:** `driver.flow.compose.json`: triggers *Alarm triggered*, *Alarm cleared*, *State changed*
(token `state`: Off/Home/Away); condition *State is / is not …*; action *Set state to Off/Home/Away*
(one card with a dropdown). Wire them in `device.js`/`app.js`. With `DEBUG_SIMULATE=1`, an extra
dev-only action card *Simulate SimpliSafe event* feeds a fake CID through the real event parser.
**Test:**
- Flow: *State changed* → push notification with the `state` token. Arm/disarm and see the notifications.
- Flow: *Alarm triggered* → notification; *Alarm cleared* → notification. Use *Simulate* with CID 1110, then 1406 (no real siren, nothing sent to monitoring).
- Condition and action cards work via the Flow editor's Test button.

## Step 7: Expired login and Repair
**Build:** `InvalidCredentialsError` from refresh or REST → stop socket and polling,
`setUnavailable('SimpliSafe login expired. Open the device settings, choose Repair and sign in again.')`.
Add a `repair` flow that reuses `login.html`, refuses a different SimpliSafe account,
saves fresh tokens, `setAvailable()` and restarts. Network errors only set a warning.
**Test:**
- With `DEBUG_SIMULATE=1`, use a dev-only *Break stored login* action (replaces the refresh token with an invalid one and forces a refresh). The device turns unavailable with that message.
- Repair → sign in → device is available again and updates arrive.
- Unplug the network for 10 minutes: device stays available, shows a warning, recovers by itself.

## Step 8: Hardening and release prep
**Build:** log review against the "never log tokens" rules, `lib/redact.js` tests, final icons/images,
README with the login instructions, `homey app validate --level publish`, remove or hide debug cards when flags are off.
**Test:**
- `homey app install` (runs on the Homey without your computer) and leave it 24 hours: no reconnect storm in the log, state matches the SimpliSafe app, at least one token refresh happened cleanly.
- `grep` the full log for `eyJ` (JWT prefix) and for your refresh token's first characters: no hits.

---

**Assumptions to confirm**
- One action card with an Off/Home/Away dropdown (instead of three separate cards).
- Exit delay shows as the target state (Away countdown = *Armed*), since Homey has no "arming" value.
- v3 systems are the target; v2 support is written but untested.
- Repair (Homey's built-in re-login) is the "re-pair" path, so you keep the device and its flows.
