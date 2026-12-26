import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { BASELINE_DIR, OUT_DIR } from './output.ts';

// Clears the last run's pictures, and nothing else that may be in the folder. Then writes the
// pages of the MCP turn card; without them (an older backend) only its own screens fail.
export default function globalSetup(): void {
  if (BASELINE_DIR === OUT_DIR) {
    throw new Error('SCREENS_BASELINE and SCREENS_OUT are the same folder: this run would delete the baseline.');
  }
  mkdirSync(OUT_DIR, { recursive: true });
  for (const name of readdirSync(OUT_DIR)) {
    if (['manifest.json', 'report.json'].includes(name) || /^[a-z0-9-]+\.(phone|wide)(\.crop)?\.png$/.test(name)) {
      rmSync(path.join(OUT_DIR, name));
    }
  }
  const cards = path.join(OUT_DIR, 'turn-cards');
  rmSync(cards, { recursive: true, force: true });
  spawnSync('npm', ['exec', '--', 'tsx', '--conditions=source', 'src/scripts/turnCardPreview.ts', cards], {
    cwd: path.resolve(import.meta.dirname, '../../../backend'),
    stdio: 'inherit',
  });
}
