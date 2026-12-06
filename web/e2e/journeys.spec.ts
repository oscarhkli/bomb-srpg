import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';
import {
  buttonLook,
  allowedTileCount,
  bombCountdownLabel,
  buttonVisible,
  clickAllowedTile,
  clickAllowedTileAt,
  clickAllowedTileNextTo,
  clickBombButton,
  clickConfirmNo,
  clickConfirmYes,
  clickMoveButton,
  clickPrayButton,
  clickSkillButton,
  clickUnit,
  clickText,
  matchState,
  matchStatus,
  pixelScale,
  roomId,
  teamUnit,
  textVisible,
  unitCenter,
  unitTextureKey,
  waitForInput,
  waitForText,
} from './canvas';
import { endTurn, enterTwoPlayerMatch, startStoryMatch, startTwoPlayerMatch } from './flows';
import {
  BUTTON_LABEL_BOMB,
  BUTTON_LABEL_BOMB_BW,
  BUTTON_LABEL_MOVE,
  BUTTON_LABEL_MOVE_BW,
  BUTTON_LABEL_PRAY,
  BUTTON_TEXTURE_NEUTRAL,
  BUTTON_TEXTURE_NEUTRAL_BW,
  MATCH_SUMMARY_BUTTON_LABEL,
  PRAY_FLASH_MS,
  TILE_SIZE,
} from '../src/constants';

test('a queued move is accepted and ending the turn passes play to the other player', async ({
  page,
  request,
}) => {
  await startTwoPlayerMatch(page);
  const room = await roomId(page);
  const unit = await teamUnit(request, room, 1);

  const from = await unitCenter(page, unit.id);
  await clickUnit(page, unit.id);
  await clickMoveButton(page);
  const to = await clickAllowedTile(page, 0);
  await clickConfirmYes(page);

  const tilePx = (await pixelScale(page)) * TILE_SIZE;
  const target = {
    x: unit.position.x + Math.round((to.x - from.x) / tilePx),
    y: unit.position.y + Math.round((to.y - from.y) / tilePx),
  };
  await expect
    .poll(async () => (await matchState(request, room)).units.find(u => u.id === unit.id))
    .toMatchObject({ position: target, hasMoved: true });

  await waitForInput(page);
  await expect
    .poll(async () => {
      const at = await unitCenter(page, unit.id);
      return Math.hypot(at.x - to.x, at.y - to.y);
    })
    .toBeLessThan(tilePx / 4);
  await clickUnit(page, unit.id);
  expect(await buttonLook(page, BUTTON_LABEL_MOVE_BW)).toEqual({
    textures: [BUTTON_TEXTURE_NEUTRAL_BW, BUTTON_LABEL_MOVE_BW],
    inputEnabled: false,
  });
  expect(await buttonLook(page, BUTTON_LABEL_BOMB)).toEqual({
    textures: [BUTTON_TEXTURE_NEUTRAL, BUTTON_LABEL_BOMB],
    inputEnabled: true,
  });

  await clickText(page, MATCH_SUMMARY_BUTTON_LABEL);
  await clickText(page, 'End this turn');
  await clickConfirmYes(page);
  await expect
    .poll(async () => matchState(request, room))
    .toMatchObject({ turn: 2, activeTeam: 2 });

  const after = await matchState(request, room);
  expect(after.units.find(u => u.id === unit.id)?.position).toEqual(target);

  await waitForInput(page);
  const opponent = await teamUnit(request, room, 2);
  await clickUnit(page, opponent.id);
  await clickBombButton(page);
  await clickAllowedTile(page, 0);
  await clickConfirmYes(page);
  await expect.poll(async () => (await matchState(request, room)).bombs).toHaveLength(1);
  await waitForInput(page);
  await clickUnit(page, opponent.id);
  expect(await buttonLook(page, BUTTON_LABEL_BOMB_BW)).toEqual({
    textures: [BUTTON_TEXTURE_NEUTRAL_BW, BUTTON_LABEL_BOMB_BW],
    inputEnabled: false,
  });
});

