"""uv run --no-project xpra/control_test.py (Linux, Chrome and Node).

Real CDP and IPC. Replace only the Xpra launcher and WebRTC endpoint in an
isolated copy so tests never need sudo, external signaling, or a Node server.
"""
import concurrent.futures
import http.client
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import time
import unittest

HERE = Path(__file__).resolve().parent
IP = '127.0.0.1'
GATE = (IP, 19222)
HOST = """#!/usr/bin/python3
import os, select, subprocess, sys
assert os.environ['LL_STOP_ON_EOF'] == '1'
chrome = subprocess.Popen([os.environ['LL_CHROME'], '--headless', '--no-first-run',
    '--disable-background-networking', '--user-data-dir=' + os.environ['LL_PROFILE'],
    '--remote-debugging-port=' + os.environ['LL_CDP_PORT'], 'about:blank'],
    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL)
try:
    print('Viewer: http://127.0.0.1:14500/')
    print('Password: ' + 'b' * 64, flush=True)
    while chrome.poll() is None and not select.select([sys.stdin], [], [], .05)[0]:
        pass
finally:
    chrome.terminate()
    chrome.wait()
"""
RELAY = """
exports.relay = async ({ browser, url, password }) => {
  if (!browser || password !== 'b'.repeat(64) || url !== 'http://127.0.0.1:14500/') throw Error();
  // CDP must already be inaccessible by the time a relay starts.
  if (process.env.LL_EXISTING_GATE) {
    const tabs = await fetch('http://127.0.0.1:19222/json/list').catch(() => null);
    if (tabs?.ok) throw Error('Agent still connected');
  } else {
    await new Promise((resolve, reject) => {
      const client = require('node:net').connect(19222, '127.0.0.1', reject);
      client.on('error', resolve);
    });
  }
  const fs = require('node:fs');
  if (fs.existsSync('fail')) throw Error(password);
  const suffix = fs.existsSync('turn') ? '&turn=e30' : '';
  return { fragment: '#xpra=test&key=' + 'a'.repeat(64) + suffix, ended: new Promise(resolve => {
    const id = setInterval(() => {
      if (fs.existsSync('disconnect') || fs.existsSync('expire')) {
        clearInterval(id);
        resolve(fs.existsSync('expire') ? 'Invitation expired' : 'Session closed');
      }
    }, 20).unref();
  }) };
};
"""


class ControllerCase(unittest.TestCase):
    existing = False
    short_lease = False

    def setUp(self):
        directory = tempfile.TemporaryDirectory(dir='/tmp')
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        for name in ('control.py', 'control.cjs'):
            shutil.copy(HERE / name, self.root)
        (self.root / 'host').write_text(HOST)
        (self.root / 'host').chmod(0o700)
        (self.root / 'relay.cjs').write_text(RELAY)
        modules = self.root / 'node_modules'
        modules.mkdir()
        (modules / 'playwright.js').write_text(
            'exports.chromium = { launch: async () => ({ close: async () => {} }) };')
        self.env = dict(os.environ, TMPDIR=str(self.root), XDG_RUNTIME_DIR=str(self.root),
                        LL_PROFILE=str(self.root / 'profile'),
                        LL_CHROME=os.environ.get('LL_CHROME', '/usr/bin/google-chrome-stable'))
        self.env.pop('VIEWER_URL', None)
        self.env.pop('LL_EXISTING_GATE', None)
        if self.existing:
            self.env['LL_EXISTING_GATE'] = str(GATE[1])
        if self.short_lease:
            controller = self.root / 'control.py'
            source = controller.read_text()
            self.assertIn('SHARE_LIMIT = 20 * 60', source)
            controller.write_text(source.replace('SHARE_LIMIT = 20 * 60', 'SHARE_LIMIT = 1'))
        self.assertEqual(self.cli('start', '--user'), 'agent')
        self.addCleanup(self.cli, 'stop')

    def cli(self, *args, error=False):
        proc = subprocess.run(['node', 'control.cjs', *args], cwd=self.root, env=self.env,
                              capture_output=True, timeout=60, text=True)
        self.assertNotIn('b' * 64, proc.stderr + proc.stdout)
        self.assertNotIn('a' * 64, proc.stderr)
        if error is None:
            return proc.returncode, proc.stdout.strip(), proc.stderr.strip()
        self.assertEqual(proc.returncode, int(error), proc.stderr)
        return proc.stdout.strip()

    def get(self, path, headers=None):
        conn = http.client.HTTPConnection(*GATE, timeout=3)
        try:
            conn.connect()  # Existing mode must reserve the agent port even while sharing.
            try:
                conn.request('GET', path, headers=headers or {})
                response = conn.getresponse()
                return response.status, response.read()
            except (ConnectionResetError, BrokenPipeError):
                return None, b''
        finally:
            conn.close()

    def endpoint(self):
        status, body = self.get('/json/version')
        self.assertEqual(status, 200)
        url = json.loads(body)['webSocketDebuggerUrl']
        self.assertTrue(url.startswith('ws://127.0.0.1:19222/devtools/browser/'))
        return url


