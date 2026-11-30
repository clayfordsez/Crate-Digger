const KEY_DEMO = 'cd.demo';

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* storage unavailable — settings just won't persist */
  }
}

const KEY_BACKEND = 'cd.backendUrl';
const KEY_APP_KEY = 'cd.appKey';

/**
 * Where the backend lives. When the app is served by Catalyst (cloud build) it is the
 * same origin; otherwise it comes from Settings or VITE_BACKEND_URL (local development).
 */
export function getBackendUrl(): string {
  const stored = safeGet(KEY_BACKEND);
  if (stored) return stored;
  if (import.meta.env.VITE_BACKEND_URL) return import.meta.env.VITE_BACKEND_URL as string;
  if (import.meta.env.VITE_CLOUD === '1') return window.location.origin;
  return '';
}

export function setBackendUrl(url: string) {
  const v = url.trim().replace(/\/+$/, '');
  safeSet(KEY_BACKEND, v && v !== window.location.origin ? v : null);
}

/** The personal app key that authorizes this device against the backend. */
export function getAppKey(): string {
  return safeGet(KEY_APP_KEY) ?? '';
}

export function setAppKey(key: string) {
  safeSet(KEY_APP_KEY, key.trim() || null);
}

/** Link that pairs the Android widget with this backend (handled by the Crate Digger app). */
export function widgetPairingLink(): string {
  const p = new URLSearchParams({ url: getBackendUrl(), key: getAppKey() });
  return `cratedigger://pair?${p}`;
}

export function isDemoMode(): boolean {
  return safeGet(KEY_DEMO) === '1';
}

export function setDemoMode(on: boolean) {
  safeSet(KEY_DEMO, on ? '1' : null);
}
