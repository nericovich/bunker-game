import express, { NextFunction, Request, Response } from 'express';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { roomServer } from '../rooms/server';
import type { GameSession } from '../types';
import { isThemeId, type ThemeId } from '../themes';
import type { Deck } from '../game/deck';
import {
  addPlayer, applyPerk, applyTimerAction, GameError, generateGameSession,
  isValidSession, redactSession, removePlayer, setAllPlayerCards, setCardState, undoPerk,
} from '../game/engine';
import { createStore } from './storage';
import { checkCapacity, editBoard } from './edits';

export interface AppOptions {
  dataDir: string;
  gmPassword?: string;
  decks: Record<ThemeId, Deck>;
  seedDemoSession?: boolean;
  enableRooms?: boolean;
}

const TOKEN_LIFETIME = 12 * 60 * 60 * 1000;
const digest = (value: string) => createHash('sha256').update(value).digest();

export function createApp({ dataDir, gmPassword, decks, seedDemoSession = true, enableRooms = false }: AppOptions) {
  const { loadTheme, loadSession, writeSession, writeTheme, deckOf } = createStore(dataDir, decks, seedDemoSession);
  const app = express();
  app.disable('x-powered-by');
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  // A separate expiring token per login. Never accept credentials in URLs.
  const tokens = new Map<string, number>();
  const tokenOf = (req: Request) => /^Bearer ([a-f0-9]{64})$/.exec(req.get('authorization') ?? '')?.[1] ?? '';
  const isGM = (req: Request) => (tokens.get(tokenOf(req)) ?? 0) > Date.now();
  let failedLogins: number[] = [];

  app.post('/api/auth/gm', (req, res) => {
    if (!gmPassword?.trim()) {
      return res.status(503).json({ success: false, error: 'Пароль ведущего не настроен на сервере (BUNKER_GM_PASSWORD)' });
    }
    const now = Date.now();
    failedLogins = failedLogins.filter(t => now - t < 60_000);
    if (failedLogins.length >= 20) {
      return res.status(429).json({ success: false, error: 'Слишком много попыток, подождите минуту' });
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!timingSafeEqual(digest(password), digest(gmPassword))) {
      failedLogins.push(now);
      return res.status(401).json({ success: false, error: 'Неверный пароль ведущего' });
    }
    for (const [token, expires] of tokens) if (expires <= now) tokens.delete(token);
    const token = randomBytes(32).toString('hex');
    tokens.set(token, now + TOKEN_LIFETIME);
    res.json({ success: true, token });
  });

  app.get('/api/auth/check', (req, res) => {
    const gm = isGM(req);
    res.status(gm ? 200 : 401).json({ gm });
  });

  const rooms = enableRooms ? roomServer(decks, isGM, undefined, loadSession) : null;
  if (rooms) app.use('/api/play', rooms.router);
  else app.use('/api/play', (_req, res) => res.status(503).json({ error: 'Комнаты требуют PostgreSQL. Настройте DATABASE_URL и выполните npm run db:migrate.' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  function payload(session: GameSession | null, theme: ThemeId, gm = false) {
    return { session: session && !gm ? redactSession(session) : session, theme, roomsEnabled: !!rooms };
  }

  app.get('/api/session', (req, res) => {
    const gm = isGM(req);
    if (req.get('authorization') && !gm) return res.status(401).json({ error: 'Войдите как ведущий' });
    res.json(payload(loadSession(), loadTheme(), gm));
  });

  // EventSource only carries the public projection. Hosts fetch their full view
  // with an Authorization header after a change, including after reconnecting.
  const clients = new Set<Response>();
  const event = (session: GameSession | null, theme: ThemeId) =>
    `data: ${JSON.stringify(payload(session, theme))}\n\n`;
  const heartbeat = setInterval(() => {
    for (const client of clients) client.write(': ping\n\n');
  }, 25_000);
  heartbeat.unref();
  app.get('/api/events', (_req, res) => {
    const initial = event(loadSession(), loadTheme());
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'private, no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    clients.add(res);
    res.on('close', () => clients.delete(res));
    res.write(initial);
  });

  function broadcast(session: GameSession | null, theme: ThemeId) {
    if (!clients.size) return;
    const message = event(session, theme);
    for (const client of clients) {
      if (client.writableNeedDrain) client.end();
      else client.write(message);
    }
  }

  // A catalogue of possible cards is public. It contains no assignments or session IDs.
  const requestedDeck = (req: Request) => isThemeId(req.query.deck) ? decks[req.query.deck] : deckOf(loadSession());
  app.get('/api/deck', (req, res) => {
    const categories = Object.entries(requestedDeck(req)).map(([name, cards]) => ({ name, count: cards.length }));
    res.json({ categories, totalCards: categories.reduce((sum, c) => sum + c.count, 0) });
  });
  app.get('/api/deck/all', (req, res) => res.json({ deck: requestedDeck(req) }));

  // Every classic write below, including future routes, requires a live host token.
  app.use('/api', (req, res, next) => {
    if (req.method !== 'POST' || isGM(req)) return next();
    res.status(401).json({ error: 'Нужен вход ведущего' });
  });
  app.post('/api/auth/logout', (req, res) => {
    tokens.delete(tokenOf(req));
    res.json({ success: true });
  });

  // Synchronous read/compare/write on the single process serving this table.
  // Full-board edits must carry the exact snapshot revision, even after clearing.
  function conflict(res: Response) {
    return res.status(409).json({ error: 'Партия уже изменилась. Проверьте свежие данные и повторите действие.' });
  }
  app.use('/api', (req, res, next) => {
    if (req.method !== 'POST') return next();
    const current = loadSession(false);
    // На пустом столе нет версии партии, но другая вкладка уже могла выбрать другую колоду.
    if ((req.body?.revision !== undefined && req.body.revision !== (current?.revision ?? null)) ||
        (req.body?.expectedTheme !== undefined && req.body.expectedTheme !== loadTheme())) {
      return conflict(res);
    }
    res.locals.session = current;
    next();
  });

  function commit(session: GameSession | null, previousOccupancy?: number) {
    if (session) checkCapacity(session, previousOccupancy);
    const theme = loadTheme();
    writeSession(session);
    broadcast(session, theme);
  }

  app.post('/api/settings/theme', (req, res) => {
    const theme = req.body?.theme;
    if (!isThemeId(theme)) throw new GameError('Неизвестное оформление');
    const session: GameSession | null = res.locals.session;
    const revision = writeTheme(theme);
    if (session) session.revision = revision;
    broadcast(session, theme);
    res.json({ session, theme });
  });

  app.post('/api/session/generate', (req, res) => {
    const theme = loadTheme();
    const perks = Number(req.body?.perksPerPlayer);
    const session = generateGameSession(decks[theme], theme, Number(req.body?.playerCount) || 6, Number.isFinite(perks) ? perks : 2);
    commit(session);
    res.json({ session });
  });

  app.post('/api/session/clear', (_req, res) => {
    commit(null);
    res.json({ session: null });
  });

  app.post('/api/session/update', (req, res) => {
    const session: GameSession | null = res.locals.session;
    const incoming = req.body?.session;
    if (!isValidSession(incoming)) throw new GameError('Некорректные данные партии');
    if (!session || incoming.revision !== session.revision || incoming.generation_id !== session.generation_id) {
      return conflict(res);
    }
    const previousOccupancy = session.players.filter(p => p.inBunker).length;
    editBoard(session, incoming);
    commit(session, previousOccupancy);
    res.json({ session });
  });

  function action(url: string, run: (session: GameSession, input: Request['body']) => object | void) {
    app.post('/api/' + url, (req, res) => {
      const session: GameSession | null = res.locals.session;
      if (!session) return res.status(404).json({ error: 'Партия ещё не создана' });
      const result = run(session, req.body ?? {});
      commit(session);
      res.json({ session, ...result });
    });
  }

  action('session/toggle-card', (session, { cardId, revealed, perkUsed }) => {
    if (typeof revealed !== 'boolean' || perkUsed !== undefined) throw new GameError('Для перков используйте отдельное действие');
    setCardState(session, cardId, revealed);
  });
  action('session/player-cards-all', (session, { playerId, revealed }) => {
    if (typeof revealed !== 'boolean') throw new GameError('Не указана видимость карт');
    setAllPlayerCards(session, playerId, revealed);
  });
  action('session/timer', (session, { action, ...input }) => applyTimerAction(session, action, input, Date.now()));
  action('perks/apply', (session, input) => ({
    actionLog: applyPerk(session, deckOf(session), input, Date.now()),
  }));
  action('perks/undo', (session, { perkId }) => undoPerk(session, perkId));
  action('players/add', (session, { name }) => ({ newPlayer: addPlayer(session, deckOf(session), name) }));
  action('players/remove', (session, { playerId }) => {
    if (session.players.length <= 2) throw new GameError('За столом должно остаться хотя бы два игрока');
    removePlayer(session, playerId);
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Нет такого маршрута' }));
  app.use('/api', (err: any, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    if (err instanceof GameError) return res.status(400).json({ error: err.message });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Некорректный JSON в запросе' });
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Слишком большой запрос' });
    console.error('[Bunker] API error:', err);
    res.status(500).json({ error: 'Ошибка сервера. Проверьте доступ к хранилищу партии.' });
  });

  function close() {
    clearInterval(heartbeat);
    if (rooms) void rooms.close();
    for (const client of clients) client.end();
    clients.clear();
    tokens.clear();
  }

  return { app, close, clientCount: () => clients.size };
}
