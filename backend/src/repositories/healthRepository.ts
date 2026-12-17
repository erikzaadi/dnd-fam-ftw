import { getDb } from '../persistence/database.js';

export const healthRepository = {
  /** Cheap read for /health: proves the database answers and returns how many one-time migrations have run. */
  checkDatabase(): { migrations: number } {
    const db = getDb();
    db.prepare('SELECT 1').get();
    const row = db.prepare('SELECT COUNT(*) AS count FROM applied_migrations').get() as { count: number };
    return { migrations: Number(row.count) };
  },
};
