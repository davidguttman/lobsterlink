// Scrub the invitation (including any short-lived TURN grant) before Xpra reads location.href.
const LobsterViewer = (() => {
  let fragment = location.hash;
  history.replaceState(null, '', location.pathname);
  const settings = Object.fromEntries([
    'sound', 'remote_logging', 'clipboard', 'clipboard_poll', 'printing',
    'file_transfer', 'reconnect', 'steal', 'floating_menu'
  ].map(name => [name, 'false']));

  let leave, stream, stopped = false;
  function stop(reason) {
    if (stopped) return;
    stopped = true;
    leave?.();
    if (client?.protocol) client.close();
    const status = document.createElement('p');
    status.id = 'll-status';
    const message = typeof reason === 'string' ? reason :
      stream ? 'Sharing ended' : 'Could not connect';
    status.textContent = message + '. Ask for a new link to reconnect.';
    status.style.cssText = 'padding:2rem;font:18px system-ui;color:#fff;background:#172337';
    document.body.replaceChildren(status);
  }

  // Only the subset of WebSocket used by XpraProtocol.open(). Xpra parses
  // a byte stream, so DataChannel chunks need not match WebSocket frames.
  function socket() {
    const ws = new EventTarget();
    ws.send = bytes => stream.send(bytes);
    ws.close = () => queueMicrotask(stop);
    stream.ondata = data => ws.onmessage?.({ data });
    queueMicrotask(() => ws.dispatchEvent(new Event('open')));
    return ws;
  }

  function start(initPage) {
    const mobile = navigator.maxTouchPoints > 0 && Math.min(innerWidth, innerHeight) < 800;
    if (mobile) settings.keyboard = 'false';
    const button = document.createElement('button');
    button.id = 'll-end';
    button.textContent = 'End sharing';
    button.style.cssText = 'position:fixed;bottom:12px;right:12px;z-index:2147483647;padding:9px 14px;border:1px solid white;border-radius:8px;background:#a12232;color:white;font:600 14px system-ui;cursor:pointer';
    button.onclick = stop;
    document.body.append(button);
    window.addEventListener('pagehide', stop, { once: true });
    if (!fragment) return stop('Missing invitation');
    if (!window.isSecureContext) return stop('Secure connection required');

    try {
      leave = LL.join({
        fragment, peerOptions: window.LL_PEER_OPTIONS, onEnd: stop,
        onOpen(channel) {
          stream = channel;
          // The host sends a 64-byte lowercase hex password only after
          // mutual authentication, then forwards the raw Xpra stream.
          let password = '';
          channel.ondata = bytes => {
            const data = new Uint8Array(bytes);
            const take = Math.min(64 - password.length, data.length);
            password += String.fromCharCode(...data.subarray(0, take));
            if (password.length < 64) return;
            if (!/^[a-f0-9]{64}$/.test(password)) return stop();
            try {
              initPage(password); // synchronously installs socket().ondata
              if (mobile) installMobileControls(button);
              password = '';
              if (!stopped && take < data.length) channel.ondata(data.subarray(take));
            } catch (error) {
              stop();
              throw error;
            }
          };
        }
      });
    } catch {
      stop();
    } finally {
      fragment = '';
    }
  }

  return { settings, start, socket, stop };
})();
