import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

const CHUNK_RELOAD_STORAGE_KEY = 'qismat_chunk_reload_at';
const CHUNK_RELOAD_COOLDOWN_MS = 20_000;

export function isDynamicImportFailureError(error: unknown): boolean {
  const msg =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : typeof error === 'string'
        ? error
        : '';
  const lower = msg.toLowerCase();
  return (
    lower.includes('failed to fetch dynamically imported module') ||
    lower.includes('error loading dynamically imported module') ||
    lower.includes('importing a module script failed') ||
    lower.includes('loading chunk') ||
    lower.includes('chunkloaderror') ||
    lower.includes('unable to preload css')
  );
}

function canAttemptChunkReload(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.sessionStorage.getItem(CHUNK_RELOAD_STORAGE_KEY);
    const lastAt = raw ? Number(raw) : 0;
    if (Number.isFinite(lastAt) && Date.now() - lastAt < CHUNK_RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(Date.now()));
    return true;
  } catch {
    return false;
  }
}

/**
 * Wraps React.lazy dynamic imports with automatic retry on transient network/Vite blips
 * and a guarded one-time reload fallback when a deployment/dev-restart invalidates chunk URLs.
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>
): LazyExoticComponent<T> {
  return lazy(async () => {
    let lastError: unknown;
    const delays = [250, 750];

    for (let attempt = 0; attempt <= delays.length; attempt++) {
      try {
        return await importer();
      } catch (err) {
        lastError = err;
        if (!isDynamicImportFailureError(err) || attempt >= delays.length) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
      }
    }

    if (isDynamicImportFailureError(lastError) && canAttemptChunkReload()) {
      window.location.reload();
      // Keep Suspense fallback mounted briefly while the browser reloads cleanly
      return await new Promise<{ default: T }>(() => {});
    }

    throw lastError;
  });
}
