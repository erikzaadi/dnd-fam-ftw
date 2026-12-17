import { sessionRepository } from '../repositories/sessionRepository.js';
import { turnHistoryRepository } from '../repositories/turnHistoryRepository.js';
import { operationRepository, toPublicOperation } from '../repositories/operationRepository.js';
import { toPublicSession, toPublicTurn } from './sessionProjection.js';
import type { SessionSnapshot } from '../types.js';

// Reads session, history and operation state until the revision is stable, so a
// reconnecting client never mixes a newer session with older history (or vice versa).
// Shared by the REST snapshot route and MCP get_adventure. historyLimit: only the latest turns.
export const readCoherentSnapshot = async (sessionId: string, historyLimit?: number): Promise<SessionSnapshot | null> => {
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = sessionRepository.getRevision(sessionId);
    if (before === undefined) {
      return null;
    }
    const [session, { turns, olderCount }] = await Promise.all([
      sessionRepository.getSession(sessionId),
      historyLimit === undefined
        ? turnHistoryRepository.getTurnHistory(sessionId).then(all => ({ turns: all, olderCount: 0 }))
        : turnHistoryRepository.getTurnHistoryPage(sessionId, { limit: historyLimit }),
    ]);
    const activeOperation = toPublicOperation(operationRepository.getActive(sessionId));
    const latestOperation = toPublicOperation(operationRepository.getLatest(sessionId));
    if (!session) {
      return null;
    }
    if (sessionRepository.getRevision(sessionId) === before) {
      return { revision: before, session: toPublicSession(session), history: turns.map(toPublicTurn), olderCount, activeOperation, latestOperation };
    }
  }
  return null;
};
