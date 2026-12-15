---
name: lobsterlink-browser-handoff
description: Use only for an explicit LobsterLink v2, Xpra or whole-browser handoff request on an opted-in Linux host. For ordinary tab shares use lobsterlink-tab-share (v1).
metadata: {"openclaw":{"requires":{"bins":["lobsterlink-v2"]},"os":["linux"]}}
---

# LobsterLink v2 — whole browser

Never switch an existing task from v1 or copy cookies. This is a separate persistent
browser, not a way to share an existing tab. Use only the named
`lobsterlink-v2` browser profile on the host. Never connect to the underlying
debug port, change the default browser, or install the extension here.

1. Confirm the operator authorized this pilot and the requester has a verified
   private delivery channel. Explain that they get **all tabs, browser UI and
   popups**, not just one tab; cookies persist and local files/internal network
   may be reachable. Use only a dedicated test environment, no real secrets.
2. Run `lobsterlink-v2 status`. If stopped, run `lobsterlink-v2 start`.
   If already shared or awaiting hand-back, do not take control or start over.
   When agent control is available, use browser with profile="lobsterlink-v2",
   target="host". Check the expected domain and close unrelated tabs only
   with permission. Never reuse another person's session.
3. At the handoff point, finish outstanding actions and pause other workers.
   Run `lobsterlink-v2 share` once. Send the **entire** returned HTTPS URL,
   including its fragment, only to the intended human in private, with link
   previews disabled. The link is a bearer secret, single-use, expires unused
   in five minutes. Do not put it in group chat, notes, tickets, shell arguments
   or screenshots. Tool results and private messages may be retained; don't
   use this flow if those records aren't trusted.
4. Ask them to click **End sharing**, then tell you when you can continue.
   While paused, no browser calls, screenshots or debugging. Check only
   `lobsterlink-v2 status`. For cancellation, a leaked link, or a stuck
   connection, run `lobsterlink-v2 revoke` and verify status. Disconnect,
   timeout and revocation **do not constitute consent to resume**.
5. After the same human explicitly hands back control, ensure sharing is ended
   (revoke if necessary), run `lobsterlink-v2 resume`, check status, reconnect
   to the named profile and take a fresh snapshot. Verify the result before
   continuing. Never assume login succeeded or replay an attempted action.
6. When finished, run `lobsterlink-v2 stop` unless the owner needs the live
   browser. Stopping is not logout or profile deletion. Report any failed
   command or ambiguous status and stay paused; never silently fall back to v1.
