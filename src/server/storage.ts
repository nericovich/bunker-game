import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { GameSession } from '../types';
import { DEFAULT_THEME, isThemeId, type ThemeId } from '../themes';
import type { Deck } from '../game/deck';
import { generateGameSession, isValidSession, newTimer } from '../game/engine';
import { restoreLegacyVoteTargets } from '../game/votePerks';

function readJson(filename: string) {
  try {
    return JSON.parse(fs.readFileSync(filename, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    // Never treat unreadable or corrupted saves as a new game.
    throw error;
  }
}

function writeJson(filename: string, value: unknown) {
  // The temp file must be on the same filesystem as its destination.
  const tmp = `${filename}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600, flag: 'wx', flush: true });
    fs.renameSync(tmp, filename);
  } catch (error) {
    try { fs.unlinkSync(tmp); } catch { /* The file may never have been created. */ }
    throw error;
  }
}

export function createStore(dataDir: string, decks: Record<ThemeId, Deck>, seedDemo: boolean) {
  fs.mkdirSync(dataDir, { recursive: true });
  const stateFile = path.join(dataDir, '.bunker_session.json');
  const settingsFile = path.join(dataDir, '.bunker_settings.json');
  let lastRevision = 0;

  function loadSettings(): { theme: ThemeId; revision: number } {
    const settings = readJson(settingsFile);
    if (settings === undefined) return { theme: DEFAULT_THEME, revision: 0 };
    if (!isThemeId(settings?.theme) || (settings.revision != null && !Number.isSafeInteger(settings.revision))) {
      throw new Error('Некорректное сохранение оформления');
    }
    const revision = settings.revision ?? 0;
    lastRevision = Math.max(lastRevision, revision);
    return { theme: settings.theme, revision };
  }

  function loadTheme(): ThemeId {
    return loadSettings().theme;
  }

  // Смена темы меняет колоду следующей раздачи. Версия хранится вместе
  // с темой, чтобы при сбое не пришлось согласовывать запись двух файлов.
  function writeTheme(theme: ThemeId) {
    const revision = Math.max(Date.now(), lastRevision + 1);
    writeJson(settingsFile, { theme, revision });
    lastRevision = revision;
    return revision;
  }

  function deckOf(session: GameSession | null): Deck {
    // Saves from before themes existed always used IT cards.
    return decks[session ? session.deckId ?? 'it' : loadTheme()];
  }

  function writeSession(session: GameSession | null) {
    const revision = Math.max(Date.now(), lastRevision + 1);
    if (session) session.revision = revision;
    writeJson(stateFile, session ?? { cleared: true, revision });
    lastRevision = revision;
  }

  function loadSession(seed = seedDemo): GameSession | null {
    const settings = loadSettings();
    const saved = readJson(stateFile);
    if (saved === undefined) {
      if (!seed) return null;
      const { theme } = settings;
      const demo = generateGameSession(decks[theme], theme, 6, 2);
      demo.players[0].cards[0].revealed = true;
      demo.players[1].cards[0].revealed = true;
      writeSession(demo);
      return demo;
    }

    if (Number.isSafeInteger(saved?.revision)) lastRevision = Math.max(lastRevision, saved.revision);
    if (saved?.cleared === true) return null;
    if (!isValidSession(saved) || !Number.isSafeInteger(saved.generation_id) ||
        saved.playerCount !== saved.players.length || !saved.world.length ||
        (saved.revision != null && !Number.isSafeInteger(saved.revision)) ||
        (saved.deckId != null && !isThemeId(saved.deckId))) {
      throw new Error('Некорректное сохранение партии');
    }

    saved.timer ??= newTimer();
    const deck = deckOf(saved);
    for (const player of saved.players) {
      for (const card of player.cards) {
        if (!card.label.startsWith('Перк') || card.action) continue;
        // Early Christmas saves used nested effect objects. Recover actions by title
        // from the original deck, never from a replacement session posted by a tab.
        const original = deck.Перк.find(c => c.title === card.title);
        if (!original) continue;
        delete (card as { effect?: unknown }).effect;
        card.action = original.action;
        card.actionCategory = original.actionCategory;
        card.status = original.status;
      }
    }
    if (!saved.revision) restoreLegacyVoteTargets(saved);
    saved.revision = Math.max(saved.revision ?? 0, settings.revision);
    return saved;
  }

  return { loadSession, writeSession, loadTheme, writeTheme, deckOf };
}
