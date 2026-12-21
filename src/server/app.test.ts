import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import christmasDeck from '../data/cardsChristmas.json';
import itDeck from '../data/cards.json';
import halloweenDeck from '../data/cardsHalloween.json';
import type { Deck } from '../game/deck';
import { generateGameSession } from '../game/engine';
import type { GameSession } from '../types';
import { createApp } from './app';

const PASSWORD = 'test-password';
const decks = { christmas: christmasDeck as Deck, it: itDeck as Deck, halloween: halloweenDeck as Deck };
const cleanups: Array<() => void> = [];

afterEach(() => {
  vi.restoreAllMocks();
  while (cleanups.length) cleanups.pop()!();
});

// null — сервер без пароля ведущего
async function start(gmPassword: string | null = PASSWORD) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bunker-test-'));
  const { app, close, clientCount } = createApp({ dataDir, gmPassword: gmPassword ?? undefined, decks, seedDemoSession: false });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  cleanups.push(() => {
    close();
    server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const post = (url: string, body: unknown = {}, token?: string) =>
    fetch(base + url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  const get = (url: string, token?: string) => fetch(base + url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const login = async () => (await (await post('/api/auth/gm', { password: PASSWORD })).json()).token as string;

  return { base, post, get, login, dataDir, clientCount };
}

// Читает события SSE по мере поступления
function openEvents(url: string) {
  const controller = new AbortController();
  cleanups.push(() => controller.abort());
  const queue: any[] = [];
  let wake: (() => void) | null = null;
  const ready = fetch(url, { signal: controller.signal }).then(async (res) => {
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return;
          buffer += decoder.decode(value, { stream: true });
          let idx;
          while ((idx = buffer.indexOf('\n\n')) >= 0) {
            const chunk = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            if (chunk.startsWith('data: ')) {
              queue.push(JSON.parse(chunk.slice(6)));
              wake?.();
            }
          }
        }
      } catch {
        // поток закрыт в конце теста
      }
    })();
    return res;
  });
  async function next(): Promise<any> {
    await ready;
    while (!queue.length) await new Promise<void>((resolve) => (wake = resolve));
    return queue.shift();
  }
  return { next };
}

describe('вход ведущего', () => {
  it('выдаёт токен только по верному паролю', async () => {
    const { post } = await start();
    expect((await post('/api/auth/gm', { password: 'wrong' })).status).toBe(401);
    const res = await post('/api/auth/gm', { password: PASSWORD });
    expect(res.status).toBe(200);
    expect((await res.json()).token).toMatch(/^[0-9a-f]{64}$/);
  });

  it('без настроенного пароля вход отключён', async () => {
    const { post } = await start(null);
    expect((await post('/api/auth/gm', { password: '' })).status).toBe(503);
    expect((await post('/api/session/generate', {})).status).toBe(401);
  });

  it('после 20 неудачных попыток за минуту отвечает 429', async () => {
    const { post } = await start();
    for (let i = 0; i < 20; i++) await post('/api/auth/gm', { password: `guess-${i}` });
    expect((await post('/api/auth/gm', { password: PASSWORD })).status).toBe(429);
  });

  it('/api/auth/check различает валидный и чужой токен', async () => {
    const { get, login } = await start();
    expect((await get('/api/auth/check', await login())).status).toBe(200);
    expect((await get('/api/auth/check', 'f'.repeat(64))).status).toBe(401);
  });
});

describe('изменения игры только для ведущего', () => {
  const mutations = [
    '/api/settings/theme',
    '/api/session/generate',
    '/api/session/clear',
    '/api/session/update',
    '/api/session/toggle-card',
    '/api/session/player-cards-all',
    '/api/session/timer',
    '/api/perks/apply',
    '/api/perks/undo',
    '/api/players/add',
    '/api/players/remove',
  ];

  it.each(mutations)('%s без токена → 401', async (url) => {
    const { post } = await start();
    expect((await post(url, { theme: 'halloween', session: { players: [], world: [] } })).status).toBe(401);
  });

  it('ведущий создаёт партию колодой выбранной темы и получает 400 на ошибочный перк', async () => {
    const { post, login } = await start();
    const token = await login();
    expect((await post('/api/settings/theme', { theme: 'halloween' }, token)).status).toBe(200);
    const { session } = await (await post('/api/session/generate', { playerCount: 5, perksPerPlayer: 1 }, token)).json();
    expect(session.deckId).toBe('halloween');
    expect(session.players).toHaveLength(5);

    // Ошибка в запросе — 400 с понятным текстом, а не 500
    const res = await post('/api/perks/apply', { perkId: 'nope' }, token);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('отключено');
  });
});

