---
name: lobsterlink-existing
description: Share an existing, operator-enabled OpenClaw Chrome profile via LobsterLink Xpra. Only for explicit whole-browser handoff requests on a trusted Linux host.
metadata: {"openclaw":{"requires":{"bins":["lobsterlink-existing"]},"os":["linux"]}}
---

1. Run `lobsterlink-existing profile` and `lobsterlink-existing status`. Proceed
   only if the task is already on that named host profile and status is
   `agent`. If stopped, sharing is unavailable; normal managed automation is
   independent. Do not assume a stopped pilot means Chrome needs repair. Do not install, restart,
   reconfigure, switch browsers, copy data or bypass the control port.
2. Confirm the verified owner wants to control **every tab and popup** of
   this browser. Existing logins, local files, and internal services may be
   accessible. If the recipient, environment or private delivery channel
   is untrusted, do not share. Pause outstanding work and other agents.
   Tell the owner that automation access returns automatically at disconnect
   or End sharing, and the link has a 20-minute total limit from issuance.
3. Run `lobsterlink-existing share` once. Deliver the complete single-use
   URL privately to that human with previews off. It expires unused in
   five minutes. Never post it to group chat, logs or notes. Do not use this
   if tool results or message history are not private.
4. Ask them to click **End sharing** and tell you whether the step succeeded.
   Make no browser calls while sharing. Check status or run
   `lobsterlink-existing revoke` to cancel. The controller restores automation
   access on clean disconnect, expiry, cancellation or timeout; no manual
   resume is needed. Do not treat restored access as task authorization.
5. Confirm status is `agent` and verify the outcome on the original profile
   after hand-back. On an ambiguous outcome or unexpected stop, tell the
   operator. Never change Gateway settings or silently switch profiles.
