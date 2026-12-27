import { runBackground } from '../middleware/runBackground.js';
import type { StoredOperation } from '../repositories/operationRepository.js';
import { concludeAdventure } from './adventureConclusionService.js';
import { resolvePartyRecovery } from './partyRecoveryService.js';
import { runSessionOperation, type OperationFailure } from './sessionOperationService.js';
import type { SessionState } from '../types.js';
import { executeTurnAction, type TurnActionOptions, type TurnActionRequest } from './turnService.js';

// More turns in the same operation (#647: AI heroes played in a row).
export type TurnFollowUps = {
  // Asked with the state each turn commits; true keeps the operation open for next().
  continuesAfter: (state: SessionState) => boolean;
  next: (operationId: string) => Promise<{ ok: true; request: TurnActionRequest } | { ok: false; failure: OperationFailure }>;
};

// Runs an accepted action operation in the background: the turn, then any ending or
// party-recovery follow-up it triggered, then side effects. Shared by the REST action
// route and MCP confirm_action. Results reach views through SSE and stay readable from
// the snapshot and operation endpoints, independent of the caller's connection.
export const runAcceptedTurnAction = (
  operation: StoredOperation,
  sessionId: string,
  namespaceId: string,
  request: TurnActionRequest,
  { followUps, ...firstTurnOptions }: Omit<TurnActionOptions, 'operationId' | 'continuesAfter'> & { followUps?: TurnFollowUps } = {},
): void => {
  runBackground(`action session=${sessionId} operation=${operation.id}`, () => runSessionOperation(operation, async () => {
    let nextRequest = request;
    let options = firstTurnOptions;
    for (;;) {
      const result = await executeTurnAction(sessionId, namespaceId, nextRequest, { ...options, operationId: operation.id, continuesAfter: followUps?.continuesAfter });
      if (!result.ok) {
        return {
          error: String(result.body.error ?? 'turn_failed'),
          message: String(result.body.message ?? result.body.error ?? 'Something went wrong. Please try again.'),
        };
      }
      if (result.pendingConclusion) {
        await concludeAdventure({
          sessionId,
          namespaceId,
          operationId: operation.id,
          resolution: result.pendingConclusion,
        });
      }
      if (result.pendingRecovery) {
        await resolvePartyRecovery({
          sessionId,
          namespaceId,
          operationId: operation.id,
          outcome: result.pendingRecovery,
          wipedState: result.body.session,
          revision: result.revision,
        });
      }
      result.queueSideEffects?.();
      if (!result.runContinues || !followUps) {
        return;
      }
      const next = await followUps.next(operation.id);
      if (!next.ok) {
        return next.failure;
      }
      nextRequest = next.request;
      // A family hint is for the first turn only.
      options = { ...firstTurnOptions, hintedIdea: undefined };
    }
  }));
};
