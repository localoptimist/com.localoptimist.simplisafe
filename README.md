# SimpliSafe for Homey

A Homey Pro app that connects your SimpliSafe alarm system to Homey. It uses the same
login method as Home Assistant's SimpliSafe integration and talks directly to SimpliSafe's
cloud, with live updates over SimpliSafe's event feed.

## What you get

- A **SimpliSafe System** device with an **Alarm** control (**Off / Home / Away**) and an
  **Alarm triggered** indicator.
- Live updates within seconds when the system is armed, disarmed or triggered from the
  keypad, keychain or SimpliSafe app, with a status check every 5 minutes as a backup.
- Flow cards:
  - *When* **Alarm triggered** (tokens: Alarm type, Sensor, Sensor type, Details)
  - *When* **Alarm cleared** (token: Cleared by)
  - *When* **Alarm state changed** (tokens: State, Changed by)
  - *And* **Alarm state is / is not** Off / Home / Away
  - *Then* **Set alarm to** Off / Home / Away

## Before you start

- Turn on **two-step verification** in your SimpliSafe account. SimpliSafe doesn't issue
  the login code without it.
- Use **Chrome** (or Edge/Brave) on a computer, in a normal window, with ad-blockers paused
  for simplisafe.com. Pairing from **my.homey.app** on the same computer makes copy and paste easy.

## Adding your system

SimpliSafe only allows its own app to log in, so there's one manual step: copying a code
from the browser.

1. In Homey: **Add device → SimpliSafe**. Tap **Copy link** (not Open).
2. In Chrome, open a new tab and open **Developer Tools** (Mac ⌥⌘I, Windows F12). Go to the
   **Network** tab and tick **Preserve log**.
3. Paste the link into that tab's address bar and log in, including the email or text
   message check.
4. The page stops on a blank or error page. That's expected. In the Network filter box type
   `code=` and click the `callback?code=…` entry (or look in the **Console** for
   `Failed to launch 'com.simplisafe.mobile://…?code=…'`).
5. Copy that URL or just the code, paste it into Homey and tap **Connect**. Codes are
   single-use and expire after a few minutes. Use **Get a new link** to start over.

**"Enable cookies to log in" page?** The browser lost the login session. In Chrome, log in
at webapp.simplisafe.com first, tap **Get a new link** in Homey, and repeat from step 2 in a fresh tab.

## If the login expires

The device turns unavailable with a message. Log in again either way:

- **Homey mobile app:** open the device → gear → scroll down → **Repair**.
- **Homey web app** (no Repair there): **Add device → SimpliSafe** and log in. The existing
  device gets the new login and keeps its Flows.

Network outages never make the device unavailable. It shows a warning and recovers by itself.

## Privacy

Your SimpliSafe login is stored only on your Homey, in the device's private storage. Tokens
and login codes are never written to the log.

## Development

See `CLAUDE.md` for how it works and `PLAN.md` for the build plan.
`npm test` runs the unit tests. `homey app run --remote` runs it on your Homey.
