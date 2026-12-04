import type Phaser from 'phaser';

export function sceneLifetime(scene: Phaser.Scene): AbortSignal {
  const controller = new AbortController();
  scene.events.once('shutdown', () => controller.abort());
  return controller.signal;
}

/** Phaser drops pending timers and camera effects on scene shutdown, so their callbacks never fire; this also resolves on abort. */
export function settledOrShutdown(
  lifetime: AbortSignal,
  start: (done: () => void) => void
): Promise<void> {
  return new Promise<void>(resolve => {
    if (lifetime.aborted) {
      resolve();
      return;
    }
    const done = (): void => {
      lifetime.removeEventListener('abort', done);
      resolve();
    };
    lifetime.addEventListener('abort', done);
    start(done);
  });
}
