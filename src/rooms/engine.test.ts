import { describe, expect, it } from "vitest";
import { command, closeBallot, projectRoom, roomFromSession } from "./engine";
import { applyPerk, generateGameSession } from "../game/engine";
import { restoreLegacyVoteTargets } from "../game/votePerks";
import type { Card } from "../types";
import type { RoomState } from "./types";
import itDeck from "../data/cards.json";
import halloweenDeck from "../data/cardsHalloween.json";
import christmasDeck from "../data/cardsChristmas.json";
import type { Deck } from "../game/deck";
import type { ThemeId } from "../themes";

function setup(deckId: ThemeId = "it") {
  const state: RoomState = {
    phase: "lobby",
    deckId,
    theme: deckId,
    perks: 2,
    capacity: 2,
    round: 0,
    seats: ["a", "b", "c", "d"].map((id) => ({ id, name: id, ready: true })),
    session: null,
    revealed: [],
    ballots: [],
    requests: [],
    effects: [],
  };
  const deck = { it: itDeck, halloween: halloweenDeck, christmas: christmasDeck }[deckId] as Deck;
  const run = (
    type: string,
    body = {},
    actor: string | null = null,
    now = 1000,
  ) => command(state, actor, actor === null, { type, ...body }, deck, now);
  run("START_GAME");
  function givePerk(title: string, slot = 0, owner = 0): Card {
    const cards = state.session!.players[owner].cards;
    const card = cards[6 + slot];
    const source = deck.Перк.find(c => c.title === title)!;
    return cards[6 + slot] = {
      id: card.id, label: card.label, revealed: false, perk_used: false, ...source,
    };
  }
  return { state, run, givePerk };
}
describe("комнаты и голосование", () => {
  it("скрывает чужие карты, запросы и голоса даже от ведущего до закрытия", () => {
    const { state, run } = setup();
    run("START_DISCUSSION");
    run("START_VOTE");
    run("CAST_VOTE", { ballotId: state.ballots[0].id, targetId: "b" }, "a");
    // Сервер передаёт объект Room из Prisma, в котором также есть поле state.
    state.session!.perkHistory = { example: {} };
    const meta = { id: "room", code: "CODE", revision: 1, state };
    const own = projectRoom(state, meta, "a", false);
    const publicView = projectRoom(state, meta, null, false);
    const host = projectRoom(state, meta, null, true);
    expect(own.session!.players[0].cards[0].title).toBeTruthy();
    expect(own.session!.players[1].cards[0].title).toBe("");
    expect(publicView.session!.players[0].cards[0].title).toBe("");
    expect(host.session!.players[1].cards[0].title).toBeTruthy();
    expect(own.ballots[0].myVote).toBe("b");
    expect(host.ballots[0]).not.toHaveProperty("votes");
    expect(host.ballots[0]).not.toHaveProperty("tally");
    expect(publicView.ballots[0]).not.toHaveProperty("myVote");
    for (const projected of [publicView, own, host]) {
      expect(projected).not.toHaveProperty("state");
      expect(projected.session).not.toHaveProperty("perkHistory");
    }
    expect(state.session!.perkHistory).toHaveProperty("example");
  });
  it("сохраняет новогоднюю колоду при смене оформления и соблюдает лимит мест", () => {
    const { state, run } = setup("christmas");
    run("THEME", { theme: "halloween" });
    expect(state.theme).toBe("halloween");
    expect(state.session!.deckId).toBe("christmas");
    run("THEME", { theme: "christmas" });
    expect(state.theme).toBe("christmas");
    expect(() => run("THEME", { theme: "incorrect" })).toThrow();
    expect(() => run("FINISH_GAME")).toThrow("мест");
    run("SET_PLAYER", { playerId: "a", eliminated: true });
    expect(() => run("FINISH_GAME")).toThrow("мест");
    run("SET_PLAYER", { playerId: "b", eliminated: true });
    run("FINISH_GAME");
    expect(state.session!.players.filter(p => p.inBunker).map(p => p.id)).toEqual(["c", "d"]);
  });
  it("применяет куранты только во время обсуждения и возвращает время при отмене", () => {
    const { state, run, givePerk } = setup("christmas");
    const perk = givePerk("Куранты отстают");
    const payload = { perkId: perk.id };
    expect(() => run("REQUEST_PERK", { payload }, "a")).toThrow("обсуждение");
    run("START_DISCUSSION");
    const initial = state.session!.timer!.endsAt!;
    run("REQUEST_PERK", { payload }, "a");
    run("APPROVE_PERK", { requestId: state.requests[0].id });
    expect(state.session!.timer!.endsAt).toBe(initial + 120000);
    run("UNDO_PERK", { perkId: perk.id });
    expect(state.session!.timer!.endsAt).toBe(initial);
  });
  it("учитывает звезду и варежки только в ближайшем голосовании", () => {
    const { state, run, givePerk } = setup("christmas");
    for (const [i, title] of ["Верхушка ёлки", "Парные варежки"].entries()) {
      const perk = givePerk(title, i);
      const payload = {
        perkId: perk.id, targetPlayerId: "b",
        statusText: "Придуманный статус", unknown: "лишнее поле",
      };
      run("REQUEST_PERK", { payload }, "a");
      expect(state.requests[0].payload).toEqual({ perkId: perk.id, targetPlayerId: "b" });
      const meta = { id: "room", code: "CODE", revision: 1, state };
      expect(projectRoom(state, meta, "b", false).requests).toEqual([]);
      run("APPROVE_PERK", { requestId: state.requests[0].id });
    }
    expect(state.session!.players[1].statuses).not.toContain("Придуманный статус");
    run("START_DISCUSSION");
    run("START_VOTE");
    expect(state.ballots[0].candidates).not.toContain("b");
    expect(state.ballots[0].weights.b).toBe(2);
    run("CLOSE_VOTE");
    expect(state.session!.players[1].statuses).toEqual([]);
    run("NEXT_ROUND");
    run("START_DISCUSSION");
    run("START_VOTE");
    expect(state.ballots[1].candidates).toContain("b");
    expect(state.ballots[1].weights.b).toBe(1);
  });
  it.each([true, false])("при переносе учитывает только действующие статусы (активны: %s)", (active) => {
    const deck = christmasDeck as Deck;
    const session = generateGameSession(deck, "christmas", 6, 5, () => 0);
    const cards = session.players.flatMap(p => p.cards);
    const [protectedPlayer, voter] = session.players;
    for (const [title, target] of [
      ["Верхушка ёлки", protectedPlayer],
      ["Парные варежки", voter],
    ] as const) {
      const perk = cards.find(c => c.title === title)!;
      applyPerk(session, deck, { perkId: perk.id, targetPlayerId: target.id }, 1000);
      // Старые сохранения оставляли perk.applied после ручного снятия статуса.
      if (!active) target.statuses = [];
    }
    const state = roomFromSession(session);
    expect(state.effects).toHaveLength(active ? 2 : 0);
    const run = (type: string) => command(state, null, true, { type }, deck, 2000);
    run("START_DISCUSSION");
    run("START_VOTE");
    expect(state.ballots[0].candidates.includes(protectedPlayer.id)).toBe(!active);
    expect(state.ballots[0].weights[voter.id]).toBe(active ? 2 : 1);
    run("CLOSE_VOTE");
    expect(state.effects).toEqual([]);
    expect(protectedPlayer.statuses).toEqual([]);
    expect(voter.statuses).toEqual([]);
    run("NEXT_ROUND");
    run("START_DISCUSSION");
    run("START_VOTE");
    expect(state.ballots[1].candidates).toContain(protectedPlayer.id);
    expect(state.ballots[1].weights[voter.id]).toBe(1);
  });
  it("восстанавливает пропущенный при старом переносе эффект и не возвращает уже снятый", () => {
    const { state, run, givePerk } = setup("christmas");
    const session = state.session!;
    const deck = christmasDeck as Deck;
    const star = givePerk("Верхушка ёлки");
    const mittens = givePerk("Парные варежки", 1);
    applyPerk(session, deck, { perkId: star.id, targetPlayerId: "b" }, 1000);
    applyPerk(session, deck, { perkId: mittens.id, targetPlayerId: "c" }, 1000);
    session.players[2].statuses = [];
    expect(state.effects).toEqual([]);
    run("START_DISCUSSION");
    run("START_VOTE");
    expect(state.ballots[0].candidates).not.toContain("b");
    expect(state.ballots[0].weights.c).toBe(1);
    run("CLOSE_VOTE");
    expect(session.players[1].statuses).toEqual([]);
    expect(state.effects).toEqual([]);
  });
  it("у старых карт без ссылки на игрока восстанавливает только однозначные статусы", () => {
    const { state, givePerk } = setup("christmas");
    const star = givePerk("Верхушка ёлки");
    const mittens = givePerk("Парные варежки", 1);
    star.perk_used = mittens.perk_used = true;
    const session = state.session!;
    session.players[1].statuses = [star.status!, mittens.status!];
    session.players[2].statuses = [mittens.status!];
    restoreLegacyVoteTargets(session);
    expect(star.applied).toEqual({ playerId: "b", status: star.status });
    expect(mittens.applied).toBeUndefined();
    expect(roomFromSession(session).effects).toEqual([
      { perkId: star.id, playerId: "b", kind: "immune", round: 1 },
    ]);
    session.players[2].statuses = [];
    const duplicate = givePerk("Парные варежки", 0, 2);
    duplicate.perk_used = true;
    restoreLegacyVoteTargets(session);
    expect(mittens.applied).toBeUndefined();
    expect(duplicate.applied).toBeUndefined();
  });
  it.each(["REVOTE", "CANCEL_VOTE", "NEXT_ROUND"])(
    "применяет одобренные на этапе итогов звезду и варежки к ближайшему голосованию после %s",
    (next) => {
      const { state, run, givePerk } = setup("christmas");
      run("START_DISCUSSION");
      run("START_VOTE");
      if (next === "REVOTE") {
        const ballotId = state.ballots[0].id;
        run("CAST_VOTE", { ballotId, targetId: "a" }, "b");
        run("CAST_VOTE", { ballotId, targetId: "b" }, "a");
      }
      run("CLOSE_VOTE");
      const star = givePerk("Верхушка ёлки");
      const mittens = givePerk("Парные варежки", 1);
      for (const perk of [star, mittens]) {
        run("REQUEST_PERK", { payload: { perkId: perk.id, targetPlayerId: "b" } }, "a");
        run("APPROVE_PERK", { requestId: state.requests[0].id });
      }
      run(next);
      if (next === "NEXT_ROUND") run("START_DISCUSSION");
      if (next !== "REVOTE") run("START_VOTE");
      if (next === "CANCEL_VOTE") {
        // Отмена ещё открытого бюллетеня не расходует эффект.
        run("CANCEL_VOTE");
        run("START_VOTE");
      }
      const ballot = state.ballots.at(-1)!;
      expect(ballot.candidates).not.toContain("b");
      expect(ballot.weights.b).toBe(2);
      run("CAST_VOTE", { ballotId: ballot.id, targetId: "a" }, "b");
      run("CLOSE_VOTE");
      expect(ballot.tally!.a).toBe(2);
      expect(state.session!.players[1].statuses).toEqual([]);
      expect(state.effects).toEqual([]);
      expect(star.applied).toBeUndefined();
      expect(mittens.applied).toBeUndefined();
      run("CANCEL_VOTE");
      run("START_VOTE");
      expect(state.ballots.at(-1)!.candidates).toContain("b");
      expect(state.ballots.at(-1)!.weights.b).toBe(1);
    },
  );
  it("не отменяет через Ctrl + Z эффект уже снятого в комнате статуса", () => {
    const { state, run, givePerk } = setup();
    const perk = givePerk("Agile-планирование");
    const cancel = givePerk("Ctrl + Z (Отмена)", 0, 1);
    run("REQUEST_PERK", { payload: { perkId: perk.id, targetPlayerId: "c" } }, "a");
    run("APPROVE_PERK", { requestId: state.requests[0].id });
    run("CLEAR_STATUS", { playerId: "c", status: perk.status });
    expect(perk.applied).toBeUndefined();
    const payload = { perkId: cancel.id, usedPerkId: perk.id };
    expect(() => run("REQUEST_PERK", { payload }, "b")).toThrow("снят");
    expect(state.requests).toEqual([]);
    expect(cancel.perk_used).toBe(false);
  });
  it("отменяет замену угрозы через Ctrl + Z другого игрока и скрывает снимки от всех ролей", () => {
    const { state, run, givePerk } = setup();
    const threat = state.session!.world.find(c => c.id === "world_threat")!;
    const before = structuredClone(threat);
    const risk = givePerk(itDeck.Перк.find(c => c.action === "reroll_threat")!.title);
    const cancel = givePerk("Ctrl + Z (Отмена)", 0, 1);
    run("REQUEST_PERK", { payload: { perkId: risk.id } }, "a");
    run("APPROVE_PERK", { requestId: state.requests[0].id });
    expect(threat.title).not.toBe(before.title);
    const meta = { id: "room", code: "CODE", revision: 1, state };
    const own = projectRoom(state, meta, "a", false);
    expect(own.session).not.toHaveProperty("perkHistory");
    run("REQUEST_PERK", { payload: { perkId: cancel.id, usedPerkId: risk.id } }, "b");
    run("APPROVE_PERK", { requestId: state.requests[0].id });
    expect(state.session!.world.find(c => c.id === "world_threat")).toEqual(before);
    expect(risk.perk_used).toBe(false);
    expect(cancel.perk_used).toBe(true);
  });
  it("ограничивает раскрытие одной своей картой за раунд", () => {
    const { state, run } = setup();
    const [a, b] = state.session!.players;
    expect(() => run("REVEAL_CARD", { cardId: b.cards[0].id }, "a")).toThrow();
    run("REVEAL_CARD", { cardId: a.cards[0].id }, "a");
    expect(() => run("REVEAL_CARD", { cardId: a.cards[1].id }, "a")).toThrow(
      "уже",
    );
  });
  it("сохраняет единственный подтверждённый голос и отклоняет поздний", () => {
    const { state, run } = setup();
    run("START_DISCUSSION");
    run("START_VOTE");
    const ballot = state.ballots[0];
    expect(() =>
      run("CAST_VOTE", { ballotId: ballot.id, targetId: "a" }, "a"),
    ).toThrow();
    run("CAST_VOTE", { ballotId: ballot.id, targetId: "b" }, "a");
    run("CAST_VOTE", { ballotId: ballot.id, targetId: "b" }, "a");
    expect(Object.keys(ballot.votes)).toHaveLength(1);
    expect(() =>
      run("CAST_VOTE", { ballotId: ballot.id, targetId: "c" }, "a"),
    ).toThrow("подтверждён");
    expect(() =>
      run(
        "CAST_VOTE",
        { ballotId: ballot.id, targetId: "b" },
        "c",
        ballot.endsAt,
      ),
    ).toThrow();
  });
  it("проводит ничью, переголосование, исключение и следующий раунд", () => {
    const { state, run } = setup();
    run("START_DISCUSSION");
    run("START_VOTE");
    let id = state.ballots.at(-1)!.id;
    run("CAST_VOTE", { ballotId: id, targetId: "b" }, "a");
    run("CAST_VOTE", { ballotId: id, targetId: "a" }, "b");
    run("CLOSE_VOTE");
    expect(() => run("CONFIRM_ELIMINATION")).toThrow();
    run("REVOTE");
    expect(state.ballots.at(-1)!.candidates).toEqual(["a", "b"]);
    id = state.ballots.at(-1)!.id;
    run("CAST_VOTE", { ballotId: id, targetId: "b" }, "a");
    run("CLOSE_VOTE");
    run("CONFIRM_ELIMINATION");
    expect(state.session!.players[1].isEliminated).toBe(true);
    expect(() => run("CONFIRM_ELIMINATION")).toThrow();
    run("NEXT_ROUND");
    expect(state.round).toBe(2);
    expect(state.phase).toBe("reveal");
  });
  it("различает воздержавшихся и пропустивших", () => {
    const { state, run } = setup();
    run("START_DISCUSSION");
    run("START_VOTE");
    run("CAST_VOTE", { ballotId: state.ballots[0].id, targetId: null }, "a");
    closeBallot(state);
    const view = projectRoom(
      state,
      { id: "r", code: "c", revision: 1 },
      null,
      false,
    );
    expect(view.ballots[0]).toMatchObject({
      abstained: 1,
      missed: 3,
      leaders: [],
    });
    run("NEXT_ROUND");
  });
  it("отменяет голосование перед изменением состава", () => {
    const { state, run } = setup();
    run("START_DISCUSSION");
    run("START_VOTE");
    expect(() =>
      run("SET_PLAYER", { playerId: "b", eliminated: true }),
    ).toThrow();
    run("CANCEL_VOTE");
    run("SET_PLAYER", { playerId: "b", eliminated: true });
    run("START_VOTE");
    expect(state.ballots.at(-1)!.voters).not.toContain("b");
  });
  it("блокирует перки Хэллоуина независимо от оформления", () => {
    const { state, run } = setup("halloween");
    run("THEME", { theme: "it" });
    expect(() =>
      run(
        "REQUEST_PERK",
        { payload: { perkId: state.session!.players[0].cards[6].id } },
        "a",
      ),
    ).toThrow("отключено");
    expect(() => run("APPROVE_PERK", { requestId: "forged" })).toThrow();
  });
  it("проверяет владельца перка и не позволяет применить его повторно", () => {
    const { state, run } = setup();
    const source = (itDeck as Deck)["Перк"].find(
      (c) => c.title === "Тайный оффер от конкурентов",
    )!;
    const card = state.session!.players[0].cards[6];
    Object.assign(card, source);
    expect(() =>
      run(
        "REQUEST_PERK",
        { payload: { perkId: card.id, targetPlayerId: "a" } },
        "b",
      ),
    ).toThrow();
    run(
      "REQUEST_PERK",
      { payload: { perkId: card.id, targetPlayerId: "a" } },
      "a",
    );
    run("APPROVE_PERK", { requestId: state.requests[0].id });
    run("START_DISCUSSION");
    run("START_VOTE");
    expect(state.ballots[0].candidates).not.toContain("a");
    expect(state.ballots[0].voters).toContain("a");
    run("CANCEL_VOTE");
    expect(() =>
      run(
        "REQUEST_PERK",
        { payload: { perkId: card.id, targetPlayerId: "a" } },
        "a",
      ),
    ).toThrow();
  });
  it("сохраняет штраф овертайма в следующем раунде и учитывает парашют", () => {
    const { state, run } = setup();
    const perk = state.session!.players[0].cards[6];
    Object.assign(
      perk,
      (itDeck as Deck)["Перк"].find(
        (c) => c.title === "Овертайм (Самопожертвование)",
      ),
    );
    run(
      "REQUEST_PERK",
      { payload: { perkId: perk.id, targetPlayerId: "b" } },
      "a",
    );
    run("APPROVE_PERK", { requestId: state.requests[0].id });
    run("START_DISCUSSION");
    run("START_VOTE");
    expect(state.ballots[0].candidates).not.toContain("b");
    run("CLOSE_VOTE");
    run("NEXT_ROUND");
    run("START_DISCUSSION");
    run("START_VOTE");
    expect(state.ballots[1].voters).not.toContain("a");
    expect(state.ballots[1].candidates).toContain("b");
    run("CANCEL_VOTE");
    state.effects.push({
      perkId: "parachute",
      playerId: "c",
      kind: "parachute",
      round: state.round,
    });
    run("START_VOTE");
    const id = state.ballots.at(-1)!.id;
    run("CAST_VOTE", { ballotId: id, targetId: "c" }, "b");
    run("CAST_VOTE", { ballotId: id, targetId: "c" }, "d");
    run("CAST_VOTE", { ballotId: id, targetId: "d" }, "c");
    run("CLOSE_VOTE");
    expect(state.ballots.at(-1)!.leaders).toEqual(["d"]);
  });
});
