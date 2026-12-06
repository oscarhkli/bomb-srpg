import { expect } from '@playwright/test';
import { test } from './fixtures';
import {
  buttonVisible,
  clickAllowedTile,
  clickMoveButton,
  clickSkillButton,
  clickText,
  clickUnit,
  roomId,
  matchState,
  waitForInput,
  waitForText,
} from './canvas';
import { enterTwoPlayerMatch } from './flows';
import { BUTTON_LABEL_PRAY, MATCH_SUMMARY_BUTTON_LABEL } from '../src/constants';

const zoomLevels = [
  { name: 'NO_ZOOM', viewport: { width: 1280, height: 720 }, zoom: 1 },
  { name: 'ZOOM_2X', viewport: { width: 1920, height: 1080 }, zoom: 2 },
];

for (const { name, viewport, zoom } of zoomLevels) {
  test(`clicks land on the summary button, units, panel buttons and tiles at ${name}`, async ({
    page,
    request,
  }) => {
    await page.setViewportSize(viewport);
    await enterTwoPlayerMatch(page, { archetype: 'Cleric' });
    await waitForInput(page);
    await expect.poll(() => page.evaluate(() => window.__game?.scale.zoom)).toBe(zoom);

    await clickText(page, MATCH_SUMMARY_BUTTON_LABEL);
    await waitForText(page, 'Surrender');
    await clickText(page, 'Back');

    const { units } = await matchState(request, await roomId(page));
    const cleric = units.find(u => u.team === 1 && u.type === 'Cleric');
    const king = units.find(u => u.team === 1 && u.type === 'King');
    if (!cleric || !king) {
      throw new Error('team 1 has no Cleric or no King');
    }
    await clickUnit(page, cleric.id);
    await clickSkillButton(page);
    await expect.poll(() => buttonVisible(page, BUTTON_LABEL_PRAY)).toBe(true);

    await clickUnit(page, king.id);
    await clickMoveButton(page);
    await clickAllowedTile(page, 0);
    await waitForText(page, 'Confirm?');
  });
}
