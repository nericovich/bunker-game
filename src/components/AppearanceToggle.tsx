import { Moon, Sun } from 'lucide-react';
import { useAppearance } from '../appearance';

/** Local choice. Changing it never changes the game or publishes a deck update. */
export function AppearanceToggle({ className = '' }: { className?: string }) {
  const { appearance, toggleAppearance } = useAppearance();
  const dark = appearance === 'dark';
  return (
    <button
      type="button"
      className={`bunker-appearance-toggle ${className}`.trim()}
      aria-label="Тёмная тема"
      aria-pressed={dark}
      title={dark ? 'Переключить на светлую тему' : 'Переключить на тёмную тему'}
      onClick={toggleAppearance}
    >
      {dark ? <Moon size={16} aria-hidden="true" /> : <Sun size={16} aria-hidden="true" />}
      <span>{dark ? 'Тёмная' : 'Светлая'}</span>
    </button>
  );
}
