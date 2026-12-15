// Real OpenClaw launcher + Chrome + Xpra, without touching a Gateway.
// Dispatch status/tabs in process. The CLI shim returns the last status response;
// config commands run against the actual CLI with an isolated config file.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import path from 'node:path';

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
const { launchOpenClawChrome, stopOpenClawChrome, isChromeCdpReady } = await import(source + '/chrome.ts');
const { createBrowserRouteContext } = await import(source + '/server-context.ts');
const { createBrowserRouteDispatcher } = await import(source + '/routes/dispatcher.ts');
function routes(resolved, running) {
  const state = { resolved, profiles: new Map() };
  const ctx = createBrowserRouteContext({ getState: () => state });
  ctx.forProfile('openclaw');
  if (running) state.profiles.get('openclaw').running = running;
  const api = createBrowserRouteDispatcher(ctx);
  return async (path = '/') => {
    const result = await api.dispatch({ method: 'GET', path, query: { profile: 'openclaw' } });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body;
  };
}
const cfg = resolveBrowserConfig({ headless: true, executablePath: '/usr/bin/chromium',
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
async function live() {
  const agent = await chromium.connectOverCDP(url);
  const page = agent.contexts()[0].pages()[0];
  await page.goto(new URL('./demo.html', import.meta.url).href);
  const viewer = await chromium.launch({ executablePath: '/usr/bin/chromium', chromiumSandbox: true });
  try {
    const invite = run('share');
    await assert.rejects(fetch(url + '/json/version'));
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
    for (let i = 0; i < 30 && run('status') === 'sharing'; i++) await desktop.waitForTimeout(200);
    assert.equal(run('status'), 'paused');
    assert.equal(run('resume'), 'agent');
    const back = await chromium.connectOverCDP(url);
    try { assert.equal(await back.contexts()[0].pages()[0].title(), 'Handoff complete'); }
    finally { await back.close(); }
    console.log('Live WebRTC: agent disconnected, popup, iframe input, end, explicit resume passed');
  } finally {
    await viewer.close();
    await agent.close();
  }
}
let running, started = false;
try {
  running = await launchOpenClawChrome(cfg, profile);
  await check();
  const managed = await routes(cfg, running)();
  status({ ...managed, cdpPort: port + 1, cdpUrl: 'http://127.0.0.1:' + (port + 1) });
  assert.throws(() => run('prepare'), /do not match/);
  status(managed);
  console.log(run('prepare'));
  assert.equal(run('profile'), 'openclaw');
  assert.throws(() => run('start'), /attach-only/);
  const attached = resolveProfile(resolveBrowserConfig({ headless: true, profiles: {
    openclaw: { cdpPort: port, headless: false, attachOnly: true } } }), 'openclaw');
  status({ running: false, headless: attached.headless, attachOnly: attached.attachOnly, pid: null });
  assert.throws(() => run('start'), /locked/);
  await stopOpenClawChrome(running);
  running = undefined;
  status(await routes(cfg)());
  run('enable');
  const actual = resolveBrowserConfig(JSON.parse(execFileSync('openclaw', ['config', 'get', 'browser', '--json'])));
  const request = routes(actual);
  status(await request());
  assert.equal(run('start'), 'agent');
  started = true;
  assert(await isChromeCdpReady(attached.cdpUrl));
  assert((await request('/tabs')).tabs.length);
  await check('original');
  console.log('Original profile cookie verified via Xpra-backed Chrome');
  if (process.env.LL_LIVE) await live();
  assert.equal(run('revoke'), 'paused');
  await assert.rejects(fetch(url + '/json/version'));
  assert.equal(run('resume'), 'agent');
  assert((await request()).running);
  await check('after');
  assert.equal(run('stop'), 'stopped');
  started = false;
  status(await request());
  assert.throws(() => run('forget'), /Restore profile/);
  const field = 'browser.profiles.openclaw.headless';
  execFileSync('openclaw', ['config', 'set', field, 'true', '--strict-json'], { stdio: 'pipe' });
  assert.throws(() => run('restore'), /settings changed/);
  execFileSync('openclaw', ['config', 'set', field, 'false', '--strict-json'], { stdio: 'pipe' });
  run('restore');
  run('forget');
  assert.deepEqual(JSON.parse(execFileSync('openclaw', ['config', 'get', 'browser', '--json'])), original.browser);
  assert(!existsSync(root + '/.local/state/lobsterlink-existing/browser.json'));
  running = await launchOpenClawChrome(cfg, profile);
  await check('after');
  console.log('Same profile, cookie write survived rollback to headless OpenClaw');
} finally {
  if (started) run('stop');
  if (running) await stopOpenClawChrome(running);
  rmSync(root, { recursive: true, force: true });
}
