> To keep your existing OpenClaw browser, use [existing-profile mode](EXISTING.md) instead.

**For the opt-in v2 controller and hosted viewer see [Pilot](PILOT.md).** The instructions below describe the disposable demos only.

# Xpra browser handoff experiment

This is a Linux experiment, separate from the released extension. It starts
one fresh headed Chromium on a new Xvfb display. Xpra forwards its windows
(including popups) and keyboard/pointer events. No extension, Chrome debug port,
or CDP connection to the hosted browser. It cannot adopt an already-running tab.

## WebRTC handoff

Use **only a disposable test VM** with no credentials, sensitive files or
privileged network access. A fresh Chromium profile is NOT a sandbox for
the machine. The viewer can navigate to local files and internal services.
Do not run this on a customer host yet.

1. Install Playwright for the launcher as in Verify below. The browser
   executable is currently /usr/bin/chromium. Run
   `NODE_PATH="$deps/node_modules" ./xpra/arch rtc-test` to exercise the
   whole path offline after package download. Only PeerServer signaling
   and HTTPS asset delivery are simulated. The two Chromium contexts use
   real WebRTC, and the test drives the popup and framed field, checks
   fragment removal and ends sharing.
   Use `mobile-test` instead of `rtc-test` to exercise phone-sized swipes, taps,
   and committed text input. On phones swipe vertically to scroll, tap a field,
   then tap **Keyboard** to type. This does not test a physical phone keyboard.
2. For a remote trial, build a **separate static site** from the upstream
   v20 tarball pinned in arch (verify its SHA-256 before extracting):
   `./xpra/build-viewer /path/to/xpra-html5-20/html5 /new/output/directory`.
   Serve the entire output including LICENSE on a trusted HTTPS origin
   without analytics, third-party scripts, redirects or URL rewriting.
   Do not publish the host scripts, Xpra listener or working directory.
   This build isn't deployed by the existing client site.
3. Run `NODE_PATH="$deps/node_modules" VIEWER_URL=https://viewer.example/index.html ./xpra/arch rtc`
   with the actual static URL. With the Linux dependencies installed and
   XPRA_HTML set, use `node xpra/relay.cjs` instead of the Arch wrapper.
   Share the **one printed URL privately**. The recipient needs just a
   desktop browser, no DNS setup, VPN, extension or separate password.
   Do not capture the link in logs. The first authenticated viewer wins.
   An unused invitation expires after five minutes. **End sharing**,
   viewer disconnect or Ctrl+C ends this run and deletes the profile.
   This mode does not yet hand a persistent browser back to OpenClaw.

The launcher drives a second, headless Chromium solely as a WebRTC bridge.
The shared Chromium is still headed and not debugger-controlled. PeerJS
handles signaling; the random 256-bit invitation key stays in the URL
fragment and is removed from the address bar on load. Both peers prove
possession using role-specific HMACs over the host ID and both DTLS
fingerprints. Only then does the bridge open Xpra's loopback WebSocket
and send its ephemeral password over the encrypted DataChannel. Ordered
16 KiB chunks carry Xpra's byte stream; an overflowing queue closes the
session instead of silently dropping bytes. The static viewer operator
must be trusted: its JavaScript can read the link. Signaling and ICE
services can see connection metadata, not the Xpra stream.

**Network limits:** WebRTC uses direct ICE by default. See [TURN setup](TURN.md)
for optional coturn REST grants on both peers. A local forced relay test is not
proof of public connectivity. Use the [Ubuntu pilot](PILOT.md) for persistent
profiles and pause/resume; the demos here are ephemeral. No real login,
CAPTCHA, cross-network latency or mobile keyboard guarantees.

## Local WebSocket mode (no WebRTC)

On Arch with Chromium, curl, tar, OpenSSL, xauth and current pacman databases,
run `./xpra/arch` from the repo. It temporarily extracts missing Xpra 6.4.x
and Xvfb packages using checksums from pacman, plus pinned xpra-html5 v20.
No sudo or package installation. Other Linux hosts with the dependencies
installed: run `XPRA_HTML=/absolute/path/to/html5 ./xpra/host`.
Tested with Xpra 6.4.4; HTML5 v22.1 requires Xpra 7.

Open the printed viewer address on the same machine and enter the generated
password. Keep the terminal private. Click **Open test sign-in**, click inside
the framed field, type **lobster**, then press Enter. Reconnect to check
that the parent window still says **Handoff complete**. Ctrl+C stops the
host and removes the profile. Default port 14500; override with PORT.
The viewer disconnects after 15 minutes idle; the server exits after 5 minutes
with no viewer. Closing the browser also ends the session.

**Not a security boundary.** Use a disposable VM for anything beyond the local
fixture. The viewer controls the entire browser, including its address bar and
access to files and network resources of the running user. No public listener,
tunnel, production link, credential isolation, or agent pause/resume protocol.
Do not proxy this plaintext loopback listener onto a network or enter real
credentials. The password is reusable until the host exits.

## Verify

With Playwright installed for the test runner only (tested with 1.64.1):

```sh
deps=$(mktemp -d)
npm install --prefix "$deps" playwright@1.64.1
NODE_PATH="$deps/node_modules" ./xpra/arch test
```

Or use `node xpra/smoke.cjs` with dependencies installed. The test drives the
outer viewer only. It checks password rejection, popup interaction, sandboxed
iframe input, return to the opener and reconnect at 390×844. Pointer coordinates
assume the tested Chromium layout at 96 DPI. Timings are loopback window-title
events, not video latency. This does not test a phone keyboard, real OAuth,
CAPTCHA acceptance or the effects of agent automation on a site.
