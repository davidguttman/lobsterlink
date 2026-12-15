// Host only. Never pass the REST signing key to Chromium or to signaling.
const { createHmac, randomBytes } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { validUrls, validRambly } = require('./rtc.js');

function loadTurn(file = path.join(os.homedir(), '.config/lobsterlink/turn.json')) {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  let fd;
  try {
    fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw Error('Cannot open TURN configuration; expected a private, non-symlink turn.json');
  }

  let config;
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077) || stat.size > 4096) {
      throw Error('Expected an owner-only TURN configuration (chmod 600 turn.json, max 4 KiB)');
    }
    try {
      config = JSON.parse(fs.readFileSync(fd, 'utf8'));
    } catch {
      // JSON errors can include excerpts of the input.
      throw Error('Cannot parse TURN configuration');
    }
  } finally {
    fs.closeSync(fd);
  }

  const { provider, urls, secret, relayOnly = false } = config ?? {};
  if (provider === 'direct' && Object.keys(config).length === 1) return { provider };
  if (provider === 'rambly' && typeof relayOnly === 'boolean' &&
      Object.keys(config).every(k => ['provider', 'relayOnly'].includes(k))) {
    return { provider, relayOnly };
  }
  if (!validUrls(urls) || typeof secret !== 'string' || !/^[\x21-\x7e]{32,256}$/.test(secret) ||
      typeof relayOnly !== 'boolean' || Object.keys(config).some(k => !['urls', 'secret', 'relayOnly'].includes(k))) {
    throw Error('Invalid TURN configuration; see xpra/TURN.md');
  }

  const expiry = Math.floor(Date.now() / 1000) + 30 * 60;
  function mint() {
    const username = expiry + ':' + randomBytes(16).toString('hex');
    // coturn use-auth-secret (TURN REST) requires HMAC-SHA1, standard base64.
    const credential = createHmac('sha1', secret).update(username).digest('base64');
    return { urls, username, credential, relayOnly };
  }
  return { host: mint(), viewer: mint() };
}

async function ramblyTurn(relayOnly) {
  const response = await fetch('https://api.rambly.app/turn-credentials', {
    method: 'GET', redirect: 'error', signal: AbortSignal.timeout(3000), cache: 'no-store',
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Error('TURN request failed');
  }
  let body = Buffer.alloc(0);
  for await (const chunk of response.body) {
    if (body.length + chunk.length > 4096) throw Error('Oversized TURN response');
    body = Buffer.concat([body, chunk]);
  }
  const { urls, username, credential, expiresAt, ttl } = JSON.parse(body.toString('utf8'));
  // Require enough time for the full five-minute invitation window.
  if (ttl !== 3600 || !Number.isInteger(expiresAt) || expiresAt <= Date.now() / 1000 + 300 ||
      username !== expiresAt + ':rambly' || !validRambly({ urls, username, credential })) {
    throw Error('Invalid TURN response');
  }
  // Rambly issues a single time-based credential; forward only the ICE fields.
  const grant = { urls, username, credential, relayOnly };
  return { host: grant, viewer: grant };
}

async function resolveTurn({ file, rambly = false } = {}) {
  // An explicit file always wins, including errors reading or validating it.
  const config = loadTurn(file);
  if (config?.provider === 'direct') return;
  if (config?.host) return config;
  if (!config && !rambly) return;
  const relayOnly = config?.relayOnly ?? false;
  try {
    return await ramblyTurn(relayOnly);
  } catch {
    // Never propagate response text, credentials or network error details.
    if (relayOnly) throw Error('Rambly TURN unavailable');
  }
}

module.exports = { loadTurn, resolveTurn };