class ControlTest(ControllerCase):
    def blocked(self):
        with self.assertRaises(ConnectionRefusedError):
            socket.create_connection(GATE, timeout=1).close()

    def test_handoff(self):
        original = self.endpoint()
        self.cli('start', '--user', error=True)
        with socket.create_connection(GATE, timeout=3) as active:
            request = (f'GET {original.split(":19222")[1]} HTTP/1.1\r\n'
                       'Host: 127.0.0.1:19222\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n'
                       'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n')
            active.sendall(request.encode())
            response = b''
            while not response.endswith(b'\r\n\r\n'):
                chunk = active.recv(4096)
                self.assertTrue(chunk)
                response += chunk
            self.assertIn(b'101', response)
            with concurrent.futures.ThreadPoolExecutor() as pool:
                jobs = [pool.submit(self.cli, 'share', error=None) for _ in range(2)]
                success, failure = sorted(job.result() for job in jobs)
            self.assertEqual(failure, (1, '', 'error: already sharing'))
            code, link, err = success
            self.assertEqual((code, err), (0, ''))
            self.assertEqual(link, 'https://lobsterlink-v2-pilot.onrender.com/index.html#xpra=test&key=' + 'a' * 64)
            self.assertEqual(active.recv(1), b'')
        self.blocked()
        self.assertEqual(self.cli('status'), 'sharing')
        self.cli('resume', error=True)
        self.assertEqual(self.cli('revoke'), 'paused')
        self.blocked()
        self.assertEqual(self.cli('resume'), 'agent')
        self.assertEqual(original, self.endpoint())
        (self.root / 'turn').touch()
        self.assertTrue(self.cli('share').endswith('&turn=e30'))
        (self.root / 'disconnect').touch()
        for _ in range(20):
            if self.cli('status') == 'paused':
                break
            time.sleep(.1)
        self.assertEqual(self.cli('status'), 'paused')
        self.blocked()
        self.assertEqual(self.cli('resume'), 'agent')
        self.assertEqual(original, self.endpoint())
        (self.root / 'fail').touch()
        self.cli('share', error=True)
        self.blocked()
        self.assertEqual(self.cli('status'), 'paused')
        self.assertEqual(self.cli('resume'), 'agent')
        self.assertEqual(self.cli('stop'), 'stopped')
        self.blocked()
        self.assertEqual(self.cli('status'), 'stopped')
        self.assertEqual(self.cli('start', '--user'), 'agent')


class ExistingCase(ControllerCase):
    existing = True

    def guarded(self, original):
        for version_path in ('/json/version', '/json/version/'):
            status, body = self.get(version_path)
            self.assertEqual(status, 200)
            self.assertEqual(json.loads(body), {'Browser': 'LobsterLink sharing'})
        self.assertNotIn(b'webSocketDebuggerUrl', body)
        self.assertNotEqual(self.get('/json/list')[0], 200)
        # Deny direct use of a previously discovered debugger URL too.
        status, _ = self.get(original.split(':19222')[1], {
            'Connection': 'Upgrade', 'Upgrade': 'websocket', 'Sec-WebSocket-Version': '13',
            'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        })
        self.assertNotEqual(status, 101)

    def recovered(self, original):
        # No IPC calls until Chrome itself answers. A status-triggered recovery
        # would strand unattended automation overnight.
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            status, body = self.get('/json/version')
            if status == 200 and b'webSocketDebuggerUrl' in body:
                break
            time.sleep(.05)
        self.assertEqual(self.endpoint(), original)
        self.assertEqual(self.cli('status'), 'agent')


class ExistingControlTest(ExistingCase):
    def test_disconnect_and_expiry(self):
        original = self.endpoint()
        for event in ('disconnect', 'expire'):
            with self.subTest(event=event):
                self.cli('share')
                self.guarded(original)
                (self.root / event).touch()
                self.recovered(original)
                (self.root / event).unlink()

    def test_failed_invitation_and_repeated_revoke(self):
        original = self.endpoint()
        (self.root / 'fail').touch()
        self.cli('share', error=True)
        self.recovered(original)
        (self.root / 'fail').unlink()
        self.cli('share')
        self.assertEqual(self.cli('revoke'), 'agent')
        self.cli('share')
        self.cli('resume', error=True)
        self.assertEqual(self.cli('status'), 'sharing')
        self.guarded(original)  # The previous worker's exit cannot reopen this share.
        self.assertEqual(self.cli('revoke'), 'agent')
        self.assertEqual(self.cli('revoke'), 'agent')
        self.recovered(original)


class ExistingLeaseTest(ExistingCase):
    short_lease = True

    def test_stalled_relay(self):
        original = self.endpoint()
        self.cli('share')
        self.guarded(original)
        self.recovered(original)  # No relay end signal or manual revoke.


if __name__ == '__main__':
    unittest.main()
