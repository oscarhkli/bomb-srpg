import type Phaser from 'phaser';
import { createMatchRoom, initRoom, createMatch } from '../api/client';
import type ErrorPanel from '../ui/ErrorPanel';
import type { GameCfg } from '../api/types';
import type { MatchSceneData } from './MatchScene';
import { FADE_MS } from '../constants';
import { settledOrShutdown } from './sceneLifetime';

export interface StartMatchOptions {
  scene: Phaser.Scene;
  gameCfg: GameCfg;
  isTransitioning: () => boolean;
  setTransitioning: (value: boolean) => void;
  lifetime: AbortSignal;
  errorPanel: ErrorPanel;
}

export function startMatch(opts: StartMatchOptions): void {
  const { scene, gameCfg, isTransitioning, setTransitioning, lifetime, errorPanel } = opts;
  if (isTransitioning()) {
    return;
  }
  setTransitioning(true);
  const fadeDone = settledOrShutdown(lifetime, done => {
    scene.cameras.main.fadeOut(FADE_MS, 0, 0, 0);
    scene.cameras.main.once('camerafadeoutcomplete', done);
  });
  const matchResult = createMatchRoom()
    .then(({ id }) => {
      initRoom(id);
      return createMatch({ gameCfg }).then(({ playerTokens }) => ({
        ok: true as const,
        roomId: id,
        playerTokens,
      }));
    })
    .catch((err: unknown) => ({
      ok: false as const,
      message: err instanceof Error ? err.message : String(err),
    }));

  void Promise.all([fadeDone, matchResult]).then(([, result]) => {
    if (lifetime.aborted) {
      return;
    }
    if (!result.ok) {
      scene.cameras.main.fadeIn(FADE_MS);
      errorPanel.show(`Failed to create match: ${result.message}`);
      setTransitioning(false);
      return;
    }
    scene.scene.start('MatchScene', {
      roomId: result.roomId,
      playerTokens: result.playerTokens,
    } satisfies MatchSceneData);
  });
}
