const KEY_CLIENT_ID = 'cd.clientId';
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

export function getClientId(): string {
  return (safeGet(KEY_CLIENT_ID) || import.meta.env.VITE_SPOTIFY_CLIENT_ID || '').trim();
}

export function setClientId(id: string) {
  safeSet(KEY_CLIENT_ID, id.trim() || null);
}

export function getRedirectUri(): string {
  const configured = import.meta.env.VITE_SPOTIFY_REDIRECT_URI as string | undefined;
  if (configured) return configured;
  // origin + base path, e.g. http://127.0.0.1:5173/ or https://you.github.io/crate-digger/
  return new URL(import.meta.env.BASE_URL, window.location.origin).toString();
}

export function isDemoMode(): boolean {
  return safeGet(KEY_DEMO) === '1';
}

export function setDemoMode(on: boolean) {
  safeSet(KEY_DEMO, on ? '1' : null);
}
