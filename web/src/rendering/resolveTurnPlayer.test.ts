import { bombID, softBlockID, unitID } from '../test/ids';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mockScene, createMockGraphics, createMockText, createMockContainer } from '../test/setup';
import {
  delayedCallAt,
  makeBombGraphics,
  drainDelayedCalls,
  firstText,
} from '../test/sceneHelpers';
import { makeState, makeUnit, makeBomb, makeSoftBlock, plainGrid } from '../test/fixtures';
import { occupantsMatch } from '../test/occupantsMatch';
import type { BombID, GameEvent, GameState } from '../api/types';
import { BLAST_SPEED_MS_PER_TILE, BLAST_DURATION_MS, FIRE_DURATION_MS } from './constants';
import { TILE_SIZE } from '../constants';
import { playResolveTurnEvents, type BombGraphics } from './resolveTurnPlayer';

beforeEach(() => {
  vi.clearAllMocks();
});

function baseState(overrides: Partial<GameState> = {}): GameState {
  return makeState({
    grid: [[{ type: 'TerrainPlain', occupantType: 'OccupantBomb', occupantId: 1 }]],
    bombs: [
      { id: bombID(1), ownerId: unitID(0x11), position: { x: 0, y: 0 }, range: 1, countdown: 2 },
    ],
    ...overrides,
  });
}

function grid5x5(): GameState['grid'] {
  return plainGrid(5, 5);
}

describe('playResolveTurnEvents — bombCountdownUpdated', () => {
  it('updates the bomb countdown text immediately (offset 0) when countdown > 0', () => {
    const countdownText = createMockText();
    const bombGraphicsById = new Map<BombID, BombGraphics>([
      [
        bombID(1),
        {
          container: createMockContainer() as never,
          countdownText: countdownText as never,
        },
      ],
    ]);

    const result = playResolveTurnEvents(
      [{ type: 'bombCountdownUpdated', bombId: bombID(1), position: { x: 0, y: 0 }, countdown: 3 }],
      {
        scene: mockScene as never,
        gameStateSnapshot: baseState(),
        unitSpritesById: new Map(),
        bombGraphicsById,
        softBlockSpritesById: new Map(),
        onError: vi.fn(),
      }
    );

    expect(result.ok).toBe(true);
    delayedCallAt(0)();
    expect(countdownText.setText).toHaveBeenCalledWith('3');
    expect(mockScene.tweens.add).not.toHaveBeenCalled();
  });

  it('renders a red "!" when countdown reaches 0', () => {
    const countdownText = createMockText();
    const bombGraphicsById = new Map<BombID, BombGraphics>([
      [
        bombID(1),
        {
          container: createMockContainer() as never,
          countdownText: countdownText as never,
        },
      ],
    ]);

    playResolveTurnEvents(
      [{ type: 'bombCountdownUpdated', bombId: bombID(1), position: { x: 0, y: 0 }, countdown: 0 }],
      {
        scene: mockScene as never,
        gameStateSnapshot: baseState(),
        unitSpritesById: new Map(),
        bombGraphicsById,
        softBlockSpritesById: new Map(),
        onError: vi.fn(),
      }
    );

    delayedCallAt(0)();
    expect(countdownText.setText).toHaveBeenCalledWith('!');
    expect(countdownText.setColor).toHaveBeenCalledWith('#ff0000');
  });

  it('does not throw when the bomb graphics map has no entry for a validated bombId', () => {
    playResolveTurnEvents(
      [{ type: 'bombCountdownUpdated', bombId: bombID(1), position: { x: 0, y: 0 }, countdown: 3 }],
      {
        scene: mockScene as never,
        gameStateSnapshot: baseState(),
        unitSpritesById: new Map(),
        bombGraphicsById: new Map(),
        softBlockSpritesById: new Map(),
        onError: vi.fn(),
      }
    );

    expect(() => delayedCallAt(0)()).not.toThrow();
  });
});

