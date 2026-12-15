# Xpra browser handoff experiment

This is a local Linux experiment, not part of the WebRTC extension. It starts
one fresh headed Chromium on a new Xvfb display. Xpra forwards its windows
(including popups) and keyboard/pointer events. No extension, Chrome debug port,
or CDP connection to the hosted browser. It cannot adopt an already-running tab.

## Try it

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