describe('что видят игроки', () => {
  it('игрок не получает содержимое закрытых карт, ведущий получает', async () => {
    const { post, get, login } = await start();
    const token = await login();
    const { session } = await (await post('/api/session/generate', { playerCount: 3, perksPerPlayer: 1 }, token)).json();
    const secret = session.players[1].cards[2].title;

    const playerView = await (await get('/api/session')).json();
    expect(JSON.stringify(playerView)).not.toContain(secret);
    expect(playerView.session.players[1].cards[2]).toMatchObject({ title: '', description: '', revealed: false });

    const gmView = await (await get('/api/session', token)).json();
    expect(gmView.session.players[1].cards[2].title).toBe(secret);
  });

  it('SSE остаётся публичным, даже если токен попал в URL', async () => {
    const { base, post, login } = await start();
    const token = await login();
    const player = openEvents(`${base}/api/events`);
    const gm = openEvents(`${base}/api/events?token=${token}`);
    expect(await player.next()).toEqual({ session: null, theme: 'christmas', roomsEnabled: false });
    await gm.next();

    const { session } = await (await post('/api/session/generate', { playerCount: 2, perksPerPlayer: 0 }, token)).json();
    const secret = session.players[0].cards[0].title;
    const forPlayer = await player.next();
    const forGM = await gm.next();
    expect(forPlayer.session.generation_id).toBe(session.generation_id);
    expect(JSON.stringify(forPlayer)).not.toContain(secret);
    expect(forGM).toEqual(forPlayer);

    await post('/api/settings/theme', { theme: 'halloween' }, token);
    expect((await player.next()).theme).toBe('halloween');
  });
});

describe('подписчики SSE', () => {
  it('отключившиеся клиенты удаляются из рассылки', async () => {
    const { base, clientCount } = await start();
    const controllers = Array.from({ length: 20 }, () => new AbortController());
    const responses = await Promise.all(controllers.map((c) => fetch(`${base}/api/events`, { signal: c.signal })));
    await Promise.all(responses.map((r) => r.body!.getReader().read()));
    expect(clientCount()).toBe(20);

    controllers.forEach((c) => c.abort());
    for (let i = 0; i < 50 && clientCount() > 0; i++) await new Promise((r) => setTimeout(r, 20));
    expect(clientCount()).toBe(0);
  });
});

describe('устойчивость к некорректным запросам', () => {
  it('битый JSON и слишком большое тело — JSON-ошибка, а не HTML-страница', async () => {
    const { base, login } = await start();
    const token = await login();
    const raw = (body: string) =>
      fetch(`${base}/api/players/add`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body });
    const bad = await raw('{oops');
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'Некорректный JSON в запросе' });
    const big = await raw(JSON.stringify({ name: 'x'.repeat(2_000_000) }));
    expect(big.status).toBe(413);
    expect((await big.json()).error).toBe('Слишком большой запрос');
  });

  it('поля не того типа не роняют сервер, длина имени ограничена', async () => {
    const { post, login } = await start();
    const token = await login();
    const { session } = await (await post('/api/session/generate', { playerCount: 6, perksPerPlayer: 5 }, token)).json();

    const added = await post('/api/players/add', { name: { evil: true } }, token);
    expect(added.status).toBe(200);
    expect((await added.json()).newPlayer.name).toBe('Игрок 7');
    const long = await (await post('/api/players/add', { name: 'Я'.repeat(500) }, token)).json();
    expect(long.newPlayer.name).toHaveLength(40);

    const perk = session.players.flatMap((p: any) => p.cards).find((c: any) => c.action === 'add_status');
    const applied = await post('/api/perks/apply', { perkId: perk.id, targetPlayerId: session.players[1].id, statusText: ['x'] }, token);
    expect(applied.status).toBe(200);
  });

  it('/api/session/update отклоняет партию, которая сломала бы следующие запросы', async () => {
    const { post, get, login } = await start();
    const token = await login();
    await post('/api/session/generate', { playerCount: 2 }, token);
    for (const session of [{ players: [{}], world: [] }, { players: 'x', world: [] }, { players: [], world: [null] }, null]) {
      expect((await post('/api/session/update', { session }, token)).status).toBe(400);
    }
    const { session } = await (await get('/api/session', token)).json();
    expect(session.players).toHaveLength(2);
  });
});

