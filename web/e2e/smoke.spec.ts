import { expect } from '@playwright/test';
import { test } from './fixtures';
import { waitForText } from './canvas';
import { openTitle, startTwoPlayerMatch } from './flows';

test('two-player local match reaches the board', async ({ page }) => {
  await startTwoPlayerMatch(page);
  await waitForText(page, 'Turn');
  await expect(page.locator('#webgl-required')).toBeHidden();
});

test('the page refuses a string assigned to innerHTML', async ({ page, cspViolations }) => {
  await openTitle(page);
  const outcome = await page.evaluate(() => {
    try {
      document.createElement('div').innerHTML = '<img src=x>';
      return 'accepted';
    } catch (error) {
      return error instanceof Error ? error.name : 'unknown';
    }
  });
  expect(outcome).toBe('TypeError');
  await expect.poll(() => cspViolations.length).toBe(1);
  cspViolations.length = 0;
});
