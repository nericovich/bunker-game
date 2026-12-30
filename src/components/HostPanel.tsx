import React, { useState } from 'react';
import { Card, GameSession, Player } from '../types';
import { WorldSection } from './WorldSection';
import { ChristmasBanner } from './ChristmasDecor';
import { PlayerCardItem } from './PlayerCardItem';
import { PerkActionModal } from './PerkActionModal';
import { RoundTimer } from './RoundTimer';
import { QuickDistributeModal } from './QuickDistributeModal';
import { formatPlayerDossier, copyTextToClipboard } from '../utils/cardDistribution';
import {
  RotateCw,
  Trash2,
  LogOut,
  Sliders,
  CheckCheck,
  EyeOff,
  Skull,
  ShieldCheck,
  Edit2,
  Check,
  Sparkles,
  Layers,
  Info,
  UserPlus,
  X,
  Copy,
  Palette,
} from 'lucide-react';
import { ThemeId, THEMES } from '../themes';
import type { PostSession } from '../api';
import { canSelectForUndo, MAX_NAME_LENGTH } from '../game/engine';

interface HostPanelProps {
  session: GameSession | null;
  onLogout: () => void;
  onPost: PostSession;
  onUpdateTimer?: (
    action: 'start' | 'pause' | 'reset' | 'set_time' | 'add_time',
    payload?: { initialSeconds?: number; remainingSeconds?: number; deltaSeconds?: number; startImmediately?: boolean }
  ) => Promise<void>;
  theme: ThemeId;
}

