// Separate headless relay browser. Playwright never attaches to the shared browser.
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const path = require('node:path');
const { resolveTurn } = require('./turn.cjs');

async function withHost(run) {
  const host = spawn(path.join(__dirname, 'host'), [], { stdio: ['ignore', 'pipe', 'inherit'] });
  const stopped = once(host, 'exit');
  const stop = () => host.kill('SIGTERM');
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const signal of signals) process.once(signal, stop);
  let browser;
  try {
    const output = createInterface({ input: host.stdout });
    let url, password;
    for await (const line of output) {
      if (line.startsWith('Viewer: ')) url = line.slice(8);
      if (line.startsWith('Password: ')) {
        password = line.slice(10);
        break;
      }
    }
    if (!url || !/^[0-9a-f]{64}$/.test(password)) throw Error('Xpra failed to start');
    browser = await chromium.launch({ executablePath: '/usr/bin/chromium' });
    await Promise.race([
      run({ browser, url, password }),
      stopped.then(() => { throw Error('Xpra stopped'); }),
    ]);
  } finally {
    stop();
    await Promise.all([stopped, browser?.close()]);
    for (const signal of signals) process.off(signal, stop);
  }
}

async function relay({ browser, url, password, rambly = false }, setup) {
  // An explicit setup supplies its own ICE settings (e.g. offline smoke tests).
  const turn = setup ? undefined : await resolveTurn({ rambly });
  const page = await browser.newPage();
  // Chromium treats a synthetic navigation as public. Scope the loopback grant to this context and origin.
  await page.context().grantPermissions(['local-network-access'], { origin: url });
  const peerOptions = setup ? await setup(page) : { secure: true };
  // Secure context for Web Crypto, but never load scripts from the Xpra server.
  await page.route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto(url);
  for (const file of ['../lib/peerjs.min.js', 'rtc.js']) {
    await page.addScriptTag({ path: path.join(__dirname, file) });
  }
  let invite, finish;
  const invited = new Promise(resolve => { invite = resolve; });
  const ended = new Promise(resolve => { finish = resolve; });
  page.on('close', () => finish('Relay closed'));
  page.on('crash', () => finish('Relay crashed'));
  await page.exposeFunction('onInvite', invite);
  await page.exposeFunction('onEnd', finish);
  await page.evaluate(({ password, peerOptions, turn }) => {
    let socket;
    window.revoke = LL.host({
      peerOptions, turn,
      onInvite: window.onInvite,
      onOpen(stream) {
        socket = new WebSocket('ws://' + location.host + '/', 'binary');
        socket.binaryType = 'arraybuffer';
        socket.onopen = () => stream.send(new TextEncoder().encode(password));
        socket.onmessage = event => stream.send(event.data);
        socket.onclose = socket.onerror = () => stream.close();
        stream.ondata = bytes => {
          if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount + bytes.byteLength > 4194304) {
            stream.close();
            return;
          }
          socket.send(bytes);
        };
      },
      onEnd(reason) {
        socket?.close();
        window.onEnd(reason);
      },
    });
  }, { password, peerOptions, turn: turn?.host });
  const fragment = await Promise.race([invited, ended.then(() => null)]);
  if (!fragment) throw Error('Could not create a WebRTC invitation');
  // WebRTC needs ICE credentials before the authenticated channel exists.
  // Deliver the viewer grant only in the already-private invitation fragment.
  const suffix = turn ? '&turn=' + Buffer.from(JSON.stringify(turn.viewer)).toString('base64url') : '';
  return { fragment: fragment + suffix, ended };
}

async function main() {
  const viewer = new URL(process.env.VIEWER_URL);
  if (viewer.protocol !== 'https:' || viewer.username || viewer.password || viewer.search || viewer.hash) {
    throw Error('Expected a trusted HTTPS viewer URL without credentials, query or fragment');
  }
  await withHost(async host => {
    const { fragment, ended } = await relay(host);
    viewer.hash = fragment;
    console.log(viewer.href);
    await ended;
  });
}

module.exports = { withHost, relay };
if (require.main === module) main().catch(() => {
  console.error('Relay stopped. Check VIEWER_URL, Xpra, turn.json and signaling connectivity.');
  process.exitCode = 1;
});
