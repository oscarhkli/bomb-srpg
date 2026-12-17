import Phaser from 'phaser';
import { GAME_FONT_FAMILY } from '../constants';
import { colorToCss, type Rect } from './gameObjectUtils';

export interface PillButtonStyle {
  fillColor: number;
  fillAlpha: number;
  borderColor: number;
  borderWidth: number;
}

interface PillButtonOptions extends Rect {
  label: string;
  style: PillButtonStyle;
  depth: number;
  onClick?: (() => void) | undefined;
  scrollFactor?: number;
}

export function attachRectClickHandler(
  target: Phaser.GameObjects.Graphics,
  { x, y, width, height }: Rect,
  onClick: () => void
): void {
  const hitArea = new Phaser.Geom.Rectangle(x, y, width, height);
  target.setInteractive(hitArea, (shape: Phaser.Geom.Rectangle, px: number, py: number) =>
    Phaser.Geom.Rectangle.Contains(shape, px, py)
  );
  target.on('pointerdown', onClick);
}

export function verticalButtonY(
  startY: number,
  index: number,
  buttonHeight: number,
  spacing: number
): number {
  return startY + index * (buttonHeight + spacing);
}

export function drawPillButton(
  scene: Phaser.Scene,
  { x, y, width, height, label, style, depth, onClick, scrollFactor }: PillButtonOptions
): (Phaser.GameObjects.Graphics | Phaser.GameObjects.Text)[] {
  const g = scene.add.graphics();
  g.setDepth(depth);
  g.fillStyle(style.fillColor, style.fillAlpha);
  g.fillRoundedRect(x, y, width, height, height / 2);
  g.lineStyle(style.borderWidth, style.borderColor, 1);
  g.strokeRoundedRect(x, y, width, height, height / 2);

  const text = scene.add.text(x + width / 2, y + height / 2, label, {
    fontFamily: GAME_FONT_FAMILY,
    color: colorToCss(style.borderColor),
  });
  text.setOrigin(0.5);
  text.setDepth(depth);

  if (scrollFactor !== undefined) {
    g.setScrollFactor(scrollFactor);
    text.setScrollFactor(scrollFactor);
  }

  if (onClick) {
    attachRectClickHandler(g, { x, y, width, height }, onClick);
  }

  return [g, text];
}
