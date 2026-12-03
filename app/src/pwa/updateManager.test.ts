import { describe, expect, it, vi } from 'vitest';
import {
  classifyEnv,
  createUpdateManager,
  defaultRegister,
  type RegistrarHooks,
  type UpdateEnv,
} from './updateManager';

const online: UpdateEnv = {
  hostname: 'folio.example',
  secureContext: true,
  online: true,
  swSupported: true,
};

describe('safe updates', () => {
  it('classifies environments', () => {
    expect(classifyEnv({ ...online, hostname: 'localhost' })).toBe('local');
    expect(classifyEnv({ ...online, swSupported: false })).toBe('unsupported');
    expect(classifyEnv(online)).toBe('ok');
  });
  it('leaves a waiting update alone after checks and repeat signals', async () => {
    let hooks!: RegistrarHooks;
    const applyUpdate = vi.fn();
    const manager = createUpdateManager({
      env: () => online,
      autoCheckDelayMs: 0,
      register: async (h) => {
        hooks = h;
        return { update: async () => {}, applyUpdate };
      },
    });
    manager.init();
    await Promise.resolve();
    hooks.onNeedRefresh();
    await manager.checkForUpdates(true);
    hooks.onNeedRefresh();
    expect(manager.snapshot().phase).toBe('waiting');
    expect(manager.snapshot().statusText).toMatch(/close all Folio tabs/i);
    expect(applyUpdate).not.toHaveBeenCalled();
  });
  it('registers offline, exposes readiness and surfaces registration errors', async () => {
    let hooks!: RegistrarHooks;
    const manager = createUpdateManager({
      env: () => ({ ...online, online: false }),
      autoCheckDelayMs: 0,
      register: async (h) => {
        hooks = h;
        return { update: async () => {} };
      },
    });
    manager.init();
    await Promise.resolve();
    expect(manager.snapshot().phase).toBe('offline');
    expect(manager.snapshot().offlineReady).toBe(false);
    hooks.onOfflineReady();
    expect(manager.snapshot().offlineReady).toBe(true);
    hooks.onRegisterError(new Error('quota'));
    expect(manager.snapshot().phase).toBe('error');
  });
  it('registers again on retry after first offline setup fails', async () => {
    const register = vi.fn(async (hooks: RegistrarHooks) => {
      if (register.mock.calls.length === 1) hooks.onRegisterError(new Error('precache failed'));
      else hooks.onOfflineReady();
      return { update: async () => {} };
    });
    const manager = createUpdateManager({ env: () => online, autoCheckDelayMs: 0, register });
    await manager.checkForUpdates(true);
    expect(manager.snapshot()).toMatchObject({ phase: 'error', offlineReady: false });
    await manager.checkForUpdates(true);
    expect(register).toHaveBeenCalledTimes(2);
    expect(manager.snapshot()).toMatchObject({ phase: 'up-to-date', offlineReady: true });
  });
  it('detects an already waiting worker without installing a reload handler', async () => {
    const onNeedRefresh = vi.fn(),
      onOfflineReady = vi.fn(),
      onRegisterError = vi.fn();
    const worker = { addEventListener: vi.fn(), state: 'activated' };
    const reg = {
      waiting: worker,
      active: worker,
      installing: null,
      addEventListener: vi.fn(),
      update: vi.fn().mockResolvedValue(undefined),
    };
    const previous = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { register: vi.fn().mockResolvedValue(reg), controller: worker },
    });
    try {
      const registrar = await defaultRegister({ onNeedRefresh, onOfflineReady, onRegisterError });
      expect(onNeedRefresh).toHaveBeenCalledOnce();
      expect(onOfflineReady).toHaveBeenCalledOnce();
      expect(registrar.applyUpdate).toBeUndefined();
      expect(reg.addEventListener).toHaveBeenCalledWith('updatefound', expect.any(Function));
    } finally {
      if (previous) Object.defineProperty(navigator, 'serviceWorker', previous);
      else Reflect.deleteProperty(navigator, 'serviceWorker');
    }
  });
});

