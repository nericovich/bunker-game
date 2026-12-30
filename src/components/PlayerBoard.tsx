import React, { useState } from 'react';
import { GameTimer, Player, WorldCard, isTimerVisible } from '../types';
import { WorldSection } from './WorldSection';
import { PlayerCardItem } from './PlayerCardItem';
import { RoundTimer } from './RoundTimer';
import { useTheme } from '../themeContext';
import { THEMES, type ThemeId } from '../themes';
import { ChristmasBanner } from './ChristmasDecor';
import { ChevronDown, ChevronUp, UsersRound, RefreshCw, ChevronsDownUp, ChevronsUpDown } from 'lucide-react';
import './command-scoreboard.css';

interface PlayerBoardProps {
  deckId: ThemeId;
  world: WorldCard[];
  players: Player[];
  timer?: GameTimer;
  onRefresh?: () => void;
  isRefreshing?: boolean;
}

export function PlayerBoard({
  deckId,
  world,
  players,
  timer,
  onRefresh,
  isRefreshing = false,
}: PlayerBoardProps) {
  const theme = useTheme();
  const christmas = theme.id === 'christmas';
  // A compact overview fits large parties. Expand a dossier to inspect its descriptions.
  const [expandedPlayers, setExpandedPlayers] = useState<Record<string, boolean>>({});
  const activeCount = players.filter((player) => !player.isEliminated).length;
  // Legacy GameSession has no final phase. The old inBunker flag does not
  // establish any early admission; capacity is a rule, never an occupancy meter.
  const capacity = Math.floor(players.length / 2);
  const Heading = christmas ? 'h2' : 'h1';

  const togglePlayer = (id: string) => {
    setExpandedPlayers((previous) => ({ ...previous, [id]: !previous[id] }));
  };
  const expandAll = () => {
    const next: Record<string, boolean> = {};
    players.forEach((player) => { next[player.id] = true; });
    setExpandedPlayers(next);
  };
  const collapseAll = () => setExpandedPlayers({});

  return (
    <div className="command-board">
      {christmas && (
        <div className="command-board__season-banner">
          <ChristmasBanner label="Табло игроков" />
        </div>
      )}
      <section className="command-board__hero" aria-label="Сведения о партии">
        <div className="command-board__intro">
          <div className="command-board__eyebrow">
            <span aria-hidden="true">{theme.icon}</span>
            <span>ТАБЛО ИГРОКОВ / {THEMES[deckId].name}</span>
          </div>
          <Heading className="command-board__title">Кому достанется место?</Heading>
          <div className="command-board__counts">
            <span><strong data-testid="public-active">{activeCount}</strong> в игре</span>
            <span aria-hidden="true">·</span>
            <span><strong data-testid="public-eliminated">{players.length - activeCount}</strong> выбыли</span>
          </div>
          <p className="command-board__hint">Характеристики открываются ведущим по ходу партии.</p>
        </div>
        <div className="command-board__round">
          <div className="command-board__capacity">
            <span className="command-board__eyebrow">ВМЕСТИМОСТЬ</span>
            <strong data-testid="public-capacity" data-capacity={capacity}>{String(capacity).padStart(2, '0')}</strong>
            <span>мест в бункере</span>
          </div>
          {timer && isTimerVisible(timer) && (
            <div className="command-board__timer">
              <RoundTimer role="player" timer={timer} />
            </div>
          )}
        </div>
      </section>

      {theme.id !== deckId && (
        <p className="command-board__notice">
          Текущая партия продолжается с картами «{THEMES[deckId].name}». Новая колода появится при следующей раздаче.
        </p>
      )}

      <section className="command-board__world" aria-label="Мир партии">
        <WorldSection worldCards={world} role="player" />
      </section>

      <section className="command-board__players" aria-labelledby="command-board-heading">
        <div className="command-board__player-toolbar">
          <h2 id="command-board-heading">
            <UsersRound size={20} aria-hidden="true" />
            <span>Игроки</span>
            <span className="command-board__total">{players.length}</span>
          </h2>
          <div className="command-board__actions">
            {onRefresh && (
              <button type="button" onClick={onRefresh} disabled={isRefreshing}>
                <RefreshCw size={15} aria-hidden="true" className={isRefreshing ? 'animate-spin' : ''} />
                Обновить
              </button>
            )}
            <button type="button" onClick={expandAll}>
              <ChevronsUpDown size={16} aria-hidden="true" />
              Развернуть всех
            </button>
            <button type="button" onClick={collapseAll}>
              <ChevronsDownUp size={16} aria-hidden="true" />
              Свернуть
            </button>
          </div>
        </div>
        {players.length === 0 && <p className="command-board__empty">На табло ещё нет игроков.</p>}
        <div className="command-board__grid">
          {players.map((player, idx) => {
            const revealedCards = player.cards.filter((card) => card.revealed);
            const revealed = revealedCards.length;
            const total = player.cards.length;
            const expanded = !!expandedPlayers[player.id];
            const panelId = 'command-player-details-' + idx;

            return (
              <article
                key={player.id || idx}
                className={'command-board__player' + (player.isEliminated ? ' command-board__player--eliminated' : '')}
                data-testid="public-player"
                data-status={player.isEliminated ? 'eliminated' : 'active'}
              >
                <button
                  type="button"
                  onClick={() => togglePlayer(player.id)}
                  aria-expanded={expanded}
                  aria-controls={panelId}
                  className="command-board__player-heading"
                >
                  <span className="command-board__number" aria-hidden="true">{String(idx + 1).padStart(2, '0')}</span>
                  <span className="command-board__name">{player.name}</span>
                  {expanded
                    ? <ChevronUp size={19} aria-hidden="true" />
                    : <ChevronDown size={19} aria-hidden="true" />}
                </button>

                <div className="command-board__card-body">
                  <div className="command-board__meta">
                    <div className={'command-board__status' + (player.isEliminated ? ' command-board__status--eliminated' : '')}>
                      <span aria-hidden="true" />{player.isEliminated ? 'Выбыл' : 'В игре'}
                    </div>
                    <div
                      className="command-board__progress"
                      aria-label={`Открыто ${revealed} из ${total} характеристик`}
                    >
                      <span data-testid="public-reveal-count">{revealed}/{total}</span>
                      <span className="command-board__bars" aria-hidden="true">
                        {player.cards.map((card, index) => (
                          <i key={card.id || index} className={card.revealed ? 'command-board__bar--revealed' : undefined} />
                        ))}
                      </span>
                    </div>
                  </div>
                  {!!player.statuses?.length && (
                    <ul className="command-board__statuses" aria-label="Активные эффекты">
                      {player.statuses.map((status, index) => <li key={index}>{status}</li>)}
                    </ul>
                  )}
                  {/* Compact view must never display a title from an unrevealed card. */}
                  {!expanded && (revealedCards.length > 0 ? (
                    <ul className="command-board__revealed">
                      {revealedCards.map((card) => (
                        <li key={card.id}>
                          <span>{card.label}</span>
                          <strong>{card.title}</strong>
                          {card.label.startsWith('Перк') && card.perk_used && (
                            <span className="command-board__applied">Перк применён</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : <p className="command-board__locked">Характеристики пока не раскрыты</p>)}
                </div>

                <div id={panelId} hidden={!expanded} className="command-board__details">
                  {expanded && player.cards.map((card) => (
                    <PlayerCardItem
                      key={card.id}
                      role="player"
                      card={{
                        id: card.id,
                        label: card.label,
                        revealed: card.revealed,
                        title: card.revealed ? card.title : '',
                        description: card.revealed ? card.description : '',
                        perk_used: card.revealed ? card.perk_used : undefined,
                      }}
                    />
                  ))}
                </div>
              </article>
            );
          })}
        </div>
      </section>
      <p className="command-board__footer">На табло только открытые характеристики игроков. Скрытые карты остаются закрытыми.</p>
    </div>
  );
}
