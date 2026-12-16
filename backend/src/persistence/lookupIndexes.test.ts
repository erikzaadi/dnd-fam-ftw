import os from 'os';
import path from 'path';
import fs from 'fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb, initializeDatabase } from './database.js';
import { migrate } from './migrations.js';

// Parent-id lookups (#192): the Home page's party per adventure and loading an adventure's
// heroes, inventory and choices must search an index, not scan the table.

const DB_PATH = path.join(os.tmpdir(), `dnd-lookup-indexes-test-${Date.now()}.sqlite`);

beforeAll(() => {
  process.env.SQLITE_DB_PATH = DB_PATH;
  process.env.OPENAI_BASE_URL = 'http://127.0.0.1:1';
  process.env.OPENAI_API_KEY = 'test-invalid-key';
  initializeDatabase();
});

afterAll(() => {
  fs.rmSync(DB_PATH, { force: true });
});

const plan = (sql: string): string => (getDb().prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[])
  .map(row => row.detail)
  .join('\n');

describe('lookup indexes', () => {
  it('runs again on a database that already has them', () => {
    expect(() => migrate(getDb())).not.toThrow();
  });

  it.each([
    ['characters by adventure', "SELECT * FROM characters WHERE sessionId = 's1'", 'idx_characters_session'],
    ['party in list order', "SELECT name FROM characters WHERE sessionId = 's1' ORDER BY rowid", 'idx_characters_session'],
    ['inventory by hero', "SELECT * FROM inventory WHERE characterId = 'c1'", 'idx_inventory_character'],
    ['choices by turn', 'SELECT * FROM turn_choices WHERE turnId = 1 ORDER BY rowid', 'idx_turn_choices_turn'],
    ['adventures in a realm', "SELECT id FROM sessions WHERE namespace_id = 'n1'", 'idx_sessions_namespace'],
    ['members of a realm', "SELECT COUNT(*) FROM user_namespaces WHERE namespace_id = 'n1'", 'idx_user_namespaces_namespace'],
  ])('searches %s by index', (_label, sql, index) => {
    const detail = plan(sql);
    expect(detail).toContain(`INDEX ${index}`);
    expect(detail).not.toMatch(/^SCAN /m);
  });
});
