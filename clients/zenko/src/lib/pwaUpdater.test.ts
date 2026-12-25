import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { isUserBusyEditing, setupPwaAutoUpdate } from './pwaUpdater';

interface MockServiceWorkerContainer {
  controller: object | null;
  register: ReturnType<typeof vi.fn>;
  addEventListener: (event: string, listener: EventListener) => void;
  removeEventListener: (event: string, listener: EventListener) => void;
  dispatch: (event: string) => void;
}

function createMockServiceWorker(initialController: object | null = {}) {
  const listeners = new Map<string, Set<EventListener>>();
  const update = vi.fn().mockResolvedValue(undefined);
  const postMessage = vi.fn();
  const registration = {
    update,
    waiting: null as { postMessage: ReturnType<typeof vi.fn> } | null,
    installing: null,
    active: null,
  };

  const sw: MockServiceWorkerContainer = {
    controller: initialController,
    register: vi.fn().mockResolvedValue(registration),
    addEventListener: (event, listener) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(listener);
    },
    removeEventListener: (event, listener) => {
      listeners.get(event)?.delete(listener);
    },
    dispatch: (event) => {
      listeners.get(event)?.forEach((fn) => fn(new Event(event)));
    },
  };

  return { sw, registration, update, postMessage };
}

function setServiceWorker(sw: MockServiceWorkerContainer) {
  Object.defineProperty(navigator, 'serviceWorker', {
    value: sw,
    configurable: true,
    writable: true,
  });
}

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', {
    value,
    configurable: true,
  });
}

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', {
    value: state,
    configurable: true,
  });
}

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('pwaUpdater', () => {
  const cleanups: Array<() => void> = [];

  beforeEach(() => {
    vi.useFakeTimers();
    sessionStorage.clear();
    document.body.innerHTML = '';
    document.body.style.overflow = '';
    setOnline(true);
    setVisibility('visible');
  });

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('isUserBusyEditing', () => {
    it('returns false when no dialog, no focused field, and body is scrollable', () => {
      expect(isUserBusyEditing()).toBe(false);
    });

    it('returns true when a dialog is open', () => {
      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      document.body.appendChild(dialog);
      expect(isUserBusyEditing()).toBe(true);
    });

    it('returns true when an input is focused', () => {
      const input = document.createElement('input');
      document.body.appendChild(input);
      input.focus();
      expect(isUserBusyEditing()).toBe(true);
    });

    it('returns true when body overflow is hidden', () => {
      document.body.style.overflow = 'hidden';
      expect(isUserBusyEditing()).toBe(true);
    });
  });

  describe('setupPwaAutoUpdate', () => {
    it('registers /sw.js with scope "/" and updateViaCache "none"', async () => {
      const { sw } = createMockServiceWorker({});
      setServiceWorker(sw);

      const cleanup = setupPwaAutoUpdate({ enabled: true, reload: vi.fn() });
      cleanups.push(cleanup);
      await flushPromises();

      expect(sw.register).toHaveBeenCalledTimes(1);
      expect(sw.register).toHaveBeenCalledWith('/sw.js', {
        scope: '/',
        updateViaCache: 'none',
      });
    });

    it('sends SKIP_WAITING if registration.waiting is already present', async () => {
      const { sw, registration, postMessage } = createMockServiceWorker({});
      registration.waiting = { postMessage };
      setServiceWorker(sw);

      cleanups.push(setupPwaAutoUpdate({ enabled: true, reload: vi.fn() }));
      await flushPromises();

      expect(postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    });

    it('does not reload on first install (controller was null)', async () => {
      const { sw } = createMockServiceWorker(null);
      setServiceWorker(sw);
      const reload = vi.fn();

      cleanups.push(setupPwaAutoUpdate({ enabled: true, reload }));
      await flushPromises();

      sw.dispatch('controllerchange');
      expect(reload).not.toHaveBeenCalled();
    });

    it('reloads automatically on controllerchange when there was a previous controller and user is idle', async () => {
      const { sw } = createMockServiceWorker({});
      setServiceWorker(sw);
      const reload = vi.fn();

      cleanups.push(setupPwaAutoUpdate({ enabled: true, reload }));
      await flushPromises();

      sw.dispatch('controllerchange');
      expect(reload).toHaveBeenCalledTimes(1);
      expect(sessionStorage.getItem('zenko_sw_last_reload')).toBeTruthy();
    });

    it('defers reload while a dialog is open and reloads once closed', async () => {
      const { sw } = createMockServiceWorker({});
      setServiceWorker(sw);
      const reload = vi.fn();

      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      document.body.appendChild(dialog);

      cleanups.push(setupPwaAutoUpdate({ enabled: true, reload, pendingRetryMs: 1500 }));
      await flushPromises();

      sw.dispatch('controllerchange');
      expect(reload).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(3000);
      expect(reload).not.toHaveBeenCalled();

      dialog.remove();
      await vi.advanceTimersByTimeAsync(1500);
      expect(reload).toHaveBeenCalledTimes(1);

      // Should not reload a second time
      await vi.advanceTimersByTimeAsync(3000);
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('defers reload while an input is focused and reloads once blurred', async () => {
      const { sw } = createMockServiceWorker({});
      setServiceWorker(sw);
      const reload = vi.fn();

      const input = document.createElement('input');
      document.body.appendChild(input);
      input.focus();

      cleanups.push(setupPwaAutoUpdate({ enabled: true, reload, pendingRetryMs: 1500 }));
      await flushPromises();

      sw.dispatch('controllerchange');
      expect(reload).not.toHaveBeenCalled();

      input.blur();
      await vi.advanceTimersByTimeAsync(1500);
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('prevents reload loop using sessionStorage cooldown', async () => {
      const { sw } = createMockServiceWorker({});
      setServiceWorker(sw);
      const reload = vi.fn();

      sessionStorage.setItem('zenko_sw_last_reload', String(Date.now()));

      cleanups.push(setupPwaAutoUpdate({ enabled: true, reload, reloadCooldownMs: 10_000 }));
      await flushPromises();

      sw.dispatch('controllerchange');
      expect(reload).not.toHaveBeenCalled();
    });

    it('checks for updates on visibilitychange (throttled) and online (forced)', async () => {
      const { sw, update } = createMockServiceWorker({});
      setServiceWorker(sw);

      cleanups.push(
        setupPwaAutoUpdate({
          enabled: true,
          reload: vi.fn(),
          minCheckGapMs: 60_000,
          checkIntervalMs: 15 * 60_000,
        }),
      );
      await flushPromises();

      // First visibilitychange triggers update
      setVisibility('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      expect(update).toHaveBeenCalledTimes(1);

      // Immediate second visibilitychange is throttled
      document.dispatchEvent(new Event('visibilitychange'));
      expect(update).toHaveBeenCalledTimes(1);

      // Online event forces an update check immediately
      window.dispatchEvent(new Event('online'));
      expect(update).toHaveBeenCalledTimes(2);

      // After throttle window passes, visibilitychange checks again
      await vi.advanceTimersByTimeAsync(60_000);
      document.dispatchEvent(new Event('visibilitychange'));
      expect(update).toHaveBeenCalledTimes(3);
    });

    it('does not throw if serviceWorker.register rejects', async () => {
      const { sw } = createMockServiceWorker({});
      sw.register.mockRejectedValue(new Error('Rejected'));
      setServiceWorker(sw);

      expect(() => {
        cleanups.push(setupPwaAutoUpdate({ enabled: true, reload: vi.fn() }));
      }).not.toThrow();
      await flushPromises();
    });
  });
});
