import type { GameSession } from '../types';

export const christmasVotes: ReadonlyMap<string, 'immune' | 'doubleVote'> = new Map([
  ['Верхушка ёлки', 'immune'],
  ['Парные варежки', 'doubleVote'],
]);

// В старых партиях без revision сохранялся текст статуса без ссылки на игрока.
// Восстанавливаем связь только при одной сыгранной карте и одном получателе.
export function restoreLegacyVoteTargets(session: GameSession) {
  if (session.deckId !== 'christmas') return;
  const used = session.players.flatMap(p => p.cards).filter(c => c.perk_used);
  for (const card of used) {
    const status = card.status;
    if (card.applied || !status || !christmasVotes.has(card.title)) continue;
    if (used.some(c => c !== card && (c.status === status || c.applied?.status === status))) continue;
    const targets = session.players.filter(p => p.statuses?.includes(status));
    if (targets.length === 1) card.applied = { playerId: targets[0].id, status };
  }
}
