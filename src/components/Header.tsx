import React, { useState, useEffect } from 'react';
import { GameTimer, Role, isTimerVisible } from '../types';
import { Layers, BookOpen, Clock, RefreshCw, Radio, KeyRound, UserRound, DoorOpen } from 'lucide-react';
import { useTheme } from '../themeContext';
import { Garland } from './ChristmasDecor';
import { AppearanceToggle } from './AppearanceToggle';

interface HeaderProps {
  roomsEnabled: boolean;
  role: Role;
  onSelectRole: (role: Role) => void;
  onOpenDeck: () => void;
  onOpenRules: () => void;
  onToggleTimer: () => void;
  showTimer: boolean;
  onRefresh: () => void;
  isRefreshing: boolean;
  generationId?: number;
  timer?: GameTimer;
}

export function Header({
  roomsEnabled,
  role,
  onSelectRole,
  onOpenDeck,
  onOpenRules,
  onToggleTimer,
  showTimer,
  onRefresh,
  isRefreshing,
  generationId,
  timer,
}: HeaderProps) {
  const isHost = role === 'host';
  const theme = useTheme();
  const christmas = theme.id === 'christmas';
  const [displaySeconds, setDisplaySeconds] = useState<number>(60);

  useEffect(() => {
    if (!timer) return;
    const update = () => {
      if (timer.isRunning && timer.endsAt) {
        const diff = Math.ceil((timer.endsAt - Date.now()) / 1000);
        setDisplaySeconds(Math.max(0, diff));
      } else {
        setDisplaySeconds(timer.remainingSeconds ?? timer.initialSeconds ?? 60);
      }
    };
    update();
    if (!timer.isRunning) return;
    const interval = setInterval(update, 500);
    return () => clearInterval(interval);
  }, [timer?.endsAt, timer?.isRunning, timer?.remainingSeconds, timer?.initialSeconds]);

  const formatTime = (totalSec: number) => {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };
  return (
    <header className="sticky top-0 z-40 bg-slate-950/90 border-b border-slate-800/90 backdrop-blur-md">
      <div className="game-header max-w-[1600px] mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        {/* Brand */}
        <div className="flex items-center gap-2.5">
          {christmas ? <img width="40" height="40" src="/snowflake.svg" alt="" /> : <div className="w-9 h-9 rounded-xl bg-rose-600 flex items-center justify-center font-black text-white shadow-lg shadow-rose-950/50">
            <span className="text-lg">{theme.icon}</span>
          </div>}
          <div>
            <div className="flex items-center gap-2">
              <span className="theme-display font-black text-base sm:text-lg text-white tracking-wider">
                БУНКЕР <span className={christmas ? 'text-amber-200' : 'text-rose-500'}>{theme.brandAccent}</span>
              </span>
              {!christmas && <span className="px-1.5 py-0.2 rounded bg-slate-800 text-[10px] font-mono text-slate-400 border border-slate-700 hidden sm:inline-block">
                v3.0
              </span>}
            </div>
            {generationId && (
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <Radio className="w-2.5 h-2.5 text-emerald-400 animate-pulse" />
                <span>Партия #{generationId}</span>
              </div>
            )}
          </div>
        </div>

        {/* Role Navigation Switcher */}
        <div className="order-last md:order-none w-full md:w-auto bg-slate-900 border border-slate-800 p-1 rounded-xl flex items-center gap-1 shadow-inner max-md:*:flex-1 max-md:*:justify-center">
          <button
            onClick={() => onSelectRole('player')}
            aria-pressed={role === 'player'}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              role === 'player'
                ? 'bg-rose-600 text-white shadow-md'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {christmas ? <UserRound size={15} /> : <span>🪪</span>}
            <span>Игрок</span>
          </button>

          <button
            onClick={() => onSelectRole('host')}
            aria-pressed={role === 'host'}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              role === 'host'
                ? 'bg-rose-600 text-white shadow-md'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {christmas ? <KeyRound size={15} /> : <span>🔐</span>}
            <span>Ведущий</span>
          </button>
          {roomsEnabled && (
            <a href="/play" title="Комнаты и личный кабинет" className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-bold text-sky-200 hover:bg-slate-800">
              <DoorOpen className="hidden sm:inline" size={15} /> Комнаты
            </a>
          )}
        </div>

        {/* Action Tools */}
        <div className="header-tools flex flex-wrap items-center justify-end gap-1.5 max-w-full">
          <AppearanceToggle />
          {isHost ? (
            <button
              onClick={onToggleTimer}
              className={`timer-shortcut px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors border cursor-pointer ${
                showTimer
                  ? 'bg-amber-950/80 text-amber-300 border-amber-800/80'
                  : 'bg-slate-900 hover:bg-slate-850 text-slate-300 border-slate-800 hover:border-slate-700'
              }`}
              title="Переключить таймер раунда"
            >
              <Clock className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden lg:inline">Таймер</span>
            </button>
          ) : timer && isTimerVisible(timer) ? (
            <div
              className={`px-2.5 py-1.5 rounded-xl text-xs font-bold font-mono hidden sm:flex items-center gap-1.5 border ${
                timer.isRunning
                  ? 'bg-amber-950/80 text-amber-300 border-amber-800/80 animate-pulse'
                  : 'bg-slate-900 text-slate-300 border-slate-800'
              }`}
              title="Таймер раунда (управляется ведущим)"
            >
              <Clock className={`w-3.5 h-3.5 ${timer.isRunning ? 'text-amber-400' : 'text-slate-400'}`} />
              <span>{formatTime(displaySeconds)}</span>
            </div>
          ) : null}

          <button
            onClick={onOpenRules}
            className="p-2 lg:px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 text-xs font-semibold flex items-center gap-1.5 transition-colors"
            title="Правила игры"
          >
            <BookOpen size={15} className="text-amber-300" />
            <span className="hidden lg:inline">Правила</span>
          </button>
          <button
            onClick={onOpenDeck}
            className="p-2 lg:px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 text-xs font-semibold flex items-center gap-1.5 transition-colors"
            title="Просмотр всей колоды 300 карт"
          >
            <Layers size={15} className="text-rose-400" />
            <span className="hidden lg:inline">Колода карт</span>
          </button>

          <button
            onClick={onRefresh}
            disabled={isRefreshing}
            className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-800 hover:border-slate-700 transition-colors cursor-pointer"
            title="Обновить состояние партии"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-rose-400' : ''}`} />
          </button>
        </div>
      </div>
      {christmas && <Garland />}
    </header>
  );
}
