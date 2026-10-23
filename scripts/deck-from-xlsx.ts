// Импорт колоды из Excel: npm run deck:import -- "Карты.xlsx" src/data/cardsHalloween.json
//
// Колонки ищутся по заголовку в первой строке:
//   Категория | Название… | Описание… | Действие (необяз.) | Категория действия (необяз.) | Статус (необяз.)
// Действие, категория действия и статус заполняются только у перков (см. PERK_ACTIONS в src/game/deck.ts).
// Если колонки «Действие» нет, действия перков берутся из текущего JSON по названию карты.
import fs from 'fs';
import { Deck, validateDeck } from '../src/game/deck.ts';
import { readDeckFromXlsx } from './read-deck-xlsx.ts';

async function main() {
  const [xlsxPath, outPath] = process.argv.slice(2);
  if (!xlsxPath || !outPath) {
    console.error('Использование: npm run deck:import -- <файл.xlsx> <колода.json>');
    process.exit(2);
  }

  const previous = fs.existsSync(outPath) ? (JSON.parse(fs.readFileSync(outPath, 'utf-8')) as Deck) : undefined;
  const { deck, notes } = await readDeckFromXlsx(xlsxPath, previous);
  notes.forEach((n) => console.log('•', n));

  const errors = validateDeck(deck);
  if (errors.length) {
    console.error(`\nКолода не сохранена, ошибки (${errors.length}):\n  ${errors.join('\n  ')}`);
    process.exit(1);
  }

  fs.writeFileSync(outPath, JSON.stringify(deck, null, 2) + '\n');
  const counts = Object.entries(deck).map(([c, cards]) => `${c} ${cards.length}`).join(', ');
  console.log(`\nСохранено в ${outPath}: ${counts}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