describe('launch check and one-click apply', () => {
  function stubLocationObject() {
    const state = { hash: '#/', reload: vi.fn() };
    const realLocation = window.location;
    Object.defineProperty(window, 'location', {
      value: state,
      configurable: true,
      writable: true,
    });
    return {
      state,
      restore: () =>
        Object.defineProperty(window, 'location', {
          value: realLocation,
          configurable: true,
          writable: true,
        }),
    };
  }

  function stubSwContainer(controller: unknown) {
    const container = new EventTarget() as EventTarget & { controller: unknown };
    container.controller = controller;
    const previous = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: container,
    });
    return {
      container,
      restore: () => {
        if (previous) Object.defineProperty(navigator, 'serviceWorker', previous);
        else Reflect.deleteProperty(navigator, 'serviceWorker');
      },
    };
  }

  function waitingRegistrar() {
    return {
      activateWaiting: vi.fn(),
      unregisterStuck: vi.fn(async () => {}),
    };
  }

  it('leaves the launch check to the host (no auto check with default options)', async () => {
    const update = vi.fn(async () => {});
    const manager = createUpdateManager({
      env: () => online,
      register: async () => ({
        update,
        peek: () => ({ waiting: false, installing: false }),
      }),
    });
    manager.init();
    await vi.waitFor(() => expect(update).not.toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(update).not.toHaveBeenCalled();
    expect(manager.snapshot().phase).toBe('idle');
  });

  it('applyUpdate navigates to About, posts SKIP_WAITING, and reloads on controllerchange', async () => {
    const { state, restore: restoreLocation } = stubLocationObject();
    const { container, restore: restoreSw } = stubSwContainer({ active: true });
    const reg = waitingRegistrar();
    try {
      const manager = createUpdateManager({
        env: () => online,
        register: async () => ({
          update: async () => {},
          peek: () => ({ waiting: true, installing: false }),
          ...reg,
        }),
      });
      manager.applyUpdate();
      await vi.waitFor(() => expect(reg.activateWaiting).toHaveBeenCalled());
      expect(state.hash).toBe('#/about');
      expect(manager.snapshot().phase).toBe('applying');
      container.dispatchEvent(new Event('controllerchange'));
      expect(state.reload).toHaveBeenCalledTimes(1);
      expect(reg.unregisterStuck).not.toHaveBeenCalled();
    } finally {
      restoreLocation();
      restoreSw();
    }
  });

  it('applyUpdate recovers immediately when no controller exists (hard-refresh case)', async () => {
    const { state, restore: restoreLocation } = stubLocationObject();
    const { restore: restoreSw } = stubSwContainer(null);
    const reg = waitingRegistrar();
    try {
      const manager = createUpdateManager({
        env: () => online,
        register: async () => ({
          update: async () => {},
          peek: () => ({ waiting: true, installing: false }),
          ...reg,
        }),
      });
      manager.applyUpdate();
      await vi.waitFor(() => expect(reg.unregisterStuck).toHaveBeenCalled());
      expect(state.hash).toBe('#/about');
      expect(state.reload).toHaveBeenCalledTimes(1);
    } finally {
      restoreLocation();
      restoreSw();
    }
  });

  it('applyUpdate unregisters the stuck worker when controllerchange never arrives', async () => {
    vi.useFakeTimers();
    const { state, restore: restoreLocation } = stubLocationObject();
    const { restore: restoreSw } = stubSwContainer({ active: true });
    const reg = waitingRegistrar();
    try {
      const manager = createUpdateManager({
        env: () => online,
        register: async () => ({
          update: async () => {},
          peek: () => ({ waiting: true, installing: false }),
          ...reg,
        }),
      });
      manager.applyUpdate();
      await vi.advanceTimersByTimeAsync(3000);
      expect(reg.activateWaiting).toHaveBeenCalledTimes(1);
      expect(reg.unregisterStuck).toHaveBeenCalledTimes(1);
      expect(state.hash).toBe('#/about');
      expect(state.reload).toHaveBeenCalledTimes(1);
    } finally {
      restoreLocation();
      restoreSw();
      vi.useRealTimers();
    }
  });

  it('applyUpdate without a waiting worker runs a manual check instead', async () => {
    const update = vi.fn(async () => {});
    const manager = createUpdateManager({
      env: () => online,
      register: async () => ({
        update,
        peek: () => ({ waiting: false, installing: false }),
      }),
    });
    manager.applyUpdate();
    await vi.waitFor(() => expect(update).toHaveBeenCalled());
    expect(manager.snapshot().phase).toBe('up-to-date');
  });

  it('applyUpdate settles to error and restores hash when activation fails', async () => {
    const { state, restore: restoreLocation } = stubLocationObject();
    state.hash = '#/merge';
    const { restore: restoreSw } = stubSwContainer({ active: true });
    try {
      const manager = createUpdateManager({
        env: () => online,
        autoCheckDelayMs: 0,
        register: async () => ({
          update: async () => {},
          peek: () => ({ waiting: true, installing: false }),
          activateWaiting: () => {
            throw new Error('postMessage failed');
          },
        }),
      });
      manager.init();
      await Promise.resolve();
      await manager.checkForUpdates(true);
      expect(manager.snapshot().phase).toBe('error');
      expect(state.hash).toBe('#/merge');
      expect(state.reload).not.toHaveBeenCalled();
    } finally {
      restoreLocation();
      restoreSw();
    }
  });
});

