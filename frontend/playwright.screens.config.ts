import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { BASELINE_DIR, OUT_DIR } from './tests/screens/output.ts';

// Self-contained config for pictures of the screens a change touches (tests/screens/).
// Boots its own backend (throwaway seeded SQLite, mocked AI) and frontend, like
// playwright.readme.config.ts. Pictures go to SCREENS_OUT, never into docs/.

const DB_PATH = '/tmp/dnd-fam-ftw-screens.sqlite';
const IMAGE_PATH = '/tmp/dnd-fam-ftw-screens-images';
const BACKEND_PORT = 3103;
const FRONTEND_PORT = 5176;

const backendEnv = [
  `SQLITE_DB_PATH=${DB_PATH}`,
  `LOCAL_IMAGE_STORAGE_PATH=${IMAGE_PATH}`,
  'LOCAL_IMAGE_PUBLIC_BASE_URL=/test-images',
  'IMAGE_STORAGE_PROVIDER=local',
  'TEST_AI_MOCK=true',
  // Explicit: a JWT_SECRET left in the root .env must not switch these runs to login mode.
  'AUTH_MODE=disabled',
  'OPENAI_API_KEY=screens-key',
  `PORT=${BACKEND_PORT}`,
].join(' ');

export default defineConfig({
  testDir: './tests/screens',
  testMatch: 'capture.spec.ts',
  globalSetup: './tests/screens/globalSetup.ts',
  fullyParallel: false,
  retries: 0,
  workers: 1,
  reporter: [['list'], ['json', { outputFile: path.join(OUT_DIR, 'report.json') }]],
  // Compare mode: SCREENS_BASELINE holds the pictures to compare with and is never written to.
  snapshotPathTemplate: `${BASELINE_DIR}/{arg}{ext}`,
  updateSnapshots: 'none',
  use: {
    baseURL: `http://localhost:${FRONTEND_PORT}`,
    // Repainting part of a tile leaves edge pixels that differ from run to run.
    launchOptions: { args: ['--disable-partial-raster'] },
  },
  webServer: [
    {
      command: `rm -f ${DB_PATH}* && ${backendEnv} npm exec -- tsx --conditions=source src/scripts/cli.ts sessions seed && ${backendEnv} npm exec -- tsx --conditions=source src/index.ts`,
      cwd: '../backend',
      url: `http://localhost:${BACKEND_PORT}/health`,
      timeout: 120_000,
      reuseExistingServer: false,
    },
    {
      command: `VITE_API_PROXY_TARGET=http://localhost:${BACKEND_PORT} npm run dev -- --host 127.0.0.1 --port ${FRONTEND_PORT}`,
      url: `http://localhost:${FRONTEND_PORT}`,
      timeout: 120_000,
      reuseExistingServer: false,
    },
  ],
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
