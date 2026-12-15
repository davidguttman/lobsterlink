import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadTurn } from '../xpra/turn.cjs';
import '../xpra/rtc.js';

const secret = 'a'.repeat(64);
const urls = ['turn:turn.example.org:3478?transport=udp', 'turns:turn.example.org:443?transport=tcp'];
const fragment = '#xpra=host-id&key=' + 'b'.repeat(64);
let dir, file, options;
const write = config => fs.writeFileSync(file, JSON.stringify(config), { mode: 0o600 });
const encode = grant => fragment + '&turn=' + Buffer.from(JSON.stringify(grant)).toString('base64url');

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'll-turn-'));
  file = path.join(dir, 'turn.json');
  options = [];
  vi.stubGlobal('Peer', class extends EventEmitter {
    constructor(opts) { super(); options.push(opts); }
    destroy() {}
  });
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  vi.unstubAllGlobals();
});

it('uses STUN without bundled TURN on both ends by default; preserves explicit setup', () => {
  expect(loadTurn(file)).toBeUndefined();
  const onEnd = vi.fn();
  LL.host({ onEnd })();
  LL.join({ fragment, onEnd })();
  expect(options[0]).toEqual(options[1]);
  expect(options[0].config.iceServers).toEqual([{ urls: 'stun:stun.l.google.com:19302' }]);
  const peerOptions = { secure: true, host: 'signal.invalid', config: { iceServers: [] } };
  LL.host({ onEnd, peerOptions })();
  expect(options[2]).toEqual(peerOptions);
});

it('fails closed on exposed files, symlinks, oversized files and malformed JSON without leaking contents', () => {
  write({ urls, secret });
  fs.chmodSync(file, 0o640);
  expect(() => loadTurn(file)).toThrow(/owner-only/);
  fs.chmodSync(file, 0o600);
  fs.symlinkSync(file, file + '.link');
  expect(() => loadTurn(file + '.link')).toThrow(/non-symlink/);
  fs.writeFileSync(file, 'x'.repeat(4097));
  expect(() => loadTurn(file)).toThrow(/owner-only/);
  fs.writeFileSync(file, secret);
  expect(() => loadTurn(file)).toThrow(/^Cannot parse TURN configuration$/);
});

it('rejects malformed servers, static browser credentials and unknown config fields', () => {
  for (const url of ['stun:host:3478', 'turn:me@host:3478', 'turn:host:0', 'turn:host:65536',
    'turns:host:443?transport=udp', 'turn:host:80/path', 'turn:host:80?password=x']) {
    write({ urls: [url], secret });
    expect(() => loadTurn(file)).toThrow(/Invalid TURN/);
  }
  for (const config of [{ urls, secret: 'weak' }, { urls, secret, credential: 'static' },
    { urls, secret, relayOnly: 'false' }, { urls: [], secret }]) {
    write(config);
    expect(() => loadTurn(file)).toThrow(/Invalid TURN/);
  }
});

it.each([false, true])('mints separate temporary REST grants and applies both (relayOnly=%s)', relayOnly => {
  write({ urls, secret, relayOnly });
  const now = Math.floor(Date.now() / 1000);
  const turn = loadTurn(file);
  expect(turn.host.username).not.toBe(turn.viewer.username);
  expect(turn.host.username).not.toBe(loadTurn(file).host.username);
  expect(JSON.stringify(turn)).not.toContain(secret);
  const onEnd = vi.fn();
  LL.host({ onEnd, turn: turn.host })();
  LL.join({ onEnd, fragment: encode(turn.viewer) })();
  for (const [i, grant] of [turn.host, turn.viewer].entries()) {
    const expiry = Number(grant.username.split(':')[0]);
    expect(expiry - now).toBeGreaterThanOrEqual(1800);
    expect(expiry - now).toBeLessThanOrEqual(1801);
    const credential = createHmac('sha1', secret).update(grant.username).digest('base64');
    const { config } = options[i];
    expect(config.iceTransportPolicy).toBe(relayOnly ? 'relay' : 'all');
    expect(config.iceServers).toHaveLength(relayOnly ? 1 : 2);
    expect(config.iceServers.at(-1)).toEqual({ urls, credential, username: grant.username });
  }
});

it('rejects broken or expired grants before any signaling', () => {
  write({ urls, secret });
  const { viewer } = loadTurn(file);
  for (const link of [fragment + '&turn=***', encode(null), encode({ ...viewer, urls: ['https://invalid'] }),
    encode({ ...viewer, username: '1000000000:' + 'a'.repeat(32) }), encode({ ...viewer, credential: '' })]) {
    const onEnd = vi.fn();
    LL.join({ fragment: link, onEnd })();
    expect(onEnd).toHaveBeenCalledWith('Invalid invitation');
  }
  expect(options).toHaveLength(0);
});
