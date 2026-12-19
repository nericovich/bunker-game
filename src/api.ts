import type { GameSession, Player } from './types';
import type { ThemeId } from './themes';

const TOKEN_KEY = 'bunker_gm_token';
let memoryToken: string | null = null;

export function getGmToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY) ?? memoryToken;
  } catch {
    return memoryToken;
  }
}

export function setGmToken(token: string | null) {
  memoryToken = token;
  try {
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // Без доступа к sessionStorage вход действует до перезагрузки страницы.
  }
}

export function authHeaders(token = getGmToken()): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export interface BoardState {
  session: GameSession | null;
  theme: ThemeId;
  roomsEnabled: boolean;
}

export interface MutationResult extends Partial<BoardState> {
  actionLog?: string;
  newPlayer?: Player;
  error?: string;
}

export type PostSession = (path: string, body?: object) => Promise<MutationResult>;

// Даже в ранее авторизованной вкладке табло игрока запрашивает только открытые данные.
export async function request<T>(path: string, token: string | null, body?: object): Promise<T> {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    cache: 'no-store',
    headers: {
      ...authHeaders(token),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error || `HTTP ${res.status}`, res.status);
  if (!data && res.status !== 204) throw new Error('Некорректный ответ сервера');
  return data;
}
