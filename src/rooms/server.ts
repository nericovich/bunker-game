import {
  Router,
  type Request,
  type Response,
  type NextFunction,
} from "express";
import { PrismaClient, Prisma } from "@prisma/client";
import {
  randomBytes,
  randomUUID,
  createHash,
  scrypt as scryptCallback,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { GameError, isValidSession } from "../game/engine";
import { DEFAULT_THEME, isThemeId, type ThemeId } from "../themes";
import type { GameSession } from "../types";
import type { Deck } from "../game/deck";
import { command, closeBallot, projectRoom } from "./engine";
import type { RoomState } from "./types";

const scrypt = promisify(scryptCallback);
class StaleRevision extends GameError {}
const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const secret = () => randomBytes(32).toString("hex");
const json = (value: unknown) => value as Prisma.InputJsonValue;
const cookieName = (roomId: string) => `bunker_room_${roomId}`;
const cookie = (req: Request, name: string) =>
  (req.headers.cookie ?? "")
    .split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(`${name}=`))
    ?.slice(name.length + 1) ?? "";
function setCookie(res: Response, name: string, value: string) {
  res.cookie(name, value, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.COOKIE_SECURE === "true",
    maxAge: 30 * 86400_000,
    path: "/",
  });
}
function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new GameError(message);
}

