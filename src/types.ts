import type { ThemeId } from './themes';
import type { PerkAction } from './game/deck';

export interface Card {
  id: string;
  label: string;
  title: string;
  description: string;
  revealed: boolean;
  perk_used?: boolean;
  canUndo?: boolean; // В публичном представлении сыгранного перка вместо служебных полей.
  // Только у перков: игровое действие из колоды (см. src/game/deck.ts)
  action?: PerkAction;
  actionCategory?: string;
  status?: string;
  // Что перк сделал при применении — нужно, чтобы его можно было отменить
  applied?: { playerId: string; status: string };
  // Снимок на момент тайного просмотра. Доступен ведущему и владельцу перка.
  peek?: { playerName: string; label: string; title: string; description: string };
}

export interface WorldCard {
  id: string;
  label: string;
  title: string;
  description: string;
  revealed: boolean;
  accent_color: string;
  label_color: string;
}

export interface Player {
  id: string;
  name: string;
  cards: Card[];
  isEliminated?: boolean;
  inBunker?: boolean;
  statuses?: string[];
}

export interface PerkActionPayload {
  perkId: string;
  sourcePlayerId?: string;
  action: string;
  targetPlayerId?: string;
  secondPlayerId?: string;
  category?: string;
  statusText?: string;
  minutesToAdd?: number;
}

export interface GameTimer {
  initialSeconds: number;
  remainingSeconds?: number;
  endsAt: number | null;
  isRunning: boolean;
  updatedAt?: number;
  visible?: boolean;
}

export function isTimerVisible(timer?: GameTimer): timer is GameTimer {
  return !!timer && (timer.visible || timer.isRunning ||
    (timer.remainingSeconds !== undefined && timer.remainingSeconds < timer.initialSeconds));
}

type CardFace = Pick<Card, 'title' | 'description' | 'revealed'>;

// Запоминаем только последствия перка. Снимки закрытых карт не выдаются игрокам.
export interface PerkHistoryEntry {
  cards?: Array<{ id: string; before: CardFace; after: CardFace }>;
  timer?: { before: GameTimer; after: GameTimer };
  revivedPlayerId?: string;
}

export interface GameSession {
  revision?: number;
  perkHistory?: Record<string, PerkHistoryEntry>;
  generation_id: number;
  createdAt: string;
  deckId?: ThemeId;
  playerCount: number;
  perksPerPlayer: number;
  world: WorldCard[];
  players: Player[];
  timer?: GameTimer;
}

export type Role = 'player' | 'host';

// Цвета задаются CSS-переменными темы (см. index.css); значение после запятой — цвет IT-темы
export const CARD_COLORS: Record<string, string> = {
  'Профессия': 'var(--cat-profession, #2563eb)', // Blue
  'Биология': 'var(--cat-biology, #059669)',     // Emerald
  'Здоровье': 'var(--cat-health, #d97706)',      // Amber
  'Хобби': 'var(--cat-hobby, #7c3aed)',          // Purple
  'Багаж': 'var(--cat-baggage, #475569)',        // Slate
  'Факт': 'var(--cat-fact, #0891b2)',            // Cyan
  'Перк': 'var(--cat-perk, #db2777)',            // Pink
  'Апокалипсис': 'var(--cat-apocalypse, #e11d48)', // Rose
  'Бункер': 'var(--cat-bunker, #3b82f6)',        // Sky
  'Угроза': 'var(--cat-threat, #f59e0b)',        // Orange
};

export function isPerkApplicable(card: Card): boolean {
  return card.label.startsWith('Перк');
}
