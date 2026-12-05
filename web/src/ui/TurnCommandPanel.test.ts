import { unitID } from '../test/ids';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mockScene } from '../test/setup';
import { allContainers, allGraphics, clickPointerdown, lastContainers } from '../test/sceneHelpers';
import {
  GAME_CONTROL_REGION_X,
  GAME_CONTROL_REGION_WIDTH,
  GAME_CONTROL_REGION_HEIGHT,
  TURN_COMMAND_PANEL_BOTTOM_MARGIN,
  SPRITE_BUTTON_ROW_SPACING,
  BUTTON_LABEL_MOVE,
  BUTTON_LABEL_BOMB,
  BUTTON_LABEL_BACK,
  BUTTON_LABEL_MOVE_BW,
  BUTTON_LABEL_BOMB_BW,
  BUTTON_LABEL_SKILL,
  BUTTON_LABEL_SKILL_BW,
  BUTTON_LABEL_PRAY,
  BUTTON_TEXTURE_NEUTRAL,
  BUTTON_TEXTURE_NEUTRAL_BW,
  ALLOWED_TILE_MOVE_COLOR,
  ALLOWED_TILE_MOVE_ALPHA,
  ALLOWED_TILE_BOMB_COLOR,
  DEPTH_ALLOWED_TILE_OVERLAY,
} from '../constants';
import TurnCommandPanel from './TurnCommandPanel';
import type { Coordinate, TurnCmdType, Unit } from '../api/types';
import { makeUnit } from '../test/fixtures';

function makePanel(overrides: Partial<Record<string, unknown>> = {}) {
  const defaultGetAllowedTiles = vi.fn<
    (unitId: number, turnCmdType: TurnCmdType) => Promise<Coordinate[]>
  >(() => Promise.resolve([]));
  const defaultOnError = vi.fn();
  const defaultOnConfirmedSubmit = vi.fn();
  const defaultShowConfirm = vi.fn<(onYes: () => void, onNo: () => void) => void>();
  const defaultHideConfirm = vi.fn();
  const defaultIsConfirmOpen = vi.fn(() => false);
  const defaultIsLocked = vi.fn(() => false);
  const callbacks = {
    getAllowedTiles: defaultGetAllowedTiles,
    onError: defaultOnError,
    onConfirmedSubmit: defaultOnConfirmedSubmit,
    showConfirm: defaultShowConfirm,
    hideConfirm: defaultHideConfirm,
    isConfirmOpen: defaultIsConfirmOpen,
    isLocked: defaultIsLocked,
    ...overrides,
  };
  const panel = new TurnCommandPanel(mockScene as never, callbacks);
  return {
    panel,
    getAllowedTiles: callbacks.getAllowedTiles,
    onError: callbacks.onError,
    onConfirmedSubmit: callbacks.onConfirmedSubmit,
    showConfirm: callbacks.showConfirm,
    hideConfirm: callbacks.hideConfirm,
    isConfirmOpen: callbacks.isConfirmOpen,
    isLocked: callbacks.isLocked,
  };
}

function latestConfirmCallbacks(showConfirm: ReturnType<typeof vi.fn>): {
  onYes: () => void;
  onNo: () => void;
} {
  const lastCall = showConfirm.mock.calls.at(-1) as [() => void, () => void];
  return { onYes: lastCall[0], onNo: lastCall[1] };
}

function lastPanelTextures(): string[][] {
  const keys = (mockScene.add.image.mock.calls as unknown as [number, number, string][]).map(
    c => c[2]
  );
  const [moveBg, move, bombBg, bomb, skillBg, skill, backBg, back] = keys.slice(-8);
  return [
    [moveBg!, move!],
    [bombBg!, bomb!],
    [skillBg!, skill!],
    [backBg!, back!],
  ];
}

function lastListLabels(): string[] {
  const keys = (mockScene.add.image.mock.calls as unknown as [number, number, string][]).map(
    c => c[2]
  );
  const [, first, , second] = keys.slice(-4);
  return [first!, second!];
}

const CLERIC_SKILLS: Unit['skills'] = [{ kind: 'active', name: 'Pray', range: 8 }];

