import { describe, it, expect, beforeEach, vi } from 'vitest';
import type Phaser from 'phaser';
import { mockScene } from '../test/setup';
import { allContainers, allImages, clickPointerdown, firePointerEvent } from '../test/sceneHelpers';
import {
  BUTTON_TEXTURE_NEUTRAL,
  BUTTON_TEXTURE_SELECTED,
  BUTTON_TEXTURE_CLICKED,
  BUTTON_LABEL_MOVE,
  BUTTON_LABEL_MOVE_BW,
  BUTTON_TEXTURE_NEUTRAL_BW,
  DEPTH_TURN_COMMAND_PANEL,
  SPRITE_BUTTON_CLICKED_LABEL_OFFSET_Y,
} from '../constants';
import SpriteButton from './spriteButton';

beforeEach(() => {
  vi.clearAllMocks();
});

function makeButton(overrides: Partial<{ disabledLabelKey: string; onClick: () => void }> = {}) {
  const onClick = overrides.onClick ?? vi.fn();
  const button = new SpriteButton(mockScene as never, {
    x: 10,
    y: 20,
    labelKey: BUTTON_LABEL_MOVE,
    disabledLabelKey: overrides.disabledLabelKey,
    depth: DEPTH_TURN_COMMAND_PANEL,
    onClick,
  });
  return { button, onClick };
}

function textureKeys(): string[] {
  return (mockScene.add.image.mock.calls as unknown as [number, number, string][]).map(c => c[2]);
}

describe('SpriteButton', () => {
  it('renders a Container at (x, y) holding the Neutral button image and the label image', () => {
    makeButton();

    const [container] = allContainers();
    expect(mockScene.add.container).toHaveBeenCalledWith(10, 20);
    expect(container!.setDepth).toHaveBeenCalledWith(DEPTH_TURN_COMMAND_PANEL);

    const [buttonImage, labelImage] = allImages();
    expect(mockScene.add.image).toHaveBeenCalledWith(
      0,
      0,
      BUTTON_TEXTURE_NEUTRAL,
      `${BUTTON_TEXTURE_NEUTRAL}-frame`
    );
    expect(mockScene.add.image).toHaveBeenCalledWith(
      0,
      0,
      BUTTON_LABEL_MOVE,
      `${BUTTON_LABEL_MOVE}-frame`
    );
    expect(buttonImage!.setOrigin).toHaveBeenCalledWith(0.5, 0.5);
    expect(labelImage!.setOrigin).toHaveBeenCalledWith(0.5, 0.5);
    expect(container!.add).toHaveBeenCalledWith([buttonImage, labelImage]);
  });

  it('shifts the label depth above the button so the label renders on top', () => {
    makeButton();

    const [buttonImage, labelImage] = allImages();
    expect(labelImage!.setDepth).toHaveBeenCalled();
    const buttonDepth = buttonImage!.setDepth.mock.calls[0]![0] as number;
    const labelDepth = labelImage!.setDepth.mock.calls[0]![0] as number;
    expect(labelDepth).toBeGreaterThan(buttonDepth);
  });

  it('sets a top-left-based hit area (0, 0, width, height), not centered on the container origin', () => {
    makeButton();

    const [container] = allContainers();
    const [hitArea] = container!.setInteractive.mock.calls[0] as [Phaser.Geom.Rectangle];
    expect(hitArea).toMatchObject({ x: 0, y: 0, width: 100, height: 100 });
  });

  it('swaps to Selected on pointerover and back to Neutral on pointerout when enabled', () => {
    makeButton();

    const [container] = allContainers();
    const [buttonImage] = allImages();
    firePointerEvent(container!, 'pointerover');
    expect(buttonImage!.setTexture).toHaveBeenCalledWith(
      BUTTON_TEXTURE_SELECTED,
      `${BUTTON_TEXTURE_SELECTED}-frame`
    );

    firePointerEvent(container!, 'pointerout');
    expect(buttonImage!.setTexture).toHaveBeenCalledWith(
      BUTTON_TEXTURE_NEUTRAL,
      `${BUTTON_TEXTURE_NEUTRAL}-frame`
    );
  });

  it('swaps to Clicked and shifts the label 2px down on pointerdown, invoking onClick', () => {
    const { onClick } = makeButton();

    const [container] = allContainers();
    const [buttonImage, labelImage] = allImages();
    clickPointerdown(container!);

    expect(buttonImage!.setTexture).toHaveBeenCalledWith(
      BUTTON_TEXTURE_CLICKED,
      `${BUTTON_TEXTURE_CLICKED}-frame`
    );
    expect(labelImage!.y).toBe(SPRITE_BUTTON_CLICKED_LABEL_OFFSET_Y);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('reverts Clicked back to Neutral and the label to y=0 on pointerup outside', () => {
    makeButton();

    const [container] = allContainers();
    const [buttonImage, labelImage] = allImages();
    clickPointerdown(container!);
    firePointerEvent(container!, 'pointerupoutside');

    expect(buttonImage!.setTexture).toHaveBeenLastCalledWith(
      BUTTON_TEXTURE_NEUTRAL,
      `${BUTTON_TEXTURE_NEUTRAL}-frame`
    );
    expect(labelImage!.y).toBe(0);
  });

  it('shows the grey textures and takes no clicks when disabledLabelKey is given', () => {
    makeButton({ disabledLabelKey: BUTTON_LABEL_MOVE_BW });

    const [container] = allContainers();
    expect(textureKeys()).toEqual([BUTTON_TEXTURE_NEUTRAL_BW, BUTTON_LABEL_MOVE_BW]);
    expect(container!.setInteractive).not.toHaveBeenCalled();
    expect(container!.on).not.toHaveBeenCalled();
  });

  it('shows the colour textures and is clickable without disabledLabelKey', () => {
    makeButton();

    const [container] = allContainers();
    expect(textureKeys()).toEqual([BUTTON_TEXTURE_NEUTRAL, BUTTON_LABEL_MOVE]);
    expect(container!.setInteractive).toHaveBeenCalled();
  });

  it('destroy() destroys the container', () => {
    const { button } = makeButton();

    button.destroy();

    const [container] = allContainers();
    expect(container!.destroy).toHaveBeenCalled();
  });
});
