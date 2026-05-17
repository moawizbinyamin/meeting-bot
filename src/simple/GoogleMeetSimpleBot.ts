import fs from 'fs';
import path from 'path';
import { Browser } from 'puppeteer';
import { PuppeteerScreenRecorder } from 'puppeteer-screen-recorder';
import { Logger } from 'winston';
import config from '../config';
import { startMeetingAudioCapture, AudioCaptureHandle } from './audioCapture';
import {
  audioExtension,
  checkFfmpegAvailable,
  extractAudioFromVideo,
  muxVideoWithAudio,
} from './audioExport';
import {
  assertGoogleSignedIn,
  isGoogleSignedIn,
  launchGoogleBrowser,
} from './googleProfile';
import {
  handleMeetDeviceIssues,
  MeetDeviceOptions,
  startDeviceWatchdog,
} from './meetDeviceHandlers';
import {
  clickJoinMeeting,
  sanitizeFileName,
  tryFillGuestName,
  waitUntilInMeeting,
  waitUntilMeetingEnds,
} from './meetUi';
export type SimpleMeetParams = {
  url: string;
  name: string;
  userId: string;
  teamId: string;
};

export type SimpleMeetResult = {
  videoPath?: string;
  audioPath?: string;
  /** mp4 with meeting audio muxed in (when RECORDING_MODE=both) */
  videoWithAudioPath?: string;
};

export class GoogleMeetSimpleBot {
  constructor(private logger: Logger) {}

  private needsFfmpeg(): boolean {
    return config.recordingMode === 'audio' || config.recordingMode === 'both';
  }

  private recordVideo(): boolean {
    return config.recordingMode === 'video' || config.recordingMode === 'both';
  }

  private recordAudio(): boolean {
    return config.recordingMode === 'audio' || config.recordingMode === 'both';
  }

  private async finalizeAudioRecording(
    tempWebmPath: string,
    audioPath: string
  ): Promise<string> {
    if (!fs.existsSync(tempWebmPath) || fs.statSync(tempWebmPath).size === 0) {
      throw new Error(`Audio recording file is empty: ${tempWebmPath}`);
    }
    await extractAudioFromVideo(tempWebmPath, audioPath, config.audioFormat, this.logger);
    await fs.promises.unlink(tempWebmPath).catch(() => {});
    this.logger.info('Audio recording saved', { audioPath, format: config.audioFormat });
    return audioPath;
  }

