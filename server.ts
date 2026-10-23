import express from 'express';
import path from 'path';
import itCardsDeck from './src/data/cards.json' with { type: 'json' };
import halloweenCardsDeck from './src/data/cardsHalloween.json' with { type: 'json' };
import { Deck, validateDeck } from './src/game/deck.ts';
import { ThemeId } from './src/themes.ts';
import { createApp } from './src/server/app.ts';

const PORT = Number(process.env.PORT) || 3000;
const dataDir = process.env.DATA_DIR || process.cwd();
const gmPassword = process.env.BUNKER_GM_PASSWORD || undefined;

const decks = {
  it: itCardsDeck as Deck,
  halloween: halloweenCardsDeck as Deck,
} satisfies Record<ThemeId, Deck>;

// Битая колода — ошибка сборки, а не повод раздавать кривые карты
for (const [id, deck] of Object.entries(decks)) {
  const errors = validateDeck(deck);
  if (errors.length) {
    console.error(`[Bunker IT] Колода «${id}» не прошла проверку:\n  ${errors.join('\n  ')}`);
    process.exit(1);
  }
}

if (!gmPassword) {
  console.warn('[Bunker IT] BUNKER_GM_PASSWORD не задан — вход ведущего отключён');
}

async function startServer() {
  const { app } = createApp({ dataDir, gmPassword, decks });

  if (process.env.NODE_ENV !== 'production') {
    // Vite нужен только в разработке, в продакшен-образ он не попадает
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true, host: '0.0.0.0', port: PORT },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Bunker IT] Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
