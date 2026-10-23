// Чтение колоды из Excel (используется CLI scripts/deck-from-xlsx.ts и тестами).
import readXlsxFile from 'read-excel-file/node';
import { Deck, DeckCard, isPerkAction, PERK_ACTIONS, PERK_CATEGORY } from '../src/game/deck.ts';

type Column = 'category' | 'title' | 'description' | 'action' | 'actionCategory' | 'status';

function detectColumn(header: string): Column | null {
  const h = header.trim().toLowerCase();
  if (h.startsWith('категория действия')) return 'actionCategory';
  if (h.startsWith('категория')) return 'category';
  if (h.startsWith('название')) return 'title';
  if (h.startsWith('описание')) return 'description';
  if (h.startsWith('действие')) return 'action';
  if (h.startsWith('статус')) return 'status';
  return null;
}

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim();
}

export async function readDeckFromXlsx(xlsxPath: string, previous?: Deck): Promise<{ deck: Deck; notes: string[] }> {
  const rows = await readXlsxFile(xlsxPath);
  const [header, ...body] = rows;
  if (!header) throw new Error('Файл пустой');

  const columns = new Map<Column, number>();
  header.forEach((cell, i) => {
    const column = detectColumn(text(cell));
    if (column && !columns.has(column)) columns.set(column, i);
  });
  for (const required of ['category', 'title', 'description'] as const) {
    if (!columns.has(required)) throw new Error(`Не найдена колонка «${required}» в первой строке: ${header.map(text).join(' | ')}`);
  }

  const notes: string[] = [];
  // Порядок категорий — как в таблице; пропущенные категории покажет validateDeck
  const deck: Deck = {};
  const cell = (row: unknown[], column: Column) => (columns.has(column) ? text(row[columns.get(column)!]) : '');
  const previousPerks = new Map((previous?.[PERK_CATEGORY] ?? []).map((c) => [c.title, c]));
  let restored = 0;

  body.forEach((row, i) => {
    const category = cell(row, 'category');
    if (!category && !cell(row, 'title')) return; // пустая строка
    const card: DeckCard = { category, title: cell(row, 'title'), description: cell(row, 'description') };

    if (category === PERK_CATEGORY) {
      if (columns.has('action')) {
        const action = cell(row, 'action');
        if (action && !isPerkAction(action)) {
          notes.push(`Строка ${i + 2}: неизвестное действие «${action}», допустимо: ${PERK_ACTIONS.join(', ')}`);
        }
        card.action = (action || 'add_status') as DeckCard['action'];
        if (cell(row, 'actionCategory')) card.actionCategory = cell(row, 'actionCategory');
        if (cell(row, 'status')) card.status = cell(row, 'status');
      } else {
        const old = previousPerks.get(card.title);
        card.action = old?.action ?? 'add_status';
        if (old?.actionCategory) card.actionCategory = old.actionCategory;
        if (old?.status) card.status = old.status;
        if (old) restored++;
      }
    }

    (deck[category] ??= []).push(card);
  });

  if (!columns.has('action')) {
    notes.push(`Колонки «Действие» нет — действия ${restored} перков взяты из текущего JSON, остальные перки просто ставят статус`);
  }
  return { deck, notes };
}
