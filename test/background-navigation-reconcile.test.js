import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, '..');

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createChromeStub(options = {}) {
  const sentRuntimeMessages = [];
  const debuggerCommands = [];
  const sessionSets = [];

  const listeners = () => ({
    addListener() {},
    removeListener() {}
  });

  const chrome = {
    storage: {
      local: {
        get(_defaults, callback) {
          callback({ lobsterlinkDebugLoggingEnabled: false });
        }
      },
      session: {
        get: async () => ({}),
        set: async (value) => {
          sessionSets.push(value);
          if (options.sessionSetHandler) {
            await options.sessionSetHandler(value);
          }
        }
      },
      onChanged: listeners()
    },
    runtime: {
      getContexts: async () => [],
      sendMessage: async (message) => {
        sentRuntimeMessages.push(message);
        return {};
      },
      onMessage: listeners()
    },
    offscreen: {
      createDocument: async () => {}
    },
    debugger: {
      sendCommand: async (target, method, params) => {
        debuggerCommands.push({ target, method, params });
        if (options.debuggerCommandHandler) {
          const handled = options.debuggerCommandHandler({ target, method, params });
          if (handled !== undefined) return await handled;
        }
        if (method === 'Page.getLayoutMetrics') {
          return {
            cssLayoutViewport: {
              clientWidth: 1024,
              clientHeight: 768
            }
          };
        }
        return {};
      },
      onEvent: listeners(),
      onDetach: listeners(),
      attach: async () => {},
      detach: async () => {}
    },
    scripting: {
      executeScript: async ({ func, target, files, args }) => {
        if (options.executeScriptHandler) {
          const handled = options.executeScriptHandler({ func, target, files, args });
          if (handled !== undefined) return await handled;
        }
        if (typeof func === 'function') return [{ result: 2 }];
        return [{ result: true }];
      }
    },
    tabs: {
      get: async (tabId) => ({
        id: tabId,
        windowId: 7,
        width: 1024,
        height: 768,
        url: 'https://example.com/after',
        title: 'After navigation'
      }),
      getZoom: async () => 1,
      sendMessage: async () => {},
      query: async () => [],
      onActivated: listeners(),
      onUpdated: listeners(),
      onRemoved: listeners(),
      onCreated: listeners()
    },
    windows: {
      get: async () => ({ width: 1200, height: 900 }),
      update: async () => {}
    }
  };

  return { chrome, sentRuntimeMessages, debuggerCommands, sessionSets };
}

function loadBackground(options = {}) {
  const { chrome, sentRuntimeMessages, debuggerCommands, sessionSets } = createChromeStub(options);
  const context = {
    chrome,
    console,
    setTimeout,
    clearTimeout,
    fetch: async () => ({}),
    self: null,
    __LOBSTERLINK_ENABLE_TEST_HOOKS__: true
  };
  context.self = context;
  vm.createContext(context);
  context.importScripts = (...paths) => {
    for (const scriptPath of paths) {
      const source = readFileSync(join(repoRoot, scriptPath), 'utf8');
      vm.runInContext(source, context, { filename: scriptPath });
    }
  };

  const backgroundSource = readFileSync(join(repoRoot, 'background.js'), 'utf8');
  vm.runInContext(backgroundSource, context, { filename: 'background.js' });
  return { context, sentRuntimeMessages, debuggerCommands, sessionSets };
}

