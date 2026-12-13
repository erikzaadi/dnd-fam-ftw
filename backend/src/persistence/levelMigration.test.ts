import os from 'os';
import path from 'path';
import fs from 'fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb, initializeDatabase } from './database.js';
import { migrate } from './migrations.js';

const DB_PATH = path.join(os.tmpdir(), `dnd-level-migration-test-${Date.now()}.sqlite`);

beforeAll(() => {
  process.env.SQLITE_DB_PATH = DB_PATH;
  process.env.OPENAI_BASE_URL = 'http://127.0.0.1:1';
  process.env.OPENAI_API_KEY = 'test-invalid-key';
  initializeDatabase();
});

afterAll(() => {
  fs.rmSync(DB_PATH, { force: true });
});

type Row = { id: string; level: number; xp: number; hp: number; max_hp: number };

describe('level_2_at_50_xp migration', () => {
  it('raises heroes stored at level 1 with 50 to 149 XP to level 2, once, with +2 max HP', () => {
    const db = getDb();
    db.prepare("INSERT INTO sessions (id, scene, sceneId) VALUES ('s-level', 'A road', 'scene-1')").run();
    const insert = db.prepare("INSERT INTO characters (id, sessionId, name, class, species, quirk, hp, max_hp, status, level, xp) VALUES (?, 's-level', ?, 'Rogue', 'Halfling', 'Hums', ?, 10, ?, ?, ?)");
    insert.run('low', 'Low', 10, 'active', 1, 49);
    insert.run('mid', 'Mid', 7, 'active', 1, 75);
    insert.run('downed', 'Downed', 0, 'downed', 1, 100);
    insert.run('already', 'Already', 12, 'active', 2, 150);

    db.prepare("DELETE FROM applied_migrations WHERE name = 'level_2_at_50_xp'").run();
    migrate(db);

    const rows = () => db.prepare("SELECT id, level, xp, hp, max_hp FROM characters WHERE sessionId = 's-level' ORDER BY id").all() as Row[];
    expect(rows()).toEqual([
      { id: 'already', level: 2, xp: 150, hp: 12, max_hp: 10 },
      { id: 'downed', level: 2, xp: 100, hp: 0, max_hp: 12 },
      { id: 'low', level: 1, xp: 49, hp: 10, max_hp: 10 },
      { id: 'mid', level: 2, xp: 75, hp: 9, max_hp: 12 },
    ]);

    // Once only: running migrations again changes nothing.
    db.prepare("UPDATE characters SET level = 1 WHERE id = 'mid'").run();
    migrate(db);
    expect(rows().find(row => row.id === 'mid')).toEqual({ id: 'mid', level: 1, xp: 75, hp: 9, max_hp: 12 });
  });
});
