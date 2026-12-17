import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mockScene } from '../test/setup';
import {
  allGraphics,
  allTexts,
  firstGraphics,
  graphicsAt,
  pointerDownOf,
  tweenConfigAt,
} from '../test/sceneHelpers';
import {
  TEAM_COLORS,
  TEAM_COLOR_FALLBACK,
  VICTORY_BUTTON_DELAY_MS,
  DEPTH_VICTORY_CUTSCENE,
  TURN_BANNER_HEIGHT,
} from '../constants';
import VictoryCutscene from './VictoryCutscene';

beforeEach(() => {
  vi.clearAllMocks();
});

function completeFadeIn(): void {
  const fadeInCall = tweenConfigAt(0) as { onComplete?: () => void };
  fadeInCall.onComplete?.();
}

function completeFadeInAndButtonDelay(): void {
  completeFadeIn();
  const delayedCall = mockScene.time.delayedCall.mock.calls.find(
    c => c[0] === VICTORY_BUTTON_DELAY_MS
  );
  (delayedCall?.[1] as () => void)();
}

describe('VictoryCutscene', () => {
  it('fills the 640x360 camera viewport exactly', () => {
    const cutscene = new VictoryCutscene(mockScene as never);

    cutscene.play(1, 'Return to Match Settings', { onRematch: vi.fn(), onReturnClicked: vi.fn() });

    expect(firstGraphics().fillRect).toHaveBeenCalledWith(0, 0, 640, 360);
  });

  it.each([
    [1, TEAM_COLORS[1]],
    [2, TEAM_COLORS[2]],
  ])('fills the banner with TEAM_COLORS[%i] for a non-draw result', (winnerTeamId, color) => {
    const cutscene = new VictoryCutscene(mockScene as never);

    cutscene.play(winnerTeamId, 'Return to Match Settings', {
      onRematch: vi.fn(),
      onReturnClicked: vi.fn(),
    });

    expect(graphicsAt(1).fillStyle).toHaveBeenCalledWith(color);
  });

  it('fills the banner with TEAM_COLOR_FALLBACK and shows "Draw Game" for winnerTeamId -1', () => {
    const cutscene = new VictoryCutscene(mockScene as never);

    cutscene.play(-1, 'Return to Match Settings', { onRematch: vi.fn(), onReturnClicked: vi.fn() });

    expect(graphicsAt(1).fillStyle).toHaveBeenCalledWith(TEAM_COLOR_FALLBACK);
    expect(mockScene.add.text).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      'Draw Game',
      expect.objectContaining({ fontSize: '48px' })
    );
  });

  it('renders "Winner..." shifted 5% left of center and "Player {X}!" fully centered, for a non-draw result', () => {
    const cutscene = new VictoryCutscene(mockScene as never);

    cutscene.play(2, 'Return to Match Settings', { onRematch: vi.fn(), onReturnClicked: vi.fn() });

    expect(mockScene.add.text).toHaveBeenCalledWith(
      288,
      expect.any(Number),
      'Winner...',
      expect.objectContaining({ fontSize: '36px' })
    );
    expect(mockScene.add.text).toHaveBeenCalledWith(
      320,
      expect.any(Number),
      'Player 2!',
      expect.objectContaining({ fontSize: '48px' })
    );
    for (const text of allTexts()) {
      expect(text.setOrigin).toHaveBeenCalledWith(0.5);
    }
  });

  it('covers the full canvas with a dim scrim pinned to the camera at DEPTH_VICTORY_CUTSCENE', () => {
    const cutscene = new VictoryCutscene(mockScene as never);

    cutscene.play(1, 'Return to Match Settings', { onRematch: vi.fn(), onReturnClicked: vi.fn() });

    const scrim = firstGraphics();
    expect(scrim.fillRect).toHaveBeenCalledWith(0, 0, 640, 360);
    expect(scrim.setScrollFactor).toHaveBeenCalledWith(0);
    expect(scrim.setDepth).toHaveBeenCalledWith(DEPTH_VICTORY_CUTSCENE);
  });

  it('fills a centered, full-width banner pinned to the camera at DEPTH_VICTORY_CUTSCENE', () => {
    const cutscene = new VictoryCutscene(mockScene as never);

    cutscene.play(1, 'Return to Match Settings', { onRematch: vi.fn(), onReturnClicked: vi.fn() });

    const banner = graphicsAt(1);
    expect(banner.fillRect).toHaveBeenCalledWith(
      0,
      180 - TURN_BANNER_HEIGHT / 2,
      640,
      TURN_BANNER_HEIGHT
    );
    expect(banner.setScrollFactor).toHaveBeenCalledWith(0);
    expect(banner.setDepth).toHaveBeenCalledWith(DEPTH_VICTORY_CUTSCENE);
  });

  it('does not render the Rematch/Return buttons before the fade-in and 2s delay complete', () => {
    const cutscene = new VictoryCutscene(mockScene as never);

    cutscene.play(1, 'Return to Match Settings', { onRematch: vi.fn(), onReturnClicked: vi.fn() });

    expect(mockScene.add.text).not.toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      'Rematch',
      expect.objectContaining({})
    );
  });

  it('renders Rematch and Return to Match Settings buttons 2s after the fade-in completes', () => {
    const cutscene = new VictoryCutscene(mockScene as never);

    cutscene.play(1, 'Return to Match Settings', { onRematch: vi.fn(), onReturnClicked: vi.fn() });
    completeFadeInAndButtonDelay();

    expect(mockScene.add.text).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      'Rematch',
      expect.objectContaining({})
    );
    expect(mockScene.add.text).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      'Return to Match Settings',
      expect.objectContaining({})
    );
  });

  it('renders the caller-provided returnLabel instead of a hardcoded string', () => {
    const cutscene = new VictoryCutscene(mockScene as never);

    cutscene.play(1, 'Return to Title', { onRematch: vi.fn(), onReturnClicked: vi.fn() });
    completeFadeInAndButtonDelay();

    expect(mockScene.add.text).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      'Return to Title',
      expect.objectContaining({})
    );
  });

  it('invokes onRematch when the Rematch button is clicked', () => {
    const onRematch = vi.fn();
    const cutscene = new VictoryCutscene(mockScene as never);

    cutscene.play(1, 'Return to Match Settings', { onRematch, onReturnClicked: vi.fn() });
    completeFadeInAndButtonDelay();

    const rematchButtonGraphics = graphicsAt(2);
    pointerDownOf(rematchButtonGraphics)();

    expect(onRematch).toHaveBeenCalledOnce();
  });

  it('invokes onReturnClicked when the Return to Match Settings button is clicked', () => {
    const onReturnClicked = vi.fn();
    const cutscene = new VictoryCutscene(mockScene as never);

    cutscene.play(1, 'Return to Match Settings', { onRematch: vi.fn(), onReturnClicked });
    completeFadeInAndButtonDelay();

    const returnButtonGraphics = graphicsAt(3);
    pointerDownOf(returnButtonGraphics)();

    expect(onReturnClicked).toHaveBeenCalledOnce();
  });

  it('never fades the banner back out or destroys any object on its own', () => {
    const cutscene = new VictoryCutscene(mockScene as never);

    cutscene.play(1, 'Return to Match Settings', { onRematch: vi.fn(), onReturnClicked: vi.fn() });
    completeFadeInAndButtonDelay();

    expect(mockScene.tweens.add).toHaveBeenCalledTimes(1);
    for (const g of allGraphics()) {
      expect(g.destroy).not.toHaveBeenCalled();
    }
  });
});
