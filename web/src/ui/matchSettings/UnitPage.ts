import type Phaser from 'phaser';
import type { Archetype, GameCfg, TeamSlot } from '../../api/types';
import {
  NO_UNIT,
  SLOT_DISPLAY_ORDER_P1,
  SLOT_DISPLAY_ORDER_P2,
  deserializeTeams,
  serializeTeams,
  lowestFreeSlot,
  occupiedCount,
} from './formation';
import type { PageBounds, SettingsPage, SettingsPageNav } from './SettingsPage';
import { resolveUnitTextureKey } from '../../rendering/boardRenderer';
import { firstNonBaseFrame } from '../../rendering/spriteFrames';
import { drawPillButton, attachRectClickHandler, type PillButtonStyle } from '../pillButton';
import { colorToCss, destroyAll, centeredRowStartX } from '../gameObjectUtils';
import {
  TEAM_COLORS,
  TEAM_COLOR_FALLBACK,
  GAME_FONT_FAMILY,
  SETTINGS_CORNER_RADIUS,
  SETTINGS_TEXT_FONT_SIZE,
  UNIT_PAGE_TEAM_BADGE_WIDTH,
  UNIT_PAGE_TEAM_BADGE_HEIGHT,
  UNIT_PAGE_TEAM_BADGE_CORNER_RADIUS,
  UNIT_PAGE_TITLE_GAP,
  FORMATION_PANEL_HEIGHT_RATIO,
  UNIT_FORMATION_HEADER_FONT_SIZE,
  UNIT_SLOT_SIZE,
  UNIT_SLOT_SPACING,
  UNIT_SLOT_ORDER_LABEL_INSET,
  UNIT_SLOT_ORDER_LABEL_FONT_SIZE,
  DEPTH_UNIT_SLOT_LABEL,
  UNIT_CARD_WIDTH,
  UNIT_CARD_HEIGHT,
  UNIT_CARD_PADDING,
  UNIT_CARD_SPACING,
  UNIT_CARD_SPRITE_SIZE,
  UNIT_CARD_NAME_GAP,
  UNIT_CARD_LINE_GAP,
  UNIT_CARD_STAT_GLYPH_GAP,
  ARCHETYPES_PER_ROW,
  SETTINGS_NAV_BUTTON_WIDTH,
  SETTINGS_NAV_BUTTON_HEIGHT,
  NEXT_BUTTON_LABEL,
  DISABLED_BUTTON_COLOR,
  PANEL_BUTTON_FILL_COLOR,
  PANEL_BUTTON_FILL_ALPHA,
  PANEL_BUTTON_BORDER_COLOR,
  PANEL_BUTTON_BORDER_WIDTH,
} from '../../constants';

type GameObj = Phaser.GameObjects.Graphics | Phaser.GameObjects.Text | Phaser.GameObjects.Sprite;

const NEXT_BUTTON_STYLE: PillButtonStyle = {
  fillColor: PANEL_BUTTON_FILL_COLOR,
  fillAlpha: PANEL_BUTTON_FILL_ALPHA,
  borderColor: PANEL_BUTTON_BORDER_COLOR,
  borderWidth: PANEL_BUTTON_BORDER_WIDTH,
};

const NEXT_BUTTON_DISABLED_STYLE: PillButtonStyle = {
  fillColor: DISABLED_BUTTON_COLOR,
  fillAlpha: PANEL_BUTTON_FILL_ALPHA,
  borderColor: DISABLED_BUTTON_COLOR,
  borderWidth: PANEL_BUTTON_BORDER_WIDTH,
};

interface UnitIconOptions {
  archetype: string;
  cx: number;
  bottomY: number;
  size: number;
}

export default class UnitPage implements SettingsPage {
  private readonly playerIndex: 1 | 2;
  private readonly gameCfg: GameCfg;
  private readonly archetypes: Archetype[];
  private readonly nav: SettingsPageNav;

  private readonly slots: string[];
  private scene: Phaser.Scene | undefined;
  private bodyBounds: PageBounds | undefined;
  private navBounds: PageBounds | undefined;

  private readonly headerObjects: GameObj[] = [];
  private readonly archetypeObjects: GameObj[] = [];
  private readonly formationObjects: GameObj[] = [];
  private readonly navObjects: GameObj[] = [];

