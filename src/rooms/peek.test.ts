import { expect, it } from 'vitest';
import itDeck from '../data/cards.json';
import type { Deck } from '../game/deck';
import { redactSession } from '../game/engine';
import { command, projectRoom } from './engine';
import type { RoomState } from './types';

it.each(['peek_card', 'reveal_card'] as const)('тайный просмотр в комнате с сохранённым действием %s', action => {
  const deck = itDeck as Deck;
  const state: RoomState = {
    phase: 'lobby', deckId: 'it', theme: 'it', round: 0, perks: 1, capacity: 1,
    seats: ['a', 'b', 'c'].map(id => ({ id, name: id, ready: true })),
    session: null, requests: [], ballots: [], effects: [], revealed: [],
  };
  const run = (type: string, data = {}, actor: string | null = null) =>
    command(state, actor, actor === null, { type, ...data }, deck, 1000);
  const view = (actor: string | null, host = false) =>
    projectRoom(state, { id: 'room', code: 'CODE', revision: 1 }, actor, host).session!;
  run('START_GAME');
  const [owner, target] = state.session!.players;
  const perk = owner.cards[6];
  const source = deck.Перк.find(card => card.action === 'peek_card')!;
  Object.assign(perk, { title: source.title, description: source.description, action });
  const secret = Object.assign(target.cards[0], { title: 'Закрытое название', description: 'Закрытое описание' });
  const payload = { perkId: perk.id, targetPlayerId: target.id, cardId: secret.id };
  run('REQUEST_PERK', { payload }, owner.id);
  expect(JSON.stringify(view(owner.id))).not.toContain(secret.title);
  run('APPROVE_PERK', { requestId: state.requests[0].id });

  expect(secret.revealed).toBe(false);
  expect(view(owner.id).players[0].cards[6].peek?.title).toBe(secret.title);
  expect(view(null, true).players[0].cards[6].peek?.title).toBe(secret.title);
  for (const spectator of [view(null), view('c'), redactSession(state.session!)]) {
    expect(spectator.players[0].cards[6]).not.toHaveProperty('peek');
    expect(JSON.stringify(spectator)).not.toContain(secret.title);
    expect(JSON.stringify(spectator)).not.toContain(secret.description);
  }

  run('UNDO_PERK', { perkId: perk.id });
  expect(view(owner.id).players[0].cards[6]).not.toHaveProperty('peek');
  expect(perk.perk_used).toBe(false);
  expect(secret.revealed).toBe(false);
});
