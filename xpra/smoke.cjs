// Drive only the outside of Xpra. Chromium inside Xpra has no debug port.
const { withHost, relay } = require('./relay.cjs');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

const title = (page, value) => page.waitForFunction(
  s => document.body.innerText.includes(s), value
);

async function handoff(desktop) {
  await title(desktop, 'LobsterLink handoff');
  // Wait for resize and first paint. Coordinates are for Chromium at 96 DPI.
  await desktop.waitForTimeout(1600);
  const start = Date.now();
  await desktop.mouse.click(504, 568);
  await title(desktop, 'Verify handoff');
  console.log('Click to popup title (ms):', Date.now() - start);
  await desktop.waitForTimeout(650);
  await desktop.mouse.click(215, 410);
  await desktop.keyboard.type('lobster', { delay: 80 });
  const submit = Date.now();
  await desktop.keyboard.press('Enter');
  await title(desktop, 'Handoff complete');
  console.log('Enter to parent confirmation title (ms):', Date.now() - submit);
}

// Emulate touches on the viewer only. The title changes inside the shared
// Chromium, proving we scrolled the remote page and not the local viewport.
async function mobileHandoff(page) {
  await title(page, 'LobsterLink handoff');
  await page.waitForTimeout(1600);
  const touch = await page.context().newCDPSession(page);
  async function swipe(from, to) {
    for (let i = 0; i <= 10; i++) {
      await touch.send('Input.dispatchTouchEvent', {
        type: i ? 'touchMove' : 'touchStart',
        touchPoints: [{x:170, y:from+(to-from)*i/10}]
      });
      await page.waitForTimeout(25);
    }
    await touch.send('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
  }
  await swipe(585, 300);
  await page.waitForTimeout(500);
  await title(page, 'Scrolled down');
  await swipe(250, 650);
  await title(page, 'LobsterLink handoff');
  await page.waitForTimeout(500);
  await page.touchscreen.tap(95,510);
  await page.waitForTimeout(950);
  await title(page, 'Verify handoff');
  await page.touchscreen.tap(110,290);
  await page.locator('#ll-type').tap();
  await page.keyboard.insertText('lobster');
  await page.waitForTimeout(400);
  await page.locator('#ll-enter').tap();
  await title(page, 'Handoff complete');
  console.log('Phone swipe down/up, popup tap, IME input and Enter passed');
}

async function direct({ browser, url, password }) {
  async function connect(secret, mobile = false) {
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      isMobile: mobile, hasTouch: mobile
    });
    page.setDefaultTimeout(8000);
    await page.goto(url);
    const input = page.locator('#password');
    await input.waitFor();
    // Keep the access password out of Playwright action logs.
    await input.evaluate((el, value) => { el.value = value; }, secret);
    await input.press('Enter');
    return page;
  }

  const denied = await connect('intentionally-wrong');
  await denied.waitForURL('**/connect.html*');
  assert.equal(await denied.locator('canvas').count(), 0);
  await denied.close();
  console.log('Wrong password rejected');
  const desktop = await connect(password);
  await handoff(desktop);
  await desktop.close();

  const mobile = await connect(password, true);
  await title(mobile, 'Handoff complete');
  await mobile.waitForTimeout(1500);
  if (process.env.SCREENSHOT) await mobile.screenshot({ path: process.env.SCREENSHOT });
  console.log('Session retained after phone-sized reconnect');
}

// Only mock PeerServer rendezvous. WebRTC, DTLS, Xpra and the browser are real.
async function rtc(host) {
  const peers = new Map();
  async function signaling(page) {
    await page.route('https://signal.invalid/**', route => route.fulfill({
      body: crypto.randomUUID(), headers: { 'Access-Control-Allow-Origin': '*' },
    }));
    await page.routeWebSocket('wss://signal.invalid/**', socket => {
      const src = new URL(socket.url()).searchParams.get('id');
      peers.set(src, socket);
      socket.onClose(() => peers.delete(src));
      socket.onMessage(data => {
        const { type, payload, dst } = JSON.parse(data);
        if (type === 'HEARTBEAT') return;
        assert.ok(['OFFER', 'ANSWER', 'CANDIDATE', 'LEAVE'].includes(type));
        peers.get(dst)?.send(JSON.stringify({ src, type, payload }));
      });
      socket.send('{"type":"OPEN"}');
    });
    return { host: 'signal.invalid', port: 443, secure: true, config: { iceServers: [] } };
  }

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'll-viewer-'));
  const root = path.join(temp, 'www');
  try {
    execFileSync(path.join(__dirname, 'build-viewer'), [process.env.XPRA_HTML, root]);
    const { fragment, ended } = await relay(host, signaling);
    const mobile = process.argv[2] === 'mobile';
    const page = await host.browser.newPage(mobile ? {
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
      userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
    } : { viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(12000);
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      const file = path.join(root, url.pathname);
      if (url.origin !== 'https://viewer.invalid' || !fs.existsSync(file)) return route.abort();
      return route.fulfill({ path: file });
    });
    await page.routeWebSocket('**/*', () => { throw Error('Unexpected viewer socket'); });
    await page.addInitScript(options => { window.LL_PEER_OPTIONS = options; }, await signaling(page));
    await page.goto('https://viewer.invalid/index.html' + fragment);
    await (mobile ? mobileHandoff(page) : handoff(page));
    assert.equal(new URL(page.url()).hash, '');
    await page.locator('#ll-end').click();
    await page.locator('canvas').first().waitFor({ state: 'detached' });
    await Promise.race([ended, page.waitForTimeout(5000).then(() => { throw Error('Relay still active'); })]);
    console.log('WebRTC handoff complete, invite removed and viewer disconnected');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

withHost(['rtc', 'mobile'].includes(process.argv[2]) ? rtc : direct).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
