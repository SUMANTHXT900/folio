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
});
