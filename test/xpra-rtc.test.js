import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EventEmitter, once } from 'node:events';
import '../xpra/rtc.js';

// In-memory signaling/channel pair; proofs use real Web Crypto.
const peers = new Map();
let nextId;
const sdp = byte => ({ sdp: 'a=fingerprint:sha-256 ' + Array(32).fill(byte).join(':') });
class Peer extends EventEmitter {
  constructor({ mismatch } = {}) {
    super();
    this.id = 'peer-' + nextId++;
    this.mismatch = mismatch;
    this.links = new Set();
    peers.set(this.id, this);
    queueMicrotask(() => this.emit('open', this.id));
  }
  connect(id, opts) {
    const host = peers.get(id);
    if (!host) return;
    const pair = [host, this].map((peer, i) => {
      const conn = Object.assign(new EventEmitter(), opts);
      peer.links.add(conn);
      conn.peerConnection = {
        currentLocalDescription: sdp(i ? 'aa' : 'bb'),
        currentRemoteDescription: sdp(i ? this.mismatch ? 'cc' : 'bb' : 'aa')
      };
      conn.dataChannel = {
        ordered: true, bufferedAmount: 0, readyState: 'open',
        send(data) {
          const buf = new Uint8Array(data).slice().buffer;
          queueMicrotask(() => pair[1 - i].emit('data', buf));
        }
      };
      conn.close = () => {
        if (conn.dataChannel.readyState === 'closed') return;
        conn.dataChannel.readyState = 'closed';
        conn.emit('close');
        pair[1 - i].close();
      };
      return conn;
    });
    queueMicrotask(() => {
      host.emit('connection', pair[0]);
      for (const c of pair) if (c.dataChannel.readyState === 'open') c.emit('open');
    });
    return pair[1];
  }
  destroy() {
    peers.delete(this.id);
    for (const c of this.links) c.close();
  }
}

function endpoint(fragment, peerOptions) {
  const events = new EventEmitter();
  const revoke = LL[fragment ? 'join' : 'host']({
    fragment, peerOptions,
    onInvite: value => events.emit('invite', value),
    onOpen: stream => {
      stream.ondata = bytes => events.emit('bytes', bytes);
      events.emit('open', stream);
    },
    onEnd: reason => events.emit('end', reason)
  });
  return { events, revoke };
}

beforeEach(() => {
  nextId = 0;
  vi.stubGlobal('Peer', Peer);
});
afterEach(() => {
  for (const peer of peers.values()) peer.destroy();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('denies wrong keys and substituted fingerprints without consuming the link', async () => {
  const host = endpoint();
  const [fragment] = await once(host.events, 'invite');
  const opened = vi.fn();
  host.events.on('open', opened);
  const bad = fragment.slice(0, -1) + (fragment.endsWith('0') ? '1' : '0');
  for (const viewer of [() => endpoint(bad), () => endpoint(fragment, { mismatch: true })]) {
    expect(await once(viewer().events, 'end')).toEqual(['Authentication failed']);
    expect(opened).not.toHaveBeenCalled();
  }
  const viewer = endpoint(fragment);
  await once(viewer.events, 'open');
  expect(opened).toHaveBeenCalledOnce();
  await once(endpoint(fragment).events, 'end');
  expect(opened).toHaveBeenCalledOnce();
  const closed = once(viewer.events, 'end');
  host.revoke();
  await closed;
  expect(peers.size).toBe(0);
  expect(await once(endpoint(fragment).events, 'end')).toEqual(['Connection failed']);
});

it('expires unused links after five minutes', async () => {
  vi.useFakeTimers();
  const host = endpoint();
  await once(host.events, 'invite');
  const end = vi.fn();
  host.events.on('end', end);
  vi.advanceTimersByTime(299999);
  expect(end).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(end).toHaveBeenCalledWith('Invitation expired');
  expect(peers.size).toBe(0);
});

it('chunks in order, respects backpressure and closes on queue overflow', async () => {
  const host = endpoint();
  const [fragment] = await once(host.events, 'invite');
  const viewer = endpoint(fragment);
  const [stream] = await once(viewer.events, 'open');
  const [link] = peers.get('peer-1').links;
  const data = Uint8Array.from({ length: 65537 }, (_, i) => i % 251);
  const chunks = [];
  host.events.on('bytes', bytes => chunks.push(bytes));
  link.dataChannel.bufferedAmount = 1024 * 1024;
  stream.send(data.buffer);
  await Promise.resolve();
  expect(chunks).toHaveLength(0);
  link.dataChannel.bufferedAmount = 0;
  link.dataChannel.onbufferedamountlow();
  await Promise.resolve();
  expect(chunks.map(c => c.length)).toEqual([16384, 16384, 16384, 16384, 1]);
  expect(Buffer.concat(chunks).equals(data)).toBe(true);
  stream.send(new Uint8Array(16 * 1024 * 1024 + 1));
  expect(peers.size).toBe(0);
});
