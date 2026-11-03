import { describe, expect, it } from "vitest";
import { command, closeBallot, projectRoom } from "./engine";
import type { RoomState } from "./types";
import itDeck from "../data/cards.json";
import halloweenDeck from "../data/cardsHalloween.json";
import type { Deck } from "../game/deck";

function setup(deckId: "it" | "halloween" = "it") {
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
  const deck = (deckId === "it" ? itDeck : halloweenDeck) as Deck;
  const run = (
    type: string,
    body = {},
    actor: string | null = null,
    now = 1000,
  ) => command(state, actor, actor === null, { type, ...body }, deck, now);
  run("START_GAME");
  return { state, run };
}
describe("комнаты и голосование", () => {
  it("скрывает чужие карты, запросы и голоса даже от ведущего до закрытия", () => {
    const { state, run } = setup();
    run("START_DISCUSSION");
    run("START_VOTE");
    run("CAST_VOTE", { ballotId: state.ballots[0].id, targetId: "b" }, "a");
    const meta = { id: "room", code: "CODE", revision: 1 };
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
