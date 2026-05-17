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
      await page.type(sel, name, { delay: 30 });
      logger.info('Filled guest name', { selector: sel });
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
