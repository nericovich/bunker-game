import express, { NextFunction, Request, Response } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { roomServer } from '../rooms/server';
import type { GameSession } from '../types';
import { DEFAULT_THEME, isThemeId, ThemeId } from '../themes';
import type { Deck } from '../game/deck';
import {
  addPlayer,
  applyPerk,
  applyTimerAction,
  GameError,
  generateGameSession,
  isValidSession,
  newTimer,
  redactSession,
  removePlayer,
  setAllPlayerCards,
  setCardState,
  TimerAction,
  undoPerk,
} from '../game/engine';

export interface AppOptions {
  dataDir: string;
  // Без пароля вход ведущего отключён
  gmPassword?: string;
  decks: Record<ThemeId, Deck>;
  // Создавать демо-партию, если сохранённой ещё нет (удобно для первого запуска)
  seedDemoSession?: boolean;
}

const LOG = '[Bunker IT]';
const SSE_HEARTBEAT_MS = 25_000;
const LOGIN_FAILURES_PER_MINUTE = 20;

export function createApp({ dataDir, gmPassword, decks, seedDemoSession = true }: AppOptions) {
  const stateFile = path.join(dataDir, '.bunker_session.json');
  const settingsFile = path.join(dataDir, '.bunker_settings.json');

  // ---------- Хранение ----------

  function loadTheme(): ThemeId {
    try {
      if (fs.existsSync(settingsFile)) {
        const parsed = JSON.parse(fs.readFileSync(settingsFile, 'utf-8'));
        if (isThemeId(parsed?.theme)) return parsed.theme;
      }
    } catch (e) {
      console.error(LOG, 'Failed to read settings:', e);
    }
    return DEFAULT_THEME;
  }

  function loadSession(): GameSession | null {
    try {
      if (!fs.existsSync(stateFile)) {
        if (!seedDemoSession) return null;
        const demo = generateGameSession(decks[loadTheme()], loadTheme(), 6, 2);
        demo.players[0].cards[0].revealed = true;
        demo.players[1].cards[0].revealed = true;
        writeSession(demo);
        return demo;
      }
      const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf-8'));
      if (!parsed || parsed.cleared) return null;
      parsed.timer ??= newTimer();
      return parsed;
    } catch (e) {
      console.error(LOG, 'Failed to read saved session:', e);
      return null;
    }
  }

  function writeSession(session: GameSession | { cleared: true }) {
    fs.writeFileSync(stateFile, JSON.stringify(session, null, 2), 'utf-8');
  }

  // Партии, созданные до появления тем, играют IT-колодой
  function deckOf(session: GameSession | null): Deck {
    return isThemeId(session?.deckId) ? decks[session!.deckId!] : decks.it;
  }

  // ---------- Авторизация ведущего ----------

  // Токен выводится из пароля: переживает перезапуск сервера и становится недействительным при смене пароля
  const gmToken = gmPassword ? crypto.createHmac('sha256', gmPassword).update('bunker-gm-token-v1').digest('hex') : null;

  function sameSecret(a: string, b: string) {
    const ha = crypto.createHash('sha256').update(a).digest();
    const hb = crypto.createHash('sha256').update(b).digest();
    return crypto.timingSafeEqual(ha, hb);
  }

  function isGM(req: Request): boolean {
    if (!gmToken) return false;
    const header = req.get('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : typeof req.query.token === 'string' ? req.query.token : '';
    return token !== '' && sameSecret(token, gmToken);
  }

  function requireGM(req: Request, res: Response, next: NextFunction) {
    if (isGM(req)) return next();
    res.status(401).json({ error: 'Нужен вход ведущего' });
  }

  // Простой ограничитель подбора пароля: за туннелем у всех один IP, поэтому лимит общий
  let failedLogins: number[] = [];

  // ---------- Рассылка изменений (Server-Sent Events) ----------

  const clients = new Set<{ res: Response; gm: boolean }>();

  function payloadFor(gm: boolean, session: GameSession | null, theme: ThemeId) {
    return { session: session && !gm ? redactSession(session) : session, theme };
  }

  const toEvent = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;

  // Партия сериализуется один раз на вариант, а не на каждого подписчика
  function broadcast() {
    if (!clients.size) return;
    const session = loadSession();
    const theme = loadTheme();
    const forGM = toEvent(payloadFor(true, session, theme));
    const forPlayers = toEvent(payloadFor(false, session, theme));
    for (const client of clients) client.res.write(client.gm ? forGM : forPlayers);
  }

  function commit(session: GameSession) {
    writeSession(session);
    broadcast();
  }

  const heartbeat = setInterval(() => {
    for (const client of clients) client.res.write(': ping\n\n');
  }, SSE_HEARTBEAT_MS);
  heartbeat.unref();

  // Достаёт текущую партию или отвечает 404
  function withSession(res: Response): GameSession | null {
    const session = loadSession();
    if (!session) res.status(404).json({ error: 'Партия ещё не создана' });
    return session;
  }

  function handleError(res: Response, err: unknown, fallback: string) {
    if (err instanceof GameError) return res.status(400).json({ error: err.message });
    console.error(LOG, fallback, err);
    res.status(500).json({ error: fallback });
  }

  // ---------- Маршруты ----------

  const app = express();
  app.use(express.json({ limit: '1mb' }));
  const rooms = process.env.DATABASE_URL ? roomServer(decks, isGM, undefined, loadSession) : null;
  if (rooms) app.use('/api/play', rooms.router);
  else app.use('/api/play', (_req, res) => res.status(503).json({ error: 'Комнаты требуют PostgreSQL. Настройте DATABASE_URL и выполните npm run db:migrate.' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  app.post('/api/auth/gm', (req, res) => {
    if (!gmToken) {
      return res.status(503).json({ success: false, error: 'Пароль ведущего не настроен на сервере (BUNKER_GM_PASSWORD)' });
    }
    const now = Date.now();
    failedLogins = failedLogins.filter((t) => now - t < 60_000);
    if (failedLogins.length >= LOGIN_FAILURES_PER_MINUTE) {
      return res.status(429).json({ success: false, error: 'Слишком много попыток, подождите минуту' });
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (sameSecret(password, gmPassword!)) {
      return res.json({ success: true, token: gmToken });
    }
    failedLogins.push(now);
    res.status(401).json({ success: false, error: 'Неверный пароль ведущего' });
  });

  app.get('/api/auth/check', (req, res) => {
    res.status(isGM(req) ? 200 : 401).json({ gm: isGM(req) });
  });

  app.get('/api/session', (req, res) => {
    res.json(payloadFor(isGM(req), loadSession(), loadTheme()));
  });

  app.get('/api/events', (req, res) => {
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    const client = { res, gm: isGM(req) };
    clients.add(client);
    res.write(toEvent(payloadFor(client.gm, loadSession(), loadTheme())));
    req.on('close', () => clients.delete(client));
  });

  // Колода открыта всем: её показывает кнопка «Колода карт»
  app.get('/api/deck', (req, res) => {
    const deck = isThemeId(req.query.deck) ? decks[req.query.deck] : deckOf(loadSession());
    const categories = Object.keys(deck).map((name) => ({ name, count: deck[name].length }));
    res.json({ categories, totalCards: categories.reduce((sum, c) => sum + c.count, 0) });
  });

  app.get('/api/deck/all', (req, res) => {
    const deck = isThemeId(req.query.deck) ? decks[req.query.deck] : deckOf(loadSession());
    res.json({ deck });
  });

  // Всё ниже меняет игру — только для ведущего
  app.post('/api/settings/theme', requireGM, (req, res) => {
    const { theme } = req.body ?? {};
    if (!isThemeId(theme)) return res.status(400).json({ error: 'Неизвестное оформление' });
    try {
      fs.writeFileSync(settingsFile, JSON.stringify({ theme }, null, 2), 'utf-8');
      broadcast();
      res.json({ theme });
    } catch (err) {
      handleError(res, err, 'Не удалось сохранить оформление');
    }
  });

  app.post('/api/session/generate', requireGM, (req, res) => {
    try {
      const theme = loadTheme();
      const perks = Number(req.body?.perksPerPlayer);
      const session = generateGameSession(decks[theme], theme, Number(req.body?.playerCount) || 6, Number.isFinite(perks) ? perks : 2);
      commit(session);
      res.json({ session });
    } catch (err) {
      handleError(res, err, 'Ошибка генерации партии');
    }
  });

  app.post('/api/session/clear', requireGM, (_req, res) => {
    writeSession({ cleared: true });
    broadcast();
    res.json({ session: null });
  });

  // Правки ведущего целиком (имена, исключение, «в бункере», открытие категории)
  app.post('/api/session/update', requireGM, (req, res) => {
    const session = req.body?.session;
    const current = loadSession();
    if (!isValidSession(session)) {
      return res.status(400).json({ error: 'Некорректные данные партии' });
    }
    if (current && (session.deckId !== current.deckId || session.generation_id !== current.generation_id)) return res.status(400).json({ error: 'Колода и идентификатор партии закреплены при раздаче' });
    if (current?.deckId === 'halloween') {
      const before = current.players.flatMap(p => p.cards).filter(c => c.label.startsWith('Перк'));
      const after = session.players.flatMap(p => p.cards).filter(c => c.label.startsWith('Перк'));
      if (after.some(c => { const old = before.find(v => v.id === c.id); return c.perk_used !== old?.perk_used || JSON.stringify(c.applied) !== JSON.stringify(old?.applied); })) return res.status(400).json({ error: 'Применение перков в хэллоуинской партии отключено' });
    }
    commit(session);
    res.json({ session });
  });

  app.post('/api/session/toggle-card', requireGM, (req, res) => {
    const session = withSession(res);
    if (!session) return;
    const { cardId, revealed, perkUsed } = req.body ?? {};
    if (session.deckId === 'halloween' && typeof perkUsed === 'boolean') return res.status(400).json({ error: 'Применение перков отключено' });
    setCardState(session, cardId, revealed, perkUsed);
    commit(session);
    res.json({ session });
  });

  app.post('/api/session/player-cards-all', requireGM, (req, res) => {
    const session = withSession(res);
    if (!session) return;
    setAllPlayerCards(session, req.body?.playerId, !!req.body?.revealed);
    commit(session);
    res.json({ session });
  });

  app.post('/api/session/timer', requireGM, (req, res) => {
    const session = withSession(res);
    if (!session) return;
    try {
      const { action, ...payload } = req.body ?? {};
      applyTimerAction(session, action as TimerAction, payload, Date.now());
      commit(session);
      res.json({ session });
    } catch (err) {
      handleError(res, err, 'Ошибка таймера');
    }
  });

  app.post('/api/perks/apply', requireGM, (req, res) => {
    const session = withSession(res);
    if (!session) return;
    try {
      const actionLog = applyPerk(session, deckOf(session), req.body ?? {}, Date.now());
      commit(session);
      res.json({ session, actionLog });
    } catch (err) {
      handleError(res, err, 'Не удалось применить перк');
    }
  });

  app.post('/api/perks/undo', requireGM, (req, res) => {
    const session = withSession(res);
    if (!session) return;
    if (session.deckId === 'halloween') return res.status(400).json({ error: 'Применение перков отключено' });
    undoPerk(session, req.body?.perkId);
    commit(session);
    res.json({ session });
  });

  app.post('/api/players/add', requireGM, (req, res) => {
    const session = withSession(res);
    if (!session) return;
    try {
      const newPlayer = addPlayer(session, deckOf(session), req.body?.name);
      commit(session);
      res.json({ session, newPlayer });
    } catch (err) {
      handleError(res, err, 'Не удалось добавить игрока');
    }
  });

  app.post('/api/players/remove', requireGM, (req, res) => {
    const session = withSession(res);
    if (!session) return;
    removePlayer(session, req.body?.playerId);
    commit(session);
    res.json({ session });
  });

  // Ошибки разбора тела запроса — тоже JSON, а не HTML-страница Express
  app.use('/api', (err: any, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Некорректный JSON в запросе' });
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Слишком большой запрос' });
    console.error(LOG, 'Unhandled error:', err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  });

  function close() {
    clearInterval(heartbeat);
    if (rooms) void rooms.close();
    for (const client of clients) client.res.end();
    clients.clear();
  }

  // clientCount — для тестов и диагностики: сколько подписчиков SSE сейчас подключено
  return { app, close, clientCount: () => clients.size };
}