export function roomServer(
  decks: Record<ThemeId, Deck>,
  isGM: (req: Request) => boolean,
  db = new PrismaClient(),
  loadLegacy?: () => GameSession | null,
) {
  const router = Router();
  const clients = new Set<{
    roomId: string;
    res: Response;
    req: Request;
    playerId: string | null;
    host: boolean;
  }>();
  const attempts = new Map<string, { since: number; count: number }>();
  const route =
    (fn: (req: Request, res: Response) => Promise<unknown>) =>
    (req: Request, res: Response, next: NextFunction) => {
      fn(req, res).catch(next);
    };
  function requireGM(req: Request, res: Response, next: NextFunction) {
    if (isGM(req)) return next();
    res.status(401).json({ error: "Войдите как ведущий" });
  }
  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (
      req.method === "POST" &&
      (!req.body || typeof req.body !== "object" || Array.isArray(req.body))
    ) {
      return res.status(400).json({ error: "Ожидался объект команды" });
    }
    if (req.method !== "GET" && req.get("origin")) {
      try {
        if (new URL(req.get("origin")!).host !== req.get("host"))
          return res
            .status(403)
            .json({ error: "Недопустимый источник запроса" });
      } catch {
        return res.status(403).json({ error: "Недопустимый источник запроса" });
      }
    }
    next();
  });
  function rate(req: Request) {
    const key = req.ip ?? "unknown";
    const now = Date.now();
    for (const [ip, entry] of attempts)
      if (now - entry.since > 60_000) attempts.delete(ip);
    const entry = attempts.get(key) ?? { since: now, count: 0 };
    ensure(entry.count < 120, "Слишком много попыток. Подождите минуту");
    entry.count++;
    attempts.set(key, entry);
  }
  async function account(req: Request) {
    const access = await db.access.findUnique({
      where: { hash: hash(cookie(req, "bunker_account")) },
      include: { account: true },
    });
    return access && access.expiresAt.getTime() > Date.now()
      ? access.account
      : null;
  }
  async function actor(
    req: Request,
    roomId: string,
    tx: Prisma.TransactionClient = db,
  ) {
    const member = await tx.member.findUnique({
      where: { tokenHash: hash(cookie(req, cookieName(roomId))) },
    });
    return member?.roomId === roomId ? member : null;
  }
  async function lock(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT id FROM "Room" WHERE id = ${id} FOR UPDATE`;
    const room = await tx.room.findUnique({ where: { id } });
    ensure(room, "Комната не найдена");
    return room;
  }
  async function save(
    tx: Prisma.TransactionClient,
    room: { id: string; revision: number },
    state: RoomState,
    actorId: string,
    type: string,
  ) {
    const revision = room.revision + 1;
    await tx.room.update({
      where: { id: room.id },
      data: { state: json(state), revision },
    });
    await tx.roomEvent.create({
      data: { roomId: room.id, revision, actorId, type },
    });
  }
  async function expire(id: string) {
    return db.$transaction(async (tx) => {
      const room = await lock(tx, id);
      const state = room.state as unknown as RoomState;
      const ballot = state.ballots.at(-1);
      if (
        state.phase === "voting" &&
        ballot?.status === "open" &&
        ballot.endsAt <= Date.now()
      ) {
        closeBallot(state);
        await save(tx, room, state, "server", "CLOSE_VOTE");
        return true;
      }
      return false;
    });
  }
  async function view(req: Request, id: string, publicOnly = false) {
    const room = await db.room.findUnique({ where: { id } });
    ensure(room, "Комната не найдена");
    const member = publicOnly ? null : await actor(req, id);
    const state = room.state as unknown as RoomState;
    const me = state.seats.some((s) => s.id === member?.playerId)
      ? member!.playerId
      : null;
    const online = [
      ...new Set(
        [...clients]
          .filter((c) => c.roomId === id && c.playerId)
          .map((c) => c.playerId!),
      ),
    ];
    return projectRoom(state, room, me, !publicOnly && isGM(req), online);
  }
  async function broadcast(id: string) {
    for (const client of clients) {
      if (client.roomId !== id) continue;
      try {
        const projected = await view(
          client.req,
          id,
          client.req.query.public === "1",
        );
        client.playerId = projected.me;
        client.res.write(`data: ${JSON.stringify(projected)}\n\n`);
      } catch {
        client.res.end();
        clients.delete(client);
      }
    }
  }
  router.get(
    "/account",
    route(async (req, res) => {
      const user = await account(req);
      res.json({
        account: user
          ? { id: user.id, login: user.login, name: user.name }
          : null,
      });
    }),
  );
  router.post(
    "/account/:action",
    route(async (req, res) => {
      rate(req);
      if (req.params.action === "logout") {
        // Уходим и из связанных комнат на этом устройстве. Другие сессии и
        // гостевые места остаются действительными. История партий сохраняется.
        const accessHash = hash(cookie(req, "bunker_account"));
        const revoked = await db.$transaction(async (tx) => {
          const access = await tx.access.findUnique({ where: { hash: accessHash } });
          if (!access) return [];
          await tx.access.deleteMany({ where: { hash: accessHash } });
          const members = await tx.member.findMany({
            where: { accountId: access.accountId },
            select: { roomId: true, tokenHash: true },
          });
          const ids: string[] = [];
          for (const { roomId, tokenHash } of members) {
            if (hash(cookie(req, cookieName(roomId))) !== tokenHash) continue;
            await tx.member.updateMany({
              where: { roomId, tokenHash },
              data: { tokenHash: hash(secret()) },
            });
            ids.push(roomId);
          }
          return ids;
        });
        res.clearCookie("bunker_account", { path: "/" });
        for (const id of revoked) res.clearCookie(cookieName(id), { path: "/" });
        res.json({ ok: true });
        for (const id of revoked) await broadcast(id);
        return;
      }
      const login = String(req.body.login ?? "")
        .trim()
        .toLowerCase();
      const password = req.body.password;
      ensure(
        /^[a-z0-9_-]{3,32}$/.test(login),
        "Логин — 3–32 латинских символа, цифры, _ или -",
      );
      ensure(
        typeof password === "string" &&
          password.length >= 8 &&
          password.length <= 128,
        "Пароль — от 8 до 128 символов",
      );
      let user;
      if (req.params.action === "register") {
        const name = String(req.body.name ?? "")
          .trim()
          .slice(0, 40);
        ensure(name, "Введите имя");
        const salt = secret();
        const key = (await scrypt(password, salt, 64)) as Buffer;
        user = await db.account.create({
          data: { login, name, passwordHash: `${salt}:${key.toString("hex")}` },
        });
      } else {
        ensure(req.params.action === "login", "Неизвестное действие");
        user = await db.account.findUnique({ where: { login } });
        const [salt, stored] = user?.passwordHash.split(":") ?? [
          hash("missing"),
          "0".repeat(128),
        ];
        const key = (await scrypt(password, salt, 64)) as Buffer;
        ensure(
          user && timingSafeEqual(key, Buffer.from(stored, "hex")),
          "Неверный логин или пароль",
        );
      }
      const token = secret();
      await db.access.create({
        data: {
          hash: hash(token),
          accountId: user.id,
          expiresAt: new Date(Date.now() + 30 * 86400_000),
        },
      });
      setCookie(res, "bunker_account", token);
      res.json({
        account: { id: user.id, name: user.name, login: user.login },
      });
    }),
  );
  router.get(
    "/history",
    route(async (req, res) => {
      const user = await account(req);
      ensure(user, "Войдите в аккаунт");
      const memberships = await db.member.findMany({
        where: { accountId: user.id },
        include: { room: true },
        orderBy: { room: { createdAt: "desc" } },
        take: 100,
      });
      res.json({
        games: memberships.map(({ room, playerId }) => {
          const state = room.state as unknown as RoomState;
          return {
            id: room.id,
            code: room.code,
            createdAt: room.createdAt,
            phase: state.phase,
            deckId: state.deckId,
            survived: !!state.session?.players.find((p) => p.id === playerId)
              ?.inBunker,
          };
        }),
      });
    }),
  );
  router.get(
    "/rooms",
    requireGM,
    route(async (req, res) => {
      const rooms = await db.room.findMany({
        orderBy: { createdAt: "desc" },
        take: 100,
      });
      res.json({
        rooms: rooms.map((r) => ({
          id: r.id,
          code: r.code,
          phase: (r.state as unknown as RoomState).phase,
        })),
      });
    }),
  );
  router.post(
    "/rooms",
    requireGM,
    route(async (req, res) => {
      const deckId = req.body.deckId ?? DEFAULT_THEME;
      const perks = Number(req.body.perks ?? 2);
      const capacity = Number(req.body.capacity ?? 3);
      ensure(isThemeId(deckId), "Неизвестная колода");
      ensure(
        Number.isInteger(perks) && perks >= 0 && perks <= 5,
        "Число перков — от 0 до 5",
      );
      ensure(
        Number.isInteger(capacity) && capacity >= 1 && capacity <= 29,
        "Число мест — от 1 до 29",
      );
      const state: RoomState = {
        phase: "lobby",
        deckId,
        theme: deckId,
        perks,
        capacity,
        round: 0,
        seats: [],
        session: null,
        revealed: [],
        ballots: [],
        requests: [],
        effects: [],
      };
      const room = await db.room.create({
        data: {
          code: randomBytes(6).toString("hex").toUpperCase(),
          state: json(state),
        },
      });
      res.json({ id: room.id, code: room.code });
    }),
  );
  router.post(
    "/rooms/import",
    requireGM,
    route(async (req, res) => {
      const session = loadLegacy?.();
      ensure(
        session && isValidSession(session),
        "Нет сохранённой партии для переноса",
      );
      const id = `legacy-${session.generation_id}`;
      const existing = await db.room.findUnique({ where: { id } });
      if (existing) return res.json({ id });
      const deckId = session.deckId ?? "it";
      const state: RoomState = {
        phase: "reveal",
        deckId,
        theme: deckId,
        perks: session.perksPerPlayer,
        capacity: Math.max(1, Math.floor(session.players.length / 2)),
        round: 1,
        seats: session.players.map((p) => ({
          id: p.id,
          name: p.name,
          ready: true,
        })),
        session,
        revealed: [],
        ballots: [],
        requests: [],
        effects: [],
      };
      await db.room.create({
        data: {
          id,
          code: randomBytes(6).toString("hex").toUpperCase(),
          state: json(state),
          members: {
            create: state.seats.map((p) => ({
              playerId: p.id,
              tokenHash: hash(secret()),
            })),
          },
        },
      });
      res.json({ id });
    }),
  );
  router.get(
    "/rooms/by-code/:code",
    route(async (req, res) => {
      rate(req);
      const room = await db.room.findUnique({
        where: { code: String(req.params.code).trim().toUpperCase() },
      });
      ensure(room, "Комната не найдена");
      res.json({ id: room.id });
    }),
  );
  router.get(
    "/rooms/:id",
    route(async (req, res) => {
      if (await expire(String(req.params.id)))
        await broadcast(String(req.params.id));
      res.json(
        await view(req, String(req.params.id), req.query.public === "1"),
      );
    }),
  );
  router.post(
    "/rooms/:id/join",
    route(async (req, res) => {
      rate(req);
      const id = String(req.params.id);
      const user = await account(req);
      const token = secret();
      await db.$transaction(async (tx) => {
        const room = await lock(tx, id);
        const state = room.state as unknown as RoomState;
        const current = await actor(req, id, tx);
        const linked = user
          ? await tx.member.findFirst({
              where: { roomId: id, accountId: user.id },
            })
          : null;
        const existing = current ?? linked;
        if (existing && state.seats.some((s) => s.id === existing.playerId)) {
          ensure(
            !user || !existing.accountId || existing.accountId === user.id,
            "Это место связано с другим аккаунтом",
          );
          ensure(!linked || linked.id === existing.id, "У аккаунта уже есть место");
          await tx.member.update({
            where: { id: existing.id },
            data: {
              tokenHash: hash(token),
              accountId: user?.id ?? existing.accountId,
            },
          });
          return;
        }
        ensure(
          state.phase === "lobby" && state.seats.length < 30,
          "Вход в партию закрыт",
        );
        const name = String(req.body.name ?? user?.name ?? "")
          .trim()
          .slice(0, 40);
        ensure(name, "Введите имя");
        const playerId = randomUUID();
        state.seats.push({ id: playerId, name, ready: false });
        await tx.member.create({
          data: {
            roomId: id,
            playerId,
            tokenHash: hash(token),
            accountId: user?.id,
          },
        });
        await save(tx, room, state, playerId, "JOIN");
      });
      setCookie(res, cookieName(id), token);
      res.json({ ok: true });
      await broadcast(id);
    }),
  );
  router.post(
    "/rooms/:id/link-account",
    route(async (req, res) => {
      const user = await account(req);
      ensure(user, "Войдите в аккаунт");
      const id = String(req.params.id);
      await db.$transaction(async (tx) => {
        await lock(tx, id);
        const member = await actor(req, id, tx);
        ensure(
          member && (!member.accountId || member.accountId === user.id),
          "Место недоступно для привязки",
        );
        ensure(
          !(await tx.member.findFirst({
            where: { roomId: id, accountId: user.id, id: { not: member.id } },
          })),
          "Аккаунт уже связан с другим местом",
        );
        await tx.member.update({
          where: { id: member.id },
          data: { accountId: user.id },
        });
      });
      res.json({ ok: true });
    }),
  );
  router.post(
    "/rooms/:id/recovery",
    requireGM,
    route(async (req, res) => {
      const token = secret();
      const id = String(req.params.id);
      const member = await db.member.findUnique({
        where: {
          roomId_playerId: { roomId: id, playerId: String(req.body.playerId) },
        },
      });
      ensure(member, "Участник не найден");
      await db.member.update({
        where: { id: member.id },
        data: {
          recoveryHash: hash(token),
          recoveryExpiresAt: new Date(Date.now() + 15 * 60_000),
        },
      });
      res.json({ token });
    }),
  );
  router.post(
    "/rooms/:id/recover",
    route(async (req, res) => {
      rate(req);
      const id = String(req.params.id);
      const token = secret();
      await db.$transaction(async (tx) => {
        const room = await lock(tx, id);
        const member = await tx.member.findUnique({
          where: { recoveryHash: hash(String(req.body.token ?? "")) },
        });
        ensure(
          member &&
            member.roomId === id &&
            member.recoveryExpiresAt &&
            member.recoveryExpiresAt.getTime() > Date.now(),
          "Ссылка восстановления недействительна",
        );
        ensure(
          (room.state as unknown as RoomState).seats.some(
            (s) => s.id === member.playerId,
          ),
          "Игрок удалён из комнаты",
        );
        await tx.member.update({
          where: { id: member.id },
          data: {
            tokenHash: hash(token),
            recoveryHash: null,
            recoveryExpiresAt: null,
          },
        });
      });
      setCookie(res, cookieName(id), token);
      res.json({ ok: true });
      await broadcast(id);
    }),
  );
  router.post(
    "/rooms/:id/command",
    route(async (req, res) => {
      const id = String(req.params.id);
      // Закрытие по сроку сохраняется даже когда следующая команда отклонена.
      if (await expire(id)) await broadcast(id);
      await db.$transaction(async (tx) => {
        const room = await lock(tx, id);
        const state = room.state as unknown as RoomState;
        const member = await actor(req, id, tx);
        const host = isGM(req);
        ensure(
          host || (member && state.seats.some((p) => p.id === member.playerId)),
          "Войдите в комнату",
        );
        if (req.body.type !== "CAST_VOTE" && req.body.revision !== room.revision)
          throw new StaleRevision("Состояние обновилось. Проверьте стол и повторите действие.");
        command(
          state,
          member?.playerId ?? null,
          host,
          req.body,
          decks[state.deckId],
          Date.now(),
        );
        if (req.body.type === "CAST_VOTE") {
          const ballot = state.ballots.at(-1)!;
          await tx.vote.upsert({
            where: {
              roomId_ballotId_playerId: {
                roomId: id,
                ballotId: ballot.id,
                playerId: member!.playerId,
              },
            },
            create: {
              roomId: id,
              ballotId: ballot.id,
              playerId: member!.playerId,
              targetId: ballot.votes[member!.playerId],
            },
            update: {},
          });
        }
        await save(
          tx,
          room,
          state,
          host ? "host" : member!.playerId,
          String(req.body.type),
        );
      });
      res.json(await view(req, id));
      await broadcast(id);
    }),
  );
  router.get(
    "/rooms/:id/events",
    route(async (req, res) => {
      const id = String(req.params.id);
      const initial = await view(req, id, req.query.public === "1");
      res.set({
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      res.flushHeaders();
      const client = {
        roomId: id,
        res,
        req,
        playerId: initial.me,
        host: initial.host,
      };
      clients.add(client);
      req.on("close", () => {
        clients.delete(client);
        void broadcast(id);
      });
      await broadcast(id);
    }),
  );
  let ticking = false;
  const timer = setInterval(async () => {
    if (ticking) return;
    ticking = true;
    try {
      const rooms = await db.room.findMany({
        where: { state: { path: ["phase"], equals: "voting" } },
        select: { id: true },
      });
      for (const room of rooms)
        if (await expire(room.id)) await broadcast(room.id);
    } catch (error) {
      console.error("[Rooms] Timer:", error);
    } finally {
      ticking = false;
    }
  }, 1000);
  timer.unref();
  const heartbeat = setInterval(() => {
    for (const c of clients) c.res.write(": ping\n\n");
  }, 25_000);
  heartbeat.unref();
  router.use(
    (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
      if (res.headersSent) return res.end();
      if (err instanceof StaleRevision)
        return res.status(409).json({ error: err.message });
      if (err instanceof GameError)
        return res.status(400).json({ error: err.message });
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      )
        return res
          .status(409)
          .json({ error: "Такой логин или запись уже существует" });
      console.error("[Rooms]", err);
      res
        .status(500)
        .json({ error: "Не удалось сохранить действие. Попробуйте ещё раз" });
    },
  );
  return {
    router,
    async close() {
      clearInterval(timer);
      clearInterval(heartbeat);
      for (const c of clients) c.res.end();
      clients.clear();
      await db.$disconnect();
    },
  };
}
