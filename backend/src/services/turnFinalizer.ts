import { broadcastSessionChanged, broadcastUpdate } from '../realtime/sessionEvents.js';
import { devLog } from '../lib/devLog.js';
import { commitTurn } from '../repositories/turnCommitRepository.js';
import type { ActionAttempt, AdventureResolution, ServerTurnResult, SessionState, TurnResult } from '../types.js';
import { advanceArcAfterTurn, encounterResolvedThisTurn, tickSceneClock } from './adventureLifecycleService.js';
import { awardPartyXp, awardSupportXp, heroesReachingMaxLevel, levelChanges, npcDealEvent, recordStoryXp, recordSupportXpPaid, supportXpScene, turnSupportXpHeroIds, turnXpAwards, withMaxLevelNarration, type StoryXpEvent } from './heroXpService.js';
import { clearMakers, unpaidMakerIds, usedMakerItems } from './itemMakers.js';
import { decidePartyWipeOutcome } from './partyRecoveryService.js';
import { computeBuffChanges, computeEncounterEnemyChanges, computeHpChanges, computeInventoryChanges, getTurnEncounterId } from './turnChangeService.js';
import { queueCompletedTurnSideEffects } from './turnSideEffectService.js';
import type { TurnActionRejection } from './turnActionInput.js';
import { logTurnDiagnostics, type TurnDiagnostics, type TurnDiagnosticsRecord } from './turnDiagnostics.js';

export type TurnActionResult =
  | {
      ok: true;
      body: {
        actionAttempt: ActionAttempt;
        turnResult: TurnResult;
        session: SessionState;
      };
      revision: number;
      // Set when the committed turn wiped the party and a rescue turn must follow
      // inside the same operation before it completes.
      pendingRecovery?: 'intervention' | 'sanctuary';
      // Set when the committed turn resolved the chapter: the ending follows in the same operation.
      pendingConclusion?: AdventureResolution;
      // Set when the operation stayed open for the next AI hero's turn (#647).
      runContinues?: true;
      // Plan 4 comparison record (strategy, stages, repairs). Internal only.
      diagnostics?: TurnDiagnosticsRecord;
      queueSideEffects?: () => void;
    }
  | TurnActionRejection;

export type FinalizeTurnParams = {
  sessionId: string;
  namespaceId: string | undefined;
  operationId?: string;
  // Session as loaded before this action; diffs, revision check and arc progress use it.
  previousSession: SessionState;
  // Validated next state from the engine.
  newState: SessionState;
  turnResult: ServerTurnResult;
  actingCharId: string;
  actionAttempt: ActionAttempt;
  // The action was a suggested combo choice (its helper can earn support XP).
  comboChoice?: boolean;
  // Item-use turns: the item the hero used.
  usedItemId?: string;
  // Riddles the server checked as solved this turn. NPC deals are found here, from the
  // inventory changes.
  storyXpEvents?: StoryXpEvent[];
  turnStart: number;
  llmMs: number;
  // Prefix for step logs (e.g. 'item-').
  stepLabel: string;
  diagnostics?: TurnDiagnostics;
  // Extra writes committed in the same transaction as the turn (e.g. a solved riddle).
  additionalWrites?: (revision: number, turnId: number) => void;
  // The AI played this turn for its AI hero (#376): stored on the history row.
  playedByAi?: boolean;
  // A run of AI turns (#647): asked with the state about to be committed; true keeps the operation open.
  continuesAfter?: (state: SessionState) => boolean;
};

const logStep = (sessionId: string, step: string, start: number, details = ''): number => {
  const now = Date.now();
  devLog.log(`[Turn] step session=${sessionId} ${step} durationMs=${now - start}${details ? ` ${details}` : ''}`);
  return now;
};