  constructor(playerIndex: 1 | 2, gameCfg: GameCfg, archetypes: Archetype[], nav: SettingsPageNav) {
    this.playerIndex = playerIndex;
    this.gameCfg = gameCfg;
    this.archetypes = archetypes;
    this.nav = nav;
    this.slots = deserializeTeams(this.teams());
  }

  private teams(): TeamSlot[] {
    return this.playerIndex === 1 ? this.gameCfg.p1Slots : this.gameCfg.p2Slots;
  }

  private teamColor(): number {
    return TEAM_COLORS[this.playerIndex] ?? TEAM_COLOR_FALLBACK;
  }

  private renderUnitIcon(
    scene: Phaser.Scene,
    { archetype, cx, bottomY, size }: UnitIconOptions
  ): Phaser.GameObjects.Sprite {
    const key = resolveUnitTextureKey(archetype, this.playerIndex);
    const frame = firstNonBaseFrame(scene, key);
    const sprite = scene.add.sprite(cx, bottomY, key, frame);
    sprite.setOrigin(0.5, 1);
    sprite.setDisplaySize(size, size);
    return sprite;
  }

  private slotDisplayOrder(): readonly number[] {
    return this.playerIndex === 1 ? SLOT_DISPLAY_ORDER_P1 : SLOT_DISPLAY_ORDER_P2;
  }

  renderHeaderTitle(scene: Phaser.Scene, x: number, y: number): void {
    this.scene = scene;

    const badge = scene.add.graphics();
    badge.fillStyle(this.teamColor());
    badge.fillRoundedRect(
      x,
      y - UNIT_PAGE_TEAM_BADGE_HEIGHT / 2,
      UNIT_PAGE_TEAM_BADGE_WIDTH,
      UNIT_PAGE_TEAM_BADGE_HEIGHT,
      UNIT_PAGE_TEAM_BADGE_CORNER_RADIUS
    );
    this.headerObjects.push(badge);

    const badgeLabel = scene.add.text(
      x + UNIT_PAGE_TEAM_BADGE_WIDTH / 2,
      y,
      `P${this.playerIndex}`,
      {
        fontFamily: GAME_FONT_FAMILY,
        color: colorToCss(0xffffff),
      }
    );
    badgeLabel.setOrigin(0.5);
    this.headerObjects.push(badgeLabel);

    const title = scene.add.text(
      x + UNIT_PAGE_TEAM_BADGE_WIDTH + UNIT_PAGE_TITLE_GAP,
      y,
      'Unit Selection',
      {
        fontFamily: GAME_FONT_FAMILY,
        fontSize: `${SETTINGS_TEXT_FONT_SIZE}px`,
        color: colorToCss(0xffffff),
      }
    );
    title.setOrigin(0, 0.5);
    this.headerObjects.push(title);
  }

  renderBody(scene: Phaser.Scene, bounds: PageBounds): void {
    this.scene = scene;
    this.bodyBounds = bounds;
    this.renderFormationPanel();
    this.renderArchetypesPanel();
  }

  renderNav(scene: Phaser.Scene, bounds: PageBounds): void {
    this.scene = scene;
    this.navBounds = bounds;
    this.renderNextButton();
  }

  handleBack(): void {
    if (this.playerIndex === 2) {
      this.nav.goBack();
    } else {
      this.nav.exitToTitle();
    }
  }

  destroy(): void {
    destroyAll(this.headerObjects);
    destroyAll(this.archetypeObjects);
    destroyAll(this.formationObjects);
    destroyAll(this.navObjects);
  }

  private renderFormationPanel(): void {
    const scene = this.scene;
    const bounds = this.bodyBounds;
    if (!scene || !bounds) {
      return;
    }
    destroyAll(this.formationObjects);

    const header = scene.add.text(bounds.x, bounds.y, 'Formation', {
      fontFamily: GAME_FONT_FAMILY,
      fontSize: `${UNIT_FORMATION_HEADER_FONT_SIZE}px`,
      color: colorToCss(0xffffff),
    });
    header.setOrigin(0, 0);
    this.formationObjects.push(header);

    const rowY = bounds.y + UNIT_FORMATION_HEADER_FONT_SIZE + UNIT_SLOT_SPACING;
    const order = this.slotDisplayOrder();
    const rowStartX = centeredRowStartX({
      containerX: bounds.x,
      containerWidth: bounds.width,
      itemCount: order.length,
      itemSize: UNIT_SLOT_SIZE,
      spacing: UNIT_SLOT_SPACING,
    });
    order.forEach((slotIndex, displayPos) => {
      const slotX = rowStartX + displayPos * (UNIT_SLOT_SIZE + UNIT_SLOT_SPACING);
      this.renderUnitSlot(slotIndex, slotX, rowY);
    });
  }

