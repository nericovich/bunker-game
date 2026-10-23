import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { Deck } from '../src/game/deck';
import { readDeckFromXlsx } from './read-deck-xlsx';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) => path.join(here, 'fixtures', name);

describe('импорт колоды из xlsx', () => {
  it('читает колонки действий, пропускает пустые строки и сообщает о неизвестном действии', async () => {
    const { deck, notes } = await readDeckFromXlsx(fixture('deck-with-actions.xlsx'));
    expect(Object.keys(deck)).toEqual(['Апокалипсис', 'Профессия', 'Перк']);
    expect(deck['Перк']).toEqual([
      { category: 'Перк', title: 'Телекинез', description: 'Двигает предметы.', action: 'swap_cards', actionCategory: 'Багаж' },
      { category: 'Перк', title: 'Полиглот', description: 'Читает всё.', action: 'add_status', status: '📜 Полиглот' },
      { category: 'Перк', title: 'Странный', description: 'Неизвестное действие.', action: 'fly_away' },
    ]);
    expect(notes.join()).toMatch(/неизвестное действие «fly_away»/);
  });

  it('без колонки «Действие» берёт действия перков из прежней колоды', async () => {
    const previous: Deck = {
      'Перк': [{ category: 'Перк', title: 'Телекинез', description: 'старое', action: 'swap_cards', actionCategory: 'Багаж' }],
    };
    const { deck, notes } = await readDeckFromXlsx(fixture('deck-without-actions.xlsx'), previous);
    expect(deck['Перк'][0]).toMatchObject({ title: 'Телекинез', description: 'Двигает предметы.', action: 'swap_cards', actionCategory: 'Багаж' });
    expect(deck['Перк'][1]).toEqual({ category: 'Перк', title: 'Полиглот', description: 'Читает всё.', action: 'add_status' });
    expect(notes.join()).toMatch(/действия 1 перков взяты из текущего JSON/);
  });

  // Исходные таблицы лежат в корне репозитория и в Docker-сборку не попадают
  const sources = [
    ['Карты_Бункер_IT_Макс_Версия_30_карт.xlsx', '../src/data/cards.json'],
    ['Карты_Бункер_Хэллоуин_30_карт.xlsx', '../src/data/cardsHalloween.json'],
  ] as const;
  for (const [xlsx, json] of sources) {
    const xlsxPath = path.join(here, '..', xlsx);
    it.skipIf(!fs.existsSync(xlsxPath))(`${xlsx} совпадает с ${path.basename(json)}`, async () => {
      const current = JSON.parse(fs.readFileSync(path.join(here, json), 'utf-8')) as Deck;
      const { deck } = await readDeckFromXlsx(xlsxPath, current);
      expect(deck).toEqual(current);
    });
  }
});
