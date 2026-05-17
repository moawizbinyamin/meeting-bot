import { Page } from 'puppeteer';
import { Logger } from 'winston';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Text patterns Google Meet shows when mic/camera are missing or blocked */
export const DEVICE_ERROR_PATTERNS = [
  'microphone not found',
  'camera not found',
  'microphone is not available',
  'camera is not available',
  'cannot use your microphone',
  'cannot use your camera',
  'no microphone',
  'no camera',
  'make sure your microphone',
  'make sure your camera',
  'problem with your microphone',
  'problem with your camera',
  'your mic is off',
  'your camera is off',
  'failed to access your microphone',
  'failed to access your camera',
  'unable to access your microphone',
  'unable to access your camera',
];

async function clickByTexts(page: Page, texts: string[], logger: Logger): Promise<boolean> {
  for (const text of texts) {
    try {
      const clicked = await page.evaluate((label) => {
        const nodes = Array.from(document.querySelectorAll('button, [role="button"], a, span'));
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
        logger.info(`Device handler: clicked "${text}"`);
        await sleep(300);
        return true;
      }
    } catch {
      // continue
    }
  }
  return false;
}

/** Click "Continue without microphone and camera" on the pre-join screen */
export async function clickContinueWithoutDevices(page: Page, logger: Logger): Promise<void> {
  await clickByTexts(page, [
    'Continue without microphone and camera',
    'Continue without mic',
    'Join without camera',
    'Continue anyway',
  ], logger);
}

/** Turn off mic/camera toggles on pre-join if they are on */
export async function mutePreJoinDevices(page: Page, logger: Logger): Promise<void> {
  try {
    const toggled = await page.evaluate(() => {
      let count = 0;
      const labels = ['Turn off microphone', 'Turn off camera', 'Mute microphone'];
      for (const label of labels) {
        const btn = Array.from(document.querySelectorAll('button, [role="button"]')).find(
          (b) => b.getAttribute('aria-label')?.toLowerCase() === label.toLowerCase()
        );
        if (btn && (btn as HTMLElement).offsetParent !== null) {
          (btn as HTMLElement).click();
          count++;
        }
      }
      return count;
    });
    if (toggled > 0) {
      logger.info(`Device handler: muted ${toggled} pre-join device control(s)`);
    }
  } catch (err) {
    logger.info('Device handler: pre-join mute skipped', { err });
  }
}

/** Dismiss in-meeting "Microphone not found" / "Camera not found" banners */
export async function dismissDeviceNotifications(page: Page, logger: Logger): Promise<number> {
  try {
    const dismissed = await page.evaluate((patterns) => {
      const body = document.body?.innerText?.toLowerCase() ?? '';
      const hasDeviceError = patterns.some((p: string) => body.includes(p));
      if (!hasDeviceError) return 0;

      let count = 0;
      const buttons = Array.from(document.querySelectorAll('button, [role="button"]'));
      for (const btn of buttons) {
        const aria = (btn.getAttribute('aria-label') || '').toLowerCase();
        const text = (btn.textContent || '').trim().toLowerCase();
        const isClose =
          aria.includes('close') ||
          aria.includes('dismiss') ||
          text === 'got it' ||
          text === 'dismiss' ||
          text === 'ok';
        if (isClose && (btn as HTMLElement).offsetParent !== null) {
          (btn as HTMLElement).click();
          count++;
        }
      }
      return count;
    }, DEVICE_ERROR_PATTERNS);

    if (dismissed > 0) {
      logger.info(`Device handler: dismissed ${dismissed} mic/camera notification(s)`);
    }
    return dismissed;
  } catch (err) {
    logger.info('Device handler: dismiss notifications skipped', { err });
    return 0;
  }
}

/** Run all device-exception handlers (never throws) */
export async function handleMeetDeviceIssues(page: Page, logger: Logger): Promise<void> {
  try {
    await clickContinueWithoutDevices(page, logger);
    await mutePreJoinDevices(page, logger);
    await dismissDeviceNotifications(page, logger);
    await clickByTexts(page, ['Got it', 'Dismiss', 'OK', 'Join anyway'], logger);
  } catch (err) {
    logger.warn('Device handler: non-fatal error', { err });
  }
}

/** Poll for device error banners while recording */
export function startDeviceWatchdog(
  page: Page,
  logger: Logger,
  intervalMs = 8000
): { stop: () => void } {
  let stopped = false;
  const id = setInterval(() => {
    if (stopped) return;
    handleMeetDeviceIssues(page, logger).catch(() => undefined);
  }, intervalMs);
  return {
    stop: () => {
      stopped = true;
      clearInterval(id);
    },
  };
}

/** Puppeteer args so Meet does not block on missing physical mic/camera */
export const FAKE_MEDIA_DEVICE_ARGS = [
  '--use-fake-ui-for-media-stream',
  '--use-fake-device-for-media-stream',
];
