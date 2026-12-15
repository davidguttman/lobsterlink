// Host only. Never pass the REST signing key to Chromium or to signaling.
const { createHmac, randomBytes } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { validUrls } = require('./rtc.js');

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

  const { urls, secret, relayOnly = false } = config ?? {};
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

module.exports = { loadTurn };
