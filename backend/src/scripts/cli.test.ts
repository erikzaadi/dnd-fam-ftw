import os from 'os';
import path from 'path';
import fs from 'fs';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { getDb, initializeDatabase } from '../persistence/database.js';
import { inviteRequestRepository } from '../repositories/inviteRequestRepository.js';
import { oauthGrantRepository } from '../repositories/oauthGrantRepository.js';
import { ONBOARDING_TEMPLATE_SESSION_ID, seedOnboarding } from './seedOnboarding.js';

// Every test here spawns the CLI via cold `npx tsx` subprocesses (1s+ each under
// load), so the default 5s vitest timeout is too tight for multi-command tests.
vi.setConfig({ testTimeout: 20_000 });

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.join(__dirname, 'cli.ts');
const DB_PATH = path.join(os.tmpdir(), `dnd-cli-test-${Date.now()}.sqlite`);
const IMG_PATH = path.join(os.tmpdir(), `dnd-cli-imgs-${Date.now()}`);

const BASE_ENV: Record<string, string> = {
  ...process.env as Record<string, string>,
  SQLITE_DB_PATH: DB_PATH,
  IMAGE_STORAGE_PROVIDER: 'local',
  LOCAL_IMAGE_STORAGE_PATH: IMG_PATH,
  LOCAL_IMAGE_PUBLIC_BASE_URL: '/test-images',
  OPENAI_API_KEY: 'test-key',
  OPENAI_BASE_URL: 'http://127.0.0.1:1',
};

function cli(...args: string[]): { stdout: string; stderr: string; status: number } {
  return cliWith({}, ...args);
}

function cliWith({ env, input }: { env?: Record<string, string>; input?: string }, ...args: string[]): { stdout: string; stderr: string; status: number } {
  const result = spawnSync('npx', ['tsx', '--conditions=source', CLI_PATH, ...args], {
    env: { ...BASE_ENV, ...env },
    input,
    encoding: 'utf8',
    timeout: 15_000,
  });
  return {
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    status: result.status ?? 1,
  };
}

beforeAll(() => {
  process.env.SQLITE_DB_PATH = DB_PATH;
  process.env.IMAGE_STORAGE_PROVIDER = 'local';
  process.env.LOCAL_IMAGE_STORAGE_PATH = IMG_PATH;
  process.env.LOCAL_IMAGE_PUBLIC_BASE_URL = '/test-images';
  process.env.OPENAI_API_KEY = 'test-key';
  process.env.OPENAI_BASE_URL = 'http://127.0.0.1:1';
  initializeDatabase();
});

afterAll(() => {
  try {
    fs.unlinkSync(DB_PATH);
  } catch {
    // ignore
  }
});

// ── users ─────────────────────────────────────────────────────────────────────

describe('CLI users', () => {
  it('add creates a user and prints confirmation', () => {
    const { stdout, status } = cli('users', 'add', 'cli-hero@example.com');
    expect(status).toBe(0);
    expect(stdout).toContain('Created user');
    expect(stdout).toContain('cli-hero@example.com');
    expect(stdout).toContain('userId');
    expect(stdout).toContain('namespaceId');
  });

  it('list --json returns array containing the created user', () => {
    const { stdout, status } = cli('users', 'list', '--json');
    expect(status).toBe(0);
    const users = JSON.parse(stdout) as { email: string }[];
    expect(Array.isArray(users)).toBe(true);
    expect(users.some(u => u.email === 'cli-hero@example.com')).toBe(true);
  });

  it('add fails with exit 1 for duplicate email', () => {
    const { status } = cli('users', 'add', 'cli-hero@example.com');
    expect(status).toBe(1);
  });

  it('remove deletes the user', () => {
    const { stdout, status } = cli('users', 'remove', 'cli-hero@example.com');
    expect(status).toBe(0);
    expect(stdout).toContain('Deleted user');
  });

  it('remove fails with exit 1 for unknown email', () => {
    const { status } = cli('users', 'remove', 'ghost@example.com');
    expect(status).toBe(1);
  });
});

