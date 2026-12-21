// Проверяем каждый перк с теми полями, которые запрашивает его окно.
import { describe, expect, it } from 'vitest';
import itDeck from '../data/cards.json';
import halloweenDeck from '../data/cardsHalloween.json';
import christmasDeck from '../data/cardsChristmas.json';
import type { ThemeId } from '../themes';
import type { GameSession } from '../types';
import { getPerkConfig, PERK_TIMER_MINUTES } from '../utils/perkRules';
import { Deck, PERK_CATEGORY } from './deck';
import { applyPerk, applyTimerAction, generateGameSession, PerkPayload, undoPerk } from './engine';

const NOW = 5_000_000;
const decks = { it: itDeck as Deck, halloween: halloweenDeck as Deck, christmas: christmasDeck as Deck };

// Партия на 4 игроков; у игрока 0 первый перк заменён проверяемым, у игрока 3 — уже сыгранный перк со статусом
function setup(deck: Deck, deckId: ThemeId, perkTitle: string) {
  const session = generateGameSession(deck, deckId, 4, 2);
  const src = deck[PERK_CATEGORY].find((c) => c.title === perkTitle)!;
  const perk = session.players[0].cards.find((c) => c.label === 'Перк 1')!;
  Object.assign(perk, { title: src.title, description: src.description, revealed: true, perk_used: false });
  delete perk.action;
  delete perk.actionCategory;
  delete perk.status;
  if (src.action) perk.action = src.action;
  if (src.actionCategory) perk.actionCategory = src.actionCategory;
  if (src.status) perk.status = src.status;
  // Другой перк уже сыгран — цель для отмены
  const played = session.players[3].cards.find((c) => c.label === 'Перк 1')!;
  Object.assign(played, { perk_used: true, revealed: true, applied: { playerId: session.players[2].id, status: '🧪 чужой статус' } });
  session.players[2].statuses = ['🧪 чужой статус'];
  session.players[1].isEliminated = true;
  applyTimerAction(session, 'start', {}, NOW);
  return { session, perk, played };
}

const snapshot = (s: GameSession) => JSON.parse(JSON.stringify(s)) as GameSession;
const cardOf = (s: GameSession, playerIdx: number, label: string) => s.players[playerIdx].cards.find((c) => c.label === label)!;

for (const [deckId, deck] of Object.entries(decks) as Array<[ThemeId, Deck]>) {
  describe(`перки колоды «${deckId}»`, () => {
    for (const src of deck[PERK_CATEGORY]) {
      it(`${src.title} → ${src.action}${src.actionCategory ? ` (${src.actionCategory})` : ''}`, () => {
        const { session, perk, played } = setup(deck, deckId, src.title);
        const config = getPerkConfig(perk);
        expect(config.actionType).toBe(src.action);

        // Заполняем то, что окно перка попросило бы у ведущего
        const category = config.category ?? 'Багаж';
        const payload: PerkPayload = { perkId: perk.id };
        if (config.requiresTarget) payload.targetPlayerId = session.players[2].id;
        if (config.requiresSecondTarget) payload.secondPlayerId = session.players[3].id;
        if (config.requiresCategory) payload.category = category;
        if (config.requiresEliminatedTarget) payload.targetPlayerId = session.players[1].id;
        if (config.requiresUsedPerk) payload.usedPerkId = played.id;
        const closed = session.players[2].cards.find((c) => !c.revealed && !c.label.startsWith(PERK_CATEGORY))!;
        if (config.actionType === 'reveal_card' || config.actionType === 'peek_card') payload.cardId = closed.id;

        const before = snapshot(session);
        if (deckId === 'halloween') {
          expect(() => applyPerk(session, deck, payload, NOW)).toThrow('отключено');
          expect(session).toEqual(before);
          return;
        }
        const log = applyPerk(session, deck, payload, NOW);
        expect(log).toBeTruthy();
        expect(perk.perk_used).toBe(true);

        switch (config.actionType) {
          case 'reroll_threat':
            expect(session.world[2]).toMatchObject({ revealed: true });
            expect(session.world[2].title).not.toBe(before.world[2].title);
            expect(deck['Угроза'].map((c) => c.title)).toContain(session.world[2].title);
            break;
          case 'reroll_own_card': {
            const after = cardOf(session, 0, category);
            expect(after.title).not.toBe(cardOf(before, 0, category).title);
            expect(after.revealed).toBe(true);
            expect(cardOf(session, 2, category).title).toBe(cardOf(before, 2, category).title);
            break;
          }
          case 'reroll_target_card':
            expect(cardOf(session, 2, category).title).not.toBe(cardOf(before, 2, category).title);
            expect(cardOf(session, 0, category).title).toBe(cardOf(before, 0, category).title);
            break;
          case 'reroll_all_category': {
            const titles = session.players.map((_, i) => cardOf(session, i, category).title);
            expect(new Set(titles).size).toBe(4);
            expect(session.players.every((_, i) => cardOf(session, i, category).revealed)).toBe(true);
            break;
          }
          case 'swap_cards':
            expect(cardOf(session, 2, category).title).toBe(cardOf(before, 3, category).title);
            expect(cardOf(session, 3, category).title).toBe(cardOf(before, 2, category).title);
            break;
          case 'revive_player':
            expect(session.players[1].isEliminated).toBe(false);
            break;
          case 'peek_card':
            expect(session.players[2]).toEqual(before.players[2]);
            expect(perk.peek).toEqual({
              playerName: session.players[2].name, label: closed.label, title: closed.title, description: closed.description,
            });
            expect(log).not.toContain(closed.title);
            break;
          case 'reveal_card':
            expect(session.players[2].cards.find((c) => c.id === closed.id)!.revealed).toBe(true);
            break;
          case 'undo_perk':
            expect(played.perk_used).toBe(false);
            expect(session.players[2].statuses).not.toContain('🧪 чужой статус');
            break;
          case 'add_timer':
            expect(session.timer!.endsAt! - before.timer!.endsAt!).toBe(PERK_TIMER_MINUTES * 60_000);
            if (config.requiresTarget) expect(session.players[2].statuses).toContain(config.defaultStatus);
            else expect(session.players[0].statuses).toEqual(before.players[0].statuses);
            break;
          case 'add_status':
            expect(session.players[2].statuses).toContain(src.status ?? `✨ Применён перк: ${src.title}`);
            expect(perk.applied).toEqual({ playerId: session.players[2].id, status: config.defaultStatus });
            break;
        }

        expect(() => applyPerk(session, deck, payload, NOW)).toThrow('уже применён');
        if (config.actionType !== 'undo_perk') {
          // Отмена работает и после сохранения и повторного чтения с диска.
          const saved = snapshot(session);
          undoPerk(saved, perk.id);
          expect(saved).toEqual(before);
        }
      });
    }
  });
}

describe('тексты перков', () => {
  it('у каждого перка со статусом статус короткий и не пустой', () => {
    for (const deck of Object.values(decks)) {
      for (const perk of deck[PERK_CATEGORY].filter((p) => p.status)) {
        expect(perk.status!.trim().length, perk.title).toBeGreaterThan(3);
        expect(perk.status!.length, perk.title).toBeLessThanOrEqual(120);
      }
    }
  });

  it('кнопка и пояснение есть у каждого перка', () => {
    for (const deck of Object.values(decks)) {
      for (const src of deck[PERK_CATEGORY]) {
        const config = getPerkConfig({ id: 'x', label: 'Перк 1', revealed: true, ...src });
        expect(config.actionButtonText, src.title).toBeTruthy();
        expect(config.actionExplanation, src.title).toBeTruthy();
      }
    }
  });
});
