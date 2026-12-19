import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { isPerkApplicable, type GameSession, type Player } from '../src/types';
import type { Deck } from '../src/game/deck';
import { getPerkConfig } from '../src/utils/perkRules';
import christmas from '../src/data/cardsChristmas.json' with { type: 'json' };
import halloween from '../src/data/cardsHalloween.json' with { type: 'json' };
import it from '../src/data/cards.json' with { type: 'json' };
import legacy from './fixtures/legacy-session.json' with { type: 'json' };

let dataDir: string;
let baseUrl: string;
let server: ChildProcess;
let token = '';
const password = 'local-test-only';

before(async () => {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const address = socket.address();
  assert.ok(address && typeof address === 'object');
  socket.close();
  await once(socket, 'close');

  dataDir = await mkdtemp(join(tmpdir(), 'bunker-test-'));
  baseUrl = `http://127.0.0.1:${address.port}/api`;
  server = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    env: { ...process.env, NODE_ENV: 'production', DATABASE_URL: '', HOST: '127.0.0.1', BUNKER_GM_PASSWORD: password, DATA_DIR: dataDir, PORT: String(address.port) },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  for (let i = 0; i < 100; i++) {
    assert.equal(server.exitCode, null, 'Сервер завершился при запуске');
    const health = await fetch(`${baseUrl}/health`).catch(() => null);
    if (health?.ok) {
      token = (await api('/auth/gm', { password })).token;
      return;
    }
    await delay(50);
  }
  assert.fail('Тестовый сервер не запустился');
});

beforeEach(async () => {
  for (const file of ['.bunker_session.json', '.bunker_settings.json']) {
    await rm(join(dataDir, file), { force: true });
  }
});

