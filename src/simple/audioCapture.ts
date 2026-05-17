import { Page } from 'puppeteer';
import { Logger } from 'winston';
import { MeetElementAudioRecorder } from './meetElementAudioRecorder';
import { TabAudioRecorder } from './tabAudioRecorder';

export interface AudioCaptureHandle {
  stop(): Promise<void>;
}

/**
 * Capture what you hear in the meeting (tab/remote audio).
 * Tab capture first — best for full meeting mix; element capture as fallback.
 */
export async function startMeetingAudioCapture(
  page: Page,
  tempWebmPath: string,
  logger: Logger
): Promise<AudioCaptureHandle> {
  try {
    const tabRecorder = new TabAudioRecorder(page, tempWebmPath, logger);
    await tabRecorder.start();
    return { stop: () => tabRecorder.stop() };
  } catch (tabErr) {
    logger.warn('Tab audio capture failed, trying Meet element audio', { tabErr });
  }

  const elementRecorder = new MeetElementAudioRecorder(page, tempWebmPath, logger);
  if (await elementRecorder.start()) {
    return { stop: () => elementRecorder.stop() };
  }

  throw new Error(
    'Could not capture meeting audio. Use HEADLESS=false and allow tab audio when Chrome asks.'
  );
}
