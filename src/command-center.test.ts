import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlayerBoard } from './components/PlayerBoard';
import { HostPanel } from './components/HostPanel';
import { ThemeContext } from './themeContext';
import { THEMES, type ThemeId } from './themes';
import type { GameSession } from './types';
import type { Deck } from './game/deck';
import { generateGameSession, redactSession } from './game/engine';
import { command, projectRoom, roomFromSession } from './rooms/engine';
import itDeck from './data/cards.json';
import halloweenDeck from './data/cardsHalloween.json';
import christmasDeck from './data/cardsChristmas.json';

const decks: Record<ThemeId, Deck> = {
  it: itDeck as Deck,
  halloween: halloweenDeck as Deck,
  christmas: christmasDeck as Deck,
};

function fixture(deck: ThemeId, count: number): GameSession {
  const session = generateGameSession(decks[deck], deck, count, 1, () => 0.37);
  for (const [i, player] of session.players.entries()) {
    player.name = `QA_NAME_${i + 1}_END`;
    for (const [j, card] of player.cards.entries()) {
      card.title = j === 0 ? `QA_PUBLIC_TITLE_${i}_END` : `QA_SECRET_TITLE_${i}_${j}_END`;
      card.description = j === 0 ? `QA_PUBLIC_DESCRIPTION_${i}_END` : `QA_SECRET_DESCRIPTION_${i}_${j}_END`;
      card.revealed = j === 0;
    }
  }
  session.world.forEach((card, i) => {
    card.title = i === 0 ? 'QA_WORLD_PUBLIC_END' : `QA_WORLD_SECRET_${i}_END`;
    card.description = i === 0 ? 'QA_WORLD_PUBLIC_DESCRIPTION_END' : `QA_WORLD_SECRET_DESCRIPTION_${i}_END`;
    card.revealed = i === 0;
  });
  return session;
}

function renderBoard(session: GameSession, theme: ThemeId = session.deckId ?? 'it') {
  return renderToStaticMarkup(React.createElement(ThemeContext.Provider, {
    value: THEMES[theme],
  }, React.createElement(PlayerBoard, {
    deckId: session.deckId ?? 'it',
    world: session.world,
    players: session.players,
    timer: session.timer,
  })));
}

describe('Табло командного центра (SSR, без браузерных взаимодействий)', () => {
  it.each([2, 3, 12, 30])('публичное табло: %i игроков, фиксированная вместимость, нет закрытых данных', count => {
    const session = fixture('it', count);
    // Вручную заданный флаг старой партии не превращает игрока в досрочно
    // допущенного и не уменьшает вместимость на табло.
    session.players[0].inBunker = true;
    if (count > 2) session.players.at(-1)!.isEliminated = true;
    const before = structuredClone(session);
    // Намеренно передаём не только редактированное сервером представление,
    // но и полную синтетическую партию: проверяем защиту и на уровне рендера.
    const html = renderBoard(session);
    expect(html).toContain('Кому достанется место?');
    expect(html).toContain('QA_WORLD_PUBLIC_END');
    expect(html).not.toContain('QA_WORLD_SECRET_');
    expect(html).not.toContain('QA_SECRET_TITLE_');
    expect(html).not.toContain('QA_SECRET_DESCRIPTION_');
    for (let i = 0; i < count; i++) {
      expect(html).toContain(`QA_NAME_${i + 1}_END`);
      expect(html).toContain(`QA_PUBLIC_TITLE_${i}_END`);
    }
    expect(html.match(/data-testid="public-player"/g)).toHaveLength(count);
    expect(html).toMatch(new RegExp(`data-capacity="${Math.floor(count / 2)}"`));
    expect(html.match(/data-status="active"/g)).toHaveLength(count > 2 ? count - 1 : count);
    if (count > 2) expect(html.match(/data-status="eliminated"/g)).toHaveLength(1);
    expect(html).not.toMatch(/data-status="(?:admitted|in-bunker)"/);
    expect(session).toEqual(before);
    const redacted = renderBoard(redactSession(session));
    expect(redacted).not.toContain('QA_SECRET_');
    expect(redacted).not.toContain('QA_WORLD_SECRET_');
  });

  it.each(['it', 'halloween', 'christmas'] as const)('колода %s сохраняет публичную видимость', deck => {
    const session = fixture(deck, 5);
    const html = renderBoard(redactSession(session));
    expect(html).toContain('QA_PUBLIC_TITLE_0_END');
    expect(html).not.toContain('QA_SECRET_TITLE_');
    expect(html).toMatch(/data-capacity="2"/);
  });

  it('видимый таймер остаётся синхронным и доступным только для чтения', () => {
    const session = fixture('it', 3);
    session.timer = { initialSeconds: 120, remainingSeconds: 84, endsAt: null, isRunning: false, visible: true };
    const html = renderBoard(redactSession(session));
    expect(html).toContain('1:24');
    expect(html).toContain('Управление у ведущего');
    expect(html).not.toContain('Настроить кастомное время');
    expect(html).not.toContain('Добавить +30 секунд к таймеру');
    expect(html).not.toContain('title="Старт"');
  });

  it('при смене оформления колода текущей партии не скрывается', () => {
    const session = fixture('it', 5);
    const html = renderBoard(redactSession(session), 'christmas');
    expect(html).toContain('Текущая партия');
    expect(html).toContain(THEMES.it.name);
    expect(html).toContain('QA_PUBLIC_TITLE_0_END');
  });
});

