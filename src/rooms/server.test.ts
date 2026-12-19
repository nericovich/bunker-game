import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import { PrismaClient } from "@prisma/client";
import type { AddressInfo } from "node:net";
import { roomServer } from "./server";
import itDeck from "../data/cards.json";
import halloweenDeck from "../data/cardsHalloween.json";
import christmasDeck from "../data/cardsChristmas.json";
import type { Deck } from "../game/deck";
import type { RoomView } from "./types";

// Только явно выделенная тестовая БД. Обычный npm test не касается рабочей базы.
const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)("PostgreSQL, HTTP и восстановление комнат", () => {
  const db = new PrismaClient(url ? { datasources: { db: { url } } } : undefined);
  const roomIds: string[] = [];
  let accountId: string;
  let base: string;
  let service: ReturnType<typeof roomServer>;
  let server: ReturnType<ReturnType<typeof express>["listen"]>;
  async function start() {
    service = roomServer(
      { it: itDeck as Deck, halloween: halloweenDeck as Deck, christmas: christmasDeck as Deck },
      (req) => req.get("authorization") === "Bearer test-host",
      db,
    );
    const app = express();
    app.use(express.json());
    app.use("/api/play", service.router);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/play`;
  }
  async function stop() {
    await service.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  beforeAll(start);
  afterAll(async () => {
    await stop();
    await db.room.deleteMany({ where: { id: { in: roomIds } } });
    if (accountId) await db.account.delete({ where: { id: accountId } });
    await db.$disconnect();
  });
  function client(host = false) {
    let cookie = "";
    return {
      async call(path: string, body?: unknown) {
        const response = await fetch(base + path, {
          method: body === undefined ? "GET" : "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: cookie,
            ...(host ? { Authorization: "Bearer test-host" } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        const received = response.headers.get("set-cookie")?.split(";")[0];
        if (received)
          cookie = [
            cookie
              .split("; ")
              .filter((v) => !v.startsWith(received.split("=")[0] + "=")),
            received,
          ]
            .flat()
            .filter(Boolean)
            .join("; ");
        return { status: response.status, data: await response.json() };
      },
    };
  }
  it("личные карты, конкурирующие голоса, перезапуск, восстановление и история", async () => {
    const host = client(true),
      alice = client(),
      bob = client(),
      stranger = client();
    const registered = await alice.call("/account/register", {
      login: `test_${Date.now()}`,
      name: "Алиса",
      password: "long-password",
    });
    expect(registered.status).toBe(200);
    accountId = registered.data.account.id;
    expect((await stranger.call("/rooms")).status).toBe(401);
    expect((await stranger.call("/rooms", {})).status).toBe(401);
    expect((await stranger.call("/rooms/import", {})).status).toBe(401);
    const created = await host.call("/rooms", { capacity: 1, perks: 1 });
    expect(created.status).toBe(200);
    const id = created.data.id;
    roomIds.push(id);
    const path = `/rooms/${id}`;
    expect((await alice.call(`${path}/join`, { name: "Алиса" })).status).toBe(
      200,
    );
    expect((await bob.call(`${path}/join`, { name: "Боб" })).status).toBe(200);
    const act = async (
      who: ReturnType<typeof client>,
      type: string,
      body = {},
    ) => {
      const current = (await who.call(path)).data as RoomView;
      return who.call(`${path}/command`, {
        type,
        revision: current.revision,
        ...body,
      });
    };
    await act(alice, "READY", { ready: true });
    await act(bob, "READY", { ready: true });
    expect((await act(host, "START_GAME")).status).toBe(200);
    const a = (await alice.call(path)).data as RoomView;
    const b = (await bob.call(path)).data as RoomView;
    expect(a.deckId).toBe("christmas");
    expect((await stranger.call(`${path}/recovery`, { playerId: a.me })).status).toBe(401);
    expect(a).not.toHaveProperty("state");
    const publicView = (await host.call(`${path}?public=1`)).data as RoomView;
    expect(publicView).toMatchObject({ host: false, me: null });
    expect(publicView).not.toHaveProperty("state");
    expect(publicView.session!.players.flatMap(p => p.cards).every(c => !c.title)).toBe(true);
    expect(
      a.session!.players.find((p) => p.id === a.me)!.cards[0].title,
    ).toBeTruthy();
    expect(a.session!.players.find((p) => p.id === b.me)!.cards[0].title).toBe(
      "",
    );
    expect(
      (await stranger.call(path)).data.session.players.every((p) =>
        p.cards.every((c) => !c.title),
      ),
    ).toBe(true);
    expect((await act(alice, "START_DISCUSSION")).status).toBe(400);
    await act(host, "START_DISCUSSION");
    expect((await host.call(`${path}/command`, {
      type: "THEME", theme: "it", revision: a.revision,
    })).status).toBe(409);
    expect((await host.call(path)).data.theme).toBe("christmas");
    await act(host, "START_VOTE", { seconds: 60 });
    const voting = (await alice.call(path)).data as RoomView;
    const ballotId = voting.ballots.at(-1)!.id;
    const outcomes = await Promise.all([
      alice.call(`${path}/command`, {
        type: "CAST_VOTE",
        ballotId,
        targetId: b.me,
      }),
      alice.call(`${path}/command`, {
        type: "CAST_VOTE",
        ballotId,
        targetId: null,
      }),
    ]);
    expect(outcomes.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(await db.vote.count({ where: { roomId: id } })).toBe(1);
    const committed = (await alice.call(path)).data.ballots.at(-1).myVote;
    for (const client of [host, bob, stranger]) {
      const snapshot = (await client.call(path)).data;
      expect(snapshot).not.toHaveProperty("state");
      expect(snapshot.ballots.at(-1)).not.toHaveProperty("votes");
      expect(snapshot.ballots.at(-1)).not.toHaveProperty("myVote");
    }
    await stop();
    await start();
    expect((await alice.call(path)).data.ballots.at(-1).myVote).toBe(committed);
    // Восстанавливаем истёкшее голосование из снимка после простоя.
    const saved = await db.room.findUniqueOrThrow({ where: { id } });
    const state = saved.state as any;
    state.ballots.at(-1).endsAt = Date.now() - 1;
    await db.room.update({ where: { id }, data: { state } });
    expect((await host.call(path)).data.phase).toBe("results");
    expect(
      (
        await bob.call(`${path}/command`, {
          type: "CAST_VOTE",
          ballotId,
          targetId: a.me,
        })
      ).status,
    ).toBe(400);
    const recovery = (await host.call(`${path}/recovery`, { playerId: a.me }))
      .data.token;
    expect(
      (await stranger.call(`${path}/recover`, { token: recovery })).status,
    ).toBe(200);
    expect((await alice.call(path)).data.me).toBe(null);
    expect((await stranger.call(path)).data.me).toBe(a.me);
    expect(
      (await alice.call(`${path}/recover`, { token: recovery })).status,
    ).toBe(400);
    expect(
      (await alice.call("/history")).data.games.some((g) => g.id === id),
    ).toBe(true);
    await act(host, "CANCEL_VOTE");
    await act(host, "SET_PLAYER", { playerId: b.me, eliminated: true });
    expect((await act(host, "FINISH_GAME")).data.phase).toBe("finished");
    expect(
      (await alice.call("/history")).data.games.find((g) => g.id === id)
        .survived,
    ).toBe(true);
    expect((await alice.call(`${path}/join`, {})).status).toBe(200);
    expect((await alice.call(path)).data.me).toBe(a.me);
    expect((await alice.call("/account/logout", {})).status).toBe(200);
    const signedOut = (await alice.call(path)).data as RoomView;
    expect(signedOut.me).toBeNull();
    expect(signedOut.session!.players.flatMap(p => p.cards).every(c => !c.title)).toBe(true);
  });
});
