import Phaser from 'phaser';
import MatchScene from './scenes/MatchScene';
import MatchSettingsScene from './scenes/MatchSettingsScene';
import TitleScene from './scenes/TitleScene';
import { computeZoom } from './scale';

export function startGame(
  webglRequired: Pick<HTMLElement, 'hidden'> | null,
  create: (config: Phaser.Types.Core.GameConfig) => Phaser.Game
): void {
  let game: Phaser.Game;
  try {
    game = create({
      type: Phaser.WEBGL,
      width: 640,
      height: 360,
      parent: 'app',
      pixelArt: true,
      scale: {
        mode: Phaser.Scale.NONE,
        zoom: computeZoom(window.innerWidth, window.innerHeight),
        autoCenter: Phaser.Scale.CENTER_BOTH,
      },
      scene: [TitleScene, MatchSettingsScene, MatchScene],
    });
  } catch (error) {
    if (webglRequired) {
      webglRequired.hidden = false;
    }
    console.error('Bomb Tactics could not start WebGL:', error);
    return;
  }

  if (import.meta.env.VITE_E2E !== undefined && import.meta.env.VITE_E2E !== '') {
    window.__game = game;
  }

  function handleResize() {
    const zoom = computeZoom(window.innerWidth, window.innerHeight);
    if (zoom !== game.scale.zoom) {
      game.scale.setZoom(zoom);
    }
  }

  window.addEventListener('resize', handleResize);
  game.events.once(Phaser.Core.Events.DESTROY, () => {
    window.removeEventListener('resize', handleResize);
  });
}