describe('manual update race fixes', () => {
  function stubReload() {
    const reload = vi.fn();
    const realLocation = window.location;
    Object.defineProperty(window, 'location', {
      value: { ...realLocation, reload },
      configurable: true,
      writable: true,
    });
    return {
      reload,
      restore: () =>
        Object.defineProperty(window, 'location', {
          value: realLocation,
          configurable: true,
          writable: true,
        }),
    };
  }

  function stubSwContainer() {
    const container = new EventTarget();
    const previous = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: Object.assign(container, {
        register: vi.fn(),
        controller: null,
      }),
    });
    return {
      container,
      restore: () => {
        if (previous) Object.defineProperty(navigator, 'serviceWorker', previous);
        else Reflect.deleteProperty(navigator, 'serviceWorker');
      },
    };
  }

  it('activates an already-waiting worker immediately and reloads on controllerchange', async () => {
    const { reload, restore: restoreLocation } = stubReload();
    const { container, restore: restoreSw } = stubSwContainer();
    const activateWaiting = vi.fn();
    try {
      const manager = createUpdateManager({
        env: () => online,
        autoCheckDelayMs: 0,
        register: async () => ({
          update: async () => {},
          peek: () => ({ waiting: true, installing: false }),
          activateWaiting,
        }),
      });
      manager.init();
      await Promise.resolve();
      await manager.checkForUpdates(true);
      expect(manager.snapshot().phase).toBe('applying');
      expect(activateWaiting).toHaveBeenCalledOnce();
      container.dispatchEvent(new Event('controllerchange'));
      expect(reload).toHaveBeenCalledOnce();
    } finally {
      restoreLocation();
      restoreSw();
    }
  });

  it('waits for an installing worker, then activates it once installed', async () => {
    const activateWaiting = vi.fn();
    let waiting = false;
    const manager = createUpdateManager({
      env: () => online,
      autoCheckDelayMs: 0,
      register: async () => ({
        update: async () => {},
        peek: () => ({ waiting, installing: !waiting }),
        awaitInstalled: async () => {
          waiting = true;
          return 'installed';
        },
        activateWaiting,
      }),
    });
    manager.init();
    await Promise.resolve();
    await manager.checkForUpdates(true);
    expect(manager.snapshot().phase).toBe('applying');
    expect(activateWaiting).toHaveBeenCalledOnce();
  });

  it('surfaces a retryable error when the install goes redundant', async () => {
    const manager = createUpdateManager({
      env: () => online,
      autoCheckDelayMs: 0,
      register: async () => ({
        update: async () => {},
        peek: () => ({ waiting: false, installing: true }),
        awaitInstalled: async () => 'redundant',
      }),
    });
    manager.init();
    await Promise.resolve();
    await manager.checkForUpdates(true);
    expect(manager.snapshot().phase).toBe('error');
    expect(manager.snapshot().canCheck).toBe(true);
  });

  it('claims up-to-date only when no waiting or installing worker appears', async () => {
    const activateWaiting = vi.fn();
    const manager = createUpdateManager({
      env: () => online,
      autoCheckDelayMs: 0,
      register: async () => ({
        update: async () => {},
        peek: () => ({ waiting: false, installing: false }),
        activateWaiting,
      }),
    });
    manager.init();
    await Promise.resolve();
    await manager.checkForUpdates(true);
    expect(manager.snapshot().phase).toBe('up-to-date');
    expect(activateWaiting).not.toHaveBeenCalled();
  });

  it('registers with updateViaCache none and posts SKIP_WAITING to the waiter', async () => {
    const postMessage = vi.fn();
    const register = vi.fn().mockResolvedValue({
      waiting: { postMessage, addEventListener: vi.fn(), state: 'installed' },
      active: { addEventListener: vi.fn(), state: 'activated' },
      installing: null,
      addEventListener: vi.fn(),
      update: vi.fn().mockResolvedValue(undefined),
    });
    const previous = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { register, controller: null },
    });
    try {
      const registrar = await defaultRegister({
        onNeedRefresh: vi.fn(),
        onOfflineReady: vi.fn(),
        onRegisterError: vi.fn(),
      });
      expect(register).toHaveBeenCalledWith('/sw.js', { updateViaCache: 'none' });
      registrar.activateWaiting?.();
      expect(postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    } finally {
      if (previous) Object.defineProperty(navigator, 'serviceWorker', previous);
      else Reflect.deleteProperty(navigator, 'serviceWorker');
    }
  });

  it('unregisterStuck deletes only Folio/Workbox caches and leaves unrelated caches intact', async () => {
    const unregister = vi.fn().mockResolvedValue(true);
    const register = vi.fn().mockResolvedValue({
      waiting: null,
      active: null,
      installing: null,
      addEventListener: vi.fn(),
      update: vi.fn().mockResolvedValue(undefined),
      unregister,
    });
    const deleted: string[] = [];
    const previousSw = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
    const previousCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches');
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { register, controller: null },
    });
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: {
        keys: vi
          .fn()
          .mockResolvedValue([
            'workbox-precache-v2-https://folio.example/',
            'folio-runtime-v1',
            'user-other-app-cache',
            'unrelated-v3',
          ]),
        delete: vi.fn(async (key: string) => {
          deleted.push(key);
          return true;
        }),
      },
    });
    try {
      const registrar = await defaultRegister({
        onNeedRefresh: vi.fn(),
        onOfflineReady: vi.fn(),
        onRegisterError: vi.fn(),
      });
      await registrar.unregisterStuck?.();
      expect(unregister).toHaveBeenCalledOnce();
      expect(deleted).toEqual(['workbox-precache-v2-https://folio.example/', 'folio-runtime-v1']);
    } finally {
      if (previousSw) Object.defineProperty(navigator, 'serviceWorker', previousSw);
      else Reflect.deleteProperty(navigator, 'serviceWorker');
      if (previousCaches) Object.defineProperty(globalThis, 'caches', previousCaches);
      else Reflect.deleteProperty(globalThis, 'caches');
    }
  });
});
