import fs from 'fs';
import { Page } from 'puppeteer';
import { Logger } from 'winston';

/**
 * Captures audio played by Meet <audio>/<video> elements (remote participants).
 * Avoids fake-mic beeping and getDisplayMedia picker issues.
 */
export class MeetElementAudioRecorder {
  constructor(
    private page: Page,
    private outputWebmPath: string,
    private logger: Logger
  ) {}

  async start(): Promise<boolean> {
    await this.page.exposeFunction('__saveMeetAudioBlob', async (base64: string) => {
      await fs.promises.writeFile(this.outputWebmPath, Buffer.from(base64, 'base64'));
    });

    const result = await this.page.evaluate(async () => {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return 'no AudioContext';

      const ctx = new AudioCtx();
      const dest = ctx.createMediaStreamDestination();
      let connected = 0;

      const mediaEls = Array.from(document.querySelectorAll('audio, video')) as HTMLMediaElement[];
      for (const el of mediaEls) {
        try {
          if (el.srcObject instanceof MediaStream) {
            el.srcObject.getAudioTracks().forEach((track) => {
              const stream = new MediaStream([track]);
              const src = ctx.createMediaStreamSource(stream);
              src.connect(dest);
              connected++;
            });
          } else {
            const src = ctx.createMediaElementSource(el);
            src.connect(dest);
            connected++;
          }
        } catch {
          // element may already be wired to another context
        }
      }

      if (connected === 0 && dest.stream.getAudioTracks().length === 0) {
        await ctx.close();
        return 'no media elements with audio';
      }

      const mimeTypes = ['audio/webm;codecs=opus', 'audio/webm', 'video/webm'];
      const mimeType = mimeTypes.find((m) => MediaRecorder.isTypeSupported(m));
      if (!mimeType) {
        await ctx.close();
        return 'no MediaRecorder mime type';
      }

      const chunks: Blob[] = [];
      const recorder = new MediaRecorder(dest.stream, { mimeType });
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };

      (window as unknown as { __meetElementAudioStop?: () => Promise<void> }).__meetElementAudioStop =
        () =>
          new Promise<void>((resolve) => {
            recorder.onstop = async () => {
              try {
                const blob = new Blob(chunks, { type: mimeType });
                const buf = await blob.arrayBuffer();
                const bytes = new Uint8Array(buf);
                let binary = '';
                for (let i = 0; i < bytes.length; i++) {
                  binary += String.fromCharCode(bytes[i]);
                }
                await (
                  window as unknown as { __saveMeetAudioBlob: (b: string) => Promise<void> }
                ).__saveMeetAudioBlob(btoa(binary));
              } catch {
                // ignore
              }
              await ctx.close();
              resolve();
            };
            if (recorder.state === 'recording') recorder.stop();
            else resolve();
          });

      recorder.start(2000);
      (window as unknown as { __meetElementRecorder?: MediaRecorder }).__meetElementRecorder =
        recorder;
      return `ok:${connected}`;
    });

    if (result.startsWith('ok:')) {
      this.logger.info('Meet element audio recording started', {
        outputWebmPath: this.outputWebmPath,
        connected: result.split(':')[1],
      });
      return true;
    }

    this.logger.warn('Meet element audio unavailable', { reason: result });
    return false;
  }

  async stop(): Promise<void> {
    await this.page.evaluate(async () => {
      await (
        window as unknown as { __meetElementAudioStop?: () => Promise<void> }
      ).__meetElementAudioStop?.();
    });
  }
}
