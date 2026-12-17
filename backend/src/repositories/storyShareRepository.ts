import { getDb } from '../persistence/database.js';

export type StoryShareRow = {
  id: string;
  session_id: string;
  token_digest: string;
  created_by_user_id: string | null;
  created_at: number;
  revoked_at: number | null;
};

export const storyShareRepository = {
  // The adventure's current (not revoked) share link, if any.
  getActiveForSession(sessionId: string): StoryShareRow | null {
    return (getDb().prepare('SELECT * FROM story_shares WHERE session_id = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1')
      .get(sessionId) as StoryShareRow | undefined) ?? null;
  },

  // A link that is still on, by the hash of its token.
  getActiveByDigest(digest: string): StoryShareRow | null {
    return (getDb().prepare('SELECT * FROM story_shares WHERE token_digest = ? AND revoked_at IS NULL')
      .get(digest) as StoryShareRow | undefined) ?? null;
  },

  insertSync(row: Omit<StoryShareRow, 'revoked_at'>): void {
    getDb().prepare('INSERT INTO story_shares (id, session_id, token_digest, created_by_user_id, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(row.id, row.session_id, row.token_digest, row.created_by_user_id, row.created_at);
  },

  // Turns off every link of the adventure. Returns how many were on.
  revokeAllForSessionSync(sessionId: string, now: number): number {
    return getDb().prepare('UPDATE story_shares SET revoked_at = ? WHERE session_id = ? AND revoked_at IS NULL')
      .run(now, sessionId).changes;
  },

  deleteForSessionSync(sessionId: string): void {
    getDb().prepare('DELETE FROM story_shares WHERE session_id = ?').run(sessionId);
  },
};
