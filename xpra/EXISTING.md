# Share the OpenClaw browser you already use (Linux pilot)

For a directly installed OpenClaw Gateway and its managed,
headless Chrome/Chromium. **No Docker browser, extension installation,
new profile, cookie export or new DNS.** Xpra runs a private Xvfb display
for this browser only. We do not mirror the host desktop. A separate
temporary Chromium process transports WebRTC, never the user's profile.

OpenClaw keeps its original managed launch settings. No config edits or
Gateway restart. Plan one clean Chrome restart to change display mode. Save work first:
in-memory state, open tabs and session-only logins may not survive a
restart. Handoffs during that Xpra session do not restart Chrome. Persistent cookies,
extensions and preferences stay in the original user-data directory.
This does not remove Chrome's debugging flag or guarantee site acceptance.

## Before making changes

* Use the same non-root Linux account, local Gateway and environment for
  all commands. Only one profile per account. No concurrent config edits.
  Use a trusted single-user test VPS and synthetic data first. **A viewer
  controls every tab and can reach the user's local files, other logged-in
  sites and internal network.** Local processes can bypass the pause gate.
  The HTTPS viewer origin and private chat/tool history must be trusted.
* Use a recent OpenClaw with a locally managed headless profile. Do **not** run the fresh-VM installer or Compose
  stack for this mode. Do not publish ports 14500, 19223 or the original
  browser port. Do not enable a system-wide Xpra listener.

## Read-only compatibility check

From the reviewed pilot checkout while your OpenClaw browser is running:

```sh
./xpra/existing check --profile openclaw
```

This checks launch flags and profile ownership without writing a plan or
testing dependencies. Xpra launches Chrome with its sandbox even if the
original Gateway uses noSandbox. It drops the unsafe SwiftShader switches.
If sandbox startup fails, roll back; do not disable the sandbox. Rollback
returns to the Gateway's previous launch settings.

## Ubuntu 24.04 amd64: private dependencies

```sh
./xpra/existing-ubuntu install
```

Requires a non-root account, Node 24+, system Python 3.12, APT/dpkg,
Ubuntu archive keyring, curl, GPG, OpenSSL, x11-xkb-utils and xkb-data.
The installer reports missing prerequisites rather than installing them
globally. It downloads from signed Ubuntu and Xpra repositories into a
private staging directory, extracts Xpra 6.4.4 and missing dependencies
without running package scripts and verifies HTML5 v20 and Playwright
1.64.1 checksums. No sudo, host APT changes, system service, new browser
or profile. It refuses to replace an existing bundle.

**Use `./xpra/existing-ubuntu` instead of `./xpra/existing` for every
command below**, including the optional skill symlink. After rollback
and forget, run `./xpra/existing-ubuntu remove` to remove the bundle at
`~/.local/share/lobsterlink-existing-ubuntu`. This does not remove
anything from Chrome. Skip the manual setup.

## Alternative: manual setup

* Requires Python 3.10+, Node 24+, Xpra 6.4.x, Xvfb, xauth, curl and OpenSSL.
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

## Start a shareable browser session

Run in a maintenance window with the existing browser running. Substitute
the correct managed profile name in all commands if not `openclaw`.

```sh
./xpra/existing prepare --profile openclaw
# Inspect the detected binary, directory and proposed settings. Save work.
openclaw browser --browser-profile openclaw stop
./xpra/existing start
openclaw browser --browser-profile openclaw tabs
```

Prepare only writes a private launch plan under
`~/.local/state/lobsterlink-existing`. It checks the running PID, Linux
profile lock, binary, command line and port; unsupported launch flags or
profiles are refused. **Do not set attachOnly.** OpenClaw connects to the
running browser on its usual loopback port. If Chrome exits (including on
last tab close), Xpra stops or the controller dies, the next OpenClaw
open/start can launch Chrome normally without LobsterLink. No startup
service is needed. A stopped pilot is not a stopped automation service.

To share again after fallback or reboot, save work, stop the managed
headless browser and repeat `./xpra/existing start` with the same plan.
If the config, profile or binary changed, forget the old plan and prepare
again from a running managed browser. Never remove a browser lock by hand.
While Xpra owns Chrome, use **existing stop**, not OpenClaw stop or reset:
OpenClaw does not own that process. If a managed stop was refused, retry
that stop after the pilot fully exits before starting normally.

## Handoff

Pause other work. Tell the human that **automation access returns
automatically** when the session ends. Run `./xpra/existing share`
privately. Send the complete URL only to the verified owner. The controller
disconnects existing agent clients and keeps the port reserved without a
debugger URL or tab access. The invitation expires unused in five minutes.
Click **End sharing** to return control, or run `./xpra/existing revoke`
to cancel. Disconnect, expiration and failed invitations also return
access; a supervisor limits each share to 20 minutes from issuance, even
if the viewer stalls. No status polling or resume command required.

Check `./xpra/existing status` for `agent` before using the shared browser.
If clean relay shutdown or browser identity cannot be verified, the pilot
stops instead of allowing simultaneous access. Check the original profile
before continuing. Restoring access does **not** prove that a login or
other task succeeded. See [TURN](TURN.md) for relay settings.

Optional: expose the absolute path to `xpra/existing` as
`lobsterlink-existing` on the agent's PATH (a symlink is fine), and copy
[the skill](../openclaw/lobsterlink-existing/SKILL.md) to an unused
workspace skill directory of that name. Do not install the fresh-browser skill.

## Rollback

After hand-back, save work and stop only the owned session. Skip stop if
the pilot is already stopped.

```sh
./xpra/existing stop
openclaw browser --browser-profile openclaw start
./xpra/existing forget
```

**Upgrading an older pilot:** If you previously ran `existing enable`, stop
the old pilot and run `./xpra/existing restore` **before** starting the
managed browser. Follow CLI reload instructions. Restore only rolls back
the exact legacy override using the original private plan. Do not forget
that plan until the original settings are restored.

Forget removes only the saved launch plan. Remove any optional symlink,
skill and staged dependencies separately. No browser data is deleted or
browsing activity undone. Existing v1 links and services are unchanged.

## What has been tested

Ubuntu CI exercises private installation, an existing Chrome profile with
a persistent test cookie, sandboxing, last-window exit and removal. Separately,
on a running local OpenClaw 2026.12.9 Gateway, a disposable managed Google
Chrome profile passed the hosted WebRTC popup and iframe test, OpenClaw
snapshot after resume and cookie retention through rollback. The Gateway
settings for that test were applied via its configuration interface.
Neither test uses customer credentials or establishes CAPTCHA acceptance.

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
and in-process browser routes, not a running production Gateway. It checks
that a normal tab open relaunches headless Chrome after the last window
closes, without config edits. Use LL_CRASH=1 to test abrupt loss of the
disposable Python controller instead. Run these cases sequentially.
