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
import os, subprocess, sys
assert os.environ['LL_STOP_ON_EOF'] == '1'
chrome = subprocess.Popen([os.environ['LL_CHROME'], '--headless', '--no-first-run',
    '--disable-background-networking', '--user-data-dir=' + os.environ['LL_PROFILE'],
    '--remote-debugging-port=' + os.environ['LL_CDP_PORT'], 'about:blank'],
    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL)
try:
    print('Viewer: http://127.0.0.1:14500/')
    print('Password: ' + 'b' * 64, flush=True)
    sys.stdin.read()
finally:
    chrome.terminate()
    chrome.wait()
"""
RELAY = """
exports.relay = async ({ browser, url, password }) => {
  if (!browser || password !== 'b'.repeat(64) || url !== 'http://127.0.0.1:14500/') throw Error();
  // Gate must already be inaccessible by the time a relay starts.
  await new Promise((resolve, reject) => {
    const client = require('node:net').connect(19222, '127.0.0.1', reject);
    client.on('error', resolve);
  });
  const fs = require('node:fs');
  if (fs.existsSync('fail')) throw Error(password);
  const suffix = fs.existsSync('turn') ? '&turn=e30' : '';
  return { fragment: '#xpra=test&key=' + 'a'.repeat(64) + suffix, ended: new Promise(resolve => {
    const id = setInterval(() => {
      if (fs.existsSync('disconnect')) { clearInterval(id); resolve(); }
    }, 20).unref();
  }) };
};
"""


class ControlTest(unittest.TestCase):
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

    def endpoint(self):
        conn = http.client.HTTPConnection(*GATE, timeout=3)
        try:
            conn.request('GET', '/json/version')
            url = json.loads(conn.getresponse().read())['webSocketDebuggerUrl']
            self.assertTrue(url.startswith('ws://127.0.0.1:19222/devtools/browser/'))
            return url
        finally:
            conn.close()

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


if __name__ == '__main__':
    unittest.main()