describe('playResolveTurnEvents — validation', () => {
  it('flags a bombCountdownUpdated referencing a bombId absent from the snapshot', () => {
    const onError = vi.fn();

    const result = playResolveTurnEvents(
      [
        {
          type: 'bombCountdownUpdated',
          bombId: bombID(999),
          position: { x: 0, y: 0 },
          countdown: 1,
        },
      ],
      {
        scene: mockScene as never,
        gameStateSnapshot: baseState(),
        unitSpritesById: new Map(),
        bombGraphicsById: new Map(),
        softBlockSpritesById: new Map(),
        onError,
      }
    );

    expect(result.ok).toBe(false);
    expect(onError).toHaveBeenCalledOnce();
    expect(mockScene.time.delayedCall).not.toHaveBeenCalled();
  });

  it('accepts an event of an unknown type', () => {
    const onError = vi.fn();

    const result = playResolveTurnEvents([{ type: 'somethingNew' } as never], {
      scene: mockScene as never,
      gameStateSnapshot: baseState(),
      unitSpritesById: new Map(),
      bombGraphicsById: new Map(),
      softBlockSpritesById: new Map(),
      onError,
    });

    expect(result.ok).toBe(true);
    expect(onError).not.toHaveBeenCalled();
  });

  it('accepts a bombExploded whose bombId is absent from the snapshot — a CPU-turn bomb placed this same turn (AC 9)', () => {
    const onError = vi.fn();

    const result = playResolveTurnEvents(
      [
        {
          type: 'bombExploded',
          bombId: bombID(999),
          position: { x: 1, y: 1 },
          affectedPositions: [],
        },
      ],
      {
        scene: mockScene as never,
        gameStateSnapshot: baseState({ grid: grid5x5() }),
        unitSpritesById: new Map(),
        bombGraphicsById: new Map(),
        softBlockSpritesById: new Map(),
        onError,
      }
    );

    expect(result.ok).toBe(true);
    expect(onError).not.toHaveBeenCalled();
  });

  it('flags a negative countdown as an invalid value and schedules nothing', () => {
    const onError = vi.fn();

    const result = playResolveTurnEvents(
      [
        {
          type: 'bombCountdownUpdated',
          bombId: bombID(1),
          position: { x: 0, y: 0 },
          countdown: -1,
        },
      ],
      {
        scene: mockScene as never,
        gameStateSnapshot: baseState(),
        unitSpritesById: new Map(),
        bombGraphicsById: new Map(),
        softBlockSpritesById: new Map(),
        onError,
      }
    );

    expect(result.ok).toBe(false);
    expect(onError).toHaveBeenCalledOnce();
    expect(mockScene.time.delayedCall).not.toHaveBeenCalled();
  });

  it('flags a negative newHp as an invalid value and schedules nothing', () => {
    const onError = vi.fn();
    const state = baseState({
      units: [makeUnit({ id: unitID(0x21), type: 'Bandit', speed: 3, maxBombCount: 1, team: 2 })],
    });

    const result = playResolveTurnEvents(
      [{ type: 'unitDamaged', unitId: unitID(0x21), position: { x: 0, y: 0 }, newHp: -1 }],
      {
        scene: mockScene as never,
        gameStateSnapshot: state,
        unitSpritesById: new Map(),
        bombGraphicsById: new Map(),
        softBlockSpritesById: new Map(),
        onError,
      }
    );

    expect(result.ok).toBe(false);
    expect(onError).toHaveBeenCalledOnce();
    expect(mockScene.time.delayedCall).not.toHaveBeenCalled();
  });

  it('flags a bombExploded affected position that is out-of-bounds', () => {
    const onError = vi.fn();
    const state = baseState({
      grid: grid5x5(),
      bombs: [
        { id: bombID(1), ownerId: unitID(0x11), position: { x: 2, y: 2 }, range: 2, countdown: 0 },
      ],
    });

    const result = playResolveTurnEvents(
      [
        {
          type: 'bombExploded',
          bombId: bombID(1),
          position: { x: 2, y: 2 },
          affectedPositions: [{ x: 99, y: 99 }],
        },
      ],
      {
        scene: mockScene as never,
        gameStateSnapshot: state,
        unitSpritesById: new Map(),
        bombGraphicsById: new Map(),
        softBlockSpritesById: new Map(),
        onError,
      }
    );

    expect(result.ok).toBe(false);
    expect(onError).toHaveBeenCalledOnce();
    expect(mockScene.time.delayedCall).not.toHaveBeenCalled();
  });

  it('accepts an in-bounds bombExploded affected position that is not cardinally aligned with the bomb, rendering no beam for it', () => {
    const onError = vi.fn();
    const bombGraphicsById = new Map<BombID, BombGraphics>([[bombID(1), makeBombGraphics()]]);
    const state = baseState({
      grid: grid5x5(),
      bombs: [
        { id: bombID(1), ownerId: unitID(0x11), position: { x: 2, y: 2 }, range: 2, countdown: 0 },
      ],
    });

    const result = playResolveTurnEvents(
      [
        {
          type: 'bombExploded',
          bombId: bombID(1),
          position: { x: 2, y: 2 },
          affectedPositions: [{ x: 3, y: 3 }],
        },
      ],
      {
        scene: mockScene as never,
        gameStateSnapshot: state,
        unitSpritesById: new Map(),
        bombGraphicsById,
        softBlockSpritesById: new Map(),
        onError,
      }
    );

    expect(result.ok).toBe(true);
    expect(onError).not.toHaveBeenCalled();
    delayedCallAt(0)();
    expect(mockScene.tweens.add).not.toHaveBeenCalled();
  });
});