test('surrendering ends the match and returning to settings deletes it', async ({
  page,
  request,
}) => {
  await startTwoPlayerMatch(page);
  const room = await roomId(page);

  await clickText(page, MATCH_SUMMARY_BUTTON_LABEL);
  await clickText(page, 'Surrender');
  await clickConfirmYes(page);
  await waitForText(page, 'Player 2!');

  await clickText(page, 'Return to Match Settings');
  await expect.poll(() => matchStatus(request, room)).toBe(404);
});

test('a VS CPU match plays the CPU turn and hands control back to the player', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  await startStoryMatch(page);
  const room = await roomId(page);

  await clickText(page, MATCH_SUMMARY_BUTTON_LABEL);
  await clickText(page, 'End this turn');
  await clickConfirmYes(page);
  await expect
    .poll(async () => matchState(request, room), { timeout: 60_000 })
    .toMatchObject({ turn: 3, activeTeam: 1 });

  await waitForInput(page);
});

test("a hot-seat match ends without surrender when a King's bomb goes off", async ({
  page,
  request,
}) => {
  test.setTimeout(80_000);
  await startTwoPlayerMatch(page);
  const room = await roomId(page);
  const state = await matchState(request, room);
  expect(state.inSuddenDeath).toBe(false);
  const king = state.units.find(u => u.team === 1 && u.type === 'King');
  if (!king) {
    throw new Error('team 1 has no King');
  }

  await clickUnit(page, king.id);
  await clickBombButton(page);
  await clickAllowedTileNextTo(page, king.id);
  await clickConfirmYes(page);
  await expect.poll(async () => (await matchState(request, room)).bombs).toHaveLength(1);
  const [placed] = (await matchState(request, room)).bombs;
  if (!placed) {
    throw new Error('the King bomb was not placed');
  }

  for (let turn = 1; turn < placed.countdown; turn++) {
    await endTurn(page);
    await expect
      .poll(async () => matchState(request, room))
      .toMatchObject({ turn: turn + 1, activeTeam: turn % 2 === 0 ? 1 : 2 });
    await waitForInput(page);
  }

  const beforeBlast = await matchState(request, room);
  expect(beforeBlast.inSuddenDeath).toBe(false);
  expect(beforeBlast.bombs).toMatchObject([{ countdown: 1 }]);
  expect(beforeBlast.units.find(u => u.id === king.id)?.hp).toBeGreaterThan(0);

  await endTurn(page);
  await waitForText(page, 'Player 2!', 30_000);

  const after = await matchState(request, room);
  expect(after.turn).toBe(5);
  expect(after.units.find(u => u.id === king.id)?.hp).toBe(0);
  expect(after.units.find(u => u.team === 2 && u.type === 'King')?.hp).toBeGreaterThan(0);
});

const CONFIG_URL = '**/api/match-rooms/*/match/config';

async function waitForTurnBannerToLeave(page: Page): Promise<void> {
  await waitForText(page, "Player 1's Turn");
  await expect.poll(() => textVisible(page, "Player 1's Turn")).toBe(false);
}

test('a unit click is ignored until the match config arrives', async ({ page, request }) => {
  let release: () => void = () => undefined;
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  await page.route(CONFIG_URL, async route => {
    await held;
    await route.continue();
  });

  await enterTwoPlayerMatch(page);
  await waitForTurnBannerToLeave(page);
  const unit = await teamUnit(request, await roomId(page), 1);

  await clickUnit(page, unit.id);
  expect(await buttonVisible(page, BUTTON_LABEL_MOVE)).toBe(false);

  release();
  await waitForInput(page);
  await clickUnit(page, unit.id);
  await expect.poll(() => buttonVisible(page, BUTTON_LABEL_MOVE)).toBe(true);
});

test('a failed match config request leaves unit clicks locked', async ({ page, request }) => {
  await page.route(CONFIG_URL, route => route.fulfill({ status: 500 }));

  await enterTwoPlayerMatch(page);
  await waitForText(page, 'Failed to load match config');
  await waitForTurnBannerToLeave(page);
  const unit = await teamUnit(request, await roomId(page), 1);

  await clickUnit(page, unit.id);
  expect(await buttonVisible(page, BUTTON_LABEL_MOVE)).toBe(false);
});