after(async () => {
  if (server?.kill()) await once(server, 'exit');
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

async function api(path: string, body?: object) {
  const response = await fetch(baseUrl + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 200, path);
  return response.json();
}

const traits = ['Профессия', 'Биология', 'Здоровье', 'Хобби', 'Багаж', 'Факт'];
const world = ['Апокалипсис', 'Бункер', 'Угроза'];

function checkDeal(session: GameSession, players: number, perks: number, deck: Deck) {
  assert.equal(session.playerCount, players);
  assert.equal(session.players.length, players);
  assert.equal(session.perksPerPlayer, perks);
  assert.equal(session.world.length, world.length);
  for (const category of world) {
    assert.ok(session.world.some(card => deck[category].some(c => c.title === card.title)), category);
  }
  for (const player of session.players) {
    assert.equal(player.cards.length, traits.length + perks);
    assert.equal(new Set(player.cards.map(c => c.title)).size, player.cards.length, player.name);
    assert.equal(player.cards.filter(c => c.label.startsWith('Перк')).length, perks);
    for (const card of player.cards) {
      const category = card.label.startsWith('Перк') ? 'Перк' : card.label;
      const original = deck[category].find(c => c.title === card.title);
      assert.ok(original, card.title);
      assert.equal(card.description, original.description, card.title);
      assert.equal(card.action, original.action, card.title);
      assert.equal(card.actionCategory, original.actionCategory, card.title);
      assert.equal(card.status, original.status, card.title);
    }
  }
  for (const trait of traits) {
    const titles = session.players.map(p => p.cards.find(c => c.label === trait)?.title);
    assert.ok(titles.every(Boolean), trait);
    assert.equal(new Set(titles).size, players, trait);
  }
}

test('Новая установка открывает новогоднюю партию и 10 категорий по 30 карт', async () => {
  const { session, theme } = await api('/session');
  assert.equal(theme, 'christmas');
  assert.equal(session.deckId, 'christmas');
  const { deck } = await api('/deck/all');
  assert.deepEqual(deck, christmas as Deck);
  assert.deepEqual(Object.keys(deck).sort(), [...traits, ...world, 'Перк'].sort());
  for (const [category, cards] of Object.entries(christmas)) {
    assert.equal(cards.length, 30, category);
    assert.equal(new Set(cards.map(c => c.title)).size, 30, category);
    assert.ok(cards.every(c => c.category === category && c.title.trim() && c.description.trim()), category);
  }
});

for (const [playerCount, perksPerPlayer] of [[2, 0], [30, 5]]) {
  test(`Раздача и сохранение партии при ${playerCount} игроках и ${perksPerPlayer} перках`, async () => {
    const { session } = await api('/session/generate', { playerCount, perksPerPlayer });
    assert.equal(session.deckId, 'christmas');
    checkDeal(session, playerCount, perksPerPlayer, christmas as Deck);
    session.players[0].name = 'Снеговик';
    const updated = (await api('/session/update', { session })).session;
    assert.ok(updated.revision > session.revision);
    assert.deepEqual((await api('/session')).session, { ...session, revision: updated.revision });
  });
}

test('Когда вся колода на руках, замена даёт две разные карты без дублей', async () => {
  const { session }: { session: GameSession } = await api('/session/generate', { playerCount: 30, perksPerPlayer: 5 });
  const perk = session.players.flatMap(p => p.cards).find(c => c.action === 'reroll_target_card')!;
  const { actionType, category } = getPerkConfig(perk);
  const { session: updated }: { session: GameSession } = await api('/perks/apply', {
    perkId: perk.id, action: actionType, category, targetPlayerId: session.players[0].id,
  });
  const trait = (p: Player) => p.cards.find(c => c.label === category)!;
  assert.notEqual(trait(updated.players[0]).title, trait(session.players[0]).title);
  assert.equal(updated.players.filter(p => trait(p).revealed).length, 2);
  checkDeal(updated, 30, 5, christmas as Deck);
});

test('Смена темы сохраняет колоду партии, включая нового игрока, до очистки стола', async () => {
  await api('/session/generate', { playerCount: 6, perksPerPlayer: 5 });
  await api('/settings/theme', { theme: 'halloween' });
  const { session } = await api('/players/add', { name: 'Снегурочка' });
  assert.equal(session.deckId, 'christmas');
  assert.equal(session.players.at(-1).name, 'Снегурочка');
  checkDeal(session, 7, 5, christmas as Deck);
  assert.deepEqual((await api('/deck/all')).deck, christmas as Deck);
  await api('/session/clear', {});
  assert.deepEqual(await api('/session'), { session: null, theme: 'halloween', roomsEnabled: false });
  assert.deepEqual((await api('/deck/all')).deck, halloween);
  await api('/settings/theme', { theme: 'christmas' });
  assert.deepEqual((await api('/deck/all')).deck, christmas as Deck);
});

test('Сохранённая партия без deckId продолжает использовать IT-карты', async () => {
  assert.ok(!('deckId' in legacy));
  await copyFile('tests/fixtures/legacy-session.json', join(dataDir, '.bunker_session.json'));
  const old = (await api('/session')).session;
  assert.deepEqual(old.players.map((p: Player) => p.cards.map(c => c.title)), legacy.players.map(p => p.cards.map(c => c.title)));
  assert.deepEqual((await api('/deck/all')).deck, it as Deck);
  const { session } = await api('/players/add', { name: 'Тестировщик' });
  checkDeal(session, legacy.playerCount + 1, legacy.perksPerPlayer, it as Deck);
});

test('Все 30 новогодних перков работают на раздаче из шести рук', async t => {
  for (const effect of (christmas as Deck).Перк) {
    const { title } = effect;
    await t.test(title, async () => {
      const { session }: { session: GameSession } = await api('/session/generate', { playerCount: 6, perksPerPlayer: 5 });
      const perks = session.players.flatMap(p => p.cards.filter(c => c.label.startsWith('Перк')));
      assert.equal(new Set(perks.map(c => c.title)).size, 30);
      const perk = perks.find(c => c.title === title);
      assert.ok(perk && isPerkApplicable(perk));
      const config = getPerkConfig(perk);
      const { actionType, category, defaultStatus } = config;
      assert.equal(actionType, effect.action);
      assert.equal(category, effect.actionCategory);

      // Каждый эффект проверяем на исходной раздаче, независимо от порядка карт.
      const original = structuredClone(session);
      const [target, second] = original.players.filter(p => !p.cards.some(c => c.id === perk.id));
      if (actionType === 'revive_player') {
        target.isEliminated = true;
        await api('/session/update', { session: original });
      }
      const cardId = actionType === 'reveal_card' ? target.cards.at(-1)!.id : undefined;
      const { session: result }: { session: GameSession } = await api('/perks/apply', {
        perkId: perk.id, action: actionType, category, cardId,
        targetPlayerId: config.requiresTarget || config.requiresEliminatedTarget ? target.id : undefined,
        secondPlayerId: config.requiresSecondTarget ? second.id : undefined,
        statusText: actionType === 'add_status' ? defaultStatus : undefined,
      });
      assert.ok(result.players.some(p => p.cards.some(c => c.id === perk.id && c.perk_used)));
      const updated = result.players.find(p => p.id === target.id)!;
      const trait = (player: Player) => player.cards.find(c => c.label === category)!;
      switch (actionType) {
        case 'swap_cards': {
          const other = result.players.find(p => p.id === second.id)!;
          assert.equal(trait(updated).title, trait(second).title);
          assert.equal(trait(other).title, trait(target).title);
          assert.ok(trait(updated).revealed && trait(other).revealed);
          break;
        }
        case 'reroll_target_card':
          assert.notEqual(trait(updated).title, trait(target).title);
          assert.ok(trait(updated).revealed);
          break;
        case 'reroll_all_category':
          assert.ok(result.players.every((p, i) => trait(p).revealed && trait(p).title !== trait(original.players[i]).title));
          break;
        case 'reroll_threat': {
          const threat = (s: GameSession) => s.world.find(c => c.id === 'world_threat')!;
          assert.notEqual(threat(result).title, threat(original).title);
          assert.ok(threat(result).revealed);
          break;
        }
        case 'revive_player':
          assert.equal(updated.isEliminated, false);
          break;
        case 'reveal_card':
          assert.deepEqual(updated.cards.filter(c => c.revealed).map(c => c.id), [cardId]);
          break;
        case 'add_timer':
          assert.equal(result.timer!.visible, true);
          assert.equal(result.timer!.remainingSeconds, original.timer!.remainingSeconds! + 120);
          break;
        case 'add_status':
          assert.equal(defaultStatus, effect.status);
          assert.ok(updated.statuses?.includes(defaultStatus!));
          break;
        default:
          assert.fail(`Неизвестный эффект: ${actionType}`);
      }
      checkDeal(result, 6, 5, christmas as Deck);
    });
  }
});