describe('playResolveTurnEvents — bombExploded (non-chain)', () => {
  it('destroys the bomb graphics immediately and grows a beam toward the affected tiles', () => {
    const container = createMockContainer();
    const countdownText = createMockText();
    const bombGraphicsById = new Map<BombID, BombGraphics>([
      [
        bombID(1),
        {
          container: container as never,
          countdownText: countdownText as never,
        },
      ],
    ]);
    const state = baseState({
      grid: grid5x5(),
      bombs: [
        { id: bombID(1), ownerId: unitID(0x11), position: { x: 2, y: 2 }, range: 2, countdown: 0 },
      ],
    });

    const result = playResolveTurnEvents(
      [
        {
          type: 'bombExploded',
          bombId: bombID(1),
          position: { x: 2, y: 2 },
          affectedPositions: [
            { x: 3, y: 2 },
            { x: 4, y: 2 },
          ],
        },
      ],
      {
        scene: mockScene as never,
        gameStateSnapshot: state,
        unitSpritesById: new Map(),
        bombGraphicsById,
        softBlockSpritesById: new Map(),
        onError: vi.fn(),
      }
    );

    expect(result.ok).toBe(true);

    delayedCallAt(0)();
    expect(container.destroy).toHaveBeenCalled();
    expect(bombGraphicsById.has(bombID(1))).toBe(false);

    expect(mockScene.tweens.add).toHaveBeenCalledOnce();
    const tweenCfg = mockScene.tweens.add.mock.calls[0]![0] as { len: number; duration: number };
    expect(tweenCfg.len).toBe(2 * TILE_SIZE);
    expect(tweenCfg.duration).toBe(2 * BLAST_SPEED_MS_PER_TILE);
  });

  it("accepts the bomb's own origin tile in affectedPositions (the backend always includes it) and still renders", () => {
    const onError = vi.fn();
    const bombGraphicsById = new Map<BombID, BombGraphics>([[bombID(1), makeBombGraphics()]]);
    const state = baseState({
      grid: grid5x5(),
      bombs: [
        { id: bombID(1), ownerId: unitID(0x11), position: { x: 2, y: 2 }, range: 2, countdown: 0 },
      ],
    });

    const result = playResolveTurnEvents(
      [
        {
          type: 'bombExploded',
          bombId: bombID(1),
          position: { x: 2, y: 2 },
          affectedPositions: [
            { x: 2, y: 2 },
            { x: 3, y: 2 },
            { x: 4, y: 2 },
          ],
        },
      ],
      {
        scene: mockScene as never,
        gameStateSnapshot: state,
        unitSpritesById: new Map(),
        bombGraphicsById,
        softBlockSpritesById: new Map(),
        onError,
      }
    );

    expect(result.ok).toBe(true);
    expect(onError).not.toHaveBeenCalled();
    delayedCallAt(0)();
    expect(mockScene.tweens.add).toHaveBeenCalledOnce();
  });
});

