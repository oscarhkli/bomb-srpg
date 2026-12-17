import Phaser from 'phaser';
import {
  BUTTON_TEXTURE_NEUTRAL,
  BUTTON_TEXTURE_SELECTED,
  BUTTON_TEXTURE_CLICKED,
  BUTTON_TEXTURE_NEUTRAL_BW,
  SPRITE_BUTTON_CLICKED_LABEL_OFFSET_Y,
} from '../constants';
import { firstNonBaseFrame } from '../rendering/spriteFrames';

export interface SpriteButtonConfig {
  x: number;
  y: number;
  labelKey: string;
  disabledLabelKey?: string | undefined;
  depth: number;
  onClick: () => void;
}

export function buttonFrameSize(scene: Phaser.Scene): { width: number; height: number } {
  const frame = firstNonBaseFrame(scene, BUTTON_TEXTURE_NEUTRAL);
  const { width, height } = scene.textures.getFrame(BUTTON_TEXTURE_NEUTRAL, frame);
  return { width, height };
}

export default class SpriteButton {
  private readonly scene: Phaser.Scene;
  readonly container: Phaser.GameObjects.Container;
  private readonly buttonImage: Phaser.GameObjects.Image;
  private readonly labelImage: Phaser.GameObjects.Image;
  private readonly hitArea: Phaser.Geom.Rectangle;
  private readonly onClick: () => void;
  private hovered = false;

  constructor(scene: Phaser.Scene, config: SpriteButtonConfig) {
    this.scene = scene;
    this.onClick = config.onClick;

    this.container = scene.add.container(config.x, config.y);
    this.container.setDepth(config.depth);

    const disabled = config.disabledLabelKey !== undefined;
    const textureKey = disabled ? BUTTON_TEXTURE_NEUTRAL_BW : BUTTON_TEXTURE_NEUTRAL;
    const labelKey = config.disabledLabelKey ?? config.labelKey;

    this.buttonImage = scene.add
      .image(0, 0, textureKey, firstNonBaseFrame(scene, textureKey))
      .setOrigin(0.5, 0.5)
      .setDepth(0);
    this.labelImage = scene.add
      .image(0, 0, labelKey, firstNonBaseFrame(scene, labelKey))
      .setOrigin(0.5, 0.5)
      .setDepth(1);
    this.container.add([this.buttonImage, this.labelImage]);

    const { width, height } = buttonFrameSize(scene);
    this.container.setSize(width, height);
    // Container.displayOriginX/Y is locked to width/2, height/2 and gets added to the pointer's
    // local coordinate before hit-testing, so this rectangle must be top-left-based, not centered.
    this.hitArea = new Phaser.Geom.Rectangle(0, 0, width, height);

    if (disabled) {
      return;
    }
    this.container.setInteractive(
      this.hitArea,
      (shape: Phaser.Geom.Rectangle, px: number, py: number) =>
        Phaser.Geom.Rectangle.Contains(shape, px, py)
    );
    this.container.on('pointerover', () => this.onPointerOver());
    this.container.on('pointerout', () => this.onPointerOut());
    this.container.on('pointerdown', () => this.onPointerDown());
    this.container.on('pointerup', () => this.onPointerUp());
    this.container.on('pointerupoutside', () => this.onPointerUp());
  }

  destroy(): void {
    this.container.destroy();
  }

  private onPointerOver(): void {
    this.hovered = true;
    this.setButtonTexture(BUTTON_TEXTURE_SELECTED);
  }

  private onPointerOut(): void {
    this.hovered = false;
    this.setButtonTexture(BUTTON_TEXTURE_NEUTRAL);
    this.labelImage.y = 0;
  }

  private onPointerDown(): void {
    this.setButtonTexture(BUTTON_TEXTURE_CLICKED);
    this.labelImage.y = SPRITE_BUTTON_CLICKED_LABEL_OFFSET_Y;
    this.onClick();
  }

  private onPointerUp(): void {
    this.labelImage.y = 0;
    this.setButtonTexture(this.hovered ? BUTTON_TEXTURE_SELECTED : BUTTON_TEXTURE_NEUTRAL);
  }

  private setButtonTexture(key: string): void {
    this.buttonImage.setTexture(key, firstNonBaseFrame(this.scene, key));
  }
}
