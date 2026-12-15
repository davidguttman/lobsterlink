---
name: lobsterlink-existing
description: Share an existing, operator-enabled OpenClaw Chrome profile via LobsterLink Xpra. Only for explicit whole-browser handoff requests on a trusted Linux host.
metadata: {"openclaw":{"requires":{"bins":["lobsterlink-existing"]},"os":["linux"]}}
---

1. Run `lobsterlink-existing profile` and `lobsterlink-existing status`. Proceed
   only if the task is already on that named host profile and status is
   `agent`. If stopped, ask the operator to start it. Do not install, restart,
   reconfigure, switch browsers, copy data or bypass the control port.
2. Confirm the verified owner wants to control **every tab and popup** of
   this browser. Existing logins, local files, and internal services may be
   accessible. If the recipient, environment or private delivery channel
   is untrusted, do not share. Pause outstanding work and other agents.
3. Run `lobsterlink-existing share` once. Deliver the complete single-use
   URL privately to that human with previews off. It expires unused in
   five minutes. Never post it to group chat, logs or notes. Do not use this
   if tool results or message history are not private.
4. Ask them to click **End sharing** and explicitly tell you to continue.
   Make no browser calls while sharing or paused. Only check status or run
   `lobsterlink-existing revoke` to cancel. Cancellation, disconnect and
   expiration do not authorize resuming.
5. Only after explicit hand-back, verify status is paused (revoke first
   if needed), run `lobsterlink-existing resume`, and confirm status is
   `agent`. Use the original host browser profile for a fresh snapshot
   and verify the outcome. Leave Chrome running. On error stay paused and
   alert the operator, never silently fall back to a different browser.
