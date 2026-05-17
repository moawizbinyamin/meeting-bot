import { Page } from 'puppeteer';
import { Logger } from 'winston';
import { MeetElementAudioRecorder } from './meetElementAudioRecorder';
import { TabAudioRecorder } from './tabAudioRecorder';

export interface AudioCaptureHandle {
  stop(): Promise<void>;
}

/**
 * Capture other participants' speech from the Meet tab (not the bot's microphone).
 * 1. Meet media elements — remote WebRTC audio
 * 2. Tab capture — full tab playback mix (fallback)
 */
export async function startMeetingAudioCapture(
  page: Page,
  tempWebmPath: string,
  logger: Logger
): Promise<AudioCaptureHandle> {
  const elementRecorder = new MeetElementAudioRecorder(page, tempWebmPath, logger);
  if (await elementRecorder.start()) {
    logger.info('Recording remote participant audio from Meet media elements');
    return { stop: () => elementRecorder.stop() };
  }

  logger.info('Element audio unavailable, using tab playback capture');
  const tabRecorder = new TabAudioRecorder(page, tempWebmPath, logger);
  await tabRecorder.start();
  return { stop: () => tabRecorder.stop() };
}
