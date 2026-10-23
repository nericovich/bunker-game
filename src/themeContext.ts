import { createContext, useContext } from 'react';
import { DEFAULT_THEME, isThemeId, ThemeId, ThemeInfo, THEMES } from './themes';

export const ThemeContext = createContext<ThemeInfo>(THEMES[DEFAULT_THEME]);

export function useTheme(): ThemeInfo {
  return useContext(ThemeContext);
}

const STORAGE_KEY = 'bunker_theme';

// Последняя тема запоминается в браузере, чтобы при перезагрузке не мигало IT-оформление
export function readCachedTheme(): ThemeId {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (isThemeId(value)) return value;
  } catch {
    // localStorage недоступен (приватный режим) — используем тему по умолчанию
  }
  return DEFAULT_THEME;
}

export function cacheTheme(theme: ThemeId) {
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // не критично
  }
}
