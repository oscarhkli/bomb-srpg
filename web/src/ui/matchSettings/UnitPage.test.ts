import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mockScene } from '../../test/setup';
import {
  allGraphics,
  allTexts,
  allSprites,
  textCalls,
  textByContent,
  clickPointerdown,
  pointerDownOf,
} from '../../test/sceneHelpers';
import { makeCfg } from '../../test/fixtures';
import {
  TEAM_COLORS,
  NEXT_BUTTON_LABEL,
  DISABLED_BUTTON_COLOR,
  UNIT_SLOT_SIZE,
  UNIT_CARD_WIDTH,
  UNIT_CARD_PADDING,
  UNIT_CARD_SPRITE_SIZE,
} from '../../constants';
import type { Archetype, GameCfg } from '../../api/types';
import type { PageBounds, SettingsPageNav } from './SettingsPage';
import { NO_UNIT, serializeTeams } from './formation';
import UnitPage from './UnitPage';

beforeEach(() => {
  vi.clearAllMocks();
});

const ARCHETYPES: Archetype[] = [
  { name: 'Fighter', speed: 2, bombMaxRange: 2, skills: [] },
  { name: 'Witch', speed: 1, bombMaxRange: 3, skills: [{ kind: 'passive', name: 'Fly' }] },
];

function bodyBounds(): PageBounds {
  return { x: 48, y: 156, width: 1184, height: 408 };
}

function navBounds(): PageBounds {
  return { x: 48, y: 636, width: 1184, height: 108 };
}

function nav(overrides: Partial<SettingsPageNav> = {}): SettingsPageNav {
  return {
    goNext: vi.fn(),
    goBack: vi.fn(),
    startMatch: vi.fn(),
    exitToTitle: vi.fn(),
    ...overrides,
  };
}

function page(playerIndex: 1 | 2, cfg: GameCfg, n: SettingsPageNav = nav()): UnitPage {
  return new UnitPage(playerIndex, cfg, ARCHETYPES, n);
}

describe('UnitPage — header', () => {
  it('fills the TeamBadge with Blue for Player 1', () => {
    const p = page(1, makeCfg());
    p.renderHeaderTitle(mockScene as never, 200, 102);

    expect(allGraphics()[0]!.fillStyle).toHaveBeenCalledWith(TEAM_COLORS[1]);
  });

  it('fills the TeamBadge with Red for Player 2', () => {
    const p = page(2, makeCfg());
    p.renderHeaderTitle(mockScene as never, 200, 102);

    expect(allGraphics()[0]!.fillStyle).toHaveBeenCalledWith(TEAM_COLORS[2]);
  });

  it('titles the page "[P{X}] Unit Selection"', () => {
    const p = page(2, makeCfg());
    p.renderHeaderTitle(mockScene as never, 200, 102);

    expect(mockScene.add.text).toHaveBeenCalledWith(
      expect.any(Number),
      102,
      'P2',
      expect.objectContaining({})
    );
    expect(mockScene.add.text).toHaveBeenCalledWith(
      expect.any(Number),
      102,
      'Unit Selection',
      expect.objectContaining({})
    );
  });
});

