// Load after the bundled PeerJS. The signaling service gets a routing ID,
// never the invitation key. Xpra reads a byte stream, not message boundaries.
(() => {
  'use strict';
  const TTL = 5 * 60_000;
  const CHUNK = 16 * 1024;
  const HIGH = 512 * 1024;
  const LABEL = 'lobsterlink-xpra-v1';

  // Only DNS names / IPv4 and explicit ports. No embedded userinfo,
  // paths, arbitrary query strings, or insecure TLS transport combinations.
  function validUrls(urls) {
    return Array.isArray(urls) && urls.length > 0 && urls.length <= 4 && urls.every(url => {
      if (typeof url !== 'string' || url.length > 256) return false;
      const m = /^(turns?):([a-zA-Z0-9.-]+):([1-9]\d{0,4})(?:\?transport=(tcp|udp))?$/.exec(url);
      return m && Number(m[3]) <= 65535 && !(m[1] === 'turns' && m[4] === 'udp') &&
        m[2].split('.').every(part => /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(part));
    });
  }
  // Rambly usernames are valid only for this exact pair of TURN transports.
  function validRambly({ urls, username, credential }) {
    const expiry = typeof username === 'string' && /^\d{10}:rambly$/.test(username) &&
      Number(username.slice(0, 10));
    const now = Date.now() / 1000;
    return expiry > now && expiry <= now + 3600 + 60 &&
      Array.isArray(urls) && urls.length === 2 &&
      urls.includes('turn:turn.spa.sh:3478?transport=udp') &&
      urls.includes('turn:turn.spa.sh:3478?transport=tcp') &&
      // Canonical base64 for a 20-byte HMAC-SHA1 digest.
      typeof credential === 'string' && /^[A-Za-z0-9+/]{26}[AEIMQUYcgkosw048]=$/.test(credential);
  }
  // Shared with the Node-side config reader without adding a viewer asset.
  if (typeof module !== 'undefined' && module.exports) module.exports = { validUrls, validRambly };

  function iceConfig(grant) {
    // Replace PeerJS's built-in shared TURN accounts; retain direct STUN.
    const iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
    if (!grant) return { iceServers };
    const { urls, username, credential, relayOnly } = grant;
    const local = validUrls(urls) &&
      typeof username === 'string' && /^\d{10}:[a-f0-9]{32}$/.test(username) &&
      Number(username.slice(0, 10)) > Date.now() / 1000 &&
      typeof credential === 'string' && /^[A-Za-z0-9+/]{27}=$/.test(credential);
    if (typeof relayOnly !== 'boolean' || (!local && !validRambly(grant))) {
      throw Error('Invalid TURN grant');
    }
    if (relayOnly) iceServers.length = 0;
    iceServers.push({ urls, username, credential });
    return { iceServers, iceTransportPolicy: relayOnly ? 'relay' : 'all' };
  }

  function fingerprint({ sdp }) {
    const lines = sdp.split(/\r?\n/).filter(line => line.startsWith('a=fingerprint:'));
    if (lines.length !== 1 || !/^a=fingerprint:sha-256 (?:[\da-f]{2}:){31}[\da-f]{2}$/i.test(lines[0])) {
      throw Error('Expected one SHA-256 fingerprint');
    }
    return lines[0].toLowerCase();
  }

  // Bind both role-specific proofs to *this* DTLS session. A signaling
  // intermediary terminating two separate channels cannot relay the proofs.
  function proofs(connection, hosting, id, secret) {
    const pc = connection.peerConnection;
    const local = fingerprint(pc.currentLocalDescription);
    const remote = fingerprint(pc.currentRemoteDescription);
    const pair = hosting ? [local, remote] : [remote, local];
    const input = role => new TextEncoder().encode([LABEL, role, id, ...pair].join('\n'));
    const key = crypto.subtle.importKey('raw', new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    return {
      sign: async () => crypto.subtle.sign('HMAC', await key, input(hosting ? 'host' : 'viewer')),
      verify: async bytes => crypto.subtle.verify('HMAC', await key, bytes, input(hosting ? 'viewer' : 'host'))
    };
  }

  function byteStream(channel, close) {
    const pending = [];
    let queued = 0;
    function drain() {
      try {
        while (pending.length && channel.bufferedAmount < HIGH) {
          const bytes = pending.shift();
          queued -= bytes.byteLength;
          channel.send(bytes);
        }
      } catch {
        close();
      }
    }
    channel.bufferedAmountLowThreshold = HIGH / 2;
    channel.onbufferedamountlow = drain;
    return {
      close,
      send(data) {
        const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
        if (!(bytes instanceof Uint8Array) || channel.readyState !== 'open' ||
            queued + bytes.length > 16 * 1024 * 1024 || pending.length > 4096) return close();
        for (let i = 0; i < bytes.length; i += CHUNK) {
          pending.push(bytes.slice(i, i + CHUNK));
        }
        queued += bytes.length;
        drain();
      }
    };
  }

  function start(hosting, { fragment, onInvite, onOpen, onEnd, peerOptions, turn }) {
    let id, secret, config;
    if (hosting) {
      config = iceConfig(turn);
      secret = Array.from(crypto.getRandomValues(new Uint8Array(32)),
        n => n.toString(16).padStart(2, '0')).join('');
    } else {
      const match = /^#xpra=([\w-]{1,128})&key=([0-9a-f]{64})(?:&turn=([A-Za-z0-9_-]{1,2048}))?$/.exec(fragment);
      if (!match) {
        onEnd('Invalid invitation');
        return () => {};
      }
      [, id, secret] = match;
      try {
        const grant = match[3] && JSON.parse(atob(match[3].replace(/-/g, '+').replace(/_/g, '/')));
        if (match[3] && !grant) throw Error();
        config = iceConfig(grant);
      } catch {
        onEnd('Invalid invitation');
        return () => {};
      }
    }
    const peer = new Peer({ secure: true, config, ...peerOptions });
    let current, ended = false, active = false;
    const expires = Date.now() + TTL;
    const timeout = setTimeout(() => end(hosting ? 'Invitation expired' : 'Connection timed out'),
      hosting ? TTL : 30_000);

    function end(reason) {
      if (ended) return;
      ended = true;
      clearTimeout(timeout);
      peer.destroy();
      onEnd(reason);
    }

    function attach(conn) {
      if (ended || current || conn.serialization !== 'raw' || !conn.reliable ||
          conn.label !== LABEL) return conn.close();
      current = conn;
      let proof, stream, phase = 'connecting';
      const timer = setTimeout(reject, 20_000);
      function reject() {
        clearTimeout(timer);
        if (ended || current !== conn) return;
        current = null;
        if (!hosting || active) end(active ? 'Session closed' : 'Authentication failed');
        else conn.close(); // A failed proof does not consume the invitation.
      }
      function open() {
        if (ended || current !== conn) return;
        if (Date.now() >= expires) return end('Invitation expired');
        clearTimeout(timer);
        clearTimeout(timeout);
        active = true;
        stream = byteStream(conn.dataChannel, () => end('Session closed'));
        onOpen(stream);
      }
      conn.on('close', reject);
      conn.on('error', reject);
      conn.on('open', async () => {
        try {
          const ch = conn.dataChannel;
          if (!ch.ordered || ch.maxRetransmits != null || ch.maxPacketLifeTime != null) return reject();
          proof = proofs(conn, hosting, id, secret);
          if (hosting) ch.send(await proof.sign());
          phase = 'proof';
        } catch {
          reject();
        }
      });
      conn.on('data', async data => {
        if (ended || current !== conn) return;
        try {
          if (!(data instanceof ArrayBuffer) || !data.byteLength || data.byteLength > CHUNK) return reject();
          const bytes = new Uint8Array(data);
          if (stream) return stream.ondata(bytes);
          if (phase === 'ack' && bytes.length === 1 && bytes[0] === 1) return open();
          if (phase !== 'proof' || bytes.length !== 32) return reject();
          phase = 'verifying';
          if (!(await proof.verify(bytes)) || ended || current !== conn) return reject();
          if (hosting) {
            conn.dataChannel.send(new Uint8Array([1]));
            open();
          } else {
            conn.dataChannel.send(await proof.sign());
            phase = 'ack';
          }
        } catch {
          reject();
        }
      });
    }

    peer.on('open', ownId => {
      if (ended) return;
      if (hosting) {
        id = ownId;
        if (!/^[\w-]{1,128}$/.test(id)) return end('Invalid signaling ID');
        onInvite(`#xpra=${id}&key=${secret}`);
      } else {
        const conn = peer.connect(id, { serialization: 'raw', reliable: true, label: LABEL });
        if (conn) attach(conn);
        else end('Connection failed');
      }
    });
    peer.on('connection', conn => hosting ? attach(conn) : conn.close());
    peer.on('call', call => call.close());
    peer.on('error', () => end('Peer connection failed'));
    peer.on('disconnected', () => end('Signaling disconnected'));
    peer.on('close', () => end('Peer closed'));
    return () => end('Revoked');
  }

  globalThis.LL = { host: options => start(true, options), join: options => start(false, options) };
})();