// ── namespaces ────────────────────────────────────────────────────────────────

describe('CLI namespaces', () => {
  it('create makes a namespace', () => {
    const { stdout, status } = cli('namespaces', 'create', 'Test Realm');
    expect(status).toBe(0);
    expect(stdout).toContain('Test Realm');
    expect(stdout).toContain('namespaceId');
  });

  it('list --json returns array containing created namespace', () => {
    const { stdout, status } = cli('namespaces', 'list', '--json');
    expect(status).toBe(0);
    const ns = JSON.parse(stdout) as { name: string }[];
    expect(ns.some(n => n.name === 'Test Realm')).toBe(true);
  });

  it('rename updates the namespace name', () => {
    const createOut = cli('namespaces', 'create', 'Old Name').stdout;
    const nsId = createOut.match(/namespaceId:\s*(\S+)/)?.[1];
    expect(nsId).toBeTruthy();
    const { stdout, status } = cli('namespaces', 'rename', nsId!, 'New Name');
    expect(status).toBe(0);
    expect(stdout).toContain('New Name');
  });

  it('rename fails with exit 1 for unknown id', () => {
    expect(cli('namespaces', 'rename', 'no-such-id', 'Whatever').status).toBe(1);
  });

  it('delete removes an empty namespace', () => {
    const nsId = cli('namespaces', 'create', 'Doomed Realm').stdout.match(/namespaceId:\s*(\S+)/)?.[1];
    expect(nsId).toBeTruthy();
    const { stdout, status } = cli('namespaces', 'delete', nsId!);
    expect(status).toBe(0);
    expect(stdout).toContain('Deleted');
  });

  it('delete fails for local namespace', () => {
    expect(cli('namespaces', 'delete', 'local').status).toBe(1);
  });

  it('add-user grants access and remove-user revokes it', () => {
    cli('users', 'add', 'ns-owner@example.com');
    cli('users', 'add', 'ns-member@example.com');
    const nsId = cli('namespaces', 'create', 'Shared Realm').stdout.match(/namespaceId:\s*(\S+)/)?.[1];
    expect(nsId).toBeTruthy();
    // The first member of an empty realm becomes its owner.
    expect(cli('namespaces', 'add-user', nsId!, 'ns-owner@example.com').status).toBe(0);
    const addOut = cli('namespaces', 'add-user', nsId!, 'ns-member@example.com');
    expect(addOut.status).toBe(0);
    expect(addOut.stdout).toContain('Granted');
    const removeOut = cli('namespaces', 'remove-user', nsId!, 'ns-member@example.com');
    expect(removeOut.status).toBe(0);
    expect(removeOut.stdout).toContain('Removed');
    // The owner cannot be removed.
    expect(cli('namespaces', 'remove-user', nsId!, 'ns-owner@example.com').status).toBe(1);
  });

  it('set-limits with --max-sessions=N --max-turns=N sets limits', () => {
    const nsId = cli('namespaces', 'create', 'Limited Realm').stdout.match(/namespaceId:\s*(\S+)/)?.[1];
    expect(nsId).toBeTruthy();
    const { stdout, status } = cli('namespaces', 'set-limits', nsId!, '--max-sessions=3', '--max-turns=50');
    expect(status).toBe(0);
    expect(stdout).toMatch(/max-sessions:\s+3/);
    expect(stdout).toMatch(/max-turns:\s+50/);
  });

  it('set-limits with --max-sessions null falls back to the tier default', () => {
    const nsId = cli('namespaces', 'create', 'Unlimit Realm').stdout.match(/namespaceId:\s*(\S+)/)?.[1];
    expect(nsId).toBeTruthy();
    cli('namespaces', 'set-limits', nsId!, '--max-sessions=5');
    const { stdout, status } = cli('namespaces', 'set-limits', nsId!, '--max-sessions', 'null');
    expect(status).toBe(0);
    expect(stdout).toContain('max-sessions: tier default');
  });

  it('set-limits with no flags shows current limits', () => {
    const nsId = cli('namespaces', 'create', 'View Realm').stdout.match(/namespaceId:\s*(\S+)/)?.[1];
    expect(nsId).toBeTruthy();
    const { stdout, status } = cli('namespaces', 'set-limits', nsId!);
    expect(status).toBe(0);
    expect(stdout).toContain('max-sessions');
    expect(stdout).toContain('max-turns');
  });
});