describe('background navigation screencast reconciliation', () => {
  it('reconciles captured-tab screencast geometry after navigation completes', async () => {
    const { context, sentRuntimeMessages, debuggerCommands } = loadBackground();
    const hooks = context.__lobsterlinkBackgroundTestHooks;

    expect(hooks).toBeTruthy();
    await hooks.ensureHostStateLoadedForTest();

    hooks.setHostStateForTest({
      hosting: true,
      viewerConnected: true,
      debuggerAttached: true,
      captureMode: 'screencast',
      capturedTabId: 42,
      screencastWidth: 800,
      screencastHeight: 600,
      pageDevicePixelRatio: null
    });

    await hooks.onTabUpdatedForTest(42, { status: 'complete' }, {
      id: 42,
      url: 'https://example.com/after',
      title: 'After navigation'
    });

    expect(sentRuntimeMessages).toContainEqual({
      action: 'offscreen:screencastResize',
      width: 2048,
      height: 1536,
      viewportWidth: 1024,
      viewportHeight: 768
    });
    expect(debuggerCommands).toEqual(expect.arrayContaining([
      { target: { tabId: 42 }, method: 'Page.stopScreencast', params: undefined },
      { target: { tabId: 42 }, method: 'Page.enable', params: undefined },
      {
        target: { tabId: 42 },
        method: 'Page.startScreencast',
        params: {
          format: 'jpeg',
          quality: 92,
          maxWidth: 2048,
          maxHeight: 1536
        }
      }
    ]));
    expect(hooks.getHostStateForTest()).toMatchObject({
      screencastWidth: 1024,
      screencastHeight: 768,
      pageDevicePixelRatio: 2
    });
    expect(sentRuntimeMessages).toEqual(expect.arrayContaining([
      expect.objectContaining({
        action: 'offscreen:sendToViewer',
        message: expect.objectContaining({
          type: 'hostMetrics',
          viewportWidth: 1024,
          viewportHeight: 768,
          devicePixelRatio: 2
        })
      })
    ]));
  });

  it('aborts stale reconciliation when captured tab changes before viewport read resolves', async () => {
    const layoutMetrics = createDeferred();
    const { context, sentRuntimeMessages, debuggerCommands, sessionSets } = loadBackground({
      debuggerCommandHandler: ({ method }) => {
        if (method === 'Page.getLayoutMetrics') return layoutMetrics.promise;
        return undefined;
      }
    });
    const hooks = context.__lobsterlinkBackgroundTestHooks;

    await hooks.ensureHostStateLoadedForTest();
    hooks.setHostStateForTest({
      hosting: true,
      viewerConnected: true,
      debuggerAttached: true,
      captureMode: 'screencast',
      capturedTabId: 42,
      screencastWidth: 800,
      screencastHeight: 600,
      pageDevicePixelRatio: 1
    });

    const reconcile = hooks.reconcileCapturedTabScreencastGeometryForTest({ reason: 'stale-test' });
    await Promise.resolve();
    expect(debuggerCommands).toContainEqual({
      target: { tabId: 42 },
      method: 'Page.getLayoutMetrics',
      params: undefined
    });

    hooks.setHostStateForTest({
      capturedTabId: 43,
      screencastWidth: 777,
      screencastHeight: 555
    });
    layoutMetrics.resolve({
      cssLayoutViewport: {
        clientWidth: 1024,
        clientHeight: 768
      }
    });

    await expect(reconcile).resolves.toBe(false);
    expect(sentRuntimeMessages).not.toContainEqual(expect.objectContaining({
      action: 'offscreen:screencastResize'
    }));
    expect(debuggerCommands.filter((command) => [
      'Page.stopScreencast',
      'Page.enable',
      'Page.startScreencast'
    ].includes(command.method))).toEqual([]);
    expect(sessionSets).toEqual([]);
    expect(hooks.getHostStateForTest()).toMatchObject({
      capturedTabId: 43,
      screencastWidth: 777,
      screencastHeight: 555
    });
  });

  it('aborts stale reconciliation when hosting stops before device pixel ratio read resolves', async () => {
    const devicePixelRatio = createDeferred();
    let devicePixelRatioRequests = 0;
    const { context, sentRuntimeMessages, debuggerCommands, sessionSets } = loadBackground({
      executeScriptHandler: ({ func }) => {
        if (typeof func === 'function') {
          devicePixelRatioRequests += 1;
          return devicePixelRatio.promise;
        }
        return undefined;
      }
    });
    const hooks = context.__lobsterlinkBackgroundTestHooks;

    await hooks.ensureHostStateLoadedForTest();
    hooks.setHostStateForTest({
      hosting: true,
      viewerConnected: true,
      debuggerAttached: true,
      captureMode: 'screencast',
      capturedTabId: 42,
      screencastWidth: 800,
      screencastHeight: 600,
      pageDevicePixelRatio: 1
    });

    const reconcile = hooks.reconcileCapturedTabScreencastGeometryForTest({ reason: 'stale-dpr-test' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(devicePixelRatioRequests).toBe(1);

    hooks.setHostStateForTest({ hosting: false });
    devicePixelRatio.resolve([{ result: 2 }]);

    await expect(reconcile).resolves.toBe(false);
    expect(sentRuntimeMessages).not.toContainEqual(expect.objectContaining({
      action: 'offscreen:screencastResize'
    }));
    expect(debuggerCommands.filter((command) => [
      'Page.stopScreencast',
      'Page.enable',
      'Page.startScreencast'
    ].includes(command.method))).toEqual([]);
    expect(sessionSets).toEqual([]);
    expect(hooks.getHostStateForTest()).toMatchObject({
      hosting: false,
      screencastWidth: 800,
      screencastHeight: 600,
      pageDevicePixelRatio: 1
    });
  });

  it('does not restart screencast when capture size is unchanged without force', async () => {
    const { context, sentRuntimeMessages, debuggerCommands } = loadBackground();
    const hooks = context.__lobsterlinkBackgroundTestHooks;

    await hooks.ensureHostStateLoadedForTest();
    hooks.setHostStateForTest({
      hosting: true,
      viewerConnected: true,
      debuggerAttached: true,
      captureMode: 'screencast',
      capturedTabId: 42,
      screencastWidth: 1024,
      screencastHeight: 768,
      pageDevicePixelRatio: 2
    });

    await expect(hooks.reconcileCapturedTabScreencastGeometryForTest({ reason: 'unchanged-test' })).resolves.toBe(true);

    expect(sentRuntimeMessages).toContainEqual({
      action: 'offscreen:screencastResize',
      width: 2048,
      height: 1536,
      viewportWidth: 1024,
      viewportHeight: 768
    });
    expect(debuggerCommands.filter((command) => [
      'Page.stopScreencast',
      'Page.enable',
      'Page.startScreencast'
    ].includes(command.method))).toEqual([]);
  });

});

describe('canceled mouse releases', () => {
  async function setup(options = {}) {
    const { context, debuggerCommands } = loadBackground(options);
    const hooks = context.__lobsterlinkBackgroundTestHooks;
    await hooks.ensureHostStateLoadedForTest();
    hooks.setHostStateForTest({ hosting: true, capturedTabId: 42, debuggerAttached: true });
    const send = (action, clickCount) => context.handleInputEvent({
      type: 'mouse', action, button: 'left', buttons: action === 'down' ? 1 : 0,
      x: 40, y: 50, clickCount
    });
    const inputs = () => debuggerCommands.filter(c => c.method === 'Input.dispatchMouseEvent')
      .map(c => c.params.type);
    return { send, inputs, hooks };
  }

  it('blocks the Chromium click following a canceled press, not a subsequent tap', async () => {
    const listeners = new Map();
    const window = {
      addEventListener(name, fn) { listeners.set(name, fn); },
      removeEventListener(name, fn) { if (listeners.get(name) === fn) listeners.delete(name); }
    };
    const { send, inputs } = await setup({
      executeScriptHandler({ func, target, args }) {
        expect(target).toEqual({ tabId: 42, allFrames: true });
        vm.runInNewContext(`(${func})(...args)`, { window, setTimeout, clearTimeout, args });
      }
    });
    function fire(type, overrides = {}) {
      const event = { isTrusted: true, button: 0, detail: 1, clientX: 40, clientY: 50,
        preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(), ...overrides };
      listeners.get(type)?.(event);
      return event;
    }
    await send('down', 1);
    await send('up', 0);
    expect(inputs()).toEqual(['mousePressed', 'mouseReleased']);
    // Blink may synthesize a click based on the press count even for clickCount: 0 on release.
    expect(fire('mouseup').preventDefault).not.toHaveBeenCalled();
    expect(fire('click', { detail: 0 }).preventDefault).not.toHaveBeenCalled();
    expect(fire('click', { isTrusted: false }).preventDefault).not.toHaveBeenCalled();
    expect(fire('click', { clientX: 20 }).preventDefault).not.toHaveBeenCalled();
    const click = fire('click');
    expect(click.preventDefault).toHaveBeenCalledOnce();
    expect(click.stopImmediatePropagation).toHaveBeenCalledOnce();
    await send('down', 1);
    await send('up', 1);
    expect(fire('click').preventDefault).not.toHaveBeenCalled();
    expect(listeners.size).toBe(0);
  });

  it('does not let later input overtake a cancellation even if injection fails', async () => {
    const guard = createDeferred();
    const { send, inputs } = await setup({ executeScriptHandler: () => guard.promise });
    const release = send('up', 0);
    const next = send('down', 1);
    expect(inputs()).toEqual([]);
    guard.reject(new Error('frame navigated'));
    await Promise.all([release, next]);
    expect(inputs()).toEqual(['mouseReleased', 'mousePressed']);
  });

  it('releases once if a frame stalls, even when injection finishes later', async () => {
    vi.useFakeTimers();
    try {
      const guard = createDeferred();
      const { send, inputs } = await setup({ executeScriptHandler: () => guard.promise });
      const release = send('up', 0);
      await vi.advanceTimersByTimeAsync(300);
      expect(inputs()).toEqual(['mouseReleased']);
      guard.resolve([]);
      await release;
      expect(inputs()).toEqual(['mouseReleased']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops pending input when the captured tab changes', async () => {
    const guard = createDeferred();
    const { send, inputs, hooks } = await setup({ executeScriptHandler: () => guard.promise });
    const release = send('up', 0);
    const tap = send('down', 1);
    hooks.setHostStateForTest({ capturedTabId: 43 });
    guard.resolve([]);
    await Promise.all([release, tap]);
    expect(inputs()).toEqual([]);
  });
});
