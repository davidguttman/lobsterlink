# Share the OpenClaw browser you already use (Linux pilot)

For a directly installed OpenClaw Gateway and its managed, sandboxed,
headless Chrome/Chromium. **No Docker browser, extension installation,
new profile, cookie export or new DNS.** Xpra runs a private Xvfb display
for this browser only. We do not mirror the host desktop. A separate
temporary Chromium process transports WebRTC, never the user's profile.

Plan one clean Chrome restart to change display mode. Save work first:
in-memory state, open tabs and session-only logins may not survive a
restart. Subsequent handoffs do not restart Chrome. Persistent cookies,
extensions and preferences stay in the original user-data directory.
This does not remove Chrome's debugging flag or guarantee site acceptance.

## Before making changes

* Use the same non-root Linux account, local Gateway and environment for
  all commands. Only one profile per account. No concurrent config edits.
  Use a trusted single-user test VPS and synthetic data first. **A viewer
  controls every tab and can reach the user's local files, other logged-in
  sites and internal network.** Local processes can bypass the pause gate.
  The HTTPS viewer origin and private chat/tool history must be trusted.
* Requires a recent OpenClaw with per-profile headless, attachOnly and
  conditional config set, Python 3.10+, Node 24+, Playwright 1.64.1,
  Xpra 6.4.x, Xvfb, xauth, curl, openssl and HTML5 v20. Do **not** run the
  fresh-VM installer or the Compose stack for this mode. Do not publish
  ports 14500, 19223 or the original browser port. Check that a system-wide
  Xpra listener is not enabled. This pilot does not install system packages.
* With Xpra and its OS dependencies already present, stage the JS and
  HTML dependencies once in a new private directory (keep these exports
  for prepare/start). From a reviewed checkout:
  ```sh
  deps="$HOME/.local/share/ll-existing-deps"
  mkdir -p "$HOME/.local/share"
  mkdir -m 700 "$deps" || exit 1
  npm install --prefix "$deps" --ignore-scripts --no-audit --no-fund playwright@1.64.1
  curl -qfsSL --proto '=https' https://codeload.github.com/Xpra-org/xpra-html5/tar.gz/refs/tags/v20 -o "$deps/html.tgz"
  echo "fe710c3df84c34a55fdde21f8eda82437ef9fe457fcc0bf1ff6f138ab6b4ab3d  $deps/html.tgz" | sha256sum -c - &&
    tar -xzf "$deps/html.tgz" -C "$deps"
  export NODE_PATH="$deps/node_modules" XPRA_HTML="$deps/xpra-html5-20/html5"
  ```

## One-time switch

Run in a maintenance window with the existing browser running. Substitute
the correct managed profile name in both commands if not `openclaw`.

```sh
./xpra/existing prepare --profile openclaw
# Inspect the detected binary, directory and proposed settings. Save work.
openclaw browser --browser-profile openclaw stop
./xpra/existing enable
# Follow any reload instruction from the CLI before continuing.
./xpra/existing start
openclaw browser --browser-profile openclaw tabs
```

Prepare only writes a private launch plan under
`~/.local/state/lobsterlink-existing`. It checks the running PID, Linux
profile lock, binary, command line and port; unsupported launch flags or
profiles are refused. Enable changes only the named profile: same port,
headed mode, attach-only. LobsterLink now starts Chrome, not OpenClaw.
The same profile name and browser tool still work. If the machine reboots,
run `./xpra/existing start` again. There is no auto-start service. A changed
binary or profile identity requires rollback and a new prepare. Never
delete Chrome's lock or create a replacement profile to force startup.

## Handoff

With other work paused, run `./xpra/existing share` privately. Send the
whole URL only to the verified owner. The existing browser port closes
and drops active agent connections. The human opens the live pilot viewer,
completes the step and clicks **End sharing**. Check `./xpra/existing status`
for `paused`. Use `./xpra/existing revoke` to cancel. Only after explicit
hand-back run `./xpra/existing resume` and inspect the same tab. See
[TURN](TURN.md) for relay settings. Never restart to bypass a pause.

Optional: expose the absolute path to `xpra/existing` as
`lobsterlink-existing` on the agent's PATH (a symlink is fine), and copy
[the skill](../openclaw/lobsterlink-existing/SKILL.md) to an unused
workspace skill directory of that name. Do not install the fresh-browser skill.

## Rollback

After hand-back, stop only the owned session. If start failed and status
is already stopped, skip stop. If enable never ran, skip restore.

```sh
./xpra/existing stop
./xpra/existing restore
# Follow CLI reload instructions, verify the original profile, then:
openclaw browser --browser-profile openclaw start
./xpra/existing forget
```

Restore refuses conflicting edits and reverts the selected profile to its
prior settings (removing the override for an implicit profile). Forget
removes only the saved launch plan. Remove any optional symlink, skill and
staged dependencies separately. Neither operation deletes browser data or
undoes browsing activity. Existing v1 links and services are unchanged.

## Integration test

With the dependencies above, a built OpenClaw checkout with tsx installed,
and /usr/bin/chromium, set OC_SOURCE to that checkout. From this repo:

```sh
testfile="$PWD/xpra/existing-test.mjs"
(cd "$OC_SOURCE" && node --import tsx "$testfile")
```

Export OC_SOURCE and optionally LL_EXPLICIT=1 (authored profile) or
LL_LIVE=1 (public signaling and deployed HTTPS viewer). The harness uses
a temporary home/config, OpenClaw's actual config CLI, Chrome launcher
and in-process browser routes, not a running production Gateway.