  private renderUnitSlot(slotIndex: number, x: number, y: number): void {
    const scene = this.scene;
    if (!scene) {
      return;
    }
    const cx = x + UNIT_SLOT_SIZE / 2;
    const teamColor = this.teamColor();

    const g = scene.add.graphics();
    g.lineStyle(PANEL_BUTTON_BORDER_WIDTH, teamColor);
    g.strokeRoundedRect(x, y, UNIT_SLOT_SIZE, UNIT_SLOT_SIZE, SETTINGS_CORNER_RADIUS);
    this.formationObjects.push(g);

    const occupant = this.slots[slotIndex];
    if (occupant !== undefined && occupant !== NO_UNIT) {
      const sprite = this.renderUnitIcon(scene, {
        archetype: occupant,
        cx,
        bottomY: y + UNIT_SLOT_SIZE,
        size: UNIT_SLOT_SIZE,
      });
      this.formationObjects.push(sprite);
    }

    const label = scene.add.text(
      x + UNIT_SLOT_ORDER_LABEL_INSET,
      y + UNIT_SLOT_ORDER_LABEL_INSET,
      String(slotIndex + 1),
      {
        fontFamily: GAME_FONT_FAMILY,
        fontSize: `${UNIT_SLOT_ORDER_LABEL_FONT_SIZE}px`,
        color: colorToCss(0xffffff),
      }
    );
    label.setDepth(DEPTH_UNIT_SLOT_LABEL);
    this.formationObjects.push(label);

    if (slotIndex === 0) {
      return;
    }
    const area = { x, y, width: UNIT_SLOT_SIZE, height: UNIT_SLOT_SIZE };
    attachRectClickHandler(g, area, () => {
      if (this.slots[slotIndex] === NO_UNIT) {
        return;
      }
      this.slots[slotIndex] = NO_UNIT;
      this.commitAndRerender();
    });
  }

  private renderArchetypesPanel(): void {
    const scene = this.scene;
    const bounds = this.bodyBounds;
    if (!scene || !bounds) {
      return;
    }
    destroyAll(this.archetypeObjects);

    const panelY = bounds.y + bounds.height * FORMATION_PANEL_HEIGHT_RATIO;
    const rowCount = Math.ceil(this.archetypes.length / ARCHETYPES_PER_ROW);

    this.archetypes.forEach((archetype, i) => {
      const row = Math.floor(i / ARCHETYPES_PER_ROW);
      const col = i % ARCHETYPES_PER_ROW;
      const cardsInRow =
        row === rowCount - 1
          ? this.archetypes.length - row * ARCHETYPES_PER_ROW
          : ARCHETYPES_PER_ROW;
      const rowStartX = centeredRowStartX({
        containerX: bounds.x,
        containerWidth: bounds.width,
        itemCount: cardsInRow,
        itemSize: UNIT_CARD_WIDTH,
        spacing: UNIT_CARD_SPACING,
      });
      const x = rowStartX + col * (UNIT_CARD_WIDTH + UNIT_CARD_SPACING);
      const y = panelY + row * (UNIT_CARD_HEIGHT + UNIT_CARD_SPACING);
      this.renderUnitCard(archetype, x, y);
    });
  }

