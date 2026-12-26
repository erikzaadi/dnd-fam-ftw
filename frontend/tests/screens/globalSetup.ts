import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { OUT_DIR } from './output.ts';

// Clears the last run's pictures, and nothing else that may be in the folder.
export default function globalSetup(): void {
  mkdirSync(OUT_DIR, { recursive: true });
  for (const name of readdirSync(OUT_DIR)) {
    if (name === 'manifest.json' || /^[a-z0-9-]+\.(phone|wide)(\.crop)?\.png$/.test(name)) {
      rmSync(path.join(OUT_DIR, name));
    }
  }
}
