import type Phaser from 'phaser';
import {
  DEPTH_SUDDEN_DEATH_OVERLAY,
  SUDDEN_DEATH_BOMB_DROP_DELAY_MS,
  SUDDEN_DEATH_CUTSCENE_DURATION_MS,
  SUDDEN_DEATH_PULSE_HALF_MS,
  SUDDEN_DEATH_PULSE_PEAK_ALPHA,
  SUDDEN_DEATH_COLOR,
} from '../constants';
import { createFilledRect } from './gameObjectUtils';
import type { BombPlacedEvent } from '../api/types';

export default class SuddenDeathCutscene {
  private readonly scene: Phaser.Scene;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
  }

  play(
    bombPlacedEvents: BombPlacedEvent[],
    dropBomb: (event: BombPlacedEvent) => Promise<void>
  ): Promise<void> {
    const { width, height } = this.scene.cameras.main;

    const overlay = createFilledRect(this.scene, {
      x: 0,
      y: 0,
      width,
      height,
      color: SUDDEN_DEATH_COLOR,
      depth: DEPTH_SUDDEN_DEATH_OVERLAY,
    });
    overlay.alpha = 0;

    this.scene.tweens.add({
      targets: overlay,
      alpha: SUDDEN_DEATH_PULSE_PEAK_ALPHA,
      duration: SUDDEN_DEATH_PULSE_HALF_MS,
      yoyo: true,
      repeat: -1,
    });

    const pulseDone = new Promise<void>(resolve => {
      this.scene.time.delayedCall(SUDDEN_DEATH_CUTSCENE_DURATION_MS, () => {
        overlay.destroy();
        resolve();
      });
    });

    const bombsDone = new Promise<void>(resolve => {
      this.scene.time.delayedCall(SUDDEN_DEATH_BOMB_DROP_DELAY_MS, () => {
        Promise.all(bombPlacedEvents.map(event => dropBomb(event)))
          .then(() => resolve())
          .catch(() => resolve());
      });
    });

    return Promise.all([pulseDone, bombsDone]).then(() => undefined);
  }
}