describe('UnitPage — FormationPanel', () => {
  it('renders King in the middle slot (display position 2) with no click handler (AC 5)', () => {
    const p = page(1, makeCfg({ p1Slots: serializeTeams(['King']) }));
    p.renderBody(mockScene as never, bodyBounds());

    const slotGraphics = allGraphics()[2]!;
    expect(pointerDownOf(slotGraphics)).toBeUndefined();
  });

  it('places a clicked UnitCard on the lowest free slot (AC 6, 9)', () => {
    const cfg = makeCfg({ p1Slots: serializeTeams(['King']) });
    const p = page(1, cfg);
    p.renderBody(mockScene as never, bodyBounds());

    const cardGraphics = allGraphics()[5]!;
    clickPointerdown(cardGraphics);

    expect(cfg.p1Slots).toEqual(serializeTeams(['King', 'Fighter']));
  });

  it('does nothing when a UnitCard is clicked and every slot is full (AC 7)', () => {
    const cfg = makeCfg({
      p1Slots: serializeTeams(['King', 'Fighter', 'Witch', 'Witch', 'Fighter']),
    });
    const p = page(1, cfg);
    p.renderBody(mockScene as never, bodyBounds());

    const cardGraphics = allGraphics()[5]!;
    clickPointerdown(cardGraphics);

    expect(cfg.p1Slots).toEqual(serializeTeams(['King', 'Fighter', 'Witch', 'Witch', 'Fighter']));
  });

  it('frees a clicked non-King UnitSlot (AC 8)', () => {
    const cfg = makeCfg({ p1Slots: serializeTeams(['King', 'Fighter']) });
    const p = page(1, cfg);
    p.renderBody(mockScene as never, bodyBounds());

    const slotIndex1Graphics = allGraphics()[1]!;
    clickPointerdown(slotIndex1Graphics);

    expect(cfg.p1Slots).toEqual(serializeTeams(['King']));
  });

  it('leaves non-contiguous gaps in gameCfg after put-on/take-off (AC 9)', () => {
    const cfg = makeCfg({
      p1Slots: serializeTeams(['King', 'Fighter', 'Witch', 'Witch', 'Fighter']),
    });
    const p = page(1, cfg);
    p.renderBody(mockScene as never, bodyBounds());

    clickPointerdown(allGraphics()[1]!);
    p.renderBody(mockScene as never, bodyBounds());
    clickPointerdown(allGraphics()[3]!);

    expect(cfg.p1Slots).toEqual(serializeTeams(['King', NO_UNIT, NO_UNIT, 'Witch', 'Fighter']));
  });

  it('frees the correct non-King UnitSlot for Player 2 (mirrored SLOT_DISPLAY_ORDER_P2)', () => {
    const cfg = makeCfg({ p2Slots: serializeTeams(['King', 'Fighter', 'Witch']) });
    const p = page(2, cfg);
    p.renderBody(mockScene as never, bodyBounds());

    clickPointerdown(allGraphics()[1]!);

    expect(cfg.p2Slots).toEqual(serializeTeams(['King', 'Fighter']));
  });
});

describe('UnitPage — UnitSlot sprites', () => {
  it('draws a 2px TeamColor border, no fill, for an empty slot', () => {
    const p = page(1, makeCfg({ p1Slots: serializeTeams(['King']) }));
    p.renderBody(mockScene as never, bodyBounds());

    const g = allGraphics()[0]!;
    expect(g.fillStyle).not.toHaveBeenCalled();
    expect(g.lineStyle).toHaveBeenCalledWith(2, TEAM_COLORS[1]);
    expect(g.strokeRoundedRect).toHaveBeenCalled();
  });

  it('renders an occupant as a sprite using the archetype + team texture key', () => {
    const p = page(1, makeCfg({ p1Slots: serializeTeams(['King', 'Fighter']) }));
    p.renderBody(mockScene as never, bodyBounds());

    expect(mockScene.add.sprite).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      'unit_fighter_blue',
      'unit_fighter_blue-frame'
    );
  });

  it("anchors the occupant sprite's bottom edge to the slot's bottom edge", () => {
    const p = page(1, makeCfg({ p1Slots: serializeTeams(['King', 'Fighter']) }));
    const bounds = bodyBounds();
    p.renderBody(mockScene as never, bounds);

    const sprite = allSprites()[0]!;
    expect(sprite.setOrigin).toHaveBeenCalledWith(0.5, 1);
    expect(sprite.setDisplaySize).toHaveBeenCalledWith(UNIT_SLOT_SIZE, UNIT_SLOT_SIZE);
    const [cx, bottomY] = mockScene.add.sprite.mock.calls[0] as [number, number];
    const slotCorners = allGraphics().map(g => g.strokeRoundedRect.mock.calls[0]?.slice(0, 2));
    expect(slotCorners).toContainEqual([cx - UNIT_SLOT_SIZE / 2, bottomY - UNIT_SLOT_SIZE]);
  });

  it('draws each slot order label above its occupant sprite', () => {
    const p = page(1, makeCfg({ p1Slots: serializeTeams(['King', 'Fighter']) }));
    p.renderBody(mockScene as never, bodyBounds());

    const label = textByContent('1');
    expect(label.setDepth.mock.calls[0]![0]).toBeGreaterThan(0);
    for (const sprite of allSprites()) {
      expect(sprite.setDepth).not.toHaveBeenCalled();
    }
  });
});

