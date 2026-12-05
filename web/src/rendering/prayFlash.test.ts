import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mockScene } from '../test/setup';
import { firstGraphics, flush, tweenConfigAt } from '../test/sceneHelpers';
import { ALLOWED_TILE_PRAY_COLOR } from '../constants';
import { occupantDepth } from './boardRenderer';
import { playPrayFlash } from './prayFlash';

beforeEach(() => {
  vi.clearAllMocks();
});

interface FlashTween {
  targets: unknown;
  alpha: number;
  duration: number;
  yoyo: boolean;
  onComplete: () => void;
}

function startFlash(lifetime = new AbortController().signal) {
  const resolved = vi.fn();
  void playPrayFlash(mockScene as never, { x: 2, y: 1 }, lifetime).then(resolved);
  return { resolved, tween: tweenConfigAt(0) as FlashTween };
}

describe('playPrayFlash', () => {
  it('fades a light-blue circle over the tile in and out once, 2s in total', () => {
    const { tween } = startFlash();

    const shape = firstGraphics();
    expect(shape.fillStyle).toHaveBeenCalledWith(ALLOWED_TILE_PRAY_COLOR);
    expect(shape.fillCircle).toHaveBeenCalledWith(80, 48, 16);
    expect(shape.setDepth).toHaveBeenCalledWith(occupantDepth({ x: 2, y: 1 }));
    expect(shape.setAlpha).toHaveBeenCalledWith(0);
    expect(tween).toMatchObject({ targets: shape, alpha: 0.8, duration: 1000, yoyo: true });
  });

  it('removes the shape and resolves when the tween completes', async () => {
    const { resolved, tween } = startFlash();
    await flush();
    expect(resolved).not.toHaveBeenCalled();

    tween.onComplete();
    await flush();

    expect(firstGraphics().destroy).toHaveBeenCalled();
    expect(resolved).toHaveBeenCalled();
  });

  it('resolves when the scene shuts down mid-flash', async () => {
    const controller = new AbortController();
    const { resolved } = startFlash(controller.signal);

    controller.abort();
    await flush();

    expect(resolved).toHaveBeenCalled();
  });
});
