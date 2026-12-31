export type ThemePref = 'system' | 'light' | 'dark';

export const THEME_STORAGE = 'ledger-theme';

export function normalizeTheme(v: unknown): ThemePref {
  return v === 'light' || v === 'dark' || v === 'system' ? v : 'system';
}

export function applyTheme(pref: ThemePref) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (pref === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', pref);
}

export function storeTheme(pref: ThemePref) {
  try { localStorage.setItem(THEME_STORAGE, pref); } catch { /* ignore */ }
  applyTheme(pref);
}

export function readStoredTheme(): ThemePref {
  try {
    const t = localStorage.getItem(THEME_STORAGE);
    if (t === 'light' || t === 'dark' || t === 'system') return t;
  } catch { /* ignore */ }
  return 'system';
}