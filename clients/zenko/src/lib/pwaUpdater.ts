const LAST_RELOAD_KEY = 'zenko_sw_last_reload';

export interface PwaUpdaterOptions {
  enabled?: boolean;
  swUrl?: string;
  checkIntervalMs?: number;
  minCheckGapMs?: number;
  pendingRetryMs?: number;
  reloadCooldownMs?: number;
  reload?: () => void;
}

/**
 * Detecta si la persona usuaria tiene un modal abierto o un campo de texto enfocado,
 * para no recargar la PWA en medio de una carga o edición de orden.
 */
export function isUserBusyEditing(): boolean {
  if (typeof document === 'undefined') return false;

  if (document.querySelector('[role="dialog"], [aria-modal="true"]')) {
    return true;
  }

  const active = document.activeElement as HTMLElement | null;
  if (active) {
    const tag = active.tagName?.toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active.isContentEditable) {
      return true;
    }
  }

  if (document.body?.style?.overflow === 'hidden') {
    return true;
  }

  return false;
}

function canReloadNow(reloadCooldownMs: number): boolean {
  try {
    const raw = sessionStorage.getItem(LAST_RELOAD_KEY);
    if (!raw) return true;
    const last = Number(raw);
    if (!Number.isFinite(last)) return true;
    return Date.now() - last >= reloadCooldownMs;
  } catch {
    return true;
  }
}

function markReloadTimestamp(): void {
  try {
    sessionStorage.setItem(LAST_RELOAD_KEY, String(Date.now()));
  } catch {
    // Ignorar errores de storage en modos privados restrictivos
  }
}

/**
 * Registra el Service Worker evitando caché HTTP (`updateViaCache: 'none'`),
 * busca actualizaciones periódicamente / al volver a la pestaña / al reconectar,
 * y recarga de forma segura en cuanto no haya un formulario o modal abierto.
 */
export function setupPwaAutoUpdate(options: PwaUpdaterOptions = {}): () => void {
  const {
    enabled = import.meta.env.PROD,
    swUrl = '/sw.js',
    checkIntervalMs = 15 * 60 * 1000,
    minCheckGapMs = 60 * 1000,
    pendingRetryMs = 1500,
    reloadCooldownMs = 10_000,
    reload = () => window.location.reload(),
  } = options;

  if (
    !enabled ||
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator) ||
    typeof window === 'undefined'
  ) {
    return () => {};
  }

  const sw = navigator.serviceWorker;
  const hadController = Boolean(sw.controller);

  let registration: ServiceWorkerRegistration | null = null;
  let lastCheckAt = 0;
  let pendingReload = false;
  let reloading = false;
  let pendingTimer: ReturnType<typeof setInterval> | null = null;
  let disposed = false;

  const clearPendingTimer = () => {
    if (pendingTimer !== null) {
      clearInterval(pendingTimer);
      pendingTimer = null;
    }
  };

  const triggerReloadIfSafe = () => {
    if (disposed || reloading) return;
    if (!canReloadNow(reloadCooldownMs)) {
      pendingReload = false;
      clearPendingTimer();
      return;
    }
    if (isUserBusyEditing()) {
      pendingReload = true;
      if (pendingTimer === null) {
        pendingTimer = setInterval(() => {
          if (!isUserBusyEditing()) {
            triggerReloadIfSafe();
          }
        }, pendingRetryMs);
      }
      return;
    }

    pendingReload = false;
    clearPendingTimer();
    reloading = true;
    markReloadTimestamp();
    reload();
  };

  const checkForUpdate = (force = false) => {
    if (disposed || !registration || !navigator.onLine) return;
    const now = Date.now();
    if (!force && now - lastCheckAt < minCheckGapMs) return;
    lastCheckAt = now;
    void registration.update().catch(() => {});
  };

  const handleControllerChange = () => {
    if (!hadController) return;
    triggerReloadIfSafe();
  };

  const handleVisibilityChange = () => {
    if (document.visibilityState !== 'visible') return;
    if (pendingReload) {
      triggerReloadIfSafe();
    }
    checkForUpdate(false);
  };

  const handleFocus = () => {
    checkForUpdate(false);
  };

  const handleOnline = () => {
    checkForUpdate(true);
  };

  sw.addEventListener('controllerchange', handleControllerChange);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('focus', handleFocus);
  window.addEventListener('online', handleOnline);

  const checkTimer = setInterval(() => checkForUpdate(false), checkIntervalMs);

  void (async () => {
    try {
      const reg = await sw.register(swUrl, { scope: '/', updateViaCache: 'none' });
      if (disposed) return;
      registration = reg;
      if (reg.waiting) {
        reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
    } catch {
      // Silencioso: no romper la app ni generar ruido en crawlers / navegadores sin soporte
    }
  })();

  return () => {
    disposed = true;
    clearPendingTimer();
    clearInterval(checkTimer);
    sw.removeEventListener('controllerchange', handleControllerChange);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.removeEventListener('focus', handleFocus);
    window.removeEventListener('online', handleOnline);
  };
}
