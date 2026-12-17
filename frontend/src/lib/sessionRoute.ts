import type { SessionPreview } from '../types';

// Where a Home card's main button goes: heroes first, the story for a live adventure,
// the recap for a fallen one.
export function getSessionEntryPath(session: Pick<SessionPreview, 'id' | 'party' | 'gameOver'>): string {
  if (session.party.length === 0) {
    return `/session/${session.id}/assembly`;
  }
  if (session.gameOver) {
    return getRecapPath(session.id);
  }
  return `/session/${session.id}`;
}

export function getRecapPath(sessionId: string): string {
  return `/session/${sessionId}/recap`;
}

export function getCarModePath(sessionId: string): string {
  return `/session/${sessionId}/car`;
}
