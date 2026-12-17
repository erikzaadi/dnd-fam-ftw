import { getDb } from '../persistence/database.js';

export type HeroShareRow = {
  id: string;
  session_id: string;
  character_id: string;
  token_digest: string;
  created_by_user_id: string | null;
  created_at: number;
  revoked_at: number | null;
};

export const heroShareRepository = {
  // The hero's current (not revoked) share link, if any.
  getActiveForHero(sessionId: string, characterId: string): HeroShareRow | null {
    return (getDb().prepare('SELECT * FROM hero_shares WHERE session_id = ? AND character_id = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1')
      .get(sessionId, characterId) as HeroShareRow | undefined) ?? null;
  },

  // A link that is still on, by the hash of its token.
  getActiveByDigest(digest: string): HeroShareRow | null {
    return (getDb().prepare('SELECT * FROM hero_shares WHERE token_digest = ? AND revoked_at IS NULL')
      .get(digest) as HeroShareRow | undefined) ?? null;
  },

  insertSync(row: Omit<HeroShareRow, 'revoked_at'>): void {
    getDb().prepare('INSERT INTO hero_shares (id, session_id, character_id, token_digest, created_by_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(row.id, row.session_id, row.character_id, row.token_digest, row.created_by_user_id, row.created_at);
  },

  // Turns off every link of the hero. Returns how many were on.
  revokeAllForHeroSync(sessionId: string, characterId: string, now: number): number {
    return getDb().prepare('UPDATE hero_shares SET revoked_at = ? WHERE session_id = ? AND character_id = ? AND revoked_at IS NULL')
      .run(now, sessionId, characterId).changes;
  },

  deleteForSessionSync(sessionId: string): void {
    getDb().prepare('DELETE FROM hero_shares WHERE session_id = ?').run(sessionId);
  },
};
