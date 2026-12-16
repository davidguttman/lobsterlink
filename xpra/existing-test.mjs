// Real OpenClaw launcher + Chrome + Xpra, without touching a Gateway.
// Dispatch status/tabs in process. The CLI shim returns the last status response;
// config commands run against the actual CLI with an isolated config file.
import { execFileSync } from 'node:child_process';
import { readlinkSync, readFileSync, mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = mkdtempSync('/tmp/ll-existing-');
const cli = path.join(import.meta.dirname, 'existing');
const source = path.join(process.env.OC_SOURCE, 'extensions/browser/src/browser');
const port = 29327;
const url = 'http://127.0.0.1:' + port;
Object.assign(process.env, {
  OPENCLAW_CONFIG_PATH: root + '/openclaw.json', OPENCLAW_STATE_DIR: root, HOME: root, XDG_CONFIG_HOME: root, XDG_CACHE_HOME: root,
  PATH: root + ':' + process.env.PATH,
});
const original = { browser: { headless: true, profiles: { other: { cdpPort: 29326 } } } };
if (process.env.LL_EXPLICIT) original.browser.profiles.openclaw = { cdpPort: port, headless: true };
writeFileSync(root + '/openclaw.json', JSON.stringify(original));
writeFileSync(root + '/openclaw', `#!/bin/sh
if test "$1" = config; then exec node "$OC_SOURCE/openclaw.mjs" "$@"; fi
test "$*" = "browser --browser-profile openclaw status --json" || exit 2
cat "$HOME/status.json"
`, { mode: 0o700 });
function run(...args) {
  return execFileSync(cli, args, { encoding: 'utf8', stdio: 'pipe', timeout: 65000 }).trim();
}
const { resolveBrowserConfig, resolveProfile } = await import(source + '/config.ts');
const { isChromeCdpReady } = await import(source + '/chrome.ts');
const { createBrowserRouteContext } = await import(source + '/server-context.ts');
const { createBrowserRouteDispatcher } = await import(source + '/routes/dispatcher.ts');
function routes(resolved) {
  const state = { resolved, profiles: new Map() };
  const ctx = createBrowserRouteContext({ getState: () => state });
  ctx.forProfile('openclaw');
  const api = createBrowserRouteDispatcher(ctx);
  return async (path = '/', busy = false) => {
    const method = ['/start', '/stop', '/tabs/open'].includes(path) ? 'POST' : 'GET';
    const body = path === '/tabs/open' ? { url: 'about:blank' } : undefined;
    const result = await api.dispatch({ method, path, body, query: { profile: 'openclaw' } });
    if (busy) {
      assert.notEqual(result.status, 200);
      assert.match(JSON.stringify(result.body), /Port 29327 is in use/);
      return;
    }
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body;
  };
}
const cfg = resolveBrowserConfig({ headless: true, executablePath: process.env.LL_TEST_CHROME || '/usr/bin/chromium',
  profiles: { openclaw: { cdpPort: port } } });
const profile = resolveProfile(cfg, 'openclaw');
const status = options => writeFileSync(root + '/status.json', JSON.stringify({
  profile: profile.name, cdpPort: port, cdpUrl: profile.cdpUrl, driver: profile.driver,
  engine: profile.engine, transport: 'cdp', noSandbox: false, ...options,
}));
const cookie = { name: 'll-existing', value: 'original', url: 'https://example.org/',
  expires: Math.floor(Date.now()/1000) + 600 };
async function check(value) {
  const browser = await chromium.connectOverCDP(url);
  try {
    const context = browser.contexts()[0];
    if (value) assert.equal((await context.cookies(cookie.url)).find(c => c.name === cookie.name)?.value, value);
    if (value !== 'after') await context.addCookies([{ ...cookie, value: value ? 'after' : 'original' }]);
  } finally { await browser.close(); }
}
const request = routes(cfg);
async function live() {
  const agent = await chromium.connectOverCDP(url);
  const page = agent.contexts()[0].pages()[0];
  await page.goto(new URL('./demo.html', import.meta.url).href);
  const viewer = await chromium.launch({ executablePath: '/usr/bin/chromium', chromiumSandbox: true });
  try {
    const invite = run('share');
    assert.equal((await fetch(url + '/json/list')).status, 503);
    for (let i = 0; i < 3; ++i) await request('/start', true);
    const desktop = await viewer.newPage({ viewport: { width: 1280, height: 800 } });
    desktop.setDefaultTimeout(20000);
    await desktop.goto(invite).catch(() => { throw Error('Viewer unavailable'); });
    const title = text => desktop.waitForFunction(t => document.body.innerText.includes(t), text);
    await title('LobsterLink handoff');
    assert.equal(agent.isConnected(), false);
    await desktop.waitForTimeout(1600);
    await desktop.mouse.click(504, 568);
    await title('Verify handoff');
    await desktop.waitForTimeout(650);
    await desktop.mouse.click(215, 410);
    await desktop.keyboard.type('lobster', { delay: 80 });
    await desktop.keyboard.press('Enter');
    await title('Handoff complete');
    await desktop.locator('#ll-end').click();
    for (let i = 0; i < 40 && !await isChromeCdpReady(url); ++i) await delay(200);
    await request('/start');
    assert.equal(run('status'), 'agent');
    const back = await chromium.connectOverCDP(url);
    try { assert.equal(await back.contexts()[0].pages()[0].title(), 'Handoff complete'); }
    finally { await back.close(); }
    console.log('Live WebRTC: agent disconnected, popup, iframe input, end, automatic return passed');
  } finally {
    await viewer.close();
    await agent.close();
  }
}
let managedRunning = false;
try {
  await request('/start');
  managedRunning = true;
  await check();
  const managed = await request();
  status({ ...managed, cdpPort: port + 1, cdpUrl: 'http://127.0.0.1:' + (port + 1) });
  assert.throws(() => run('prepare'), /do not match/);
  status(managed);
  console.log(run('prepare'));
  assert.equal(run('profile'), 'openclaw');
  assert.throws(() => run('start'), /stopped managed/);
  status({ ...managed, running: false, pid: null });
  assert.throws(() => run('start'), /locked/);
  assert((await request('/stop')).stopped);
  managedRunning = false;
  const stopped = await request();
  status({ ...stopped, attachOnly: true, headless: false });
  assert.throws(() => run('start'), /legacy override/);
  status(stopped);
  assert.equal(run('start'), 'agent');
  await request('/start');
  assert(await isChromeCdpReady(profile.cdpUrl));
  assert((await request('/tabs')).tabs.length);
  await check('original');
  console.log('Original profile cookie verified via Xpra-backed Chrome');
  if (process.env.LL_LIVE) await live();
  assert.equal(run('revoke'), 'agent');
  assert((await request()).running);
  await check('after');
  if (process.env.LL_CRASH) {
    // Fault injection only against the private test controller. Pin the
    // process via the peer credentials of this run's unique Unix socket.
    execFileSync('/usr/bin/python3', ['-I', '-c', `
import os, signal, socket, struct, sys
s = socket.socket(socket.AF_UNIX)
s.connect(sys.argv[1] + '/control.sock')
pid, uid, _ = struct.unpack('3i', s.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
fd = os.pidfd_open(pid)
args = open(f'/proc/{pid}/cmdline', 'rb').read().split(b'\\0')
if uid != os.getuid() or args[:6] != [b'/usr/bin/python3', b'-I', b'-B', b'-u',
                                      os.fsencode(sys.argv[2]), os.fsencode(sys.argv[1])]:
    raise RuntimeError('Unexpected controller')
signal.pidfd_send_signal(fd, signal.SIGKILL)
`, root + '/.local/state/lobsterlink-existing/lobsterlink-' + process.getuid(),
      path.join(import.meta.dirname, 'control.py')]);
    for (let i = 0; i < 100; i++) {
      try { readlinkSync(managed.userDataDir + '/SingletonLock'); }
      catch (err) { if (err.code === 'ENOENT') break; throw err; }
      await delay(100);
    }
  } else {
    const external = await chromium.connectOverCDP(url);
    const pages = external.contexts()[0].pages();
    assert.equal(pages.length, 1);
    await pages[0].close();
    await external.close();
  }
  for (let i = 0; i < 60 && run('status') !== 'stopped'; ++i) await delay(200);
  assert.equal(run('status'), 'stopped');
  const opened = await request('/tabs/open');
  managedRunning = true;
  const restarted = await request();
  assert(restarted.running && restarted.headless && !restarted.attachOnly && restarted.pid);
  assert((await request('/tabs')).tabs.some(t => t.targetId === opened.targetId));
  await check('after');
  run('forget');
  assert.equal(readFileSync(root + '/openclaw.json', 'utf8'), JSON.stringify(original));
  assert(!existsSync(root + '/.local/state/lobsterlink-existing/browser.json'));
  console.log(process.env.LL_CRASH ? 'Controller crash:' : 'Last tab closed:',
    'managed headless relaunch, saved cookie and unchanged config verified');
} finally {
  if (managedRunning) await request('/stop');
  else if (run('status') !== 'stopped') run('stop');
  rmSync(root, { recursive: true, force: true });
}
