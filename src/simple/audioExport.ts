import { spawn } from 'child_process';
import fs from 'fs';
import { Logger } from 'winston';

export type AudioFormat = 'wav' | 'mp3';

export function audioExtension(format: AudioFormat): string {
  return format === 'mp3' ? '.mp3' : '.wav';
}

export async function checkFfmpegAvailable(logger: Logger): Promise<boolean> {
  return new Promise((resolve) => {
    const proc = spawn('ffmpeg', ['-version'], { stdio: 'ignore' });
    proc.on('error', () => {
      logger.warn('ffmpeg not found on PATH — audio extraction will fail');
      resolve(false);
    });
    proc.on('exit', (code) => resolve(code === 0));
  });
}

export async function mediaHasAudioStream(filePath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const proc = spawn('ffprobe', [
      '-v',
      'error',
      '-select_streams',
      'a:0',
      '-show_entries',
      'stream=codec_type',
      '-of',
      'csv=p=0',
      filePath,
    ]);
    let out = '';
    proc.stdout?.on('data', (d) => {
      out += d.toString();
    });
    proc.on('error', () => resolve(false));
    proc.on('exit', () => resolve(out.trim() === 'audio'));
  });
}

export async function extractAudioFromVideo(
  videoPath: string,
  outputPath: string,
  format: AudioFormat,
  logger: Logger
): Promise<void> {
  if (!fs.existsSync(videoPath)) {
    throw new Error(`Recording file not found: ${videoPath}`);
  }

  const hasAudio = await mediaHasAudioStream(videoPath);
  if (!hasAudio) {
    throw new Error(
      'Recording has no audio track (screen capture is video-only). Tab audio capture is required for wav/mp3.'
    );
  }

  const args =
    format === 'wav'
      ? ['-y', '-i', videoPath, '-map', '0:a:0', '-acodec', 'pcm_s16le', '-ar', '44100', '-ac', '2', outputPath]
      : ['-y', '-i', videoPath, '-map', '0:a:0', '-acodec', 'libmp3lame', '-q:a', '2', outputPath];

  logger.info('Extracting audio with ffmpeg', { format, outputPath });

  await new Promise<void>((resolve, reject) => {
    const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';

    proc.stderr?.on('data', (d) => {
      stderr += d.toString();
    });

    proc.on('error', (err) => {
      reject(new Error(`ffmpeg not available: ${err.message}. Install ffmpeg and add it to PATH.`));
    });

    proc.on('exit', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-500)}`));
      }
    });
  });
}

/** Combine silent video mp4 + separate audio into one file with sound */
export async function muxVideoWithAudio(
  videoPath: string,
  audioPath: string,
  outputPath: string,
  logger: Logger
): Promise<void> {
  logger.info('Muxing video and audio', { videoPath, audioPath, outputPath });

  const args = [
    '-y',
    '-i',
    videoPath,
    '-i',
    audioPath,
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-shortest',
    outputPath,
  ];

  await new Promise<void>((resolve, reject) => {
    const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    proc.stderr?.on('data', (d) => {
      stderr += d.toString();
    });
    proc.on('error', (err) => reject(err));
    proc.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg mux failed (${code}): ${stderr.slice(-500)}`));
    });
  });
}
