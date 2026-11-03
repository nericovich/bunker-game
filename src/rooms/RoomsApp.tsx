import React, { useEffect, useState } from "react";
import QRCode from "qrcode";
import { authHeaders, getGmToken, setGmToken } from "../api";
import { PHASE_NAMES, type RoomView } from "./types";
import type { Card } from "../types";
import { PerkActionModal } from "../components/PerkActionModal";
import "./rooms.css";

async function request(path: string, body?: unknown) {
  const response = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...authHeaders(),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok)
    throw new Error(result.error || "Не удалось выполнить запрос");
  return result;
}
export default function RoomsApp() {
  const params = new URLSearchParams(location.search);
  const [roomId] = useState(params.get("room") ?? "");
  const [view, setView] = useState<RoomView | null>(null);
  const [hostToken, setHostToken] = useState(getGmToken());
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState(params.get("code") ?? "");
  const [password, setPassword] = useState("");
  const [login, setLogin] = useState("");
  const [accountPassword, setAccountPassword] = useState("");
  const [account, setAccount] = useState<{
    name: string;
    login: string;
  } | null>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [rooms, setRooms] = useState<any[]>([]);
  const [deckId, setDeckId] = useState("it");
  const [capacity, setCapacity] = useState(3);
  const [perks, setPerks] = useState(2);
  const [target, setTarget] = useState("");
  const [seconds, setSeconds] = useState(60);
  const [qr, setQr] = useState("");
  const [recovery, setRecovery] = useState("");
  const [perk, setPerk] = useState<Card | null>(null);
  const [now, setNow] = useState(Date.now());
  const [offset, setOffset] = useState(0);
  const publicOnly = params.get("public") === "1";
  const base = `/api/play/rooms/${roomId}`;
  const receive = (data: RoomView) => {
    setView((old) =>
      old && old.id === data.id && old.revision > data.revision ? old : data,
    );
    const receivedAt = Date.now();
    setNow(receivedAt);
    setOffset(data.serverTime - receivedAt);
  };
  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setBusy(false);
    }
  }
  function openRoom(id: string) {
    location.href = `/play?room=${encodeURIComponent(id)}`;
  }
  async function refreshAccount() {
    const result = await request("/api/play/account");
    setAccount(result.account);
    if (result.account) setHistory((await request("/api/play/history")).games);
  }
  useEffect(() => {
    void act(refreshAccount);
  }, []);
  useEffect(() => {
    if (!hostToken) {
      setRooms([]);
      return;
    }
    request("/api/play/rooms")
      .then((data) => setRooms(data.rooms))
      .catch((e) => setError(e.message));
  }, [hostToken]);
  useEffect(() => {
    if (!roomId) return;
    let active = true;
    const query = new URLSearchParams();
    if (hostToken && !publicOnly) query.set("token", hostToken);
    if (publicOnly) query.set("public", "1");
    const source = new EventSource(`${base}/events?${query}`);
    source.onmessage = (event) => {
      if (active) {
        receive(JSON.parse(event.data));
        setConnected(true);
      }
    };
    source.onerror = () => {
      if (active) setConnected(false);
    };
    const reload = () =>
      request(`${base}${publicOnly ? "?public=1" : ""}`)
        .then((data) => {
          if (active) receive(data);
        })
        .catch((e) => {
          if (active) setError(e.message);
        });
    void reload();
    const fallback = setInterval(reload, 15_000);
    return () => {
      active = false;
      source.close();
      clearInterval(fallback);
    };
  }, [roomId, hostToken]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!view) return;
    document.documentElement.dataset.theme = view.theme;
    document.title = `Бункер — ${PHASE_NAMES[view.phase]} · ${view.code}`;
    QRCode.toDataURL(`${location.origin}/play?code=${view.code}`, {
      width: 180,
      margin: 1,
    })
      .then(setQr)
      .catch(() => {});
  }, [view?.code, view?.theme, view?.phase]);
  useEffect(() => {
    setTarget("");
  }, [view?.ballots.at(-1)?.id]);
  async function send(type: string, data: Record<string, unknown> = {}) {
    receive(
      await request(`${base}/command`, {
        type,
        revision: view?.revision,
        ...data,
      }),
    );
  }
  const me = view?.session?.players.find((p) => p.id === view.me);
  const seat = view?.seats.find((p) => p.id === view.me);
  const ballot = view?.ballots.at(-1);
  const playerName = (id: string) =>
    view?.seats.find((p) => p.id === id)?.name ?? id;
  const timeLeft = ballot
    ? Math.max(0, Math.ceil((ballot.endsAt - now - offset) / 1000))
    : 0;
  const hasVoted = ballot && Object.hasOwn(ballot, "myVote");
  const btn = (text: string, fn: () => Promise<void>, disabled = false) => (
    <button disabled={busy || disabled} onClick={() => void act(fn)}>
      {text}
    </button>
  );

  return (
    <main className="rooms-app">
      <header className="room-header">
        <a href="/play" className="room-brand">
          БУНКЕР <span>за общим столом</span>
        </a>
        <nav>
          <a href="/">Табло и ручное управление</a>
          {hostToken &&
            btn("Выйти из ведущего", async () => {
              setGmToken(null);
              setHostToken(null);
            })}
        </nav>
      </header>
      {error && (
        <div role="alert" className="room-error">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="room-note">
          {notice}
        </div>
      )}
      {!roomId && (
        <>
          <section className="room-hero">
            <span className="room-eyebrow">
              Карты · обсуждение · голосование
            </span>
            <h1>
              Ваше место
              <br />в бункере
            </h1>
            <p>
              Присоединитесь к столу, получите свои карты и решите, кто
              останется.
            </p>
          </section>
          <div className="room-columns">
            <section className="room-panel">
              <h2>Войти в комнату</h2>
              <label>
                Код стола
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  maxLength={12}
                  placeholder="Код от ведущего"
                />
              </label>
              {btn("Найти комнату", async () => {
                const result = await request(
                  `/api/play/rooms/by-code/${encodeURIComponent(code.trim())}`,
                );
                openRoom(result.id);
              })}
            </section>
            <section className="room-panel">
              <h2>Ведущему</h2>
              {!hostToken ? (
                <>
                  <label>
                    Пароль ведущего
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </label>
                  {btn("Войти как ведущий", async () => {
                    const result = await request("/api/auth/gm", { password });
                    setGmToken(result.token);
                    setHostToken(result.token);
                    setPassword("");
                  })}
                </>
              ) : (
                <>
                  <label>
                    Колода
                    <select
                      value={deckId}
                      onChange={(e) => setDeckId(e.target.value)}
                    >
                      <option value="it">Бункер IT</option>
                      <option value="halloween">Хэллоуин</option>
                    </select>
                  </label>
                  <div className="room-columns">
                    <label>
                      Мест в бункере
                      <input
                        type="number"
                        min={1}
                        max={29}
                        value={capacity}
                        onChange={(e) => setCapacity(Number(e.target.value))}
                      />
                    </label>
                    <label>
                      Перков на игрока
                      <input
                        type="number"
                        min={0}
                        max={5}
                        value={perks}
                        onChange={(e) => setPerks(Number(e.target.value))}
                      />
                    </label>
                  </div>
                  <div className="room-actions">
                    {btn("Создать комнату", async () =>
                      openRoom(
                        (
                          await request("/api/play/rooms", {
                            deckId,
                            capacity,
                            perks,
                          })
                        ).id,
                      ),
                    )}
                    {btn("Перенести текущую партию", async () =>
                      openRoom(
                        (await request("/api/play/rooms/import", {})).id,
                      ),
                    )}
                  </div>
                  {rooms.length > 0 && (
                    <div className="room-list">
                      {rooms.map((r) => (
                        <a key={r.id} href={`/play?room=${r.id}`}>
                          {r.code} · {PHASE_NAMES[r.phase]}
                        </a>
                      ))}
                    </div>
                  )}
                </>
              )}
            </section>
          </div>
          <section className="room-panel">
            <h2>Личный кабинет</h2>
            {account ? (
              <>
                <p>
                  {account.name} · @{account.login}
                </p>
                {btn("Выйти из аккаунта", async () => {
                  await request("/api/play/account/logout", {});
                  setAccount(null);
                  setHistory([]);
                })}
                <div className="room-list">
                  {history.map((game) => (
                    <a key={game.id} href={`/play?room=${game.id}`}>
                      {new Date(game.createdAt).toLocaleDateString("ru")} ·{" "}
                      {game.code} · {PHASE_NAMES[game.phase]}
                      {game.survived ? " · В бункере" : ""}
                    </a>
                  ))}
                </div>
              </>
            ) : (
              <>
                <p>
                  Аккаунт сохраняет историю партий. К столу можно присоединиться
                  и по имени.
                </p>
                <div className="room-columns">
                  <label>
                    Имя
                    <input
                      maxLength={40}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
                  <label>
                    Логин
                    <input
                      autoComplete="username"
                      value={login}
                      onChange={(e) => setLogin(e.target.value)}
                    />
                  </label>
                  <label>
                    Пароль
                    <input
                      type="password"
                      autoComplete="current-password"
                      value={accountPassword}
                      onChange={(e) => setAccountPassword(e.target.value)}
                    />
                  </label>
                </div>
                <div className="room-actions">
                  {["login", "register"].map((action) => (
                    <button
                      key={action}
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          await request(`/api/play/account/${action}`, {
                            login,
                            password: accountPassword,
                            name,
                          });
                          setAccountPassword("");
                          await refreshAccount();
                        })
                      }
                    >
                      {action === "login" ? "Войти" : "Создать аккаунт"}
                    </button>
                  ))}
                </div>
              </>
            )}
          </section>
        </>
      )}
      {roomId && !view && (
        <section className="room-panel">Загружаем комнату…</section>
      )}
      {view && (
        <>
          <section className="room-panel room-summary">
            <div>
              <span className="room-eyebrow">
                {view.deckId === "halloween" ? "🎃 Хэллоуин" : "Бункер IT"} ·
                Комната {view.code}
              </span>
              <h1>{PHASE_NAMES[view.phase]}</h1>
              <p>
                {view.round ? `Раунд ${view.round} · ` : ""}
                {view.seats.length} игроков · {view.capacity} мест в бункере
              </p>
              <small>
                {connected ? "Подключено к столу" : "Восстанавливаем связь…"}
              </small>
            </div>
            {view.host && <img src={qr} alt="QR-код входа в комнату" />}
          </section>
          {view.host && (
            <section className="room-panel">
              <h2>Управление столом</h2>
              <div className="room-actions">
                {btn("Скопировать приглашение", async () =>
                  navigator.clipboard.writeText(
                    `${location.origin}/play?code=${view.code}`,
                  ),
                )}
                <a
                  target="_blank"
                  rel="noreferrer"
                  href={`/play?room=${roomId}&public=1`}
                >
                  Открыть публичное табло
                </a>
                {view.phase === "lobby" &&
                  btn(
                    "Раздать карты",
                    () => send("START_GAME"),
                    view.seats.length < 2 || view.seats.some((p) => !p.ready),
                  )}
                {view.phase === "reveal" &&
                  btn("Начать обсуждение", () => send("START_DISCUSSION"))}
                {view.phase === "discussion" &&
                  btn("+1 минута обсуждения", () => send("EXTEND_DISCUSSION"))}
                {view.phase === "discussion" && (
                  <>
                    <label>
                      Голосование, сек.
                      <input
                        type="number"
                        min={10}
                        max={600}
                        value={seconds}
                        onChange={(e) => setSeconds(Number(e.target.value))}
                      />
                    </label>
                    {btn("Начать голосование", () =>
                      send("START_VOTE", { seconds }),
                    )}
                  </>
                )}
                {view.phase === "voting" &&
                  btn("Закрыть голосование", () => send("CLOSE_VOTE"))}
                {["voting", "results"].includes(view.phase) &&
                  !ballot?.confirmed &&
                  btn("Отменить голосование", () => send("CANCEL_VOTE"))}
                {view.phase === "results" && (
                  <>
                    {ballot?.leaders?.length === 1 &&
                      !ballot.confirmed &&
                      btn(`Исключить ${playerName(ballot.leaders[0])}`, () =>
                        send("CONFIRM_ELIMINATION"),
                      )}
                    {(ballot?.leaders?.length ?? 0) > 1 &&
                      btn("Переголосование", () => send("REVOTE", { seconds }))}
                    {(ballot?.confirmed || ballot?.leaders?.length === 0) &&
                      btn("Следующий раунд", () => send("NEXT_ROUND"))}
                  </>
                )}
                {view.session &&
                  ["reveal", "discussion", "results"].includes(view.phase) &&
                  btn(
                    "Завершить партию",
                    () => send("FINISH_GAME"),
                    view.session.players.filter((p) => !p.isEliminated).length >
                      view.capacity,
                  )}
                <label>
                  Оформление
                  <select
                    value={view.theme}
                    onChange={(e) =>
                      void act(() => send("THEME", { theme: e.target.value }))
                    }
                  >
                    <option value="it">IT</option>
                    <option value="halloween">Хэллоуин</option>
                  </select>
                </label>
              </div>
            </section>
          )}
          {!view.me && !view.host && !publicOnly && (
            <section className="room-panel">
              <h2>Занять своё место</h2>
              {params.get("recover") ? (
                btn("Восстановить доступ", async () => {
                  await request(`${base}/recover`, {
                    token: params.get("recover"),
                  });
                  location.replace(`/play?room=${roomId}`);
                })
              ) : (
                <>
                  <label>
                    Ваше имя
                    <input
                      maxLength={40}
                      value={name}
                      placeholder={account?.name ?? "Как вас зовут?"}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
                  {btn(
                    account && view.phase !== "lobby"
                      ? "Вернуться в партию"
                      : "Присоединиться",
                    async () => {
                      await request(`${base}/join`, {
                        name: name || account?.name,
                      });
                      location.reload();
                    },
                    view.phase !== "lobby" && !account,
                  )}
                </>
              )}
            </section>
          )}
          {view.me && account && (
            <div className="room-actions">
              {btn("Сохранить партию в мой аккаунт", async () => {
                await request(`${base}/link-account`, {});
                setNotice("Партия добавлена в личный кабинет");
              })}
            </div>
          )}
          {view.phase === "lobby" && (
            <section className="room-panel">
              <h2>Игроки за столом</h2>
              {seat &&
                btn(seat.ready ? "Я ещё не готов" : "Я готов", () =>
                  send("READY", { ready: !seat.ready }),
                )}
              <div className="room-list">
                {view.seats.map((p) => (
                  <div key={p.id} className="room-seat">
                    <span>
                      {p.name} {p.ready ? "✓ Готов" : "· Ожидает"}{" "}
                      {view.online.includes(p.id) ? "· В сети" : ""}
                    </span>
                    {view.host &&
                      btn("Убрать", () => send("KICK", { playerId: p.id }))}
                  </div>
                ))}
              </div>
              <p>После готовности участников ведущий раздаст карты.</p>
            </section>
          )}
          {view.deckId === "halloween" && (
            <p className="room-note">
              Перки этой колоды — дополнительные карты. Их можно читать и
              раскрывать. Эффекты учитывает ведущий за столом.
            </p>
          )}
          {ballot && ["voting", "results"].includes(view.phase) && (
            <section className="room-panel room-ballot">
              <h2>
                {view.phase === "voting"
                  ? `Голосование · ${timeLeft} сек.`
                  : "Результат голосования"}
              </h2>
              <p>
                Проголосовали {ballot.cast} из {ballot.voters.length}
              </p>
              {view.phase === "voting" &&
                view.me &&
                ballot.voters.includes(view.me) &&
                (hasVoted ? (
                  <p>
                    Ваш голос принят
                    {ballot.myVote
                      ? ` за ${playerName(ballot.myVote)}`
                      : " — воздержались"}
                    .
                  </p>
                ) : (
                  <>
                    <label>
                      Кого исключить
                      <select
                        value={target}
                        onChange={(e) => setTarget(e.target.value)}
                      >
                        <option value="">Выберите игрока</option>
                        {ballot.candidates
                          .filter((id) => id !== view.me)
                          .map((id) => (
                            <option key={id} value={id}>
                              {playerName(id)}
                            </option>
                          ))}
                        <option value="abstain">Воздержаться</option>
                      </select>
                    </label>
                    {btn(
                      "Подтвердить голос",
                      () =>
                        send("CAST_VOTE", {
                          ballotId: ballot.id,
                          targetId: target === "abstain" ? null : target,
                        }),
                      !target || timeLeft === 0,
                    )}
                    <small>После подтверждения изменить голос нельзя.</small>
                  </>
                ))}
              {ballot.status === "closed" && (
                <>
                  <div className="room-list">
                    {Object.entries(ballot.tally ?? {}).map(([id, count]) => (
                      <div key={id} className="room-seat">
                        <span>{playerName(id)}</span>
                        <strong>{count}</strong>
                      </div>
                    ))}
                  </div>
                  <p>
                    Воздержались {ballot.abstained} · Не успели {ballot.missed}
                  </p>
                  {(ballot.leaders?.length ?? 0) > 1 && (
                    <p>Равенство голосов. Ведущий запустит переголосование.</p>
                  )}
                  {ballot.leaders?.length === 0 && (
                    <p>Кандидат на исключение не выбран.</p>
                  )}
                </>
              )}
            </section>
          )}
          {view.session && (
            <>
              {view.phase === "discussion" && (
                <section className="room-panel">
                  <h2>Обсуждение</h2>
                  <p>
                    {Math.max(
                      0,
                      Math.ceil(
                        ((view.session.timer?.endsAt ?? now) - now - offset) /
                          1000,
                      ),
                    )}{" "}
                    сек.
                  </p>
                  <p>По окончании времени ведущий запускает голосование.</p>
                </section>
              )}
              {me && (
                <section className="room-panel">
                  <h2>Мои карты · {me.name}</h2>
                  <p>
                    {me.isEliminated
                      ? "Вы выбыли. Наблюдайте за продолжением партии."
                      : view.phase === "reveal"
                        ? "Выберите одну карту для раскрытия в этом раунде."
                        : "Ваши закрытые карты видны только вам и ведущему."}
                  </p>
                  <div className="room-cards">
                    {me.cards.map((c) => (
                      <article key={c.id} className="room-card">
                        <span className="room-eyebrow">
                          {c.label} · {c.revealed ? "Открыта" : "Только вам"}
                        </span>
                        <h3>{c.title}</h3>
                        <p>{c.description}</p>
                        {view.phase === "reveal" &&
                          !me.isEliminated &&
                          !c.revealed &&
                          !view.revealed.includes(me.id) &&
                          btn("Раскрыть всем", () =>
                            send("REVEAL_CARD", { cardId: c.id }),
                          )}
                        {view.deckId === "it" &&
                          c.label.startsWith("Перк") &&
                          !c.perk_used &&
                          !me.isEliminated &&
                          ["reveal", "discussion", "results"].includes(
                            view.phase,
                          ) && (
                            <button
                              disabled={
                                busy ||
                                view.requests.some(
                                  (r) => r.payload.perkId === c.id,
                                )
                              }
                              onClick={() => setPerk(c)}
                            >
                              {view.requests.some(
                                (r) => r.payload.perkId === c.id,
                              )
                                ? "Ждёт ведущего"
                                : "Заявить перк"}
                            </button>
                          )}
                        {c.perk_used && <small>Перк применён</small>}
                      </article>
                    ))}
                  </div>
                </section>
              )}
              {view.requests.length > 0 && (
                <section className="room-panel">
                  <h2>Заявки на перки</h2>
                  <p>
                    Ведущий проверяет условия карты перед подтверждением. Отмена
                    возвращает перк и снимает статус; изменения карт ведущий
                    учитывает отдельно.
                  </p>
                  {view.requests.map((r) => (
                    <div key={r.id} className="room-seat">
                      <span>
                        {playerName(r.playerId)} ·{" "}
                        {view
                          .session!.players.flatMap((p) => p.cards)
                          .find((c) => c.id === r.payload.perkId)?.title ??
                          "Перк"}
                        {r.payload.targetPlayerId
                          ? ` → ${playerName(r.payload.targetPlayerId)}`
                          : ""}
                        {r.payload.secondPlayerId
                          ? ` ↔ ${playerName(r.payload.secondPlayerId)}`
                          : ""}
                        {r.payload.category ? ` · ${r.payload.category}` : ""}
                      </span>
                      {view.host && (
                        <div className="room-actions">
                          {btn("Подтвердить", () =>
                            send("APPROVE_PERK", { requestId: r.id }),
                          )}
                          {btn("Отклонить", () =>
                            send("REJECT_PERK", { requestId: r.id }),
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </section>
              )}
              <section className="room-panel">
                <h2>Мир за дверью</h2>
                <div className="room-cards">
                  {view.session.world.map((c) => (
                    <article className="room-card" key={c.id}>
                      <span className="room-eyebrow">{c.label}</span>
                      <h3>{c.title}</h3>
                      <p>{c.description}</p>
                    </article>
                  ))}
                </div>
              </section>
              <section>
                <h2>
                  {view.phase === "finished" ? "Итоговый состав" : "Общий стол"}
                </h2>
                <div className="room-columns">
                  {view.session.players.map((p) => (
                    <article
                      className={`room-panel ${p.isEliminated ? "room-eliminated" : ""}`}
                      key={p.id}
                    >
                      <h2>
                        {p.name}{" "}
                        {p.inBunker
                          ? "· В бункере"
                          : p.isEliminated
                            ? "· Выбыл"
                            : ""}
                      </h2>
                      {p.cards.map((c) => (
                        <div key={c.id} className="room-table-card">
                          <strong>{c.label}</strong>
                          <span>{c.title || "Закрытая карта"}</span>
                          {c.title && <p>{c.description}</p>}
                          {view.host &&
                            !c.revealed &&
                            ["reveal", "discussion"].includes(view.phase) &&
                            btn("Раскрыть карту", () =>
                              send("HOST_REVEAL", {
                                playerId: p.id,
                                cardId: c.id,
                              }),
                            )}
                          {view.host &&
                            view.deckId === "it" &&
                            c.perk_used &&
                            ["reveal", "discussion"].includes(view.phase) &&
                            btn("Вернуть перк и снять статус", () =>
                              send("UNDO_PERK", { perkId: c.id }),
                            )}
                        </div>
                      ))}
                      {p.statuses?.map((s) => (
                        <p key={s} className="room-note">
                          {s}
                        </p>
                      ))}
                      {view.host &&
                        ["reveal", "discussion"].includes(view.phase) &&
                        btn(
                          p.isEliminated
                            ? "Вернуть в игру"
                            : "Исключить вручную",
                          () =>
                            send("SET_PLAYER", {
                              playerId: p.id,
                              eliminated: !p.isEliminated,
                            }),
                        )}
                    </article>
                  ))}
                </div>
              </section>
            </>
          )}
          {view.host && (
            <section className="room-panel">
              <h2>Восстановление доступа</h2>
              <div className="room-actions">
                {view.seats.map((p) => (
                  <button
                    key={p.id}
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        const result = await request(`${base}/recovery`, {
                          playerId: p.id,
                        });
                        setRecovery(
                          `${location.origin}/play?room=${roomId}&recover=${result.token}`,
                        );
                      })
                    }
                  >
                    {p.name}
                  </button>
                ))}
              </div>
              {recovery && (
                <>
                  <p>
                    Передайте игроку ссылку. Она действует 15 минут и
                    используется один раз.
                  </p>
                  <input
                    readOnly
                    value={recovery}
                    aria-label="Ссылка восстановления"
                  />
                  {btn("Скопировать ссылку", async () =>
                    navigator.clipboard.writeText(recovery),
                  )}
                </>
              )}
            </section>
          )}
          {perk && me && (
            <PerkActionModal
              key={perk.id}
              isOpen
              perkCard={perk}
              ownerPlayer={me}
              session={view.session}
              onClose={() => setPerk(null)}
              onApplyPerk={async (payload) => {
                await send("REQUEST_PERK", { payload });
              }}
            />
          )}
        </>
      )}
    </main>
  );
}