describe('UnitPage — UnitCard sprites', () => {
  it('renders no team-colored background, only the panel fill/border', () => {
    const p = page(1, makeCfg({ p1Slots: serializeTeams(['King']) }));
    p.renderBody(mockScene as never, bodyBounds());

    const cardGraphics = allGraphics()[5]!;
    expect(cardGraphics.fillStyle).not.toHaveBeenCalledWith(TEAM_COLORS[1]);
  });

  it('renders the archetype as a sprite anchored to the sprite slot bottom edge', () => {
    const p = page(1, makeCfg({ p1Slots: serializeTeams(['King']) }));
    p.renderBody(mockScene as never, bodyBounds());

    expect(mockScene.add.sprite).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      'unit_fighter_blue',
      'unit_fighter_blue-frame'
    );
    const sprite = allSprites()[0]!;
    expect(sprite.setOrigin).toHaveBeenCalledWith(0.5, 1);
    expect(sprite.setDisplaySize).toHaveBeenCalledWith(
      UNIT_CARD_SPRITE_SIZE,
      UNIT_CARD_SPRITE_SIZE
    );
    const [cardX, cardY] = allGraphics()[5]!.fillRoundedRect.mock.calls[0] as [number, number];
    expect(mockScene.add.sprite.mock.calls[1]!.slice(0, 2)).toEqual([
      cardX + UNIT_CARD_WIDTH / 2,
      cardY + UNIT_CARD_PADDING + UNIT_CARD_SPRITE_SIZE,
    ]);
  });
});

describe('UnitPage — UnitCard skill line', () => {
  const skillLine = (archetype: Archetype) => {
    new UnitPage(1, makeCfg(), [archetype], nav()).renderBody(mockScene as never, bodyBounds());
    return textCalls().map(call => call[2]);
  };

  it('shows the name of the first skill', () => {
    expect(skillLine(ARCHETYPES[1]!)).toContain('Fly');
  });

  it('shows "-" for an archetype without skills', () => {
    expect(skillLine(ARCHETYPES[0]!)).toContain('-');
  });
});

describe('UnitPage — Panel stacking', () => {
  it('renders ArchetypesPanel below FormationPanel (not a side-by-side column)', () => {
    const p = page(1, makeCfg({ p1Slots: serializeTeams(['King']) }));
    const bounds = bodyBounds();
    p.renderBody(mockScene as never, bounds);

    const firstCardGraphics = allGraphics()[5]!;
    const [, cardY] = firstCardGraphics.fillRoundedRect.mock.calls[0] as [number, number];

    expect(cardY).toBeGreaterThanOrEqual(bounds.y + bounds.height * 0.35);
  });

  it('centers the FormationPanel UnitSlot row within the panel width', () => {
    const p = page(1, makeCfg({ p1Slots: serializeTeams(['King']) }));
    const bounds = bodyBounds();
    p.renderBody(mockScene as never, bounds);

    const firstSlotGraphics = allGraphics()[0]!;
    const [slotX] = firstSlotGraphics.strokeRoundedRect.mock.calls[0] as [number, number];

    expect(slotX).toBe(bounds.x + (bounds.width - 264) / 2);
  });

  it('centers a partial ArchetypesPanel row on its own card count, not a full 4-column block', () => {
    const p = page(1, makeCfg({ p1Slots: serializeTeams(['King']) }));
    const bounds = bodyBounds();
    p.renderBody(mockScene as never, bounds);

    const firstCardGraphics = allGraphics()[5]!;
    const [cardX] = firstCardGraphics.fillRoundedRect.mock.calls[0] as [number, number];

    expect(cardX).toBe(bounds.x + (bounds.width - 186) / 2);
  });
});

