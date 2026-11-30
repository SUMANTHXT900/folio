/** Safe PWA updates: never force a waiting worker over another open client. */
export type UpdatePhase =
  | 'unknown'
  | 'local'
  | 'unsupported'
  | 'idle'
  | 'checking'
  | 'applying'
  | 'up-to-date'
  | 'offline'
  | 'error'
  | 'waiting';
export interface UpdateSnapshot {
  phase: UpdatePhase;
  checking: boolean;
  statusText: string;
  canCheck: boolean;
  updatedFrom?: string | null;
  offlineReady?: boolean;
}
export interface UpdateEnv {
  hostname: string;
  secureContext: boolean;
  online: boolean;
  swSupported: boolean;
}
export type EnvClass = 'local' | 'unsupported' | 'ok';
export function classifyEnv(env: UpdateEnv): EnvClass {
  const h = env.hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (
    !h ||
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h === '127.0.0.1' ||
    h === '::1' ||
    h === '0.0.0.0'
  )
    return 'local';
  if (
    !env.secureContext &&
    (h.startsWith('192.168.') ||
      h.startsWith('10.') ||
      h.endsWith('.local') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h))
  )
    return 'local';
  return env.swSupported && env.secureContext ? 'ok' : 'unsupported';
}
export function defaultEnv(): UpdateEnv {
  if (typeof window === 'undefined')
    return { hostname: '', secureContext: false, online: false, swSupported: false };
  return {
    hostname: location.hostname,
    secureContext: window.isSecureContext,
    online: navigator.onLine,
    swSupported: 'serviceWorker' in navigator,
  };
}
export interface Registrar {
  update: () => Promise<void>;
  applyUpdate?: () => void | Promise<void>;
}
export interface RegistrarHooks {
  onNeedRefresh: () => void;
  onOfflineReady: () => void;
  onRegisterError: (error: unknown) => void;
}
/** Native registration deliberately has no controlling-event reload or skipWaiting. */
export async function defaultRegister(hooks: RegistrarHooks): Promise<Registrar> {
  const reg = await navigator.serviceWorker.register('/sw.js');
  const inspect = () => {
    if (reg.active?.state === 'activated') hooks.onOfflineReady();
    if (reg.waiting && reg.active) hooks.onNeedRefresh();
  };
  const watch = (worker: ServiceWorker) => {
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' || worker.state === 'activated') inspect();
      if (worker.state === 'redundant' && !reg.active && !reg.waiting)
        hooks.onRegisterError(new Error('Service worker installation failed'));
    });
  };
  reg.addEventListener('updatefound', () => {
    if (reg.installing) watch(reg.installing);
  });
  if (reg.installing) watch(reg.installing);
  if (reg.active && reg.active.state !== 'activated') watch(reg.active);
  inspect();
  return {
    update: async () => {
      await reg.update();
      const worker = reg.installing;
      if (worker && !['installed', 'activated', 'redundant'].includes(worker.state)) {
        await new Promise<void>((resolve, reject) => {
          const onState = () => {
            if (worker.state === 'redundant') {
              worker.removeEventListener('statechange', onState);
              reject(new Error('Worker installation failed'));
            } else if (worker.state === 'installed' || worker.state === 'activated') {
              worker.removeEventListener('statechange', onState);
              resolve();
            }
          };
          worker.addEventListener('statechange', onState);
          onState();
        });
      }
      inspect();
    },
  };
}
export interface UpdateManagerOptions {
  register?: (hooks: RegistrarHooks) => Promise<Registrar>;
  env?: () => UpdateEnv;
  autoCheckDelayMs?: number;
  settleWaitMs?: number;
  updateTimeoutMs?: number;
  resurfaceIntervalMs?: number;
}
export function statusTextFor(phase: UpdatePhase): string {
  switch (phase) {
    case 'unknown':
      return 'Preparing update check…';
    case 'local':
      return 'Preview build — update checks run on the deployed site.';
    case 'unsupported':
      return 'This browser cannot check for updates.';
    case 'idle':
      return 'Tap Update to check for the latest version.';
    case 'checking':
      return 'Checking for updates…';
    case 'applying':
      return 'Updating…';
    case 'up-to-date':
      return 'Folio is up to date.';
    case 'offline':
      return 'You are offline — reconnect and tap Update.';
    case 'error':
      return 'Update or offline setup failed — reconnect and tap Update to retry.';
    case 'waiting':
      return 'Update ready. Save your work, then close all Folio tabs and reopen the app to finish updating.';
  }
}
export function createUpdateManager(options: UpdateManagerOptions = {}) {
  const env = options.env ?? defaultEnv;
  const register = options.register ?? defaultRegister;
  let phase: UpdatePhase = 'unknown';
  let checking = false,
    initialized = false,
    waiting = false,
    offlineReady = false;
  let registrar: Registrar | null = null;
  let registration: Promise<Registrar | null> | null = null;
  let lastCheckAt = 0;
  let cached: UpdateSnapshot | null = null;
  const listeners = new Set<() => void>();
  const emit = () => {
    cached = null;
    listeners.forEach((fn) => fn());
  };
  const setPhase = (p: UpdatePhase) => {
    phase = p;
    emit();
  };
  const ensureRegistrar = () => {
    if (registrar) return Promise.resolve(registrar);
    if (registration) return registration;
    let installFailed = false;
    registration = register({
      onNeedRefresh: () => {
        waiting = true;
        setPhase('waiting');
      },
      onOfflineReady: () => {
        if (offlineReady) return;
        offlineReady = true;
        emit();
      },
      onRegisterError: () => {
        installFailed = true;
        registrar = null;
        offlineReady = false;
        if (!waiting) setPhase('error');
      },
    })
      .then((r) => {
        if (installFailed) return null;
        registrar = r;
        return r;
      })
      .catch(() => {
        if (!waiting) setPhase('error');
        return null;
      })
      .finally(() => {
        registration = null;
      });
    return registration;
  };
  const checkForUpdates = async (manual = false) => {
    if (checking) return;
    const current = env();
    if (!current.online) {
      if (manual && !waiting) setPhase('offline');
      return;
    }
    const cls = classifyEnv(current);
    if (cls !== 'ok') {
      if (manual) setPhase(cls);
      return;
    }
    checking = true;
    if (manual && !waiting) setPhase('checking');
    else emit();
    lastCheckAt = Date.now();
    try {
      const reg = await ensureRegistrar();
      if (!reg) throw new Error('Registration failed');
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          reg.update(),
          new Promise<never>((_, reject) => {
            timeout = setTimeout(
              () => reject(new Error('Update timed out')),
              options.updateTimeoutMs ?? 15000,
            );
          }),
        ]);
      } finally {
        if (timeout !== undefined) clearTimeout(timeout);
      }
      // update() may return while installation continues; an install event can
      // subsequently replace this status with 'waiting'. Never claim offline
      // readiness until the service worker is active.
      if (!waiting && manual) setPhase('up-to-date');
    } catch {
      if (!offlineReady) registrar = null;
      if (!waiting) setPhase('error');
    } finally {
      checking = false;
      emit();
    }
  };
  const init = () => {
    if (initialized) return;
    initialized = true;
    const e = env(),
      cls = classifyEnv(e);
    if (cls !== 'ok') {
      setPhase(cls);
      return;
    }
    setPhase(e.online ? 'idle' : 'offline');
    // Register even when offline: an existing worker can establish readiness.
    void ensureRegistrar().then((reg) => {
      if (reg && (options.autoCheckDelayMs ?? 3000) > 0)
        setTimeout(() => void checkForUpdates(), options.autoCheckDelayMs ?? 3000);
    });
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      window.addEventListener('online', () => {
        if (phase === 'offline' || phase === 'error') {
          setPhase('idle');
          void checkForUpdates();
        }
      });
      window.addEventListener('offline', () => {
        if (!waiting) setPhase('offline');
      });
      const resurface = () => {
        if (
          document.visibilityState === 'visible' &&
          !waiting &&
          Date.now() - lastCheckAt >= (options.resurfaceIntervalMs ?? 3600000)
        )
          void checkForUpdates();
      };
      document.addEventListener('visibilitychange', resurface);
      window.addEventListener('pageshow', resurface);
    }
  };
  return {
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    snapshot: (): UpdateSnapshot =>
      (cached ??= {
        phase,
        checking,
        statusText: statusTextFor(phase),
        canCheck:
          !checking && ['idle', 'up-to-date', 'error', 'offline', 'waiting'].includes(phase),
        offlineReady,
        updatedFrom: null,
      }),
    init,
    checkForUpdates,
  };
}
export type UpdateManager = ReturnType<typeof createUpdateManager>;
export const updateManager = createUpdateManager();
