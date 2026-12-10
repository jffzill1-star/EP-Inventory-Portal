const DEV_SW_RELOAD_GUARD_KEY = 'ep_portal_dev_sw_cleaned';
const CACHE_BUST_PARAM = '_cb';

export interface CacheClearResult {
  unregisteredWorkers: number;
  deletedCaches: number;
}

/**
 * Unregisters all service workers and clears browser Cache Storage buckets.
 * Preserves Firebase Auth sessions, Firestore cloud data, and localStorage.
 */
export async function clearBrowserAppCaches(): Promise<CacheClearResult> {
  let unregisteredWorkers = 0;
  let deletedCaches = 0;

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const registrations = await navigator.serviceWorker.getRegistrations();
      const results = await Promise.all(
        registrations.map((reg) => reg.unregister().catch(() => false))
      );
      unregisteredWorkers = results.filter(Boolean).length;
    } catch {
      // Ignore environments where serviceWorker access is restricted
    }
  }

  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const cacheKeys = await window.caches.keys();
      const results = await Promise.all(
        cacheKeys.map((key) => window.caches.delete(key).catch(() => false))
      );
      deletedCaches = results.filter(Boolean).length;
    } catch {
      // Ignore environments where Cache Storage is unavailable
    }
  }

  return { unregisteredWorkers, deletedCaches };
}

/**
 * Strips any temporary cache-busting query param after a manual cache reset reload
 * so the browser address bar stays clean.
 */
function stripCacheBustParam(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has(CACHE_BUST_PARAM)) {
      url.searchParams.delete(CACHE_BUST_PARAM);
      window.history.replaceState(window.history.state, '', url.toString());
    }
  } catch {
    // Ignore URL parsing issues
  }
}

type PreReloadHook = () => Promise<void> | void;

const preReloadHooks = new Set<PreReloadHook>();

/**
 * Registers an async flush callback to run before an automatic PWA update reload
 * or manual cache reset so pending Firestore edits are never aborted mid-flight.
 */
export function registerPreReloadFlushHook(hook: PreReloadHook): () => void {
  preReloadHooks.add(hook);
  return () => {
    preReloadHooks.delete(hook);
  };
}

async function runPreReloadHooks(timeoutMs = 3500): Promise<void> {
  if (preReloadHooks.size === 0 || typeof window === 'undefined') return;
  try {
    await Promise.race([
      Promise.allSettled(Array.from(preReloadHooks).map((fn) => Promise.resolve(fn()))),
      new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs)),
    ]);
  } catch {
    // Never block reload indefinitely
  }
}

/**
 * Clears all service workers and Cache Storage entries, then forces a fresh reload.
 * Intended for the manual Admin "Reset App Cache & Reload" button.
 */
export async function resetAppCacheAndReload(): Promise<CacheClearResult> {
  await runPreReloadHooks(3500);
  const result = await clearBrowserAppCaches();

  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(DEV_SW_RELOAD_GUARD_KEY);
    } catch {
      // Ignore sessionStorage restrictions
    }

    try {
      const url = new URL(window.location.href);
      url.searchParams.set(CACHE_BUST_PARAM, String(Date.now()));
      window.location.replace(url.toString());
    } catch {
      window.location.reload();
    }
  }

  return result;
}

/**
 * Initializes the PWA service worker & cache lifecycle:
 * - In development: automatically unregisters any stale service worker and clears
 *   Workbox caches, triggering at most one guarded reload if a stale SW was present.
 * - In production: registers the auto-updating Workbox service worker, checks for
 *   updates on tab focus/interval, and flushes pending cloud writes before reloading
 *   once a new worker takes control.
 */
export function initPwaCacheLifecycle(): void {
  if (typeof window === 'undefined') return;

  stripCacheBustParam();

  if (import.meta.env.DEV) {
    const hadController =
      'serviceWorker' in navigator && Boolean(navigator.serviceWorker.controller);

    void clearBrowserAppCaches().then(({ unregisteredWorkers, deletedCaches }) => {
      const removedStaleSw = hadController || unregisteredWorkers > 0;
      if (!removedStaleSw && deletedCaches === 0) return;

      let alreadyReloaded = false;
      try {
        alreadyReloaded =
          window.sessionStorage.getItem(DEV_SW_RELOAD_GUARD_KEY) === '1';
      } catch {
        // Ignore sessionStorage restrictions
      }

      if (removedStaleSw && !alreadyReloaded) {
        try {
          window.sessionStorage.setItem(DEV_SW_RELOAD_GUARD_KEY, '1');
        } catch {
          // Ignore sessionStorage restrictions
        }
        window.location.reload();
      }
    });
    return;
  }

  // Production auto-update registration with flush-before-reload protection
  let reloading = false;
  if ('serviceWorker' in navigator) {
    const hadExistingController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadExistingController || reloading) return;
      reloading = true;
      void runPreReloadHooks(3500).finally(() => {
        window.location.reload();
      });
    });
  }

  void import('virtual:pwa-register')
    .then(({ registerSW }) => {
      registerSW({
        immediate: true,
        onRegisteredSW(_swUrl, registration) {
          if (!registration) return;

          const checkForUpdate = () => {
            if (navigator.onLine) {
              void registration.update().catch(() => {});
            }
          };

          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              checkForUpdate();
            }
          });

          window.setInterval(checkForUpdate, 30 * 60 * 1000);
        },
      });
    })
    .catch(() => {
      // Ignore if virtual:pwa-register is unavailable
    });
}
