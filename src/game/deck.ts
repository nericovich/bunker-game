// Формат колоды и её проверка. Используется сервером, конвертером xlsx → JSON и тестами.

export const PLAYER_CATEGORIES = ['Профессия', 'Биология', 'Здоровье', 'Хобби', 'Багаж', 'Факт'] as const;
export const WORLD_CATEGORIES = ['Апокалипсис', 'Бункер', 'Угроза'] as const;
export const PERK_CATEGORY = 'Перк';
export const DECK_CATEGORIES: readonly string[] = [...WORLD_CATEGORIES, ...PLAYER_CATEGORIES, PERK_CATEGORY];

// Сколько игроков максимум: каждая характеристика выдаётся без повторов
export const MAX_PLAYERS = 30;

// Игровые действия перков (поле action у карты перка)
export const PERK_ACTIONS = [
  'add_status',
  'reroll_threat',
  'reroll_own_card',
  'reroll_target_card',
  'reroll_all_category',
  'swap_cards',
  'revive_player',
  'reveal_card',
  'peek_card',
  'undo_perk',
  'add_timer',
] as const;
export type PerkAction = (typeof PERK_ACTIONS)[number];

// Действия, для которых можно зафиксировать категорию карты (иначе её выбирает ведущий)
export const CATEGORY_PERK_ACTIONS: readonly PerkAction[] = ['reroll_own_card', 'reroll_target_card', 'reroll_all_category', 'swap_cards'];

export interface DeckCard {
  category: string;
  title: string;
  description: string;
  // Только у перков:
  action?: PerkAction;
  actionCategory?: string;
  status?: string;
}

export type Deck = Record<string, DeckCard[]>;

export function isPerkAction(value: unknown): value is PerkAction {
  return typeof value === 'string' && (PERK_ACTIONS as readonly string[]).includes(value);
}

// Возвращает список ошибок; пустой список — колода годится
export function validateDeck(deck: Deck): string[] {
  const errors: string[] = [];

  for (const category of DECK_CATEGORIES) {
    const cards = deck[category];
    if (!Array.isArray(cards) || cards.length === 0) {
      errors.push(`Нет карт в категории «${category}»`);
      continue;
    }
    if ((PLAYER_CATEGORIES as readonly string[]).includes(category) && cards.length < MAX_PLAYERS) {
      errors.push(`В категории «${category}» ${cards.length} карт, нужно не меньше ${MAX_PLAYERS} (по карте на игрока)`);
    }

    const seen = new Set<string>();
    cards.forEach((card, i) => {
      const where = `«${category}» #${i + 1}`;
      if (card.category !== category) errors.push(`${where}: категория карты «${card.category}» не совпадает с разделом`);
      if (!card.title?.trim()) errors.push(`${where}: пустое название`);
      if (!card.description?.trim()) errors.push(`${where}: пустое описание`);
      if (seen.has(card.title)) errors.push(`${where}: повтор названия «${card.title}»`);
      seen.add(card.title);

      if (category === PERK_CATEGORY) {
        if (!isPerkAction(card.action)) {
          errors.push(`${where} «${card.title}»: неизвестное действие перка «${card.action ?? ''}»`);
        } else if (card.actionCategory) {
          if (!CATEGORY_PERK_ACTIONS.includes(card.action)) {
            errors.push(`${where} «${card.title}»: действие «${card.action}» не принимает категорию`);
          } else if (!(PLAYER_CATEGORIES as readonly string[]).includes(card.actionCategory)) {
            errors.push(`${where} «${card.title}»: неизвестная категория действия «${card.actionCategory}»`);
          }
        }
      } else if (card.action || card.actionCategory || card.status) {
        errors.push(`${where} «${card.title}»: действие задано у карты, которая не является перком`);
      }
    });
  }

  for (const category of Object.keys(deck)) {
    if (!DECK_CATEGORIES.includes(category)) errors.push(`Лишняя категория «${category}»`);
  }

  return errors;
}
