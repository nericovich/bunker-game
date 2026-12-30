import { useSyncExternalStore } from 'react';

/** A browser-local preference, not the shared game deck/theme. */
export type Appearance = 'dark' | 'light';
export const APPEARANCE_STORAGE_KEY = 'bunker_appearance';

let current: Appearance = 'dark';
let preference: Appearance | null = null;
let initialized = false;
let media: MediaQueryList | null = null;
const listeners = new Set<() => void>();

function isAppearance(value: unknown): value is Appearance {
  return value === 'dark' || value === 'light';
}

function readPreference(): Appearance | null {
  try {
    const value = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    return isAppearance(value) ? value : null;
  } catch {
    return null;
  }
}

function systemAppearance(): Appearance {
  return media?.matches ? 'light' : 'dark';
}

function applyAppearance(next: Appearance): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.appearance = next;
  }
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

export function initializeAppearance(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  preference = readPreference();
  try {
    if (typeof window.matchMedia === 'function') {
      media = window.matchMedia('(prefers-color-scheme: light)');
      const onSystemChange = () => {
        if (preference === null) applyAppearance(systemAppearance());
      };
      if (typeof media.addEventListener === 'function') media.addEventListener('change', onSystemChange);
      else if (typeof media.addListener === 'function') media.addListener(onSystemChange);
    }
  } catch {
    // Older/limited browsers: dark is the fallback.
    media = null;
  }
  applyAppearance(preference ?? systemAppearance());
  window.addEventListener('storage', (event) => {
    if (event.key !== APPEARANCE_STORAGE_KEY && event.key !== null) return;
    // The preference may have been cleared or changed in another tab.
    preference = event.key === APPEARANCE_STORAGE_KEY
      ? (isAppearance(event.newValue) ? event.newValue : null)
      : readPreference();
    applyAppearance(preference ?? systemAppearance());
  });
}

export function getAppearance(): Appearance {
  return current;
}

export function setAppearance(mode: Appearance): void {
  if (!isAppearance(mode)) return;
  initializeAppearance();
  preference = mode;
  applyAppearance(mode);
  try {
    window.localStorage.setItem(APPEARANCE_STORAGE_KEY, mode);
  } catch {
    // Continue using this selection for the current page if storage is unavailable.
  }
}

export function toggleAppearance(): void {
  initializeAppearance();
  setAppearance(current === 'dark' ? 'light' : 'dark');
}

function subscribe(listener: () => void): () => void {
  initializeAppearance();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useAppearance() {
  const appearance = useSyncExternalStore(subscribe, getAppearance, () => 'dark' as Appearance);
  return { appearance, setAppearance, toggleAppearance };
}
