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
