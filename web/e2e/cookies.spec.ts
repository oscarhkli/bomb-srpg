import { expect, type BrowserContext, type Page } from '@playwright/test';
import { test } from './fixtures';
import {
  clickConfirmYes,
  clickText,
  matchState,
  roomId,
  waitForInput,
  waitForText,
} from './canvas';
import { endTurn, enterTwoPlayerMatch, startTwoPlayerMatch } from './flows';
import { MATCH_SUMMARY_BUTTON_LABEL } from '../src/constants';

const TOKEN_COOKIE = /^team[12]-token$/;

async function recordMatchResponses(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const recorded: string[] = [];
    (window as unknown as { matchBodies: string[] }).matchBodies = recorded;
    const original = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const response = await original(...args);
      const [input, init] = args;
      const method = input instanceof Request ? input.method : init?.method;
      const url = new URL(
        input instanceof Request ? input.url : input.toString(),
        window.location.href
      );
      if (method === 'POST' && /\/(match|rematch)$/.test(url.pathname)) {
        recorded.push(await response.clone().text());
      }
      return response;
    };
  });
}

function recordedBodies(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { matchBodies: string[] }).matchBodies);
}

async function tokenCookies(context: BrowserContext) {
  return (await context.cookies()).filter(cookie => TOKEN_COOKIE.test(cookie.name));
}

function sessionCookiesOf(room: string) {
  return ['team1-token', 'team2-token'].map(name =>
    expect.objectContaining({
      name,
      httpOnly: true,
      sameSite: 'Strict',
      expires: -1,
      path: `/api/match-rooms/${room}`,
    })
  );
}

async function surrenderAndRematch(page: Page): Promise<void> {
  await clickText(page, MATCH_SUMMARY_BUTTON_LABEL);
  await clickText(page, 'Surrender');
  await clickConfirmYes(page);
  await waitForText(page, 'Player 2!');
  await clickText(page, 'Rematch');
  await waitForInput(page);
}

test('the token cookies are HttpOnly session cookies scoped to the room, and no response body holds a token', async ({
  page,
  context,
}) => {
  await recordMatchResponses(page);
  await startTwoPlayerMatch(page);
  const room = await roomId(page);

  const cookies = await tokenCookies(context);
  expect(cookies).toHaveLength(2);
  expect(cookies).toEqual(expect.arrayContaining(sessionCookiesOf(room)));
  const bodies = await recordedBodies(page);
  expect(bodies.length).toBeGreaterThan(0);
  for (const { value } of cookies) {
    expect(value).not.toBe('');
    expect(bodies.join('\n')).not.toContain(value);
  }
});

test('returning to settings after a surrender expires the token cookies', async ({
  page,
  context,
}) => {
  await startTwoPlayerMatch(page);
  expect(await tokenCookies(context)).toHaveLength(2);

  await clickText(page, MATCH_SUMMARY_BUTTON_LABEL);
  await clickText(page, 'Surrender');
  await clickConfirmYes(page);
  await waitForText(page, 'Player 2!');
  await clickText(page, 'Return to Match Settings');

  await expect.poll(async () => tokenCookies(context)).toHaveLength(0);
});

test('two rooms open in two tabs keep their own cookies and both stay playable', async ({
  context,
  request,
}) => {
  const first = await context.newPage();
  await enterTwoPlayerMatch(first);
  await waitForInput(first);
  const firstRoom = await roomId(first);
  const second = await context.newPage();
  await enterTwoPlayerMatch(second);
  await waitForInput(second);
  const secondRoom = await roomId(second);

  const cookies = await tokenCookies(context);
  expect(cookies).toHaveLength(4);
  expect(new Set(cookies.map(cookie => cookie.path))).toEqual(
    new Set([`/api/match-rooms/${firstRoom}`, `/api/match-rooms/${secondRoom}`])
  );

  await first.bringToFront();
  await endTurn(first);
  await second.bringToFront();
  await endTurn(second);

  for (const room of [firstRoom, secondRoom]) {
    await expect.poll(async () => matchState(request, room)).toMatchObject({ activeTeam: 2 });
  }
});

test('a rematch keeps the token cookies and the match stays playable', async ({
  page,
  context,
  request,
}) => {
  await recordMatchResponses(page);
  await startTwoPlayerMatch(page);
  const room = await roomId(page);

  await surrenderAndRematch(page);
  await endTurn(page);

  const cookies = await tokenCookies(context);
  expect(cookies).toEqual(expect.arrayContaining(sessionCookiesOf(room)));
  await expect.poll(async () => matchState(request, room)).toMatchObject({ activeTeam: 2 });
  const bodies = (await recordedBodies(page)).join('\n');
  for (const { value } of cookies) {
    expect(bodies).not.toContain(value);
  }
});