describe('управление партией по HTTP', () => {
  it('карты, игроки, таймер, отмена перка и очистка стола', async () => {
    const { post, get, login } = await start();
    const token = await login();
    const gm = async () => (await (await get('/api/session', token)).json()).session;
    expect((await post('/api/session/toggle-card', { cardId: 'x' }, token)).status).toBe(404); // партии ещё нет

    let s = (await (await post('/api/session/generate', { playerCount: 6, perksPerPlayer: 5 }, token)).json()).session;
    const [p1, p2] = s.players;

    await post('/api/session/toggle-card', { cardId: p1.cards[0].id, revealed: true }, token);
    await post('/api/session/toggle-card', { cardId: 'world_bunker', revealed: false }, token);
    s = await gm();
    expect(s.players[0].cards[0].revealed).toBe(true);
    expect(s.world[1].revealed).toBe(false);

    await post('/api/session/player-cards-all', { playerId: p2.id, revealed: true }, token);
    expect((await gm()).players[1].cards.every((c: any) => c.revealed)).toBe(true);

    await post('/api/session/timer', { action: 'set_time', initialSeconds: 90, startImmediately: true }, token);
    expect((await gm()).timer).toMatchObject({ initialSeconds: 90, isRunning: true });
    expect((await post('/api/session/timer', { action: 'boom' }, token)).status).toBe(400);

    const perk = s.players.flatMap((p: any) => p.cards).find((c: any) => c.action === 'add_status');
    await post('/api/perks/apply', { perkId: perk.id, targetPlayerId: p1.id, statusText: '🧪 тест' }, token);
    expect((await gm()).players[0].statuses).toContain('🧪 тест');
    await post('/api/perks/undo', { perkId: perk.id }, token);
    expect((await gm()).players[0].statuses).not.toContain('🧪 тест');

    await post('/api/players/remove', { playerId: p1.id }, token);
    expect((await gm()).players.map((p: any) => p.id)).not.toContain(p1.id);

    await post('/api/session/clear', {}, token);
    expect(await gm()).toBeNull();
    expect((await post('/api/players/add', {}, token)).status).toBe(404);
  });

  it('старая партия без deckId, таймера и действий перков загружается и играется IT-колодой', async () => {
    const { post, get, login, dataDir } = await start();
    const legacy = generateLegacySession();
    fs.writeFileSync(path.join(dataDir, '.bunker_session.json'), JSON.stringify(legacy));
    const token = await login();
    const { session } = await (await get('/api/session', token)).json();
    expect(session.timer).toBeTruthy();
    const perk = session.players[0].cards[1];
    const res = await post('/api/perks/apply', { perkId: perk.id, targetPlayerId: session.players[0].id }, token);
    expect(res.status).toBe(200);
    expect((await res.json()).actionLog).toContain('✨ Применён перк: Старый перк');
    const added = await (await post('/api/players/add', { name: 'Новый' }, token)).json();
    const itProfessions = new Set((itDeck as Deck)['Профессия'].map((c) => c.title));
    expect(itProfessions.has(added.newPlayer.cards[0].title)).toBe(true);
  });
});

// Партия в формате до появления тем: без deckId, timer и действий перков
function generateLegacySession() {
  return {
    generation_id: 161119,
    createdAt: '2026-09-08T19:01:15.642Z',
    playerCount: 1,
    perksPerPlayer: 1,
    world: [{ id: 'world_threat', label: '⚠️ Угроза', title: 'Старая угроза', description: '…', revealed: true, accent_color: '#f59e0b', label_color: '#fde047' }],
    players: [
      {
        id: 'player_1',
        name: 'Игрок 1',
        cards: [
          { id: 'p1_card1', label: 'Профессия', title: 'Старая профессия', description: '…', revealed: true },
          { id: 'p1_perk1', label: 'Перк 1', title: 'Старый перк', description: '…', revealed: true, perk_used: false },
        ],
        statuses: [],
      },
    ],
  };
}


