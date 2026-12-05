import Phaser from 'phaser';
import {
  ALLOWED_TILE_BOMB_ALPHA,
  ALLOWED_TILE_BOMB_COLOR,
  ALLOWED_TILE_BOMB_SELECTED_COLOR,
  ALLOWED_TILE_MOVE_ALPHA,
  ALLOWED_TILE_MOVE_COLOR,
  ALLOWED_TILE_MOVE_SELECTED_COLOR,
  DEPTH_ALLOWED_TILE_OVERLAY,
  DEPTH_TURN_COMMAND_PANEL,
  BUTTON_LABEL_MOVE,
  BUTTON_LABEL_BOMB,
  BUTTON_LABEL_BACK,
  BUTTON_LABEL_SKILL,
  BUTTON_LABEL_SKILL_BW,
  BUTTON_LABEL_MOVE_BW,
  BUTTON_LABEL_BOMB_BW,
  SPRITE_BUTTON_ROW_SPACING,
  TILE_SIZE,
  GAME_CONTROL_REGION_HEIGHT,
  GAME_CONTROL_REGION_X,
  GAME_CONTROL_REGION_WIDTH,
  TURN_COMMAND_PANEL_BOTTOM_MARGIN,
} from '../constants';
import SpriteButton, { buttonFrameSize } from './spriteButton';
import { verticalButtonY } from './pillButton';
import { destroyAll } from './gameObjectUtils';
import { boardOffset } from '../rendering/boardOffset';
import type { Coordinate, TurnCmdType, TurnCommand, Unit, UnitID } from '../api/types';

export interface TurnCommandPanelCallbacks {
  getAllowedTiles: (unitId: UnitID, turnCmdType: TurnCmdType) => Promise<Coordinate[]>;
  onError: (message: string) => void;
  onConfirmedSubmit: (cmd: TurnCommand) => void;
  showConfirm: (onYes: () => void, onNo: () => void) => void;
  hideConfirm: () => void;
  isConfirmOpen: () => boolean;
  isLocked: () => boolean;
}

type ActionStackEntry =
  | { kind: 'panelOpen' }
  | { kind: 'allowedTilesShown'; turnCmdType: TurnCmdType; tiles: Coordinate[] }
  | { kind: 'confirmPending'; turnCmdType: TurnCmdType; target: Coordinate };

const BUTTON_COUNT = 4;

export function turnCommandPanelHeight(scene: Phaser.Scene): number {
  const { height } = buttonFrameSize(scene);
  return BUTTON_COUNT * height + (BUTTON_COUNT - 1) * SPRITE_BUTTON_ROW_SPACING;
}

