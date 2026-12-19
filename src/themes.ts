// Оформление игры. Каждая тема задаёт внешний вид, тексты и свой набор карт (deckId === id темы).
export type ThemeId = 'christmas' | 'it' | 'halloween';

export interface ThemeInfo {
  id: ThemeId;
  name: string;
  icon: string;
  brandAccent: string;
  deckName: string;
  playersWaitText: string;
  rulesGoal: string;
}

export const THEMES: Record<ThemeId, ThemeInfo> = {
  christmas: {
    id: 'christmas',
    name: 'Бункер: Новый год',
    icon: '🎄',
    brandAccent: 'НОВЫЙ ГОД',
    deckName: 'новогодняя колода',
    playersWaitText: 'Пока за дверью кружит снег, ведущий готовит новогоднюю раздачу.',
    rulesGoal:
      'За дверью метель, а в бункере под ёлкой хватит места лишь половине компании. Убедите остальных, что именно вы поможете пережить катастрофу и вернуть в город праздник.',
  },
  it: {
    id: 'it',
    name: 'Бункер IT',
    icon: '🤖',
    brandAccent: 'IT',
    deckName: 'IT-колода',
    playersWaitText: 'Подождите, пока ведущий сгенерирует стол с колодой IT-карт.',
    rulesGoal:
      'Наступил техногенный IT-апокалипсис. На спасительном сервере / в бункере строго ограничено число мест (обычно половина игроков). Ваша цель — доказать команде, что ваши навыки, стек, опыт и перки жизненно необходимы для восстановления IT-инфраструктуры цивилизации.',
  },
  halloween: {
    id: 'halloween',
    name: 'Бункер: Хэллоуин',
    icon: '🎃',
    brandAccent: 'ХЭЛЛОУИН',
    deckName: 'хэллоуинская колода',
    playersWaitText: 'Подождите, пока ведущий раздаст проклятые карты хэллоуинской колоды.',
    rulesGoal:
      'Наступила ночь, после которой рассвета может не быть: нечисть вырвалась на свободу. В укрытии строго ограничено число мест (обычно половина игроков). Ваша цель — убедить остальных, что ваши умения, тайны и перки помогут пережить ночь и дать отпор тому, что скребётся за дверью.',
  },
};

export const DEFAULT_THEME: ThemeId = 'christmas';

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(THEMES, value);
}
