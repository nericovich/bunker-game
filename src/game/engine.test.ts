import { describe, expect, it } from 'vitest';
import halloweenDeck from '../data/cardsHalloween.json';
import itDeck from '../data/cards.json';
import christmasDeck from '../data/cardsChristmas.json';
import { isTimerVisible } from '../types';
import type { Card, GameSession } from '../types';
import { Deck, MAX_PLAYERS, PERK_CATEGORY, PerkAction, PLAYER_CATEGORIES } from './deck';
import {
  addPlayer,
  applyPerk,
  applyTimerAction,
  canSelectForUndo,
  drawUniqueCard,
  GameError,
  generateGameSession,
  getUsedCardTitles,
  redactSession,
  removePlayer,
  undoPerk,
} from './engine';

const deck = halloweenDeck as Deck;
const NOW = 1_000_000;

function game(players = 4, perks = 1): GameSession {
  return generateGameSession(deck, 'halloween', players, perks);
}

// Превращает первый перк игрока в перк с нужным действием
function givePerk(session: GameSession, playerIdx: number, action: PerkAction, extra: Partial<Card> = {}): Card {
  const perk = session.players[playerIdx].cards.find((c) => c.label.startsWith(PERK_CATEGORY))!;
  delete perk.actionCategory;
  delete perk.status;
  Object.assign(perk, { action, perk_used: false }, extra);
  return perk;
}

const card = (session: GameSession, playerIdx: number, category: string) =>
  session.players[playerIdx].cards.find((c) => c.label === category)!;

describe('раздача', () => {
  it('новогодний стол без дублей для всех сочетаний от 2 до 30 игроков и от 0 до 5 перков', () => {
    // Одинаковая точка выбора гарантированно воспроизводит повторы при исчерпании колоды.
    for (let count = 2; count <= MAX_PLAYERS; count++) {
      for (let perks = 0; perks <= 5; perks++) {
        const session = generateGameSession(christmasDeck as Deck, 'christmas', count, perks, () => 0);
        const context = `${count} игроков × ${perks} перков`;
        expect(session.players, context).toHaveLength(count);
        for (const category of PLAYER_CATEGORIES) {
          const titles = session.players.map((_, i) => card(session, i, category).title);
          expect(new Set(titles).size, context).toBe(count);
        }
        const hands = session.players.map((p) => p.cards.filter((c) => c.label.startsWith(PERK_CATEGORY)).map((c) => c.title));
        expect(hands.every((titles) => titles.length === perks && new Set(titles).size === perks), context).toBe(true);
        expect(new Set(hands.flat()).size, context).toBe(Math.min(30, count * perks));
      }
    }
  });

  it('на полном столе замена обменивает ровно две карты, а повторная раздача меняет каждую', () => {
    const deck = christmasDeck as Deck;
    const session = generateGameSession(deck, 'christmas', 29, 5, () => 0);
    const last = addPlayer(session, deck, 'Снеговик', () => 0);
    expect(new Set(last.cards.map(c => c.title)).size).toBe(11);
    const titles = () => session.players.map((_, i) => card(session, i, 'Багаж').title);
    const initial = titles();
    const replace = givePerk(session, 0, 'reroll_target_card', { actionCategory: 'Багаж' });
    applyPerk(session, deck, { perkId: replace.id, targetPlayerId: last.id }, NOW, () => 0);
    expect(titles().filter((title, i) => title !== initial[i])).toHaveLength(2);
    expect(new Set(titles())).toEqual(new Set(initial));
    undoPerk(session, replace.id);
    expect(titles()).toEqual(initial);
    const all = givePerk(session, 0, 'reroll_all_category', { actionCategory: 'Багаж' });
    applyPerk(session, deck, { perkId: all.id }, NOW, () => 0.999);
    expect(titles().every((title, i) => title !== initial[i])).toBe(true);
    expect(new Set(titles())).toEqual(new Set(initial));
  });

  it('30 игроков получают характеристики без повторов, перки — с действиями из колоды', () => {
    const session = game(MAX_PLAYERS, 1);
    expect(session.deckId).toBe('halloween');
    expect(session.players).toHaveLength(MAX_PLAYERS);
    for (const category of [...PLAYER_CATEGORIES, PERK_CATEGORY]) {
      const titles = session.players.map((p) => p.cards.find((c) => c.label.startsWith(category))!.title);
      expect(new Set(titles).size, category).toBe(MAX_PLAYERS);
    }
    const perk = session.players[0].cards.find((c) => c.label.startsWith(PERK_CATEGORY))!;
    expect(perk.action).toBe(deck[PERK_CATEGORY].find((c) => c.title === perk.title)!.action);
  });

  it('ограничивает число игроков и перков', () => {
    expect(game(100, 9).players).toHaveLength(MAX_PLAYERS);
    expect(game(1, -3).players).toHaveLength(2);
    expect(game(3, 9).players[0].cards).toHaveLength(PLAYER_CATEGORIES.length + 5);
  });

  it('новый игрок не повторяет чужие карты, но больше 30 не добавить', () => {
    const session = game(29, 1);
    const player = addPlayer(session, deck, '  Ведьма ');
    expect(player.name).toBe('Ведьма');
    for (const category of PLAYER_CATEGORIES) {
      const titles = session.players.map((p) => card(session, session.players.indexOf(p), category).title);
      expect(new Set(titles).size).toBe(MAX_PLAYERS);
    }
    expect(() => addPlayer(session, deck, undefined)).toThrow(GameError);
  });

  it('drawUniqueCard отдаёт повтор, только когда колода исчерпана', () => {
    const used = new Set(deck['Хобби'].map((c) => c.title));
    expect(used.has(drawUniqueCard(deck, 'Хобби', used).title)).toBe(true);
    const fresh = new Set<string>();
    expect(fresh.has(drawUniqueCard(deck, 'Хобби', fresh).title)).toBe(true); // карта помечена занятой
    expect(fresh.size).toBe(1);
  });
});