describe('ограничение хэллоуинских перков', () => {
  it('закрывает применение, отмену, флаг использования и подмену колоды', async () => {
    const { post, login } = await start();
    const token = await login();
    await post('/api/settings/theme', { theme: 'halloween' }, token);
    const { session } = await (await post('/api/session/generate', { playerCount: 3, perksPerPlayer: 1 }, token)).json();
    const perk = session.players[0].cards.find(c => c.label.startsWith('Перк'));
    await post('/api/settings/theme', { theme: 'it' }, token);
    expect((await post('/api/perks/apply', { perkId: perk.id }, token)).status).toBe(400);
    expect((await post('/api/perks/undo', { perkId: perk.id }, token)).status).toBe(400);
    expect((await post('/api/session/toggle-card', { cardId: perk.id, perkUsed: true }, token)).status).toBe(400);
    const reveal = await post('/api/session/toggle-card', { cardId: perk.id, revealed: true }, token);
    expect(reveal.status).toBe(200);
    session.revision = (await reveal.json()).session.revision;
    session.deckId = 'it';
    expect((await post('/api/session/update', { session }, token)).status).toBe(400);
    session.deckId = 'halloween'; perk.perk_used = true;
    expect((await post('/api/session/update', { session }, token)).status).toBe(400);
  });
});

