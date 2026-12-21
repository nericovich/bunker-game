import type { Card } from '../types';
import { isPerkAction, PerkAction } from '../game/deck';

export interface PerkConfig {
  actionType: PerkAction;
  category?: string;
  defaultStatus?: string;
  requiresTarget?: boolean;
  requiresSecondTarget?: boolean;
  requiresCategory?: boolean;
  requiresEliminatedTarget?: boolean;
  requiresUsedPerk?: boolean;
  actionButtonText: string;
  actionExplanation: string;
}

// Сколько минут добавляет перк с действием add_timer
export const PERK_TIMER_MINUTES = 2;

// Действие перка задаётся в колоде (поля action / actionCategory / status карты).
// Перки без действия (например, из старых сохранённых партий) просто ставят статус.
export function getPerkConfig(card: Card): PerkConfig {
  // В сохранённых раздачах и комнатах тайный просмотр раньше был публичным вскрытием.
  const legacyPeek = card.action === 'reveal_card' && card.title === 'Включить дебаг-логи (Вскрытие)';
  const action: PerkAction = legacyPeek ? 'peek_card' : isPerkAction(card.action) ? card.action : 'add_status';
  const category = card.actionCategory;
  const inCategory = category ? `«${category}»` : 'выбранной категории';

  switch (action) {
    case 'reroll_threat':
      return {
        actionType: action,
        actionButtonText: 'Сбросить и перетянуть карту Угрозы',
        actionExplanation: 'Немедленно заменит текущую карту Угрозы на новую случайную карту из колоды.',
      };

    case 'reroll_own_card':
      return {
        actionType: action,
        category,
        requiresTarget: true,
        requiresCategory: !category,
        actionButtonText: category ? `Сбросить и перетянуть ${category}` : 'Сбросить и перетянуть свою карту',
        actionExplanation: `Заменит карту ${inCategory} владельца перка. Если колода исчерпана, он обменяется картами со случайным участником.`,
      };

    case 'reroll_target_card':
      return {
        actionType: action,
        category,
        requiresTarget: true,
        requiresCategory: !category,
        actionButtonText: 'Сбросить карту цели и вытянуть новую',
        actionExplanation: `Заменит карту ${inCategory} выбранного игрока. Если колода исчерпана, он обменяется картами со случайным участником.`,
      };

    case 'reroll_all_category':
      return {
        actionType: action,
        category,
        requiresCategory: !category,
        actionButtonText: category ? `Перераздать ${category} ВСЕМ игрокам` : 'Перераздать категорию ВСЕМ игрокам',
        actionExplanation: `Заменит карты ${inCategory} у всех игроков за столом на новые случайные из колоды.`,
      };

    case 'swap_cards':
      return {
        actionType: action,
        category,
        requiresTarget: true,
        requiresSecondTarget: true,
        requiresCategory: !category,
        actionButtonText: category ? `Обменять карты ${category}` : 'Обменять карты между игроками',
        actionExplanation: `Поменяет местами карты ${inCategory} между двумя выбранными игроками.`,
      };

    case 'revive_player':
      return {
        actionType: action,
        requiresEliminatedTarget: true,
        actionButtonText: 'Вернуть исключённого игрока в игру',
        actionExplanation: 'Восстановит выбывшего игрока обратно в активную игру.',
      };

    case 'peek_card':
      return {
        actionType: action,
        requiresTarget: true,
        actionButtonText: 'Посмотреть тайно',
        actionExplanation: 'Карта останется закрытой. Результат увидят только владелец перка и ведущий.',
      };

    case 'reveal_card':
      return {
        actionType: action,
        requiresTarget: true,
        actionButtonText: 'Вскрыть закрытую карту',
        actionExplanation: 'Вскрывает скрытую характеристику выбранного игрока на всеобщее обозрение.',
      };

    case 'undo_perk':
      return {
        actionType: action,
        requiresUsedPerk: true,
        actionButtonText: 'Отменить применённый перк',
        actionExplanation: 'Вернёт перк другому игроку и отменит его действие. Если результат уже изменился, оба перка сохранят своё состояние.',
      };

    case 'add_timer':
      if (!card.status) {
        return {
          actionType: action,
          actionButtonText: `Добавить ${PERK_TIMER_MINUTES} минуты`,
          actionExplanation: 'Если таймер на паузе, ведущий сможет запустить его вручную.',
        };
      }
      return {
        actionType: action,
        defaultStatus: card.status,
        requiresTarget: true,
        actionButtonText: `Добавить ${PERK_TIMER_MINUTES} минуты к обсуждению`,
        actionExplanation: `Продлит таймер раунда на ${PERK_TIMER_MINUTES} минуты и отметит игрока статусом.`,
      };

    case 'add_status':
      return {
        actionType: action,
        defaultStatus: card.status || `✨ Применён перк: ${card.title}`,
        requiresTarget: true,
        actionButtonText: 'Применить перк',
        actionExplanation: card.description,
      };
  }
}