describe('перки', () => {
  const deck = itDeck as Deck;
  const game = (players = 4, perks = 1) => generateGameSession(deck, 'it', players, perks);
  it('reroll_threat меняет Угрозу и помечает перк сыгранным и открытым', () => {
    const session = game();
    const perk = givePerk(session, 0, 'reroll_threat');
    const before = session.world.find((w) => w.id === 'world_threat')!.title;
    applyPerk(session, deck, { perkId: perk.id }, NOW);
    const after = session.world.find((w) => w.id === 'world_threat')!.title;
    expect(after).not.toBe(before);
    expect(perk.perk_used).toBe(true);
    expect(perk.revealed).toBe(true);
  });

  it('reroll_own_card меняет карту владельца, даже если прислали другую цель', () => {
    const session = game();
    const perk = givePerk(session, 0, 'reroll_own_card', { actionCategory: 'Здоровье' });
    const ownBefore = card(session, 0, 'Здоровье').title;
    const otherBefore = card(session, 1, 'Здоровье').title;
    applyPerk(session, deck, { perkId: perk.id, targetPlayerId: session.players[1].id, category: 'Факт' }, NOW);
    expect(card(session, 0, 'Здоровье').title).not.toBe(ownBefore);
    expect(card(session, 1, 'Здоровье').title).toBe(otherBefore);
    expect(new Set(session.players.map((_, i) => card(session, i, 'Здоровье').title)).size).toBe(session.players.length);
  });

  it('reroll_target_card без категории в колоде берёт выбранную ведущим', () => {
    const session = game();
    const perk = givePerk(session, 0, 'reroll_target_card');
    const before = card(session, 2, 'Багаж').title;
    applyPerk(session, deck, { perkId: perk.id, targetPlayerId: session.players[2].id, category: 'Багаж' }, NOW);
    expect(card(session, 2, 'Багаж').title).not.toBe(before);
    expect(card(session, 2, 'Багаж').revealed).toBe(true);
  });

  it('swap_cards меняет карты местами', () => {
    const session = game();
    const perk = givePerk(session, 0, 'swap_cards', { actionCategory: 'Багаж' });
    const [a, b] = [card(session, 1, 'Багаж').title, card(session, 2, 'Багаж').title];
    applyPerk(session, deck, { perkId: perk.id, targetPlayerId: session.players[1].id, secondPlayerId: session.players[2].id }, NOW);
    expect([card(session, 1, 'Багаж').title, card(session, 2, 'Багаж').title]).toEqual([b, a]);
  });

  it('при ошибке партия не меняется и перк остаётся несыгранным', () => {
    const session = game();
    const perk = givePerk(session, 0, 'swap_cards');
    const snapshot = JSON.stringify(session);
    const id = session.players[1].id;
    expect(() => applyPerk(session, deck, { perkId: perk.id, targetPlayerId: id, secondPlayerId: id, category: 'Факт' }, NOW)).toThrow(GameError);
    expect(() => applyPerk(session, deck, { perkId: perk.id, targetPlayerId: id, secondPlayerId: session.players[2].id, category: 'Угроза' }, NOW)).toThrow(/категория/);
    expect(() => applyPerk(session, deck, { perkId: 'nope' }, NOW)).toThrow(/не найден/);
    expect(JSON.stringify(session)).toBe(snapshot);
  });

  it('reroll_all_category перераздаёт категорию всем без повторов', () => {
    const session = game(MAX_PLAYERS);
    const perk = givePerk(session, 0, 'reroll_all_category', { actionCategory: 'Хобби' });
    applyPerk(session, deck, { perkId: perk.id }, NOW);
    const titles = session.players.map((_, i) => card(session, i, 'Хобби'));
    expect(new Set(titles.map((c) => c.title)).size).toBe(MAX_PLAYERS);
    expect(titles.every((c) => c.revealed)).toBe(true);
  });

  it('revive_player возвращает только исключённого', () => {
    const session = game();
    const perk = givePerk(session, 0, 'revive_player');
    const target = session.players[3];
    expect(() => applyPerk(session, deck, { perkId: perk.id, targetPlayerId: target.id }, NOW)).toThrow(/не исключён/);
    target.isEliminated = true;
    applyPerk(session, deck, { perkId: perk.id, targetPlayerId: target.id }, NOW);
    expect(target.isEliminated).toBe(false);
  });

  it('reveal_card вскрывает выбранную карту', () => {
    const session = game();
    const perk = givePerk(session, 0, 'reveal_card', { title: 'Инспекция кода (Аудит)' });
    const target = card(session, 1, 'Факт');
    expect(() => applyPerk(session, deck, { perkId: perk.id, targetPlayerId: session.players[1].id }, NOW)).toThrow(/карта/);
    applyPerk(session, deck, { perkId: perk.id, targetPlayerId: session.players[1].id, cardId: target.id }, NOW);
    expect(target.revealed).toBe(true);
  });

  it('статус из колоды ставится игроку, а отмена перка его снимает', () => {
    const session = game();
    const perk = givePerk(session, 0, 'add_status', { status: '👻 Невидим для нежити' });
    const target = session.players[1];
    applyPerk(session, deck, { perkId: perk.id, targetPlayerId: target.id }, NOW);
    expect(target.statuses).toContain('👻 Невидим для нежити');

    undoPerk(session, perk.id);
    expect(target.statuses).not.toContain('👻 Невидим для нежити');
    expect(perk.perk_used).toBe(false);
  });

  it('undo_perk отменяет выбранный сыгранный перк другого игрока', () => {
    const session = game();
    const played = givePerk(session, 1, 'add_status', { status: '🔥 Пирокинез' });
    applyPerk(session, deck, { perkId: played.id, targetPlayerId: session.players[2].id }, NOW);
    const undo = givePerk(session, 0, 'undo_perk');
    expect(() => applyPerk(session, deck, { perkId: undo.id }, NOW)).toThrow(/сыгранный перк/);
    applyPerk(session, deck, { perkId: undo.id, usedPerkId: played.id }, NOW);
    expect(played.perk_used).toBe(false);
    expect(session.players[2].statuses).not.toContain('🔥 Пирокинез');
  });

  it('свой перк отменить через Ctrl + Z нельзя, прямой отзыв ведущим работает', () => {
    const session = game(3, 2);
    const played = givePerk(session, 0, 'reroll_threat');
    const cancel = session.players[0].cards.find(c => c.label === 'Перк 2')!;
    Object.assign(cancel, { action: 'undo_perk', title: 'Ctrl + Z (Отмена)' });
    applyPerk(session, deck, { perkId: played.id }, NOW);
    const before = structuredClone(session);
    expect(() => applyPerk(session, deck, { perkId: cancel.id, usedPerkId: played.id }, NOW)).toThrow('другого игрока');
    expect(session).toEqual(before);
    undoPerk(session, played.id);
    expect(played.perk_used).toBe(false);
    expect(cancel.perk_used).toBe(false);
  });

  it.each(['снят статус', 'удалён игрок'])('Ctrl + Z сохраняется, если в партии %s', reason => {
    const session = game();
    const played = givePerk(session, 1, 'add_status', { status: 'Защита' });
    const undo = givePerk(session, 0, 'undo_perk');
    const target = session.players[2];
    applyPerk(session, deck, { perkId: played.id, targetPlayerId: target.id }, NOW);
    if (reason === 'удалён игрок') removePlayer(session, target.id);
    else target.statuses = []; // В старых сохранениях у перка могла остаться ссылка на снятый статус.
    const before = structuredClone(session);
    expect(canSelectForUndo(session, played)).toBe(false);
    expect(() => applyPerk(session, deck, { perkId: undo.id, usedPerkId: played.id }, NOW)).toThrow('Статус');
    expect(session).toEqual(before);
  });

  it('Ctrl + Z возвращает исходную скрытую угрозу и перк, не затрагивая другие ходы', () => {
    const session = game();
    const reroll = givePerk(session, 1, 'reroll_threat');
    const undo = givePerk(session, 0, 'undo_perk');
    session.world[2].revealed = false;
    const original = { ...session.world[2] };
    applyPerk(session, deck, { perkId: reroll.id }, NOW);
    expect(session.world[2].title).not.toBe(original.title);
    const publicState = JSON.stringify(redactSession(session));
    expect(publicState).not.toContain('perkHistory');
    expect(publicState).not.toContain(original.title);
    session.players[3].name = 'Новое имя';
    applyPerk(session, deck, { perkId: undo.id, usedPerkId: reroll.id }, NOW + 1000);
    expect(session.world[2]).toEqual(original);
    expect(session.players[3].name).toBe('Новое имя');
    expect(reroll.perk_used).toBe(false);
    expect(undo.perk_used).toBe(true);
  });

  it('не тратит Ctrl + Z, если более поздний перк уже изменил угрозу', () => {
    const session = game();
    const first = givePerk(session, 0, 'reroll_threat');
    const second = givePerk(session, 1, 'reroll_threat');
    const undo = givePerk(session, 2, 'undo_perk');
    applyPerk(session, deck, { perkId: first.id }, NOW);
    applyPerk(session, deck, { perkId: second.id }, NOW + 1);
    const before = structuredClone(session);
    expect(() => applyPerk(session, deck, { perkId: undo.id, usedPerkId: first.id }, NOW + 2)).toThrow('изменился');
    expect(session).toEqual(before);
  });

  it('add_timer добавляет 2 минуты к идущему таймеру и ставит статус', () => {
    const session = game();
    applyTimerAction(session, 'start', {}, NOW);
    const perk = givePerk(session, 0, 'add_timer', { status: '⏱️ Неутомимость' });
    applyPerk(session, deck, { perkId: perk.id, targetPlayerId: session.players[0].id }, NOW);
    expect(session.timer!.endsAt).toBe(NOW + (60 + 120) * 1000);
    expect(session.players[0].statuses).toContain('⏱️ Неутомимость');
  });
});

