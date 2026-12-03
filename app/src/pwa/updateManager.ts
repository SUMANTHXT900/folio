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
export const isFolioCacheKey = (key: string): boolean =>
  key.startsWith('workbox-') || key.startsWith('folio-');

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
  /** Sync peek at native worker state. Absent in legacy test doubles. */
  peek?: () => RegistrationState;
  /**
   * Wait for an in-flight installing worker to settle. Resolves 'installed'
   * when a waiting worker is ready to activate, 'redundant' when the install
   * failed, 'timeout' when nothing settled in time. Absent in legacy doubles.
   */
  awaitInstalled?: (timeoutMs: number) => Promise<'installed' | 'redundant' | 'timeout'>;
  /** Post SKIP_WAITING to the waiting worker. Absent in legacy doubles. */
  activateWaiting?: () => void;
  /**
   * Last-resort recovery for a worker that never takes control (no
   * controllerchange after SKIP_WAITING, or no controller at all, e.g. after
   * a hard refresh): unregister the stuck registration and drop caches so a
   * reload fetches the fresh build from the network. Absent in legacy
   * test doubles.
   */
  unregisterStuck?: () => Promise<void>;
}
export interface RegistrationState {
  waiting: boolean;
  installing: boolean;
}
export interface RegistrarHooks {
  onNeedRefresh: () => void;
  onOfflineReady: () => void;
  onRegisterError: (error: unknown) => void;
}
/** Native registration: no-cache SW script, explicit update handshake. */
export async function defaultRegister(hooks: RegistrarHooks): Promise<Registrar> {
  // updateViaCache: 'none' forces a network revalidation of /sw.js on every
  // update() — without it a cached SW script makes "up to date" a lie.
  const reg = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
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
  const peek = (): RegistrationState => ({
    waiting: reg.waiting !== null,
    installing:
      reg.installing !== null &&
      !['installed', 'activated', 'redundant'].includes(reg.installing.state),
  });
  return {
    update: async () => {
      await reg.update();
    },
    peek,
    awaitInstalled: (timeoutMs: number) =>
      new Promise<'installed' | 'redundant' | 'timeout'>((resolve) => {
        // update() resolves when Chrome STARTS checking — the installing
        // worker can appear a tick later, so allow a short grace window.
        if (reg.waiting && !reg.installing) {
          resolve('installed');
          return;
        }
        if (reg.installing) {
          settle(reg.installing);
          return;
        }
        const grace = setTimeout(() => {
          reg.removeEventListener('updatefound', onFound);
          settle(reg.installing);
        }, 1500);
        const onFound = () => {
          clearTimeout(grace);
          reg.removeEventListener('updatefound', onFound);
          settle(reg.installing);
        };
        reg.addEventListener('updatefound', onFound);
        function settle(worker: ServiceWorker | null) {
          if (!worker) {
            resolve('timeout');
            return;
          }
          if (worker.state === 'installed' || worker.state === 'activated') {
            resolve('installed');
            return;
          }
          if (worker.state === 'redundant') {
            resolve('redundant');
            return;
          }
          const timer = setTimeout(() => {
            worker.removeEventListener('statechange', onState);
            resolve(reg.waiting ? 'installed' : 'timeout');
          }, timeoutMs);
          const onState = () => {
            if (worker.state === 'installed' || worker.state === 'activated') {
              clearTimeout(timer);
              worker.removeEventListener('statechange', onState);
              resolve('installed');
            } else if (worker.state === 'redundant') {
              clearTimeout(timer);
              worker.removeEventListener('statechange', onState);
              resolve('redundant');
            }
          };
          worker.addEventListener('statechange', onState);
        }
      }),
    activateWaiting: () => {
      reg.waiting?.postMessage({ type: 'SKIP_WAITING' });
    },
    unregisterStuck: async () => {
      try {
        await reg.unregister();
      } catch {
        // Best effort: the reload below is what guarantees freshness.
      }
      if (typeof caches !== 'undefined') {
        let keys: string[] = [];
        try {
          keys = await caches.keys();
        } catch {
          keys = [];
        }
        await Promise.all(
          keys.filter(isFolioCacheKey).map((key) => caches.delete(key).catch(() => false)),
        );
      }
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
/**
 * How long to wait for the new worker to take control after SKIP_WAITING
 * before concluding it is stuck (hard refresh, killed worker, failed
 * activation) and falling back to unregister + reload.
 */
export const APPLY_STUCK_TIMEOUT_MS = 3000;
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
  /**
   * One-click update with a waiting worker:
   * 1. Navigate to `#/about` first so the post-reload landing shows the new
   *    version and its release notes.
   * 2. Attach a one-shot `controllerchange` listener BEFORE posting
   *    SKIP_WAITING so a fast swap can't slip past; reload when it fires.
   * 3. Stuck-worker safety net: no controller at all (hard refresh clears
   *    control without clearing the registration), or no `controllerchange`
   *    within APPLY_STUCK_TIMEOUT_MS — unregister the stuck registration,
   *    drop caches, and reload onto `#/about` so the user is never stranded
   *    on an old build. Falls back to the legacy applyUpdate hook.
   */
  const activateWaiting = (reg: Registrar) => {
    if (!reg.activateWaiting && !reg.applyUpdate) {
      waiting = false;
      setPhase('error');
      return;
    }
    const previousHash = typeof window !== 'undefined' ? window.location.hash : '';
    let cleanupWatchdog = () => {};
    const abortActivation = () => {
      cleanupWatchdog();
      if (typeof window !== 'undefined' && previousHash && window.location.hash === '#/about') {
        try {
          window.location.hash = previousHash;
        } catch {
          // Non-DOM test env
        }
      }
      waiting = false;
      setPhase('error');
    };
    setPhase('applying');
    if (typeof window !== 'undefined') {
      try {
        window.location.hash = '#/about';
      } catch {
        // Non-DOM test env: the reload below still proves the handoff.
      }
    }
    if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
      const container = navigator.serviceWorker;
      let settled = false;
      const recoverStuck = () => {
        if (settled) return;
        settled = true;
        void (async () => {
          try {
            await reg.unregisterStuck?.();
          } catch {
            // Best effort: the reload is what guarantees freshness.
          }
          window.location.reload();
        })();
      };
      if (container.controller === null) {
        recoverStuck();
      } else {
        const onController = () => {
          if (settled) return;
          settled = true;
          clearTimeout(watchdog);
          window.location.reload();
        };
        const watchdog = setTimeout(() => {
          container.removeEventListener('controllerchange', onController);
          recoverStuck();
        }, APPLY_STUCK_TIMEOUT_MS);
        container.addEventListener('controllerchange', onController, { once: true });
        cleanupWatchdog = () => {
          settled = true;
          clearTimeout(watchdog);
          container.removeEventListener('controllerchange', onController);
        };
      }
    }
    try {
      if (reg.activateWaiting) {
        reg.activateWaiting();
      } else if (reg.applyUpdate) {
        Promise.resolve(reg.applyUpdate()).catch(() => {
          abortActivation();
        });
      }
    } catch {
      abortActivation();
    }
  };
  /**
   * Shared entry for the global toast and the About Update button. When a
   * waiting worker is already known, apply it now; otherwise run a manual
   * check (which activates a waiting worker when the check finds one, or
   * reports up-to-date/error like before).
   */
  const applyUpdate = () => {
    if (phase === 'applying') return;
    const reg = registrar;
    if (reg && (reg.peek?.().waiting ?? waiting)) activateWaiting(reg);
    else void checkForUpdates(true);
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
      const timeoutMs = options.updateTimeoutMs ?? 15000;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          reg.update(),
          new Promise<never>((_, reject) => {
            timeout = setTimeout(() => reject(new Error('Update timed out')), timeoutMs);
          }),
        ]);
      } finally {
        if (timeout !== undefined) clearTimeout(timeout);
      }
      const state = reg.peek?.() ?? { waiting: false, installing: false };
      // A waiting worker means an update is ready. On a manual check activate
      // it now; on a background check the 'waiting' phase (set via
      // onNeedRefresh) already tells the user — never auto-reload a tab.
      if (state.waiting) {
        if (manual) activateWaiting(reg);
        return;
      }
      // update() resolves when Chrome STARTS checking, not when a new worker
      // finishes installing. An in-flight worker must settle before any
      // "up to date" claim — otherwise a real update reads as current.
      if (state.installing) {
        const settled = await (reg.awaitInstalled?.(timeoutMs) ?? 'timeout');
        if (settled === 'installed' && (reg.peek?.().waiting ?? false)) {
          if (manual) activateWaiting(reg);
          return;
        }
        throw new Error(
          settled === 'redundant' ? 'Worker installation failed' : 'Update timed out',
        );
      }
      // update() settled with no waiting or installing worker: truly current.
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
    // No automatic check here: the host owns the launch check (StudioApp
    // mount calls checkForUpdates explicitly), so tests and embeddings stay
    // deterministic. An explicit autoCheckDelayMs > 0 schedules one delayed
    // passive check; visibilitychange/pageshow resurface rechecks cover tabs
    // left open across deploys.
    void ensureRegistrar().then((reg) => {
      if (!reg) return;
      const delay = options.autoCheckDelayMs ?? 0;
      if (delay > 0) setTimeout(() => void checkForUpdates(), delay);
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
    applyUpdate,
  };
}
export type UpdateManager = ReturnType<typeof createUpdateManager>;
export const updateManager = createUpdateManager();
