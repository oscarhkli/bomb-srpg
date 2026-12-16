import Phaser from 'phaser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startGame } from './boot';
import { computeZoom } from './scale';

function createFakeGame() {
  const destroyListeners: (() => void)[] = [];
  return {
    events: {
      once: vi.fn((_event: string, listener: () => void) => {
        destroyListeners.push(listener);
      }),
    },
    scale: { zoom: 99, setZoom: vi.fn() },
    destroy: () => {
      destroyListeners.forEach(listener => {
        listener();
      });
    },
  };
}

describe('startGame', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    delete window.__game;
    vi.restoreAllMocks();
  });

  it('creates the game with the WebGL renderer', () => {
    const webglRequired = { hidden: true };
    const game = createFakeGame();
    const create = vi.fn(() => game as unknown as Phaser.Game);

    startGame(webglRequired, create);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ type: Phaser.WEBGL }));
    expect(webglRequired.hidden).toBe(true);

    vi.stubGlobal('innerWidth', 1920);
    vi.stubGlobal('innerHeight', 1080);
    window.dispatchEvent(new Event('resize'));
    expect(game.scale.setZoom).toHaveBeenCalledWith(
      computeZoom(window.innerWidth, window.innerHeight)
    );
    game.destroy();
    window.dispatchEvent(new Event('resize'));
    expect(game.scale.setZoom).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['1', true],
    ['', false],
    [undefined, false],
  ])('with VITE_E2E=%j, exposes the game on window: %s', (value, exposed) => {
    vi.stubEnv('VITE_E2E', value);
    const game = createFakeGame();

    startGame({ hidden: true }, () => game as unknown as Phaser.Game);

    expect(window.__game !== undefined).toBe(exposed);
    game.destroy();
  });

  it('shows the WebGL message when the game cannot start', () => {
    const webglRequired = { hidden: true };
    const error = new Error('WebGL unsupported');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const addEventListener = vi.spyOn(window, 'addEventListener');

    expect(() => {
      startGame(webglRequired, () => {
        throw error;
      });
    }).not.toThrow();

    expect(webglRequired.hidden).toBe(false);
    expect(consoleError).toHaveBeenCalledWith(expect.any(String), error);
    expect(addEventListener).not.toHaveBeenCalledWith('resize', expect.anything());
  });
});
