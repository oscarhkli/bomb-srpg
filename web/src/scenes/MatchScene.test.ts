import { bombID, unitID } from '../test/ids';
import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest';
import { mockScene } from '../test/setup';
import {
  stageBackgroundImage,
  occupantGraphics,
  occupantSprite,
  lastGraphics,
  lastContainers,
  pointerDownOf,
  textByContent,
  flush,
  tweenConfigAt,
  fireShutdown,
  allSprites,
  fireCameraFadeOutComplete,
  delayedCallAt,
  drainDelayedCalls,
  textCalls,
} from '../test/sceneHelpers';
import {
  makeCfg,
  makeState,
  plainTile,
  tileOf,
  makeUnit,
  makeBomb,
  makeBombPlacedEvent,
} from '../test/fixtures';
import {
  initRoom,
  getMatchState,
  getMatchConfig,
  getAllowedTiles,
  submitTurnCommand,
  resolveTurn,
  resetTurn,
  surrender,
  rematch,
  deleteMatch,
  consumeCpuTurn,
} from '../api/client';
import { playResolveTurnEvents } from '../rendering/resolveTurnPlayer';
import TurnBanner from '../ui/TurnBanner';
import TurnPanel from '../ui/TurnPanel';
import SuddenDeathCutscene from '../ui/SuddenDeathCutscene';
import VictoryCutscene from '../ui/VictoryCutscene';
import ErrorPanel from '../ui/ErrorPanel';
import MatchScene, { type MatchSceneData } from './MatchScene';
import {
  SYSTEM_OWNER_ID,
  type Coordinate,
  type CpuTurnResponse,
  type GameCfg,
  type GameEvent,
  type GameState,
  type Tile,
} from '../api/types';
import {
  DEPTH_SUDDEN_DEATH_BOMB,
  DEPTH_OCCUPANT,
  SUDDEN_DEATH_BOMB_DROP_DURATION_MS,
  CONFIRM_TEXT_RESET,
  CPU_POLL_BACKOFF_MS,
  CPU_PLAN_RESOLVE_HOLD_MS,
  CPU_PLAN_EVENT_STEP_MS,
} from '../constants';

vi.mock('../api/client');
vi.mock('../rendering/resolveTurnPlayer');
vi.mock('../ui/TurnBanner');
vi.mock('../ui/SuddenDeathCutscene');
vi.mock('../ui/VictoryCutscene');

function queueMatchStates(...states: GameState[]): void {
  const mocked = vi.mocked(getMatchState);
  const [forCreateAndFirstTurn, ...rest] = states;
  if (!forCreateAndFirstTurn) {
    throw new Error('queueMatchStates requires at least one state');
  }
  mocked.mockResolvedValueOnce(forCreateAndFirstTurn).mockResolvedValueOnce(forCreateAndFirstTurn);
  for (const state of rest) {
    mocked.mockResolvedValueOnce(state);
  }
  const persistentFallback = rest.at(-1) ?? forCreateAndFirstTurn;
  mocked.mockResolvedValue(persistentFallback);
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: Error) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function bootScene(overrides: Partial<MatchSceneData> = {}): Promise<MatchScene> {
  const scene = new MatchScene();
  scene.create({ roomId: 'room-abc', ...overrides });
  await flush();
  return scene;
}

function matchSummaryButtonGraphics(): ReturnType<typeof mockScene.add.graphics> {
  return occupantGraphics(0);
}

function clickSummaryPanelButton(button: 'resolve' | 'reset' | 'surrender' | 'back'): void {
  pointerDownOf(matchSummaryButtonGraphics())();
  const offset = { resolve: 1, reset: 2, surrender: 3, back: 4 }[button];
  const buttonGraphics = lastGraphics(5)[offset]!;
  pointerDownOf(buttonGraphics)();
}

async function expectActionStackClearedBy(
  button: 'resolve' | 'reset' | 'surrender'
): Promise<void> {
  const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
  queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 1, units: [unit] }));
  vi.mocked(getAllowedTiles).mockResolvedValue([{ x: 0, y: 0 }]);

  await bootScene();

  pointerDownOf(occupantSprite(0))();
  const [moveButtonContainer] = lastContainers(4);

  clickSummaryPanelButton(button);

  expect(moveButtonContainer!.destroy).toHaveBeenCalled();
}

const MOVE_BUTTON = 0;
const BOMB_BUTTON = 1;

function finishMockMoveTween(
  unitGraphics: ReturnType<typeof mockScene.add.sprite>,
  x: number,
  y: number
): void {
  unitGraphics.x = x;
  unitGraphics.y = y;
}

async function submitViaUI(
  unitGraphics: ReturnType<typeof mockScene.add.sprite>,
  buttonIndex: typeof MOVE_BUTTON | typeof BOMB_BUTTON
): Promise<void> {
  pointerDownOf(unitGraphics)();
  const actionButtonContainer = lastContainers(4)[buttonIndex];
  pointerDownOf(actionButtonContainer!)();
  await flush();
  const [overlayTileGraphics] = lastGraphics(1);
  pointerDownOf(overlayTileGraphics!)();
  const [yesButtonContainer] = lastContainers(2);
  pointerDownOf(yesButtonContainer!)();
}

interface FlashTween {
  yoyo?: boolean;
  onComplete: () => void;
}

function flashTweens(): FlashTween[] {
  return mockScene.tweens.add.mock.calls.map(c => c[0] as FlashTween).filter(t => t.yoyo === true);
}

async function finishPrayFlash(): Promise<void> {
  flashTweens().at(-1)!.onComplete();
  await flush();
}

let turnBannerPlay: MockInstance<TurnBanner['play']>;
let suddenDeathCutscenePlay: MockInstance<SuddenDeathCutscene['play']>;
let victoryCutscenePlay: MockInstance<VictoryCutscene['play']>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getMatchConfig).mockResolvedValue(makeCfg());
  vi.mocked(playResolveTurnEvents).mockReturnValue({ ok: true, done: Promise.resolve() });
  turnBannerPlay = vi.spyOn(TurnBanner.prototype, 'play').mockResolvedValue(undefined);
  suddenDeathCutscenePlay = vi
    .spyOn(SuddenDeathCutscene.prototype, 'play')
    .mockResolvedValue(undefined);
  victoryCutscenePlay = vi.spyOn(VictoryCutscene.prototype, 'play').mockReturnValue(undefined);
});

