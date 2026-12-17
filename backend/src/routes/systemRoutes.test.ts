import type { AddressInfo } from 'net';
import http, { type Server } from 'http';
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
let port: number;

beforeAll(async () => {
  const app = express();
  const config = { APP_VERSION: '9.9.9' } as ReturnType<typeof getConfig>;
  app.use(createSystemRouter({ config, hasCloudAI: false }));
  await new Promise<void>(resolve => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
});

afterEach(() => {
  vi.restoreAllMocks();
  checkDatabase.mockReset();
});

// node:http, because fetch does not let a test set the Host header.
// it.each tables are built before beforeAll runs, so a test that needs the port in Host writes PORT and getHealth fills it in.
const PORT = '{port}';
const getHealth = (rawHeaders: Record<string, string> = {}): Promise<{ status: number; body: unknown }> =>
  new Promise((resolve, reject) => {
    const headers = Object.fromEntries(Object.entries(rawHeaders).map(([name, value]) => [name, value.replace(PORT, String(port))]));
    const req = http.request({ host: '127.0.0.1', port, path: '/health', headers }, res => {
      let data = '';
      res.on('data', chunk => {
        data += chunk;
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(data) }));
    });
    req.on('error', reject);
    req.end();
  });

// What nginx sends in production (scripts/deploy/setup-service.sh).
const PROXIED = { host: 'api.example.com', 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '203.0.113.7' };

describe('GET /health', () => {
  it('reports the database and migration count to a direct local call', async () => {
    checkDatabase.mockReturnValue({ migrations: 12 });
    const res = await getHealth({ host: `localhost:${port}` });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', version: '9.9.9', db: 'ok', migrations: 12 });
  });

  it('gives a proxied call only status and version', async () => {
    checkDatabase.mockReturnValue({ migrations: 12 });
    const res = await getHealth(PROXIED);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', version: '9.9.9' });
  });

  it.each([
    ['a forwarding header', { host: `localhost:${PORT}`, 'x-forwarded-for': '203.0.113.7' }],
    ['a Forwarded header', { host: `localhost:${PORT}`, forwarded: 'for=203.0.113.7' }],
    ['a public Host name and no forwarding headers', { host: 'game.example.com' }],
  ])('treats a loopback call with %s as outside', async (_label, headers) => {
    checkDatabase.mockReturnValue({ migrations: 12 });
    const res = await getHealth(headers);
    expect(res.body).toEqual({ status: 'ok', version: '9.9.9' });
  });

  it.each([
    ['local', { host: `127.0.0.1:${PORT}` }, { status: 'error', version: '9.9.9', db: 'error' }],
    ['proxied', PROXIED, { status: 'error', version: '9.9.9' }],
  ])('answers a %s call with 503 and no error details when the database read fails', async (_label, headers, expected) => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    checkDatabase.mockImplementation(() => {
      throw new Error('SQLITE_CORRUPT: secret path /var/lib/app/db.sqlite');
    });
    const res = await getHealth(headers);
    expect(res.status).toBe(503);
    expect(res.body).toEqual(expected);
    expect(JSON.stringify(res.body)).not.toContain('SQLITE');
    expect(consoleError).toHaveBeenCalledOnce();
  });
});
