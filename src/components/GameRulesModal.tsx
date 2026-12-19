import React, { useLayoutEffect, useRef } from 'react';
import { X, ShieldAlert, Users, Award, BookCheck, Snowflake, TreePine, Gift, Vote, Star } from 'lucide-react';
import { THEMES, type ThemeId } from '../themes';

interface GameRulesModalProps {
  isOpen: boolean;
  onClose: () => void;
  deckId: ThemeId;
  playerCount: number;
}

function ChristmasRules({ playerCount }: { playerCount: number }) {
  const seats = Math.floor(playerCount / 2);
  const votes = playerCount - seats;
  // Первый раунд без голосования. Остаток распределяем с конца партии.
  const rounds = [1, 2, 3, 4, 5];
  const counts = rounds.map(round =>
    round === 1 ? 0 : Math.floor(votes / 4) + (round > 5 - votes % 4 ? 1 : 0)
  );

  return (
    <div className="p-4 sm:p-5 overflow-y-auto overscroll-contain space-y-4 text-[13px] sm:text-sm text-slate-300 leading-relaxed">
      <section>
        <h3 className="flex items-center gap-2 font-bold text-emerald-200 mb-1">
          <TreePine className="size-4" /> Спасите Новый год
        </h3>
        <p>{THEMES.christmas.rulesGoal}</p>
      </section>

      <table className="w-full text-center text-xs sm:text-sm tabular-nums bg-slate-950/70 rounded-xl">
        <caption className="pb-2 text-left font-medium text-slate-200">
          За столом <strong className="text-white">{playerCount}</strong>
          <span className="mx-2 text-slate-500">·</span>
          Мест в бункере <strong className="text-amber-200">{seats}</strong>
        </caption>
        <thead>
          <tr className="border-b border-slate-800">
            <th scope="col" className="w-1/3 py-2 pl-3 pr-1 text-left">Раунд</th>
            {rounds.map(round => <th scope="col" key={round} className="text-white">{round}</th>)}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row" className="py-2 pl-3 pr-1 text-left">Голосований</th>
            {counts.map((count, index) => (
              <td key={rounds[index]} className={count ? 'text-amber-200 font-bold' : 'text-slate-400'}>{count}</td>
            ))}
          </tr>
        </tbody>
      </table>

      <section className="space-y-1">
        <h3 className="flex items-center gap-2 font-bold text-white">
          <Users className="size-4 text-sky-200" /> Пять раундов до полуночи
        </h3>
        <p>Ведущий читает карты мира и тайно раздаёт по шесть характеристик. Апокалипсис, бункер и угроза общие для всех.</p>
        <p>В первом раунде по очереди откройте профессии. В раундах 2–5 каждый оставшийся игрок выбирает одну закрытую характеристику. Ведущий показывает её на табло. У вас 30 секунд, чтобы объяснить, чем она поможет.</p>
      </section>

      <section className="space-y-1">
        <h3 className="flex items-center gap-2 font-bold text-white">
          <Vote className="size-4 text-rose-300" /> Кого оставить за дверью
        </h3>
        <p>Перед каждым голосованием минуту обсуждайте героев. Оставшиеся игроки и последний выбывший тайно записывают по одному имени. Ведущий считает голоса вручную и нажимает «Исключить» у того, кто набрал больше всех.</p>
        <p>При ничьей дайте кандидатам по 30 секунд на защиту и снова выберите одного из них. При повторной ничьей тяните жребий. За одно голосование выбывает один герой.</p>
      </section>

      <section>
        <h3 className="flex items-center gap-2 font-bold text-white mb-1">
          <Gift className="size-4 text-amber-200" /> Перки под ёлкой
        </h3>
        <p>У игрока от 0 до 5 перков. Каждый можно сыграть один раз по тексту карты. Ведущий применяет эффект и вручную снимает статус, когда тот закончится. Если перк вернул игрока, проведите ещё одно голосование.</p>
      </section>

      <section className="p-3 rounded-xl bg-emerald-950/40 border border-emerald-800/60">
        <h3 className="flex items-center gap-2 font-bold text-amber-200 mb-1">
          <Star className="size-4" /> Под бой курантов
        </h3>
        <p>После пятого раунда побеждают все, кто остался в игре. Ведущий отмечает их кнопкой «В бункер». Откройте остальные характеристики и вместе придумайте, как команда справится с угрозой и вернёт городу праздник.</p>
      </section>
    </div>
  );
}