// The one finalizer for every player turn (suggested, free text, item use/give):
// diffs, encounter linkage, party-wipe decision, chapter progress, one atomic commit,
// completion events and enrichment scheduling. Action-specific resolution (dice,
// bonuses, AI generation, repairs) happens before this in turnService.
export const finalizeTurn = ({
  sessionId,
  namespaceId,
  operationId,
  previousSession,
  newState,
  turnResult,
  actingCharId,
  actionAttempt,
  comboChoice,
  usedItemId,
  storyXpEvents,
  turnStart,
  llmMs,
  stepLabel,
  diagnostics,
  additionalWrites,
  playedByAi,
  continuesAfter,
}: FinalizeTurnParams): TurnActionResult => {
  let stepStart = Date.now();
  turnResult.lastAction = actionAttempt;
  if (playedByAi) {
    turnResult.playedByAi = true;
    // An AI hero never wins the moment (#376), whatever narration reported.
    turnResult.objectiveOutcome = null;
    turnResult.sceneGoalAchieved = false;
  }
  turnResult.characterId = actingCharId;
  turnResult.encounterId = getTurnEncounterId(previousSession, newState);
  turnResult.hpChanges = computeHpChanges(previousSession.party, newState.party);
  turnResult.inventoryChanges = computeInventoryChanges(previousSession.party, newState.party);
  turnResult.buffChanges = computeBuffChanges(previousSession.party, newState.party, actingCharId);
  turnResult.encounterEnemyChanges = computeEncounterEnemyChanges(previousSession.encounterState, newState.encounterState);
  stepStart = logStep(sessionId, `${stepLabel}compute-diffs`, stepStart);

  const wipeOutcome = decidePartyWipeOutcome(newState);
  if (wipeOutcome === 'game_over') {
    devLog.log('[GameOver] Party wiped with no rescues remaining - campaign over');
    newState.gameOver = true;
  }
  const pendingRecovery = wipeOutcome === 'intervention' || wipeOutcome === 'sanctuary' ? wipeOutcome : undefined;

  // Chapter progress moves atomically with the turn. A wipe never resolves the chapter:
  // rescue/game-over rules take precedence and no ending follows the same operation.
  let pendingConclusion: AdventureResolution | undefined;
  if (previousSession.adventure) {
    const { actionResult } = actionAttempt;
    const advanced = advanceArcAfterTurn(previousSession.adventure, {
      countsAsPlayerAction: true,
      actingCharacterId: actingCharId,
      partySize: newState.party.length,
      rollSucceeded: actionResult.statUsed === 'none' ? (actionResult.success ? null : false) : actionResult.success,
      objectiveOutcome: turnResult.objectiveOutcome,
      sceneGoal: turnResult.sceneGoal,
      sceneClockConsequence: turnResult.sceneClockConsequence,
      // A fight is not walking away from the goal, and a failed narrator could not report.
      sceneGoalAttempted: turnResult.sceneGoalAttempted || turnResult.narrationFailed || previousSession.encounterState?.status === 'active',
      sceneGoalAchieved: turnResult.sceneGoalAchieved,
      tickedSceneGoal: tickSceneClock(previousSession.adventure.sceneGoal, actionAttempt)?.goal,
      encounterResolvedThisTurn: encounterResolvedThisTurn(previousSession.encounterState, newState.encounterState),
      partyWiped: wipeOutcome !== 'none',
      narrationFailed: turnResult.narrationFailed ?? false,
      ...(playedByAi && { playedByAi: true }),
    });
    newState.adventure = turnResult.partyRallyScope
      ? { ...advanced.progress, partyRallyScope: turnResult.partyRallyScope }
      : advanced.progress;
    pendingConclusion = pendingRecovery || wipeOutcome === 'game_over' ? undefined : advanced.resolution;
    if (pendingConclusion) {
      // No suggestions after the decisive turn: the ending is next.
      turnResult.choices = [];
      newState.lastChoices = [];
    }
  }

  // Hero XP (long-lived adventures only) lands in the same commit as the turn, so a
  // replayed request, which returns the committed turn, cannot award it twice.
  // The support award (one hero, once per encounter) is recorded on the encounter in
  // the same commit, so the per-encounter cap holds across retries and reloads.
  const partyBeforeXp = newState.party;
  const inSupportScene = supportXpScene(previousSession.adventure?.format, previousSession.encounterState);
  const makerItems = inSupportScene ? usedMakerItems(previousSession.party, actingCharId, actionAttempt, usedItemId) : [];
  newState.party = clearMakers(newState.party, makerItems);
  const supportHeroIds = turnSupportXpHeroIds({
    format: previousSession.adventure?.format,
    previousEncounter: previousSession.encounterState,
    actingCharId,
    partyBefore: previousSession.party,
    partyAfter: newState.party,
    actionResult: actionAttempt.actionResult,
    comboChoice,
  }).concat(unpaidMakerIds(makerItems, previousSession.encounterState));
  newState.encounterState = recordSupportXpPaid(previousSession.encounterState, newState.encounterState, supportHeroIds);
  // Riddles and NPC deals are recorded on the chapter in every format (for a later
  // switch to long-lived) and paid at once only when long-lived.
  const deal = npcDealEvent({
    partyBefore: previousSession.party,
    partyAfter: newState.party,
    turnResult,
    actionResult: actionAttempt.actionResult,
  });
  const storyEvents = [...(storyXpEvents ?? []), ...(deal ? [deal] : [])];
  const story = newState.adventure && storyEvents.length ? recordStoryXp(newState.adventure, storyEvents) : undefined;
  if (story) {
    newState.adventure = story.progress;
  }
  newState.party = awardPartyXp(newState.party, [
    ...turnXpAwards({
      format: previousSession.adventure?.format,
      previousEncounter: previousSession.encounterState,
      nextEncounter: newState.encounterState,
      resolution: pendingConclusion,
    }),
    ...(story?.awards ?? []),
  ]);
  newState.party = awardSupportXp(newState.party, supportHeroIds);
  const levelUps = levelChanges(partyBeforeXp, newState.party);
  if (levelUps.length > 0) {
    turnResult.levelChanges = levelUps;
  }
  turnResult.narration = withMaxLevelNarration(turnResult.narration, heroesReachingMaxLevel(partyBeforeXp, newState.party));

  const runContinues = wipeOutcome === 'none' && !pendingConclusion && !!continuesAfter?.(newState);
  const { turnId, revision } = commitTurn({
    sessionId,
    expectedRevision: previousSession.revision ?? 0,
    state: newState,
    turn: turnResult,
    characterId: actingCharId,
    operationId,
    completeOperation: !pendingRecovery && !pendingConclusion && !runContinues,
    continuingPhase: pendingRecovery ? 'recovering' : pendingConclusion ? 'concluding' : 'resolving',
    additionalWrites,
  });
  turnResult.id = turnId;
  newState.revision = revision;
  logStep(sessionId, `${stepLabel}commit`, stepStart, `turnId=${turnId} revision=${revision}`);

  devLog.log(`[Turn] broadcast session=${sessionId} turnId=${turnResult.id}`);
  broadcastUpdate(sessionId, 'turn_complete', {
    session: newState,
    turnResult,
    operationId,
    revision,
    ...(pendingRecovery && { recovering: true }),
    ...(pendingConclusion && { concluding: true }),
  });
  if (wipeOutcome === 'game_over') {
    broadcastUpdate(sessionId, 'game_over', { session: newState, operationId, revision });
  }
  broadcastSessionChanged(namespaceId, sessionId, 'updated');
  logStep(sessionId, `${stepLabel}total`, turnStart, `turnId=${turnResult.id}`);
  if (diagnostics) {
    logTurnDiagnostics({
      sessionId,
      operationId,
      turnId,
      baseRevision: previousSession.revision ?? 0,
      revision,
      totalMs: Date.now() - turnStart,
      record: diagnostics.record,
      agents: turnResult.agentDiagnostics,
      narrationFailed: turnResult.narrationFailed ?? false,
      choicesFailed: turnResult.choicesFailed ?? false,
    });
  }
  console.log(`[Metrics] turn_complete session=${sessionId} turn=${previousSession.turn} workflow=agentic totalMs=${Date.now() - turnStart} llmMs=${llmMs} retried=${turnResult.narrationRetried ?? false} failed=${turnResult.narrationFailed ?? false} choicesFailed=${turnResult.choicesFailed ?? false} choicesEscalated=${turnResult.choicesEscalated ?? false}`);

  return {
    ok: true,
    body: { actionAttempt, turnResult, session: newState },
    revision,
    ...(pendingRecovery && { pendingRecovery }),
    ...(pendingConclusion && { pendingConclusion }),
    ...(runContinues && { runContinues }),
    ...(diagnostics && { diagnostics: diagnostics.record }),
    // Enrichment runs for every turn kind, including item turns.
    queueSideEffects: () => queueCompletedTurnSideEffects({
      sessionId,
      namespaceId,
      previousSession,
      newState,
      turnResult,
    }),
  };
};
