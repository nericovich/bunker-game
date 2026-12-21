import { randomUUID } from "node:crypto";
import {
  applyPerk,
  undoPerk,
  GameError,
  generateGameSession,
  hasActiveStatus,
  redactSession,
  removeStatus,
  applyTimerAction,
  type PerkPayload,
} from "../game/engine";
import type { Deck } from "../game/deck";
import { christmasVotes } from "../game/votePerks";
import { isThemeId } from "../themes";
import type { GameSession } from "../types";
import type { RoomState, RoomView } from "./types";

function christmasVoteEffects(session: GameSession, round: number) {
  const effects: RoomState["effects"] = [];
  for (const card of session.players.flatMap(p => p.cards)) {
    if (!card.perk_used || !card.applied) continue;
    const kind = christmasVotes.get(card.title);
    if (kind && hasActiveStatus(session, card)) {
      effects.push({ perkId: card.id, playerId: card.applied.playerId, kind, round });
    }
  }
  return effects;
}

export function roomFromSession(session: GameSession): RoomState {
  const deckId = session.deckId ?? "it";
  return {
    phase: "reveal",
    deckId,
    theme: deckId,
    perks: session.perksPerPlayer,
    capacity: Math.max(1, Math.floor(session.players.length / 2)),
    round: 1,
    seats: session.players.map(({ id, name }) => ({ id, name, ready: true })),
    session,
    revealed: [],
    ballots: [],
    requests: [],
    effects: deckId === "christmas" ? christmasVoteEffects(session, 1) : [],
  };
}

