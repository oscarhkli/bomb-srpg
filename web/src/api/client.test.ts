import { bombID, unitID } from '../test/ids';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  initRoom,
  ApiError,
  getCatalog,
  createMatchRoom,
  createMatch,
  getMatchState,
  consumeCpuTurn,
  submitTurnCommand,
  resetTurn,
  resolveTurn,
  surrender,
  getMatchConfig,
  getAllowedTiles,
  rematch,
  deleteMatch,
} from './client';
import { makeState, makeCfg } from '../test/fixtures';
import type {
  Archetype,
  GameState,
  GameEvent,
  GameCfg,
  TurnCommand,
  StagePreset,
  Catalog,
  CpuTurnResponse,
  ResolveTurnResponse,
  ErrorCode,
} from './types';

const mockFetch = vi.hoisted(() => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
});

function reply(status: number, body?: unknown) {
  if (body === undefined) {
    mockFetch.mockResolvedValueOnce(new Response(null, { status }));
  } else if (typeof body === 'string') {
    mockFetch.mockResolvedValueOnce(
      new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
    );
  } else {
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      })
    );
  }
}

function replyError(status: number, code: ErrorCode, message: string) {
  reply(status, { code, message });
}

function replyText(status: number, text: string) {
  mockFetch.mockResolvedValueOnce(
    new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  );
}

async function sent() {
  expect(mockFetch).toHaveBeenCalledOnce();
  const req = (mockFetch.mock.calls[0] as [Request])[0];
  const url = new URL(req.url);
  return {
    method: req.method,
    path: url.pathname,
    query: url.search,
    authorization: req.headers.get('Authorization'),
    contentType: req.headers.get('Content-Type'),
    body: await req.text(),
  };
}

beforeEach(() => {
  mockFetch.mockReset();
  initRoom('test-room-123');
});

const JSON_TYPE = 'application/json';