function ClassicRules({ deckId }: { deckId: ThemeId }) {
  const theme = THEMES[deckId];
  return (
    <div className="p-5 overflow-y-auto space-y-4 text-xs sm:text-sm text-slate-300 leading-relaxed">
      <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800">
        <h3 className="font-bold text-white text-sm mb-1 flex items-center gap-1.5">
          <ShieldAlert className="w-4 h-4 text-rose-400" />
          Цель игры
        </h3>
        <p>{theme.rulesGoal}</p>
      </div>

      <div>
        <h3 className="font-bold text-white text-sm mb-2 flex items-center gap-1.5">
          <Users className="w-4 h-4 text-blue-400" />
          Ход партии и раунды
        </h3>
        <ul className="list-disc list-inside space-y-1.5 text-slate-300">
          <li>
            <strong className="text-white">Раунд 1:</strong> Игроки по очереди открывают <em>Профессию</em> и делают короткую самопрезентацию (30–60 секунд).
          </li>
          <li>
            <strong className="text-white">Раунд 2–5:</strong> Ведущий объявляет категорию раунда (Биология, Здоровье, Хобби, Багаж или Факт). Каждый игрок вскрывает соответствующую карту и аргументирует свою пользу.
          </li>
          <li>
            <strong className="text-white">Перки:</strong> Могут быть разыграны в любой момент или по условию карты (например, отмена голосования, переброс карты, иммунитет).
          </li>
          <li>
            <strong className="text-white">Голосование:</strong> В конце каждого раунда игроки голосуют за того, кто наименее полезен и покидает бункер.
          </li>
        </ul>
      </div>

      <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800">
        <h3 className="font-bold text-white text-sm mb-1 flex items-center gap-1.5">
          <Award className="w-4 h-4 text-amber-400" />
          Финал
        </h3>
        <p>
          Когда число оставшихся выживших сравнивается с числом спасательных мест в Бункере, оставшиеся специалисты оценивают свою готовность противостоять Угрозе бункера и возродить мир!
        </p>
      </div>
    </div>
  );
}

export function GameRulesModal({ isOpen, onClose, deckId, playerCount }: GameRulesModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const firstButton = useRef<HTMLButtonElement>(null);
  const lastButton = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;
    const opener = document.activeElement;
    dialog.showModal();
    firstButton.current?.focus();
    return () => {
      dialog.close();
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, [isOpen]);

  if (!isOpen) return null;
  const theme = THEMES[deckId];

  return (
    <dialog
      ref={dialogRef}
      aria-modal="true"
      aria-labelledby="rules-title"
      className="m-auto w-[calc(100%-2rem)] max-w-2xl max-h-[85vh] rounded-2xl bg-slate-900 text-white shadow-2xl border border-slate-700 backdrop:bg-black/80 backdrop:backdrop-blur-sm"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return;
        const from = event.shiftKey ? firstButton : lastButton;
        const to = event.shiftKey ? lastButton : firstButton;
        if (event.target === from.current) {
          event.preventDefault();
          to.current?.focus();
        }
      }}
    >
      <div className="max-h-[84vh] flex flex-col overflow-hidden">
        <div className="p-4 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {theme.id === 'christmas' ? <Snowflake className="w-5 h-5 shrink-0 text-sky-200" /> : <BookCheck className="w-5 h-5 text-rose-400" />}
            <h2 id="rules-title" className="text-base sm:text-lg font-bold">Правила игры «{theme.name}»</h2>
          </div>
          <button
            ref={firstButton}
            aria-label="Закрыть правила"
            onClick={onClose}
            className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {deckId === 'christmas' ? <ChristmasRules playerCount={playerCount} /> : <ClassicRules deckId={deckId} />}

        <div className="p-3 border-t border-slate-800 bg-slate-950/60 flex justify-end">
          <button
            ref={lastButton}
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs transition-colors"
          >
            Понятно
          </button>
        </div>
      </div>
    </dialog>
  );
}