  private renderUnitCard(archetype: Archetype, x: number, y: number): void {
    const scene = this.scene;
    if (!scene) {
      return;
    }
    const cx = x + UNIT_CARD_WIDTH / 2;

    const g = scene.add.graphics();
    g.fillStyle(PANEL_BUTTON_FILL_COLOR, PANEL_BUTTON_FILL_ALPHA);
    g.fillRoundedRect(x, y, UNIT_CARD_WIDTH, UNIT_CARD_HEIGHT, SETTINGS_CORNER_RADIUS);
    g.lineStyle(PANEL_BUTTON_BORDER_WIDTH, PANEL_BUTTON_BORDER_COLOR, 1);
    g.strokeRoundedRect(x, y, UNIT_CARD_WIDTH, UNIT_CARD_HEIGHT, SETTINGS_CORNER_RADIUS);
    this.archetypeObjects.push(g);

    const spriteBottom = y + UNIT_CARD_PADDING + UNIT_CARD_SPRITE_SIZE;
    const sprite = this.renderUnitIcon(scene, {
      archetype: archetype.name,
      cx,
      bottomY: spriteBottom,
      size: UNIT_CARD_SPRITE_SIZE,
    });
    this.archetypeObjects.push(sprite);

    const nameY = y + UNIT_CARD_PADDING + UNIT_CARD_SPRITE_SIZE + UNIT_CARD_NAME_GAP;
    const nameText = scene.add.text(cx, nameY, archetype.name, {
      fontFamily: GAME_FONT_FAMILY,
      fontSize: `${SETTINGS_TEXT_FONT_SIZE}px`,
      color: colorToCss(0xffffff),
    });
    nameText.setOrigin(0.5);
    this.archetypeObjects.push(nameText);

    const statsY = nameY + UNIT_CARD_LINE_GAP;
    const speedText = scene.add.text(
      cx - UNIT_CARD_STAT_GLYPH_GAP / 2,
      statsY,
      `👟 ${archetype.speed}`,
      {
        fontFamily: GAME_FONT_FAMILY,
        fontSize: `${SETTINGS_TEXT_FONT_SIZE}px`,
        color: colorToCss(0xffffff),
      }
    );
    speedText.setOrigin(1, 0.5);
    this.archetypeObjects.push(speedText);

    const bombText = scene.add.text(
      cx + UNIT_CARD_STAT_GLYPH_GAP / 2,
      statsY,
      `💣 ${archetype.bombMaxRange}`,
      {
        fontFamily: GAME_FONT_FAMILY,
        fontSize: `${SETTINGS_TEXT_FONT_SIZE}px`,
        color: colorToCss(0xffffff),
      }
    );
    bombText.setOrigin(0, 0.5);
    this.archetypeObjects.push(bombText);

    const skillY = statsY + UNIT_CARD_LINE_GAP;
    const skillText = scene.add.text(cx, skillY, archetype.skills[0]?.name ?? '-', {
      fontFamily: GAME_FONT_FAMILY,
      fontSize: `${SETTINGS_TEXT_FONT_SIZE}px`,
      color: colorToCss(0xffffff),
    });
    skillText.setOrigin(0.5);
    this.archetypeObjects.push(skillText);

    const area = { x, y, width: UNIT_CARD_WIDTH, height: UNIT_CARD_HEIGHT };
    attachRectClickHandler(g, area, () => {
      const free = lowestFreeSlot(this.slots);
      if (free === null) {
        return;
      }
      this.slots[free] = archetype.name;
      this.commitAndRerender();
    });
  }

  private renderNextButton(): void {
    const scene = this.scene;
    const bounds = this.navBounds;
    if (!scene || !bounds) {
      return;
    }
    destroyAll(this.navObjects);

    const x = bounds.x + bounds.width - SETTINGS_NAV_BUTTON_WIDTH;
    const y = bounds.y + bounds.height / 2 - SETTINGS_NAV_BUTTON_HEIGHT / 2;
    const enabled = occupiedCount(this.slots) >= 2;

    const style = enabled ? NEXT_BUTTON_STYLE : NEXT_BUTTON_DISABLED_STYLE;
    const onClick = enabled ? () => this.nav.goNext() : undefined;

    this.navObjects.push(
      ...drawPillButton(scene, {
        x,
        y,
        width: SETTINGS_NAV_BUTTON_WIDTH,
        height: SETTINGS_NAV_BUTTON_HEIGHT,
        label: NEXT_BUTTON_LABEL,
        style,
        depth: 0,
        onClick,
      })
    );
  }

  private commitAndRerender(): void {
    if (this.playerIndex === 1) {
      this.gameCfg.p1Slots = serializeTeams(this.slots);
    } else {
      this.gameCfg.p2Slots = serializeTeams(this.slots);
    }
    this.renderFormationPanel();
    this.renderNextButton();
  }
}
