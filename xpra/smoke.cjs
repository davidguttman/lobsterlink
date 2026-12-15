// Playwright controls only the HTML5 viewer. Chromium inside Xpra has no debug port.
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const assert = require('node:assert/strict');
const path = require('node:path');

async function smoke() {
  const host = spawn(path.join(__dirname, 'host'), [], { stdio: ['ignore', 'pipe', 'inherit'] });
  const stopped = once(host, 'exit');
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
    assert(url && password, 'host did not start');
    browser = await chromium.launch({ executablePath: '/usr/bin/chromium' });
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
    const title = (page, value) => page.waitForFunction(
      s => document.body.innerText.includes(s), value
    );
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
    await desktop.close();

    const mobile = await connect(password, true);
    await title(mobile, 'Handoff complete');
    await mobile.waitForTimeout(1500);
    if (process.env.SCREENSHOT) await mobile.screenshot({ path: process.env.SCREENSHOT });
    console.log('Session retained after phone-sized reconnect');
  } finally {
    host.kill('SIGTERM');
    await Promise.all([stopped, browser?.close()]);
  }
}
smoke().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