test('both players can field a Cleric, which moves and places a bomb', async ({
  page,
  request,
}) => {
  await enterTwoPlayerMatch(page, { archetype: 'Cleric' });
  await waitForInput(page);
  const room = await roomId(page);
  const clerics = (await matchState(request, room)).units.filter(u => u.type === 'Cleric');
  const cleric = clerics.find(u => u.team === 1);
  const opponent = clerics.find(u => u.team === 2);
  if (!cleric || !opponent) {
    throw new Error(`a team has no Cleric in room ${room}`);
  }
  const clericNow = async () =>
    (await matchState(request, room)).units.find(u => u.id === cleric.id);

  await expect.poll(() => unitTextureKey(page, cleric.id)).toBe('unit_cleric_blue');
  await expect.poll(() => unitTextureKey(page, opponent.id)).toBe('unit_cleric_red');

  await clickUnit(page, cleric.id);
  await clickMoveButton(page);
  const to = await clickAllowedTile(page, 0);
  await clickConfirmYes(page);
  await expect.poll(clericNow).toMatchObject({ hasMoved: true });

  await waitForInput(page);
  const tilePx = (await pixelScale(page)) * TILE_SIZE;
  await expect
    .poll(async () => {
      const at = await unitCenter(page, cleric.id);
      return Math.hypot(at.x - to.x, at.y - to.y);
    })
    .toBeLessThan(tilePx / 4);
  await clickUnit(page, cleric.id);
  await clickBombButton(page);
  await clickAllowedTile(page, 0);
  await clickConfirmYes(page);
  await expect.poll(async () => (await matchState(request, room)).bombs).toHaveLength(1);
  expect((await matchState(request, room)).bombs[0]?.ownerId).toBe(cleric.id);
  expect((await clericNow())?.position).not.toEqual(cleric.position);
});

test("a Cleric prays and a bomb's countdown goes up", async ({ page, request }) => {
  await enterTwoPlayerMatch(page, { archetype: 'Cleric' });
  await waitForInput(page);
  const room = await roomId(page);
  const { units } = await matchState(request, room);
  const king = units.find(u => u.team === 1 && u.type === 'King');
  const cleric = units.find(u => u.team === 1 && u.type === 'Cleric');
  if (!king || !cleric) {
    throw new Error(`team 1 has no King or no Cleric in room ${room}`);
  }

  await clickUnit(page, king.id);
  await clickBombButton(page);
  await clickAllowedTileAt(page, king.id, { dx: 1, dy: 0 });
  await clickConfirmYes(page);
  await expect
    .poll(async () => (await matchState(request, room)).bombs)
    .toMatchObject([{ countdown: 5 }]);
  const [bomb] = (await matchState(request, room)).bombs;
  if (!bomb) {
    throw new Error('the King bomb was not placed');
  }

  await waitForInput(page);
  const prayRequests: string[] = [];
  page.on('request', sent => {
    if (sent.url().includes('turnCmdType=pray')) {
      prayRequests.push(sent.url());
    }
  });
  await clickUnit(page, cleric.id);
  await clickSkillButton(page);
  await expect.poll(() => buttonVisible(page, BUTTON_LABEL_PRAY)).toBe(true);
  expect(prayRequests).toEqual([]);

  await clickPrayButton(page);
  await expect.poll(() => allowedTileCount(page)).toBe(1);
  await clickAllowedTile(page, 0);
  await clickConfirmYes(page);

  await expect
    .poll(async () => (await matchState(request, room)).bombs)
    .toMatchObject([{ countdown: 6 }]);
  await expect
    .poll(() => bombCountdownLabel(page, bomb.id), { timeout: PRAY_FLASH_MS + 5_000 })
    .toBe('6');
  await waitForInput(page);
});

test('an open confirm dialog takes every tap until it is answered', async ({ page, request }) => {
  await startTwoPlayerMatch(page);
  const unit = await teamUnit(request, await roomId(page), 1);

  await clickUnit(page, unit.id);
  await clickMoveButton(page);
  await clickAllowedTile(page, 0);
  await waitForText(page, 'Confirm?');
  await clickText(page, MATCH_SUMMARY_BUTTON_LABEL);
  expect(await textVisible(page, 'Confirm?')).toBe(true);
  expect(await textVisible(page, 'Surrender')).toBe(false);

  await clickConfirmNo(page);
  await clickText(page, MATCH_SUMMARY_BUTTON_LABEL);
  await waitForText(page, 'Surrender');
});