describe('playResolveTurnEvents — bombExploded with no live graphics (AC 9)', () => {
  it('still renders the beam and warns, instead of throwing, when bombGraphicsById has no entry', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const state = baseState({ grid: grid5x5() });

    const result = playResolveTurnEvents(
      [
        {
          type: 'bombExploded',
          bombId: bombID(999),
          position: { x: 2, y: 2 },
          affectedPositions: [{ x: 3, y: 2 }],
        },
      ],
      {
        scene: mockScene as never,
        gameStateSnapshot: state,
        unitSpritesById: new Map(),
        bombGraphicsById: new Map(),
        softBlockSpritesById: new Map(),
        onError: vi.fn(),
      }
    );

    expect(result.ok).toBe(true);
    expect(() => delayedCallAt(0)()).not.toThrow();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('playResolveTurnEvents — chain reactions', () => {
  it('delays a chain-reacted bomb by reachTime from the causing bomb whose blast reached it', () => {
    const bombGraphicsById = new Map<BombID, BombGraphics>([
      [bombID(1), makeBombGraphics()],
      [bombID(2), makeBombGraphics()],
    ]);
    const state = baseState({
      grid: grid5x5(),
      bombs: [
        { id: bombID(1), ownerId: unitID(0x11), position: { x: 0, y: 0 }, range: 2, countdown: 0 },
        { id: bombID(2), ownerId: unitID(0x11), position: { x: 2, y: 0 }, range: 1, countdown: 2 },
      ],
    });

    playResolveTurnEvents(
      [
        {
          type: 'bombExploded',
          bombId: bombID(1),
          position: { x: 0, y: 0 },
          affectedPositions: [
            { x: 1, y: 0 },
            { x: 2, y: 0 },
          ],
        },
        {
          type: 'bombExploded',
          bombId: bombID(2),
          position: { x: 2, y: 0 },
          affectedPositions: [{ x: 3, y: 0 }],
        },
      ],
      {
        scene: mockScene as never,
        gameStateSnapshot: state,
        unitSpritesById: new Map(),
        bombGraphicsById,
        softBlockSpritesById: new Map(),
        onError: vi.fn(),
      }
    );

    const chainDelays = mockScene.time.delayedCall.mock.calls
      .map(c => c[0] as number)
      .filter(d => d === 120);
    expect(chainDelays.length).toBeGreaterThan(0);
  });

  it('picks the smallest resulting delay when a position is covered by more than one earlier blast, even if that blast is not the earliest in the array', () => {
    const bombGraphicsById = new Map<BombID, BombGraphics>([
      [bombID(1), makeBombGraphics()],
      [bombID(2), makeBombGraphics()],
      [bombID(3), makeBombGraphics()],
    ]);
    const state = baseState({
      grid: grid5x5(),
      bombs: [
        { id: bombID(1), ownerId: unitID(0x11), position: { x: 0, y: 0 }, range: 3, countdown: 0 },
        { id: bombID(2), ownerId: unitID(0x11), position: { x: 2, y: 0 }, range: 1, countdown: 0 },
        { id: bombID(3), ownerId: unitID(0x11), position: { x: 3, y: 0 }, range: 1, countdown: 2 },
      ],
    });

    playResolveTurnEvents(
      [
        {
          type: 'bombExploded',
          bombId: bombID(1),
          position: { x: 0, y: 0 },
          affectedPositions: [
            { x: 1, y: 0 },
            { x: 3, y: 0 },
          ],
        },
        {
          type: 'bombExploded',
          bombId: bombID(2),
          position: { x: 2, y: 0 },
          affectedPositions: [{ x: 3, y: 0 }],
        },
        {
          type: 'bombExploded',
          bombId: bombID(3),
          position: { x: 3, y: 0 },
          affectedPositions: [{ x: 4, y: 0 }],
        },
      ],
      {
        scene: mockScene as never,
        gameStateSnapshot: state,
        unitSpritesById: new Map(),
        bombGraphicsById,
        softBlockSpritesById: new Map(),
        onError: vi.fn(),
      }
    );

    const delays = mockScene.time.delayedCall.mock.calls.map(c => c[0] as number);
    expect(delays).toContain(60);
    expect(delays).not.toContain(180);
  });
});

describe('playResolveTurnEvents — occupant events', () => {
  it('delays unitDamaged by reachTime from the causing bomb, using the event position not the snapshot position', () => {
    const unitGraphics = createMockGraphics();
    const state = baseState({
      grid: grid5x5(),
      bombs: [
        { id: bombID(1), ownerId: unitID(0x11), position: { x: 0, y: 0 }, range: 2, countdown: 0 },
      ],
      units: [
        makeUnit({
          id: unitID(0x21),
          type: 'Bandit',
          position: { x: 9, y: 9 },
          speed: 3,
          maxBombCount: 1,
          team: 2,
        }),
      ],
    });

    playResolveTurnEvents(
      [
        {
          type: 'bombExploded',
          bombId: bombID(1),
          position: { x: 0, y: 0 },
          affectedPositions: [
            { x: 1, y: 0 },
            { x: 2, y: 0 },
          ],
        },
        { type: 'unitDamaged', unitId: unitID(0x21), newHp: 0, position: { x: 2, y: 0 } },
      ],
      {
        scene: mockScene as never,
        gameStateSnapshot: state,
        unitSpritesById: new Map([[unitID(0x21), unitGraphics as never]]),
        bombGraphicsById: new Map([[bombID(1), makeBombGraphics()]]),
        softBlockSpritesById: new Map(),
        onError: vi.fn(),
      }
    );

    const delays = mockScene.time.delayedCall.mock.calls.map(c => c[0] as number);
    expect(delays).toContain(120);
  });

  it('keeps a dying unit burning until unitDied fires, 3s after which unit + fire are removed', () => {
    const unitGraphics = createMockGraphics();
    const state = baseState({
      grid: grid5x5(),
      units: [
        makeUnit({
          id: unitID(0x21),
          type: 'Bandit',
          position: { x: 1, y: 1 },
          speed: 3,
          maxBombCount: 1,
          team: 2,
          hp: 0,
        }),
      ],
    });

    playResolveTurnEvents(
      [
        { type: 'unitDamaged', unitId: unitID(0x21), newHp: 0, position: { x: 1, y: 1 } },
        { type: 'unitDied', unitId: unitID(0x21), position: { x: 1, y: 1 } },
      ],
      {
        scene: mockScene as never,
        gameStateSnapshot: state,
        unitSpritesById: new Map([[unitID(0x21), unitGraphics as never]]),
        bombGraphicsById: new Map(),
        softBlockSpritesById: new Map(),
        onError: vi.fn(),
      }
    );

    delayedCallAt(0)();
    expect(unitGraphics.destroy).not.toHaveBeenCalled();

    delayedCallAt(FIRE_DURATION_MS)();
    expect(unitGraphics.destroy).toHaveBeenCalled();
  });
});

describe('playResolveTurnEvents — render fidelity oracle', () => {
  interface FidelityCase {
    name: string;
    initial: GameState;
    events: GameEvent[];
    expected: GameState;
  }

  const grid = plainGrid(1, 5);
  const cases: FidelityCase[] = [
    {
      name: 'a bomb explosion that kills a unit and destroys a softBlock leaves all three maps empty',
      initial: makeState({
        grid,
        units: [makeUnit({ id: unitID(0x21), position: { x: 1, y: 0 }, team: 2, hp: 1 })],
        bombs: [
          {
            id: bombID(1),
            ownerId: unitID(0x11),
            position: { x: 0, y: 0 },
            range: 3,
            countdown: 0,
          },
        ],
        softBlocks: [makeSoftBlock({ id: softBlockID(20), position: { x: 2, y: 0 } })],
      }),
      events: [
        {
          type: 'bombExploded',
          bombId: bombID(1),
          position: { x: 0, y: 0 },
          affectedPositions: [
            { x: 1, y: 0 },
            { x: 2, y: 0 },
          ],
        },
        { type: 'unitDamaged', unitId: unitID(0x21), newHp: 0, position: { x: 1, y: 0 } },
        { type: 'unitDied', unitId: unitID(0x21), position: { x: 1, y: 0 } },
        { type: 'softBlockDestroyed', softBlockId: softBlockID(20), position: { x: 2, y: 0 } },
      ],
      expected: makeState({
        grid,
        units: [makeUnit({ id: unitID(0x21), position: { x: 1, y: 0 }, team: 2, hp: 0 })],
        bombs: [],
        softBlocks: [],
      }),
    },
    {
      name: 'a unit that only takes damage survives in the map while the spent bomb is removed',
      initial: makeState({
        grid,
        units: [makeUnit({ id: unitID(0x21), position: { x: 1, y: 0 }, team: 2, hp: 2 })],
        bombs: [
          {
            id: bombID(1),
            ownerId: unitID(0x11),
            position: { x: 0, y: 0 },
            range: 3,
            countdown: 0,
          },
        ],
      }),
      events: [
        {
          type: 'bombExploded',
          bombId: bombID(1),
          position: { x: 0, y: 0 },
          affectedPositions: [{ x: 1, y: 0 }],
        },
        { type: 'unitDamaged', unitId: unitID(0x21), newHp: 1, position: { x: 1, y: 0 } },
      ],
      expected: makeState({
        grid,
        units: [makeUnit({ id: unitID(0x21), position: { x: 1, y: 0 }, team: 2, hp: 1 })],
        bombs: [],
      }),
    },
  ];

  it.each(cases)('$name', ({ initial, events, expected }) => {
    const unitSpritesById = new Map(initial.units.map(u => [u.id, createMockGraphics() as never]));
    const bombGraphicsById = new Map<BombID, BombGraphics>(
      initial.bombs.map(b => [b.id, makeBombGraphics()])
    );
    const softBlockSpritesById = new Map(
      initial.softBlocks.map(s => [s.id, createMockGraphics() as never])
    );

    const result = playResolveTurnEvents(events, {
      scene: mockScene as never,
      gameStateSnapshot: initial,
      unitSpritesById,
      bombGraphicsById,
      softBlockSpritesById,
      onError: vi.fn(),
    });
    expect(result.ok).toBe(true);

    drainDelayedCalls();

    expect(occupantsMatch(expected, unitSpritesById, bombGraphicsById, softBlockSpritesById)).toBe(
      true
    );
  });

  it('discriminates: a leftover graphics entry that truth no longer has fails the oracle', () => {
    const initial = makeState({
      grid,
      bombs: [
        { id: bombID(1), ownerId: unitID(0x11), position: { x: 0, y: 0 }, range: 1, countdown: 0 },
      ],
    });
    const bombGraphicsById = new Map<BombID, BombGraphics>([[bombID(1), makeBombGraphics()]]);

    playResolveTurnEvents([], {
      scene: mockScene as never,
      gameStateSnapshot: initial,
      unitSpritesById: new Map(),
      bombGraphicsById,
      softBlockSpritesById: new Map(),
      onError: vi.fn(),
    });

    expect(occupantsMatch(makeState({ grid }), new Map(), bombGraphicsById, new Map())).toBe(false);
  });
});

describe('playResolveTurnEvents — rejection messages and precedence', () => {
  const origin = { x: 0, y: 0 };
  const outside = { x: 9, y: 8 };
  const countdownEvent = (id: number, countdown: number): GameEvent => ({
    type: 'bombCountdownUpdated',
    bombId: bombID(id),
    position: origin,
    countdown,
  });
  const damaged = (id: number, newHp: number, position = origin): GameEvent => ({
    type: 'unitDamaged',
    unitId: unitID(id),
    newHp,
    position,
  });
  const died = (id: number, position = origin): GameEvent => ({
    type: 'unitDied',
    unitId: unitID(id),
    position,
  });
  const blockDestroyed = (id: number, position = origin): GameEvent => ({
    type: 'softBlockDestroyed',
    softBlockId: softBlockID(id),
    position,
  });
  const exploded = (position = origin, affectedPositions = [origin]): GameEvent => ({
    type: 'bombExploded',
    bombId: bombID(1),
    position,
    affectedPositions,
  });

  it.each<[string, GameEvent[], string]>([
    [
      'negative countdown',
      [countdownEvent(1, -1)],
      'bombCountdownUpdated event has an invalid countdown -1',
    ],
    [
      'fractional countdown',
      [countdownEvent(1, 1.5)],
      'bombCountdownUpdated event has an invalid countdown 1.5',
    ],
    ['negative newHp', [damaged(0x21, -1)], 'unitDamaged event has an invalid newHp -1'],
    ['fractional newHp', [damaged(0x21, 0.5)], 'unitDamaged event has an invalid newHp 0.5'],
    [
      'unknown bombId',
      [countdownEvent(99, 1)],
      'bombCountdownUpdated event references unknown bombId 99',
    ],
    ['unknown damaged unitId', [damaged(99, 1)], 'unitDamaged event references unknown unitId 99'],
    ['unknown died unitId', [died(99)], 'unitDied event references unknown unitId 99'],
    [
      'unknown softBlockId',
      [blockDestroyed(99)],
      'softBlockDestroyed event references unknown softBlockId 99',
    ],
    [
      'exploded position',
      [exploded(outside)],
      'bombExploded event has an out-of-bounds position (9, 8)',
    ],
    [
      'damaged position',
      [damaged(0x21, 1, outside)],
      'unitDamaged event has an out-of-bounds position (9, 8)',
    ],
    ['died position', [died(0x21, outside)], 'unitDied event has an out-of-bounds position (9, 8)'],
    [
      'soft block position',
      [blockDestroyed(20, outside)],
      'softBlockDestroyed event has an out-of-bounds position (9, 8)',
    ],
    [
      'affected position',
      [exploded(origin, [origin, outside])],
      'bombExploded event has an out-of-bounds affected position (9, 8)',
    ],
    [
      'invalid countdown before unknown bombId',
      [countdownEvent(99, -1)],
      'bombCountdownUpdated event has an invalid countdown -1',
    ],
    [
      'invalid newHp before unknown unitId',
      [damaged(99, -1, outside)],
      'unitDamaged event has an invalid newHp -1',
    ],
    [
      'unknown damaged unitId before position',
      [damaged(99, 1, outside)],
      'unitDamaged event references unknown unitId 99',
    ],
    [
      'unknown died unitId before position',
      [died(99, outside)],
      'unitDied event references unknown unitId 99',
    ],
    [
      'unknown softBlockId before position',
      [blockDestroyed(99, outside)],
      'softBlockDestroyed event references unknown softBlockId 99',
    ],
    [
      'exploded position before affected position',
      [exploded(outside, [{ x: 7, y: 7 }])],
      'bombExploded event has an out-of-bounds position (9, 8)',
    ],
    [
      'the first bad event',
      [died(98), countdownEvent(1, -1)],
      'unitDied event references unknown unitId 98',
    ],
  ])('reports %s', (_name, events, message) => {
    const onError = vi.fn();

    const result = playResolveTurnEvents(events, {
      scene: mockScene as never,
      gameStateSnapshot: baseState({
        units: [makeUnit({ id: unitID(0x21) })],
        softBlocks: [makeSoftBlock({ id: softBlockID(20) })],
      }),
      unitSpritesById: new Map(),
      bombGraphicsById: new Map(),
      softBlockSpritesById: new Map(),
      onError,
    });

    expect(result.ok).toBe(false);
    expect(onError.mock.calls).toEqual([[message]]);
    expect(mockScene.time.delayedCall).not.toHaveBeenCalled();
  });
});

describe('playResolveTurnEvents — fire lifetime and scheduling order', () => {
  function play(
    events: GameEvent[],
    state: GameState,
    bombGraphicsById = new Map<BombID, BombGraphics>()
  ) {
    return playResolveTurnEvents(events, {
      scene: mockScene as never,
      gameStateSnapshot: state,
      unitSpritesById: new Map(),
      bombGraphicsById,
      softBlockSpritesById: new Map(),
      onError: vi.fn(),
    });
  }
  const oneUnit = () => baseState({ units: [makeUnit({ id: unitID(0x21) })] });

  it('puts out the fire on a surviving unit and resolves done', async () => {
    const result = play(
      [{ type: 'unitDamaged', unitId: unitID(0x21), newHp: 1, position: { x: 0, y: 0 } }],
      oneUnit()
    );

    delayedCallAt(0)();
    const fire = firstText();
    drainDelayedCalls();

    expect(fire.destroy).toHaveBeenCalled();
    await expect(result.done).resolves.toBeUndefined();
  });

  it('destroys the fire together with a dying unit', () => {
    play(
      [
        { type: 'unitDamaged', unitId: unitID(0x21), newHp: 0, position: { x: 0, y: 0 } },
        { type: 'unitDied', unitId: unitID(0x21), position: { x: 0, y: 0 } },
      ],
      oneUnit()
    );

    delayedCallAt(0)();
    const fire = firstText();
    expect(fire.destroy).not.toHaveBeenCalled();
    delayedCallAt(FIRE_DURATION_MS)();

    expect(fire.destroy).toHaveBeenCalled();
  });

  it('registers timers by phase: countdowns, explosions, occupants in event order, done', () => {
    const state = baseState({
      grid: plainGrid(1, 5),
      bombs: [1, 2].map(n => makeBomb({ id: bombID(n) })),
      units: [1, 2].map(n => makeUnit({ id: unitID(n) })),
      softBlocks: [makeSoftBlock({ id: softBlockID(20) })],
    });
    const countdownText = createMockText();
    const countingDown = { ...makeBombGraphics(), countdownText: countdownText as never };

    play(
      [
        { type: 'softBlockDestroyed', softBlockId: softBlockID(20), position: { x: 2, y: 0 } },
        { type: 'unitDamaged', unitId: unitID(1), newHp: 1, position: { x: 1, y: 0 } },
        {
          type: 'bombCountdownUpdated',
          bombId: bombID(2),
          position: { x: 4, y: 0 },
          countdown: 1,
        },
        {
          type: 'bombExploded',
          bombId: bombID(1),
          position: { x: 0, y: 0 },
          affectedPositions: [
            { x: 1, y: 0 },
            { x: 2, y: 0 },
          ],
        },
        { type: 'unitDied', unitId: unitID(2), position: { x: 1, y: 0 } },
      ],
      state,
      new Map([[bombID(2), countingDown]])
    );

    const b = BLAST_SPEED_MS_PER_TILE;
    const f = FIRE_DURATION_MS;
    expect(mockScene.time.delayedCall.mock.calls.map(c => c[0] as number)).toEqual([
      0,
      0,
      2 * b,
      b,
      b + f,
      2 * b + f,
    ]);
    (mockScene.time.delayedCall.mock.calls[0]![1] as () => void)();
    expect(countdownText.setText).toHaveBeenCalled();
  });
});

describe('playResolveTurnEvents — done promise', () => {
  it('resolves once the longest scheduled effect (blast growth + lingering tail) fires', async () => {
    const state = baseState({
      grid: grid5x5(),
      bombs: [
        { id: bombID(1), ownerId: unitID(0x11), position: { x: 0, y: 0 }, range: 1, countdown: 0 },
      ],
    });

    const result = playResolveTurnEvents(
      [
        {
          type: 'bombExploded',
          bombId: bombID(1),
          position: { x: 0, y: 0 },
          affectedPositions: [{ x: 1, y: 0 }],
        },
      ],
      {
        scene: mockScene as never,
        gameStateSnapshot: state,
        unitSpritesById: new Map(),
        bombGraphicsById: new Map([[bombID(1), makeBombGraphics()]]),
        softBlockSpritesById: new Map(),
        onError: vi.fn(),
      }
    );

    let settled = false;
    void result.done.then(() => {
      settled = true;
    });

    delayedCallAt(BLAST_SPEED_MS_PER_TILE + BLAST_DURATION_MS)();
    await Promise.resolve();
    expect(settled).toBe(true);
  });
});
