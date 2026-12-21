import { once } from 'node:events';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import legacy from '../../tests/fixtures/legacy-session.json';
import christmas from '../data/cardsChristmas.json';
import halloween from '../data/cardsHalloween.json';
import itDeck from '../data/cards.json';
import type { Deck } from '../game/deck';
import { MAX_NAME_LENGTH } from '../game/engine';
import type { GameSession } from '../types';
import { createApp } from './app';

async function openTable(saved: GameSession) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bunker-legacy-'));
  fs.writeFileSync(path.join(dataDir, '.bunker_session.json'), JSON.stringify(saved));
  const gmPassword = 'test-only';
  const { app, close } = createApp({
    dataDir, gmPassword, decks: { christmas: christmas as Deck, halloween: halloween as Deck, it: itDeck as Deck },
  });
  const server = app.listen(0, '127.0.0.1');
  onTestFinished(() => {
    close();
    server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const headers = new Headers({ 'Content-Type': 'application/json' });
  const post = (url: string, body: object) => fetch(base + url, { method: 'POST', headers, body: JSON.stringify(body) });
  const { token } = await (await post('/auth/gm', { password: gmPassword })).json();
  headers.set('Authorization', 'Bearer ' + token);
  async function read(): Promise<GameSession> {
    const response = await fetch(base + '/session', { headers });
    expect(response.status).toBe(200);
    return (await response.json()).session;
  }
  async function update(session: GameSession, status = 200) {
    const response = await post('/session/update', { session, revision: session.revision });
    expect(response.status).toBe(status);
    return read();
  }
  return { read, update };
}

it('сохраняет старое длинное имя при правках стола и ограничивает только новые имена', async () => {
  const saved = structuredClone(legacy);
  const longName = 'Я'.repeat(MAX_NAME_LENGTH + 1);
  saved.players[0].name = longName;
  const { read, update } = await openTable(saved);
  let session = await read();
  expect(session.players[0].name).toBe(longName);
  session.players[1].name = 'Алиса';
  session = await update(session);
  expect(session.players[0].name).toBe(longName);
  expect(session.players[1].name).toBe('Алиса');
  session.players[0].name = longName + '!';
  session = await update(session, 400);
  expect(session.players[0].name).toBe(longName);
  session.players[0].name = 'Борис';
  session = await update(session);
  expect(session.players[0].name).toBe('Борис');
  expect(session.generation_id).toBe(saved.generation_id);
});

it('разрешает по одному освободить лишние места старой партии, запрещая повторное переполнение', async () => {
  const saved = structuredClone(legacy);
  for (const player of saved.players) player.inBunker = true;
  const { read, update } = await openTable(saved);
  const occupied = (s: GameSession) => s.players.filter(p => p.inBunker).length;
  let session = await read();
  expect(occupied(session)).toBe(4);
  session.players[0].inBunker = false;
  session = await update(session);
  expect(occupied(session)).toBe(3);
  session.players[0].inBunker = true;
  session = await update(session, 400);
  expect(occupied(session)).toBe(3);
  session.players[1].inBunker = false;
  session = await update(session);
  expect(occupied(session)).toBe(2);
  session.players[0].inBunker = true;
  session = await update(session, 400);
  expect(occupied(session)).toBe(2);
});
