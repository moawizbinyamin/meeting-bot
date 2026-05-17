import fs from 'fs';
import { Page } from 'puppeteer';
import { Logger } from 'winston';

/**
 * Fallback: tab display capture with system/tab audio (not fake mic).
 */
export class TabAudioRecorder {
  constructor(
    private page: Page,
    private outputWebmPath: string,
    private logger: Logger
  ) {}

  async start(): Promise<void> {
    const origin = new URL(this.page.url()).origin;
    const client = await this.page.createCDPSession();
    await client.send('Browser.grantPermissions', {
      origin,
      permissions: ['audioCapture', 'displayCapture', 'videoCapture'],
    });

    await this.page.exposeFunction('__saveTabAudioBlob', async (base64: string) => {
      await fs.promises.writeFile(this.outputWebmPath, Buffer.from(base64, 'base64'));
    });

    const started = await this.page.evaluate(async () => {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        return 'getDisplayMedia not supported';
      }

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: { width: 2, height: 2, frameRate: 1 },
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            // Avoid routing tab audio to speakers (reduces mic/speaker bleed on same machine)
            suppressLocalAudioPlayback: true,
          },
          preferCurrentTab: true,
          systemAudio: 'include',
          selfBrowserSurface: 'include',
          surfaceSwitching: 'exclude',
        } as DisplayMediaStreamOptions & {
          systemAudio?: string;
          selfBrowserSurface?: string;
          surfaceSwitching?: string;
        });
      } catch (e) {
        return `getDisplayMedia failed: ${e instanceof Error ? e.message : String(e)}`;
      }

      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) {
        stream.getTracks().forEach((t) => t.stop());
        return 'no audio track — share this tab and enable "Also share tab audio" in Chrome';
      }

      const labels = audioTracks.map((t) => t.label);
      stream.getVideoTracks().forEach((t) => {
        t.stop();
        stream.removeTrack(t);
      });

      const mimeTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'video/webm;codecs=vp9,opus',
        'video/webm',
      ];
      const mimeType = mimeTypes.find((m) => MediaRecorder.isTypeSupported(m));
      if (!mimeType) {
        stream.getTracks().forEach((t) => t.stop());
        return 'no supported MediaRecorder mime type';
      }

      const chunks: Blob[] = [];
      const recorder = new MediaRecorder(stream, { mimeType });
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };

      (window as unknown as { __tabAudioStop?: () => Promise<void> }).__tabAudioStop = () =>
        new Promise<void>((resolve) => {
          recorder.onstop = async () => {
            stream.getTracks().forEach((t) => t.stop());
            try {
              const blob = new Blob(chunks, { type: mimeType });
              const buf = await blob.arrayBuffer();
              const bytes = new Uint8Array(buf);
              let binary = '';
              for (let i = 0; i < bytes.length; i++) {
                binary += String.fromCharCode(bytes[i]);
              }
              await (window as unknown as { __saveTabAudioBlob: (b: string) => Promise<void> })
                .__saveTabAudioBlob(btoa(binary));
            } catch {
              // ignore
            }
            resolve();
          };
          if (recorder.state === 'recording') recorder.stop();
          else resolve();
        });

      recorder.start(2000);
      return `ok:${labels.join('|')}`;
    });

    if (!started.startsWith('ok:')) {
      throw new Error(
        `Tab audio capture failed: ${started}. Use HEADLESS=false and enable tab audio in the share dialog.`
      );
    }

    this.logger.info('Tab audio recording started', {
      outputWebmPath: this.outputWebmPath,
      tracks: started.slice(3),
    });
  }

  async stop(): Promise<void> {
    await this.page.evaluate(async () => {
      await (window as unknown as { __tabAudioStop?: () => Promise<void> }).__tabAudioStop?.();
    });
    this.logger.info('Tab audio recording stopped');
  }
}
