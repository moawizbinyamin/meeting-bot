import fs from 'fs';
import path from 'path';
import type { Browser, Page } from 'puppeteer';
import puppeteer from 'puppeteer-extra';
import StealthPlugin from 'puppeteer-extra-plugin-stealth';
import config from '../config';
import { FAKE_MEDIA_DEVICE_ARGS } from './meetDeviceHandlers';

const stealth = StealthPlugin();
stealth.enabledEvasions.delete('iframe.contentWindow');
stealth.enabledEvasions.delete('media.codecs');
puppeteer.use(stealth);

export function getGoogleProfileDir(): string {
  const dir = config.googleProfileDir;
  return path.isAbsolute(dir) ? dir : path.join(process.cwd(), dir);
}

async function launchBrowser(options: {
  headless: boolean;
  useGuest: boolean;
}): Promise<Browser> {
  const profileDir = getGoogleProfileDir();
  if (!options.useGuest) {
    await fs.promises.mkdir(profileDir, { recursive: true });
  }

  return puppeteer.launch({
    headless: options.headless,
    ...(options.useGuest ? {} : { userDataDir: profileDir }),
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
      '--disable-infobars',
      '--window-size=1280,720',
      ...FAKE_MEDIA_DEVICE_ARGS,
    ],
    ignoreDefaultArgs: ['--enable-automation'],
    defaultViewport: { width: 1280, height: 720 },
    ...(config.chromeExecutablePath ? { executablePath: config.chromeExecutablePath } : {}),
  });
}

/** Bot runs — respects HEADLESS and GOOGLE_GUEST_MODE from .env */
export async function launchGoogleBrowser(): Promise<Browser> {
  return launchBrowser({
    headless: config.headless,
    useGuest: config.googleGuestMode,
  });
}

/** One-time login — always visible browser with saved profile */
export async function launchGoogleBrowserForLogin(): Promise<Browser> {
  return launchBrowser({ headless: false, useGuest: false });
}

export async function isGoogleSignedIn(page: Page): Promise<boolean> {
  const url = page.url();
  if (url.includes('accounts.google.com/signin') || url.includes('ServiceLogin')) {
    return false;
  }
  if (url.includes('myaccount.google.com') || url.includes('mail.google.com')) {
    return true;
  }
  try {
    return await page.evaluate(() => {
      const text = document.body?.innerText?.toLowerCase() ?? '';
      if (text.includes('sign in') && text.includes('to continue to google')) return false;
      const accountBtn = document.querySelector('[aria-label*="Google Account"], [data-email]');
      return !!accountBtn;
    });
  } catch {
    return false;
  }
}

export async function assertGoogleSignedIn(page: Page): Promise<void> {
  if (await isGoogleSignedIn(page)) return;

  const profileDir = getGoogleProfileDir();
  throw new Error(
    `Google sign-in required. Log in once, then retry.\n` +
    `  1. Stop the server (Ctrl+C)\n` +
    `  2. Run: npm run google:login\n` +
    `  3. Sign in in the browser window that opens\n` +
    `  4. Start the server again: npm start\n` +
    `Profile folder: ${profileDir}`
  );
}