describe('MatchScene', () => {
  it('calls initRoom with data.roomId then getMatchState on create', async () => {
    queueMatchStates(makeState({ grid: [[plainTile()]] }));

    await bootScene({ roomId: 'room-abc' });

    expect(initRoom).toHaveBeenCalledWith('room-abc');
    expect(getMatchState).toHaveBeenCalledTimes(2);
  });

  it('never logs roomId to the console', async () => {
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    queueMatchStates(makeState({ grid: [[plainTile()]] }));

    await bootScene({ roomId: 'room-xyz' });

    expect(consoleSpy).not.toHaveBeenCalledWith(
      expect.stringContaining('roomId'),
      expect.anything(),
      expect.anything(),
      expect.anything()
    );
    consoleSpy.mockRestore();
  });

  describe('camera setup', () => {
    it('renders through the single default main camera, with no cameras.add call', async () => {
      const defaultCamera = mockScene.cameras.main;

      await bootScene();

      expect(mockScene.cameras.add).not.toHaveBeenCalled();
      expect(mockScene.cameras.remove).not.toHaveBeenCalled();
      expect(mockScene.cameras.main).toBe(defaultCamera);
    });
  });

  it('never centers the camera on the grid — it stays scrolled to world origin, anchoring the grid top-left of GameBoardRegion', async () => {
    const row = (): Tile[] => [plainTile(), plainTile(), plainTile()];
    queueMatchStates(makeState({ grid: [row(), row()] }));

    await bootScene();

    expect(mockScene.cameras.main.centerOn).not.toHaveBeenCalled();
  });

  it('opens the TurnCommandPanel when clicking a unit of the active team', async () => {
    const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
    queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 1, units: [unit] }));

    await bootScene();

    const containersBefore = mockScene.add.container.mock.calls.length;
    pointerDownOf(occupantSprite(0))();

    expect(mockScene.add.container.mock.calls.length).toBe(containersBefore + 4);
  });

  it('does not open TurnCommandPanel when clicking a unit off the active team', async () => {
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const unit = makeUnit({ id: unitID(7), team: 2, position: { x: 0, y: 0 } });
    queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 1, units: [unit] }));

    await bootScene();

    const graphicsBefore = mockScene.add.graphics.mock.calls.length;
    pointerDownOf(occupantSprite(0))();

    expect(consoleSpy).toHaveBeenCalledWith('Unit 7 is clicked', unit);
    expect(mockScene.add.graphics.mock.calls.length).toBe(graphicsBefore);
    consoleSpy.mockRestore();
  });

  describe('allowed tiles are requested again', () => {
    const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
    const playerState = makeState({ grid: [[plainTile()]], activeTeam: 1, units: [unit] });

    async function openMoveThenBomb(): Promise<void> {
      pointerDownOf(occupantSprite(0))();
      const buttons = lastContainers(4);
      pointerDownOf(buttons[MOVE_BUTTON]!)();
      await flush();
      pointerDownOf(buttons[BOMB_BUTTON]!)();
      await flush();
    }

    async function confirmLifecycle(button: 'resolve' | 'reset'): Promise<void> {
      clickSummaryPanelButton(button);
      const [yesButtonContainer] = lastContainers(2);
      pointerDownOf(yesButtonContainer!)();
      await flush();
    }

    function expectMoveAndBombRequestedTwice(): void {
      const requested = vi.mocked(getAllowedTiles).mock.calls.map(([req]) => req.turnCmdType);
      expect(requested).toEqual(['move', 'placeBomb', 'move', 'placeBomb']);
    }

    beforeEach(() => {
      vi.mocked(getAllowedTiles).mockResolvedValue([{ x: 0, y: 0 }]);
      vi.mocked(resolveTurn).mockResolvedValue({ planGameEvents: [], resolveTurnGameEvents: [] });
    });

    it('after the panel is reopened', async () => {
      queueMatchStates(playerState);
      await bootScene();

      await openMoveThenBomb();
      await openMoveThenBomb();

      expectMoveAndBombRequestedTwice();
    });

    it.each(['reset', 'resolve'] as const)('after a %s', async button => {
      queueMatchStates(playerState);
      vi.mocked(resetTurn).mockResolvedValue(undefined);
      await bootScene();
      await openMoveThenBomb();

      await confirmLifecycle(button);
      await openMoveThenBomb();

      expectMoveAndBombRequestedTwice();
    });

    it('after a CPU turn', async () => {
      vi.mocked(getMatchConfig).mockResolvedValue(makeCfg({ vsCpu: true }));
      const cpuState = { ...playerState, activeTeam: 2 };
      queueMatchStates(playerState, cpuState, cpuState, { ...playerState, turn: 2 });
      vi.mocked(consumeCpuTurn).mockResolvedValue({
        turnPhase: 'TurnPhaseReady',
        planGameEvents: [],
        resolveTurnGameEvents: [],
      });
      await bootScene();
      await openMoveThenBomb();

      await confirmLifecycle('resolve');
      await flush();
      expect(consumeCpuTurn).toHaveBeenCalled();
      await openMoveThenBomb();

      expectMoveAndBombRequestedTwice();
    });
  });

  it('shows an error when getAllowedTiles rejects', async () => {
    const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
    queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 1, units: [unit] }));
    vi.mocked(getAllowedTiles).mockRejectedValue(new Error('tiles unavailable'));

    await bootScene();

    const onUnitPointerDown = pointerDownOf(occupantSprite(0));
    onUnitPointerDown();

    const [moveButtonContainer] = lastContainers(4);
    pointerDownOf(moveButtonContainer!)();
    await flush();

    expect(mockScene.add.text).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      'tiles unavailable',
      expect.objectContaining({})
    );
  });

  it('does not render a Unit with hp 0', async () => {
    const dead = makeUnit({ hp: 0 });
    queueMatchStates(makeState({ grid: [[plainTile()]], units: [dead] }));

    await bootScene();

    expect(mockScene.add.graphics).toHaveBeenCalledTimes(3);
  });

  it('shows an error message in the error panel when getMatchState rejects, without rendering the board', async () => {
    vi.mocked(getMatchState).mockRejectedValue(new Error('network fail'));

    await bootScene();

    expect(mockScene.add.text).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      'Failed to load match state',
      expect.objectContaining({})
    );
    expect(mockScene.add.graphics).toHaveBeenCalledTimes(1);
    expect(mockScene.cameras.main.centerOn).not.toHaveBeenCalled();
    expect(turnBannerPlay).not.toHaveBeenCalled();
  });

  it('handles a confirmed Move: submits the command, tweens the unit, and refreshes state', async () => {
    const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
    const initialGrid: Tile[][] = [
      [{ type: 'TerrainPlain', occupantType: 'OccupantUnit', occupantId: 7 }, plainTile()],
    ];
    const target: Coordinate = { x: 1, y: 0 };
    const movedUnit = makeUnit({ id: unitID(7), team: 1, position: target });
    const refreshedGrid: Tile[][] = [
      [
        tileOf('TerrainPlain'),
        { type: 'TerrainPlain', occupantType: 'OccupantUnit', occupantId: 7 },
      ],
    ];

    queueMatchStates(
      makeState({ grid: initialGrid, activeTeam: 1, units: [unit] }),
      makeState({ grid: refreshedGrid, activeTeam: 2, units: [movedUnit] })
    );
    vi.mocked(getAllowedTiles).mockResolvedValue([target]);
    const events: GameEvent[] = [
      { type: 'unitMoved', unitId: unitID(7), from: { x: 0, y: 0 }, to: target },
    ];
    vi.mocked(submitTurnCommand).mockResolvedValue(events);

    await bootScene();

    const unitGraphics = occupantSprite(0);
    await submitViaUI(unitGraphics, MOVE_BUTTON);
    await flush();

    expect(submitTurnCommand).toHaveBeenCalledWith({ type: 'move', unitId: 7, target });
    expect(mockScene.tweens.add).toHaveBeenCalledWith(
      expect.objectContaining({ targets: unitGraphics, x: 256, y: 212, ease: 'Linear' })
    );
  });

  it('handles a confirmed PlaceBomb: submits the command and renders the new bomb', async () => {
    const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
    const initialGrid: Tile[][] = [[plainTile(), plainTile()]];
    const target: Coordinate = { x: 1, y: 0 };
    const refreshedGrid: Tile[][] = [
      [
        tileOf('TerrainPlain'),
        { type: 'TerrainPlain', occupantType: 'OccupantBomb', occupantId: 42 },
      ],
    ];

    queueMatchStates(
      makeState({ grid: initialGrid, activeTeam: 1, units: [unit] }),
      makeState({
        grid: refreshedGrid,
        activeTeam: 2,
        units: [unit],
        bombs: [makeBomb({ id: bombID(42), ownerId: unitID(7), position: target, countdown: 3 })],
      })
    );
    vi.mocked(getAllowedTiles).mockResolvedValue([target]);
    const events: GameEvent[] = [
      {
        type: 'bombPlaced',
        unitId: unitID(7),
        bombId: bombID(42),
        position: target,
        range: 2,
        countdown: 3,
      },
    ];
    vi.mocked(submitTurnCommand).mockResolvedValue(events);

    await bootScene();

    const unitGraphics = occupantSprite(0);
    await submitViaUI(unitGraphics, BOMB_BUTTON);
    await flush();

    expect(submitTurnCommand).toHaveBeenCalledWith({ type: 'placeBomb', unitId: 7, target });
    expect(mockScene.add.container).toHaveBeenCalledWith(256, 180, expect.any(Array));
    expect(unitGraphics.destroy).not.toHaveBeenCalled();
  });

  it('disables the Bomb button on a second click after a successful bomb placement, even without an occupant rebuild, because a click reads the live unit by id', async () => {
    const unit = makeUnit({
      id: unitID(7),
      team: 1,
      position: { x: 0, y: 0 },
      maxBombCount: 2,
      hasUsedSkill: false,
    });
    const updatedUnit = makeUnit({
      id: unitID(7),
      team: 1,
      position: { x: 0, y: 0 },
      maxBombCount: 2,
      bombUsed: 1,
      hasUsedSkill: true,
    });
    const initialGrid: Tile[][] = [[plainTile(), plainTile()]];
    const target: Coordinate = { x: 1, y: 0 };

    queueMatchStates(
      makeState({ grid: initialGrid, activeTeam: 1, units: [unit] }),
      makeState({
        grid: initialGrid,
        activeTeam: 1,
        units: [updatedUnit],
        bombs: [makeBomb({ id: bombID(42), ownerId: unitID(7), position: target, countdown: 3 })],
      })
    );
    vi.mocked(getAllowedTiles).mockResolvedValue([target]);
    vi.mocked(submitTurnCommand).mockResolvedValue([
      {
        type: 'bombPlaced',
        unitId: unitID(7),
        bombId: bombID(42),
        position: target,
        range: 2,
        countdown: 3,
      },
    ]);

    await bootScene();

    const unitGraphics = occupantSprite(0);
    await submitViaUI(unitGraphics, BOMB_BUTTON);
    await flush();

    pointerDownOf(unitGraphics)();
    const [, placeBombButtonContainer] = lastContainers(4);

    expect(placeBombButtonContainer!.setInteractive).not.toHaveBeenCalled();
  });

  it('shows the actual error and resyncs by rebuilding occupants (terrain untouched) when submitTurnCommand rejects', async () => {
    const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
    const initialGrid: Tile[][] = [[plainTile(), plainTile()]];
    const target: Coordinate = { x: 1, y: 0 };

    queueMatchStates(makeState({ grid: initialGrid, activeTeam: 1, units: [unit] }));
    vi.mocked(getAllowedTiles).mockResolvedValue([target]);
    vi.mocked(submitTurnCommand).mockRejectedValue(new Error('stale token'));

    await bootScene();

    const gridGraphics = stageBackgroundImage();
    const unitGraphics = occupantSprite(0);
    await submitViaUI(unitGraphics, MOVE_BUTTON);
    await flush();

    expect(mockScene.add.text).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      'stale token',
      expect.objectContaining({})
    );
    expect(unitGraphics.destroy).toHaveBeenCalled();
    expect(gridGraphics.destroy).not.toHaveBeenCalled();
  });

  it('shows an error and stops processing when the unitMoved event is malformed (out-of-bounds target)', async () => {
    const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
    const initialGrid: Tile[][] = [[plainTile(), plainTile()]];
    const target: Coordinate = { x: 1, y: 0 };

    queueMatchStates(makeState({ grid: initialGrid, activeTeam: 1, units: [unit] }));
    vi.mocked(getAllowedTiles).mockResolvedValue([target]);
    const events: GameEvent[] = [
      { type: 'unitMoved', unitId: unitID(7), from: { x: 0, y: 0 }, to: { x: 99, y: 99 } },
    ];
    vi.mocked(submitTurnCommand).mockResolvedValue(events);

    await bootScene();

    const unitGraphics = occupantSprite(0);
    await submitViaUI(unitGraphics, MOVE_BUTTON);
    await flush();

    expect(mockScene.add.text).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      'Invalid unitMoved event received from server',
      expect.objectContaining({})
    );
    expect(mockScene.tweens.add).not.toHaveBeenCalledWith(
      expect.objectContaining({ targets: unitGraphics })
    );
  });

  it('accepts a unitMoved event even when the client grid did not show the unit at `from` (no client-side legality re-derivation)', async () => {
    const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
    const initialGrid: Tile[][] = [[plainTile(), plainTile()]];
    const target: Coordinate = { x: 1, y: 0 };
    const movedUnit = makeUnit({ id: unitID(7), team: 1, position: target });

    queueMatchStates(
      makeState({ grid: initialGrid, activeTeam: 1, units: [unit] }),
      makeState({ grid: initialGrid, activeTeam: 2, units: [movedUnit] })
    );
    vi.mocked(getAllowedTiles).mockResolvedValue([target]);
    const events: GameEvent[] = [
      { type: 'unitMoved', unitId: unitID(7), from: { x: 0, y: 0 }, to: target },
    ];
    vi.mocked(submitTurnCommand).mockResolvedValue(events);

    await bootScene();

    const unitGraphics = occupantSprite(0);
    await submitViaUI(unitGraphics, MOVE_BUTTON);
    await flush();

    expect(mockScene.tweens.add).toHaveBeenCalledWith(
      expect.objectContaining({ targets: unitGraphics, x: 256, y: 212, ease: 'Linear' })
    );
    expect(mockScene.add.text).not.toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      'Invalid unitMoved event received from server',
      expect.objectContaining({})
    );
  });

  it('tweens the unit to the server-reported tile, not the requested one, when they differ (e.g. a future push/swap move)', async () => {
    const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
    const initialGrid: Tile[][] = [[plainTile(), plainTile(), plainTile()]];
    const requestedTarget: Coordinate = { x: 1, y: 0 };
    const actualTo: Coordinate = { x: 2, y: 0 };
    const pushedUnit = makeUnit({ id: unitID(7), team: 1, position: actualTo });

    queueMatchStates(
      makeState({ grid: initialGrid, activeTeam: 1, units: [unit] }),
      makeState({ grid: initialGrid, activeTeam: 2, units: [pushedUnit] })
    );
    vi.mocked(getAllowedTiles).mockResolvedValue([requestedTarget]);
    const events: GameEvent[] = [
      { type: 'unitMoved', unitId: unitID(7), from: { x: 0, y: 0 }, to: actualTo },
    ];
    vi.mocked(submitTurnCommand).mockResolvedValue(events);

    await bootScene();

    const unitGraphics = occupantSprite(0);
    await submitViaUI(unitGraphics, MOVE_BUTTON);
    await flush();

    expect(mockScene.tweens.add).toHaveBeenCalledWith(
      expect.objectContaining({ targets: unitGraphics, x: 272, y: 212, ease: 'Linear' })
    );
    expect(mockScene.add.text).not.toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      'Failed to refresh match state',
      expect.objectContaining({})
    );
  });

  it('updates in place on a successful move: no occupant rebuild, terrain survives, state refetched', async () => {
    const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
    const initialGrid: Tile[][] = [[plainTile(), plainTile()]];
    const target: Coordinate = { x: 1, y: 0 };
    const movedUnit = makeUnit({ id: unitID(7), team: 1, position: target });

    queueMatchStates(
      makeState({ grid: initialGrid, activeTeam: 1, units: [unit] }),
      makeState({ grid: initialGrid, activeTeam: 2, units: [movedUnit] })
    );
    vi.mocked(getAllowedTiles).mockResolvedValue([target]);
    vi.mocked(submitTurnCommand).mockResolvedValue([
      { type: 'unitMoved', unitId: unitID(7), from: { x: 0, y: 0 }, to: target },
    ]);

    await bootScene();

    const gridGraphics = stageBackgroundImage();
    const unitGraphics = occupantSprite(0);
    const refetchesBefore = vi.mocked(getMatchState).mock.calls.length;

    await submitViaUI(unitGraphics, MOVE_BUTTON);
    await flush();

    expect(unitGraphics.destroy).not.toHaveBeenCalled();
    expect(gridGraphics.destroy).not.toHaveBeenCalled();
    expect(vi.mocked(getMatchState).mock.calls.length).toBeGreaterThan(refetchesBefore);
  });

  it('ignores a unit click while a confirm dialog is already open', async () => {
    const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
    const initialGrid: Tile[][] = [
      [{ type: 'TerrainPlain', occupantType: 'OccupantUnit', occupantId: 7 }, plainTile()],
    ];
    const target: Coordinate = { x: 1, y: 0 };

    queueMatchStates(makeState({ grid: initialGrid, activeTeam: 1, units: [unit] }));
    vi.mocked(getAllowedTiles).mockResolvedValue([target]);

    await bootScene();

    const unitGraphics = occupantSprite(0);
    pointerDownOf(unitGraphics)();
    const [moveButtonContainer] = lastContainers(4);
    pointerDownOf(moveButtonContainer!)();
    await flush();
    const [overlayTileGraphics] = lastGraphics(1);
    pointerDownOf(overlayTileGraphics!)();

    const [yesButtonContainer] = lastContainers(2);
    const graphicsCallCountBeforeClick = mockScene.add.graphics.mock.calls.length;

    pointerDownOf(unitGraphics)();

    expect(yesButtonContainer!.destroy).not.toHaveBeenCalled();
    expect(mockScene.add.graphics.mock.calls.length).toBe(graphicsCallCountBeforeClick);
  });

  it('ignores a second confirm-Yes click while the first submission is still in flight', async () => {
    const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
    const initialGrid: Tile[][] = [
      [{ type: 'TerrainPlain', occupantType: 'OccupantUnit', occupantId: 7 }, plainTile()],
    ];
    const target: Coordinate = { x: 1, y: 0 };

    queueMatchStates(makeState({ grid: initialGrid, activeTeam: 1, units: [unit] }));
    vi.mocked(getAllowedTiles).mockResolvedValue([target]);
    vi.mocked(submitTurnCommand).mockReturnValue(new Promise<GameEvent[]>(() => undefined));

    await bootScene();

    const unitGraphics = occupantSprite(0);
    pointerDownOf(unitGraphics)();
    const [moveButtonContainer] = lastContainers(4);
    pointerDownOf(moveButtonContainer!)();
    await flush();
    const [overlayTileGraphics] = lastGraphics(1);
    pointerDownOf(overlayTileGraphics!)();
    const [firstYesButtonContainer] = lastContainers(2);

    pointerDownOf(firstYesButtonContainer!)();
    pointerDownOf(overlayTileGraphics!)();
    const [secondYesButtonContainer] = lastContainers(2);
    pointerDownOf(secondYesButtonContainer!)();

    expect(submitTurnCommand).toHaveBeenCalledTimes(1);
  });

  it('tweens a unit cumulatively across two sequential moves', async () => {
    const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
    const initialGrid: Tile[][] = [
      [
        { type: 'TerrainPlain', occupantType: 'OccupantUnit', occupantId: 7 },
        plainTile(),
        plainTile(),
      ],
    ];
    const firstTarget: Coordinate = { x: 1, y: 0 };
    const secondTarget: Coordinate = { x: 2, y: 0 };
    const gridAfterFirstMove: Tile[][] = [
      [
        plainTile(),
        { type: 'TerrainPlain', occupantType: 'OccupantUnit', occupantId: 7 },
        plainTile(),
      ],
    ];
    const gridAfterSecondMove: Tile[][] = [
      [
        plainTile(),
        plainTile(),
        { type: 'TerrainPlain', occupantType: 'OccupantUnit', occupantId: 7 },
      ],
    ];

    queueMatchStates(
      makeState({ grid: initialGrid, activeTeam: 1, units: [unit] }),
      makeState({
        grid: gridAfterFirstMove,
        activeTeam: 1,
        units: [makeUnit({ id: unitID(7), team: 1, position: firstTarget })],
      }),
      makeState({
        grid: gridAfterSecondMove,
        activeTeam: 1,
        units: [makeUnit({ id: unitID(7), team: 1, position: secondTarget })],
      })
    );
    vi.mocked(getAllowedTiles)
      .mockResolvedValueOnce([firstTarget])
      .mockResolvedValueOnce([secondTarget]);
    vi.mocked(submitTurnCommand)
      .mockResolvedValueOnce([
        { type: 'unitMoved', unitId: unitID(7), from: { x: 0, y: 0 }, to: firstTarget },
      ])
      .mockResolvedValueOnce([
        { type: 'unitMoved', unitId: unitID(7), from: firstTarget, to: secondTarget },
      ]);

    await bootScene();

    const unitGraphics = occupantSprite(0);
    await submitViaUI(unitGraphics, MOVE_BUTTON);
    await flush();

    finishMockMoveTween(unitGraphics, 48, 48);

    pointerDownOf(unitGraphics)();
    const [moveButtonContainer] = lastContainers(4);
    pointerDownOf(moveButtonContainer!)();
    await flush();
    const [overlayTileGraphics] = lastGraphics(1);
    pointerDownOf(overlayTileGraphics!)();
    const [yesButtonContainer] = lastContainers(2);
    pointerDownOf(yesButtonContainer!)();
    await flush();

    expect(mockScene.tweens.add).toHaveBeenLastCalledWith(
      expect.objectContaining({ targets: unitGraphics, x: 80, y: 48 })
    );
  });

  it('fetches gameCfg alongside match state and renders TurnPanel with turn/maxTurns/activeTeam', async () => {
    queueMatchStates(makeState({ grid: [[plainTile()]], turn: 4, activeTeam: 2 }));
    vi.mocked(getMatchConfig).mockResolvedValue(makeCfg({ maxTurns: 12 }));

    await bootScene();

    expect(getMatchConfig).toHaveBeenCalledOnce();
    expect(mockScene.add.text).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      'Turn',
      expect.objectContaining({})
    );
    expect(mockScene.add.text).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      '4',
      expect.objectContaining({})
    );
    expect(mockScene.add.text).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      '12',
      expect.objectContaining({})
    );
  });

  it('renders the Stage background matching gameCfg.stagePreset once both state and config have loaded', async () => {
    queueMatchStates(makeState({ grid: [[plainTile()]] }));
    vi.mocked(getMatchConfig).mockResolvedValue(makeCfg({ stagePreset: 'Divided' }));

    await bootScene();

    expect(mockScene.add.image).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      'stage_divided',
      expect.any(String)
    );
  });

  it('does not render a Stage background while gameCfg is still loading', async () => {
    queueMatchStates(makeState({ grid: [[plainTile()]] }));
    vi.mocked(getMatchConfig).mockReturnValue(new Promise<GameCfg>(() => undefined));

    await bootScene();

    expect(mockScene.add.image).not.toHaveBeenCalled();
  });

  async function setUpEmptyBoardAndClickResolve(activeTeam = 1): Promise<void> {
    queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam }));

    await bootScene();

    clickSummaryPanelButton('resolve');
  }

  it('pins MatchSummaryButton to the camera viewport (scrollFactor 0) instead of the grid/world', async () => {
    queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 1 }));

    await bootScene();

    expect(matchSummaryButtonGraphics().setScrollFactor).toHaveBeenCalledWith(0);
  });

  it('ignores a MatchSummaryButton click before match config has loaded', async () => {
    queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 1 }));
    vi.mocked(getMatchConfig).mockReturnValue(new Promise<GameCfg>(() => undefined));
    const showError = vi.spyOn(ErrorPanel.prototype, 'show');

    await bootScene();
    const graphicsBefore = mockScene.add.graphics.mock.calls.length;
    pointerDownOf(matchSummaryButtonGraphics())();

    expect(mockScene.add.graphics.mock.calls.length).toBe(graphicsBefore);
    expect(showError).not.toHaveBeenCalled();
    showError.mockRestore();
  });

  it('clears the TurnCommandPanel action stack (treating it as nothing selected) when ResolveTurnButton opens the confirm dialog', async () => {
    await expectActionStackClearedBy('resolve');
  });

  it('opens the resolve confirm even when a TurnCommandPanel confirm is already open, so a stale action never blocks it', async () => {
    const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
    const initialGrid: Tile[][] = [
      [{ type: 'TerrainPlain', occupantType: 'OccupantUnit', occupantId: 7 }, plainTile()],
    ];
    queueMatchStates(makeState({ grid: initialGrid, activeTeam: 1, units: [unit] }));
    vi.mocked(getAllowedTiles).mockResolvedValue([{ x: 1, y: 0 }]);

    await bootScene();

    pointerDownOf(occupantSprite(0))();
    const [moveButtonContainer] = lastContainers(4);
    pointerDownOf(moveButtonContainer!)();
    await flush();
    const [overlayTile] = lastGraphics(1);
    pointerDownOf(overlayTile!)();

    clickSummaryPanelButton('resolve');

    expect(mockScene.add.text).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      'Confirm to end this turn?',
      expect.objectContaining({})
    );
  });

  it('opens ConfirmDialog with the resolve-turn prompt when ResolveTurnButton is clicked', async () => {
    await setUpEmptyBoardAndClickResolve();

    expect(mockScene.add.text).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      'Confirm to end this turn?',
      expect.objectContaining({})
    );
  });

  it('on confirmed resolve: calls resolveTurn, hands resolveTurnGameEvents to the player, then loops back into beginTurn for the next turn', async () => {
    await setUpEmptyBoardAndClickResolve(2);
    vi.mocked(getMatchState).mockResolvedValue(makeState({ grid: [[plainTile()]], activeTeam: 1 }));
    const resolveTurnGameEvents: GameEvent[] = [
      { type: 'bombCountdownUpdated', bombId: bombID(1), position: { x: 0, y: 0 }, countdown: 2 },
    ];
    vi.mocked(resolveTurn).mockResolvedValue({ planGameEvents: [], resolveTurnGameEvents });

    const [yesButtonContainer] = lastContainers(2);
    pointerDownOf(yesButtonContainer!)();
    await flush();

    expect(resolveTurn).toHaveBeenCalledOnce();
    expect(playResolveTurnEvents).toHaveBeenCalledOnce();
    const [calledEvents, deps] = vi.mocked(playResolveTurnEvents).mock.calls[0]!;
    expect(calledEvents).toBe(resolveTurnGameEvents);
    expect(deps.gameStateSnapshot.activeTeam).toBe(2);

    expect(turnBannerPlay).toHaveBeenCalledTimes(2);
  });

  it('discards planGameEvents from the resolve response instead of replaying them', async () => {
    await setUpEmptyBoardAndClickResolve();
    const planGameEvents: GameEvent[] = [
      { type: 'unitMoved', unitId: unitID(1), from: { x: 0, y: 0 }, to: { x: 1, y: 0 } },
    ];
    const resolveTurnGameEvents: GameEvent[] = [
      { type: 'bombExploded', bombId: bombID(1), position: { x: 1, y: 0 }, affectedPositions: [] },
    ];
    vi.mocked(resolveTurn).mockResolvedValue({ planGameEvents, resolveTurnGameEvents });

    const [yesButtonContainer] = lastContainers(2);
    pointerDownOf(yesButtonContainer!)();
    await flush();

    expect(playResolveTurnEvents).toHaveBeenCalledOnce();
    const [calledEvents] = vi.mocked(playResolveTurnEvents).mock.calls[0]!;
    expect(calledEvents).toBe(resolveTurnGameEvents);
    expect(calledEvents).not.toContain(planGameEvents[0]);
  });

  it('always refreshes state even when resolveTurn() itself rejects', async () => {
    await setUpEmptyBoardAndClickResolve();
    vi.mocked(resolveTurn).mockRejectedValue(new Error('resolve failed'));

    const [yesButtonContainer] = lastContainers(2);
    pointerDownOf(yesButtonContainer!)();
    await flush();

    expect(mockScene.add.text).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      'resolve failed',
      expect.objectContaining({})
    );
    expect(playResolveTurnEvents).not.toHaveBeenCalled();
  });

  it('keeps the animated end-state on a successful resolve (no occupant rebuild) but refreshes turnPanel', async () => {
    const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
    queueMatchStates(
      makeState({ grid: [[plainTile()]], activeTeam: 1, units: [unit] }),
      makeState({ grid: [[plainTile()]], turn: 5, activeTeam: 2, units: [unit] })
    );
    vi.mocked(resolveTurn).mockResolvedValue({ planGameEvents: [], resolveTurnGameEvents: [] });

    await bootScene();

    const unitGraphics = occupantSprite(0);

    clickSummaryPanelButton('resolve');
    const [yesButtonContainer] = lastContainers(2);
    pointerDownOf(yesButtonContainer!)();
    await flush();

    expect(unitGraphics.destroy).not.toHaveBeenCalled();
    expect(mockScene.add.text).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      '5',
      expect.objectContaining({})
    );
  });

  it('clears previous error messages once a new turn command begins, so they do not accumulate across turns', async () => {
    const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
    const initialGrid: Tile[][] = [
      [{ type: 'TerrainPlain', occupantType: 'OccupantUnit', occupantId: 7 }, plainTile()],
    ];
    const target: Coordinate = { x: 1, y: 0 };

    queueMatchStates(makeState({ grid: initialGrid, activeTeam: 1, units: [unit] }));
    vi.mocked(getAllowedTiles).mockRejectedValueOnce(new Error('tiles unavailable'));

    await bootScene();

    const unitGraphics = occupantSprite(0);
    pointerDownOf(unitGraphics)();
    const [moveButtonContainer] = lastContainers(4);
    pointerDownOf(moveButtonContainer!)();
    await flush();

    const staleErrorText = textByContent('tiles unavailable');
    expect(staleErrorText.destroy).not.toHaveBeenCalled();

    vi.mocked(getAllowedTiles).mockResolvedValue([target]);
    vi.mocked(submitTurnCommand).mockResolvedValue([
      { type: 'unitMoved', unitId: unitID(7), from: { x: 0, y: 0 }, to: target },
    ]);
    await submitViaUI(occupantSprite(0), MOVE_BUTTON);
    await flush();

    expect(staleErrorText.destroy).toHaveBeenCalled();
  });

  describe('turn start sequence', () => {
    it('calls getMatchState -> TurnBanner.play in order for a normal turn', async () => {
      queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 1 }));

      await bootScene();

      expect(suddenDeathCutscenePlay).not.toHaveBeenCalled();
      expect(turnBannerPlay).toHaveBeenCalledWith(1);
      const stateOrder = vi.mocked(getMatchState).mock.invocationCallOrder[1]!;
      const bannerOrder = turnBannerPlay.mock.invocationCallOrder[0]!;
      expect(stateOrder).toBeLessThan(bannerOrder);
    });

    it('plays the SuddenDeathCutscene with only the bombPlaced-typed gameEvents, then the TurnBanner, when inSuddenDeath is true', async () => {
      const bombEvent: GameEvent = {
        type: 'bombPlaced',
        unitId: unitID(0),
        bombId: bombID(1),
        position: { x: 0, y: 0 },
        range: 2,
        countdown: 3,
      };
      const otherEvent: GameEvent = {
        type: 'bombCountdownUpdated',
        bombId: bombID(1),
        position: { x: 0, y: 0 },
        countdown: 2,
      };
      queueMatchStates(
        makeState({
          inSuddenDeath: true,
          grid: [[plainTile()]],
          activeTeam: 1,
          turnStartEvents: [bombEvent, otherEvent],
        })
      );

      await bootScene();

      expect(suddenDeathCutscenePlay).toHaveBeenCalledWith([bombEvent], expect.any(Function));
      expect(turnBannerPlay).toHaveBeenCalledWith(1);
      const cutsceneOrder = suddenDeathCutscenePlay.mock.invocationCallOrder[0]!;
      const bannerOrder = turnBannerPlay.mock.invocationCallOrder[0]!;
      expect(cutsceneOrder).toBeLessThan(bannerOrder);
    });

    it('drops a sudden-death bomb as a single tweened container, not two independently-positioned objects', async () => {
      const bombEvent: GameEvent = {
        type: 'bombPlaced',
        unitId: unitID(0),
        bombId: bombID(1),
        position: { x: 1, y: 0 },
        range: 2,
        countdown: 3,
      };
      queueMatchStates(
        makeState({
          inSuddenDeath: true,
          grid: [[plainTile(), plainTile()]],
          activeTeam: 1,
          turnStartEvents: [bombEvent],
        })
      );

      await bootScene();

      const dropSuddenDeathBomb = suddenDeathCutscenePlay.mock.calls[0]![1];
      const dropPromise = dropSuddenDeathBomb(bombEvent);

      const bombContainer = mockScene.add.container.mock.results[0]!.value as ReturnType<
        typeof mockScene.add.container
      >;

      expect(mockScene.tweens.add).toHaveBeenCalledOnce();
      const tweenCfg = tweenConfigAt(0) as {
        targets: unknown;
        y: number;
        duration: number;
        ease: string;
        onComplete: () => void;
      };
      expect(tweenCfg.targets).toBe(bombContainer);
      expect(tweenCfg.y).toBe(180);
      expect(tweenCfg.duration).toBe(SUDDEN_DEATH_BOMB_DROP_DURATION_MS);
      expect(bombContainer.setDepth).toHaveBeenCalledWith(DEPTH_SUDDEN_DEATH_BOMB);

      tweenCfg.onComplete();
      await dropPromise;

      expect(bombContainer.setDepth).toHaveBeenLastCalledWith(DEPTH_OCCUPANT);
    });

    it('starts the sudden-death bomb drop a fixed margin above its own rest tile, not a fixed camera-height offset, so it starts off-screen regardless of the tile', async () => {
      const bombEvent: GameEvent = {
        type: 'bombPlaced',
        unitId: unitID(0),
        bombId: bombID(1),
        position: { x: 1, y: 0 },
        range: 2,
        countdown: 3,
      };
      queueMatchStates(
        makeState({
          inSuddenDeath: true,
          grid: [[plainTile(), plainTile()]],
          activeTeam: 1,
          turnStartEvents: [bombEvent],
        })
      );

      await bootScene();

      const dropSuddenDeathBomb = suddenDeathCutscenePlay.mock.calls[0]![1];
      void dropSuddenDeathBomb(bombEvent);

      const bombContainer = mockScene.add.container.mock.results[0]!.value as ReturnType<
        typeof mockScene.add.container
      >;

      expect(bombContainer.y).toBe(-24);
    });

    it('keeps the hazard bomb in gameState, so a later resolveTurn validates that bombId', async () => {
      const bombEvent: GameEvent = {
        type: 'bombPlaced',
        unitId: unitID(0),
        bombId: bombID(999),
        position: { x: 0, y: 0 },
        range: 2,
        countdown: 3,
      };
      queueMatchStates(
        makeState({
          inSuddenDeath: true,
          grid: [[plainTile()]],
          activeTeam: 1,
          bombs: [
            makeBomb({
              id: bombID(999),
              ownerId: SYSTEM_OWNER_ID,
              position: { x: 0, y: 0 },
              range: 2,
              countdown: 3,
            }),
          ],
          turnStartEvents: [bombEvent],
        })
      );

      await bootScene();

      expect(getMatchState).toHaveBeenCalledTimes(2);

      vi.mocked(resolveTurn).mockResolvedValue({
        planGameEvents: [],
        resolveTurnGameEvents: [
          {
            type: 'bombCountdownUpdated',
            bombId: bombID(999),
            position: { x: 0, y: 0 },
            countdown: 2,
          },
        ],
      });
      clickSummaryPanelButton('resolve');
      const [yesButtonContainer] = lastContainers(2);
      pointerDownOf(yesButtonContainer!)();
      await flush();

      expect(playResolveTurnEvents).toHaveBeenCalledOnce();
      const [, deps] = vi.mocked(playResolveTurnEvents).mock.calls[0]!;
      expect(deps.gameStateSnapshot.bombs.map(b => b.id)).toContain(999);
    });

    it('disables unit-click and resolve-button interactions while the turn starts, and re-enables them once TurnBanner finishes', async () => {
      const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
      queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 1, units: [unit] }));
      let resolveBanner: () => void = () => undefined;
      turnBannerPlay.mockReturnValue(
        new Promise<void>(resolve => {
          resolveBanner = resolve;
        })
      );

      const scene = new MatchScene();
      scene.create({ roomId: 'room-abc' });
      await flush();

      const containersBefore = mockScene.add.container.mock.calls.length;
      pointerDownOf(occupantSprite(0))();
      pointerDownOf(matchSummaryButtonGraphics())();
      expect(mockScene.add.container.mock.calls.length).toBe(containersBefore);

      resolveBanner();
      await flush();

      pointerDownOf(occupantSprite(0))();
      expect(mockScene.add.container.mock.calls.length).toBeGreaterThan(containersBefore);
    });

    it('does not resume beginTurn (play the TurnBanner or touch gameState) if the scene is shut down while getMatchState is still in flight', async () => {
      const state = makeState({ grid: [[plainTile()]], activeTeam: 1 });
      let resolveState: (state: GameState) => void = () => undefined;
      vi.mocked(getMatchState)
        .mockResolvedValueOnce(state)
        .mockReturnValueOnce(
          new Promise(resolve => {
            resolveState = resolve;
          })
        );

      const scene = new MatchScene();
      scene.create({ roomId: 'room-abc' });
      await flush();

      fireShutdown();
      resolveState(state);
      await flush();

      expect(turnBannerPlay).not.toHaveBeenCalled();
    });
  });

  describe('turn start events', () => {
    const hazardCells = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
    ];
    const hazardBombs = hazardCells.map((position, i) =>
      makeBomb({
        id: bombID(i + 1),
        ownerId: SYSTEM_OWNER_ID,
        position,
        range: 2,
        countdown: 3,
      })
    );
    const hazardEvents = hazardBombs.map(b =>
      makeBombPlacedEvent({ bombId: b.id, position: b.position })
    );

    function hazardState(overrides: Partial<GameState> = {}): GameState {
      return makeState({
        inSuddenDeath: true,
        grid: [[plainTile(), plainTile()]],
        bombs: hazardBombs,
        turnStartEvents: hazardEvents,
        ...overrides,
      });
    }

    function drawnBombs(scene: MatchScene): number {
      return (scene as unknown as { bombGraphicsById: Map<number, unknown> }).bombGraphicsById.size;
    }

    async function clickResolveAndConfirm(): Promise<void> {
      clickSummaryPanelButton('resolve');
      const [yesButtonContainer] = lastContainers(2);
      pointerDownOf(yesButtonContainer!)();
      await flush();
    }

    it('draws no hazard bomb listed in turnStartEvents before its cutscene', async () => {
      queueMatchStates(hazardState());

      const scene = await bootScene();

      expect(drawnBombs(scene)).toBe(0);
    });

    it('cannot reset, and so cannot redraw the board, while the hazard cutscene plays', async () => {
      queueMatchStates(hazardState());
      suddenDeathCutscenePlay.mockReturnValue(new Promise<void>(() => undefined));
      vi.mocked(resetTurn).mockResolvedValue(undefined);
      const scene = await bootScene();
      const graphicsBefore = mockScene.add.graphics.mock.calls.length;

      pointerDownOf(matchSummaryButtonGraphics())();
      await flush();

      expect(mockScene.add.graphics.mock.calls.length).toBe(graphicsBefore);
      expect(resetTurn).not.toHaveBeenCalled();
      expect(drawnBombs(scene)).toBe(0);
    });

    it('draws the bombs when turnStartEvents is empty', async () => {
      queueMatchStates(hazardState({ turnStartEvents: [] }));

      const scene = await bootScene();

      expect(drawnBombs(scene)).toBe(2);
    });

    it('reads state once per VS CPU sudden-death beginTurn, then consumes the CPU turn', async () => {
      vi.mocked(getMatchConfig).mockResolvedValue(makeCfg({ vsCpu: true }));
      const calls: string[] = [];
      vi.mocked(getMatchState).mockImplementation(() => {
        calls.push('getMatchState');
        return Promise.resolve(hazardState({ activeTeam: 2 }));
      });
      vi.mocked(consumeCpuTurn).mockImplementation(() => {
        calls.push('consumeCpuTurn');
        return Promise.resolve({
          turnPhase: 'TurnPhaseReady',
          planGameEvents: [],
          resolveTurnGameEvents: [{ type: 'matchEnded', winnerTeamId: 2 }],
        });
      });

      await bootScene();

      expect(calls).toEqual(['getMatchState', 'getMatchState', 'consumeCpuTurn']);
    });

    it('builds the CPU turn plan snapshot from the turn-start state, hazards included', async () => {
      vi.mocked(getMatchConfig).mockResolvedValue(makeCfg({ vsCpu: true }));
      queueMatchStates(
        hazardState({ activeTeam: 2 }),
        hazardState({ turn: 2, activeTeam: 1, bombs: [], turnStartEvents: [] })
      );
      vi.mocked(consumeCpuTurn).mockResolvedValue({
        turnPhase: 'TurnPhaseReady',
        planGameEvents: [],
        resolveTurnGameEvents: [{ type: 'matchEnded', winnerTeamId: 2 }],
      });

      await bootScene();

      const [, deps] = vi.mocked(playResolveTurnEvents).mock.calls[0]!;
      expect(deps.gameStateSnapshot.turn).toBe(1);
      expect(deps.gameStateSnapshot.bombs.map(b => b.id)).toEqual([1, 2]);
    });

    describe('hazard cutscene guard', () => {
      it('plays the cutscene once with the turnStartEvents', async () => {
        queueMatchStates(hazardState());

        await bootScene();

        expect(suddenDeathCutscenePlay).toHaveBeenCalledOnce();
        expect(suddenDeathCutscenePlay).toHaveBeenCalledWith(hazardEvents, expect.any(Function));
      });

      it('does not play it again when a failed resolve re-enters beginTurn for the same turn', async () => {
        queueMatchStates(hazardState());
        vi.mocked(resolveTurn).mockRejectedValueOnce(new Error('resolve failed'));
        await bootScene();

        await clickResolveAndConfirm();

        expect(turnBannerPlay).toHaveBeenCalledTimes(2);
        expect(suddenDeathCutscenePlay).toHaveBeenCalledOnce();
      });

      it('plays it again once the turn number goes up', async () => {
        const turn1 = hazardState();
        const turn2 = hazardState({ turn: 2, activeTeam: 2 });
        queueMatchStates(turn1, turn1, turn2);
        vi.mocked(resolveTurn).mockResolvedValue({ planGameEvents: [], resolveTurnGameEvents: [] });
        await bootScene();

        await clickResolveAndConfirm();

        expect(suddenDeathCutscenePlay).toHaveBeenCalledTimes(2);
      });

      it('plays it once when beginTurn is re-entered for the same turn while the cutscene runs', async () => {
        queueMatchStates(hazardState());
        suddenDeathCutscenePlay.mockReturnValue(new Promise<void>(() => undefined));
        const scene = await bootScene();

        await (scene as unknown as { beginTurn(): Promise<void> }).beginTurn();
        await flush();

        expect(suddenDeathCutscenePlay).toHaveBeenCalledOnce();
      });

      it('draws no hazard before the cutscene, and plays it once, after a CPU poll recovery lands on the next turn', async () => {
        vi.mocked(getMatchConfig).mockResolvedValue(makeCfg({ vsCpu: true }));
        const nextHazardEvents = [
          makeBombPlacedEvent({ bombId: bombID(3), position: { x: 0, y: 0 } }),
          makeBombPlacedEvent({ bombId: bombID(4), position: { x: 1, y: 0 } }),
        ];
        const nextBombs = nextHazardEvents.map(evt =>
          makeBomb({ id: evt.bombId, ownerId: SYSTEM_OWNER_ID, position: evt.position })
        );
        queueMatchStates(
          hazardState({ activeTeam: 2 }),
          hazardState({
            turn: 2,
            activeTeam: 1,
            bombs: nextBombs,
            turnStartEvents: nextHazardEvents,
          })
        );
        vi.mocked(consumeCpuTurn).mockResolvedValue({
          turnPhase: 'TurnPhaseIdle',
          planGameEvents: [],
          resolveTurnGameEvents: [],
        });
        const scene = new MatchScene();
        const drawnAtPlay: number[] = [];
        suddenDeathCutscenePlay.mockImplementation(() => {
          drawnAtPlay.push(drawnBombs(scene));
          return Promise.resolve();
        });
        scene.create({ roomId: 'room-abc' });
        await flush();

        fireCameraFadeOutComplete();
        await flush();

        expect(suddenDeathCutscenePlay).toHaveBeenCalledTimes(2);
        expect(suddenDeathCutscenePlay).toHaveBeenLastCalledWith(
          nextHazardEvents,
          expect.any(Function)
        );
        expect(drawnAtPlay).toEqual([0, 0]);
      });

      it('a new create resets it, so a rematch plays turn 1 again', async () => {
        queueMatchStates(hazardState());
        const scene = await bootScene();
        fireShutdown();

        scene.create({ roomId: 'room-abc' });
        await flush();

        expect(suddenDeathCutscenePlay).toHaveBeenCalledTimes(2);
      });

      it('a redraw of the same turn after the cutscene draws the hazards', async () => {
        queueMatchStates(hazardState());
        vi.mocked(resolveTurn).mockRejectedValueOnce(new Error('resolve failed'));
        const scene = await bootScene();
        expect(drawnBombs(scene)).toBe(0);

        await clickResolveAndConfirm();

        expect(drawnBombs(scene)).toBe(2);
      });
    });
  });

  describe('VS CPU turn', () => {
    function readyStatus(overrides: Partial<CpuTurnResponse> = {}): CpuTurnResponse {
      return {
        turnPhase: 'TurnPhaseReady',
        planGameEvents: [],
        resolveTurnGameEvents: [],
        ...overrides,
      };
    }

    beforeEach(() => {
      vi.mocked(getMatchConfig).mockResolvedValue(makeCfg({ vsCpu: true }));
    });

    it('does not animate the CPU turn until its own TurnBanner has finished, even when polling resolves instantly (AC 6, 7)', async () => {
      queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 2, turn: 1 }));
      const cpuTurnEndingMatch = readyStatus({
        resolveTurnGameEvents: [{ type: 'matchEnded', winnerTeamId: 2 }],
      });
      vi.mocked(consumeCpuTurn).mockResolvedValue(cpuTurnEndingMatch);
      let resolveCpuBanner: () => void = () => undefined;
      turnBannerPlay.mockReturnValue(
        new Promise<void>(resolve => {
          resolveCpuBanner = resolve;
        })
      );

      await bootScene();
      await flush();

      expect(consumeCpuTurn).toHaveBeenCalled();
      expect(playResolveTurnEvents).not.toHaveBeenCalled();

      resolveCpuBanner();
      await flush();

      expect(playResolveTurnEvents).toHaveBeenCalled();
    });

    it('polls consumeCpuTurn once the turn starts, animates plan -> hold -> resolve, then opens the next turn (AC 6, 7, 11)', async () => {
      queueMatchStates(
        makeState({ grid: [[plainTile()]], activeTeam: 2, turn: 1 }),
        makeState({ grid: [[plainTile()]], activeTeam: 1, turn: 2 })
      );
      const moveEvent: GameEvent = {
        type: 'unitMoved',
        unitId: unitID(0x21),
        from: { x: 0, y: 0 },
        to: { x: 0, y: 0 },
      };
      const damagedEvent: GameEvent = {
        type: 'unitDamaged',
        unitId: unitID(0x21),
        newHp: 1,
        position: { x: 0, y: 0 },
      };
      vi.mocked(consumeCpuTurn).mockResolvedValue(
        readyStatus({ planGameEvents: [moveEvent], resolveTurnGameEvents: [damagedEvent] })
      );

      await bootScene();
      await flush();

      expect(consumeCpuTurn).toHaveBeenCalled();
      delayedCallAt(CPU_PLAN_RESOLVE_HOLD_MS)();
      await flush();

      expect(playResolveTurnEvents).toHaveBeenCalledWith(
        [damagedEvent],
        expect.objectContaining({})
      );
      expect(turnBannerPlay).toHaveBeenCalledTimes(2);
      expect(turnBannerPlay).toHaveBeenCalledWith(1);
    });

    it("locally reflects the CPU's own bombPlaced plan event in gameStateSnapshot, without a server round trip (AC 1, 3)", async () => {
      const preState = makeState({ grid: [[plainTile()]], activeTeam: 2, turn: 1 });
      const nextTurnState = makeState({ grid: [[plainTile()]], activeTeam: 1, turn: 2 });
      queueMatchStates(preState, nextTurnState);
      const bombPlacedEvent = makeBombPlacedEvent({ bombId: bombID(5) });
      const countdownEvent: GameEvent = {
        type: 'bombCountdownUpdated',
        bombId: bombID(5),
        position: { x: 0, y: 0 },
        countdown: 2,
      };
      vi.mocked(consumeCpuTurn).mockResolvedValue(
        readyStatus({
          planGameEvents: [bombPlacedEvent],
          resolveTurnGameEvents: [countdownEvent],
        })
      );

      await bootScene();
      await flush();
      delayedCallAt(CPU_PLAN_RESOLVE_HOLD_MS)();
      await flush();

      const [events, options] = vi.mocked(playResolveTurnEvents).mock.calls.at(-1)!;
      expect(events).toEqual([countdownEvent]);
      expect(options.gameStateSnapshot.bombs).toContainEqual({
        id: 5,
        ownerId: 0,
        position: { x: 0, y: 0 },
        range: 2,
        countdown: 3,
      });
    });

    it("keeps a bomb from an earlier turn in gameStateSnapshot even though it explodes during this turn's resolution", async () => {
      const oldBomb = makeBomb({ id: bombID(9) });
      const preState = makeState({
        grid: [[plainTile()]],
        activeTeam: 2,
        turn: 6,
        bombs: [oldBomb],
      });
      const nextTurnState = makeState({ grid: [[plainTile()]], activeTeam: 1, turn: 7 });
      queueMatchStates(preState, nextTurnState);
      const countdownEvent: GameEvent = {
        type: 'bombCountdownUpdated',
        bombId: bombID(9),
        position: { x: 0, y: 0 },
        countdown: 0,
      };
      const explodedEvent: GameEvent = {
        type: 'bombExploded',
        bombId: bombID(9),
        position: { x: 0, y: 0 },
        affectedPositions: [],
      };
      vi.mocked(consumeCpuTurn).mockResolvedValue(
        readyStatus({ resolveTurnGameEvents: [countdownEvent, explodedEvent] })
      );

      await bootScene();
      await flush();

      const [events, options] = vi.mocked(playResolveTurnEvents).mock.calls.at(-1)!;
      expect(events).toEqual([countdownEvent, explodedEvent]);
      expect(options.gameStateSnapshot.bombs).toContainEqual(oldBomb);
    });

    it('animates planGameEvents one at a time, holding CPU_PLAN_EVENT_STEP_MS between each (AC 2)', async () => {
      const unitA = makeUnit({ id: unitID(0x21), team: 2, position: { x: 0, y: 0 } });
      const unitB = makeUnit({ id: unitID(0x22), team: 2, position: { x: 0, y: 0 } });
      queueMatchStates(
        makeState({
          grid: [[plainTile()]],
          activeTeam: 2,
          turn: 1,
          units: [unitA, unitB],
        }),
        makeState({ grid: [[plainTile()]], activeTeam: 1, turn: 2, units: [unitA, unitB] })
      );
      const firstMove: GameEvent = {
        type: 'unitMoved',
        unitId: unitID(0x21),
        from: { x: 0, y: 0 },
        to: { x: 0, y: 0 },
      };
      const secondMove: GameEvent = {
        type: 'unitMoved',
        unitId: unitID(0x22),
        from: { x: 0, y: 0 },
        to: { x: 0, y: 0 },
      };
      vi.mocked(consumeCpuTurn).mockResolvedValue(
        readyStatus({ planGameEvents: [firstMove, secondMove] })
      );

      await bootScene();
      await flush();
      await flush();

      expect(mockScene.tweens.add).toHaveBeenCalledTimes(1);

      delayedCallAt(CPU_PLAN_EVENT_STEP_MS)();
      await flush();

      expect(mockScene.tweens.add).toHaveBeenCalledTimes(2);
    });

    it('skips the 600ms hold when planGameEvents is empty (AC 10)', async () => {
      queueMatchStates(
        makeState({ grid: [[plainTile()]], activeTeam: 2, turn: 1 }),
        makeState({ grid: [[plainTile()]], activeTeam: 1, turn: 2 })
      );
      vi.mocked(consumeCpuTurn).mockResolvedValue(readyStatus());

      await bootScene();

      expect(mockScene.time.delayedCall).not.toHaveBeenCalledWith(
        CPU_PLAN_RESOLVE_HOLD_MS,
        expect.any(Function)
      );
      expect(turnBannerPlay).toHaveBeenCalledTimes(2);
    });

    it('retries TurnPhasePlanning with backoff 250/500/1000/2000ms before succeeding', async () => {
      queueMatchStates(
        makeState({ grid: [[plainTile()]], activeTeam: 2, turn: 1 }),
        makeState({ grid: [[plainTile()]], activeTeam: 1, turn: 2 })
      );
      vi.mocked(consumeCpuTurn)
        .mockResolvedValueOnce({
          turnPhase: 'TurnPhasePlanning',
          planGameEvents: [],
          resolveTurnGameEvents: [],
        })
        .mockResolvedValueOnce({
          turnPhase: 'TurnPhasePlanning',
          planGameEvents: [],
          resolveTurnGameEvents: [],
        })
        .mockResolvedValue(readyStatus());

      await bootScene();
      await flush();
      delayedCallAt(CPU_POLL_BACKOFF_MS[0])();
      await flush();
      delayedCallAt(CPU_POLL_BACKOFF_MS[1])();
      await flush();

      expect(consumeCpuTurn).toHaveBeenCalledTimes(3);
      expect(turnBannerPlay).toHaveBeenCalledTimes(2);
    });

    it('locks unit-click interactions through the whole CPU turn and only releases after the Player TurnBanner finishes (AC 6)', async () => {
      const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
      queueMatchStates(
        makeState({ grid: [[plainTile()]], activeTeam: 2, turn: 1, units: [unit] }),
        makeState({ grid: [[plainTile()]], activeTeam: 1, turn: 2, units: [unit] })
      );
      vi.mocked(consumeCpuTurn).mockResolvedValue(readyStatus());
      let resolveHumanBanner: () => void = () => undefined;
      turnBannerPlay.mockImplementation(activeTeam => {
        if (activeTeam === 1) {
          return new Promise<void>(resolve => {
            resolveHumanBanner = resolve;
          });
        }
        return Promise.resolve();
      });

      await bootScene();
      await flush();

      const containersBefore = mockScene.add.container.mock.calls.length;
      pointerDownOf(occupantSprite(0))();
      expect(mockScene.add.container.mock.calls.length).toBe(containersBefore);

      resolveHumanBanner();
      await flush();

      pointerDownOf(occupantSprite(0))();
      expect(mockScene.add.container.mock.calls.length).toBeGreaterThan(containersBefore);
    });

    it('opens VictoryCutscene instead of beginTurn() when resolveTurnGameEvents ends with matchEnded (AC 11)', async () => {
      queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 2, turn: 1 }));
      vi.mocked(consumeCpuTurn).mockResolvedValue(
        readyStatus({ resolveTurnGameEvents: [{ type: 'matchEnded', winnerTeamId: 2 }] })
      );

      await bootScene();

      expect(victoryCutscenePlay).toHaveBeenCalledWith(2, expect.any(String), expect.any(Object));
      expect(turnBannerPlay).toHaveBeenCalledTimes(1);
    });

    it('re-renders silently from getMatchState() when polling times out but the turn advanced (AC 12)', async () => {
      queueMatchStates(
        makeState({ grid: [[plainTile()]], activeTeam: 2, turn: 1 }),
        makeState({ grid: [[plainTile()]], activeTeam: 1, turn: 2 })
      );
      vi.mocked(consumeCpuTurn).mockResolvedValue({
        turnPhase: 'TurnPhasePlanning',
        planGameEvents: [],
        resolveTurnGameEvents: [],
      });
      const dateNowSpy = vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(31000);

      await bootScene();
      await flush();
      fireCameraFadeOutComplete();
      await flush();
      dateNowSpy.mockRestore();

      expect(mockScene.add.text).not.toHaveBeenCalledWith(
        expect.any(Number),
        expect.any(Number),
        expect.stringContaining('did not complete'),
        expect.anything()
      );
      expect(turnBannerPlay).toHaveBeenCalledTimes(2);
    });

    it('surfaces an error and never force-ends the match when polling times out and the turn is unchanged (AC 12)', async () => {
      queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 2, turn: 1 }));
      vi.mocked(consumeCpuTurn).mockResolvedValue({
        turnPhase: 'TurnPhasePlanning',
        planGameEvents: [],
        resolveTurnGameEvents: [],
      });
      const dateNowSpy = vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(31000);

      await bootScene();
      await flush();
      dateNowSpy.mockRestore();

      expect(victoryCutscenePlay).not.toHaveBeenCalled();
      expect(turnBannerPlay).toHaveBeenCalledTimes(1);
    });

    it('retries via the backoff schedule while still within budget (wall-clock never exceeds 30s)', async () => {
      queueMatchStates(
        makeState({ grid: [[plainTile()]], activeTeam: 2, turn: 1 }),
        makeState({ grid: [[plainTile()]], activeTeam: 1, turn: 2 })
      );
      vi.mocked(consumeCpuTurn)
        .mockResolvedValueOnce({
          turnPhase: 'TurnPhasePlanning',
          planGameEvents: [],
          resolveTurnGameEvents: [],
        })
        .mockResolvedValue(readyStatus());

      await bootScene();
      await flush();
      drainDelayedCalls();
      await flush();

      expect(consumeCpuTurn).toHaveBeenCalledTimes(2);
      expect(turnBannerPlay).toHaveBeenCalledTimes(2);
    });

    it('treats TurnPhaseIdle as a bug signal: stops polling, renders none of its events, and runs the same recovery as AC 12 (AC 13)', async () => {
      queueMatchStates(
        makeState({ grid: [[plainTile()]], activeTeam: 2, turn: 1 }),
        makeState({ grid: [[plainTile()]], activeTeam: 1, turn: 2 })
      );
      vi.mocked(consumeCpuTurn).mockResolvedValue({
        turnPhase: 'TurnPhaseIdle',
        planGameEvents: [
          { type: 'unitMoved', unitId: unitID(1), from: { x: 0, y: 0 }, to: { x: 0, y: 0 } },
        ],
        resolveTurnGameEvents: [],
      });

      await bootScene();
      fireCameraFadeOutComplete();
      await flush();

      expect(consumeCpuTurn).toHaveBeenCalledTimes(1);
      expect(playResolveTurnEvents).not.toHaveBeenCalled();
      expect(turnBannerPlay).toHaveBeenCalledTimes(2);
    });

    it('does not end the match when the scene shuts down during the CPU resolve playback', async () => {
      const playback = deferred<undefined>();
      queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 2 }));
      vi.mocked(consumeCpuTurn).mockResolvedValue(
        readyStatus({ resolveTurnGameEvents: [{ type: 'matchEnded', winnerTeamId: 2 }] })
      );
      vi.mocked(playResolveTurnEvents).mockReturnValue({ ok: true, done: playback.promise });
      await bootScene();
      await flush();
      expect(playResolveTurnEvents).toHaveBeenCalled();

      fireShutdown();
      playback.resolve(undefined);
      await flush();

      expect(victoryCutscenePlay).not.toHaveBeenCalled();
    });

    it('runs the same recovery when consumeCpuTurn rejects', async () => {
      queueMatchStates(
        makeState({ grid: [[plainTile()]], activeTeam: 2, turn: 1 }),
        makeState({ grid: [[plainTile()]], activeTeam: 1, turn: 2 })
      );
      vi.mocked(consumeCpuTurn).mockRejectedValue(new Error('network fail'));
      vi.spyOn(console, 'error').mockImplementation(() => undefined);

      await bootScene();
      fireCameraFadeOutComplete();
      await flush();

      expect(getMatchState).toHaveBeenCalledTimes(4);
      expect(playResolveTurnEvents).not.toHaveBeenCalled();
      expect(turnBannerPlay).toHaveBeenCalledTimes(2);
    });

    function queueCpuThenPlayer(units = [makeUnit({ id: unitID(0x21), team: 2 })]): void {
      queueMatchStates(
        makeState({ grid: [[plainTile(), plainTile()]], activeTeam: 2, turn: 1, units }),
        makeState({ grid: [[plainTile(), plainTile()]], activeTeam: 1, turn: 2, units })
      );
    }

    function queueCpuTurn(): void {
      const units = [makeUnit({ id: unitID(0x21), team: 2 })];
      queueMatchStates(
        makeState({ grid: [[plainTile(), plainTile()]], activeTeam: 2, turn: 1, units })
      );
    }

    const plannedMove = (toX: number): GameEvent => ({
      type: 'unitMoved',
      unitId: unitID(0x21),
      from: { x: 0, y: 0 },
      to: { x: toX, y: 0 },
    });

    it('reflects a planned unitMoved in the snapshot units', async () => {
      queueCpuThenPlayer();
      vi.mocked(consumeCpuTurn).mockResolvedValue(
        readyStatus({ planGameEvents: [plannedMove(1)] })
      );

      await bootScene();
      await flush();
      delayedCallAt(CPU_PLAN_RESOLVE_HOLD_MS)();
      await flush();

      const [, options] = vi.mocked(playResolveTurnEvents).mock.calls.at(-1)!;
      expect(options.gameStateSnapshot.units[0]!.position).toEqual({ x: 1, y: 0 });
    });

    it('caps the poll backoff at 2000ms', async () => {
      queueCpuThenPlayer();
      const planning = readyStatus({ turnPhase: 'TurnPhasePlanning' });
      const consume = vi.mocked(consumeCpuTurn).mockResolvedValue(readyStatus());
      for (let i = 0; i < 5; i++) {
        consume.mockResolvedValueOnce(planning);
      }

      await bootScene();
      for (let i = 0; i < 5; i++) {
        await flush();
        (mockScene.time.delayedCall.mock.calls.at(-1)![1] as () => void)();
      }
      await flush();

      expect(mockScene.time.delayedCall.mock.calls.map(c => c[0] as number)).toEqual([
        250, 500, 1000, 2000, 2000,
      ]);
    });

    function prayedPlan(prayedBombId: number): GameEvent[] {
      return [
        { type: 'unitPrayed', unitId: unitID(0x21), target: { x: 0, y: 0 } },
        {
          type: 'bombCountdownUpdated',
          bombId: bombID(prayedBombId),
          position: { x: 0, y: 0 },
          countdown: 8,
        },
      ];
    }

    async function replayPrayedPlan(prayedBombId: number): Promise<void> {
      const bombs = [makeBomb({ id: bombID(9), countdown: 7 })];
      queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 2, bombs }));
      vi.mocked(consumeCpuTurn).mockResolvedValue(
        readyStatus({ planGameEvents: prayedPlan(prayedBombId) })
      );
      await bootScene();
      await flush();
    }

    it("redraws a bomb's countdown only after a CPU Pray's flash ends", async () => {
      await replayPrayedPlan(9);
      expect(textByContent('7').setText).not.toHaveBeenCalledWith('8');

      await finishPrayFlash();

      expect(textByContent('7').setText).toHaveBeenCalledWith('8');
      expect(mockScene.time.delayedCall).not.toHaveBeenCalledWith(
        CPU_PLAN_EVENT_STEP_MS,
        expect.any(Function)
      );
    });

    it('does not redraw or resolve when the scene shuts down during a CPU Pray flash', async () => {
      await replayPrayedPlan(9);
      expect(flashTweens()).toHaveLength(1);
      const redraws = textByContent('7').setText.mock.calls.length;

      fireShutdown();
      await flush();

      expect(textByContent('7').setText).toHaveBeenCalledTimes(redraws);
      expect(playResolveTurnEvents).not.toHaveBeenCalled();
    });

    it('shows an error and stops for a countdown update of an unknown bomb', async () => {
      await replayPrayedPlan(5);
      await finishPrayFlash();

      expect(textCalls().map(c => c[2])).toContain(
        'Invalid bombCountdownUpdated event received from server'
      );
      expect(playResolveTurnEvents).not.toHaveBeenCalled();
    });

    it('stops before resolving when a planned event is out of bounds', async () => {
      queueCpuTurn();
      vi.mocked(consumeCpuTurn).mockResolvedValue(
        readyStatus({ planGameEvents: [plannedMove(9)] })
      );

      await bootScene();
      await flush();
      drainDelayedCalls();
      await flush();

      expect(playResolveTurnEvents).not.toHaveBeenCalled();
    });

    it.each([
      ['the step wait', [plannedMove(1), plannedMove(0)], CPU_PLAN_EVENT_STEP_MS, 0],
      ['the resolve hold', [plannedMove(1)], CPU_PLAN_RESOLVE_HOLD_MS, 1],
    ])(
      'stops when the scene shuts down during %s',
      async (_name, planGameEvents, waitMs, holds) => {
        queueCpuTurn();
        vi.mocked(consumeCpuTurn).mockResolvedValue(readyStatus({ planGameEvents }));

        await bootScene();
        await flush();
        expect(mockScene.time.delayedCall).toHaveBeenCalledWith(waitMs, expect.any(Function));
        fireShutdown();
        await flush();

        expect(
          mockScene.time.delayedCall.mock.calls.filter(c => c[0] === CPU_PLAN_RESOLVE_HOLD_MS)
        ).toHaveLength(holds);
        expect(playResolveTurnEvents).not.toHaveBeenCalled();
      }
    );
  });

  describe('a resolve', () => {
    it('adds no pray flash for a countdown tick', async () => {
      const bombs = [makeBomb({ id: bombID(9), countdown: 7 })];
      queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 1, bombs }));
      vi.mocked(resolveTurn).mockResolvedValue({
        planGameEvents: [],
        resolveTurnGameEvents: [
          {
            type: 'bombCountdownUpdated',
            bombId: bombID(9),
            position: { x: 0, y: 0 },
            countdown: 6,
          },
        ],
      });
      await bootScene();

      clickSummaryPanelButton('resolve');
      const [yesButtonContainer] = lastContainers(2);
      pointerDownOf(yesButtonContainer!)();
      await flush();

      expect(playResolveTurnEvents).toHaveBeenCalled();
      expect(flashTweens()).toHaveLength(0);
    });
  });

  describe('a player Pray', () => {
    const prayEvents = (target: Coordinate, prayedBombId = 9): GameEvent[] => [
      { type: 'unitPrayed', unitId: unitID(7), target },
      {
        type: 'bombCountdownUpdated',
        bombId: bombID(prayedBombId),
        position: target,
        countdown: 8,
      },
    ];

    async function submitPray(events: GameEvent[]): Promise<void> {
      const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
      const bombs = [makeBomb({ id: bombID(9), countdown: 7, position: { x: 1, y: 0 } })];
      queueMatchStates(
        makeState({ grid: [[plainTile(), plainTile()]], activeTeam: 1, units: [unit], bombs })
      );
      vi.mocked(getAllowedTiles).mockResolvedValue([{ x: 1, y: 0 }]);
      vi.mocked(submitTurnCommand).mockResolvedValue(events);
      await bootScene();
      await submitViaUI(occupantSprite(0), MOVE_BUTTON);
      await flush();
    }

    function unitClickOpensPanel(): boolean {
      const before = mockScene.add.container.mock.calls.length;
      pointerDownOf(occupantSprite(0))();
      return mockScene.add.container.mock.calls.length > before;
    }

    const shownTexts = () => textCalls().map(c => c[2]);

    it('takes no input and keeps the countdown until the flash ends', async () => {
      await submitPray(prayEvents({ x: 1, y: 0 }));

      expect(textByContent('7').setText).not.toHaveBeenCalledWith('8');
      expect(unitClickOpensPanel()).toBe(false);
      pointerDownOf(matchSummaryButtonGraphics())();
      expect(shownTexts()).not.toContain('Surrender');

      await finishPrayFlash();

      expect(textByContent('7').setText).toHaveBeenCalledWith('8');
      expect(unitClickOpensPanel()).toBe(true);
    });

    it('neither redraws nor refetches when the scene shuts down during the flash', async () => {
      await submitPray(prayEvents({ x: 1, y: 0 }));
      expect(flashTweens()).toHaveLength(1);
      const redraws = textByContent('7').setText.mock.calls.length;
      const fetches = vi.mocked(getMatchState).mock.calls.length;

      fireShutdown();
      await flush();

      expect(textByContent('7').setText).toHaveBeenCalledTimes(redraws);
      expect(getMatchState).toHaveBeenCalledTimes(fetches);
    });

    it('rejects a target off the board without a flash and redraws from the server', async () => {
      await submitPray(prayEvents({ x: 5, y: 0 }));

      expect(shownTexts()).toContain('Invalid unitPrayed event received from server');
      expect(flashTweens()).toHaveLength(0);
      expect(allSprites()).toHaveLength(4);
    });

    it('reports an unknown bomb after the flash and unlocks input', async () => {
      await submitPray(prayEvents({ x: 1, y: 0 }, 5));

      await finishPrayFlash();

      expect(shownTexts()).toContain('Invalid bombCountdownUpdated event received from server');
      expect(unitClickOpensPanel()).toBe(true);
    });

    it('reports a failed refresh after the flash and unlocks input', async () => {
      await submitPray(prayEvents({ x: 1, y: 0 }));
      vi.mocked(getMatchState).mockRejectedValue(new Error('network fail'));

      await finishPrayFlash();

      expect(shownTexts()).toContain('Failed to refresh match state');
      expect(unitClickOpensPanel()).toBe(true);
    });
  });

  describe('a player resolve that is rejected or outlives the scene', () => {
    const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
    const playerState = makeState({ grid: [[plainTile()]], activeTeam: 1, units: [unit] });

    async function confirmResolve(): Promise<void> {
      queueMatchStates(playerState);
      await bootScene();
      clickSummaryPanelButton('resolve');
      const [yesButtonContainer] = lastContainers(2);
      pointerDownOf(yesButtonContainer!)();
      await flush();
    }

    it('redraws from the server and opens the next turn, without awaiting done, when the events are rejected', async () => {
      vi.mocked(resolveTurn).mockResolvedValue({ planGameEvents: [], resolveTurnGameEvents: [] });
      vi.mocked(playResolveTurnEvents).mockReturnValue({
        ok: false,
        done: deferred<undefined>().promise,
      });

      await confirmResolve();

      expect(occupantSprite(0).destroy).toHaveBeenCalled();
      expect(turnBannerPlay).toHaveBeenCalledTimes(2);
    });

    it.each(['resolves', 'rejects'] as const)(
      'does nothing more when the scene shuts down before resolveTurn %s',
      async outcome => {
        const reply = deferred<Awaited<ReturnType<typeof resolveTurn>>>();
        vi.mocked(resolveTurn).mockReturnValue(reply.promise);
        await confirmResolve();
        const fetches = vi.mocked(getMatchState).mock.calls.length;

        fireShutdown();
        if (outcome === 'resolves') {
          reply.resolve({ planGameEvents: [], resolveTurnGameEvents: [] });
        } else {
          reply.reject(new Error('resolve failed'));
        }
        await flush();

        expect(playResolveTurnEvents).not.toHaveBeenCalled();
        expect(getMatchState).toHaveBeenCalledTimes(fetches);
        expect(textCalls().map(c => c[2])).not.toContain('resolve failed');
      }
    );

    it('does not refetch when the scene shuts down during the event playback', async () => {
      const playback = deferred<undefined>();
      vi.mocked(resolveTurn).mockResolvedValue({ planGameEvents: [], resolveTurnGameEvents: [] });
      vi.mocked(playResolveTurnEvents).mockReturnValue({ ok: true, done: playback.promise });
      await confirmResolve();
      expect(getMatchState).toHaveBeenCalledTimes(2);

      fireShutdown();
      playback.resolve(undefined);
      await flush();

      expect(getMatchState).toHaveBeenCalledTimes(2);
    });

    it.each<[string, GameEvent[]]>([
      ['a match end', [{ type: 'matchEnded', winnerTeamId: 1 }]],
      ['a next turn', []],
    ])(
      'does not go on to %s when the scene shuts down during the resync',
      async (_name, resolveTurnGameEvents) => {
        const resync = deferred<GameState>();
        const panelUpdate = vi.spyOn(TurnPanel.prototype, 'update');
        vi.mocked(resolveTurn).mockImplementation(() => {
          vi.mocked(getMatchState).mockReturnValueOnce(resync.promise);
          return Promise.resolve({ planGameEvents: [], resolveTurnGameEvents });
        });
        await confirmResolve();
        const fetches = vi.mocked(getMatchState).mock.calls.length;
        const updates = panelUpdate.mock.calls.length;

        fireShutdown();
        resync.resolve(playerState);
        await flush();

        expect(panelUpdate).toHaveBeenCalledTimes(updates);
        expect(victoryCutscenePlay).not.toHaveBeenCalled();
        expect(getMatchState).toHaveBeenCalledTimes(fetches);
        panelUpdate.mockRestore();
      }
    );
  });

  describe('shutdown while a turn command or the cutscene is pending', () => {
    it.each(['resolves', 'rejects'] as const)(
      'applies nothing when the scene shuts down before submitTurnCommand %s',
      async outcome => {
        const reply = deferred<GameEvent[]>();
        const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
        queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 1, units: [unit] }));
        vi.mocked(getAllowedTiles).mockResolvedValue([{ x: 0, y: 0 }]);
        vi.mocked(submitTurnCommand).mockReturnValue(reply.promise);
        await bootScene();
        await submitViaUI(occupantSprite(0), MOVE_BUTTON);
        const fetches = vi.mocked(getMatchState).mock.calls.length;
        const tweens = mockScene.tweens.add.mock.calls.length;

        fireShutdown();
        if (outcome === 'resolves') {
          reply.resolve([
            { type: 'unitMoved', unitId: unitID(7), from: { x: 0, y: 0 }, to: { x: 0, y: 0 } },
          ]);
        } else {
          reply.reject(new Error('submit failed'));
        }
        await flush();

        expect(mockScene.tweens.add).toHaveBeenCalledTimes(tweens);
        expect(getMatchState).toHaveBeenCalledTimes(fetches);
        expect(textCalls().map(c => c[2])).not.toContain('submit failed');
      }
    );

    it.each(['resolves', 'rejects'] as const)(
      'plays no TurnBanner when the scene shuts down before the sudden-death cutscene %s',
      async outcome => {
        const cutscene = deferred<undefined>();
        suddenDeathCutscenePlay.mockReturnValue(cutscene.promise);
        queueMatchStates(
          makeState({
            grid: [[plainTile()]],
            inSuddenDeath: true,
            turnStartEvents: [makeBombPlacedEvent()],
          })
        );
        await bootScene();
        expect(suddenDeathCutscenePlay).toHaveBeenCalledOnce();

        fireShutdown();
        if (outcome === 'resolves') {
          cutscene.resolve(undefined);
        } else {
          cutscene.reject(new Error('cutscene failed'));
        }
        await flush();

        expect(turnBannerPlay).not.toHaveBeenCalled();
        expect(textCalls().map(c => c[2])).not.toContain('cutscene failed');
      }
    );
  });

  describe('turn start before the match config arrives', () => {
    let showError: MockInstance<ErrorPanel['show']>;

    beforeEach(() => {
      showError = vi.spyOn(ErrorPanel.prototype, 'show');
      vi.mocked(consumeCpuTurn).mockResolvedValue({
        turnPhase: 'TurnPhaseReady',
        planGameEvents: [],
        resolveTurnGameEvents: [{ type: 'matchEnded', winnerTeamId: 2 }],
      });
    });

    afterEach(() => {
      showError.mockRestore();
    });

    function turnState(team: number): GameState {
      const unit = makeUnit({ id: unitID(7), team, position: { x: 0, y: 0 } });
      return makeState({ grid: [[plainTile()]], activeTeam: team, units: [unit] });
    }

    function pendingConfig(): {
      resolve: (cfg: GameCfg) => void;
      reject: (err: Error) => void;
    } {
      const reply = {
        resolve: (_cfg: GameCfg): void => undefined,
        reject: (_err: Error): void => undefined,
      };
      vi.mocked(getMatchConfig).mockReturnValueOnce(
        new Promise<GameCfg>((resolve, reject) => {
          reply.resolve = resolve;
          reply.reject = reject;
        })
      );
      return reply;
    }

    function clickingUnitOpensPanel(): boolean {
      const before = mockScene.add.container.mock.calls.length;
      pointerDownOf(occupantSprite(0))();
      return mockScene.add.container.mock.calls.length > before;
    }

    function failBeginTurnStateFetch(): void {
      vi.mocked(getMatchState)
        .mockResolvedValueOnce(turnState(1))
        .mockRejectedValueOnce(new Error('state failed'));
    }

    it('keeps the CPU turn locked until the reply, then runs it', async () => {
      queueMatchStates(turnState(2));
      const config = pendingConfig();
      await bootScene();

      expect(clickingUnitOpensPanel()).toBe(false);

      config.resolve(makeCfg({ vsCpu: true }));
      await flush();

      expect(playResolveTurnEvents).toHaveBeenCalledOnce();
    });

    it('keeps a player turn locked until the reply', async () => {
      queueMatchStates(turnState(1));
      const config = pendingConfig();
      await bootScene();

      expect(clickingUnitOpensPanel()).toBe(false);

      config.resolve(makeCfg());
      await flush();

      expect(clickingUnitOpensPanel()).toBe(true);
    });

    it('stays locked with a single error when the config request fails', async () => {
      queueMatchStates(turnState(1));
      vi.mocked(getMatchConfig).mockRejectedValueOnce(new Error('config failed'));
      await bootScene();

      expect(showError.mock.calls).toEqual([['Failed to load match config']]);
      expect(clickingUnitOpensPanel()).toBe(false);
      expect(consumeCpuTurn).not.toHaveBeenCalled();
    });

    it('unlocks after the reply when the turn-start state fetch fails', async () => {
      failBeginTurnStateFetch();
      const config = pendingConfig();
      await bootScene();

      expect(clickingUnitOpensPanel()).toBe(false);

      config.resolve(makeCfg());
      await flush();

      expect(clickingUnitOpensPanel()).toBe(true);
    });

    it('stays locked when both the state fetch and the config request fail', async () => {
      failBeginTurnStateFetch();
      const config = pendingConfig();
      await bootScene();

      expect(clickingUnitOpensPanel()).toBe(false);

      config.reject(new Error('config failed'));
      await flush();

      expect(clickingUnitOpensPanel()).toBe(false);
    });

    it('ignores the config reply of an earlier visit', async () => {
      queueMatchStates(turnState(2));
      const oldConfig = pendingConfig();
      const scene = await bootScene();

      fireShutdown();
      pendingConfig();
      scene.create({ roomId: 'room-abc' });
      await flush();
      oldConfig.resolve(makeCfg({ vsCpu: true }));
      await flush();

      expect(clickingUnitOpensPanel()).toBe(false);
      expect(consumeCpuTurn).not.toHaveBeenCalled();
      expect(showError).not.toHaveBeenCalled();
    });

    it('stays locked on a CPU turn whose banner fails', async () => {
      queueMatchStates(turnState(2));
      vi.mocked(getMatchConfig).mockResolvedValueOnce(makeCfg({ vsCpu: true }));
      turnBannerPlay.mockRejectedValue(new Error('banner failed'));
      await bootScene();

      expect(clickingUnitOpensPanel()).toBe(false);
      expect(playResolveTurnEvents).not.toHaveBeenCalled();
    });
  });

  describe('victory cutscene and rematch', () => {
    async function resolveWithMatchEnded(winnerTeamId: number): Promise<void> {
      await setUpEmptyBoardAndClickResolve();
      const event: GameEvent = { type: 'matchEnded', winnerTeamId };
      vi.mocked(resolveTurn).mockResolvedValue({
        planGameEvents: [],
        resolveTurnGameEvents: [event],
      });

      const [yesButtonContainer] = lastContainers(2);
      pointerDownOf(yesButtonContainer!)();
      await flush();
    }

    it.each([1, 2, -1])(
      'renders VictoryCutscene(%i) instead of looping into another beginTurn when resolveTurn reports matchEnded',
      async winnerTeamId => {
        await resolveWithMatchEnded(winnerTeamId);

        expect(victoryCutscenePlay).toHaveBeenCalledWith(
          winnerTeamId,
          expect.any(String),
          expect.any(Object)
        );
        expect(turnBannerPlay).toHaveBeenCalledTimes(1);
      }
    );

    it('shows an error and does not render VictoryCutscene when winnerTeamId is out of range', async () => {
      await resolveWithMatchEnded(3);

      expect(victoryCutscenePlay).not.toHaveBeenCalled();
      expect(mockScene.add.text).toHaveBeenCalledWith(
        expect.any(Number),
        expect.any(Number),
        'Invalid matchEnded event received from server',
        expect.objectContaining({})
      );
    });

    it('permanently disables unit-click and resolve-button interactions once the match has ended', async () => {
      const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
      queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 1, units: [unit] }));
      await bootScene();
      vi.mocked(resolveTurn).mockResolvedValue({
        planGameEvents: [],
        resolveTurnGameEvents: [{ type: 'matchEnded', winnerTeamId: 1 }],
      });

      clickSummaryPanelButton('resolve');
      const [yesButtonContainer] = lastContainers(2);
      pointerDownOf(yesButtonContainer!)();
      await flush();

      const graphicsBefore = mockScene.add.graphics.mock.calls.length;
      pointerDownOf(occupantSprite(0))();
      expect(mockScene.add.graphics.mock.calls.length).toBe(graphicsBefore);
    });

    it('rematch: fades out, then restarts the scene with the same roomId and isRematch=true', async () => {
      await resolveWithMatchEnded(1);

      const onRematch = victoryCutscenePlay.mock.calls[0]![2].onRematch;
      onRematch();

      expect(mockScene.cameras.main.fadeOut).toHaveBeenCalledWith(200, 0, 0, 0);
      expect(mockScene.scene.restart).not.toHaveBeenCalled();

      fireCameraFadeOutComplete();

      expect(mockScene.scene.restart).toHaveBeenCalledWith({
        roomId: 'room-abc',
        isRematch: true,
      });
    });

    it('create() calls rematch() before getMatchState() and fades back in when isRematch is true', async () => {
      queueMatchStates(makeState({ grid: [[plainTile()]] }));
      vi.mocked(rematch).mockResolvedValue({ success: true });

      await bootScene({ isRematch: true });

      expect(rematch).toHaveBeenCalledOnce();
      expect(getMatchState).toHaveBeenCalled();
      expect(mockScene.cameras.main.fadeIn).toHaveBeenCalledWith(200);
    });

    it('does not call rematch() on a normal (non-rematch) create(), but still fades in (fadeTransition)', async () => {
      queueMatchStates(makeState({ grid: [[plainTile()]] }));

      await bootScene();

      expect(rematch).not.toHaveBeenCalled();
      expect(mockScene.cameras.main.fadeIn).toHaveBeenCalledWith(200);
    });

    it('a Prologue Match (vsCpu) shows Return to Title and fadeTransitions to TitleScene, deleting the match concurrently', async () => {
      vi.mocked(getMatchConfig).mockResolvedValue(makeCfg({ vsCpu: true }));
      let resolveDelete: () => void = () => undefined;
      vi.mocked(deleteMatch).mockReturnValue(
        new Promise<void>(resolve => {
          resolveDelete = resolve;
        })
      );
      await resolveWithMatchEnded(1);

      expect(victoryCutscenePlay).toHaveBeenCalledWith(1, 'Return to Title', expect.any(Object));
      const onReturnClicked = victoryCutscenePlay.mock.calls[0]![2].onReturnClicked;
      onReturnClicked();

      expect(mockScene.cameras.main.fadeOut).toHaveBeenCalledWith(200, 0, 0, 0);
      expect(deleteMatch).toHaveBeenCalledOnce();

      fireCameraFadeOutComplete();
      resolveDelete();
      await flush();

      expect(mockScene.scene.start).toHaveBeenCalledWith('TitleScene');
    });

    it('return to settings: fades out and calls deleteMatch() concurrently, then starts MatchSettingsScene once both settle', async () => {
      let resolveDelete: () => void = () => undefined;
      vi.mocked(deleteMatch).mockReturnValue(
        new Promise<void>(resolve => {
          resolveDelete = resolve;
        })
      );
      await resolveWithMatchEnded(1);

      const onReturnClicked = victoryCutscenePlay.mock.calls[0]![2].onReturnClicked;
      onReturnClicked();

      expect(mockScene.cameras.main.fadeOut).toHaveBeenCalledWith(200, 0, 0, 0);
      expect(deleteMatch).toHaveBeenCalledOnce();
      expect(mockScene.scene.start).not.toHaveBeenCalled();

      fireCameraFadeOutComplete();
      await flush();
      expect(mockScene.scene.start).not.toHaveBeenCalled();

      resolveDelete();
      await flush();

      expect(mockScene.scene.start).toHaveBeenCalledWith('MatchSettingsScene', {
        gameCfg: makeCfg(),
      });
    });

    it('logs the failure reason via console.error and still starts MatchSettingsScene when deleteMatch() rejects', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.mocked(deleteMatch).mockRejectedValue(new Error('delete failed'));
      await resolveWithMatchEnded(1);

      const onReturnClicked = victoryCutscenePlay.mock.calls[0]![2].onReturnClicked;
      onReturnClicked();
      fireCameraFadeOutComplete();
      await flush();

      expect(consoleSpy).toHaveBeenCalledWith('Failed to delete match:', 'delete failed');
      expect(mockScene.scene.start).toHaveBeenCalledWith('MatchSettingsScene', {
        gameCfg: makeCfg(),
      });
      consoleSpy.mockRestore();
    });

    it('ignores a second Rematch click while the first fade-out/restart is already in progress', async () => {
      await resolveWithMatchEnded(1);

      const onRematch = victoryCutscenePlay.mock.calls[0]![2].onRematch;
      onRematch();
      onRematch();

      expect(mockScene.cameras.main.fadeOut).toHaveBeenCalledTimes(1);
      fireCameraFadeOutComplete();
      expect(mockScene.scene.restart).toHaveBeenCalledTimes(1);
    });

    it('accepts Rematch again in the next match', async () => {
      queueMatchStates(makeState({ grid: [[plainTile()]] }));
      vi.mocked(rematch).mockResolvedValue({ success: true });
      vi.mocked(surrender).mockResolvedValue([{ type: 'matchEnded', winnerTeamId: 2 }]);
      const scene = await bootScene();
      for (const visit of [0, 1]) {
        if (visit === 1) {
          fireShutdown();
          mockScene.add.graphics.mockClear();
          mockScene.cameras.main.once.mockClear();
          scene.create({ roomId: 'room-abc', isRematch: true });
          await flush();
        }
        clickSummaryPanelButton('surrender');
        pointerDownOf(lastContainers(2)[0]!)();
        await flush();
        victoryCutscenePlay.mock.calls[visit]![2].onRematch();
        fireCameraFadeOutComplete();
      }

      expect(mockScene.scene.restart).toHaveBeenCalledTimes(2);
    });

    it('ignores a second Return-to-Settings click while the first fade-out/delete is already in progress', async () => {
      await resolveWithMatchEnded(1);

      const onReturnClicked = victoryCutscenePlay.mock.calls[0]![2].onReturnClicked;
      onReturnClicked();
      onReturnClicked();

      expect(mockScene.cameras.main.fadeOut).toHaveBeenCalledTimes(1);
      expect(deleteMatch).toHaveBeenCalledTimes(1);
      fireCameraFadeOutComplete();
      await flush();
      expect(mockScene.scene.start).toHaveBeenCalledTimes(1);
    });

    it('a stale getMatchState() fetch from before a rematch restart does not touch the new scene once it resolves', async () => {
      let resolveStaleState: (state: GameState) => void = () => undefined;
      vi.mocked(getMatchState).mockReturnValueOnce(
        new Promise<GameState>(resolve => {
          resolveStaleState = resolve;
        })
      );

      const scene = new MatchScene();
      scene.create({ roomId: 'room-abc' });
      await flush();

      fireShutdown();
      queueMatchStates(makeState({ grid: [[plainTile()]] }));
      scene.create({ roomId: 'room-abc', isRematch: true });
      await flush();

      const centerOnCallsBeforeStaleResolve = mockScene.cameras.main.centerOn.mock.calls.length;
      resolveStaleState(makeState({ grid: [[plainTile(), plainTile()]] }));
      await flush();

      expect(mockScene.cameras.main.centerOn.mock.calls.length).toBe(
        centerOnCallsBeforeStaleResolve
      );
    });

    it('does not flash the previous match Stage background while the rematch gameCfg is still loading', async () => {
      vi.mocked(getMatchConfig).mockResolvedValueOnce(makeCfg({ stagePreset: 'Plain' }));
      queueMatchStates(makeState({ grid: [[plainTile()]] }));

      const scene = new MatchScene();
      scene.create({ roomId: 'room-abc' });
      await flush();

      expect(mockScene.add.image).toHaveBeenLastCalledWith(
        expect.any(Number),
        expect.any(Number),
        'stage_plain',
        expect.any(String)
      );
      const imageCallsBeforeRematch = mockScene.add.image.mock.calls.length;

      fireShutdown();
      let resolveFreshCfg: (cfg: GameCfg) => void = () => undefined;
      vi.mocked(getMatchConfig).mockReturnValueOnce(
        new Promise<GameCfg>(resolve => {
          resolveFreshCfg = resolve;
        })
      );
      queueMatchStates(makeState({ grid: [[plainTile()]] }));
      scene.create({ roomId: 'room-abc', isRematch: true });
      await flush();

      expect(mockScene.add.image.mock.calls.length).toBe(imageCallsBeforeRematch);

      resolveFreshCfg(makeCfg({ stagePreset: 'Divided' }));
      await flush();

      expect(mockScene.add.image).toHaveBeenLastCalledWith(
        expect.any(Number),
        expect.any(Number),
        'stage_divided',
        expect.any(String)
      );
    });

    it('does not repaint using the previous match state while a rematch entry gameState fetch is still loading', async () => {
      vi.mocked(getMatchConfig).mockResolvedValueOnce(makeCfg({ stagePreset: 'Plain' }));
      queueMatchStates(makeState({ grid: [[plainTile()]] }));

      const scene = new MatchScene();
      scene.create({ roomId: 'room-abc' });
      await flush();

      const imageCallsBeforeRematch = mockScene.add.image.mock.calls.length;
      expect(imageCallsBeforeRematch).toBeGreaterThan(0);

      fireShutdown();
      let resolveFreshState: (state: GameState) => void = () => undefined;
      vi.mocked(getMatchState).mockReturnValueOnce(
        new Promise<GameState>(resolve => {
          resolveFreshState = resolve;
        })
      );
      vi.mocked(getMatchConfig).mockResolvedValueOnce(makeCfg({ stagePreset: 'Divided' }));
      scene.create({ roomId: 'room-abc', isRematch: true });
      await flush();

      expect(mockScene.add.image.mock.calls.length).toBe(imageCallsBeforeRematch);

      resolveFreshState(makeState({ grid: [[plainTile()]] }));
      await flush();

      expect(mockScene.add.image).toHaveBeenLastCalledWith(
        expect.any(Number),
        expect.any(Number),
        'stage_divided',
        expect.any(String)
      );
    });

    it('does not display the previous match maxTurns while a rematch entry gameCfg is still loading', async () => {
      vi.mocked(getMatchConfig).mockResolvedValueOnce(makeCfg({ maxTurns: 12 }));
      queueMatchStates(makeState({ grid: [[plainTile()]] }));

      const scene = new MatchScene();
      scene.create({ roomId: 'room-abc' });
      await flush();

      fireShutdown();
      let resolveFreshCfg: (cfg: GameCfg) => void = () => undefined;
      vi.mocked(getMatchConfig).mockReturnValueOnce(
        new Promise<GameCfg>(resolve => {
          resolveFreshCfg = resolve;
        })
      );
      queueMatchStates(makeState({ grid: [[plainTile()]] }));
      const textCallsBeforeRematch = mockScene.add.text.mock.calls.length;
      scene.create({ roomId: 'room-abc', isRematch: true });
      await flush();

      const textCallsDuringRematch = mockScene.add.text.mock.calls.slice(textCallsBeforeRematch);
      expect(textCallsDuringRematch).not.toContainEqual([
        expect.any(Number),
        expect.any(Number),
        '12',
        expect.objectContaining({}),
      ]);

      resolveFreshCfg(makeCfg({ maxTurns: 20 }));
      await flush();

      expect(mockScene.add.text).toHaveBeenCalledWith(
        expect.any(Number),
        expect.any(Number),
        '20',
        expect.objectContaining({})
      );
    });
  });

  describe('Reset flow (ResetTurnButton)', () => {
    it('fades the camera out then in (like Rematch), calls resetTurn() then getMatchState(), and rebuilds only the occupant layer', async () => {
      const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
      queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 1, units: [unit] }));
      vi.mocked(resetTurn).mockResolvedValue(undefined);

      await bootScene();
      mockScene.cameras.main.fadeIn.mockClear();

      const unitGraphics = occupantSprite(0);
      const grid = stageBackgroundImage();

      clickSummaryPanelButton('reset');
      const [yesButtonContainer] = lastContainers(2);
      pointerDownOf(yesButtonContainer!)();

      expect(mockScene.cameras.main.fadeOut).toHaveBeenCalledWith(200, 0, 0, 0);
      expect(mockScene.cameras.main.fadeIn).not.toHaveBeenCalled();

      await flush();

      expect(resetTurn).toHaveBeenCalledOnce();
      expect(getMatchState).toHaveBeenCalledTimes(3);
      expect(grid.destroy).not.toHaveBeenCalled();
      expect(unitGraphics.destroy).toHaveBeenCalled();
      expect(mockScene.cameras.main.fadeIn).toHaveBeenCalledWith(200);
    });

    it('re-enables interactions once resetTurn()+getMatchState() settle, independent of the undim tween finishing', async () => {
      const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
      queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 1, units: [unit] }));
      vi.mocked(resetTurn).mockResolvedValue(undefined);

      await bootScene();

      clickSummaryPanelButton('reset');
      const [yesButtonContainer] = lastContainers(2);
      pointerDownOf(yesButtonContainer!)();
      await flush();

      const freshUnitSprite = mockScene.add.sprite.mock.results.at(-1)!.value as ReturnType<
        typeof mockScene.add.sprite
      >;
      const containersBefore = mockScene.add.container.mock.calls.length;
      pointerDownOf(freshUnitSprite)();

      expect(mockScene.add.container.mock.calls.length).toBeGreaterThan(containersBefore);
    });

    it('shows an error and still re-enables interactions when resetTurn() rejects', async () => {
      const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
      queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 1, units: [unit] }));
      vi.mocked(resetTurn).mockRejectedValue(new Error('reset failed'));

      await bootScene();

      clickSummaryPanelButton('reset');
      const [yesButtonContainer] = lastContainers(2);
      pointerDownOf(yesButtonContainer!)();
      await flush();

      expect(mockScene.add.text).toHaveBeenCalledWith(
        expect.any(Number),
        expect.any(Number),
        'reset failed',
        expect.objectContaining({})
      );
      expect(getMatchState).toHaveBeenCalledTimes(2);

      const containersBefore = mockScene.add.container.mock.calls.length;
      pointerDownOf(occupantSprite(0))();
      expect(mockScene.add.container.mock.calls.length).toBeGreaterThan(containersBefore);
    });

    it('still schedules the dim overlay to fade out and destroy itself if the scene is shut down while resetTurn() is in flight', async () => {
      const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
      queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 1, units: [unit] }));
      let resolveReset: () => void = () => undefined;
      vi.mocked(resetTurn).mockReturnValue(
        new Promise<void>(resolve => {
          resolveReset = resolve;
        })
      );

      await bootScene();

      clickSummaryPanelButton('reset');
      const [yesButtonContainer] = lastContainers(2);
      pointerDownOf(yesButtonContainer!)();

      fireShutdown();
      resolveReset();
      await flush();

      expect(mockScene.cameras.main.fadeIn).toHaveBeenCalledWith(200);
    });

    it('clears the TurnCommandPanel action stack when ResetTurnButton opens the confirm dialog', async () => {
      await expectActionStackClearedBy('reset');
    });
  });

  describe('Surrender flow (SurrenderButton)', () => {
    it("calls surrender() with the currently active team's id and renders VictoryCutscene when matchEnded is returned", async () => {
      queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 2 }));
      vi.mocked(surrender).mockResolvedValue([{ type: 'matchEnded', winnerTeamId: 1 }]);

      await bootScene();
      clickSummaryPanelButton('surrender');
      const [yesButtonContainer] = lastContainers(2);
      pointerDownOf(yesButtonContainer!)();
      await flush();

      expect(surrender).toHaveBeenCalledWith({ teamId: 2 });
      expect(victoryCutscenePlay).toHaveBeenCalledWith(1, expect.any(String), expect.any(Object));
    });

    it('shows an error and does not render VictoryCutscene when the surrender response has no matchEnded event', async () => {
      queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 1 }));
      vi.mocked(surrender).mockResolvedValue([]);

      await bootScene();
      clickSummaryPanelButton('surrender');
      const [yesButtonContainer] = lastContainers(2);
      pointerDownOf(yesButtonContainer!)();
      await flush();

      expect(victoryCutscenePlay).not.toHaveBeenCalled();
      expect(mockScene.add.text).toHaveBeenCalledWith(
        expect.any(Number),
        expect.any(Number),
        'Invalid response from surrender',
        expect.objectContaining({})
      );
    });

    it('shows an error and does not render VictoryCutscene when surrender() rejects', async () => {
      queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 1 }));
      vi.mocked(surrender).mockRejectedValue(new Error('network down'));

      await bootScene();
      clickSummaryPanelButton('surrender');
      const [yesButtonContainer] = lastContainers(2);
      pointerDownOf(yesButtonContainer!)();
      await flush();

      expect(mockScene.add.text).toHaveBeenCalledWith(
        expect.any(Number),
        expect.any(Number),
        'network down',
        expect.objectContaining({})
      );
      expect(victoryCutscenePlay).not.toHaveBeenCalled();
    });

    it('clears the TurnCommandPanel action stack when SurrenderButton opens the confirm dialog', async () => {
      await expectActionStackClearedBy('surrender');
    });
  });

  describe('lifecycle-button confirm re-entrancy (MatchSummaryPanel)', () => {
    it('ignores a second lifecycle button click while another lifecycle confirm is already pending', async () => {
      queueMatchStates(makeState({ grid: [[plainTile()]], activeTeam: 1 }));
      await bootScene();

      pointerDownOf(matchSummaryButtonGraphics())();
      const [, , resetGraphics, surrenderGraphics] = lastGraphics(5);
      pointerDownOf(resetGraphics!)();

      const textCallsBefore = mockScene.add.text.mock.calls.length;
      pointerDownOf(surrenderGraphics!)();

      expect(mockScene.add.text.mock.calls.length).toBe(textCallsBefore);
    });

    it('does not block a lifecycle button click caused only by a stale TurnCommandPanel confirm', async () => {
      const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
      const initialGrid: Tile[][] = [
        [{ type: 'TerrainPlain', occupantType: 'OccupantUnit', occupantId: 7 }, plainTile()],
      ];
      queueMatchStates(makeState({ grid: initialGrid, activeTeam: 1, units: [unit] }));
      vi.mocked(getAllowedTiles).mockResolvedValue([{ x: 1, y: 0 }]);

      await bootScene();

      pointerDownOf(occupantSprite(0))();
      const [moveButtonContainer] = lastContainers(4);
      pointerDownOf(moveButtonContainer!)();
      await flush();
      const [overlayTile] = lastGraphics(1);
      pointerDownOf(overlayTile!)();

      clickSummaryPanelButton('reset');

      expect(mockScene.add.text).toHaveBeenCalledWith(
        expect.any(Number),
        expect.any(Number),
        CONFIRM_TEXT_RESET,
        expect.objectContaining({})
      );
    });
  });

  describe('data left over from the previous match', () => {
    it('does not open the summary with the previous match config while the new one is loading', async () => {
      queueMatchStates(makeState({ grid: [[plainTile()]] }));
      const scene = await bootScene();

      fireShutdown();
      vi.mocked(getMatchConfig).mockReturnValueOnce(new Promise<GameCfg>(() => undefined));
      mockScene.add.graphics.mockClear();
      scene.create({ roomId: 'room-abc' });
      await flush();
      const graphicsBefore = mockScene.add.graphics.mock.calls.length;
      const showError = vi.spyOn(ErrorPanel.prototype, 'show');
      pointerDownOf(matchSummaryButtonGraphics())();

      expect(mockScene.add.graphics.mock.calls.length).toBe(graphicsBefore);
      expect(showError).not.toHaveBeenCalled();
      showError.mockRestore();
    });

    it('updates the turn panel from the fresh state after a match-ending resolve', async () => {
      const update = vi.spyOn(TurnPanel.prototype, 'update');
      queueMatchStates(
        makeState({ turn: 1, grid: [[plainTile()]] }),
        makeState({ turn: 2, grid: [[plainTile()]] })
      );
      vi.mocked(resolveTurn).mockResolvedValue({
        planGameEvents: [],
        resolveTurnGameEvents: [{ type: 'matchEnded', winnerTeamId: 1 }],
      });
      await bootScene();

      clickSummaryPanelButton('resolve');
      const [yesButton] = lastContainers(2);
      pointerDownOf(yesButton!)();
      await flush();

      expect(update).toHaveBeenLastCalledWith(2, makeCfg().maxTurns, 1);
      update.mockRestore();
    });

    function clickLastSpriteThenMove(): void {
      pointerDownOf(occupantSprite(0))();
      pointerDownOf(lastContainers(4)[MOVE_BUTTON]!)();
    }

    async function startNewMatchWithTileReplyPending(): Promise<(tiles: Coordinate[]) => void> {
      const unit = makeUnit({ id: unitID(7), team: 1, position: { x: 0, y: 0 } });
      queueMatchStates(makeState({ grid: [[plainTile()]], units: [unit] }));
      let resolveTiles: (tiles: Coordinate[]) => void = () => undefined;
      vi.mocked(getAllowedTiles).mockResolvedValue([{ x: 0, y: 0 }]);
      vi.mocked(getAllowedTiles).mockReturnValueOnce(
        new Promise<Coordinate[]>(resolve => {
          resolveTiles = resolve;
        })
      );
      const scene = await bootScene();
      clickLastSpriteThenMove();

      fireShutdown();
      scene.create({ roomId: 'room-abc' });
      await flush();
      return resolveTiles;
    }

    it('does not draw a tile reply that arrives after a new match starts', async () => {
      const resolveTiles = await startNewMatchWithTileReplyPending();
      mockScene.add.graphics.mockClear();

      resolveTiles([{ x: 0, y: 0 }]);
      await flush();

      expect(mockScene.add.graphics).not.toHaveBeenCalled();
    });
  });
});
