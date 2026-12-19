import type { GameSession } from "../types";
import type { ThemeId } from "../themes";
import type { PerkPayload } from "../game/engine";

export type Phase =
  "lobby" | "reveal" | "discussion" | "voting" | "results" | "finished";
export interface Seat {
  id: string;
  name: string;
  ready: boolean;
}
export interface Ballot {
  id: string;
  candidates: string[];
  voters: string[];
  weights: Record<string, number>;
  votes: Record<string, string | null>;
  endsAt: number;
  status: "open" | "closed" | "cancelled";
  tally?: Record<string, number>;
  leaders?: string[];
  confirmed?: boolean;
}
export interface PerkRequest {
  id: string;
  playerId: string;
  payload: PerkPayload;
}
export interface RoomState {
  phase: Phase;
  deckId: ThemeId;
  theme: ThemeId;
  perks: number;
  capacity: number;
  round: number;
  seats: Seat[];
  session: GameSession | null;
  revealed: string[];
  ballots: Ballot[];
  requests: PerkRequest[];
  effects: {
    perkId: string;
    playerId: string;
    kind: "immune" | "noVote" | "extraVotes" | "doubleVote" | "parachute";
    round: number;
  }[];
}
export interface RoomView extends Omit<RoomState, "ballots"> {
  id: string;
  code: string;
  revision: number;
  me: string | null;
  host: boolean;
  serverTime: number;
  online: string[];
  ballots: (Omit<Ballot, "votes"> & {
    cast: number;
    myVote?: string | null;
    abstained?: number;
    missed?: number;
  })[];
}
export const PHASE_NAMES: Record<Phase, string> = {
  lobby: "Лобби",
  reveal: "Раскрытие карт",
  discussion: "Обсуждение",
  voting: "Голосование",
  results: "Итоги голосования",
  finished: "Партия завершена",
};
