import Phaser from 'phaser';
import {
  ALLOWED_TILE_BOMB_ALPHA,
  ALLOWED_TILE_BOMB_COLOR,
  ALLOWED_TILE_BOMB_SELECTED_COLOR,
  ALLOWED_TILE_MOVE_ALPHA,
  ALLOWED_TILE_MOVE_COLOR,
  ALLOWED_TILE_MOVE_SELECTED_COLOR,
  ALLOWED_TILE_PRAY_ALPHA,
  ALLOWED_TILE_PRAY_COLOR,
  ALLOWED_TILE_PRAY_SELECTED_COLOR,
  DEPTH_ALLOWED_TILE_OVERLAY,
  DEPTH_TURN_COMMAND_PANEL,
  BUTTON_LABEL_MOVE,
  BUTTON_LABEL_BOMB,
  BUTTON_LABEL_BACK,
  BUTTON_LABEL_SKILL,
  BUTTON_LABEL_SKILL_BW,
  BUTTON_LABEL_PRAY,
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
import type {
  ActiveSkillName,
  Coordinate,
  TurnCmdType,
  TurnCommand,
  Unit,
  UnitID,
} from '../api/types';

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
  | { kind: 'skillList' }
  | { kind: 'allowedTilesShown'; turnCmdType: TurnCmdType; tiles: Coordinate[] }
  | { kind: 'confirmPending'; turnCmdType: TurnCmdType; target: Coordinate };

interface ButtonRow {
  labelKey: string;
  disabledLabelKey?: string | undefined;
  onClick: () => void;
}

const ACTIVE_SKILL_BUTTONS: Record<
  ActiveSkillName,
  { labelKey: string; turnCmdType: TurnCmdType }
> = {
  Pray: { labelKey: BUTTON_LABEL_PRAY, turnCmdType: 'pray' },
};

const ALLOWED_TILE_STYLES: Record<TurnCmdType, { fill: number; alpha: number; selected: number }> =
  {
    move: {
      fill: ALLOWED_TILE_MOVE_COLOR,
      alpha: ALLOWED_TILE_MOVE_ALPHA,
      selected: ALLOWED_TILE_MOVE_SELECTED_COLOR,
    },
    placeBomb: {
      fill: ALLOWED_TILE_BOMB_COLOR,
      alpha: ALLOWED_TILE_BOMB_ALPHA,
      selected: ALLOWED_TILE_BOMB_SELECTED_COLOR,
    },
    pray: {
      fill: ALLOWED_TILE_PRAY_COLOR,
      alpha: ALLOWED_TILE_PRAY_ALPHA,
      selected: ALLOWED_TILE_PRAY_SELECTED_COLOR,
    },
  };

const ROOT_BUTTON_COUNT = 4;

function buttonStackHeight(scene: Phaser.Scene, rowCount: number): number {
  const { height } = buttonFrameSize(scene);
  return rowCount * height + (rowCount - 1) * SPRITE_BUTTON_ROW_SPACING;
}

export function turnCommandPanelHeight(scene: Phaser.Scene): number {
  return buttonStackHeight(scene, ROOT_BUTTON_COUNT);
}

export default class TurnCommandPanel {
  private readonly scene: Phaser.Scene;
  private readonly callbacks: TurnCommandPanelCallbacks;

  private readonly panelObjects: SpriteButton[] = [];
  private readonly overlayTiles: Phaser.GameObjects.Graphics[] = [];
  private actionStack: ActionStackEntry[] = [];
  private currentUnit: Unit | undefined;
  private latestRequest = 0;

  constructor(scene: Phaser.Scene, callbacks: TurnCommandPanelCallbacks) {
    this.scene = scene;
    this.callbacks = callbacks;
  }

  openFor(unit: Unit): void {
    this.closeImmediately();
    this.currentUnit = unit;
    this.actionStack = [{ kind: 'panelOpen' }];
    this.showTopOfStack();
  }

  closeImmediately(): void {
    this.latestRequest++;
    this.callbacks.hideConfirm();
    this.hideAllowedTiles();
    destroyAll(this.panelObjects);
    this.actionStack = [];
    this.currentUnit = undefined;
  }

  private rootRows(unit: Unit): ButtonRow[] {
    const hasActiveSkill = unit.skills.some(skill => skill.kind === 'active');
    return [
      {
        labelKey: BUTTON_LABEL_MOVE,
        disabledLabelKey: unit.hasMoved ? BUTTON_LABEL_MOVE_BW : undefined,
        onClick: () => void this.onActionButtonClick('move'),
      },
      {
        labelKey: BUTTON_LABEL_BOMB,
        disabledLabelKey:
          unit.hasUsedSkill || unit.bombUsed >= unit.maxBombCount
            ? BUTTON_LABEL_BOMB_BW
            : undefined,
        onClick: () => void this.onActionButtonClick('placeBomb'),
      },
      {
        labelKey: BUTTON_LABEL_SKILL,
        disabledLabelKey: unit.hasUsedSkill || !hasActiveSkill ? BUTTON_LABEL_SKILL_BW : undefined,
        onClick: () => this.onSkillButtonClick(),
      },
      this.backRow(),
    ];
  }

  private skillRows(unit: Unit): ButtonRow[] {
    const skills = unit.skills.filter(skill => skill.kind === 'active');
    return [
      ...skills.map(({ name }) => {
        const { labelKey, turnCmdType } = ACTIVE_SKILL_BUTTONS[name];
        return { labelKey, onClick: () => void this.onActionButtonClick(turnCmdType) };
      }),
      this.backRow(),
    ];
  }

  private backRow(): ButtonRow {
    return { labelKey: BUTTON_LABEL_BACK, onClick: () => this.onBackButtonClick() };
  }

  private drawButtons(rows: ButtonRow[]): void {
    const centerX = GAME_CONTROL_REGION_X + GAME_CONTROL_REGION_WIDTH / 2;
    const { height: buttonHeight } = buttonFrameSize(this.scene);
    const stackHeight = buttonStackHeight(this.scene, rows.length);
    const panelBottomY = GAME_CONTROL_REGION_HEIGHT - TURN_COMMAND_PANEL_BOTTOM_MARGIN;
    const firstCenterY = panelBottomY - stackHeight + buttonHeight / 2;

    rows.forEach((row, index) => {
      const y = verticalButtonY(firstCenterY, index, buttonHeight, SPRITE_BUTTON_ROW_SPACING);
      this.panelObjects.push(
        new SpriteButton(this.scene, {
          ...row,
          x: centerX,
          y,
          depth: DEPTH_TURN_COMMAND_PANEL,
        })
      );
    });
  }

  private onSkillButtonClick(): void {
    if (this.callbacks.isConfirmOpen() || this.callbacks.isLocked()) {
      return;
    }
    this.actionStack.push({ kind: 'skillList' });
    this.showTopOfStack();
  }

  private onBackButtonClick(): void {
    if (this.callbacks.isConfirmOpen() || this.callbacks.isLocked()) {
      return;
    }
    this.actionStack.pop();
    this.showTopOfStack();
  }

  private onDialogNo(): void {
    const top = this.actionStack[this.actionStack.length - 1];
    if (top?.kind === 'confirmPending') {
      this.actionStack.pop();
    }
    this.showTopOfStack();
  }

  private showTopOfStack(): void {
    this.latestRequest++;
    this.hideAllowedTiles();
    destroyAll(this.panelObjects);
    const top = this.actionStack[this.actionStack.length - 1];
    const unit = this.currentUnit;
    if (!top || !unit) {
      this.closeImmediately();
      return;
    }
    const inSkillList = this.actionStack.some(entry => entry.kind === 'skillList');
    this.drawButtons(inSkillList ? this.skillRows(unit) : this.rootRows(unit));
    if (top.kind === 'allowedTilesShown') {
      this.renderAllowedTiles(top.tiles, top.turnCmdType, unit);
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
    const { fill, alpha, selected } = ALLOWED_TILE_STYLES[turnCmdType];

    tiles.forEach(position => {
      const g = this.scene.add.graphics();
      g.setDepth(DEPTH_ALLOWED_TILE_OVERLAY);
      const x = position.x * TILE_SIZE + boardOffset.x;
      const y = position.y * TILE_SIZE + boardOffset.y;
      g.fillStyle(fill, alpha);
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
        g.lineStyle(1, selected, 1);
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
