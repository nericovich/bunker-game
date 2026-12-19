import React, { useState, useEffect, useCallback, useRef } from 'react';
import { GameSession, Role } from './types';
import { Header } from './components/Header';
import { PlayerBoard } from './components/PlayerBoard';
import { HostPanel } from './components/HostPanel';
import { HostLogin } from './components/HostLogin';
import { DeckViewerModal } from './components/DeckViewerModal';
import { GameRulesModal } from './components/GameRulesModal';
import { RoundTimer } from './components/RoundTimer';
import { HalloweenDecor } from './components/HalloweenDecor';
import { ChristmasDecor } from './components/ChristmasDecor';
import { BookCheck, AlertCircle, Sparkles } from 'lucide-react';
import { isThemeId, ThemeId, THEMES } from './themes';
import { ThemeContext, readCachedTheme, cacheTheme } from './themeContext';

export default function App() {
  const [role, setRole] = useState<Role>('player');
  const [isHostAuthenticated, setIsHostAuthenticated] = useState<boolean>(() => {
    return sessionStorage.getItem('bunker_gm_auth') === 'true';
  });

  const [session, setSession] = useState<GameSession | null>(null);
  const [theme, setTheme] = useState<ThemeId>(readCachedTheme);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [showDeckModal, setShowDeckModal] = useState<boolean>(false);
  const [showRulesModal, setShowRulesModal] = useState<boolean>(false);
  const [showTimer, setShowTimer] = useState<boolean>(false);
  const deckId = session ? session.deckId ?? 'it' : theme;

  const lastGenIdRef = useRef<number | null>(null);

  // Fetch session
  const fetchSession = useCallback(async (isManual = false) => {
    if (isManual) setIsRefreshing(true);
    try {
      const res = await fetch('/api/session');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setSession(data.session);
      if (isThemeId(data.theme)) setTheme(data.theme);
      lastGenIdRef.current = data.session?.generation_id || null;
      setError(null);
    } catch (err: any) {
      console.warn('Failed to fetch session', err);
      if (isManual) setError('Не удалось связаться с сервером партии');
    } finally {
      setIsLoading(false);
      if (isManual) setIsRefreshing(false);
    }
  }, []);

  // Initial load
  useEffect(() => {
    fetchSession();
  }, [fetchSession]);

  // Periodic polling for player & host sync
  useEffect(() => {
    const interval = setInterval(() => {
      // Background poll
      fetch('/api/session')
        .then((res) => res.json())
        .then((data) => {
          if (isThemeId(data.theme)) setTheme(data.theme);
          setSession((prev) => {
            // Only update if changed
            if (JSON.stringify(prev) !== JSON.stringify(data.session)) {
              return data.session;
            }
            return prev;
          });
        })
        .catch(() => {});
    }, 2500);

    return () => clearInterval(interval);
  }, []);

  // Apply theme to the whole document (CSS palette overrides live in index.css)
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.title = `${THEMES[theme].name} — Панель ведущего и табло игроков`;
    cacheTheme(theme);
  }, [theme]);

  // Host switches theme for all players
  const handleChangeTheme = async (next: ThemeId) => {
    const prevTheme = theme;
    setTheme(next);
    try {
      const res = await fetch('/api/settings/theme', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme: next }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      console.error('Failed to change theme', e);
      setTheme(prevTheme);
      setError('Не удалось сменить оформление');
    }
  };

  // Host Login
  const handleHostLogin = async (password: string): Promise<boolean> => {
    try {
      const res = await fetch('/api/auth/gm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await res.json();
      if (data.success) {
        setIsHostAuthenticated(true);
        sessionStorage.setItem('bunker_gm_auth', 'true');
        return true;
      }
      return false;
    } catch (e) {
      console.error(e);
      return false;
    }
  };

  const handleHostLogout = () => {
    setIsHostAuthenticated(false);
    sessionStorage.removeItem('bunker_gm_auth');
    setRole('player');
  };

  // Generate session
  const handleGenerateSession = async (playerCount: number, perksPerPlayer: number) => {
    try {
      setIsRefreshing(true);
      setError(null);
      const res = await fetch('/api/session/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerCount, perksPerPlayer }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `HTTP ${res.status}`);
      }
      const data = await res.json();
      if (data.session) {
        setSession(data.session);
        setError(null);
      } else {
        throw new Error('Сервер не вернул данные партии');
      }
    } catch (e: any) {
      console.error(e);
      setError(`Ошибка при генерации партии: ${e?.message || 'Неизвестная ошибка'}`);
    } finally {
      setIsRefreshing(false);
    }
  };

  // Clear session
  const handleClearSession = async () => {
    try {
      setIsRefreshing(true);
      await fetch('/api/session/clear', { method: 'POST' });
      setSession(null);
    } catch (e) {
      console.error(e);
      setError('Ошибка при очистке стола');
    } finally {
      setIsRefreshing(false);
    }
  };

  // Toggle card reveal or perk
  const handleToggleCard = async (cardId: string, revealed?: boolean, perkUsed?: boolean) => {
    // Optimistic local update
    setSession((prev) => {
      if (!prev) return prev;
      const updated = { ...prev };
      // Check world
      updated.world = updated.world.map((w) =>
        w.id === cardId ? { ...w, revealed: revealed ?? w.revealed } : w
      );
      // Check players
      updated.players = updated.players.map((p) => ({
        ...p,
        cards: p.cards.map((c) => {
          if (c.id === cardId) {
            return {
              ...c,
              revealed: revealed !== undefined ? revealed : c.revealed,
              perk_used: perkUsed !== undefined ? perkUsed : c.perk_used,
            };
          }
          return c;
        }),
      }));
      return updated;
    });

    try {
      const res = await fetch('/api/session/toggle-card', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cardId, revealed, perkUsed }),
      });
      const data = await res.json();
      if (data.session) setSession(data.session);
    } catch (e) {
      console.error('Failed to toggle card', e);
      fetchSession();
    }
  };

  // Player cards all reveal/hide
  const handlePlayerCardsAll = async (playerId: string, revealed: boolean) => {
    setSession((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        players: prev.players.map((p) =>
          p.id === playerId
            ? {
                ...p,
                cards: p.cards.map((c) => ({ ...c, revealed })),
              }
            : p
        ),
      };
    });

    try {
      const res = await fetch('/api/session/player-cards-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId, revealed }),
      });
      const data = await res.json();
      if (data.session) setSession(data.session);
    } catch (e) {
      console.error(e);
      fetchSession();
    }
  };

  // Update whole session (e.g. rename player, eliminate player)
  const handleUpdateSession = async (updatedSession: GameSession) => {
    setSession(updatedSession);
    try {
      const res = await fetch('/api/session/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: updatedSession }),
      });
      const data = await res.json();
      if (data.session) setSession(data.session);
    } catch (e) {
      console.error('Failed to update session', e);
      fetchSession();
    }
  };

  // Synchronized Timer handler (Host-only control)
  const handleUpdateTimer = async (
    action: 'start' | 'pause' | 'reset' | 'set_time' | 'add_time',
    payload?: { initialSeconds?: number; remainingSeconds?: number; deltaSeconds?: number; startImmediately?: boolean }
  ) => {
    const now = Date.now();
    // Optimistic local state update
    setSession((prev) => {
      if (!prev) return prev;
      const currentTimer = prev.timer ? { ...prev.timer } : {
        initialSeconds: 60,
        remainingSeconds: 60,
        endsAt: null,
        isRunning: false,
      };

      if (action === 'start') {
        const secs = payload?.remainingSeconds ?? currentTimer.remainingSeconds ?? currentTimer.initialSeconds ?? 60;
        currentTimer.isRunning = true;
        currentTimer.endsAt = now + secs * 1000;
        currentTimer.remainingSeconds = secs;
      } else if (action === 'pause') {
        if (currentTimer.isRunning && currentTimer.endsAt) {
          currentTimer.remainingSeconds = Math.max(0, Math.ceil((currentTimer.endsAt - now) / 1000));
        } else if (payload?.remainingSeconds !== undefined) {
          currentTimer.remainingSeconds = payload.remainingSeconds;
        }
        currentTimer.isRunning = false;
        currentTimer.endsAt = null;
      } else if (action === 'reset') {
        const initSec = payload?.initialSeconds || currentTimer.initialSeconds || 60;
        currentTimer.isRunning = false;
        currentTimer.endsAt = null;
        currentTimer.remainingSeconds = initSec;
        currentTimer.initialSeconds = initSec;
      } else if (action === 'set_time') {
        const initSec = Math.max(5, Math.min(3600, payload?.initialSeconds || 60));
        currentTimer.initialSeconds = initSec;
        currentTimer.remainingSeconds = initSec;
        if (payload?.startImmediately) {
          currentTimer.isRunning = true;
          currentTimer.endsAt = now + initSec * 1000;
        } else {
          currentTimer.isRunning = false;
          currentTimer.endsAt = null;
        }
      } else if (action === 'add_time') {
        const delta = payload?.deltaSeconds || 30;
        if (currentTimer.isRunning && currentTimer.endsAt) {
          currentTimer.endsAt += delta * 1000;
          const left = Math.max(0, Math.ceil((currentTimer.endsAt - now) / 1000));
          currentTimer.remainingSeconds = left;
          currentTimer.initialSeconds = Math.max(currentTimer.initialSeconds, left);
        } else {
          const cur = currentTimer.remainingSeconds ?? currentTimer.initialSeconds ?? 60;
          const newSec = Math.max(5, Math.min(3600, cur + delta));
          currentTimer.remainingSeconds = newSec;
          currentTimer.initialSeconds = Math.max(currentTimer.initialSeconds, newSec);
        }
      }
      return { ...prev, timer: currentTimer };
    });

    try {
      const res = await fetch('/api/session/timer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          initialSeconds: payload?.initialSeconds,
          remainingSeconds: payload?.remainingSeconds,
          deltaSeconds: payload?.deltaSeconds,
          startImmediately: payload?.startImmediately,
        }),
      });
      const data = await res.json();
      if (data.session) setSession(data.session);
    } catch (e) {
      console.error('Failed to sync timer with server', e);
    }
  };

  return (
    <ThemeContext.Provider value={THEMES[theme]}>
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-rose-600 selection:text-white">
      {theme === 'halloween' && <HalloweenDecor />}
      {theme === 'christmas' && <ChristmasDecor />}

      {/* Top Navbar */}
      <Header
        role={role}
        onSelectRole={(r) => setRole(r)}
        onOpenDeck={() => setShowDeckModal(true)}
        onOpenRules={() => setShowRulesModal(true)}
        onToggleTimer={() => setShowTimer(!showTimer)}
        showTimer={showTimer}
        onRefresh={() => fetchSession(true)}
        isRefreshing={isRefreshing}
        generationId={session?.generation_id}
        timer={session?.timer}
      />

      {/* Floating Timer Widget (Host only) */}
      {showTimer && role === 'host' && isHostAuthenticated && (
        <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 pt-3">
          <div className="max-w-md ml-auto">
            <RoundTimer
              role="host"
              timer={session?.timer}
              onUpdateTimer={handleUpdateTimer}
            />
          </div>
        </div>
      )}

      {/* Main Container */}
      <main className={`relative z-10 flex-1 max-w-7xl mx-auto w-full px-4 sm:px-6 py-6 ${theme === 'christmas' ? 'pt-9' : ''}`}>
        {error && (
          <div className="mb-4 p-3 rounded-xl bg-rose-950/80 border border-rose-800 text-rose-200 text-xs flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400" />
              <span>{error}</span>
            </div>
            <button onClick={() => setError(null)} className="text-slate-400 hover:text-white">
              ✕
            </button>
          </div>
        )}

        {/* Active Game Display */}
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-24 text-slate-400 space-y-3">
            <div className="w-8 h-8 border-2 border-rose-500 border-t-transparent rounded-full animate-spin" />
            <p className="text-sm font-medium">Подключение к бункеру...</p>
          </div>
        ) : role === 'host' ? (
          !isHostAuthenticated ? (
            <HostLogin
              onLogin={handleHostLogin}
              onCancel={() => setRole('player')}
            />
          ) : (
            <HostPanel
              session={session}
              onGenerate={handleGenerateSession}
              onClear={handleClearSession}
              onLogout={handleHostLogout}
              onToggleCard={handleToggleCard}
              onPlayerCardsAll={handlePlayerCardsAll}
              onUpdateSession={handleUpdateSession}
              onUpdateTimer={handleUpdateTimer}
              theme={theme}
              onChangeTheme={handleChangeTheme}
            />
          )
        ) : (
          /* Player View */
          !session ? (
            <div className="max-w-lg mx-auto my-12 p-6 bg-slate-900/80 border border-slate-800 rounded-2xl text-center shadow-xl backdrop-blur-md">
              {theme === 'christmas' ? <div className="christmas-art" /> : <div className="w-12 h-12 rounded-xl bg-slate-800 text-rose-400 flex items-center justify-center mx-auto mb-4">
                <Sparkles className="w-6 h-6" />
              </div>}
              <h2 className="text-xl font-bold text-white mb-2">Партия ещё не создана</h2>
              <p className="text-xs sm:text-sm text-slate-400 mb-6 leading-relaxed">
                {THEMES[theme].playersWaitText} Если вы ведущий, перейдите в режим ведущего для запуска игры.
              </p>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5">
                <button
                  onClick={() => setRole('host')}
                  className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs sm:text-sm shadow-md transition-all cursor-pointer"
                >
                  🔐 Войти как ведущий
                </button>
                <button
                  onClick={() => setShowRulesModal(true)}
                  className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <BookCheck className="w-4 h-4" />
                  <span>Правила игры</span>
                </button>
              </div>
            </div>
          ) : (
            <PlayerBoard
              deckId={deckId}
              world={session.world}
              players={session.players}
              timer={session.timer}
              onRefresh={() => fetchSession(true)}
              isRefreshing={isRefreshing}
            />
          )
        )}
      </main>

      {/* Footer */}
      <footer className="relative z-10 mt-auto border-t border-slate-900 py-4 text-center text-xs text-slate-600">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>Настольная игра «{THEMES[theme].name}» · Версия на 300 карт</span>
          <div className="flex items-center gap-3">
            <button
              onClick={() => setShowRulesModal(true)}
              className="text-slate-500 hover:text-slate-400 underline transition-colors"
            >
              Правила
            </button>
            <button
              onClick={() => setShowDeckModal(true)}
              className="text-slate-500 hover:text-slate-400 underline transition-colors"
            >
              Карты
            </button>
          </div>
        </div>
      </footer>

      {/* Modals */}
      <DeckViewerModal
        isOpen={showDeckModal}
        onClose={() => setShowDeckModal(false)}
        deckId={deckId}
      />

      <GameRulesModal
        deckId={deckId}
        playerCount={session?.playerCount ?? 6}
        isOpen={showRulesModal}
        onClose={() => setShowRulesModal(false)}
      />
    </div>
    </ThemeContext.Provider>
  );
}
