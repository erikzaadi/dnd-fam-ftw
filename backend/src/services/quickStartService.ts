import { pickWorldSeed } from '../data/instantStartArchetypes.js';
import { createQuickStartId } from '../lib/ids.js';
import { getDb } from '../persistence/database.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import type { ImagePolicy, SessionState } from '../types.js';
import { buildInstantStartParty, runInstantStartBackground } from './instantStartService.js';
import { assertAdventureCap } from './paidWorkAdmission.js';
import { acceptSessionOperation } from './sessionOperationService.js';

// The two one-tap starts, shared by the website routes and the MCP tools:
// "Quick Start: Roll the Bones" (instant start: random world, pace and party, opening
// generated) and "Get Me Rollin'" (clone of the onboarding campaign, opening copied).
// Both throw AdventureCapReached when the realm is full; the cap is checked in the insert.

// A new session with a random world seed, pace and ready party. No opening yet.
export const createInstantStartSession = async (namespaceId: string, options: {
  savingsMode: boolean;
  imagePolicy?: ImagePolicy;
  sessionId?: string;
}): Promise<SessionState> => {
  const seed = pickWorldSeed();
  const session = await sessionRepository.createSession(
    seed.worldDescription,
    'normal',
    options.savingsMode,
    namespaceId,
    Math.random() < 0.5 ? 'fast' : 'balanced',
    undefined,
    seed.displayName,
    options.sessionId ?? createQuickStartId(),
    undefined,
    options.imagePolicy,
    () => assertAdventureCap(namespaceId),
  );
  session.party = buildInstantStartParty(session.id);
  session.activeCharacterId = session.party[0].id;
  await sessionRepository.updateSession(session.id, session);
  return session;
};

// Accepts the opening as an operation and runs it (campaign brief, origin story, turn 1)
// in the background. A replayed requestId returns the existing operation and runs nothing.
export const startInstantStartOpening = (session: SessionState, namespaceId: string, requestId?: string, options: { dmPrepGiven?: boolean } = {}) => {
  const acceptance = acceptSessionOperation({
    sessionId: session.id,
    namespaceId,
    kind: 'start',
    ...(requestId && { requestId }),
    payload: { kind: 'start' },
  });
  if (acceptance.type === 'accepted') {
    const seed = { displayName: session.displayName, worldDescription: session.worldDescription ?? '' };
    void runInstantStartBackground(session.id, session, namespaceId, seed, acceptance.operation, options);
  }
  return acceptance;
};

export const cloneOnboardingAdventure = (namespaceId: string, sessionId?: string): string =>
  getDb().transaction(() => {
    assertAdventureCap(namespaceId);
    return sessionRepository.cloneOnboardingSession(namespaceId, sessionId);
  })();
