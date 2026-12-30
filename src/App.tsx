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
import { ApiError, BoardState, getGmToken, MutationResult, PostSession, request, setGmToken } from './api';

export default function App() {
  const [role, setRole] = useState<Role>('player');
  const [gmToken, setGmTokenState] = useState<string | null>(getGmToken);
  const viewerToken = role === 'host' ? gmToken : null;

  const [board, setBoard] = useState<BoardState | null>(null);
  const [theme, setTheme] = useState<ThemeId>(readCachedTheme);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDeckModal, setShowDeckModal] = useState(false);
  const [showRulesModal, setShowRulesModal] = useState(false);
  const [showTimer, setShowTimer] = useState(false);
  const session = board?.session ?? null;
  const deckId = session ? session.deckId ?? 'it' : theme;

  // Ответ из предыдущей роли не должен вернуть закрытые карты после выхода.
  const viewId = useRef(0);
  const readId = useRef(0);
  const resetView = useCallback(() => {
    viewId.current++;
    readId.current++;
    setBoard(null);
    setIsRefreshing(false);
    setShowTimer(false);
    setError(null);
  }, []);

  const selectRole = (next: Role) => {
    if (next === role) return;
    resetView();
    setRole(next);
  };

  const expireLogin = useCallback(() => {
    resetView();
    setGmToken(null);
    setGmTokenState(null);
    setError('Срок входа ведущего истёк. Войдите снова.');
  }, [resetView]);

  const applyServerState = useCallback((data: BoardState) => {
    setBoard(data);
    if (isThemeId(data.theme)) setTheme(data.theme);
  }, []);

  const fetchSession = useCallback(async (manual = false) => {
    const id = ++readId.current;
    const view = viewId.current;
    if (manual) {
      setIsRefreshing(true);
      setError(null);
    }
    try {
      const state = await request<BoardState>('/api/session', viewerToken);
      if (id === readId.current && view === viewId.current) applyServerState(state);
    } catch (err) {
      if (id !== readId.current || view !== viewId.current) return;
      if (viewerToken && err instanceof ApiError && err.status === 401) expireLogin();
      else setError('Не удалось обновить партию. Проверьте подключение и обновите табло.');
    } finally {
      if (manual) setIsRefreshing(false);
    }
  }, [viewerToken, applyServerState, expireLogin]);

  // У EventSource нет заголовка Authorization. Поток всегда публичный,
  // ведущий при изменениях запрашивает полную партию отдельным запросом.
  useEffect(() => {
    const source = typeof EventSource === 'undefined' ? null : new EventSource('/api/events');
    const view = viewId.current;
    const onMessage = (event: MessageEvent) => {
      if (view !== viewId.current) return;
      if (viewerToken) {
        void fetchSession();
        return;
      }
      try {
        const state: BoardState = JSON.parse(event.data);
        readId.current++;
        applyServerState(state);
      } catch {
        void fetchSession();
      }
    };
    if (source) source.onmessage = onMessage;
    void fetchSession();
    const fallback = setInterval(() => fetchSession(), source ? 30_000 : 3_000);
    return () => {
      source?.close();
      clearInterval(fallback);
      readId.current++;
    };
  }, [role, viewerToken, fetchSession, applyServerState]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.title = `${THEMES[theme].name} — Панель ведущего и табло игроков`;
    cacheTheme(theme);
  }, [theme]);

  const handleHostLogin = async (password: string): Promise<string | null> => {
    const view = viewId.current;
    try {
      const data = await request<{ token: string }>('/api/auth/gm', null, { password });
      if (!data.token || view !== viewId.current) return 'Повторите вход.';
      resetView();
      setGmToken(data.token);
      setGmTokenState(data.token);
      return null;
    } catch (e) {
      return e instanceof ApiError ? e.message : 'Не удалось связаться с сервером.';
    }
  };

  const handleHostLogout = async () => {
    resetView();
    setGmToken(null);
    setGmTokenState(null);
    setRole('player');
    try {
      await request('/api/auth/logout', gmToken, {});
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) {
        setError('Вы вышли на этом устройстве. Сервер не подтвердил завершение сеанса.');
      }
    }
  };

  // Все изменения отправляем один раз и показываем только после подтверждения записи.
  const postSession: PostSession = async (path, body = {}) => {
    if (!viewerToken || !board) return { error: 'Войдите как ведущий.' };
    const view = viewId.current;
    const read = readId.current;
    setError(null);
    try {
      const data = await request<MutationResult>(path, viewerToken, {
        ...body,
        revision: session?.revision ?? null,
      });
      if (view !== viewId.current) return data;
      if (read !== readId.current) {
        // Параллельно пришло уведомление или выполнялось обновление. Берём
        // последнюю версию, чтобы запоздалый ответ не подменил свежую партию.
        void fetchSession();
      } else {
        readId.current++;
        applyServerState({
          ...board,
          session: data.session === undefined ? session : data.session,
          theme: data.theme ?? theme,
        });
      }
      return data;
    } catch (e) {
      const message = e instanceof ApiError ? e.message : 'Сервер не подтвердил сохранение. Обновите табло.';
      if (view === viewId.current) {
        if (e instanceof ApiError && e.status === 401) expireLogin();
        else {
          setError(message);
          void fetchSession();
        }
      }
      return { error: message };
    }
  };

  const handleUpdateTimer = async (action: string, payload?: object) => {
    await postSession('/api/session/timer', { action, ...payload });
  };

  return (
    <ThemeContext.Provider value={THEMES[theme]}>
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-rose-600 selection:text-white">
      {theme === 'halloween' && <HalloweenDecor />}
      {theme === 'christmas' && <ChristmasDecor />}

      {/* Top Navbar */}
      <Header
        role={role}
        onSelectRole={selectRole}
        roomsEnabled={!!board?.roomsEnabled}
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
      {showTimer && viewerToken && session && (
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

      {error && (
        <div role="alert" className="fixed bottom-5 left-1/2 -translate-x-1/2 w-[90%] max-w-lg z-[60] gap-2 p-3 shadow-lg rounded-xl bg-rose-950 border border-rose-800 text-rose-200 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400" />
            <span>{error}</span>
          </div>
          <button aria-label="Закрыть сообщение" onClick={() => setError(null)} className="text-slate-400 hover:text-white">
            ✕
          </button>
        </div>
      )}

      {/* Main Container */}
      <main className={`relative z-10 flex-1 max-w-[1600px] mx-auto w-full px-4 sm:px-6 py-6 ${theme === 'christmas' ? 'pt-9' : ''}`}>
        {/* Active Game Display */}
        {!board ? (
          <div className="flex flex-col items-center justify-center py-24 text-slate-400 space-y-3">
            <div className="w-8 h-8 border-2 border-rose-500 border-t-transparent rounded-full animate-spin" />
            <p className="text-sm font-medium">Подключение к бункеру...</p>
            {error && <button onClick={() => fetchSession(true)} className="text-rose-300 underline">Повторить</button>}
          </div>
        ) : role === 'host' ? (
          !viewerToken ? (
            <HostLogin
              onLogin={handleHostLogin}
              onCancel={() => selectRole('player')}
            />
          ) : (
            <HostPanel
              key={session?.generation_id ?? 'empty'}
              session={session}
              onLogout={handleHostLogout}
              onPost={postSession}
              onUpdateTimer={handleUpdateTimer}
              theme={theme}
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
                  onClick={() => selectRole('host')}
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
