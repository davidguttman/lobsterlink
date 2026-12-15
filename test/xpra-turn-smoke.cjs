// Optional integration test. Run with a disposable relayOnly config; see xpra/TURN.md.
// Mock PeerServer and Xpra only. Both Chromium contexts use real TURN and DTLS.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { relay } = require('../xpra/relay.cjs');
const { loadTurn } = require('../xpra/turn.cjs');
const path = require('node:path');

async function verify(browser) {
  const peers = new Map();
  const messages = [];
  const relayed = new Set();
  async function newPage() {
    const page = await browser.newPage();
    await page.route('https://0.peerjs.com/**', route => route.fulfill({
      body: crypto.randomUUID(), headers: { 'Access-Control-Allow-Origin': '*' },
    }));
    await page.routeWebSocket('wss://0.peerjs.com/**', socket => {
      const src = new URL(socket.url()).searchParams.get('id');
      peers.set(src, socket);
      socket.onMessage(data => {
        messages.push(data);
        const { type, payload, dst } = JSON.parse(data);
        if (type === 'HEARTBEAT') return;
        if (type === 'CANDIDATE') {
          assert.match(payload.candidate.candidate, / typ relay /);
          relayed.add(src);
        }
        peers.get(dst)?.send(JSON.stringify({ src, type, payload }));
      });
      socket.send('{"type":"OPEN"}');
    });
    await page.routeWebSocket('ws://127.0.0.1:14500/**', () => {});
    return page;
  }
  const password = 'a'.repeat(64);
  const { fragment, ended } = await relay({ browser: { newPage }, url: 'http://127.0.0.1:14500/', password });
  const page = await newPage();
  await page.route('https://viewer.invalid/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto('https://viewer.invalid/' + fragment);
  for (const file of ['xpra/viewer.js', 'lib/peerjs.min.js', 'xpra/rtc.js']) {
    await page.addScriptTag({ path: path.resolve(__dirname, '..', file) });
  }
  assert.ok(!new URL(page.url()).hash);
  await page.evaluate(() => {
    window.client = null;
    LobsterViewer.start(value => { window.received = value; });
  });
  await page.waitForFunction(() => window.received, null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => window.received), password);
  assert.equal(relayed.size, 2);
  const params = new URLSearchParams(fragment.slice(1));
  const grant = JSON.parse(Buffer.from(params.get('turn'), 'base64url'));
  for (const secret of [password, params.get('key'), params.get('turn'), grant.credential, grant.username]) {
    assert.ok(!messages.join('').includes(secret));
  }
  await page.evaluate(() => LobsterViewer.stop());
  await ended;
  console.log('Both peers relayed, signaling clean, password delivered and fragment removed.');
}

async function main() {
  assert.ok(loadTurn()?.host.relayOnly, 'Requires a temporary relayOnly config');
  const browser = await chromium.launch({ executablePath: '/usr/bin/chromium' });
  try {
    await verify(browser);
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error('TURN smoke failed:', error.name); process.exitCode = 1; });
