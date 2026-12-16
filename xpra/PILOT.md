> To keep your existing OpenClaw browser, use [existing-profile mode](EXISTING.md) instead.

# Opt-in browser handoff pilot

For an operator-led test without the native installer or OpenClaw changes, see [Compose trial](CONTAINER.md). The host installation steps below are for the native VM path.

This is a second browser, not an extension upgrade. Keep the v1 extension,
`lobsterlink-tab-share`, existing browser profiles, default profile, and
`https://lobsterl.ink/#host=…` unchanged. A v1 tab cannot become a v2
session. Start a new task in v2; never migrate cookies.

## Before installation

Use a dedicated, single-tenant test VM, a test account and synthetic data.
The viewer controls every window in this browser. Even a separate Unix user
may read world-readable files, reach local services, the cloud metadata
endpoint and private networks, or download files. Deny those routes externally
before testing and do not mount sensitive data. Do not expose ports 14500,
19222 or 19223, even over the tailnet. Loopback is not authentication. Other
local processes can bypass the pause gate via the underlying Chrome endpoint.
Do not use this on a shared or sensitive client VPS.

Chrome starts with debugging enabled. The pause switch drops existing CDP
connections through the gate and closes its listener. This is **not** the
debugger-free demo and does not guarantee CAPTCHA or login acceptance.
The relay uses a second browser for WebRTC; the human uses only HTTPS.

## Operator steps

1. Review [Ubuntu installation and rollback](UBUNTU.md) before running
   anything privileged. Run the controller as the same unprivileged account
   as OpenClaw. Verify [TURN](TURN.md) before relying on restrictive networks.
2. With operator approval add just this key to the **pilot** Gateway
   configuration, preserving other keys and any existing default. Stop on
   a name or port conflict. Validate the config and apply it using the
   operator's normal restart procedure. Never change the default profile.
   `browser.profiles.lobsterlink-v2`:
   ```json
   { "cdpUrl": "http://127.0.0.1:19222", "attachOnly": true, "color": "#BB402A" }
   ```
3. Copy [the v2 skill](../openclaw/lobsterlink-browser-handoff/SKILL.md)
   to the pilot workspace's `skills/lobsterlink-browser-handoff/SKILL.md`
   if absent. Start a fresh agent session. Do not modify the v1 skill.
4. Run `lobsterlink-v2 start`, then `lobsterlink-v2 status` (expect
   `agent`). Use OpenClaw's browser tool with the explicit profile
   `lobsterlink-v2` to open a harmless test page. Run `lobsterlink-v2 share`
   privately. The link is a bearer secret. Check the gate is unavailable,
   connect from another network, change the page, end sharing and verify
   status is `paused`. Only on explicit human hand-back run
   `lobsterlink-v2 resume` and check the same tab via the named profile.
   Test a second invitation with `revoke` before use. Confirm the old link
   cannot reconnect. A failed relay may require `stop` and a fresh start.
5. Stop the pilot with `lobsterlink-v2 stop`. Check the ports have closed.
   Confirm the original default profile and a v1 test link still work.
   Roll back by removing only the added profile key and skill, then following
   the Ubuntu rollback instructions. Retained profile data is sensitive.

Treat link-bearing chat and tool transcripts as private. On failure revoke
first. If the agent or tool logs are not trusted, do not share. Do not use a
production login until a separate security and isolation review.

## Viewer deployment

The pilot uses https://lobsterlink-v2-pilot.onrender.com/index.html on a
separate static origin. No customer DNS, port forwarding, or change to the
v1 Render service. No invite means **Missing invitation**. The launcher accepts a
trusted HTTPS `VIEWER_URL` override at **start**, not share. Whoever can
deploy that origin can read invitations and control sessions. Do not set
this from chat or a user-provided webpage.

The pilot site is a manual deploy of the viewer from `xpra-handoff`.
Publish only the output of `xpra/build-viewer` with the verified v20 tarball
(see `xpra/arch`), never the repo. After a viewer change verify the public
`rtc.js`, `mobile.js` and `viewer.js` hashes and run a private synthetic handoff before
distributing new launchers. Keep this origin under operator control while
hosts reference it; migrate those hosts before retiring the site.

## Local checks

From the checkout, run `npm run test:run` after installing the repository's
development dependencies. With Playwright 1.64.1 on NODE_PATH and Chromium
installed, run `uv run --no-project --offline xpra/control_test.py` (real
CDP, fixture launcher and relay; requires ports 19222 and 19223 free).
See [demo tests](README.md) for the real Xpra popup and iframe tests and
[TURN tests](TURN.md) for forced relay. These checks do not substitute
for installing and rolling back on a clean Ubuntu VM.
