#!/usr/bin/env node
// CLI client only. Python owns both listeners; a disposable Node worker runs
// the Playwright relay. Credentials never go in argv, state files or logs.
const { spawn } = require('node:child_process');
const { lstatSync } = require('node:fs');
const { connect } = require('node:net');
const { createInterface } = require('node:readline');
const path = require('node:path');

async function worker() {
  let revoke;
  const revoked = new Promise(resolve => { revoke = resolve; });
  process.stdin.on('end', revoke);
  const input = createInterface({ input: process.stdin });
  const host = JSON.parse(await new Promise(resolve => input.once('line', resolve)));
  const viewer = new URL(process.env.VIEWER_URL || 'https://lobsterlink-v2-pilot.onrender.com/index.html');
  if (viewer.protocol !== 'https:' || viewer.username || viewer.password || viewer.search || viewer.hash) {
    throw Error('Invalid viewer');
  }
  const { chromium } = require('playwright');
  const { relay } = require('./relay.cjs');
  const browser = await chromium.launch({
    chromiumSandbox: true,
    executablePath: process.env.LL_CHROME || '/usr/bin/google-chrome-stable',
  });
  try {
    const invite = await Promise.race([relay({ browser, ...host, rambly: true }), revoked]);
    if (invite) {
      viewer.hash = invite.fragment;
      process.stdout.write(viewer.href + '\n');
      await Promise.race([invite.ended, revoked]);
    }
  } catch {
    // A failed invitation returns EOF without a link. A failed close must
    // instead produce a nonzero exit so the supervisor refuses to resume.
  } finally {
    await browser.close();
  }
  process.stdin.destroy();
}

async function main(args) {
  const [command, mode] = args;
  if (args.length === 1 && command === '_close') {
    const url = require('node:fs').readFileSync(0, 'utf8');
    if (!/^ws:\/\/127\.0\.0\.1:19223\/devtools\/browser\/[a-f0-9-]+$/.test(url)) throw Error();
    const ws = new WebSocket(url);
    const timeout = setTimeout(() => process.exit(1), 5000);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
    ws.onclose = () => clearTimeout(timeout);
    ws.onerror = () => process.exit(1);
    return;
  }
  if (args.length === 1 && command === '_relay') return worker();
  if (!(args.length === 1 && ['start', 'status', 'share', 'revoke', 'resume', 'stop'].includes(command)) &&
      !(args.length === 2 && command === 'start' && mode === '--user')) {
    console.error('Usage: xpra/control.cjs start [--user] | status | share | revoke | resume | stop');
    process.exitCode = 2;
    return;
  }
  const directory = path.join(process.env.XDG_RUNTIME_DIR || '/tmp', 'lobsterlink-' + process.getuid());
  let reply;
  if (command === 'start') {
    const child = spawn('/usr/bin/python3', ['-I', '-B', '-u', path.join(__dirname, 'control.py'),
      directory, process.execPath, mode || '--sudo'], {
      detached: true, stdio: ['ignore', 'pipe', 'ignore'],
    });
    child.unref();
    reply = child.stdout;
  } else {
    const info = lstatSync(directory);
    if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o7777) !== 0o700) {
      throw Error('Insecure runtime directory');
    }
    reply = connect(path.join(directory, 'control.sock'));
    reply.setTimeout(90000, () => reply.destroy(Error('Timeout')));
    reply.write(command + '\n');
  }
  let line = '';
  for await (const chunk of reply) line += chunk;
  if (!line) throw Error('No response');
  if (line.startsWith('error:')) {
    console.error(line.trim());
    process.exitCode = 1;
  } else {
    process.stdout.write(line);
  }
}

main(process.argv.slice(2)).catch(error => {
  if (process.argv[2] === 'status' && ['ENOENT', 'ECONNREFUSED'].includes(error.code)) {
    console.log('stopped');
    return;
  }
  if (process.argv[2] !== '_relay') console.error('Controller unavailable. Check start or status.');
  process.exitCode = 1;
  process.stdin.destroy();
});