describe('Пульт ведущего (SSR, без отправки команд)', () => {
  it('нет досрочного подтверждения места; скрытые карты доступны ведущему', () => {
    const session = fixture('it', 12);
    const post = vi.fn(async () => ({}));
    const show = () => renderToStaticMarkup(React.createElement(ThemeContext.Provider, {
      value: THEMES.it,
    }, React.createElement(HostPanel, {
      session, theme: 'it', onLogout: () => {}, onPost: post,
    })));
    const before = structuredClone(session);
    const html = show();
    expect(html).toContain('QA_NAME_1_END');
    expect(html).toContain('QA_SECRET_TITLE_0_1_END');
    expect(html).not.toContain('Отметить результат');
    expect(html).not.toContain('Финальный результат');
    expect(session).toEqual(before);
    for (const player of session.players.slice(6)) player.isEliminated = true;
    expect(show()).toContain('Отметить результат');
    expect(session.players.every(p => !p.inBunker)).toBe(true);
    expect(post).not.toHaveBeenCalled();
  });
});

describe('Приватные досье и фиксированные места в комнатах', () => {
  it.each(['it', 'halloween', 'christmas'] as const)('колода %s: только своё закрытое досье до финала', deck => {
    const session = fixture(deck, 5);
    const state = roomFromSession(session);
    const [owner, other] = session.players;
    const meta = { id: 'qa-room', code: 'QA00', revision: 1 };
    const view = (actor: string | null, host = false) => projectRoom(state, meta, actor, host);
    const snapshot = structuredClone(state);

    const playerView = view(owner.id);
    expect(playerView.session!.players[0].cards[1].title).toBe(owner.cards[1].title);
    expect(playerView.session!.players[1].cards[0].title).toBe(other.cards[0].title);
    expect(playerView.session!.players[1].cards[1].title).toBe('');
    expect(JSON.stringify(playerView)).not.toContain(other.cards[1].title);
    expect(JSON.stringify(view(null))).not.toContain('QA_SECRET_TITLE_');
    expect(JSON.stringify(view(null))).not.toContain('QA_WORLD_SECRET_');
    expect(view(null, true).session!.players[1].cards[1].title).toBe(other.cards[1].title);
    expect(state).toEqual(snapshot);

    const run = (type: string, extra: Record<string, unknown> = {}) =>
      command(state, null, true, { type, ...extra }, decks[deck], 1000);
    expect(state.capacity).toBe(2);
    expect(() => run('FINISH_GAME')).toThrow();
    expect(state.phase).toBe('reveal');
    expect(state.session!.players.every(p => !p.inBunker)).toBe(true);
    // Серверная команда оформления меняет только визуальную тему этой комнаты,
    // не содержимое колоды/разданных карт. Светлая/тёмная тема — другой слой.
    const otherTheme = deck === 'it' ? 'christmas' : 'it';
    run('THEME', { theme: otherTheme });
    expect(state.theme).toBe(otherTheme);
    expect(state.deckId).toBe(deck);
    expect(state.session!.deckId).toBe(deck);
    expect(state.session!.players.map(p => p.cards)).toEqual(snapshot.session!.players.map(p => p.cards));

    for (const player of state.session!.players.slice(2)) {
      run('SET_PLAYER', { playerId: player.id, eliminated: true });
    }
    expect(state.capacity).toBe(2);
    expect(state.session!.players.every(p => !p.inBunker)).toBe(true);
    run('FINISH_GAME');
    expect(state.phase).toBe('finished');
    expect(state.capacity).toBe(2);
    expect(state.session!.players.filter(p => p.inBunker).map(p => p.id)).toEqual([owner.id, other.id]);
    expect(JSON.stringify(view(null))).not.toContain('QA_SECRET_TITLE_');
  });
});