// ── sessions export / import ──────────────────────────────────────────────────

describe('CLI sessions export/import', () => {
  it('export produces valid JSON with sessions array', () => {
    const { stdout, status } = cli('sessions', 'export');
    expect(status).toBe(0);
    const data = JSON.parse(stdout) as { version: number; sessions: unknown[] };
    expect(data.version).toBe(2);
    expect(Array.isArray(data.sessions)).toBe(true);
  });

  it('export --output writes to file', () => {
    const outFile = path.join(os.tmpdir(), `cli-export-${Date.now()}.json`);
    try {
      const { status } = cli('sessions', 'export', '--output', outFile);
      expect(status).toBe(0);
      expect(fs.existsSync(outFile)).toBe(true);
      const data = JSON.parse(fs.readFileSync(outFile, 'utf8')) as { version: number; sessions: unknown[] };
      expect(data.version).toBe(2);
    } finally {
      try {
        fs.unlinkSync(outFile);
      } catch {
        // ignore
      }
    }
  });

  it('import round-trips a session', () => {
    const exportFile = path.join(os.tmpdir(), `cli-roundtrip-${Date.now()}.json`);
    try {
      // Seed a session directly via DB so we have something to export
      const db = getDb();
      db.prepare(
        'INSERT INTO sessions (id, scene, sceneId, worldDescription, dm_prep, dm_prep_image_brief, turn, tone, displayName, difficulty, gameMode, useLocalAI, savingsMode, namespace_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        'export-test-sess',
        'A Cave',
        'cave-1',
        'Export world',
        'Verbose prep for export',
        'visual cave brief',
        1,
        'thrilling',
        'Export Test World',
        'normal',
        'balanced',
        0,
        0,
        'local',
      );

      cli('sessions', 'export', '--session', 'export-test-sess', '--output', exportFile);
      expect(fs.existsSync(exportFile)).toBe(true);

      // Delete it then reimport
      db.prepare('DELETE FROM sessions WHERE id = ?').run('export-test-sess');

      const { stdout, status } = cli('sessions', 'import', exportFile);
      expect(status).toBe(0);
      expect(stdout).toContain('Export Test World');
      expect(stdout).toContain('Imported 1 session');
      const imported = db.prepare('SELECT dm_prep_image_brief FROM sessions WHERE id = ?').get('export-test-sess') as { dm_prep_image_brief: string };
      expect(imported.dm_prep_image_brief).toBe('visual cave brief');
    } finally {
      try {
        fs.unlinkSync(exportFile);
      } catch {
        // ignore
      }
    }
  });

  it('import fails with exit 1 for missing file', () => {
    expect(cli('sessions', 'import', '/tmp/nonexistent-file.json').status).toBe(1);
  });
});

// ── metrics ───────────────────────────────────────────────────────────────────

