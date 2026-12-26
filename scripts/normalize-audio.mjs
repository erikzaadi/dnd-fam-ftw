// Evens out the loudness of the bundled music and sound effects, in place (EBU R128,
// ffmpeg loudnorm in two passes). Needs ffmpeg on your PATH. Files already within 1 LU of
// their target are left alone, so running it again only checks them.
//   node scripts/normalize-audio.mjs [sound folder]
import { execFile } from 'node:child_process';
import { readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = process.argv[2] ?? fileURLToPath(new URL('../frontend/public/sound/', import.meta.url));
const TRUE_PEAK_DB = -1;
const TOLERANCE_LU = 1;
const TARGETS = {
  music: { loudness: -20, encode: ['-b:a', '128k'] },
  sfx: { loudness: -16, encode: ['-q:a', '2'] },
};

const ffmpeg = args => run('ffmpeg', ['-hide_banner', '-nostdin', '-y', ...args], { maxBuffer: 64 * 1024 * 1024 });

async function measure(file, target) {
  const { stderr } = await ffmpeg(['-i', file, '-map', '0:a', '-af', `loudnorm=I=${target}:TP=${TRUE_PEAK_DB}:print_format=json`, '-f', 'null', '-']);
  return JSON.parse(stderr.slice(stderr.lastIndexOf('{'), stderr.lastIndexOf('}') + 1));
}

let failed = false;
for (const [folder, { loudness, encode }] of Object.entries(TARGETS)) {
  const files = (await readdir(join(root, folder), { recursive: true })).filter(file => file.endsWith('.mp3')).sort();
  for (const name of files) {
    const file = join(root, folder, name);
    const before = await measure(file, loudness);
    if (Math.abs(before.input_i - loudness) <= TOLERANCE_LU) {
      console.log(`ok       ${before.input_i} LUFS  ${folder}/${name}`);
      continue;
    }
    const filters = [
      `loudnorm=I=${loudness}:TP=${TRUE_PEAK_DB}:LRA=20:linear=true:measured_I=${before.input_i}:measured_TP=${before.input_tp}`
        + `:measured_LRA=${before.input_lra}:measured_thresh=${before.input_thresh}:offset=${before.target_offset}`,
      // loudnorm falls short on a quiet clip of a few seconds with one loud peak: plain gain and a limiter.
      `volume=${loudness - before.input_i}dB,alimiter=limit=${TRUE_PEAK_DB - 0.5}dB:level=false`,
    ];
    const output = `${file}.tmp.mp3`;
    let after;
    let ok = false;
    try {
      for (const filter of filters) {
        await ffmpeg(['-i', file, '-map', '0:a', '-af', filter, '-ar', '44100', '-c:a', 'libmp3lame', ...encode, output]);
        after = await measure(output, loudness);
        ok = Math.abs(after.input_i - loudness) <= TOLERANCE_LU;
        if (ok) {
          await rename(output, file);
          break;
        }
      }
    } finally {
      await rm(output, { force: true });
    }
    failed ||= !ok;
    console.log(`${ok ? 'changed ' : 'OFF     '} ${before.input_i} -> ${after.input_i} LUFS, peak ${after.input_tp} dB  ${folder}/${name}`);
  }
}
if (failed) {
  console.error(`Some files are more than ${TOLERANCE_LU} LU off their target and were left as they are.`);
  process.exitCode = 1;
}
