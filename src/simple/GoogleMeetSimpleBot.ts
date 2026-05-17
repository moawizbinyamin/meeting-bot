import fs from 'fs';
import path from 'path';
import { Browser } from 'puppeteer';
import { PuppeteerScreenRecorder } from 'puppeteer-screen-recorder';
import { Logger } from 'winston';
import config from '../config';
import {
  assertGoogleSignedIn,
  isGoogleSignedIn,
  launchGoogleBrowser,
} from './googleProfile';
import { handleMeetDeviceIssues, startDeviceWatchdog } from './meetDeviceHandlers';
import {
  clickJoinMeeting,
  sanitizeFileName,
  sleep,
  tryFillGuestName,
  waitUntilInMeeting,
} from './meetUi';

export type SimpleMeetParams = {
  url: string;
  name: string;
  userId: string;
  teamId: string;
};

export class GoogleMeetSimpleBot {
  constructor(private logger: Logger) {}

  async run(params: SimpleMeetParams): Promise<string> {
    const { url, name, userId } = params;
    let browser: Browser | null = null;
    let recorder: PuppeteerScreenRecorder | null = null;
    let deviceWatchdog: { stop: () => void } | null = null;

    const outDir = path.join(config.localRecordingsDir, userId);
    await fs.promises.mkdir(outDir, { recursive: true });
    const outputPath = path.join(
      outDir,
      `${sanitizeFileName(`Google Meet - ${name} - ${new Date().toISOString()}`)}.mp4`
    );

    try {
      const launched = await launchGoogleBrowser();
      browser = launched;
      const page = await launched.newPage();
      await page.setUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
      );

      this.logger.info('Opening Google Meet...', { url, headless: config.headless, guestMode: config.googleGuestMode });
      await page.goto(url, { waitUntil: 'load', timeout: 90000 });

      if (page.url().includes('accounts.google.com') || page.url().includes('ServiceLogin')) {
        await assertGoogleSignedIn(page);
      } else if (await isGoogleSignedIn(page)) {
        this.logger.info('Using saved Google account session');
      }

      await handleMeetDeviceIssues(page, this.logger);
      await tryFillGuestName(page, name, this.logger);
      await handleMeetDeviceIssues(page, this.logger);

      if (!(await clickJoinMeeting(page, this.logger))) {
        throw new Error('Could not find Join / Ask to join button on pre-join screen');
      }

      this.logger.info('Waiting to be admitted...', { timeoutMinutes: config.joinWaitTime });
      await waitUntilInMeeting(page, this.logger, config.joinWaitTime * 60 * 1000);
      await handleMeetDeviceIssues(page, this.logger);

      this.logger.info('In meeting — starting recording', { outputPath });
      recorder = new PuppeteerScreenRecorder(page, { followNewTab: true, fps: 15 });
      try {
        await recorder.start(outputPath);
      } catch (recErr) {
        this.logger.warn('Recorder start failed, retrying after device cleanup', { recErr });
        await handleMeetDeviceIssues(page, this.logger);
        await recorder.start(outputPath);
      }

      deviceWatchdog = startDeviceWatchdog(page, this.logger);
      this.logger.info(`Recording for up to ${config.maxRecordingDuration} minutes`);
      await sleep(config.maxRecordingDuration * 60 * 1000);

      await recorder.stop();
      recorder = null;
      this.logger.info('Recording saved', { outputPath });
      return outputPath;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error('Simple bot failed', { message, url, name, userId });
      throw err;
    } finally {
      deviceWatchdog?.stop();
      if (recorder) {
        try {
          await recorder.stop();
        } catch {
          // ignore
        }
      }
      if (browser) {
        await browser.close();
      }
    }
  }
}