const COLOUR_MOVE = [BUTTON_TEXTURE_NEUTRAL, BUTTON_LABEL_MOVE];
const COLOUR_BOMB = [BUTTON_TEXTURE_NEUTRAL, BUTTON_LABEL_BOMB];
const COLOUR_BACK = [BUTTON_TEXTURE_NEUTRAL, BUTTON_LABEL_BACK];
const GREY_MOVE = [BUTTON_TEXTURE_NEUTRAL_BW, BUTTON_LABEL_MOVE_BW];
const GREY_BOMB = [BUTTON_TEXTURE_NEUTRAL_BW, BUTTON_LABEL_BOMB_BW];
const COLOUR_SKILL = [BUTTON_TEXTURE_NEUTRAL, BUTTON_LABEL_SKILL];
const GREY_SKILL = [BUTTON_TEXTURE_NEUTRAL_BW, BUTTON_LABEL_SKILL_BW];

beforeEach(() => {
  vi.clearAllMocks();
});

describe('TurnCommandPanel', () => {
  it('stacks Move/Bomb/Skill/Back centered in GameControlRegion, bottom-anchored with a 40px margin', () => {
    const { panel } = makePanel();

    panel.openFor(makeUnit());

    const centerX = GAME_CONTROL_REGION_X + GAME_CONTROL_REGION_WIDTH / 2;
    const buttonHeight = 100;
    const stackHeight = 4 * buttonHeight + 3 * SPRITE_BUTTON_ROW_SPACING;
    const panelBottomY = GAME_CONTROL_REGION_HEIGHT - TURN_COMMAND_PANEL_BOTTOM_MARGIN;
    const firstCenterY = panelBottomY - stackHeight + buttonHeight / 2;

    expect(mockScene.add.container).toHaveBeenNthCalledWith(1, centerX, firstCenterY);
    expect(mockScene.add.container).toHaveBeenNthCalledWith(
      2,
      centerX,
      firstCenterY + buttonHeight + SPRITE_BUTTON_ROW_SPACING
    );
    expect(mockScene.add.container).toHaveBeenNthCalledWith(
      3,
      centerX,
      firstCenterY + 2 * (buttonHeight + SPRITE_BUTTON_ROW_SPACING)
    );
    expect(mockScene.add.container).toHaveBeenNthCalledWith(
      4,
      centerX,
      firstCenterY + 3 * (buttonHeight + SPRITE_BUTTON_ROW_SPACING)
    );
  });

  it('draws four SpriteButtons with the Move/Bomb/Skill/Back labels when opened for a fresh unit', () => {
    const { panel } = makePanel();

    panel.openFor(makeUnit());

    expect(allContainers()).toHaveLength(4);
    expect(mockScene.add.image).toHaveBeenCalledWith(
      0,
      0,
      BUTTON_LABEL_MOVE,
      `${BUTTON_LABEL_MOVE}-frame`
    );
    expect(mockScene.add.image).toHaveBeenCalledWith(
      0,
      0,
      BUTTON_LABEL_BOMB,
      `${BUTTON_LABEL_BOMB}-frame`
    );
    expect(mockScene.add.image).toHaveBeenCalledWith(
      0,
      0,
      BUTTON_LABEL_BACK,
      `${BUTTON_LABEL_BACK}-frame`
    );
  });

  it('greys only Move, and makes it unclickable, when unit.hasMoved is true', () => {
    const { panel } = makePanel();

    panel.openFor(makeUnit({ hasMoved: true }));

    expect(lastPanelTextures()).toEqual([GREY_MOVE, COLOUR_BOMB, GREY_SKILL, COLOUR_BACK]);
    const [move, bomb, , back] = allContainers();
    expect(move!.setInteractive).not.toHaveBeenCalled();
    expect(bomb!.setInteractive).toHaveBeenCalled();
    expect(back!.setInteractive).toHaveBeenCalled();
  });

  it.each([
    ['unit.hasUsedSkill is true', { hasUsedSkill: true }],
    ['no bomb charge is left', { hasUsedSkill: false, maxBombCount: 2, bombUsed: 2 }],
  ])('greys only Bomb, and makes it unclickable, when %s', (_reason, unit) => {
    const { panel } = makePanel();

    panel.openFor(makeUnit(unit));

    expect(lastPanelTextures()).toEqual([COLOUR_MOVE, GREY_BOMB, GREY_SKILL, COLOUR_BACK]);
    const [move, bomb] = allContainers();
    expect(move!.setInteractive).toHaveBeenCalled();
    expect(bomb!.setInteractive).not.toHaveBeenCalled();
  });

  it('keeps Bomb grey across a turn boundary while the placed bomb is live, then colour once a charge is free', () => {
    const { panel } = makePanel();

    panel.openFor(makeUnit({ hasUsedSkill: false, maxBombCount: 1, bombUsed: 1 }));
    expect(lastPanelTextures()[1]).toEqual(GREY_BOMB);

    panel.openFor(makeUnit({ hasUsedSkill: false, maxBombCount: 1, bombUsed: 0 }));
    expect(lastPanelTextures()[1]).toEqual(COLOUR_BOMB);
    expect(lastContainers(4)[1]!.setInteractive).toHaveBeenCalled();
  });

  it('gives Move its colour back when reopened with hasMoved false', () => {
    const { panel } = makePanel();
    panel.openFor(makeUnit({ hasMoved: true }));

    panel.openFor(makeUnit({ hasMoved: false }));

    expect(lastPanelTextures()[0]).toEqual(COLOUR_MOVE);
    expect(lastContainers(4)[0]!.setInteractive).toHaveBeenCalled();
  });

  it('renders placeBombButton enabled when unit has an unused action and a bomb charge left', () => {
    const { panel } = makePanel();

    panel.openFor(makeUnit({ hasUsedSkill: false, maxBombCount: 2, bombUsed: 1 }));

    expect(lastPanelTextures()[1]).toEqual(COLOUR_BOMB);
    expect(allContainers()[1]!.setInteractive).toHaveBeenCalled();
  });

  it.each<[string, Partial<Unit>]>([
    ['has no skills', { skills: [] }],
    [
      'has passive skills only',
      {
        skills: [
          { kind: 'passive', name: 'Jump' },
          { kind: 'passive', name: 'Fly' },
        ],
      },
    ],
    ['has used a skill or a bomb', { skills: CLERIC_SKILLS, hasUsedSkill: true }],
  ])('greys Skill, and makes it unclickable, when the unit %s', (_reason, unit) => {
    const { panel } = makePanel();

    panel.openFor(makeUnit(unit));

    expect(lastPanelTextures()[2]).toEqual(GREY_SKILL);
    expect(allContainers()[2]!.setInteractive).not.toHaveBeenCalled();
  });

  it('colours Skill for an unused active skill', () => {
    const { panel } = makePanel();

    panel.openFor(makeUnit({ skills: CLERIC_SKILLS }));

    expect(lastPanelTextures()[2]).toEqual(COLOUR_SKILL);
    expect(allContainers()[2]!.setInteractive).toHaveBeenCalled();
  });

  it('hides the panel when backButton is clicked with nothing to roll back', () => {
    const { panel } = makePanel();
    panel.openFor(makeUnit());

    const [, , , backButtonContainer] = allContainers();
    clickPointerdown(backButtonContainer!);

    allContainers().forEach(c => expect(c.destroy).toHaveBeenCalled());
  });

  it('ignores backButton while a confirm dialog is open, leaving No as the only rollback', () => {
    const { panel } = makePanel({ isConfirmOpen: vi.fn(() => true) });
    panel.openFor(makeUnit());

    const [, , , backButtonContainer] = allContainers();
    clickPointerdown(backButtonContainer!);

    allContainers().forEach(c => expect(c.destroy).not.toHaveBeenCalled());
  });

  it('closeImmediately destroys every panel object', () => {
    const { panel } = makePanel();
    panel.openFor(makeUnit());

    panel.closeImmediately();

    allContainers().forEach(c => expect(c.destroy).toHaveBeenCalled());
  });

  it('re-opening for a different unit closes the previous panel first', () => {
    const { panel } = makePanel();
    panel.openFor(makeUnit({ id: unitID(1) }));
    const firstButtons = allContainers();

    panel.openFor(makeUnit({ id: unitID(2) }));

    firstButtons.forEach(c => expect(c.destroy).toHaveBeenCalled());
  });

  it('fetches and renders allowedTiles with move styling when moveButton is clicked', async () => {
    const tiles: Coordinate[] = [
      { x: 1, y: 0 },
      { x: 2, y: 0 },
    ];
    const { panel, getAllowedTiles } = makePanel({
      getAllowedTiles: vi.fn().mockResolvedValue(tiles),
    });
    const unit = makeUnit({ id: unitID(5) });
    panel.openFor(unit);

    const [moveButtonContainer] = allContainers();
    clickPointerdown(moveButtonContainer!);
    await Promise.resolve();
    await Promise.resolve();

    expect(getAllowedTiles).toHaveBeenCalledWith(5, 'move');
    const overlayGraphics = allGraphics();
    expect(overlayGraphics).toHaveLength(2);
    overlayGraphics.forEach(g => {
      expect(g.fillStyle).toHaveBeenCalledWith(ALLOWED_TILE_MOVE_COLOR, ALLOWED_TILE_MOVE_ALPHA);
    });
  });

  it('backButton hides only the allowedTiles overlay, keeping the panel open, when popping past allowedTilesShown', async () => {
    const tiles: Coordinate[] = [{ x: 1, y: 0 }];
    const { panel } = makePanel({ getAllowedTiles: vi.fn().mockResolvedValue(tiles) });
    panel.openFor(makeUnit());

    const [moveButtonContainer, , , backButtonContainer] = allContainers();
    clickPointerdown(moveButtonContainer!);
    await Promise.resolve();
    await Promise.resolve();

    const overlayGraphics = allGraphics();
    expect(overlayGraphics).toHaveLength(1);

    clickPointerdown(backButtonContainer!);

    overlayGraphics.forEach(g => expect(g.destroy).toHaveBeenCalled());
    lastContainers(4).forEach(c => expect(c.destroy).not.toHaveBeenCalled());
  });

  it('fetches and renders allowedTiles with placeBomb styling when placeBombButton is clicked', async () => {
    const tiles: Coordinate[] = [{ x: 1, y: 0 }];
    const { panel, getAllowedTiles } = makePanel({
      getAllowedTiles: vi.fn().mockResolvedValue(tiles),
    });
    const unit = makeUnit({ id: unitID(5) });
    panel.openFor(unit);

    const [, placeBombButtonContainer] = allContainers();
    clickPointerdown(placeBombButtonContainer!);
    await Promise.resolve();
    await Promise.resolve();

    expect(getAllowedTiles).toHaveBeenCalledWith(5, 'placeBomb');
    const [overlayGraphics] = allGraphics();
    expect(overlayGraphics!.fillStyle).toHaveBeenCalledWith(
      ALLOWED_TILE_BOMB_COLOR,
      expect.any(Number)
    );
  });

  it('calls onError and shows no overlay when getAllowedTiles rejects', async () => {
    const { panel, onError } = makePanel({
      getAllowedTiles: vi.fn().mockRejectedValue(new Error('network down')),
    });
    panel.openFor(makeUnit());

    const [moveButtonContainer] = allContainers();
    clickPointerdown(moveButtonContainer!);
    await Promise.resolve();
    await Promise.resolve();

    expect(onError).toHaveBeenCalledWith('network down');
    expect(allGraphics()).toHaveLength(0);
  });

  it('calls showConfirm with a target-bound onYes; invoking it calls onConfirmedSubmit', async () => {
    const target: Coordinate = { x: 1, y: 0 };
    const { panel, showConfirm, onConfirmedSubmit } = makePanel({
      getAllowedTiles: vi.fn().mockResolvedValue([target]),
    });
    const unit = makeUnit({ id: unitID(9) });
    panel.openFor(unit);

    const [moveButtonContainer] = allContainers();
    clickPointerdown(moveButtonContainer!);
    await Promise.resolve();
    await Promise.resolve();

    const [overlayTileGraphics] = allGraphics();
    clickPointerdown(overlayTileGraphics!);

    expect(showConfirm).toHaveBeenCalledWith(expect.any(Function), expect.any(Function));
    const { onYes } = latestConfirmCallbacks(showConfirm);
    onYes();

    expect(onConfirmedSubmit).toHaveBeenCalledWith({ type: 'move', unitId: 9, target });
  });

  it('ignores a second tile click while a confirm dialog is already open', async () => {
    const tiles: Coordinate[] = [
      { x: 1, y: 0 },
      { x: 2, y: 0 },
    ];
    const isConfirmOpen = vi.fn(() => false);
    const { panel, showConfirm } = makePanel({
      getAllowedTiles: vi.fn().mockResolvedValue(tiles),
      isConfirmOpen,
    });
    panel.openFor(makeUnit({ id: unitID(9) }));

    const [moveButtonContainer] = allContainers();
    clickPointerdown(moveButtonContainer!);
    await Promise.resolve();
    await Promise.resolve();

    const [firstTile, secondTile] = allGraphics();
    clickPointerdown(firstTile!);
    expect(showConfirm).toHaveBeenCalledTimes(1);

    isConfirmOpen.mockReturnValue(true);
    clickPointerdown(secondTile!);

    expect(showConfirm).toHaveBeenCalledTimes(1);
  });

  async function settle(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
  }

  it('invoking the onNo passed to showConfirm redraws the allowedTiles with no new request', async () => {
    const getAllowedTiles = vi.fn().mockResolvedValue([{ x: 1, y: 0 }]);
    const { panel, showConfirm } = makePanel({ getAllowedTiles });
    panel.openFor(makeUnit({ id: unitID(9) }));

    const [moveButtonContainer] = allContainers();
    clickPointerdown(moveButtonContainer!);
    await settle();

    const [overlayTileGraphics] = allGraphics();
    clickPointerdown(overlayTileGraphics!);

    const { onNo } = latestConfirmCallbacks(showConfirm);
    onNo();
    await settle();

    expect(getAllowedTiles).toHaveBeenCalledOnce();
    expect(overlayTileGraphics!.destroy).toHaveBeenCalled();
    expect(allGraphics()).toHaveLength(2);
    expect(allGraphics()[1]!.destroy).not.toHaveBeenCalled();
  });

  it('Back from Bomb redraws the Move tiles with no new request', async () => {
    const getAllowedTiles = vi.fn().mockResolvedValue([{ x: 1, y: 0 }]);
    const { panel } = makePanel({ getAllowedTiles });
    panel.openFor(makeUnit());
    const [move, bomb, , back] = allContainers();

    clickPointerdown(move!);
    await settle();
    clickPointerdown(bomb!);
    await settle();
    clickPointerdown(back!);
    await settle();

    expect(getAllowedTiles).toHaveBeenCalledTimes(2);
    expect(allGraphics()).toHaveLength(3);
    const redrawn = allGraphics()[2]!;
    expect(redrawn.fillStyle).toHaveBeenCalledWith(
      ALLOWED_TILE_MOVE_COLOR,
      ALLOWED_TILE_MOVE_ALPHA
    );
    expect(redrawn.destroy).not.toHaveBeenCalled();
  });

  describe('skill list', () => {
    const TILES: Coordinate[] = [{ x: 1, y: 0 }];

    function openCleric(overrides: Partial<Record<string, unknown>> = {}) {
      const made = makePanel(overrides);
      made.panel.openFor(makeUnit({ skills: CLERIC_SKILLS }));
      return made;
    }

    const clickRootRow = (row: number) => clickPointerdown(lastContainers(4)[row]!);
    const clickListRow = (row: number) => clickPointerdown(lastContainers(2)[row]!);
    const SKILL_ROW = 2;
    const ROOT_BACK_ROW = 3;
    const PRAY_ROW = 0;
    const LIST_BACK_ROW = 1;

    it('shows Pray and Back, with Back where it was', () => {
      openCleric();
      const rootBackAt = mockScene.add.container.mock.calls[ROOT_BACK_ROW];
      const skillAt = mockScene.add.container.mock.calls[SKILL_ROW];
      const rootButtons = allContainers();

      clickRootRow(SKILL_ROW);

      rootButtons.forEach(c => expect(c.destroy).toHaveBeenCalled());
      expect(allContainers()).toHaveLength(6);
      expect(lastListLabels()).toEqual([BUTTON_LABEL_PRAY, BUTTON_LABEL_BACK]);
      expect(mockScene.add.container.mock.calls.slice(-2)).toEqual([skillAt, rootBackAt]);
    });

    it('returns to the root rows on Back, and closes on a second Back', () => {
      openCleric();
      clickRootRow(SKILL_ROW);

      clickListRow(LIST_BACK_ROW);

      expect(allContainers()).toHaveLength(10);
      expect(lastPanelTextures()[2]).toEqual(COLOUR_SKILL);
      const root = lastContainers(4);
      root.forEach(c => expect(c.destroy).not.toHaveBeenCalled());

      clickPointerdown(root[ROOT_BACK_ROW]!);

      allContainers().forEach(c => expect(c.destroy).toHaveBeenCalled());
      expect(allContainers()).toHaveLength(10);
    });

    it('hides Move tiles on Skill, and redraws them on Back with no request', async () => {
      const getAllowedTiles = vi.fn().mockResolvedValue(TILES);
      openCleric({ getAllowedTiles });
      clickRootRow(0);
      await settle();

      clickRootRow(SKILL_ROW);

      expect(allGraphics()[0]!.destroy).toHaveBeenCalled();
      expect(allGraphics()).toHaveLength(1);

      clickListRow(LIST_BACK_ROW);

      expect(allGraphics()).toHaveLength(2);
      expect(allGraphics()[1]!.fillStyle).toHaveBeenCalledWith(
        ALLOWED_TILE_MOVE_COLOR,
        ALLOWED_TILE_MOVE_ALPHA
      );
      expect(getAllowedTiles).toHaveBeenCalledOnce();
    });

    it.each([
      ['locked', 'isLocked'],
      ['a confirm is open', 'isConfirmOpen'],
    ])('ignores Skill while %s', (_reason, guard) => {
      openCleric({ [guard]: vi.fn(() => true) });

      clickRootRow(SKILL_ROW);

      expect(allContainers()).toHaveLength(4);
    });

    it.each([
      ['Move', 0],
      ['Bomb', 1],
    ])('draws no late %s tiles, and shows no error, after Skill', async (_name, row) => {
      const reply = Promise.withResolvers<Coordinate[]>();
      const { onError } = openCleric({ getAllowedTiles: vi.fn(() => reply.promise) });
      clickRootRow(row);

      clickRootRow(SKILL_ROW);
      reply.resolve(TILES);
      await settle();

      expect(allGraphics()).toHaveLength(0);
      expect(onError).not.toHaveBeenCalled();
    });

    it('draws no late Pray tiles after Back', async () => {
      const reply = Promise.withResolvers<Coordinate[]>();
      const { getAllowedTiles, onError } = openCleric({
        getAllowedTiles: vi.fn(() => reply.promise),
      });
      clickRootRow(SKILL_ROW);
      clickListRow(PRAY_ROW);
      expect(getAllowedTiles).toHaveBeenCalledWith(expect.anything(), 'pray');

      clickListRow(LIST_BACK_ROW);
      reply.resolve(TILES);
      await settle();

      expect(allGraphics()).toHaveLength(0);
      expect(onError).not.toHaveBeenCalled();
    });

    it('shows no error when a held reply rejects after Skill', async () => {
      const reply = Promise.withResolvers<Coordinate[]>();
      const { onError } = openCleric({ getAllowedTiles: vi.fn(() => reply.promise) });
      clickRootRow(0);

      clickRootRow(SKILL_ROW);
      reply.reject(new Error('network down'));
      await settle();

      expect(onError).not.toHaveBeenCalled();
    });
  });

  describe('Pray', () => {
    const target: Coordinate = { x: 1, y: 0 };

    async function openPrayTiles(tiles: Coordinate[] = [target]) {
      const getAllowedTiles = vi.fn().mockResolvedValue(tiles);
      const made = makePanel({ getAllowedTiles });
      made.panel.openFor(makeUnit({ id: unitID(9), skills: CLERIC_SKILLS }));
      clickPointerdown(lastContainers(4)[2]!);
      clickPointerdown(lastContainers(2)[0]!);
      await settle();
      return { ...made, getAllowedTiles };
    }

    it('requests pray tiles and fills them with the pray style, with no border', async () => {
      const { getAllowedTiles } = await openPrayTiles();

      expect(getAllowedTiles).toHaveBeenCalledWith(9, 'pray');
      const [tile] = allGraphics();
      expect(tile!.fillStyle).toHaveBeenCalledWith(0x9fe3ff, 0.35);
      expect(tile!.setDepth).toHaveBeenCalledWith(DEPTH_ALLOWED_TILE_OVERLAY);
      expect(tile!.strokeRect).not.toHaveBeenCalled();
    });

    it('strokes a clicked tile in the selected colour, and submits pray on Yes', async () => {
      const { showConfirm, onConfirmedSubmit } = await openPrayTiles();
      const [tile] = allGraphics();

      clickPointerdown(tile!);

      expect(tile!.lineStyle).toHaveBeenCalledWith(1, 0xd9f1ff, 1);
      expect(tile!.strokeRect).toHaveBeenCalled();
      latestConfirmCallbacks(showConfirm).onYes();
      expect(onConfirmedSubmit).toHaveBeenCalledWith({ type: 'pray', unitId: 9, target });
    });

    it('draws nothing for an empty reply', async () => {
      const { getAllowedTiles, onError } = await openPrayTiles([]);

      expect(getAllowedTiles).toHaveBeenCalledWith(9, 'pray');
      expect(onError).not.toHaveBeenCalled();
      expect(allGraphics()).toHaveLength(0);
    });

    it('steps out from No one level at a time, with no new request', async () => {
      const { showConfirm, getAllowedTiles } = await openPrayTiles();
      clickPointerdown(allGraphics()[0]!);

      latestConfirmCallbacks(showConfirm).onNo();

      expect(allGraphics()).toHaveLength(2);
      expect(allGraphics()[1]!.fillStyle).toHaveBeenCalledWith(0x9fe3ff, 0.35);
      expect(lastListLabels()).toEqual([BUTTON_LABEL_PRAY, BUTTON_LABEL_BACK]);

      clickPointerdown(lastContainers(2)[1]!);

      expect(allGraphics()[1]!.destroy).toHaveBeenCalled();
      expect(allGraphics()).toHaveLength(2);
      expect(lastContainers(2)[0]!.destroy).not.toHaveBeenCalled();
      expect(lastListLabels()).toEqual([BUTTON_LABEL_PRAY, BUTTON_LABEL_BACK]);

      clickPointerdown(lastContainers(2)[1]!);

      expect(lastPanelTextures()[2]).toEqual(COLOUR_SKILL);
      clickPointerdown(lastContainers(4)[3]!);
      allContainers().forEach(c => expect(c.destroy).toHaveBeenCalled());
      expect(getAllowedTiles).toHaveBeenCalledOnce();
    });
  });

  describe('late allowed-tiles replies', () => {
    const TILES: Coordinate[] = [{ x: 1, y: 0 }];

    function holdReplies(count: number) {
      const replies = Array.from({ length: count }, () => Promise.withResolvers<Coordinate[]>());
      const getAllowedTiles = vi.fn<() => Promise<Coordinate[]>>();
      replies.forEach(r => getAllowedTiles.mockReturnValueOnce(r.promise));
      return { replies, getAllowedTiles };
    }

    it.each([
      ['closeImmediately', (panel: TurnCommandPanel) => panel.closeImmediately()],
      [
        'openFor another unit',
        (panel: TurnCommandPanel) => panel.openFor(makeUnit({ id: unitID(2) })),
      ],
    ])('draws nothing after %s', async (_name, supersede) => {
      const { replies, getAllowedTiles } = holdReplies(1);
      const { panel } = makePanel({ getAllowedTiles });
      panel.openFor(makeUnit({ id: unitID(1) }));
      clickPointerdown(allContainers()[0]!);

      supersede(panel);
      replies[0]!.resolve(TILES);
      await settle();

      expect(allGraphics()).toHaveLength(0);
    });

    it('draws nothing after a tile click made while another action is pending', async () => {
      const { replies, getAllowedTiles } = holdReplies(2);
      const { panel } = makePanel({ getAllowedTiles });
      panel.openFor(makeUnit());
      const [move, bomb] = allContainers();
      clickPointerdown(move!);
      replies[0]!.resolve(TILES);
      await settle();
      clickPointerdown(bomb!);

      const moveTile = allGraphics()[0]!;
      clickPointerdown(moveTile);
      replies[1]!.resolve(TILES);
      await settle();

      expect(allGraphics()).toHaveLength(1);
      expect(moveTile.destroy).not.toHaveBeenCalled();
    });

    it('draws no Bomb tiles after Back, and one more Back closes the panel', async () => {
      const { replies, getAllowedTiles } = holdReplies(2);
      const { panel } = makePanel({ getAllowedTiles });
      panel.openFor(makeUnit());
      const [move, bomb, , back] = allContainers();
      clickPointerdown(move!);
      replies[0]!.resolve(TILES);
      await settle();
      clickPointerdown(bomb!);

      clickPointerdown(back!);
      replies[1]!.resolve(TILES);
      await settle();

      expect(allGraphics()).toHaveLength(1);
      const backAgain = lastContainers(4)[3]!;
      expect(backAgain.destroy).not.toHaveBeenCalled();
      clickPointerdown(backAgain);
      expect(backAgain.destroy).toHaveBeenCalled();
    });

    it('still draws the pending tiles after clicks ignored by a guard', async () => {
      const { replies, getAllowedTiles } = holdReplies(1);
      const isLocked = vi.fn(() => false);
      const { panel } = makePanel({ getAllowedTiles, isLocked });
      panel.openFor(makeUnit());
      const [move, bomb, , back] = allContainers();
      clickPointerdown(move!);

      isLocked.mockReturnValue(true);
      clickPointerdown(bomb!);
      clickPointerdown(back!);
      replies[0]!.resolve(TILES);
      await settle();

      expect(allGraphics()).toHaveLength(1);
    });

    it('shows only the newest tiles when replies land newest first', async () => {
      const { replies, getAllowedTiles } = holdReplies(2);
      const { panel } = makePanel({ getAllowedTiles });
      panel.openFor(makeUnit());
      const [move, bomb, , back] = allContainers();
      clickPointerdown(move!);
      clickPointerdown(bomb!);

      replies[1]!.resolve(TILES);
      await settle();
      replies[0]!.resolve(TILES);
      await settle();

      expect(allGraphics()).toHaveLength(1);
      const [bombTile] = allGraphics();
      expect(bombTile!.fillStyle).toHaveBeenCalledWith(ALLOWED_TILE_BOMB_COLOR, expect.any(Number));
      expect(bombTile!.destroy).not.toHaveBeenCalled();

      clickPointerdown(back!);

      expect(bombTile!.destroy).toHaveBeenCalled();
      expect(allGraphics()).toHaveLength(1);
      expect(lastContainers(4)[3]!.destroy).not.toHaveBeenCalled();
    });

    it('does not call onError for a superseded request that rejects', async () => {
      const { replies, getAllowedTiles } = holdReplies(1);
      const { panel, onError } = makePanel({ getAllowedTiles });
      panel.openFor(makeUnit());
      clickPointerdown(allContainers()[0]!);

      panel.closeImmediately();
      replies[0]!.reject(new Error('network down'));
      await settle();

      expect(onError).not.toHaveBeenCalled();
    });
  });

  describe('isLocked guard (spec003-log issue #4 / spec008 interaction lock contract)', () => {
    it('ignores moveButton/placeBombButton clicks while locked', async () => {
      const isLocked = vi.fn(() => true);
      const { panel, getAllowedTiles } = makePanel({ isLocked });
      panel.openFor(makeUnit());

      const [moveButtonContainer, placeBombButtonContainer] = allContainers();
      clickPointerdown(moveButtonContainer!);
      clickPointerdown(placeBombButtonContainer!);
      await Promise.resolve();
      await Promise.resolve();

      expect(getAllowedTiles).not.toHaveBeenCalled();
    });

    it('ignores backButton clicks while locked', () => {
      const tiles: Coordinate[] = [{ x: 1, y: 0 }];
      const isLocked = vi.fn(() => false);
      const { panel } = makePanel({ isLocked, getAllowedTiles: vi.fn().mockResolvedValue(tiles) });
      panel.openFor(makeUnit());
      const [, , , backButtonContainer] = allContainers();

      isLocked.mockReturnValue(true);
      clickPointerdown(backButtonContainer!);

      allContainers().forEach(c => expect(c.destroy).not.toHaveBeenCalled());
    });

    it('ignores an allowed-tile click while locked', async () => {
      const target: Coordinate = { x: 1, y: 0 };
      const isLocked = vi.fn(() => false);
      const { panel, showConfirm } = makePanel({
        isLocked,
        getAllowedTiles: vi.fn().mockResolvedValue([target]),
      });
      panel.openFor(makeUnit());
      const [moveButtonContainer] = allContainers();
      clickPointerdown(moveButtonContainer!);
      await Promise.resolve();
      await Promise.resolve();
      const [overlayTileGraphics] = allGraphics();

      isLocked.mockReturnValue(true);
      clickPointerdown(overlayTileGraphics!);

      expect(showConfirm).not.toHaveBeenCalled();
    });
  });
});
