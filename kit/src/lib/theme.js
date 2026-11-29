import { browser } from '$app/environment';
import { writable } from 'svelte/store';

const STORAGE_KEY = 'memo-theme'; // 'light' | 'dark'

function getInitialTheme() {
  if (!browser) return 'dark';
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch { /* The current session can still use a theme without storage. */ }
  return 'dark';
}

export const theme = writable(getInitialTheme());

export function applyTheme(t) {
  if (!browser || (t !== 'light' && t !== 'dark')) return;
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem(STORAGE_KEY, t); } catch {}
}

export function setTheme(t) {
  if (t !== 'light' && t !== 'dark') return;
  theme.set(t);
  applyTheme(t);
}

export function toggleTheme() {
  theme.update((t) => {
    const next = t === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    return next;
  });
}