function requireRule(condition: unknown, message: string): asserts condition {
  if (!condition) throw new GameError(message);
}
export function closeBallot(state: RoomState) {
  const ballot = state.ballots.at(-1);
  if (!ballot || ballot.status !== "open") return;
  ballot.status = "closed";
  ballot.tally = Object.fromEntries(ballot.candidates.map((id) => [id, 0]));
  for (const [voter, target] of Object.entries(ballot.votes)) {
    if (target) ballot.tally[target] += ballot.weights[voter];
  }
  const protectedIds = state.effects
    .filter((e) => e.round === state.round && e.kind === "parachute")
    .map((e) => e.playerId);
  const eligible = ballot.candidates.filter((id) => !protectedIds.includes(id));
  const highest = Math.max(0, ...eligible.map((id) => ballot.tally![id]));
  ballot.leaders =
    highest > 0 ? eligible.filter((id) => ballot.tally![id] === highest) : [];
  if (state.deckId === "christmas") {
    // Новогодний иммунитет и удвоение голоса действуют ровно одно голосование.
    const expired = new Set(state.effects.filter(e => e.round === state.round).map(e => e.perkId));
    for (const player of state.session!.players) {
      for (const card of player.cards) {
        if (!expired.has(card.id) || !card.applied) continue;
        const { playerId, status } = card.applied;
        const target = state.session!.players.find(p => p.id === playerId);
        if (target) removeStatus(state.session!, target, status);
      }
    }
    state.effects = state.effects.filter(e => !expired.has(e.perkId));
  }
  state.phase = "results";
}
function startBallot(
  state: RoomState,
  seconds: unknown,
  now: number,
  candidates?: string[],
) {
  const active = state.session!.players.filter((p) => !p.isEliminated);
  // Новогодние перки действуют до ближайшего подсчёта, в том числе при ничьей.
  // Пересчёт по активным статусам также восстанавливает старые импорты без effects.
  const effects = state.deckId === "christmas"
    ? christmasVoteEffects(state.session!, state.round)
    : state.effects.filter((e) => e.round === state.round);
  const protectedIds = effects
    .filter((e) => e.kind === "immune")
    .map((e) => e.playerId);
  const voters = active
    .filter(
      (p) => !effects.some((e) => e.playerId === p.id && e.kind === "noVote"),
    )
    .map((p) => p.id);
  const eligible = active
    .filter((p) => !protectedIds.includes(p.id))
    .map((p) => p.id);
  const duration = Number(seconds ?? 60);
  requireRule(
    Number.isInteger(duration) && duration >= 10 && duration <= 600,
    "Время голосования — от 10 до 600 секунд",
  );
  const choices = candidates
    ? candidates.filter((id) => eligible.includes(id))
    : eligible;
  requireRule(
    choices.length > 0 && voters.length > 0,
    "Нет кандидатов или голосующих",
  );
  if (state.deckId === "christmas") state.effects = effects;
  state.ballots.push({
    id: randomUUID(),
    candidates: choices,
    voters,
    weights: Object.fromEntries(
      voters.map((id) => [
        id,
        effects.some((e) => e.playerId === id && e.kind === "extraVotes")
          ? 3
          : effects.some((e) => e.playerId === id && e.kind === "doubleVote")
            ? 2
            : 1,
      ]),
    ),
    votes: {},
    endsAt: now + duration * 1000,
    status: "open",
  });
  state.phase = "voting";
}
export function command(
  state: RoomState,
  actor: string | null,
  host: boolean,
  input: Record<string, unknown>,
  deck: Deck,
  now: number,
) {
  const type = input.type;
  const player = state.session?.players.find((p) => p.id === actor);
  const seat = state.seats.find((p) => p.id === actor);
  const ballot = state.ballots.at(-1);
  if (type === "READY") {
    requireRule(seat && state.phase === "lobby", "Готовность доступна в лобби");
    seat.ready = input.ready === true;
    return;
  }
  if (type === "REVEAL_CARD") {
    requireRule(
      player && !player.isEliminated && state.phase === "reveal",
      "Сейчас нельзя раскрыть карту",
    );
    const card = player.cards.find((c) => c.id === input.cardId);
    requireRule(card && !card.revealed, "Карта недоступна");
    requireRule(
      !state.revealed.includes(player.id),
      "Вы уже раскрыли карту в этом раунде",
    );
    card.revealed = true;
    state.revealed.push(player.id);
    return;
  }
  if (type === "CAST_VOTE") {
    requireRule(
      player &&
        state.phase === "voting" &&
        ballot?.status === "open" &&
        ballot.id === input.ballotId &&
        now < ballot.endsAt,
      "Голосование завершено или изменилось",
    );
    requireRule(
      ballot.voters.includes(player.id),
      "Вы не участвуете в голосовании",
    );
    const target = input.targetId;
    requireRule(
      target === null ||
        (typeof target === "string" &&
          ballot.candidates.includes(target) &&
          target !== player.id),
      "Недопустимая цель",
    );
    if (Object.hasOwn(ballot.votes, player.id)) {
      requireRule(ballot.votes[player.id] === target, "Голос уже подтверждён");
      return;
    }
    ballot.votes[player.id] = target as string | null;
    return;
  }
  if (type === "REQUEST_PERK") {
    requireRule(
      player &&
        !player.isEliminated &&
        ["reveal", "discussion", "results"].includes(state.phase),
      "Сейчас нельзя заявить перк",
    );
    requireRule(
      state.deckId !== "halloween",
      "В хэллоуинской партии применение перков отключено",
    );
    const fields = input.payload as PerkPayload;
    const perk = player.cards.find(
      (c) => c.id === fields?.perkId && c.label.startsWith("Перк") && !c.perk_used,
    );
    requireRule(perk, "Перк недоступен");
    if (perk.action === "add_timer")
      requireRule(state.phase === "discussion", "Продлить можно текущее обсуждение");
    // В заявку попадают только идентификаторы и категория. Остальное задаёт сама карта.
    const payload: PerkPayload = { perkId: perk.id };
    for (const key of ["targetPlayerId", "secondPlayerId", "cardId", "usedPerkId", "category"] as const) {
      if (typeof fields[key] === "string") payload[key] = fields[key];
    }
    requireRule(
      !state.requests.some((r) => r.payload.perkId === payload.perkId),
      "Заявка уже отправлена",
    );
    applyPerk(structuredClone(state.session!), deck, payload, now);
    state.requests.push({ id: randomUUID(), playerId: player.id, payload });
    return;
  }
  requireRule(host, "Действие доступно ведущему");
  switch (type) {
    case "START_GAME": {
      requireRule(
        state.phase === "lobby" &&
          state.seats.length >= 2 &&
          state.seats.every((p) => p.ready),
        "Нужны минимум два готовых игрока",
      );
      state.session = generateGameSession(
        deck,
        state.deckId,
        state.seats.length,
        state.perks,
      );
      state.session.players.forEach((p, i) => {
        p.id = state.seats[i].id;
        p.name = state.seats[i].name;
      });
      state.round = 1;
      state.phase = "reveal";
      break;
    }
    case "START_DISCUSSION":
      requireRule(state.phase === "reveal", "Сейчас нельзя начать обсуждение");
      state.phase = "discussion";
      applyTimerAction(
        state.session!,
        "set_time",
        { initialSeconds: 120, startImmediately: true },
        now,
      );
      break;
    case "START_VOTE":
      requireRule(
        state.phase === "discussion",
        "Голосование запускается после обсуждения",
      );
      startBallot(state, input.seconds, now);
      break;
    case "CLOSE_VOTE":
      requireRule(state.phase === "voting", "Нет открытого голосования");
      closeBallot(state);
      break;
    case "CANCEL_VOTE":
      requireRule(
        state.phase === "voting" || state.phase === "results",
        "Нет голосования",
      );
      requireRule(ballot && !ballot.confirmed, "Итог уже подтверждён");
      ballot.status = "cancelled";
      state.phase = "discussion";
      break;
    case "REVOTE":
      requireRule(
        state.phase === "results" &&
          ballot?.leaders?.length > 1 &&
          !ballot.confirmed,
        "Переголосование доступно при равенстве",
      );
      startBallot(state, input.seconds, now, ballot.leaders);
      break;
    case "CONFIRM_ELIMINATION": {
      requireRule(
        state.phase === "results" &&
          ballot?.leaders?.length === 1 &&
          !ballot.confirmed,
        "Нет однозначного результата",
      );
      const target = state.session!.players.find(
        (p) => p.id === ballot.leaders![0],
      )!;
      target.isEliminated = true;
      target.inBunker = false;
      ballot.confirmed = true;
      break;
    }
    case "NEXT_ROUND":
      requireRule(
        state.phase === "results" &&
          (ballot?.confirmed || ballot?.leaders?.length === 0),
        "Подтвердите итог или отмените голосование",
      );
      state.round++;
      state.revealed = [];
      state.requests = [];
      state.effects = state.effects.filter((e) => e.round >= state.round);
      state.phase = "reveal";
      break;
    case "FINISH_GAME":
      requireRule(
        state.session &&
          ["reveal", "discussion", "results"].includes(state.phase),
        "Сейчас нельзя завершить партию",
      );
      requireRule(
        state.session.players.filter((p) => !p.isEliminated).length <=
          state.capacity,
        "Активных игроков больше, чем мест в бункере",
      );
      state.session.players.forEach((p) => {
        p.inBunker = !p.isEliminated;
      });
      state.requests = [];
      state.phase = "finished";
      break;
    case "HOST_REVEAL": {
      requireRule(
        state.session && ["reveal", "discussion"].includes(state.phase),
        "Раскрытие доступно между голосованиями",
      );
      const target = state.session.players.find((p) => p.id === input.playerId);
      const card = target?.cards.find((c) => c.id === input.cardId);
      requireRule(card, "Карта не найдена");
      card.revealed = true;
      if (!state.revealed.includes(target!.id)) state.revealed.push(target!.id);
      break;
    }
    case "EXTEND_DISCUSSION":
      requireRule(
        state.session && state.phase === "discussion",
        "Сейчас нет обсуждения",
      );
      applyTimerAction(state.session, "add_time", { deltaSeconds: 60 }, now);
      break;
    case "SET_PLAYER": {
      requireRule(
        state.session && ["reveal", "discussion"].includes(state.phase),
        "Изменять состав можно между голосованиями",
      );
      const target = state.session.players.find((p) => p.id === input.playerId);
      requireRule(
        target && typeof input.eliminated === "boolean",
        "Игрок не найден",
      );
      target.isEliminated = input.eliminated;
      if (target.isEliminated) target.inBunker = false;
      break;
    }
    case "KICK":
      requireRule(state.phase === "lobby", "Удаление доступно в лобби");
      state.seats = state.seats.filter((p) => p.id !== input.playerId);
      break;
    case "THEME":
      requireRule(isThemeId(input.theme), "Неизвестное оформление");
      state.theme = input.theme;
      break;
    case "CLEAR_STATUS": {
      const target = state.session?.players.find((p) => p.id === input.playerId);
      const status = input.status;
      requireRule(
        target && typeof status === "string" && target.statuses?.includes(status) &&
          ["reveal", "discussion", "results"].includes(state.phase),
        "Статус недоступен",
      );
      // Статусы, влияющие на подсчёт голосов, снимаются вместе с самим перком.
      const applied = state.session!.players.flatMap(p => p.cards).filter(
        c => c.applied?.playerId === target.id && c.applied.status === status,
      );
      requireRule(
        !state.effects.some(e => applied.some(c => c.id === e.perkId)),
        "Этот статус участвует в голосовании. Чтобы снять его, отмените перк.",
      );
      removeStatus(state.session!, target, status);
      break;
    }
    case "UNDO_PERK":
      requireRule(
        state.session &&
          state.deckId !== "halloween" &&
          ["reveal", "discussion"].includes(state.phase),
        "Отмена доступна между голосованиями",
      );
      requireRule(typeof input.perkId === "string", "Выберите перк");
      undoPerk(state.session, input.perkId);
      state.effects = state.effects.filter((e) => e.perkId !== input.perkId);
      break;
    case "REJECT_PERK":
      state.requests = state.requests.filter((r) => r.id !== input.requestId);
      break;
    case "APPROVE_PERK": {
      requireRule(
        state.deckId !== "halloween" &&
          ["reveal", "discussion", "results"].includes(state.phase),
        "Применение перка недоступно",
      );
      const request = state.requests.find((r) => r.id === input.requestId);
      requireRule(request, "Заявка не найдена");
      const owner = state.session!.players.find(
        (p) => p.id === request.playerId,
      );
      const perk = owner?.cards.find((c) => c.id === request.payload.perkId);
      requireRule(
        owner && !owner.isEliminated && perk && !perk.perk_used,
        "Перк недоступен",
      );
      // Настройки действий берём только из карты. Текст, введённый игроком, не задаёт правила.
      const payload = { ...request.payload, statusText: perk.status };
      if (
        [
          "Тайный оффер от конкурентов",
          "Купить лидов (Трафик)",
          "Золотой парашют",
        ].includes(perk.title)
      ) {
        requireRule(
          payload.targetPlayerId === owner.id,
          "Этот перк применяется к владельцу",
        );
      }
      if (perk.action === "add_timer")
        requireRule(
          state.phase === "discussion",
          "Продлить можно текущее обсуждение",
        );
      if (perk.title === "Code Review (План Б)")
        requireRule(
          state.phase === "results" && ballot,
          "Перк применяется после голосования",
        );
      if (perk.title === "Деплой в прод без тестов")
        requireRule(state.phase === "discussion", "Перк завершает обсуждение");
      applyPerk(state.session!, deck, payload, now);
      const effects: Record<string, RoomState["effects"][number]["kind"]> = {
        "Тайный оффер от конкурентов": "immune",
        "Забастовка разработчиков": "immune",
        "Овертайм (Самопожертвование)": "immune",
        "Найти баг у конкурента": "noVote",
        "Купить лидов (Трафик)": "extraVotes",
        "Золотой парашют": "parachute",
      };
      const kind = state.deckId === "christmas" ? christmasVotes.get(perk.title) : effects[perk.title];
      if (kind && payload.targetPlayerId)
        state.effects.push({
          perkId: perk.id,
          playerId: payload.targetPlayerId,
          kind,
          round: state.phase === "results" ? state.round + 1 : state.round,
        });
      if (perk.title === "Овертайм (Самопожертвование)") {
        state.effects.push({
          perkId: perk.id,
          playerId: owner.id,
          kind: "noVote",
          round: state.round + 1,
        });
      }
      if (perk.title === "Code Review (План Б)") {
        if (ballot!.confirmed && ballot!.leaders?.length === 1) {
          state.session!.players.find(
            (p) => p.id === ballot!.leaders![0],
          )!.isEliminated = false;
        }
        ballot!.status = "cancelled";
        startBallot(state, 60, now);
      }
      if (perk.title === "Деплой в прод без тестов")
        startBallot(state, 60, now);
      if (perk.action === "undo_perk")
        state.effects = state.effects.filter(
          (e) => e.perkId !== payload.usedPerkId,
        );
      state.requests = state.requests.filter((r) => r.id !== request.id);
      break;
    }
    default:
      throw new GameError("Неизвестная команда");
  }
}
export function projectRoom(
  state: RoomState,
  meta: { id: string; code: string; revision: number },
  me: string | null,
  host: boolean,
  online: string[] = [],
): RoomView {
  const view = structuredClone(state);
  if (view.session) delete view.session.perkHistory;
  if (view.session && !host) {
    view.session = redactSession(view.session);
    const own = state.session!.players.find((p) => p.id === me);
    if (own)
      view.session.players = view.session.players.map((p) =>
        p.id === me ? structuredClone(own) : p,
      );
  }
  return {
    ...view,
    // Из БД сюда приходит полная запись Room, включая исходное state со всеми руками и голосами.
    id: meta.id,
    code: meta.code,
    revision: meta.revision,
    me,
    host,
    online,
    serverTime: Date.now(),
    requests: host
      ? view.requests
      : view.requests.filter((r) => r.playerId === me),
    ballots: view.ballots.map(({ votes, ...ballot }) => ({
      ...ballot,
      cast: Object.keys(votes).length,
      ...(me && Object.hasOwn(votes, me) ? { myVote: votes[me] } : {}),
      ...(ballot.status === "closed"
        ? {
            abstained: Object.values(votes).filter((v) => v === null).length,
            missed: ballot.voters.length - Object.keys(votes).length,
          }
        : {}),
    })),
  };
}