describe('сохранение и защита снимков', () => {
  it('выход отзывает только свой токен, в URL авторизации нет', async () => {
    const { post, get, login } = await start();
    const a = await login(), b = await login();
    expect(a).not.toBe(b);
    expect((await get('/api/auth/check?token=' + a)).status).toBe(401);
    expect((await post('/api/session/clear?token=' + a)).status).toBe(401);
    expect((await post('/api/auth/logout', {}, a)).status).toBe(200);
    expect((await get('/api/session', a)).status).toBe(401);
    expect((await post('/api/session/generate', {}, a)).status).toBe(401);
    expect((await get('/api/auth/check', b)).status).toBe(200);
    expect((await get('/api/session', b)).headers.get('cache-control')).toContain('no-store');
  });

  it('старая вкладка не затирает изменения и не воскрешает очищенную партию', async () => {
    const { post, get, login } = await start();
    const a = await login(), b = await login();
    const { session } = await (await post('/api/session/generate', {}, a)).json();
    const toggle = { cardId: session.players[0].cards[1].id, revealed: true, revision: session.revision };
    const fresh = (await (await post('/api/session/toggle-card', toggle, a)).json()).session;
    expect(fresh.revision).toBeGreaterThan(session.revision);
    session.players[0].name = 'Вторая вкладка';
    expect((await post('/api/session/update', { session }, b)).status).toBe(409);
    expect((await post('/api/session/update', { session: { ...fresh, revision: undefined } }, b)).status).toBe(409);
    expect((await post('/api/session/clear', { revision: session.revision }, b)).status).toBe(409);
    expect((await post('/api/session/generate', { revision: session.revision }, b)).status).toBe(409);
    expect((await (await get('/api/session', a)).json()).session).toEqual(fresh);
    await post('/api/session/clear', { revision: fresh.revision }, a);
    expect((await post('/api/session/update', { session: fresh }, b)).status).toBe(409);
    expect((await (await get('/api/session', a)).json()).session).toBeNull();
  });

  it('смена темы отзывает старую версию и не даёт молча перераздать другую колоду', async () => {
    const { post, get, login, base } = await start();
    const a = await login(), b = await login();
    const { session } = await (await post('/api/session/generate', {}, a)).json();
    const events = openEvents(base + '/api/events');
    const before = await events.next();
    const revision = session.revision;
    const changed = await (await post('/api/settings/theme', { theme: 'it', revision, expectedTheme: 'christmas' }, a)).json();
    expect(changed.session).toEqual({ ...session, revision: changed.session.revision });
    expect(changed.session.revision).toBeGreaterThan(revision);
    const after = await events.next();
    expect(after.theme).toBe('it');
    expect(after.session).toEqual({ ...before.session, revision: changed.session.revision });
    expect((await post('/api/session/generate', { revision, playerCount: 2 }, b)).status).toBe(409);
    expect((await post('/api/settings/theme', { revision, theme: 'halloween' }, b)).status).toBe(409);
    const fresh = await (await get('/api/session', b)).json();
    expect(fresh.session).toEqual(changed.session);
    expect(fresh.theme).toBe('it');
    const deal = await post('/api/session/generate', { revision: fresh.session.revision, expectedTheme: fresh.theme }, b);
    expect((await deal.json()).session.deckId).toBe('it');
  });

  it('проверяет выбор колоды между вкладками и на пустом столе', async () => {
    const { post, get, login } = await start();
    const a = await login(), b = await login();
    const old = { revision: null, expectedTheme: 'christmas' };
    expect((await post('/api/settings/theme', { ...old, theme: 'it' }, a)).status).toBe(200);
    expect((await post('/api/session/generate', old, b)).status).toBe(409);
    expect((await post('/api/settings/theme', { ...old, theme: 'halloween' }, b)).status).toBe(409);
    expect(await (await get('/api/session', b)).json()).toMatchObject({ session: null, theme: 'it' });
    const deal = await post('/api/session/generate', { revision: null, expectedTheme: 'it' }, b);
    expect((await deal.json()).session.deckId).toBe('it');
  });

  it('создаёт отсутствующий DATA_DIR, не теряет раздачу при перезапуске', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bunker-storage-'));
    cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
    const dataDir = path.join(root, 'new', 'data');
    async function boot() {
      const instance = createApp({ dataDir, gmPassword: PASSWORD, decks });
      const server = instance.app.listen(0, '127.0.0.1');
      await new Promise(resolve => server.once('listening', resolve));
      const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
      const close = () => {
        if (server.listening) { instance.close(); server.close(); }
      };
      cleanups.push(close);
      return { url, close };
    }
    const first = await boot();
    const login = await fetch(first.url + '/api/auth/gm', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }),
    });
    const { token } = await login.json();
    const response = await fetch(first.url + '/api/session/generate', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerCount: 2 }),
    });
    const { session } = await response.json();
    first.close();
    const next = await boot();
    const after = await (await fetch(next.url + '/api/session')).json();
    expect(after.session.playerCount).toBe(2);
    expect(after.session.revision).toBe(session.revision);
  });

  it('при сбое атомарной записи не подтверждает правку и сохраняет предыдущий файл', async () => {
    const { post, get, login, dataDir } = await start();
    const token = await login();
    const { session } = await (await post('/api/session/generate', { playerCount: 2 }, token)).json();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw new Error('disk full'); });
    for (const endpoint of ['session/clear', 'session/generate', 'settings/theme', 'players/add']) {
      expect((await post('/api/' + endpoint, { theme: 'it' }, token)).status).toBe(500);
    }
    expect((await (await get('/api/session', token)).json()).session).toEqual(session);
    expect(fs.readdirSync(dataDir)).toEqual(['.bunker_session.json']);
    fs.writeFileSync(path.join(dataDir, '.bunker_session.json'), '{corrupt');
    expect((await get('/api/session')).status).toBe(500);
    expect((await post('/api/session/generate', {}, token)).status).toBe(500);
    expect(fs.readFileSync(path.join(dataDir, '.bunker_session.json'), 'utf8')).toBe('{corrupt');
  });

  it('не перезаписывает неполный JSON и не сообщает об успехе, если каталог стал недоступен', async () => {
    const { post, get, login, dataDir } = await start();
    const token = await login();
    const file = path.join(dataDir, '.bunker_session.json');
    const partial = JSON.stringify({ players: [], world: [] });
    fs.writeFileSync(file, partial);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await get('/api/session')).status).toBe(500);
    expect((await post('/api/session/generate', { playerCount: 2 }, token)).status).toBe(500);
    expect(fs.readFileSync(file, 'utf8')).toBe(partial);
    fs.unlinkSync(file);
    fs.rmdirSync(dataDir);
    expect((await post('/api/session/generate', { playerCount: 2 }, token)).status).toBe(500);
  });

  it('восстанавливает действие новогоднего перка из старой раздачи без утечки на табло', async () => {
    const { post, get, login, dataDir } = await start();
    const token = await login();
    const { session } = await (await post('/api/session/generate', { playerCount: 6, perksPerPlayer: 5 }, token)).json();
    const perk = session.players.flatMap((p: any) => p.cards).find((c: any) => c.title === 'Куранты отстают');
    delete session.revision;
    delete perk.action;
    perk.effect = { actionType: 'add_timer' };
    fs.writeFileSync(path.join(dataDir, '.bunker_session.json'), JSON.stringify(session));
    const publicBoard = await (await get('/api/session')).json();
    expect(JSON.stringify(publicBoard)).not.toContain(perk.title);
    expect(JSON.stringify(publicBoard)).not.toContain('add_timer');
    const restored = (await (await get('/api/session', token)).json()).session;
    expect(restored.revision).toBe(0);
    expect(restored.players.flatMap((p: any) => p.cards).find((c: any) => c.id === perk.id).action).toBe('add_timer');
    const applied = await post('/api/perks/apply', { perkId: perk.id, revision: restored.revision }, token);
    expect(applied.status).toBe(200);
    expect((await applied.json()).session.timer).toMatchObject({ visible: true, remainingSeconds: 180 });
  });

  it('проверяет места при редактировании, попытке подмены числа игроков и удалении', async () => {
    const { post, get, login } = await start();
    const token = await login();
    const { session } = await (await post('/api/session/generate', { playerCount: 6 }, token)).json();
    session.players.slice(0, 3).forEach((p: any) => { p.inBunker = true; });
    const full = (await (await post('/api/session/update', { session }, token)).json()).session;
    const extra = structuredClone(full);
    extra.players[3].inBunker = true;
    extra.playerCount = 30;
    expect((await post('/api/session/update', { session: extra }, token)).status).toBe(400);
    expect((await post('/api/players/remove', { playerId: full.players[5].id }, token)).status).toBe(400);
    expect((await (await get('/api/session', token)).json()).session).toEqual(full);
  });

  it('Ctrl + Z возвращает исходную угрозу и не выдаёт историю игрокам', async () => {
    const { post, get, login, dataDir } = await start();
    const token = await login();
    // Фиксированная раздача гарантирует разных владельцев угрозы и Ctrl + Z.
    const session = generateGameSession(decks.it, 'it', 6, 5, () => 0);
    fs.writeFileSync(path.join(dataDir, '.bunker_session.json'), JSON.stringify(session));
    const cards = session.players.flatMap((p: any) => p.cards);
    const threat = cards.find((c: any) => c.action === 'reroll_threat');
    const cancel = cards.find((c: any) => c.title.startsWith('Ctrl + Z'));
    const original = session.world[2];
    await post('/api/session/toggle-card', { cardId: original.id, revealed: false }, token);
    const apply = (body: object) => post('/api/perks/apply', body, token);
    expect((await apply({ perkId: threat.id })).status).toBe(200);
    const visible = await (await get('/api/session')).json();
    expect(visible.session.perkHistory).toBeUndefined();
    expect(JSON.stringify(visible)).not.toContain(original.title);
    expect(visible.session.world[2].title).not.toBe(original.title);
    expect((await apply({ perkId: cancel.id })).status).toBe(400);
    const restored = (await (await apply({ perkId: cancel.id, usedPerkId: threat.id })).json()).session;
    expect(restored.world[2]).toEqual({ ...original, revealed: false });
    const updated = restored.players.flatMap((p: any) => p.cards);
    expect(updated.find((c: any) => c.id === threat.id).perk_used).toBe(false);
    expect(updated.find((c: any) => c.id === cancel.id).perk_used).toBe(true);
  });

  it('повторная выдача снятого статуса не делает прежний перк доступным для Ctrl + Z', async () => {
    const { post, get, login, dataDir } = await start();
    const token = await login();
    const session = generateGameSession(decks.it, 'it', 6, 5, () => 0);
    fs.writeFileSync(path.join(dataDir, '.bunker_session.json'), JSON.stringify(session));
    const cards = session.players.flatMap(p => p.cards);
    const strike = cards.find(c => c.title === 'Забастовка разработчиков')!;
    const second = cards.find(c => c.title === 'Парное программирование')!;
    const cancel = cards.find(c => c.title === 'Ctrl + Z (Отмена)')!;
    const apply = (data: object) => post('/api/perks/apply', data, token);
    const targetPlayerId = session.players[2].id;
    const played: GameSession = (await (await apply({ perkId: strike.id, targetPlayerId })).json()).session;
    played.players[2].statuses = [];
    expect((await post('/api/session/update', { session: played }, token)).status).toBe(200);
    const current = (await (await apply({ perkId: second.id, targetPlayerId, statusText: strike.status })).json()).session;
    expect((await apply({ perkId: cancel.id, usedPerkId: strike.id })).status).toBe(400);
    expect((await (await get('/api/session', token)).json()).session).toEqual(current);
    const view: GameSession = (await (await get('/api/session')).json()).session;
    const visible = view.players.flatMap(p => p.cards);
    expect(visible.find(c => c.id === strike.id)?.canUndo).toBe(false);
    expect(visible.find(c => c.id === second.id)?.canUndo).toBe(true);
    expect((await apply({ perkId: cancel.id, usedPerkId: second.id })).status).toBe(200);
  });
});