export default class TurnCommandPanel {
  private panelObjects: SpriteButton[] = [];
  private overlayTiles: Phaser.GameObjects.Graphics[] = [];
  private actionStack: ActionStackEntry[] = [];
  private currentUnit: Unit | undefined;
  private latestRequest = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly callbacks: TurnCommandPanelCallbacks
  ) {}

  openFor(unit: Unit): void {
    this.closeImmediately();
    this.currentUnit = unit;
    this.actionStack = [{ kind: 'panelOpen' }];
    this.drawPanelButtons(unit);
  }

  closeImmediately(): void {
    this.latestRequest++;
    this.callbacks.hideConfirm();
    this.hideAllowedTiles();
    destroyAll(this.panelObjects);
    this.actionStack = [];
    this.currentUnit = undefined;
  }

  private drawPanelButtons(unit: Unit): void {
    const centerX = GAME_CONTROL_REGION_X + GAME_CONTROL_REGION_WIDTH / 2;
    const { height: buttonHeight } = buttonFrameSize(this.scene);
    const stackHeight = turnCommandPanelHeight(this.scene);
    const panelBottomY = GAME_CONTROL_REGION_HEIGHT - TURN_COMMAND_PANEL_BOTTOM_MARGIN;
    const firstCenterY = panelBottomY - stackHeight + buttonHeight / 2;

    this.drawButton(
      centerX,
      firstCenterY,
      BUTTON_LABEL_MOVE,
      unit.hasMoved ? BUTTON_LABEL_MOVE_BW : undefined,
      buttonHeight,
      0,
      () => {
        void this.onActionButtonClick('move');
      }
    );
    this.drawButton(
      centerX,
      firstCenterY,
      BUTTON_LABEL_BOMB,
      unit.hasUsedSkill || unit.bombUsed >= unit.maxBombCount ? BUTTON_LABEL_BOMB_BW : undefined,
      buttonHeight,
      1,
      () => {
        void this.onActionButtonClick('placeBomb');
      }
    );
    const hasActiveSkill = unit.skills.some(skill => skill.kind === 'active');
    this.drawButton(
      centerX,
      firstCenterY,
      BUTTON_LABEL_SKILL,
      unit.hasUsedSkill || !hasActiveSkill ? BUTTON_LABEL_SKILL_BW : undefined,
      buttonHeight,
      2,
      () => undefined
    );
    this.drawButton(centerX, firstCenterY, BUTTON_LABEL_BACK, undefined, buttonHeight, 3, () =>
      this.onBackButtonClick()
    );
  }

  private drawButton(
    centerX: number,
    firstCenterY: number,
    labelKey: string,
    disabledLabelKey: string | undefined,
    buttonHeight: number,
    row: number,
    onClick: () => void
  ): void {
    const y = verticalButtonY(firstCenterY, row, buttonHeight, SPRITE_BUTTON_ROW_SPACING);
    this.panelObjects.push(
      new SpriteButton(this.scene, {
        x: centerX,
        y,
        labelKey,
        disabledLabelKey,
        depth: DEPTH_TURN_COMMAND_PANEL,
        onClick,
      })
    );
  }

  private onBackButtonClick(): void {
    if (this.callbacks.isConfirmOpen() || this.callbacks.isLocked()) {
      return;
    }
    this.actionStack.pop();
    this.restoreTopOfStack();
  }

  private onDialogNo(): void {
    const top = this.actionStack[this.actionStack.length - 1];
    if (top?.kind === 'confirmPending') {
      this.actionStack.pop();
    }
    this.restoreTopOfStack();
  }

  private restoreTopOfStack(): void {
    this.latestRequest++;
    this.hideAllowedTiles();
    const top = this.actionStack[this.actionStack.length - 1];
    if (!top) {
      this.closeImmediately();
      return;
    }
    if (top.kind === 'allowedTilesShown' && this.currentUnit) {
      this.renderAllowedTiles(top.tiles, top.turnCmdType, this.currentUnit);
    }
  }

  private async onActionButtonClick(turnCmdType: TurnCmdType): Promise<void> {
    if (this.callbacks.isConfirmOpen() || this.callbacks.isLocked() || !this.currentUnit) {
      return;
    }
    await this.showAllowedTilesFor(this.currentUnit, turnCmdType);
  }

  private async showAllowedTilesFor(unit: Unit, turnCmdType: TurnCmdType): Promise<void> {
    const request = ++this.latestRequest;
    try {
      const tiles = await this.callbacks.getAllowedTiles(unit.id, turnCmdType);
      if (request !== this.latestRequest) {
        return;
      }
      this.hideAllowedTiles();
      this.renderAllowedTiles(tiles, turnCmdType, unit);
      this.actionStack.push({ kind: 'allowedTilesShown', turnCmdType, tiles });
    } catch (err) {
      if (request !== this.latestRequest) {
        return;
      }
      this.callbacks.onError(err instanceof Error ? err.message : String(err));
    }
  }

  private renderAllowedTiles(tiles: Coordinate[], turnCmdType: TurnCmdType, unit: Unit): void {
    const fillColor = turnCmdType === 'move' ? ALLOWED_TILE_MOVE_COLOR : ALLOWED_TILE_BOMB_COLOR;
    const fillAlpha = turnCmdType === 'move' ? ALLOWED_TILE_MOVE_ALPHA : ALLOWED_TILE_BOMB_ALPHA;
    const selectedColor =
      turnCmdType === 'move' ? ALLOWED_TILE_MOVE_SELECTED_COLOR : ALLOWED_TILE_BOMB_SELECTED_COLOR;

    tiles.forEach(position => {
      const g = this.scene.add.graphics();
      g.setDepth(DEPTH_ALLOWED_TILE_OVERLAY);
      const x = position.x * TILE_SIZE + boardOffset.x;
      const y = position.y * TILE_SIZE + boardOffset.y;
      g.fillStyle(fillColor, fillAlpha);
      g.fillRect(x, y, TILE_SIZE, TILE_SIZE);

      const hitArea = new Phaser.Geom.Rectangle(x, y, TILE_SIZE, TILE_SIZE);
      g.setInteractive(hitArea, (shape: Phaser.Geom.Rectangle, px: number, py: number) =>
        Phaser.Geom.Rectangle.Contains(shape, px, py)
      );
      g.on('pointerdown', () => {
        if (this.callbacks.isConfirmOpen() || this.callbacks.isLocked()) {
          return;
        }
        this.latestRequest++;
        g.lineStyle(1, selectedColor, 1);
        g.strokeRect(x, y, TILE_SIZE, TILE_SIZE);
        this.actionStack.push({ kind: 'confirmPending', turnCmdType, target: position });
        this.callbacks.showConfirm(
          () =>
            this.callbacks.onConfirmedSubmit({
              type: turnCmdType,
              unitId: unit.id,
              target: position,
            }),
          () => this.onDialogNo()
        );
      });

      this.overlayTiles.push(g);
    });
  }

  private hideAllowedTiles(): void {
    destroyAll(this.overlayTiles);
  }
}
