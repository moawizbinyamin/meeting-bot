import { Page } from 'puppeteer';
import { Logger } from 'winston';
import { handleMeetDeviceIssues } from './meetDeviceHandlers';

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const sanitizeFileName = (name: string) =>
  name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-');

export async function clickByTexts(
  page: Page,
  texts: string[],
  logger: Logger
): Promise<boolean> {
  for (const text of texts) {
    const clicked = await page.evaluate((label) => {
      const nodes = Array.from(document.querySelectorAll('button, [role="button"], a'));
      const match = nodes.find((el) => {
        const t = (el.textContent || '').trim().toLowerCase();
        return t.includes(label.toLowerCase());
      });
      if (match && (match as HTMLElement).offsetParent !== null) {
        (match as HTMLElement).click();
        return true;
      }
      return false;
    }, text);
    if (clicked) {
      logger.info(`Clicked "${text}"`);
      await sleep(400);
      return true;
    }
  }
  return false;
}

export async function clickJoinMeeting(page: Page, logger: Logger): Promise<boolean> {
  const textButtons = [
    'Ask to join',
    'Join now',
    'Join anyway',
    'Join meeting',
    'Switch here',
  ];
  if (await clickByTexts(page, textButtons, logger)) return true;

  const clicked = await page.evaluate(() => {
    const selectors = [
      'button[jsname="Qx7uuf"]',
      'span[jsname="V67aGc"]',
      '[data-idom-class="NPEfkd"]',
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      const btn = el?.closest('button') ?? el;
      if (btn && (btn as HTMLElement).offsetParent !== null) {
        (btn as HTMLElement).click();
        return sel;
      }
    }
    return null;
  });
  if (clicked) {
    logger.info('Clicked join via Google Meet selector', { clicked });
    await sleep(400);
    return true;
  }

  const visible = await page.evaluate(() =>
    Array.from(document.querySelectorAll('button,[role="button"]'))
      .filter((b) => (b as HTMLElement).offsetParent !== null)
      .map((b) => (b.textContent || '').trim())
      .filter(Boolean)
      .slice(0, 12)
  );
  logger.warn('Join button not found. Visible buttons:', { visible });
  return false;
}

const GUEST_NAME_READY_MS = 3000;
const GUEST_NAME_TYPE_MS = 3000;

export async function tryFillGuestName(
  page: Page,
  name: string,
  logger: Logger
): Promise<void> {
  const selectors = [
    'input[aria-label="Your name"]',
    'input[placeholder*="name"]',
  ];
  for (const sel of selectors) {
    try {
      await page.waitForSelector(sel, { visible: true, timeout: 8000 });
      await page.click(sel, { clickCount: 3 });
      await sleep(GUEST_NAME_READY_MS);
      const charDelay = Math.max(80, Math.floor(GUEST_NAME_TYPE_MS / Math.max(name.length, 1)));
      await page.type(sel, name, { delay: charDelay });
      logger.info('Filled guest name', { selector: sel, charDelayMs: charDelay });
      return;
    } catch {
      await handleMeetDeviceIssues(page, logger);
    }
  }
  logger.info('No guest name field — using signed-in Google account or direct join');
}

export async function waitUntilInMeeting(
  page: Page,
  logger: Logger,
  timeoutMs: number
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (page.isClosed()) {
      throw new Error('Browser closed while waiting to join the meeting');
    }
    await handleMeetDeviceIssues(page, logger);
    const inCall = await page.$('button[aria-label="Leave call"]').catch(() => null);
    if (inCall) return;
    await sleep(3000);
  }
  throw new Error('Timed out waiting to be admitted — admit the bot in Google Meet');
}

/** Poll until the call ends, host ends the meeting, or max duration is reached */
export async function waitUntilMeetingEnds(
  page: Page,
  logger: Logger,
  maxMs: number
): Promise<'ended' | 'max_duration'> {
  const deadline = Date.now() + maxMs;
  let absentLeaveButtonChecks = 0;
  const absentChecksRequired = 2;

  while (Date.now() < deadline) {
    if (page.isClosed()) {
      logger.info('Browser closed — treating meeting as ended');
      return 'ended';
    }

    const state = await page
      .evaluate(() => {
        const body = document.body?.innerText?.toLowerCase() ?? '';
        const leaveBtn = document.querySelector('button[aria-label="Leave call"]');
        const inCall =
          !!leaveBtn && (leaveBtn as HTMLElement).offsetParent !== null;
        const endedPhrases = [
          'you left the meeting',
          "you've been removed from the meeting",
          'the meeting has ended',
          'return to home screen',
          'meeting ended',
          'no one else is here',
          'you are no longer in the meeting',
        ];
        const endedByText = endedPhrases.some((p) => body.includes(p));
        const onMeet = window.location.href.includes('meet.google.com');
        return { inCall, endedByText, onMeet };
      })
      .catch(() => ({ inCall: false, endedByText: true, onMeet: false }));

    if (state.endedByText || !state.onMeet) {
      logger.info('Meeting ended (message or left Meet URL)');
      return 'ended';
    }

    if (!state.inCall) {
      absentLeaveButtonChecks += 1;
      if (absentLeaveButtonChecks >= absentChecksRequired) {
        logger.info('Leave call button gone — meeting ended');
        return 'ended';
      }
    } else {
      absentLeaveButtonChecks = 0;
    }

    await sleep(3000);
  }

  logger.info('Max recording duration reached');
  return 'max_duration';
}