describe('api.ts', () => {
  describe('getCatalog', () => {
    it('should fetch catalog and return parsed array', async () => {
      const archetypesFixture: Archetype[] = [
        { name: 'Bomber', speed: 3, bombMaxRange: 2, skills: [{ kind: 'passive', name: 'Jump' }] },
      ];
      const stagePresetsFixture: StagePreset[] = [
        {
          name: 'Plain',
          description: 'A simple open field with no obstacles.',
          width: 9,
          height: 9,
          maxTurns: 60,
        },
      ];
      const fixture: Catalog = { archetypes: archetypesFixture, stagePresets: stagePresetsFixture };
      reply(200, fixture);

      const result = await getCatalog();

      expect(result).toEqual(fixture);
      expect(await sent()).toEqual({
        method: 'GET',
        path: '/api/catalog',
        query: '',
        authorization: null,
        contentType: null,
        body: '',
      });
    });

    it('should throw ApiError on non-2xx response', async () => {
      replyError(500, 'internal', 'Internal server error');

      const error = await getCatalog().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(500);
      expect((error as ApiError).code).toBe('internal');
      expect((error as ApiError).message).toBe('Internal server error');
    });
  });

  describe('error and transport behaviour', () => {
    it('should keep a numeric plain-text error body as a string message', async () => {
      replyText(500, '123');

      const error = await getCatalog().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(500);
      expect((error as ApiError).message).toBe('123');
    });

    it('should give the raw text and no code for a non-JSON error body', async () => {
      replyText(502, 'Bad Gateway');

      const error = await getCatalog().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(502);
      expect((error as ApiError).code).toBeUndefined();
      expect((error as ApiError).message).toBe('Bad Gateway');
    });

    it.each([
      ['an object without a code', { detail: 'x' }, '{"detail":"x"}'],
      ['a non-string code', { code: 7, message: 'x' }, '{"code":7,"message":"x"}'],
      ['a code without a message', { code: 'x' }, '{"code":"x"}'],
      ['an array', ['a'], '["a"]'],
      ['null', null, 'null'],
    ])('should give the raw text and no code for %s', async (_name, body, raw) => {
      reply(500, body);

      const error = await getCatalog().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).code).toBeUndefined();
      expect((error as ApiError).message).toBe(raw);
    });

    it('should give an empty message for an empty error body', async () => {
      mockFetch.mockResolvedValueOnce(
        new Response('', { status: 500, headers: { 'Content-Length': '0' } })
      );

      const error = await getCatalog().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(500);
      expect((error as ApiError).message).toBe('');
    });

    it('should reject when the network is down', async () => {
      mockFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));

      await expect(getCatalog()).rejects.toThrow('Failed to fetch');
    });
  });

  describe('createMatchRoom', () => {
    it('should POST and return room id', async () => {
      reply(201, { id: 'room1' });

      const result = await createMatchRoom();

      expect(result).toEqual({ id: 'room1' });
      expect(await sent()).toEqual({
        method: 'POST',
        path: '/api/match-rooms',
        query: '',
        authorization: null,
        contentType: null,
        body: '',
      });
    });

    it('should throw ApiError on failure', async () => {
      replyError(500, 'internal', 'Failed to create room');

      const error = await createMatchRoom().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(500);
    });
  });

  describe('createMatch', () => {
    const req = {
      gameCfg: makeCfg({
        stagePreset: 'Plain',
        p1Slots: [{ archetype: 'King', role: 'King' }],
        p2Slots: [{ archetype: 'King', role: 'King' }],
        maxTurns: 10,
      }),
    };

    it('should POST game config and return success', async () => {
      const resp = { success: true };
      reply(201, resp);

      const result = await createMatch(req);

      expect(result).toEqual(resp);
      expect(await sent()).toEqual({
        method: 'POST',
        path: '/api/match-rooms/test-room-123/match',
        query: '',
        authorization: null,
        contentType: JSON_TYPE,
        body: JSON.stringify(req),
      });
    });

    it('should throw ApiError on invalid config', async () => {
      replyError(400, 'invalid_config', 'invalid game config');

      const error = await createMatch(req).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(400);
      expect((error as ApiError).message).toContain('invalid game config');
    });
  });

  describe('rematch', () => {
    it('should POST game config and return success', async () => {
      const resp = { success: true };
      reply(201, resp);

      const result = await rematch();

      expect(result).toEqual(resp);
      expect(await sent()).toEqual({
        method: 'POST',
        path: '/api/match-rooms/test-room-123/rematch',
        query: '',
        authorization: null,
        contentType: null,
        body: '',
      });
    });

    it('should throw ApiError on invalid config', async () => {
      replyError(401, 'invalid_token', 'invalid token');

      const error = await rematch().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(401);
      expect((error as ApiError).message).toContain('invalid token');
    });
  });

  describe('deleteMatch', () => {
    it('should DELETE with auth and resolve with no content', async () => {
      reply(204, undefined);

      await expect(deleteMatch()).resolves.toBeUndefined();

      expect(await sent()).toEqual({
        method: 'DELETE',
        path: '/api/match-rooms/test-room-123/match',
        query: '',
        authorization: null,
        contentType: null,
        body: '',
      });
    });

    it('should throw ApiError when match still in progress', async () => {
      replyError(409, 'match_in_progress', 'match still in progress');

      const error = await deleteMatch().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(409);
      expect((error as ApiError).code).toBe('match_in_progress');
      expect((error as ApiError).message).toBe('match still in progress');
    });
  });

  describe('getMatchState', () => {
    const fixture: GameState = makeState({ activeTeam: 0, grid: [] });

    it('should GET and return game state', async () => {
      reply(200, fixture);

      const result = await getMatchState();

      expect(result).toEqual(fixture);
      expect(await sent()).toEqual({
        method: 'GET',
        path: '/api/match-rooms/test-room-123/match/state',
        query: '',
        authorization: null,
        contentType: null,
        body: '',
      });
    });

    it('should throw ApiError when match not found', async () => {
      replyError(404, 'match_not_found', 'match not found');

      const error = await getMatchState().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(404);
      expect((error as ApiError).message).toBe('match not found');
    });
  });

  describe('consumeCpuTurn', () => {
    const fixture: CpuTurnResponse = {
      turnPhase: 'TurnPhaseReady',
      planGameEvents: [
        { type: 'unitMoved', unitId: unitID(1), from: { x: 1, y: 0 }, to: { x: 1, y: 1 } },
      ],
      resolveTurnGameEvents: [
        {
          type: 'bombExploded',
          bombId: bombID(1),
          position: { x: 1, y: 1 },
          affectedPositions: [],
        },
      ],
    };

    it('should POST with auth and return events', async () => {
      reply(200, fixture);

      const result = await consumeCpuTurn();

      expect(result).toEqual(fixture);
      expect(await sent()).toEqual({
        method: 'POST',
        path: '/api/match-rooms/test-room-123/match/cpu-turn/consume',
        query: '',
        authorization: null,
        contentType: null,
        body: '',
      });
    });

    it('should throw ApiError on failure', async () => {
      replyError(401, 'invalid_token', 'invalid player token');

      const error = await consumeCpuTurn().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(401);
    });
  });

  describe('submitTurnCommand', () => {
    const cmdFixture: TurnCommand = { type: 'move', unitId: unitID(1), target: { x: 1, y: 1 } };
    const fixture: GameEvent[] = [
      { type: 'unitMoved', unitId: unitID(1), from: { x: 1, y: 0 }, to: { x: 1, y: 1 } },
    ];

    it('should POST command with auth and return game events', async () => {
      reply(200, fixture);

      const result = await submitTurnCommand(cmdFixture);

      expect(result).toEqual(fixture);
      expect(await sent()).toEqual({
        method: 'POST',
        path: '/api/match-rooms/test-room-123/match/turn-commands',
        query: '',
        authorization: null,
        contentType: JSON_TYPE,
        body: JSON.stringify(cmdFixture),
      });
    });

    it('should throw ApiError on invalid command', async () => {
      replyError(409, 'invalid_turn_command', 'invalid turn command');

      const error = await submitTurnCommand(cmdFixture).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(409);
    });
  });

  describe('resetTurn', () => {
    it('should POST with auth and resolve with no content', async () => {
      reply(204, undefined);

      await expect(resetTurn()).resolves.toBeUndefined();

      expect(await sent()).toEqual({
        method: 'POST',
        path: '/api/match-rooms/test-room-123/match/reset',
        query: '',
        authorization: null,
        contentType: null,
        body: '',
      });
    });

    it('should throw ApiError on failure', async () => {
      replyError(500, 'internal', 'internal error');

      await expect(resetTurn()).rejects.toThrow(ApiError);
    });
  });

  describe('void calls on an error body without a code', () => {
    it.each([
      ['resetTurn', resetTurn],
      ['deleteMatch', deleteMatch],
    ])('%s should throw on an empty body', async (_name, call) => {
      mockFetch.mockResolvedValueOnce(
        new Response('', { status: 500, headers: { 'Content-Length': '0' } })
      );

      const error = await call().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(500);
      expect((error as ApiError).message).toBe('');
    });

    it.each([
      ['resetTurn', resetTurn],
      ['deleteMatch', deleteMatch],
    ])('%s should throw on a text body', async (_name, call) => {
      replyText(502, 'Bad Gateway');

      const error = await call().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(502);
      expect((error as ApiError).message).toBe('Bad Gateway');
    });
  });

  describe('resolveTurn', () => {
    const fixture: ResolveTurnResponse = {
      planGameEvents: [
        { type: 'unitMoved', unitId: unitID(1), from: { x: 1, y: 0 }, to: { x: 1, y: 1 } },
      ],
      resolveTurnGameEvents: [
        {
          type: 'bombExploded',
          bombId: bombID(1),
          position: { x: 1, y: 1 },
          affectedPositions: [],
        },
      ],
    };

    it('should POST with auth and return events', async () => {
      reply(200, fixture);

      const result = await resolveTurn();

      expect(result).toEqual(fixture);
      expect(await sent()).toEqual({
        method: 'POST',
        path: '/api/match-rooms/test-room-123/match/resolve',
        query: '',
        authorization: null,
        contentType: null,
        body: '',
      });
    });

    it('should throw ApiError on failure', async () => {
      replyError(401, 'invalid_token', 'invalid player token');

      const error = await resolveTurn().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(401);
    });
  });

  describe('surrender', () => {
    const req = { teamId: 0 };
    const fixture: GameEvent[] = [{ type: 'matchEnded', winnerTeamId: 1 }];

    it('should POST surrender request with auth', async () => {
      reply(200, fixture);

      const result = await surrender(req);

      expect(result).toEqual(fixture);
      expect(await sent()).toEqual({
        method: 'POST',
        path: '/api/match-rooms/test-room-123/match/surrender',
        query: '',
        authorization: null,
        contentType: JSON_TYPE,
        body: JSON.stringify(req),
      });
    });

    it('should throw ApiError on invalid team id', async () => {
      replyError(400, 'invalid_config', 'invalid game config');

      await expect(surrender({ teamId: 5 })).rejects.toThrow(ApiError);
    });
  });

  describe('getMatchConfig', () => {
    const fixture: GameCfg = makeCfg({
      vsCpu: false,
      stagePreset: 'Plain',
      p1Slots: [{ archetype: 'King', role: 'King' }],
      p2Slots: [{ archetype: 'King', role: 'King' }],
      maxTurns: 10,
    });

    it('should GET and return game config', async () => {
      reply(200, fixture);

      const result = await getMatchConfig();

      expect(result).toEqual(fixture);
      expect(await sent()).toEqual({
        method: 'GET',
        path: '/api/match-rooms/test-room-123/match/config',
        query: '',
        authorization: null,
        contentType: null,
        body: '',
      });
    });

    it('should throw ApiError on failure', async () => {
      replyError(404, 'match_not_found', 'match not found');

      await expect(getMatchConfig()).rejects.toThrow(ApiError);
    });
  });

  describe('getAllowedTiles', () => {
    it('should send unitId and turnCmdType as query params', async () => {
      const fixture = [
        { x: 1, y: 2 },
        { x: 2, y: 3 },
      ];
      reply(200, fixture);

      const result = await getAllowedTiles({ unitId: unitID(1), turnCmdType: 'move' });

      expect(result).toEqual(fixture);
      expect(await sent()).toEqual({
        method: 'GET',
        path: '/api/match-rooms/test-room-123/match/allowed-tiles',
        query: '?unitId=1&turnCmdType=move',
        authorization: null,
        contentType: null,
        body: '',
      });
    });

    it('should throw ApiError on failure', async () => {
      replyError(400, 'missing_query_parameters', 'missing required query parameters');

      const error = await getAllowedTiles({ unitId: unitID(1), turnCmdType: 'move' }).catch(
        (e: unknown) => e
      );
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(400);
    });
  });
});
