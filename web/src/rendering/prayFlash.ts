import type Phaser from 'phaser';
import {
  ALLOWED_TILE_PRAY_COLOR,
  PRAY_FLASH_MS,
  PRAY_FLASH_PEAK_ALPHA,
  TILE_SIZE,
} from '../constants';
import { settledOrShutdown } from '../scenes/sceneLifetime';
import type { Coordinate } from '../api/types';
import { occupantDepth, tileCenter } from './boardRenderer';

export function playPrayFlash(
  scene: Phaser.Scene,
  position: Coordinate,
  lifetime: AbortSignal
): Promise<void> {
  return settledOrShutdown(lifetime, done => {
    const { cx, cy } = tileCenter(position);
    const shape = scene.add.graphics();
    shape.setDepth(occupantDepth(position));
    shape.fillStyle(ALLOWED_TILE_PRAY_COLOR);
    shape.fillCircle(cx, cy, TILE_SIZE / 2);
    shape.setAlpha(0);
    scene.tweens.add({
      targets: shape,
      alpha: PRAY_FLASH_PEAK_ALPHA,
      duration: PRAY_FLASH_MS / 2,
      yoyo: true,
      onComplete: () => {
        shape.destroy();
        done();
      },
    });
  });
}
