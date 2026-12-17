import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mockScene } from '../test/setup';
import { firstGraphics, firstText, pointerDownOf } from '../test/sceneHelpers';
import { attachRectClickHandler, drawPillButton } from './pillButton';

beforeEach(() => {
  vi.clearAllMocks();
});

const STYLE = { fillColor: 1, fillAlpha: 0.5, borderColor: 2, borderWidth: 3 };

describe('attachRectClickHandler', () => {
  it('makes the given rectangle the clickable area', () => {
    const g = mockScene.add.graphics();
    const onClick = vi.fn();

    attachRectClickHandler(g as never, { x: 10, y: 20, width: 30, height: 40 }, onClick);

    expect(g.setInteractive).toHaveBeenCalledWith(
      expect.objectContaining({ x: 10, y: 20, width: 30, height: 40 }),
      expect.any(Function)
    );
    pointerDownOf(g)();
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe('drawPillButton', () => {
  it('draws the pill, its centered label and its clickable area at the given rectangle', () => {
    drawPillButton(mockScene as never, {
      x: 10,
      y: 20,
      width: 30,
      height: 40,
      label: 'Go',
      style: STYLE,
      depth: 7,
      onClick: vi.fn(),
      scrollFactor: 0,
    });

    const g = firstGraphics();
    expect(g.fillRoundedRect).toHaveBeenCalledWith(10, 20, 30, 40, 20);
    expect(g.strokeRoundedRect).toHaveBeenCalledWith(10, 20, 30, 40, 20);
    expect(g.setDepth).toHaveBeenCalledWith(7);
    expect(g.setScrollFactor).toHaveBeenCalledWith(0);
    expect(g.setInteractive).toHaveBeenCalledWith(
      expect.objectContaining({ x: 10, y: 20, width: 30, height: 40 }),
      expect.any(Function)
    );
    expect(mockScene.add.text).toHaveBeenCalledWith(25, 40, 'Go', expect.objectContaining({}));
    expect(firstText().setDepth).toHaveBeenCalledWith(7);
  });
});
