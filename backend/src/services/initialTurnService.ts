import { broadcastUpdate } from '../realtime/sessionEvents.js';
import { commitTurn } from '../repositories/turnCommitRepository.js';
import type { SessionState, TurnResult } from '../types.js';
import { AiDmService } from './aiDmService.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { buildAdventureDirective, withProposedSceneGoal } from './adventureLifecycleService.js';
import { applyTensionPolicy } from './tensionPolicy.js';

// Generates and atomically commits a session's opening turn. Shared by the manual
// start route and instant start so both follow the same ownership rules.
export const generateAndCommitInitialTurn = async (params: {
  sessionId: string;
  operationId?: string;
}): Promise<{ turn: TurnResult; state: SessionState } | null> => {
  const { sessionId, operationId } = params;
  const session = await sessionRepository.getSession(sessionId);
  if (!session) {
    return null;
  }

  const directive = buildAdventureDirective(session);
  const initialTurn = await AiDmService.generateTurnResult({
    ...session,
    ...(directive && { adventureDirective: directive }),
    characterId: '',
    actionAttempt: 'Adventure begins!',
    actionResult: { success: true, roll: 20, statUsed: 'none' },
  });

  // The opening turn is low or medium unless an encounter is already active.
  initialTurn.currentTensionLevel = applyTensionPolicy({
    proposed: initialTurn.currentTensionLevel,
    previousLevels: [],
    previousSession: session,
    newState: session,
    isOpening: true,
  });

  const state: SessionState = {
    ...session,
    turn: Math.max(session.turn, 2),
    lastChoices: initialTurn.choices,
    ...(session.adventure && { adventure: withProposedSceneGoal(session.adventure, initialTurn.sceneGoal) }),
  };
  const { turnId, revision } = commitTurn({
    sessionId,
    expectedRevision: session.revision ?? 0,
    state,
    turn: initialTurn,
    characterId: null,
    operationId,
    completeOperation: true,
  });
  initialTurn.id = turnId;
  state.revision = revision;
  broadcastUpdate(sessionId, 'turn_complete', { session: state, turnResult: initialTurn, operationId, revision });
  return { turn: initialTurn, state };
};
