import type { GameSession } from '../types';
import { GameError, isValidSession } from '../game/engine';

// Only the fields editable on the host board can be imported from a tab.
// The deck, timers, card contents and undo history always come from the server.
export function editBoard(current: GameSession, incoming: unknown) {
  if (!isValidSession(incoming) || incoming.players.length !== current.players.length ||
      incoming.generation_id !== current.generation_id || incoming.deckId !== current.deckId) {
    throw new GameError('Некорректные данные партии');
  }

  current.players.forEach((player, index) => {
    const edit = incoming.players[index];
    if (edit.id !== player.id || !edit.name.trim() || edit.cards.length !== player.cards.length ||
        (edit.inBunker !== undefined && typeof edit.inBunker !== 'boolean') ||
        (edit.isEliminated !== undefined && typeof edit.isEliminated !== 'boolean') ||
        (edit.inBunker && edit.isEliminated)) {
      throw new GameError('Проверьте имя и состояние игрока');
    }
    player.name = edit.name.trim();
    player.isEliminated = edit.isEliminated;
    player.inBunker = edit.inBunker;
    if (edit.statuses) player.statuses = player.statuses?.filter(status => edit.statuses!.includes(status));
    player.cards.forEach((card, position) => {
      const change = edit.cards[position];
      if (change.id !== card.id || change.perk_used !== card.perk_used ||
          change.action !== card.action || change.actionCategory !== card.actionCategory ||
          change.status !== card.status || change.title !== card.title || change.description !== card.description) {
        throw new GameError('Менять содержимое карт через правки стола нельзя');
      }
      card.revealed = change.revealed;
    });
  });
}

export function checkCapacity(session: GameSession) {
  const seats = Math.floor(session.players.length / 2);
  const occupants = session.players.filter(p => p.inBunker);
  if (occupants.some(p => p.isEliminated)) throw new GameError('Выбывший игрок не может занимать место в бункере');
  if (occupants.length > seats) {
    throw new GameError(`В бункере всего ${seats} мест. Сначала освободите место.`);
  }
}
