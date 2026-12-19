import type { ThemeId } from './themes';
import type { PerkConfig } from './utils/perkRules';

export interface Card {
  id: string;
  label: string;
  title: string;
  description: string;
  revealed: boolean;
  perk_used?: boolean;
  effect?: Pick<PerkConfig, 'actionType' | 'category' | 'defaultStatus'>;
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
}

export interface GameSession {
  generation_id: number;
  createdAt: string;
  deckId?: ThemeId;
  playerCount: number;
  perksPerPlayer: number;
  world: WorldCard[];
  players: Player[];
  timer?: GameTimer;
}

export interface DeckCard {
  category: string;
  title: string;
  description: string;
  effect?: { actionType: string; category?: string; defaultStatus?: string };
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

export const FORBIDDEN_PERK_ACTIONS = [
  'перераздач',
  'переразд',
  'роли',
  'роль',
  'раздать роли',
  'перераспредел',
  'redistrib',
  'role',
];

export function isPerkApplicable(card: Card): boolean {
  if (!card.label.startsWith('Перк')) return false;
  const text = `${card.title} ${card.description}`.toLowerCase();
  return !FORBIDDEN_PERK_ACTIONS.some(k => text.includes(k));
}
