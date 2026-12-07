import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mockScene } from '../test/setup';
import { fireShutdown, flush } from '../test/sceneHelpers';
import { sceneLifetime, settledOrShutdown } from './sceneLifetime';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('sceneLifetime', () => {
  it('is live until the scene shuts down', () => {
    const lifetime = sceneLifetime(mockScene as never);
    expect(lifetime.aborted).toBe(false);

    fireShutdown();

    expect(lifetime.aborted).toBe(true);
  });

  it('gives a second visit a live signal while the first stays aborted', () => {
    const first = sceneLifetime(mockScene as never);
    fireShutdown();

    const second = sceneLifetime(mockScene as never);

    expect(first.aborted).toBe(true);
    expect(second.aborted).toBe(false);
  });
});

describe('settledOrShutdown', () => {
  async function settledAfter(trigger: (done: () => void, abort: () => void) => void) {
    const controller = new AbortController();
    let done: () => void = () => undefined;
    let settled = false;
    void settledOrShutdown(controller.signal, d => {
      done = d;
    }).then(() => {
      settled = true;
    });
    await flush();
    expect(settled).toBe(false);

    trigger(done, () => controller.abort());
    await flush();
    return settled;
  }

  it('resolves when done is called', async () => {
    expect(await settledAfter(done => done())).toBe(true);
  });

  it('resolves when the lifetime aborts, because Phaser drops pending timers and camera effects on shutdown', async () => {
    expect(await settledAfter((_done, abort) => abort())).toBe(true);
  });

  it('resolves without calling start when the lifetime is already aborted', async () => {
    const start = vi.fn();

    await settledOrShutdown(AbortSignal.abort(), start);

    expect(start).not.toHaveBeenCalled();
  });
});