describe('таймер', () => {
  it('«Куранты отстают» продлевают паузу без скрытия таймера, сброс скрывает его', () => {
    const deck = christmasDeck as Deck;
    const session = generateGameSession(deck, 'christmas', 6, 5);
    const perk = session.players.flatMap(p => p.cards).find(c => c.title === 'Куранты отстают')!;
    expect(isTimerVisible(session.timer)).toBe(false);
    applyTimerAction(session, 'start', {}, NOW);
    applyTimerAction(session, 'pause', {}, NOW + 15_000);
    applyPerk(session, deck, { perkId: perk.id }, NOW + 30_000);
    expect(session.timer).toMatchObject({ isRunning: false, initialSeconds: 165, remainingSeconds: 165, endsAt: null });
    expect(isTimerVisible(redactSession(session).timer)).toBe(true);
    applyTimerAction(session, 'reset', {}, NOW + 40_000);
    expect(isTimerVisible(session.timer)).toBe(false);
  });

  it('старт, пауза и добавление времени на паузе', () => {
    const session = game();
    applyTimerAction(session, 'set_time', { initialSeconds: 90 }, NOW);
    applyTimerAction(session, 'start', {}, NOW);
    expect(session.timer).toMatchObject({ isRunning: true, endsAt: NOW + 90_000 });
    applyTimerAction(session, 'pause', {}, NOW + 30_000);
    expect(session.timer).toMatchObject({ isRunning: false, remainingSeconds: 60, endsAt: null });
    applyTimerAction(session, 'add_time', { deltaSeconds: 15 }, NOW + 40_000);
    expect(session.timer!.remainingSeconds).toBe(75);
    expect(() => applyTimerAction(session, 'explode' as any, {}, NOW)).toThrow(GameError);
  });
});

describe('что видят игроки', () => {
  it('закрытые карты приходят пустыми, служебные поля перков скрыты, оригинал не меняется', () => {
    const session = game();
    const open = card(session, 0, 'Профессия');
    open.revealed = true;
    session.world[1].revealed = false;
    const hiddenTitle = card(session, 1, 'Здоровье').title;

    const view = redactSession(session);
    const flat = JSON.stringify(view);
    expect(flat).not.toContain(hiddenTitle);
    expect(flat).not.toContain(session.world[1].title);
    expect(flat).not.toContain('"action"');
    expect(view.players[0].cards.find((c) => c.id === open.id)!.title).toBe(open.title);
    expect(card(session, 1, 'Здоровье').title).toBe(hiddenTitle);
  });

  it('getUsedCardTitles учитывает перки отдельно от характеристик', () => {
    const session = game(3, 2);
    const used = getUsedCardTitles(session);
    expect(used[PERK_CATEGORY].size).toBe(6);
    expect(used['Профессия'].size).toBe(3);
  });
});
