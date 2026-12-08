import { expect } from '@playwright/test';
import { test } from './fixtures';

const MESSAGE = 'Bomb Tactics needs WebGL. Turn on hardware acceleration or try another browser.';

test('a browser without WebGL sees the WebGL message instead of the game', async ({ page }) => {
  await page.addInitScript(() => {
    const proto = HTMLCanvasElement.prototype;
    const original = Object.getOwnPropertyDescriptor(proto, 'getContext')?.value as (
      this: HTMLCanvasElement,
      ...args: unknown[]
    ) => unknown;
    Object.defineProperty(proto, 'getContext', {
      value(this: HTMLCanvasElement, id: string, ...rest: unknown[]) {
        return id.includes('webgl') ? null : original.call(this, id, ...rest);
      },
    });
  });
  await page.goto('/');

  await expect(page.getByText(MESSAGE)).toBeVisible();
  await expect(page.locator('canvas')).toHaveCount(0);

  await page.setViewportSize({ width: 360, height: 640 });
  const onTop = await page.evaluate(() =>
    document
      .getElementById('webgl-required')
      ?.contains(document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2))
  );
  expect(onTop).toBe(true);
});
