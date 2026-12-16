import createClient from 'openapi-fetch';
import type { paths } from './schema.gen';
import { narrowResponse } from './casts';
import type {
  CreateMatchRoomResponse,
  CreateMatchRequest,
  CreateMatchResponse,
  GameState,
  TurnCommand,
  GameEvent,
  SurrenderRequest,
  AllowedTilesRequest,
  AllowedTilesResponse,
  GameCfg,
  Catalog,
  CpuTurnResponse,
  ResolveTurnResponse,
  ErrorBody,
  ErrorCode,
} from './types';

const api = createClient<paths>({ baseUrl: window.location.origin });

let roomId: string | undefined;

export class ApiError extends Error {
  status: number;
  code: ErrorCode | undefined;

  constructor(status: number, code: ErrorCode | undefined, message: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.name = 'ApiError';
  }
}

export function initRoom(id: string): void {
  roomId = id;
}

function requireRoomId(): string {
  if (roomId === undefined) {
    throw new Error('Call initRoom() before using room-scoped endpoints');
  }
  return roomId;
}

interface Answer<T> {
  data?: T;
  error?: ErrorBody | string | number;
  response: Response;
}

function isErrorBody(error: unknown): error is ErrorBody {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string' &&
    'message' in error &&
    typeof error.message === 'string'
  );
}

function apiError(status: number, error: Answer<unknown>['error']): ApiError {
  if (isErrorBody(error)) {
    return new ApiError(status, error.code, error.message);
  }
  if (error === undefined) {
    return new ApiError(status, undefined, '');
  }
  return new ApiError(status, undefined, typeof error === 'string' ? error : JSON.stringify(error));
}

function unwrap<TWire, TResult extends TWire>({ data, error, response }: Answer<TWire>): TResult {
  if (error !== undefined || data === undefined) {
    throw apiError(response.status, error);
  }
  return narrowResponse<TWire, TResult>(data);
}

function unwrapVoid({ error, response }: Answer<undefined>): void {
  if (!response.ok) {
    throw apiError(response.status, error);
  }
}

export async function getCatalog(): Promise<Catalog> {
  return unwrap(await api.GET('/api/catalog'));
}

export async function createMatchRoom(): Promise<CreateMatchRoomResponse> {
  return unwrap(await api.POST('/api/match-rooms'));
}

export async function createMatch(req: CreateMatchRequest): Promise<CreateMatchResponse> {
  const roomID = requireRoomId();
  return unwrap(
    await api.POST('/api/match-rooms/{roomID}/match', { params: { path: { roomID } }, body: req })
  );
}

export async function rematch(): Promise<CreateMatchResponse> {
  const roomID = requireRoomId();
  return unwrap(
    await api.POST('/api/match-rooms/{roomID}/rematch', {
      params: { path: { roomID } },
    })
  );
}

export async function deleteMatch(): Promise<void> {
  const roomID = requireRoomId();
  unwrapVoid(
    await api.DELETE('/api/match-rooms/{roomID}/match', {
      params: { path: { roomID } },
    })
  );
}

export async function getMatchState(): Promise<GameState> {
  const roomID = requireRoomId();
  return unwrap(
    await api.GET('/api/match-rooms/{roomID}/match/state', { params: { path: { roomID } } })
  );
}

export async function consumeCpuTurn(): Promise<CpuTurnResponse> {
  const roomID = requireRoomId();
  return unwrap(
    await api.POST('/api/match-rooms/{roomID}/match/cpu-turn/consume', {
      params: { path: { roomID } },
    })
  );
}

export async function submitTurnCommand(cmd: TurnCommand): Promise<GameEvent[]> {
  const roomID = requireRoomId();
  return unwrap(
    await api.POST('/api/match-rooms/{roomID}/match/turn-commands', {
      params: { path: { roomID } },
      body: cmd,
    })
  );
}

export async function resetTurn(): Promise<void> {
  const roomID = requireRoomId();
  unwrapVoid(
    await api.POST('/api/match-rooms/{roomID}/match/reset', {
      params: { path: { roomID } },
    })
  );
}

export async function resolveTurn(): Promise<ResolveTurnResponse> {
  const roomID = requireRoomId();
  return unwrap(
    await api.POST('/api/match-rooms/{roomID}/match/resolve', {
      params: { path: { roomID } },
    })
  );
}

export async function surrender(req: SurrenderRequest): Promise<GameEvent[]> {
  const roomID = requireRoomId();
  return unwrap(
    await api.POST('/api/match-rooms/{roomID}/match/surrender', {
      params: { path: { roomID } },
      body: req,
    })
  );
}

export async function getMatchConfig(): Promise<GameCfg> {
  const roomID = requireRoomId();
  return unwrap(
    await api.GET('/api/match-rooms/{roomID}/match/config', { params: { path: { roomID } } })
  );
}

export async function getAllowedTiles(req: AllowedTilesRequest): Promise<AllowedTilesResponse> {
  const roomID = requireRoomId();
  return unwrap(
    await api.GET('/api/match-rooms/{roomID}/match/allowed-tiles', {
      params: { path: { roomID }, query: req },
    })
  );
}
