// Xpra HTML5 v20 tracks a touch pointer ID but listens for mousemove.
// Send actual wheel events to the original canvas, leaving taps to the browser.
function installMobileControls(end) {
  const screen = document.querySelector('#screen');
  const bar = document.createElement('div');
  bar.id = 'll-controls';
  bar.innerHTML = `
    <style>
      #ll-controls { position:fixed; left:0; right:0; bottom:0; z-index:2147483647;
        display:flex; align-items:center; gap:6px; padding:6px 8px calc(6px + env(safe-area-inset-bottom));
        background:#102332; color:white; }
      #ll-controls button { font:600 14px system-ui; border:0; border-radius:8px;
        min-height:44px; min-width:44px; background:#263f55; color:white; padding:0 8px; }
      #ll-controls #ll-end { margin-left:auto; background:#a12232 }
      #ll-controls input { position:absolute; opacity:0; width:1px; height:1px; font-size:16px; pointer-events:none }
      #ll-controls:focus-within #ll-type { color:#73e3d0 }
      #screen div.window canvas { touch-action:pinch-zoom !important }
    </style>
    <button id="ll-type">Keyboard</button>
    <input type="password" aria-label="Remote keyboard" autocomplete="off" autocapitalize="off" spellcheck="false">
    <button id="ll-tab">Tab</button>
    <button id="ll-enter">Enter</button>`;
  end.removeAttribute('style');
  bar.append(end);
  document.body.append(bar);

  function layout() {
    if (!bar.isConnected) return;
    const scale = Math.max(1, 520 / innerWidth);
    client.scale = scale;
    screen.style.width = 100 * scale + '%';
    screen.style.height = Math.round((innerHeight - bar.offsetHeight) * scale - 34) + 'px';
    screen.style.transformOrigin = 'top left';
    screen.style.transform = 'scale(' + 1 / scale + ')';
    // Android Chrome shrinks only the visual viewport for its keyboard.
    const view = window.visualViewport;
    bar.style.bottom = view && view.scale === 1
      ? Math.max(0, innerHeight - view.height - view.offsetTop) + 'px' : '0';
  }
  layout();
  window.addEventListener('resize', layout, true);
  window.visualViewport?.addEventListener('resize', layout);

  let swipe;
  screen.addEventListener('touchstart', e => {
    swipe = null;
    if (e.touches.length !== 1 || !e.target.matches('div.window canvas')) return;
    const {clientX: x, clientY: y} = e.touches[0];
    swipe = {x, y, last: y, canvas: e.target, moving: false};
  }, true);
  screen.addEventListener('touchmove', e => {
    if (!swipe || e.touches.length !== 1) return;
    const y = e.touches[0].clientY;
    if (!swipe.moving && Math.abs(y - swipe.y) < 6) return;
    swipe.moving = true;
    e.preventDefault();
    const deltaY = (swipe.last - y) * client.scale;
    swipe.last = y;
    if (deltaY) swipe.canvas.dispatchEvent(new WheelEvent('wheel', {
      clientX: swipe.x, clientY: swipe.y, deltaY, cancelable: true
    }));
  }, { capture:true, passive:false });
  for (const type of ['touchend', 'touchcancel']) {
    screen.addEventListener(type, () => { swipe = null; }, true);
  }

  // Mobile IMEs often send keyCode 229 instead of physical key events.
  // Forward committed characters only; never enable clipboard synchronization.
  const input = bar.querySelector('input');
  function key(value) {
    if (!client.connected) return;
    const event = { key:value, code:value, keyCode:0, which:0 };
    client._keyb_process(true, event);
    client._keyb_process(false, event);
  }
  bar.querySelector('#ll-type').onclick = () => input.focus({ preventScroll:true });
  bar.querySelector('#ll-tab').onclick = () => key('Tab');
  bar.querySelector('#ll-enter').onclick = () => key('Enter');
  for (const type of ['keydown','keyup','keypress']) {
    input.addEventListener(type, e => {
      e.stopPropagation();
      if (type === 'keydown' && ['Backspace','Enter','Tab'].includes(e.key)) {
        e.preventDefault();
        key(e.key);
      }
    });
  }
  input.onbeforeinput = e => {
    if (e.inputType === 'deleteContentBackward') {
      e.preventDefault();
      key('Backspace');
    }
  };
  input.oninput = e => {
    if (e.isComposing) return;
    const value = input.value;
    input.value = '';
    for (const char of value) key(char);
  };
}