function seedNarrationMetricsTurn(): void {
  const db = getDb();
  db.prepare('DELETE FROM turn_history WHERE sessionId = ?').run('narration-metrics-session');
  db.prepare('DELETE FROM characters WHERE sessionId = ?').run('narration-metrics-session');
  db.prepare('DELETE FROM sessions WHERE id = ?').run('narration-metrics-session');
  db.prepare(
    'INSERT INTO sessions (id, scene, sceneId, worldDescription, turn, tone, displayName, difficulty, gameMode, useLocalAI, savingsMode, namespace_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    'narration-metrics-session',
    'A Grove',
    'grove-1',
    'Diagnostics world',
    2,
    'thrilling',
    'Narration Metrics World',
    'normal',
    'balanced',
    0,
    0,
    'local',
  );
  db.prepare(
    'INSERT INTO characters (id, sessionId, name, class, species, quirk) VALUES (?, ?, ?, ?, ?, ?)'
  ).run('narration-metrics-character', 'narration-metrics-session', 'Mirela Voss', 'Sorcerer', 'Tiefling', 'glowing eyes');
  db.prepare(`
    INSERT INTO turn_history (
      sessionId,
      characterId,
      narration,
      rollNarration,
      imagePrompt,
      imageSuggested,
      actionAttempt,
      narrationRetried,
      narrationFailed,
      narrationValidationError,
      narrationRetryValidationError
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'narration-metrics-session',
    'narration-metrics-character',
    'Fallback narration appeared.',
    'A retry could not recover the narration.',
    'Shadow grove',
    1,
    'Cast a careful spell',
    1,
    1,
    'No more than two bonus-bearing choices may appear in one turn.',
    'Portal, shortcut, or teleport choices require this turn to complete combat or a difficult challenge.',
  );
}

describe('CLI metrics', () => {
  it('--json returns array of namespace metrics', () => {
    const { stdout, status } = cli('metrics', '--json');
    expect(status).toBe(0);
    const rows = JSON.parse(stdout) as { namespace_id: string; session_count: number }[];
    expect(Array.isArray(rows)).toBe(true);
    expect(rows.every(r => 'namespace_id' in r && 'session_count' in r)).toBe(true);
  });

  it('narration --json returns retried and failed narration diagnostics', () => {
    seedNarrationMetricsTurn();

    const { stdout, status } = cli('metrics', 'narration', '--json');
    expect(status).toBe(0);
    const rows = JSON.parse(stdout) as {
      session_id: string;
      character_name: string;
      narration_retried: boolean;
      narration_failed: boolean;
      narration_retry_validation_error: string;
    }[];
    const row = rows.find(r => r.session_id === 'narration-metrics-session');
    expect(row).toBeTruthy();
    expect(row?.character_name).toBe('Mirela Voss');
    expect(row?.narration_retried).toBe(true);
    expect(row?.narration_failed).toBe(true);
    expect(row?.narration_retry_validation_error).toContain('Portal');
  });

  it('narration --format csv emits analysis-friendly CSV without changing metrics --json', () => {
    seedNarrationMetricsTurn();

    const { stdout, status } = cli('metrics', 'narration', '--format', 'csv', '--failed-only');
    expect(status).toBe(0);
    expect(stdout).toContain('turn_id,session_id,session_name,namespace_id');
    expect(stdout).toContain('narration-metrics-session');
    expect(stdout).toContain('"Portal, shortcut, or teleport choices require this turn to complete combat or a difficult challenge."');

    const metricsJson = cli('metrics', '--json');
    expect(metricsJson.status).toBe(0);
    const rows = JSON.parse(metricsJson.stdout) as { total_turns: number }[];
    expect(Array.isArray(rows)).toBe(true);
    expect(rows.every(row => 'total_turns' in row)).toBe(true);
  });

  it('--since adds windowed counts and excludes turns older than the window', () => {
    seedNarrationMetricsTurn();

    const future = new Date(Date.now() + 60_000).toISOString();
    const { stdout, status } = cli('metrics', '--since', future, '--json');
    expect(status).toBe(0);
    const rows = JSON.parse(stdout) as { namespace_id: string; new_sessions_since: number; turns_since: number }[];
    const local = rows.find(r => r.namespace_id === 'local');
    expect(local?.new_sessions_since).toBe(0);
    expect(local?.turns_since).toBe(0);

    const past = new Date(Date.now() - 60_000).toISOString();
    const sinceStdout = cli('metrics', '--since', past, '--json').stdout;
    const sinceRows = JSON.parse(sinceStdout) as { namespace_id: string; turns_since: number }[];
    const localSince = sinceRows.find(r => r.namespace_id === 'local');
    expect(localSince?.turns_since).toBeGreaterThan(0);
  });

  it('--since counts players and adventures by play, not by sign-in', () => {
    const db = getDb();
    const ns = 'metrics-window';
    const inside = '2024-06-01 12:00:00';
    const outside = '2023-06-01 12:00:00';
    db.prepare("INSERT OR IGNORE INTO namespaces (id, name) VALUES (?, 'Metrics Window')").run(ns);
    const addSession = db.prepare(
      'INSERT INTO sessions (id, scene, sceneId, namespace_id, adventure_status) VALUES (?, ?, ?, ?, ?)'
    );
    const addTurn = db.prepare('INSERT INTO turn_history (sessionId, narration, createdAt) VALUES (?, ?, ?)');
    addSession.run('mw-finished', 'Gate', 'gate-1', ns, 'completed');
    addTurn.run('mw-finished', 'The last door opens.', inside);
    addSession.run('mw-ongoing', 'Road', 'road-1', ns, 'active');
    addTurn.run('mw-ongoing', 'The road goes on.', inside);
    addSession.run('mw-finished-earlier', 'Hall', 'hall-1', ns, 'completed');
    addTurn.run('mw-finished-earlier', 'It ended long ago.', outside);
    const addUsage = db.prepare(
      "INSERT INTO provider_usage (created_at, namespace_id, user_id, kind, endpoint, success, attribution) VALUES (?, ?, ?, 'text', 'chat', 1, ?)"
    );
    addUsage.run(inside, ns, 'player-a', 'verified');
    addUsage.run(inside, ns, 'player-a', 'verified');
    addUsage.run(outside, ns, 'player-b', 'verified');
    addUsage.run(inside, ns, null, 'system');
    addUsage.run(inside, ns, 'player-c', 'system');

    const { stdout, status } = cli('metrics', '--since', '2024-01-01T00:00:00Z', '--json');
    expect(status).toBe(0);
    const rows = JSON.parse(stdout) as {
      namespace_id: string;
      active_users_since: number;
      active_players_since: number;
      adventures_played_since: number;
      adventures_finished_since: number;
    }[];
    const row = rows.find(r => r.namespace_id === ns);
    expect(row).toMatchObject({
      active_users_since: 0,
      active_players_since: 1,
      adventures_played_since: 2,
      adventures_finished_since: 1,
    });
  });

  it('--since and newcomers leave out the freshly seeded onboarding template', () => {
    const db = getDb();
    db.prepare("DELETE FROM turn_history WHERE sessionId IN (SELECT id FROM sessions WHERE namespace_id = 'local')").run();
    db.prepare("DELETE FROM characters WHERE sessionId IN (SELECT id FROM sessions WHERE namespace_id = 'local')").run();
    db.prepare("DELETE FROM sessions WHERE namespace_id = 'local'").run();
    seedOnboarding(db);
    db.prepare("UPDATE sessions SET adventure_status = 'completed' WHERE id = ?").run(ONBOARDING_TEMPLATE_SESSION_ID);
    db.prepare("INSERT INTO users (id, email, namespace_id, created_at) VALUES ('tpl-user', 'tpl@example.com', 'local', datetime('now', '-1 hour'))").run();

    const yesterday = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
    const metrics = cli('metrics', '--since', yesterday, '--json');
    const newcomers = cli('metrics', 'newcomers', '--since', yesterday, '--json');
    db.prepare("DELETE FROM users WHERE id = 'tpl-user'").run();

    const rows = JSON.parse(metrics.stdout) as { namespace_id: string }[];
    expect(rows.find(r => r.namespace_id === 'local')).toMatchObject({
      session_count: 1,
      new_sessions_since: 0,
      turns_since: 0,
      adventures_played_since: 0,
      adventures_finished_since: 0,
    });
    expect(JSON.parse(newcomers.stdout)).toMatchObject({ started: 0, played_5_turns: 0, finished: 0 });
  });

  it('newcomers --json counts each step of the funnel for users created in the window', () => {
    const db = getDb();
    const addNamespace = db.prepare('INSERT INTO namespaces (id, name) VALUES (?, ?)');
    const addUser = db.prepare('INSERT INTO users (id, email, namespace_id, created_at) VALUES (?, ?, ?, ?)');
    const addSession = db.prepare(
      'INSERT INTO sessions (id, scene, sceneId, namespace_id, adventure_status, createdAt) VALUES (?, ?, ?, ?, ?, ?)'
    );
    const addTurn = db.prepare('INSERT INTO turn_history (sessionId, narration, createdAt) VALUES (?, ?, ?)');
    const signedUp = '2031-03-01 09:00:00';
    // Each newcomer gets their own realm; "earlier" signed up before the window.
    for (const name of ['earlier', 'idle', 'starter', 'regular', 'finisher']) {
      addNamespace.run(`nc-${name}`, `Newcomer ${name}`);
      addUser.run(`nc-${name}`, `nc-${name}@example.com`, `nc-${name}`, name === 'earlier' ? '2030-12-01 09:00:00' : signedUp);
    }
    addSession.run('nc-earlier-s', 'Gate', 'gate-1', 'nc-earlier', 'completed', '2031-03-02 09:00:00');
    addTurn.run('nc-earlier-s', 'Done before the window.', '2031-03-02 09:00:00');
    addSession.run('nc-starter-s', 'Road', 'road-1', 'nc-starter', 'active', '2031-03-01 10:00:00');
    addTurn.run('nc-starter-s', 'One step.', '2031-03-01 10:00:00');
    addSession.run('nc-regular-s', 'Hall', 'hall-1', 'nc-regular', 'active', '2031-03-01 10:00:00');
    for (const day of ['01', '01', '01', '02', '02']) {
      addTurn.run('nc-regular-s', 'Another turn.', `2031-03-${day} 11:00:00`);
    }
    addSession.run('nc-finisher-s', 'Cave', 'cave-1', 'nc-finisher', 'completed', '2031-03-01 10:00:00');
    addTurn.run('nc-finisher-s', 'The end.', '2031-03-01 10:00:00');

    const { stdout, status } = cli('metrics', 'newcomers', '--since', '2031-01-01T00:00:00Z', '--json');
    expect(status).toBe(0);
    expect(JSON.parse(stdout)).toEqual({ signed_up: 4, started: 3, played_5_turns: 1, finished: 1, came_back: 1 });
    expect(stdout).not.toContain('@');

    expect(cli('metrics', 'newcomers').status).toBe(1);
  });

  it('narration --since excludes turns older than the window', () => {
    seedNarrationMetricsTurn();

    const future = new Date(Date.now() + 60_000).toISOString();
    const { stdout, status } = cli('metrics', 'narration', '--since', future, '--json');
    expect(status).toBe(0);
    const rows = JSON.parse(stdout) as { session_id: string }[];
    expect(rows.some(r => r.session_id === 'narration-metrics-session')).toBe(false);
  });
});

// ── invite-requests ───────────────────────────────────────────────────────────

describe('CLI invite-requests', () => {
  it('list returns empty message when no requests', () => {
    cli('invite-requests', 'clear');
    const { stdout, status } = cli('invite-requests', 'list');
    expect(status).toBe(0);
    expect(stdout).toContain('No pending');
  });

  it('list --json shows invite requests after they are added', () => {
    inviteRequestRepository.addInviteRequest('cli-invite@example.com', 'Let me in!');
    const { stdout, status } = cli('invite-requests', 'list', '--json');
    expect(status).toBe(0);
    const requests = JSON.parse(stdout) as { email: string }[];
    expect(requests.some(r => r.email === 'cli-invite@example.com')).toBe(true);
  });

  it('clear removes all invite requests', () => {
    const { stdout, status } = cli('invite-requests', 'clear');
    expect(status).toBe(0);
    expect(stdout).toMatch(/Cleared \d+ invite request/);
    expect(cli('invite-requests', 'list', '--json').stdout.trim()).toBe('[]');
  });
});

// ── email-outbox ──────────────────────────────────────────────────────────────

describe('CLI mcp-grants revoke-unused', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const revokedIds = () => getDb().prepare("SELECT id FROM oauth_grants WHERE id LIKE 'cli-%' AND revoked_at IS NOT NULL ORDER BY id").all().map(row => (row as { id: string }).id);

  it('lists on a dry run, then revokes; --days overrides the setting', () => {
    const now = Date.now();
    for (const [id, idleDays] of [['cli-idle-5', 5], ['cli-idle-20', 20]] as const) {
      oauthGrantRepository.insertGrant({ id, user_id: 'u', namespace_id: 'n', client_id: 'c', scopes: 'adventures:play', resource: 'r', created_at: now - idleDays * DAY_MS, expires_at: now + 5 * DAY_MS });
      oauthGrantRepository.touchGrant(id, now - idleDays * DAY_MS);
    }
    const env = { MCP_OAUTH_IDLE_DAYS: '14' };

    const dry = cliWith({ env }, 'mcp-grants', 'revoke-unused', '--dry-run', '--days', '3', '--json');
    expect(JSON.parse(dry.stdout)).toMatchObject({ days: 3, dryRun: true, revoked: 0, grants: [{ id: 'cli-idle-5' }, { id: 'cli-idle-20' }] });
    expect(revokedIds()).toEqual([]);

    const byDefault = cliWith({ env }, 'mcp-grants', 'revoke-unused');
    expect(byDefault.stdout).toContain('cli-idle-20');
    expect(byDefault.stdout).toContain('Disconnected 1 assistant(s) unused for 14 days.');
    expect(revokedIds()).toEqual(['cli-idle-20']);

    expect(cliWith({ env }, 'mcp-grants', 'revoke-unused', '--days=3').status).toBe(0);
    expect(revokedIds()).toEqual(['cli-idle-20', 'cli-idle-5']);
  });

  it('needs --days when the setting is 0', () => {
    const { status, stderr } = cliWith({ env: { MCP_OAUTH_IDLE_DAYS: '0' } }, 'mcp-grants', 'revoke-unused');
    expect(status).not.toBe(0);
    expect(stderr).toContain('--days');
  });
});

describe('CLI email-outbox owner-report', () => {
  const env = { EMAIL_PROVIDER: 'capture', SIGNUP_NOTIFY_EMAIL: 'owner@example.com', ADMIN_EMAIL: '' };
  const args = (key: string) => ['email-outbox', 'owner-report', '--subject', 'Weekly report', '--key', key];
  const rows = (key: string) => getDb().prepare('SELECT * FROM email_outbox WHERE event_key = ?').all(key) as {
    id: number; recipient: string; subject: string; text_body: string; html_body: string;
  }[];

  it('queues stdin once per key for the owner mailbox and prints only the row id', () => {
    const input = 'Realm <Tom & Co>\n5 turns\n';
    const first = cliWith({ env, input }, ...args('report-1'));
    const again = cliWith({ env, input: 'Something else' }, ...args('report-1'));

    const queued = rows('report-1');
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ recipient: 'owner@example.com', subject: 'Weekly report', text_body: input });
    expect(queued[0].html_body).toContain('>Realm &lt;Tom &amp; Co&gt;</p>');
    expect(queued[0].html_body).toContain('>5 turns</p>');
    expect(first).toMatchObject({ status: 0, stdout: `queued ${queued[0].id}\n` });
    expect(again).toMatchObject({ status: 0, stdout: `queued ${queued[0].id}\n` });
  });

  it.each([
    ['no recipient', { SIGNUP_NOTIFY_EMAIL: '' }, 'Hello', 'No owner mailbox'],
    ['no provider', { EMAIL_PROVIDER: 'none' }, 'Hello', 'No owner mailbox'],
    ['an empty body', {}, ' \n', 'empty'],
  ])('exits non-zero with %s', (_name, override, input, message) => {
    const { status, stderr } = cliWith({ env: { ...env, ...override }, input }, ...args('report-refused'));
    expect(status).toBe(1);
    expect(stderr).toContain(message);
    expect(rows('report-refused')).toHaveLength(0);
  });
});
