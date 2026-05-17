/**
 * One-off: convert leftover .tmp.mp4 files to wav/mp3
 * Usage: npx ts-node src/scripts/extract-audio-from-temp.ts
 */
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { extractAudioFromVideo, audioExtension } from '../simple/audioExport';
import { createLogger, format, transports } from 'winston';

dotenv.config();

const logger = createLogger({
  level: 'info',
  transports: [new transports.Console({ format: format.simple() })],
});

const recordingsDir = process.env.LOCAL_RECORDINGS_DIR || './recordings';
const formatType = process.env.AUDIO_FORMAT === 'mp3' ? 'mp3' : 'wav';
const ext = audioExtension(formatType);

async function main() {
  const root = path.isAbsolute(recordingsDir)
    ? recordingsDir
    : path.join(process.cwd(), recordingsDir);

  if (!fs.existsSync(root)) {
    console.log('No recordings directory:', root);
    return;
  }

  const temps: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.tmp.mp4') || entry.name.endsWith('.tmp.webm')) temps.push(full);
    }
  };
  walk(root);

  if (temps.length === 0) {
    console.log('No .tmp.mp4 files found.');
    return;
  }

  for (const temp of temps) {
    const out = temp.replace(/\.tmp\.(mp4|webm)$/i, ext);
    if (fs.existsSync(out)) {
      console.log('Skip (output exists):', out);
      continue;
    }
    console.log('Extracting:', temp, '->', out);
    await extractAudioFromVideo(temp, out, formatType, logger);
    await fs.promises.unlink(temp);
    console.log('Done:', out);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
