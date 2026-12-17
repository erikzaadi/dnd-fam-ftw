import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { getConfig } from '../config/env.js';
import { healthRepository } from '../repositories/healthRepository.js';
import { createSystemRouter } from './systemRoutes.js';

vi.mock('../repositories/healthRepository.js', () => ({
  healthRepository: { checkDatabase: vi.fn() },
}));

const checkDatabase = vi.mocked(healthRepository.checkDatabase);

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  const config = { APP_VERSION: '9.9.9' } as ReturnType<typeof getConfig>;
  app.use(createSystemRouter({ config, hasCloudAI: false }));
  await new Promise<void>(resolve => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
});

afterEach(() => {
  vi.restoreAllMocks();
  checkDatabase.mockReset();
});

describe('GET /health', () => {
  it('reports the version, the database and the migration count', async () => {
    checkDatabase.mockReturnValue({ migrations: 12 });
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', version: '9.9.9', db: 'ok', migrations: 12 });
  });

  it('answers 503 without error details when the database read fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    checkDatabase.mockImplementation(() => {
      throw new Error('SQLITE_CORRUPT: secret path /var/lib/app/db.sqlite');
    });
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toEqual({ status: 'error', version: '9.9.9', db: 'error' });
    expect(JSON.stringify(body)).not.toContain('SQLITE');
    expect(consoleError).toHaveBeenCalledOnce();
  });
});