describe('UnitPage — NextButton', () => {
  it('renders as DisabledButton when only King is in FormationPanel (AC 10)', () => {
    const p = page(1, makeCfg({ p1Slots: serializeTeams(['King']) }));
    p.renderNav(mockScene as never, navBounds());

    const nextButtonGraphics = allGraphics()[0]!;
    expect(nextButtonGraphics.fillStyle).toHaveBeenCalledWith(
      DISABLED_BUTTON_COLOR,
      expect.any(Number)
    );
    expect(pointerDownOf(nextButtonGraphics)).toBeUndefined();
  });

  it('is clickable and calls nav.goNext with >= 2 units in FormationPanel (AC 11)', () => {
    const goNext = vi.fn();
    const p = page(1, makeCfg({ p1Slots: serializeTeams(['King', 'Fighter']) }), nav({ goNext }));
    p.renderNav(mockScene as never, navBounds());

    clickPointerdown(allGraphics()[0]!);

    expect(goNext).toHaveBeenCalled();
    expect(mockScene.add.text).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      NEXT_BUTTON_LABEL,
      expect.objectContaining({})
    );
  });

  it('positions NextButton flush against the NavRegion right edge', () => {
    const p = page(1, makeCfg({ p1Slots: serializeTeams(['King', 'Fighter']) }));
    const bounds = navBounds();
    p.renderNav(mockScene as never, bounds);

    const nextButtonGraphics = allGraphics()[0]!;
    const [x] = nextButtonGraphics.fillRoundedRect.mock.calls[0] as [number, number];

    expect(x).toBe(bounds.x + bounds.width - 72);
  });

  it('re-renders (enabling) NextButton after a put-on crosses the 2-unit threshold', () => {
    const goNext = vi.fn();
    const cfg = makeCfg({ p1Slots: serializeTeams(['King']) });
    const p = page(1, cfg, nav({ goNext }));
    p.renderNav(mockScene as never, navBounds());
    p.renderBody(mockScene as never, bodyBounds());

    const allG = allGraphics();
    const firstCardGraphics = allG[allG.length - ARCHETYPES.length]!;
    clickPointerdown(firstCardGraphics);

    const rerenderedNextButton = allGraphics()[allGraphics().length - 1]!;
    clickPointerdown(rerenderedNextButton);
    expect(goNext).toHaveBeenCalled();
  });
});

describe('UnitPage — BackButton delegation', () => {
  it('Player 1: handleBack exits to TitleScene', () => {
    const goBack = vi.fn();
    const exitToTitle = vi.fn();
    const p = page(1, makeCfg(), nav({ goBack, exitToTitle }));

    p.handleBack();

    expect(exitToTitle).toHaveBeenCalled();
    expect(goBack).not.toHaveBeenCalled();
  });

  it('Player 2: handleBack navigates to UnitPage 1', () => {
    const goBack = vi.fn();
    const exitToTitle = vi.fn();
    const p = page(2, makeCfg(), nav({ goBack, exitToTitle }));

    p.handleBack();

    expect(goBack).toHaveBeenCalled();
    expect(exitToTitle).not.toHaveBeenCalled();
  });
});

describe('UnitPage — destroy', () => {
  it('destroys every header/body/nav GameObject it created', () => {
    const p = page(1, makeCfg({ p1Slots: serializeTeams(['King', 'Fighter']) }));
    p.renderHeaderTitle(mockScene as never, 200, 102);
    p.renderBody(mockScene as never, bodyBounds());
    p.renderNav(mockScene as never, navBounds());

    const graphicsAndTexts = [...allGraphics(), ...allTexts()];
    p.destroy();

    graphicsAndTexts.forEach(obj => expect(obj.destroy).toHaveBeenCalled());
  });
});