// Minimal fake browser: these tests exercise real local preference code,
// not React event dispatch, CSS rendering, cross-browser layout or networking.
function fakeBrowser(persisted?: string, light = false, denyStorage = false) {
  const values = new Map<string, string>([['bunker_theme', 'halloween']]);
  if (persisted !== undefined) values.set('bunker_appearance', persisted);
  const localStorage = {
    getItem: vi.fn((k: string) => {
      if (denyStorage) throw new Error('Storage disabled');
      return values.get(k) ?? null;
    }),
    setItem: vi.fn((k: string, value: string) => {
      if (denyStorage) throw new Error('Storage disabled');
      values.set(k, value);
    }),
    removeItem: vi.fn((k: string) => {
      if (denyStorage) throw new Error('Storage disabled');
      values.delete(k);
    }),
  };
  const doc = { documentElement: { dataset: { theme: 'halloween' } as Record<string, string> } };
  const media = {
    matches: light,
    media: '(prefers-color-scheme: light)',
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  };
  const win = {
    matchMedia: vi.fn(() => media),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    localStorage,
  };
  vi.stubGlobal('localStorage', localStorage);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', win);
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  return { values, localStorage, doc, media, win, fetch };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('Светлая/тёмная тема — локально, независимо от игровой колоды', () => {
  it('системный выбор при отсутствии сохранения, переключение сохраняет только внешний вид', async () => {
    const browser = fakeBrowser(undefined, true);
    const api = await import('./appearance');
    api.initializeAppearance();
    expect(api.getAppearance()).toBe('light');
    expect(browser.doc.documentElement.dataset.appearance).toBe('light');
    expect(browser.doc.documentElement.dataset.theme).toBe('halloween');
    expect(browser.values.get('bunker_theme')).toBe('halloween');

    api.toggleAppearance();
    expect(api.getAppearance()).toBe('dark');
    expect(browser.doc.documentElement.dataset.appearance).toBe('dark');
    expect(browser.values.get(api.APPEARANCE_STORAGE_KEY)).toBe('dark');
    expect(browser.values.get('bunker_theme')).toBe('halloween');
    expect(browser.doc.documentElement.dataset.theme).toBe('halloween');
    expect(browser.localStorage.setItem.mock.calls.every(([key]) => key === api.APPEARANCE_STORAGE_KEY)).toBe(true);
    expect(browser.fetch).not.toHaveBeenCalled();

    // Повторная инициализация не добавляет новый обработчик событий.
    const count = browser.win.addEventListener.mock.calls.length;
    api.initializeAppearance();
    expect(browser.win.addEventListener.mock.calls.length).toBe(count);
    expect(api.getAppearance()).toBe('dark');
  });

  it.each(['light', 'dark'] as const)('сохранённая тема %s имеет приоритет над системной', async saved => {
    const browser = fakeBrowser(saved, saved !== 'light');
    const api = await import('./appearance');
    api.initializeAppearance();
    expect(api.getAppearance()).toBe(saved);
    expect(browser.doc.documentElement.dataset.appearance).toBe(saved);
    expect(browser.values.get('bunker_theme')).toBe('halloween');
  });

  it('изменение системной темы следует системе до ручного выбора', async () => {
    const browser = fakeBrowser(undefined, false);
    const api = await import('./appearance');
    api.initializeAppearance();
    expect(api.getAppearance()).toBe('dark');
    const onMediaChange = browser.media.addEventListener.mock.calls.find(c => c[0] === 'change')?.[1] ??
      browser.media.addListener.mock.calls[0]?.[0];
    expect(typeof onMediaChange).toBe('function');
    browser.media.matches = true;
    onMediaChange({ matches: true });
    expect(api.getAppearance()).toBe('light');
    api.setAppearance('dark');
    browser.media.matches = false;
    onMediaChange({ matches: false });
    browser.media.matches = true;
    onMediaChange({ matches: true });
    expect(api.getAppearance()).toBe('dark');
    expect(browser.doc.documentElement.dataset.appearance).toBe('dark');
  });

  it('изменение в другой вкладке обновляет только локальную тему', async () => {
    const browser = fakeBrowser('dark', true);
    const api = await import('./appearance');
    api.initializeAppearance();
    const onStorage = browser.win.addEventListener.mock.calls.find(c => c[0] === 'storage')?.[1];
    expect(typeof onStorage).toBe('function');
    browser.values.set(api.APPEARANCE_STORAGE_KEY, 'light');
    onStorage({ key: api.APPEARANCE_STORAGE_KEY, newValue: 'light', storageArea: browser.localStorage });
    expect(api.getAppearance()).toBe('light');
    expect(browser.doc.documentElement.dataset.appearance).toBe('light');
    onStorage({ key: 'bunker_theme', newValue: 'christmas', storageArea: browser.localStorage });
    expect(api.getAppearance()).toBe('light');
    expect(browser.doc.documentElement.dataset.theme).toBe('halloween');
    expect(browser.fetch).not.toHaveBeenCalled();
  });

  it('ошибка localStorage не ломает переключатель', async () => {
    const browser = fakeBrowser(undefined, false, true);
    const api = await import('./appearance');
    expect(() => api.initializeAppearance()).not.toThrow();
    expect(api.getAppearance()).toBe('dark');
    expect(() => api.setAppearance('light')).not.toThrow();
    expect(api.getAppearance()).toBe('light');
    expect(browser.doc.documentElement.dataset.appearance).toBe('light');
    expect(browser.doc.documentElement.dataset.theme).toBe('halloween');
  });

  it('невалидное сохранение игнорируется', async () => {
    const browser = fakeBrowser('christmas', true);
    const api = await import('./appearance');
    api.initializeAppearance();
    expect(api.getAppearance()).toBe('light');
    expect(browser.doc.documentElement.dataset.appearance).toBe('light');
    expect(browser.doc.documentElement.dataset.theme).toBe('halloween');
  });
});