  async run(params: SimpleMeetParams): Promise<SimpleMeetResult> {
    const { url, name, userId } = params;
    let browser: Browser | null = null;
    let screenRecorder: PuppeteerScreenRecorder | null = null;
    let audioCapture: AudioCaptureHandle | null = null;
    let deviceWatchdog: { stop: () => void } | null = null;
    const result: SimpleMeetResult = {};

    const baseName = sanitizeFileName(`Google Meet - ${name} - ${new Date().toISOString()}`);
    const outDir = path.join(config.localRecordingsDir, userId);
    await fs.promises.mkdir(outDir, { recursive: true });

    const videoPath = path.join(outDir, `${baseName}.mp4`);
    const videoWithAudioPath = path.join(outDir, `${baseName}-with-audio.mp4`);
    const audioPath = path.join(outDir, `${baseName}${audioExtension(config.audioFormat)}`);
    const tempWebmPath = path.join(outDir, `${baseName}.tmp.webm`);

    if (this.needsFfmpeg()) {
      const hasFfmpeg = await checkFfmpegAvailable(this.logger);
      if (!hasFfmpeg) {
        throw new Error(
          'Audio recording requires ffmpeg on PATH. Install from https://ffmpeg.org/download.html'
        );
      }
    }

    const deviceOptions: MeetDeviceOptions = {
      useRealMicrophone: config.useRealMicrophone,
      disableCamera: config.disableCamera,
    };

    try {
      const launched = await launchGoogleBrowser();
      browser = launched;
      const page = await launched.newPage();
      await page.setUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
      );

      this.logger.info('Opening Google Meet...', {
        url,
        headless: config.headless,
        guestMode: config.googleGuestMode,
        recordingMode: config.recordingMode,
        audioFormat: config.audioFormat,
        useRealMicrophone: config.useRealMicrophone,
        disableCamera: config.disableCamera,
      });
      await page.goto(url, { waitUntil: 'load', timeout: 90000 });

      if (page.url().includes('accounts.google.com') || page.url().includes('ServiceLogin')) {
        await assertGoogleSignedIn(page);
      } else if (await isGoogleSignedIn(page)) {
        this.logger.info('Using saved Google account session');
      }

      await handleMeetDeviceIssues(page, this.logger, deviceOptions);
      await tryFillGuestName(page, name, this.logger);
      await handleMeetDeviceIssues(page, this.logger, deviceOptions);

      if (!(await clickJoinMeeting(page, this.logger))) {
        throw new Error('Could not find Join / Ask to join button on pre-join screen');
      }

      this.logger.info('Waiting to be admitted...', { timeoutMinutes: config.joinWaitTime });
      await waitUntilInMeeting(page, this.logger, config.joinWaitTime * 60 * 1000);
      await handleMeetDeviceIssues(page, this.logger, deviceOptions);

      this.logger.info('In meeting — starting recording', {
        videoPath: this.recordVideo() ? videoPath : undefined,
        audioPath: this.recordAudio() ? audioPath : undefined,
      });

      if (this.recordVideo()) {
        screenRecorder = new PuppeteerScreenRecorder(page, { followNewTab: true, fps: 15 });
        try {
          await screenRecorder.start(videoPath);
        } catch (recErr) {
          this.logger.warn('Video recorder start failed, retrying', { recErr });
          await handleMeetDeviceIssues(page, this.logger);
          await screenRecorder.start(videoPath);
        }
      }

      if (this.recordAudio()) {
        // Short delay so Meet WebRTC audio elements are active
        await new Promise((r) => setTimeout(r, 3000));
        audioCapture = await startMeetingAudioCapture(page, tempWebmPath, this.logger);
      }

      deviceWatchdog = startDeviceWatchdog(page, this.logger, deviceOptions);

      const maxMs = config.maxRecordingDuration * 60 * 1000;
      this.logger.info(`Recording until meeting ends (max ${config.maxRecordingDuration} min)`);
      const endReason = await waitUntilMeetingEnds(page, this.logger, maxMs);
      this.logger.info('Stopping recording', { endReason });

      if (audioCapture) {
        await audioCapture.stop();
        audioCapture = null;
      }
      if (screenRecorder) {
        await screenRecorder.stop();
        screenRecorder = null;
      }

      if (this.recordVideo() && fs.existsSync(videoPath)) {
        result.videoPath = videoPath;
        this.logger.info('Video recording saved', { videoPath });
      }

      if (this.recordAudio() && fs.existsSync(tempWebmPath) && fs.statSync(tempWebmPath).size > 0) {
        result.audioPath = await this.finalizeAudioRecording(tempWebmPath, audioPath);
      } else if (this.recordAudio()) {
        this.logger.warn(
          'No participant audio captured — use HEADLESS=false and allow tab audio when Chrome asks'
        );
      }

      if (result.videoPath && result.audioPath) {
        try {
          await muxVideoWithAudio(
            result.videoPath,
            result.audioPath,
            videoWithAudioPath,
            this.logger
          );
          result.videoWithAudioPath = videoWithAudioPath;
          this.logger.info('Created video with audio track', { videoWithAudioPath });
        } catch (muxErr) {
          this.logger.warn('Could not mux video and audio', { muxErr });
        }
      }

      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error('Simple bot failed', { message, url, name, userId });
      throw err;
    } finally {
      deviceWatchdog?.stop();

      if (screenRecorder) {
        try {
          await screenRecorder.stop();
        } catch {
          // ignore
        }
        if (this.recordVideo() && !result.videoPath && fs.existsSync(videoPath)) {
          result.videoPath = videoPath;
        }
      }

      if (audioCapture) {
        try {
          await audioCapture.stop();
        } catch {
          // ignore
        }
      }

      if (
        this.recordAudio() &&
        !result.audioPath &&
        fs.existsSync(tempWebmPath) &&
        fs.statSync(tempWebmPath).size > 0
      ) {
        try {
          result.audioPath = await this.finalizeAudioRecording(tempWebmPath, audioPath);
          this.logger.info('Audio recovered on cleanup', { audioPath });
        } catch (extractErr) {
          this.logger.error('Could not convert temp webm to audio', { tempWebmPath, extractErr });
        }
      }

      if (fs.existsSync(tempWebmPath)) {
        await fs.promises.unlink(tempWebmPath).catch(() => {});
      }

      if (browser) {
        await browser.close();
      }
    }
  }
}
