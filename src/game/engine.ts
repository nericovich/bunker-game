// Игровая логика без express и файлов: всё, что меняет партию, живёт здесь и покрыто тестами.
import type { Card, GameSession, GameTimer, PerkHistoryEntry, Player, WorldCard } from '../types';
import type { ThemeId } from '../themes';
import { Deck, DeckCard, MAX_PLAYERS, PERK_CATEGORY, PLAYER_CATEGORIES } from './deck';
import { getPerkConfig, PERK_TIMER_MINUTES } from '../utils/perkRules';

export type Random = () => number;

// Ошибка в запросе ведущего (неверный игрок, категория и т.п.) — сервер отвечает 400
export class GameError extends Error {}

const DEFAULT_TIMER_SECONDS = 60;
export const MAX_NAME_LENGTH = 40;
export const MAX_STATUS_LENGTH = 120;

// Строка из запроса: всё, что не строка, считается пустым
function cleanText(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function shuffle<T>(items: T[], rand: Random): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function fallbackCard(category: string): DeckCard {
  return { category, title: `${category} (Базовый)`, description: 'Информация засекречена' };
}

export function getRandomCard(deck: Deck, category: string, rand: Random = Math.random): DeckCard {
  const pool = deck[category] || [];
  return pool[Math.floor(rand() * pool.length)] || fallbackCard(category);
}

// Названия карт, которые сейчас на руках у игроков, по категориям
export function getUsedCardTitles(session: GameSession | null): Record<string, Set<string>> {
  const used: Record<string, Set<string>> = {};
  for (const category of [...PLAYER_CATEGORIES, PERK_CATEGORY]) used[category] = new Set();

  for (const player of session?.players || []) {
    for (const card of player.cards || []) {
      const category = card.label.startsWith(PERK_CATEGORY) ? PERK_CATEGORY : card.label;
      used[category]?.add(card.title);
    }
  }
  return used;
}

// Карта без повторов среди игроков; если колода кончилась — случайная (повтор неизбежен)
export function drawUniqueCard(deck: Deck, category: string, used?: Set<string>, rand: Random = Math.random): DeckCard {
  const pool = deck[category] || [];
  if (!pool.length) return fallbackCard(category);

  const available = used ? pool.filter((c) => !used.has(c.title)) : pool;
  if (!available.length) return getRandomCard(deck, category, rand);

  const chosen = available[Math.floor(rand() * available.length)];
  used?.add(chosen.title);
  return chosen;
}

function cardFromDeck(id: string, label: string, drawn: DeckCard): Card {
  const card: Card = { id, label, title: drawn.title, description: drawn.description, revealed: false };
  if (drawn.category === PERK_CATEGORY) {
    card.perk_used = false;
    if (drawn.action) card.action = drawn.action;
    if (drawn.actionCategory) card.actionCategory = drawn.actionCategory;
    if (drawn.status) card.status = drawn.status;
  }
  return card;
}

function dealPlayerCards(deck: Deck, idPrefix: string, perksCount: number, used: Record<string, Set<string>>, rand: Random): Card[] {
  const cards = PLAYER_CATEGORIES.map((category, i) =>
    cardFromDeck(`${idPrefix}_card${i + 1}`, category, drawUniqueCard(deck, category, used[category], rand))
  );
  // Даже если общая колода закончилась посреди раздачи, перки в одной руке различаются.
  const perksInHand = new Set<string>();
  for (let n = 1; n <= perksCount; n++) {
    const excluded = used[PERK_CATEGORY].size < deck[PERK_CATEGORY].length ? used[PERK_CATEGORY] : perksInHand;
    const perk = drawUniqueCard(deck, PERK_CATEGORY, excluded, rand);
    perksInHand.add(perk.title);
    cards.push(cardFromDeck(`${idPrefix}_perk${n}`, `${PERK_CATEGORY} ${n}`, perk));
  }
  return cards;
}

function worldCard(id: string, label: string, drawn: DeckCard, accent: string, labelColor: string): WorldCard {
  return { id, label, title: drawn.title, description: drawn.description, revealed: true, accent_color: accent, label_color: labelColor };
}

export function newTimer(seconds = DEFAULT_TIMER_SECONDS): GameTimer {
  return { initialSeconds: seconds, remainingSeconds: seconds, endsAt: null, isRunning: false };
}

export function generateGameSession(
  deck: Deck,
  deckId: ThemeId,
  playerCount: number,
  perksPerPlayer: number,
  rand: Random = Math.random
): GameSession {
  const count = Math.max(2, Math.min(MAX_PLAYERS, Math.floor(playerCount) || 6));
  const perks = Math.max(0, Math.min(5, Math.floor(perksPerPlayer)));
  const used = getUsedCardTitles(null);

  const players: Player[] = [];
  for (let i = 1; i <= count; i++) {
    players.push({
      id: `player_${i}`,
      name: `Игрок ${i}`,
      cards: dealPlayerCards(deck, `p${i}`, perks, used, rand),
      isEliminated: false,
      inBunker: false,
      statuses: [],
    });
  }

  return {
    generation_id: Math.floor(100000 + rand() * 900000),
    createdAt: new Date().toISOString(),
    deckId,
    playerCount: count,
    perksPerPlayer: perks,
    world: [
      worldCard('world_apocalypse', '🚨 Апокалипсис', getRandomCard(deck, 'Апокалипсис', rand), '#e11d48', '#fda4af'),
      worldCard('world_bunker', '🏢 Бункер', getRandomCard(deck, 'Бункер', rand), '#3b82f6', '#93c5fd'),
      worldCard('world_threat', '⚠️ Угроза', getRandomCard(deck, 'Угроза', rand), '#f59e0b', '#fde047'),
    ],
    players,
    timer: newTimer(),
  };
}

export function addPlayer(session: GameSession, deck: Deck, name: unknown, rand: Random = Math.random): Player {
  if (session.players.length >= MAX_PLAYERS) {
    throw new GameError(`За столом уже ${MAX_PLAYERS} игроков — больше колода не позволяет`);
  }
  const id = `player_${Date.now()}_${Math.floor(rand() * 1000)}`;
  const player: Player = {
    id,
    name: cleanText(name, MAX_NAME_LENGTH) || `Игрок ${session.players.length + 1}`,
    cards: dealPlayerCards(deck, id, session.perksPerPlayer ?? 2, getUsedCardTitles(session), rand),
    isEliminated: false,
    inBunker: false,
    statuses: [],
  };
  session.players.push(player);
  session.playerCount = session.players.length;
  return player;
}

export function removePlayer(session: GameSession, playerId: string) {
  if (session.perkHistory) {
    const player = session.players.find((p) => p.id === playerId);
    for (const card of player?.cards ?? []) delete session.perkHistory[card.id];
  }
  session.players = session.players.filter((p) => p.id !== playerId);
  session.playerCount = session.players.length;
}

export function setCardState(session: GameSession, cardId: string, revealed?: boolean, perkUsed?: boolean) {
  for (const w of session.world) {
    if (w.id === cardId && typeof revealed === 'boolean') w.revealed = revealed;
  }
  for (const p of session.players) {
    for (const c of p.cards) {
      if (c.id !== cardId) continue;
      if (typeof revealed === 'boolean') c.revealed = revealed;
      if (typeof perkUsed === 'boolean') c.perk_used = perkUsed;
    }
  }
}

export function setAllPlayerCards(session: GameSession, playerId: string, revealed: boolean) {
  const player = session.players.find((p) => p.id === playerId || p.name === playerId);
  player?.cards.forEach((c) => {
    c.revealed = revealed;
  });
}

// ---------- Таймер ----------

export type TimerAction = 'start' | 'pause' | 'reset' | 'set_time' | 'add_time';

export interface TimerPayload {
  initialSeconds?: number;
  remainingSeconds?: number;
  deltaSeconds?: number;
  startImmediately?: boolean;
}

export function applyTimerAction(session: GameSession, action: TimerAction, payload: TimerPayload, now: number) {
  const timer = (session.timer ??= newTimer());

  if (action === 'start') {
    const current =
      typeof payload.remainingSeconds === 'number' ? payload.remainingSeconds : timer.remainingSeconds ?? timer.initialSeconds ?? DEFAULT_TIMER_SECONDS;
    const secs = current > 0 ? current : timer.initialSeconds || DEFAULT_TIMER_SECONDS;
    timer.isRunning = true;
    timer.endsAt = now + secs * 1000;
    timer.remainingSeconds = secs;
  } else if (action === 'pause') {
    if (timer.isRunning && timer.endsAt) {
      timer.remainingSeconds = Math.max(0, Math.ceil((timer.endsAt - now) / 1000));
    } else if (typeof payload.remainingSeconds === 'number') {
      timer.remainingSeconds = payload.remainingSeconds;
    }
    timer.isRunning = false;
    timer.endsAt = null;
  } else if (action === 'reset') {
    const secs = payload.initialSeconds || timer.initialSeconds || DEFAULT_TIMER_SECONDS;
    timer.isRunning = false;
    timer.endsAt = null;
    timer.remainingSeconds = secs;
    timer.initialSeconds = secs;
  } else if (action === 'set_time') {
    const secs = Math.max(5, Math.min(3600, Number(payload.initialSeconds) || DEFAULT_TIMER_SECONDS));
    timer.initialSeconds = secs;
    timer.remainingSeconds = secs;
    timer.isRunning = !!payload.startImmediately;
    timer.endsAt = payload.startImmediately ? now + secs * 1000 : null;
  } else if (action === 'add_time') {
    const delta = Number(payload.deltaSeconds) || 30;
    if (timer.isRunning && timer.endsAt) {
      timer.endsAt = Math.max(now, timer.endsAt) + delta * 1000;
      const left = Math.max(0, Math.ceil((timer.endsAt - now) / 1000));
      timer.remainingSeconds = left;
      timer.initialSeconds = Math.max(timer.initialSeconds, left);
    } else {
      const cur = timer.remainingSeconds ?? timer.initialSeconds ?? DEFAULT_TIMER_SECONDS;
      const secs = Math.max(5, Math.min(3600, cur + delta));
      timer.remainingSeconds = secs;
      timer.initialSeconds = Math.max(timer.initialSeconds, secs);
    }
  } else {
    throw new GameError(`Неизвестное действие таймера: ${action}`);
  }

  // На паузе остаток после надбавки может равняться новому максимуму.
  timer.visible = timer.isRunning || action === 'pause' || action === 'add_time';
  timer.updatedAt = now;
}

// ---------- Перки ----------

export interface PerkPayload {
  perkId: string;
  targetPlayerId?: string;
  secondPlayerId?: string;
  category?: string;
  statusText?: string;
  cardId?: string;
  usedPerkId?: string;
}

function findPerk(session: GameSession, perkId: string): { perk: Card; owner: Player } | null {
  for (const owner of session.players) {
    const perk = owner.cards.find((c) => c.id === perkId && c.label.startsWith(PERK_CATEGORY));
    if (perk) return { perk, owner };
  }
  return null;
}

function requirePlayer(session: GameSession, playerId: string | undefined, role = 'Игрок'): Player {
  if (!playerId) throw new GameError(`${role} не выбран`);
  const player = session.players.find((p) => p.id === playerId);
  if (!player) throw new GameError(`${role} не найден`);
  return player;
}

function requireCategory(category: string | undefined): string {
  if (!category || !(PLAYER_CATEGORIES as readonly string[]).includes(category)) {
    throw new GameError('Не выбрана категория карты');
  }
  return category;
}

function requireCard(player: Player, category: string): Card {
  const card = player.cards.find((c) => c.label === category);
  if (!card) throw new GameError(`У игрока ${player.name} нет карты «${category}»`);
  return card;
}

function addStatus(player: Player, status: string) {
  player.statuses ??= [];
  if (!player.statuses.includes(status)) player.statuses.push(status);
}

// После ручного снятия повторная выдача такого же статуса — уже другой эффект.
export function removeStatus(session: GameSession, player: Player, status: string) {
  player.statuses = player.statuses?.filter(s => s !== status);
  for (const owner of session.players) {
    for (const card of owner.cards) {
      if (card.applied?.playerId === player.id && card.applied.status === status) delete card.applied;
    }
  }
}

export function hasActiveStatus(session: GameSession, perk: Card) {
  const applied = perk.applied;
  return !!applied && session.players.some(p => p.id === applied.playerId && p.statuses?.includes(applied.status));
}

// Участники комнаты не получают чужих полей action и applied.
export function canSelectForUndo(session: GameSession, card: Card): boolean {
  return !!card.perk_used && card.label.startsWith(PERK_CATEGORY) && card.canUndo !== false &&
    card.action !== 'undo_perk' && (card.action !== 'add_status' || hasActiveStatus(session, card));
}

function cardFace({ title, description, revealed }: Card | WorldCard) {
  return { title, description, revealed };
}

// Сохраняем прежнее значение и результат. Если следующий ход затронул те же
// карты, Ctrl + Z не должен затирать его, восстанавливая всю партию из прошлого.
function changeCard(history: PerkHistoryEntry, card: Card | WorldCard, replacement: Pick<Card, 'title' | 'description'> = card) {
  const before = cardFace(card);
  card.title = replacement.title;
  card.description = replacement.description;
  card.revealed = true;
  (history.cards ??= []).push({ id: card.id, before, after: cardFace(card) });
}

function swapCards(history: PerkHistoryEntry, first: Card, second: Card) {
  const before = cardFace(first);
  changeCard(history, first, second);
  changeCard(history, second, before);
}

// Применяет перк, возвращает запись для журнала. При ошибке партия не меняется.
export function applyPerk(session: GameSession, deck: Deck, payload: PerkPayload, now: number, rand: Random = Math.random): string {
  if (session.deckId === 'halloween') throw new GameError('В хэллоуинской партии применение перков отключено');
  const found = findPerk(session, payload.perkId);
  if (!found) throw new GameError('Перк не найден');
  const { perk, owner } = found;
  if (perk.perk_used) throw new GameError('Перк уже применён');
  const config = getPerkConfig(perk);
  // Категория из колоды важнее присланной: ведущий выбирает её только если перк это допускает
  const category = config.category ?? payload.category;
  const history: PerkHistoryEntry = {};
  let log: string;

  switch (config.actionType) {
    case 'reroll_threat': {
      const threat = session.world.find((w) => w.id === 'world_threat');
      if (!threat) throw new GameError('На столе нет карты Угрозы');
      const fresh = drawUniqueCard(deck, 'Угроза', new Set([threat.title]), rand);
      changeCard(history, threat, fresh);
      log = `Карта угрозы заменена на «${fresh.title}»`;
      break;
    }

    case 'reroll_own_card':
    case 'reroll_target_card': {
      const target = config.actionType === 'reroll_own_card' ? owner : requirePlayer(session, payload.targetPlayerId);
      const cat = requireCategory(category);
      const card = requireCard(target, cat);
      const used = getUsedCardTitles(session)[cat];
      if (used.size >= deck[cat].length) {
        const others = session.players.filter((p) => p !== target);
        const other = others[Math.floor(rand() * others.length)];
        swapCards(history, card, requireCard(other, cat));
        log = `Колода исчерпана. ${target.name} и ${other.name} обменялись картами «${cat}».`;
        break;
      }
      const fresh = drawUniqueCard(deck, cat, used, rand);
      changeCard(history, card, fresh);
      log = `Игрок ${target.name}: карта «${cat}» заменена на «${fresh.title}»`;
      break;
    }

    case 'swap_cards': {
      const p1 = requirePlayer(session, payload.targetPlayerId, 'Первый игрок');
      const p2 = requirePlayer(session, payload.secondPlayerId, 'Второй игрок');
      if (p1.id === p2.id) throw new GameError('Для обмена нужны два разных игрока');
      const cat = requireCategory(category);
      swapCards(history, requireCard(p1, cat), requireCard(p2, cat));
      log = `Карты «${cat}» обменены между ${p1.name} и ${p2.name}`;
      break;
    }

    case 'reroll_all_category': {
      const cat = requireCategory(category);
      const cards = session.players.map((p) => requireCard(p, cat));
      const pool = shuffle(deck[cat], rand);
      // Убираем совпадения с исходной рукой, включая стол с 30 игроками.
      for (const [i, card] of cards.entries()) {
        if (pool[i].title === card.title) {
          const j = (i + 1) % pool.length;
          [pool[i], pool[j]] = [pool[j], pool[i]];
        }
      }
      cards.forEach((card, i) => changeCard(history, card, pool[i]));
      log = `Категория «${cat}» перераздана всем игрокам`;
      break;
    }

    case 'revive_player': {
      const target = requirePlayer(session, payload.targetPlayerId, 'Исключённый игрок');
      if (!target.isEliminated) throw new GameError(`${target.name} не исключён из игры`);
      target.isEliminated = false;
      history.revivedPlayerId = target.id;
      const status = `🛡️ Возвращён в игру перком «${perk.title}»`;
      addStatus(target, status);
      perk.applied = { playerId: target.id, status };
      log = `Игрок ${target.name} возвращён в игру`;
      break;
    }

    case 'peek_card':
    case 'reveal_card': {
      const target = requirePlayer(session, payload.targetPlayerId);
      const card = target.cards.find((c) => payload.cardId ? c.id === payload.cardId : c.label === payload.category);
      if (!card || card === perk || card.revealed) throw new GameError('Не выбрана закрытая карта');
      if (config.actionType === 'peek_card') {
        perk.peek = { playerName: target.name, label: card.label, title: card.title, description: card.description };
        log = `Передайте результат тайного просмотра лично игроку «${owner.name}». Карта осталась закрытой.`;
        break;
      }
      changeCard(history, card);
      log = `Вскрыта карта «${card.label}: ${card.title}» у игрока ${target.name}`;
      break;
    }

    case 'undo_perk': {
      const undone = findPerk(session, payload.usedPerkId ?? '');
      if (!undone || !undone.perk.perk_used || undone.perk.id === perk.id) throw new GameError('Не выбран сыгранный перк для отмены');
      if (undone.owner.id === owner.id) throw new GameError('Можно отменить только перк другого игрока');
      undoPerk(session, undone.perk.id);
      log = `Перк «${undone.perk.title}» игрока ${undone.owner.name} отменён`;
      break;
    }

    case 'add_timer':
    case 'add_status': {
      const target = config.requiresTarget ? requirePlayer(session, payload.targetPlayerId) : owner;
      const status = cleanText(payload.statusText, MAX_STATUS_LENGTH) || config.defaultStatus;
      if (config.requiresTarget && status) {
        addStatus(target, status);
        perk.applied = { playerId: target.id, status };
      }
      if (config.actionType === 'add_timer') {
        const before = { ...(session.timer ?? newTimer()) };
        applyTimerAction(session, 'add_time', { deltaSeconds: PERK_TIMER_MINUTES * 60 }, now);
        history.timer = { before, after: { ...session.timer! } };
        log = `${target.name}: +${PERK_TIMER_MINUTES} минуты к таймеру раунда`;
      } else {
        log = `Игроку ${target.name} добавлен статус: ${status}`;
      }
      break;
    }
  }

  if (history.cards || history.revivedPlayerId || history.timer) {
    (session.perkHistory ??= {})[perk.id] = history;
  }
  perk.perk_used = true;
  perk.revealed = true;
  return log;
}

function restoreChanges(session: GameSession, history: PerkHistoryEntry) {
  const conflict = new GameError('Результат перка уже изменился. Сначала отмените более позднее действие.');
  const changes = history.cards ?? [];
  const allCards = [...session.world, ...session.players.flatMap((p) => p.cards)];
  const ids = new Set(changes.map((c) => c.id));
  const restores = changes.map(({ id, before, after }) => {
    const card = allCards.find((c) => c.id === id);
    if (!card || card.title !== after.title || card.description !== after.description || card.revealed !== after.revealed) {
      throw conflict;
    }
    if ('perk_used' in card && card.perk_used && !before.revealed) throw conflict;
    // Старую карту уже мог получить присоединившийся игрок.
    if (before.title !== after.title && allCards.some((c) =>
      !ids.has(c.id) && c.label === card.label && c.title === before.title
    )) throw conflict;
    return { card, before };
  });

  const revived = session.players.find((p) => p.id === history.revivedPlayerId);
  if (history.revivedPlayerId && (!revived || revived.inBunker || revived.isEliminated)) throw conflict;
  if (history.timer && JSON.stringify(session.timer) !== JSON.stringify(history.timer.after)) throw conflict;

  // Применяем изменения только после проверки всего набора, в том числе при обмене.
  for (const { card, before } of restores) Object.assign(card, before);
  if (revived) revived.isEliminated = true;
  if (history.timer) session.timer = { ...history.timer.before };
}

export function undoPerk(session: GameSession, perkId: string) {
  if (session.deckId === 'halloween') throw new GameError('В хэллоуинской партии применение перков отключено');
  const found = findPerk(session, perkId);
  if (!found?.perk.perk_used) throw new GameError('Перк не сыгран');
  const { perk } = found;
  const history = session.perkHistory?.[perk.id];
  if (history) {
    restoreChanges(session, history);
    delete session.perkHistory![perk.id];
    if (!Object.keys(session.perkHistory!).length) delete session.perkHistory;
  } else if (perk.peek) {
    delete perk.peek;
  } else if (!hasActiveStatus(session, perk)) {
    throw new GameError(perk.action === 'add_status'
      ? 'Статус уже снят или игрок покинул партию. Отменить перк нельзя.'
      : 'Для этого перка нет сохранённого действия для отмены');
  }
  perk.perk_used = false;
  if (perk.applied) {
    const { playerId, status } = perk.applied;
    delete perk.applied;
    const player = session.players.find((p) => p.id === playerId);
    const shared = session.players.some((p) => p.cards.some((c) => c.applied?.playerId === playerId && c.applied.status === status));
    if (player?.statuses && !shared) player.statuses = player.statuses.filter((s) => s !== status);
  }
}

// ---------- Проверка партии от ведущего ----------

const isString = (v: unknown): v is string => typeof v === 'string';
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function isValidCard(c: unknown): boolean {
  return isObject(c) && isString(c.id) && isString(c.label) && isString(c.title) && isString(c.description) && typeof c.revealed === 'boolean';
}

// Общая проверка структуры для старых сохранений, импорта и правок стола.
// В старых партиях длина имени не ограничивалась. Проверяем её при вводе нового имени.
export function isValidSession(value: unknown): value is GameSession {
  if (!isObject(value) || !Array.isArray(value.players) || !Array.isArray(value.world)) return false;
  if (value.players.length > MAX_PLAYERS || !value.world.every(isValidCard)) return false;
  return value.players.every(
    (p) =>
      isObject(p) &&
      isString(p.id) &&
      isString(p.name) &&
      Array.isArray(p.cards) &&
      p.cards.every(isValidCard) &&
      (p.statuses === undefined || (Array.isArray(p.statuses) && p.statuses.every(isString)))
  );
}

// ---------- Что видят игроки ----------

// Игрокам не отдаём содержимое закрытых карт: иначе его видно в DevTools
export function redactSession(session: GameSession): GameSession {
  const { perkHistory, ...publicSession } = session;
  return {
    ...publicSession,
    world: session.world.map((w) => (w.revealed ? w : { ...w, title: '', description: '' })),
    players: session.players.map((p) => ({
      ...p,
      cards: p.cards.map(card => {
        const { id, label, revealed, title, description, perk_used } = card;
        if (!revealed) return { id, label, revealed, title: '', description: '' };
        return { id, label, revealed, title, description, perk_used,
          ...(perk_used && { canUndo: canSelectForUndo(session, card) }) };
      }),
    })),
  };
}