export function HostPanel({ session, onLogout, onPost, onUpdateTimer, theme }: HostPanelProps) {
  const themeInfo = THEMES[theme];
  const sessionDeck: ThemeId = session?.deckId ?? 'it';
  const [playerCount, setPlayerCount] = useState<number>(session?.playerCount || 6);
  const [perksPerPlayer, setPerksPerPlayer] = useState<number>(session?.perksPerPlayer ?? 2);
  const [isGenerating, setIsGenerating] = useState(false);
  const [editingPlayerId, setEditingPlayerId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [originalName, setOriginalName] = useState('');
  const [renameError, setRenameError] = useState('');
  const [addError, setAddError] = useState('');
  const [activePerkModal, setActivePerkModal] = useState<{ card: Card; owner: Player } | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [isAddPlayerModalOpen, setIsAddPlayerModalOpen] = useState(false);
  const [newPlayerName, setNewPlayerName] = useState('');
  const [isAddingPlayer, setIsAddingPlayer] = useState(false);
  const [isRemovingPlayerId, setIsRemovingPlayerId] = useState<string | null>(null);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);

  const seats = Math.floor((session?.players.length ?? 0) / 2);
  const occupied = session?.players.filter(p => p.inBunker).length ?? 0;
  const isFull = occupied >= seats;
  const activeCount = session?.players.filter(p => !p.isEliminated).length ?? 0;
  // В ручном режиме нет явного этапа FINISH_GAME. Досрочная отметка места
  // не предлагается; финальный результат доступен только на пороге вместимости.
  const finalReady = activeCount > 0 && activeCount <= seats;
  const selectedPlayer = session?.players.find(p => p.id === selectedPlayerId) ?? session?.players[0];

  const onUpdateSession = (next: GameSession) => {
    // История отмены остаётся на сервере и не участвует в правках ведущего.
    const { perkHistory, ...snapshot } = next;
    return onPost('/api/session/update', { session: snapshot });
  };
  const onToggleCard = (cardId: string, revealed: boolean) =>
    onPost('/api/session/toggle-card', { cardId, revealed });
  const onPlayerCardsAll = (playerId: string, revealed: boolean) =>
    onPost('/api/session/player-cards-all', { playerId, revealed });

  // Quick card distribution state
  const [isDistributeModalOpen, setIsDistributeModalOpen] = useState(false);
  const [distributeInitialPlayerId, setDistributeInitialPlayerId] = useState<string | null>(null);
  const [copiedPlayerId, setCopiedPlayerId] = useState<string | null>(null);

  const handleCopyPlayerDossier = async (player: Player) => {
    const text = formatPlayerDossier(player, session);
    const success = await copyTextToClipboard(text);
    if (success) {
      setCopiedPlayerId(player.id);
      setActionNotice(`Карты игрока «${player.name}» скопированы в буфер обмена!`);
      setTimeout(() => setCopiedPlayerId(null), 2500);
    }
  };

  const handleOpenDistribute = (playerId?: string) => {
    setDistributeInitialPlayerId(playerId || null);
    setIsDistributeModalOpen(true);
  };

  const handleAddPlayer = async () => {
    if (!session || isAddingPlayer) return;
    setIsAddingPlayer(true);
    setAddError('');
    const data = await onPost('/api/players/add', { name: newPlayerName.trim() || undefined });
    setIsAddingPlayer(false);
    if (data.error) {
      setAddError(data.error);
      return;
    }
    if (data.newPlayer?.id) setSelectedPlayerId(data.newPlayer.id);
    setActionNotice(`Игрок «${data.newPlayer?.name}» добавлен.`);
    setNewPlayerName('');
    setIsAddPlayerModalOpen(false);
  };

  const handleRemovePlayer = async (player: Player) => {
    if (!session || !window.confirm(`Удалить игрока «${player.name}» из партии? Его карты освободятся в колоду.`)) return;
    setIsRemovingPlayerId(player.id);
    const data = await onPost('/api/players/remove', { playerId: player.id });
    setIsRemovingPlayerId(null);
    if (!data.error) setActionNotice(`Игрок «${player.name}» удалён из партии.`);
  };

  const handleGenerate = async () => {
    if (isGenerating) return;
    setIsGenerating(true);
    await onPost('/api/session/generate', { playerCount, perksPerPlayer, expectedTheme: theme });
    setIsGenerating(false);
  };

  const startRename = (player: Player) => {
    setEditingPlayerId(player.id);
    setEditingName(player.name);
    setOriginalName(player.name);
    setRenameError('');
  };

  const saveRename = async (playerId: string) => {
    if (!session || !editingName.trim()) return;
    if (session.players.find(p => p.id === playerId)?.name !== originalName) {
      setRenameError('Имя уже изменено. Отмените ввод и проверьте новое имя.');
      return;
    }
    const nextSession = {
      ...session,
      players: session.players.map((p) =>
        p.id === playerId ? { ...p, name: editingName.trim() } : p
      ),
    };
    const result = await onUpdateSession(nextSession);
    if (!result.error) setEditingPlayerId(null);
  };

  const toggleEliminated = async (player: Player) => {
    if (!session) return;
    const nextSession = {
      ...session,
      players: session.players.map((p) =>
        p.id === player.id ? { ...p, isEliminated: !p.isEliminated, inBunker: false } : p
      ),
    };
    await onUpdateSession(nextSession);
  };

  const toggleInBunker = async (player: Player) => {
    if (!session || (!player.inBunker && (!finalReady || isFull || player.isEliminated))) return;
    const nextSession = {
      ...session,
      players: session.players.map((p) =>
        p.id === player.id ? { ...p, inBunker: !p.inBunker, isEliminated: false } : p
      ),
    };
    await onUpdateSession(nextSession);
  };

  // Round-by-round bulk category reveal helper
  const revealCategoryForAll = async (category: string) => {
    if (!session) return;
    const nextSession = {
      ...session,
      players: session.players.map((p) => ({
        ...p,
        cards: p.cards.map((c) =>
          c.label === category ? { ...c, revealed: true } : c
        ),
      })),
    };
    await onUpdateSession(nextSession);
  };

  // Handle perk action execution
  const handleExecutePerkAction = async (payload: {
    perkId: string;
    action: string;
    targetPlayerId?: string;
    secondPlayerId?: string;
    category?: string;
    statusText?: string;
    cardId?: string;
    usedPerkId?: string;
  }) => {
    const data = await onPost('/api/perks/apply', payload);
    if (data.error) throw new Error(data.error);
    if (data.actionLog) {
      setActionNotice(data.actionLog);
      setTimeout(() => setActionNotice(null), 6000);
    }
  };

  const handleRevokePerk = async (perkId: string) => {
    const data = await onPost('/api/perks/undo', { perkId });
    if (!data.error) {
      setActionNotice('Действие перка отозвано');
      setTimeout(() => setActionNotice(null), 3500);
    }
  };

  const categories = ['Профессия', 'Биология', 'Здоровье', 'Хобби', 'Багаж', 'Факт'];
  const nextCard = selectedPlayer?.cards.find(card => !card.revealed && categories.includes(card.label));
  const panel = 'min-w-0 rounded-xl border border-[var(--bunker-border)] bg-[var(--bunker-surface)]';
  const neutral = 'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-[var(--bunker-border)] bg-[var(--bunker-surface-alt)] px-3 py-2 text-xs font-semibold text-[var(--bunker-text)] hover:border-[var(--bunker-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--bunker-accent)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
  const primary = 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg bg-[var(--bunker-accent)] px-3 py-2 text-sm font-bold text-[var(--bunker-accent-ink)] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--bunker-accent)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
  const danger = 'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-[var(--bunker-border)] bg-[var(--bunker-danger-bg)] text-[var(--bunker-danger)] px-3 py-2 text-xs font-semibold hover:border-[var(--bunker-danger)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--bunker-accent)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';


  return (
    <div className="command-host text-[var(--bunker-text)] min-w-0 space-y-4">
      {theme === 'christmas' && <div className="command-board__season-banner"><ChristmasBanner label="Панель ведущего" /></div>}
      {actionNotice && (
        <div className={panel + ' flex items-start justify-between gap-3 px-4 py-3'}>
          <span role="status" className="flex items-center gap-2 text-sm font-medium">
            <Sparkles className="w-4 h-4 shrink-0 text-[var(--bunker-accent)]" />
            {actionNotice}
          </span>
          <button type="button" onClick={() => setActionNotice(null)} aria-label="Закрыть уведомление" className={neutral}><X size={15}/></button>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[190px_minmax(0,1fr)] xl:grid-cols-[210px_minmax(0,1fr)] items-start">
        {/* Compact navigation; all anchors lead to real controls on the same board. */}
        <aside aria-label="Навигация ведущего" className={panel + ' p-3 lg:sticky lg:top-24'}>
          <div className="flex items-center justify-between gap-2 lg:block">
            <div>
              <p className="text-[11px] uppercase tracking-wider font-bold text-[var(--bunker-muted)]">Командный центр</p>
              <p className="text-sm font-bold mt-1">Режим ведущего</p>
            </div>
            <span className="text-[11px] font-semibold text-[var(--bunker-success)]">Пароль активен</span>
          </div>
          <nav className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-1.5 mt-4">
            <a href="#host-party" className={neutral + ' justify-start'}><span className="font-mono text-[var(--bunker-muted)]">01</span> Партия</a>
            {session && <a href="#host-dossier" className={neutral + ' justify-start'}><span className="font-mono text-[var(--bunker-muted)]">02</span> Карты и перки</a>}
            <a href="#host-settings" className={neutral + ' justify-start'}><span className="font-mono text-[var(--bunker-muted)]">03</span> Настройка</a>
          </nav>
          <div className="mt-4 pt-4 border-t border-[var(--bunker-border)]">
            <p className="text-[11px] uppercase tracking-wider font-bold text-[var(--bunker-muted)]">Колода</p>
            <p className="text-sm font-bold mt-1 break-words">{THEMES[session ? sessionDeck : theme].name}</p>
            <p className="text-xs text-[var(--bunker-muted)] mt-1">300 карт</p>
          </div>
          {session && (
            <div className="mt-4 pt-4 border-t border-[var(--bunker-border)]">
              <p className="text-[11px] uppercase tracking-wider font-bold text-[var(--bunker-muted)]">Вместимость</p>
              <p className="mt-1 font-mono text-2xl font-bold text-[var(--bunker-accent)]">{String(seats).padStart(2, '0')} мест</p>
              <p className="text-xs text-[var(--bunker-muted)]">По итогам игры</p>
            </div>
          )}
          <button type="button" onClick={onLogout} className={neutral + ' mt-5 w-full'}><LogOut size={15}/> Выйти</button>
        </aside>

        <div className="min-w-0 space-y-4">
          <section id="host-party" aria-labelledby="host-heading" className="scroll-mt-24">
            <div className={session ? "grid gap-4 mb-4 min-[1440px]:grid-cols-[minmax(0,1fr)_minmax(420px,0.85fr)] items-start" : "mb-4"}><div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs uppercase tracking-wider font-bold text-[var(--bunker-muted)]">{session ? 'Активная партия' : 'Подготовка партии'} / {themeInfo.name}</p>
                <h1 id="host-heading" className="text-xl sm:text-2xl font-bold mt-1">{session ? 'Раскрытие характеристик' : 'Настроить новую партию'}</h1>
                {session ? (
                  <p className="text-sm text-[var(--bunker-muted)] mt-1" aria-live="polite">
                    В игре: {activeCount} · Выбыли: {session.players.length - activeCount} · Мест в бункере: {seats}
                  </p>
                ) : <p className="text-sm text-[var(--bunker-muted)] mt-1">Выберите число игроков, перков и набор карт.</p>}
              </div>
              {session && (
                <button type="button" onClick={() => handleOpenDistribute()} className={neutral} title="Быстрая раздача карт текстом для Telegram / Discord"><Copy size={15}/> Быстрая раздача (текст)</button>
              )}
            </div>
            {session && <div id="host-timer" className="min-w-0 scroll-mt-24"><RoundTimer role="host" timer={session.timer} onUpdateTimer={onUpdateTimer} /></div>}
            </div>

            {!session ? (
              <div className={panel + ' p-8 text-center'}>
                <Sliders className="w-10 h-10 mx-auto mb-3 text-[var(--bunker-muted)]" />
                <h2 className="text-base font-bold">Партия ещё не создана</h2>
                <p className="text-sm text-[var(--bunker-muted)] mt-2 mb-4">Выберите настройки ниже или начните игру с текущими параметрами.</p>
                <button type="button" disabled={isGenerating} onClick={handleGenerate} className={primary}><Sparkles size={16}/> Начать партию на {playerCount} игроков</button>
              </div>
            ) : (
              <>
                <div className="mt-4 min-w-0">
                  <WorldSection worldCards={session.world} role="host" onToggleReveal={(cardId, rev) => onToggleCard(cardId, rev)} />
                </div>
                <section aria-labelledby="host-reveal-heading" className={panel + ' mt-4 p-3 sm:p-4'}>
                  <div className="flex items-center gap-2 mb-3">
                    <Layers size={17} className="text-[var(--bunker-accent)]"/>
                    <h2 id="host-reveal-heading" className="text-sm font-bold">Раскрыть категорию всем игрокам</h2>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {categories.map(cat => (
                      <button type="button" key={cat} onClick={() => revealCategoryForAll(cat)} className={neutral} disabled={session.players.every(p => p.cards.filter(c => c.label === cat).every(c => c.revealed))} aria-label={'Открыть всем: ' + cat}>Открыть {cat}</button>
                    ))}
                  </div>
                </section>
              </>
            )}
          </section>

          {session && (
            <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(330px,.86fr)] items-start">
              <section aria-labelledby="host-roster-heading" className={panel}>
                <div className="p-3 sm:p-4 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--bunker-border)]">
                  <h2 id="host-roster-heading" className="text-lg font-bold">Игроки <span className="text-xs font-mono text-[var(--bunker-muted)]">{session.players.length}</span></h2>
                  <button type="button" onClick={() => {setAddError(''); setIsAddPlayerModalOpen(true);}} disabled={session.players.length >= 30} className={neutral}><UserPlus size={16}/> Добавить игрока</button>
                </div>
                <div className="grid grid-cols-[minmax(0,1fr)_62px_78px] sm:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_68px_78px] gap-2 px-3 py-2 text-[10px] uppercase tracking-wider font-bold text-[var(--bunker-muted)]">
                  <span>Имя</span><span className="hidden sm:block">Профессия</span><span>Карты</span><span>Статус</span>
                </div>
                <ul className="max-h-[22rem] xl:max-h-[41rem] overflow-y-auto overscroll-contain px-2 pb-2 space-y-1">
                  {session.players.map((player, index) => {
                    const chosen = selectedPlayer?.id === player.id;
                    const count = player.cards.filter(c => c.revealed).length;
                    const total = player.cards.length;
                    const occupation = player.cards.find(c => c.label === 'Профессия')?.title ?? '—';
                    // Existing legacy flags do not advertise early admission as a player status.
                    const status = player.isEliminated ? 'Выбыл' : 'В игре';
                    return (
                      <li key={player.id}>
                        <button
                          type="button"
                          aria-pressed={chosen}
                          onClick={() => { setSelectedPlayerId(player.id); if (editingPlayerId !== player.id) { setEditingPlayerId(null); setRenameError(''); } }}
                          className={`w-full min-h-11 grid grid-cols-[minmax(0,1fr)_62px_78px] sm:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_68px_78px] gap-2 items-center text-left rounded-md border px-2 py-2 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--bunker-accent)] ${chosen ? 'bg-[var(--bunker-selected)] border-[var(--bunker-accent)]' : 'bg-[var(--bunker-surface-alt)] border-transparent hover:border-[var(--bunker-border)]'}`}
                        >
                          <span className="min-w-0 flex items-start gap-2"><span className="text-[10px] font-mono text-[var(--bunker-muted)] shrink-0">{String(index+1).padStart(2,'0')}</span><span className="font-semibold break-words min-w-0">{player.name}</span></span>
                          <span className="hidden sm:block min-w-0 truncate text-[var(--bunker-muted)]" title={occupation}>{occupation}</span>
                          <span className="min-w-0 font-mono text-[var(--bunker-muted)]" aria-label={count + ' из ' + total + ' открыто'}>
                            <span className="block text-xs">{count}/{total}</span>
                            <span aria-hidden="true" className="flex gap-0.5 pt-1">{player.cards.map(card => <span key={card.id} className={`h-1 min-w-0 flex-1 rounded-full ${card.revealed ? 'bg-[var(--bunker-accent)]' : 'bg-[var(--bunker-border)]'}`}/>)}</span>
                          </span>
                          <span className={`min-w-0 text-[11px] font-medium ${player.isEliminated ? 'text-[var(--bunker-danger)]' : 'text-[var(--bunker-muted)]'}`}>{status}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {session.players.length > 10 && <p className="text-[11px] text-[var(--bunker-muted)] px-3 pb-3">Прокрутите список, чтобы увидеть всех участников.</p>}
              </section>

              {selectedPlayer && (() => {
                const player = selectedPlayer;
                const cannotRemove = session.players.length <= 2
                  ? 'За столом должно остаться хотя бы два игрока'
                  : occupied - Number(!!player.inBunker) > Math.floor((session.players.length - 1) / 2)
                    ? 'Сначала сбросьте историческую финальную отметку: после удаления мест не хватит.'
                    : null;
                return (
                  <section id="host-dossier" className={panel + ' scroll-mt-24'} aria-labelledby="host-dossier-heading">
                    <div className="p-3 sm:p-4 border-b border-[var(--bunker-border)]">
                      <p className="text-[11px] uppercase tracking-wider font-bold text-[var(--bunker-accent)]" id="host-dossier-heading">Выбран игрок / {String(session.players.indexOf(player)+1).padStart(2,'0')}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        {editingPlayerId === player.id ? (
                          <div className="flex w-full min-w-0 gap-1.5 items-center">
                            <input type="text" aria-label="Имя игрока" value={editingName} maxLength={MAX_NAME_LENGTH} onChange={e => setEditingName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void saveRename(player.id); if (e.key === 'Escape') setEditingPlayerId(null); }} autoFocus className="min-w-0 flex-1 px-2 py-2 bg-[var(--bunker-bg)] border border-[var(--bunker-accent)] rounded-md text-sm text-[var(--bunker-text)]"/>
                            <button type="button" aria-label="Сохранить имя" className={neutral} onClick={() => saveRename(player.id)}><Check size={15}/></button>
                            <button type="button" aria-label="Отменить переименование" className={neutral} onClick={() => setEditingPlayerId(null)}><X size={15}/></button>
                          </div>
                        ) : (
                          <>
                            <h3 className="text-xl font-bold min-w-0 break-words">{player.name}</h3>
                            <button type="button" onClick={() => startRename(player)} className={neutral} aria-label="Переименовать игрока"><Edit2 size={14}/></button>
                          </>
                        )}
                        <span className={`ml-auto px-2 py-1 rounded-md text-[11px] font-semibold ${player.isEliminated ? 'bg-[var(--bunker-danger-bg)] text-[var(--bunker-danger)]' : 'bg-[var(--bunker-surface-alt)] text-[var(--bunker-muted)]'}`}>{player.isEliminated ? 'ВЫБЫЛ' : 'В ИГРЕ'}</span>
                      </div>
                      <p className="mt-2 text-xs text-[var(--bunker-muted)]">На общем табло видны только раскрытые карты.</p>
                      {editingPlayerId === player.id && renameError && <p role="alert" className="mt-2 text-xs text-[var(--bunker-danger)]">{renameError}</p>}
                      {!!player.statuses?.length && <div className="mt-3 flex flex-wrap gap-1.5">{player.statuses.map((st, i) => <span key={i} className="inline-flex max-w-full items-center gap-1 rounded-md bg-[var(--bunker-selected)] text-xs px-2 py-1"><span className="break-words min-w-0">{st}</span><button type="button" aria-label={'Снять статус «'+st+'»'} onClick={() => onUpdateSession({...session, players: session.players.map(p => p.id === player.id ? {...p, statuses:p.statuses?.filter((_, j) => i !== j)} : p)})} className="shrink-0 p-1"><X size={14}/></button></span>)}</div>}
                    </div>
                    {/* All existing mutations remain explicit and target only the selected player. */}
                    <div className="border-b border-[var(--bunker-border)] px-3 sm:px-4 py-3 space-y-2">
                      <button type="button" onClick={() => nextCard && onToggleCard(nextCard.id,true)} disabled={!nextCard} className={primary + ' w-full'} title={nextCard?.label}>{nextCard ? 'Открыть следующую карту' : 'Все характеристики открыты'}</button>
                      <div className="grid grid-cols-2 gap-2">
                        <button type="button" onClick={() => handleCopyPlayerDossier(player)} className={neutral}><Copy size={14}/>{copiedPlayerId===player.id ? 'Скопировано!' : 'Копировать досье'}</button>
                        <button type="button" onClick={() => toggleEliminated(player)} className={player.isEliminated ? neutral : danger}><Skull size={15}/>{player.isEliminated ? 'Вернуть в игру' : 'Исключить'}</button>
                        <button type="button" onClick={() => onPlayerCardsAll(player.id,true)} className={neutral}><CheckCheck size={14}/> Открыть все</button>
                        <button type="button" onClick={() => onPlayerCardsAll(player.id,false)} className={neutral}><EyeOff size={14}/> Закрыть все</button>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={() => handleOpenDistribute(player.id)} className={neutral}><Copy size={14}/> Раздать текстом</button>
                        <button type="button" onClick={() => handleRemovePlayer(player)} disabled={!!cannotRemove || isRemovingPlayerId===player.id} title={cannotRemove ?? 'Удалить игрока из партии'} className={danger}><Trash2 size={14}/> Удалить</button>
                      </div>
                      {cannotRemove && <p className="text-xs text-[var(--bunker-muted)]">{cannotRemove}</p>}
                      {/* Historical results are repairable; new admission is only offered when the final threshold is reached. */}
                      {player.inBunker && (
                        <button type="button" onClick={() => toggleInBunker(player)} className={neutral + ' w-full'} title="Снять сохранённую отметку результата"><ShieldCheck size={15}/> Снять финальную отметку</button>
                      )}
                      {!player.inBunker && finalReady && !player.isEliminated && (
                        <details className="text-xs border border-[var(--bunker-border)] p-2 rounded-md">
                          <summary className="cursor-pointer font-semibold">Финальный результат</summary>
                          <p className="mt-2 text-[var(--bunker-muted)]">Осталось не больше игроков, чем мест. Итог отмечается ведущим после завершения обсуждения.</p>
                          <button type="button" disabled={isFull} onClick={() => { if(window.confirm('Зафиксировать итог для «'+player.name+'»?')) void toggleInBunker(player); }} className={neutral+' w-full mt-2'}><ShieldCheck size={14}/> Отметить результат</button>
                        </details>
                      )}
                    </div>
                    {/* Full existing card views retain descriptions, visibility, copied peeks, perk apply/revoke controls. */}
                    {['Характеристики','Перки'].map((group, i) => {
                      const cards = player.cards.filter(card => i ? card.label.startsWith('Перк') : !card.label.startsWith('Перк'));
                      if (!cards.length) return null;
                      return (
                        <div key={group} className="p-3 sm:p-4 space-y-2">
                          <div className="flex items-center justify-between gap-2"><h4 className="font-bold text-sm">{group}</h4><span className="text-xs font-mono text-[var(--bunker-muted)]">{cards.filter(c => c.revealed).length}/{cards.length} открыто</span></div>
                          {cards.map(card => (
                            <PlayerCardItem
                              perksEnabled={session.deckId !== 'halloween'}
                              key={card.id}
                              card={card}
                              role="host"
                              onToggleReveal={(cardId, rev) => onToggleCard(cardId, rev)}
                              onTogglePerk={card.perk_used && !canSelectForUndo(session, card) ? undefined : (cardId, used) => {
                                if (!used) handleRevokePerk(cardId);
                                else setActivePerkModal({ card, owner: player });
                              }}
                              onOpenPerkModal={(c) => setActivePerkModal({ card: c, owner: player })}
                            />
                          ))}
                        </div>
                      );
                    })}
                  </section>
                );
              })()}
            </div>
          )}

          <section id="host-settings" aria-labelledby="host-settings-heading" className={panel + ' p-4 sm:p-5 scroll-mt-24'}>
            <h2 id="host-settings-heading" className="text-lg font-bold mb-4 flex items-center gap-2"><Sliders size={18}/> Настройка партии</h2>
        {/* Session Settings Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 items-end">
          <div>
            <label htmlFor="host-player-count" className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">
              Игроков (2 - 30): <span className="text-rose-400 font-mono text-sm">{playerCount}</span>
            </label>
            <input
              type="range"
              id="host-player-count"
              min={2}
              max={30}
              value={playerCount}
              onChange={(e) => setPlayerCount(Number(e.target.value))}
              className="w-full accent-rose-500 cursor-pointer"
            />
          </div>

          <div>
            <label htmlFor="host-perk-count" className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">
              Перков на игрока (0 - 5): <span className="text-pink-400 font-mono text-sm">{perksPerPlayer}</span>
            </label>
            <input
              type="range"
              id="host-perk-count"
              min={0}
              max={5}
              value={perksPerPlayer}
              onChange={(e) => setPerksPerPlayer(Number(e.target.value))}
              className="w-full accent-pink-500 cursor-pointer"
            />
          </div>

          <div>
            <button
              onClick={handleGenerate}
              disabled={isGenerating}
              className={primary + ' w-full'}
            >
              <RotateCw className={`w-4 h-4 ${isGenerating ? 'animate-spin' : ''}`} />
              <span>{session ? 'Перераздать партию' : 'Сгенерировать партию'}</span>
            </button>
          </div>

          <div>
            {session && (
              <button
                onClick={() => onPost('/api/session/clear')}
                className={danger + ' w-full'}
              >
                <Trash2 className="w-4 h-4" />
                <span>Очистить стол</span>
              </button>
            )}
          </div>
        </div>

        {/* Theme & deck switcher */}
        <div className="mt-4 pt-4 border-t border-slate-800">
          <div className="flex flex-col lg:flex-row lg:items-center gap-3">
            <div className="md:w-64 shrink-0">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
                <Palette className="w-4 h-4 text-rose-400" />
                <span>Оформление игры и колода</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Тема игры синхронизируется у участников, колода меняется со следующей раздачи. Светлая и тёмная палитры — личный выбор.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2 flex-1" role="radiogroup" aria-label="Оформление">
              {Object.values(THEMES).map((t) => {
                const isActive = t.id === theme;
                return (
                  <button
                    key={t.id}
                    role="radio"
                    aria-checked={isActive}
                    onClick={() => !isActive && onPost('/api/settings/theme', { theme: t.id, expectedTheme: theme })}
                    className={`px-3 py-2.5 rounded-xl border text-left flex items-center gap-2.5 transition-all cursor-pointer ${
                      isActive
                        ? 'bg-rose-950/50 border-rose-500 text-[var(--bunker-text)] shadow-sm'
                        : 'bg-slate-800/60 border-slate-700 text-slate-300 hover:border-slate-500 hover:bg-slate-800'
                    }`}
                  >
                    <span className="text-xl leading-none">{t.icon}</span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-bold truncate">{t.name}</span>
                      <span className="block text-[11px] text-slate-400">{t.deckName}</span>
                    </span>
                    {isActive && <Check className="w-4 h-4 text-rose-400 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>

          {session && sessionDeck !== theme && (
            <div className="mt-3 p-2.5 rounded-lg bg-amber-950/50 border border-amber-800/60 text-amber-200 text-xs flex items-start gap-2">
              <Info className="w-4 h-4 text-amber-400 shrink-0 mt-px" />
              <span>
                Текущая партия разыграна картами «{THEMES[sessionDeck].name}». Нажмите «Перераздать партию», чтобы получить карты «{themeInfo.name}».
              </span>
            </div>
          )}
        </div>
          </section>
        </div>
      </div>
      {/* Interactive Perk Execution Modal */}
      {activePerkModal && (
        <PerkActionModal
          isOpen={!!activePerkModal}
          perkCard={activePerkModal.card}
          ownerPlayer={activePerkModal.owner}
          session={session}
          onClose={() => setActivePerkModal(null)}
          onApplyPerk={handleExecutePerkAction}
        />
      )}

      {/* Add Player Mid-Game Modal */}
      {isAddPlayerModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-4 bg-black/80 backdrop-blur-sm animate-fade-in" onKeyDown={e => { if(e.key === "Escape") setIsAddPlayerModalOpen(false); }}>
          <div role="dialog" aria-modal="true" aria-labelledby="host-add-player-title" className="bg-slate-900 border border-slate-700 rounded-2xl max-w-md w-full p-4 sm:p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-emerald-950 border border-emerald-800 text-emerald-400 flex items-center justify-center">
                  <UserPlus className="w-4 h-4" />
                </div>
                <div>
                  <h3 id="host-add-player-title" className="text-base font-bold text-white">Добавить нового игрока</h3>
                  <p className="text-xs text-slate-400">По ходу текущей партии</p>
                </div>
              </div>
              <button
                onClick={() => setIsAddPlayerModalOpen(false)}
                aria-label="Закрыть окно добавления игрока"
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="host-new-player-name" className="block text-xs font-semibold text-slate-300 mb-1">
                  Имя нового участника:
                </label>
                <input
                  type="text"
                  id="host-new-player-name"
                  placeholder={`Игрок ${(session?.players?.length || 0) + 1}`}
                  value={newPlayerName}
                  onChange={(e) => setNewPlayerName(e.target.value)}
                  maxLength={MAX_NAME_LENGTH}
                  onKeyDown={(e) => e.key === 'Enter' && handleAddPlayer()}
                  autoFocus
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>

              {addError && <p role="alert" className="text-sm text-rose-300">{addError}</p>}
              <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800/80 text-xs text-slate-400 space-y-1.5">
                <div className="flex items-center gap-1.5 text-emerald-400 font-semibold">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Гарантия уникальности карт</span>
                </div>
                <p>
                  Игрок получит шесть уникальных характеристик. Перков на игрока — {session?.perksPerPlayer ?? 2}. После первых 30 перков они могут повторяться у разных игроков.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsAddPlayerModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={handleAddPlayer}
                disabled={isAddingPlayer}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs sm:text-sm flex items-center gap-1.5 shadow-md shadow-emerald-950 transition-all disabled:opacity-50 cursor-pointer"
              >
                {isAddingPlayer ? (
                  <>
                    <RotateCw className="w-4 h-4 animate-spin" />
                    <span>Вытягиваем карты...</span>
                  </>
                ) : (
                  <>
                    <UserPlus className="w-4 h-4" />
                    <span>Добавить за стол</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Cards Distribution Modal */}
      <QuickDistributeModal
        isOpen={isDistributeModalOpen}
        onClose={() => setIsDistributeModalOpen(false)}
        session={session}
        initialPlayerId={distributeInitialPlayerId}
      />

    </div>
  );
}
