import type { ActionAttempt, Choice, SceneMomentum, ScenePressure, SessionState, TurnResult } from '../types.js';
import { availableEncounterSeeds } from '../lib/encounterSeeds.js';

const PRESSURE_RE = /\b(ambush|battle|boss|brawl|challenge|chase|combat|conflict|defeat|disarm|duel|enemy|fight|foe|guardian|hazard|monster|obstacle|puzzle|riddle|ritual|sneak|spectral|strike|trap|wolf|wolves)\b/i;
const COMBAT_RE = /\b(ambush|attack|battle|boss|brawl|combat|duel|enemy|fight|foe|monster|strike|wolf|wolves)\b/i;
const RESOLVED_PRESSURE_RE = /\b(last (?:of the )?(?:enemy|enemies|foe|foes|cultists?|shadowkin|shadows?) (?:is |are )?(?:defeated|vanquished|banished|gone|falls?|collapses?)|(?:enemy|enemies|foe|foes|cultists?|shadowkin|shadows?) (?:are |is )?(?:defeated|vanquished|banished)|path (?:ahead )?(?:is )?(?:clear|opens?|reveals?)|with the .* (?:defeated|vanquished|banished)|victorious)\b/i;

const GENERIC_CHOICE_RE = /\b(attack|strike|search|inspect|look|wait|listen|rest|discuss)\b/i;

function normalizeChoiceLabel(label: string): string {
  return label.toLowerCase().replace(/[^\p{Letter}\p{Number}]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

function actionPressureKind(actionAttempt: string, currentScene: string): ScenePressure['kind'] {
  const currentText = `${actionAttempt} ${currentScene}`;
  if (COMBAT_RE.test(currentText)) {
    return 'combat';
  }
  if (PRESSURE_RE.test(currentText)) {
    return 'challenge';
  }
  return 'unknown';
}

export function turnPressureKind(turn: TurnResult): ScenePressure['kind'] {
  const text = [
    turn.narration,
    turn.lastAction?.actionAttempt,
    turn.rollNarration,
    ...(turn.choices ?? []).map(choice => `${choice.label} ${choice.narration ?? ''}`),
  ].join(' ');

  if (RESOLVED_PRESSURE_RE.test(text)) {
    return 'calm';
  }
  if (COMBAT_RE.test(text)) {
    return 'combat';
  }
  // High tension alone is not a challenge: the narrator sets it, and counting it here
  // would tell the next turn to keep tension high, so the loop would feed itself.
  if (PRESSURE_RE.test(text)) {
    return 'challenge';
  }
  if (turn.currentTensionLevel === 'low') {
    return 'calm';
  }
  return 'unknown';
}

type EncounterContext = Pick<SessionState, 'encounterState' | 'pastEncounters'>;

// Drops turns from before the last encounter ended (up to and including its final
// turn), so a finished fight no longer counts toward scene pressure.
export function turnsSinceLastEncounterEnded(history: TurnResult[], encounters?: EncounterContext): TurnResult[] {
  if (!encounters) {
    return history;
  }
  const endedIds = new Set((encounters.pastEncounters ?? []).map(e => e.id));
  if (encounters.encounterState && encounters.encounterState.status !== 'active') {
    endedIds.add(encounters.encounterState.id);
  }
  if (endedIds.size === 0) {
    return history;
  }
  let lastEndedIndex = -1;
  history.forEach((turn, index) => {
    if (turn.encounterId && endedIds.has(turn.encounterId)) {
      lastEndedIndex = index;
    }
  });
  return history.slice(lastEndedIndex + 1);
}

export function buildScenePressure(
  history: TurnResult[],
  currentAction: ActionAttempt,
  currentScene: string,
  encounters?: EncounterContext,
): ScenePressure {
  const recent = turnsSinceLastEncounterEnded(history, encounters).slice(-4);
  const previousTensionLevels = recent
    .map(turn => turn.currentTensionLevel)
    .filter((level): level is ScenePressure['previousTensionLevels'][number] => !!level);
  const recentKinds = recent.map(turnPressureKind);
  const currentKind = actionPressureKind(currentAction.actionAttempt, currentScene);
  const kind: ScenePressure['kind'] = currentKind !== 'unknown'
    ? currentKind
    : recentKinds.find(k => k === 'combat') ?? recentKinds.find(k => k === 'challenge') ?? recentKinds.at(-1) ?? 'unknown';
  const pressureTurns = [...recentKinds, currentKind].filter(k => k === 'combat' || k === 'challenge').length;
  const successfulPressureTurns = recent.filter(turn => {
    const lastAction = turn.lastAction;
    return !!lastAction?.actionResult.success && (turnPressureKind(turn) === 'combat' || turnPressureKind(turn) === 'challenge');
  }).length + (currentAction.actionResult.success && (currentKind === 'combat' || currentKind === 'challenge') ? 1 : 0);
  return {
    kind,
    pressureTurns,
    successfulPressureTurns,
    previousTensionLevels,
    reason: 'Scene pressure computed.',
  };
}

function turnsSinceKind(history: TurnResult[], kind: ScenePressure['kind']): number {
  const index = history.slice().reverse().findIndex(turn => turnPressureKind(turn) === kind);
  return index === -1 ? history.length + 1 : index + 1;
}

function countSameSceneTurns(history: TurnResult[], kind: ScenePressure['kind']): number {
  let count = 1;
  for (const turn of history.slice().reverse()) {
    if (turnPressureKind(turn) !== kind) {
      break;
    }
    count++;
  }
  return count;
}

function countStaleChoices(choices: readonly Choice[]): number {
  const labels = choices.map(choice => normalizeChoiceLabel(choice.label));
  const uniqueLabels = new Set(labels);
  const repeatedLabels = labels.length - uniqueLabels.size;
  const genericLabels = labels.filter(label => GENERIC_CHOICE_RE.test(label)).length;
  return repeatedLabels + genericLabels;
}

// advance_campaign on every calm turn piles one new door on top of the next and the goal
// never arrives. After one, the next two turns are left for its payoff to land. The
// directive is not stored, so earlier turns of the same-kind run are replayed with the
// choices each was offered (ignoring turns where a stronger directive won).
const ADVANCE_COOLDOWN_TURNS = 2;
const ADVANCE_REPLAY_LIMIT = 8;

function advanceCampaignNow(history: TurnResult[], session: SessionState, sameSceneTurns: number, staleThreshold: number): boolean {
  const choicesOffered = (turnsAgo: number): readonly Choice[] =>
    turnsAgo === 0 ? session.lastChoices : (history.at(-1 - turnsAgo)?.choices ?? []);
  let turnsSinceAdvance = ADVANCE_COOLDOWN_TURNS + 1;
  let advancedNow = false;
  for (let turnsAgo = Math.min(sameSceneTurns - 1, ADVANCE_REPLAY_LIMIT); turnsAgo >= 0; turnsAgo--) {
    const due = countStaleChoices(choicesOffered(turnsAgo)) >= 2 || sameSceneTurns - turnsAgo >= staleThreshold;
    advancedNow = due && turnsSinceAdvance > ADVANCE_COOLDOWN_TURNS;
    turnsSinceAdvance = advancedNow ? 1 : turnsSinceAdvance + 1;
  }
  return advancedNow;
}

function isDifficultChallenge(action: ActionAttempt, pressure: ScenePressure, currentActionKind: ScenePressure['kind']): boolean {
  return action.actionResult.success &&
    currentActionKind === 'challenge' &&
    pressure.kind === 'challenge' &&
    (action.actionResult.difficultyTarget ?? 0) >= 13;
}

function suggestedNextBeatFor(input: {
  directive: SceneMomentum['directive'];
  pressure: ScenePressure;
  justCompletedDifficultChallenge: boolean;
  pendingSeedName?: string;
  attackWithoutFight?: boolean;
  gameMode?: string;
}): string {
  if (input.directive === 'victory_exit') {
    if (input.gameMode === 'zug-ma-geddon') {
      return 'New enemies arrive immediately - set suggestedEncounterStart now with fresh combatants. There is no pause between battles in zug-ma-geddon.';
    }
    if (input.gameMode === 'fast') {
      return 'Carry the party out of the defeated encounter - new danger should arrive within 1-2 turns. Set suggestedEncounterStart with fresh enemies if the situation calls for it.';
    }
    if (input.justCompletedDifficultChallenge) {
      return 'Carry the party past the completed challenge into the reward, clue, route, or visible consequence it unlocked.';
    }
    return 'Carry the party away from the defeated encounter into the next room, clue, route, reward, or visible threat.';
  }
  if (input.directive === 'close_combat') {
    return 'End the current fight decisively with surrender, retreat, defeat, or a finishing beat that opens the next route.';
  }
  if (input.pendingSeedName) {
    return `The prepared encounter "${input.pendingSeedName}" is ready and the approach has gone on long enough. Use suggestedEncounterStart now: set name to exactly "${input.pendingSeedName}", use the seed enemy names and roles from dmPrepEncounters, and commit to the confrontation this turn. Do not narrate another approach beat.`;
  }
  if (input.attackWithoutFight) {
    return 'The hero attacks, but no fight is tracked yet. If the target is a real threat in the scene, start the fight this turn with suggestedEncounterStart, using a matching prepared encounter from dmPrepEncounters when one fits. The target is still there: never narrate this as a fight that already ended.';
  }
  if (input.directive === 'advance_campaign') {
    return 'Pay off what is already open before adding anything new: bring the party to the place they are heading for, let the waiting NPC or threat act, or show what the found object does. Only when nothing is open, introduce a concrete new beat: a location, clue, NPC move, visible threat, trap, chase, or strange discovery.';
  }
  if (input.directive === 'climax_pressure') {
    return 'Connect this turn to the main threat and push toward a climactic confrontation.';
  }
  if (input.pressure.kind === 'challenge') {
    return 'Keep the current challenge active, but change the object, hazard, route, or tactical shape of the action.';
  }
  return 'Start a concrete scene beat with a clear object, route, NPC, clue, or threat to act on.';
}

// Player actions in a row with no encounter after which the next prepared encounter is due,
// whatever the scene reads like. Zug-ma-geddon already fights every turn.
const SEED_DUE_AFTER_ACTIONS: Partial<Record<string, number>> = { fast: 4, balanced: 6, cinematic: 8 };

// Counts the current action too.
function actionsWithoutEncounter(history: TurnResult[], session: SessionState): number {
  return turnsSinceLastEncounterEnded(history, session).filter(turn => !!turn.lastAction && !turn.encounterId).length + 1;
}

const HINT_STOP_WORDS = new Set([
  'about', 'after', 'approach', 'approaches', 'arrive', 'arrives', 'before', 'begins', 'during', 'encounter',
  'enter', 'enters', 'fires', 'first', 'from', 'heroes', 'into', 'near', 'party', 'reach', 'reaches',
  'that', 'their', 'them', 'then', 'there', 'they', 'this', 'when', 'where', 'while', 'with',
]);

function hintWords(text: string): Set<string> {
  return new Set(
    text.toLowerCase().split(/[^\p{Letter}\p{Number}]+/u).filter(word => word.length >= 4 && !HINT_STOP_WORDS.has(word))
  );
}

// The first unresolved seed the party is ready for, preferring one whose trigger hint
// shares words with what is happening now.
function findPendingSeedName(session: SessionState, sceneText: string): string | undefined {
  const seeds = availableEncounterSeeds(session.dmPrepEncounters, session.adventure?.format, session.party);
  if (!seeds?.length || session.encounterState?.status === 'active') {
    return undefined;
  }
  const resolvedNames = new Set(
    (session.pastEncounters ?? []).map(e => e.name.trim().toLowerCase())
  );
  const open = seeds.filter(s => !resolvedNames.has(s.name.trim().toLowerCase()));
  const sceneWords = hintWords(sceneText);
  const matches = (hint: string) => [...hintWords(hint)].filter(word => sceneWords.has(word)).length;
  let best = open[0];
  let bestMatches = best ? matches(best.triggerHint) : 0;
  for (const seed of open.slice(1)) {
    const seedMatches = matches(seed.triggerHint);
    if (seedMatches > bestMatches) {
      best = seed;
      bestMatches = seedMatches;
    }
  }
  return best?.name;
}

export function buildSceneMomentum(
  history: TurnResult[],
  currentAction: ActionAttempt,
  session: SessionState,
  scenePressure: ScenePressure,
): SceneMomentum {
  const staleChoiceCount = countStaleChoices(session.lastChoices);
  const currentActionKind = actionPressureKind(currentAction.actionAttempt, session.scene);
  // Only a tracked encounter is a fight that can be closed or won. An attack with no
  // encounter is a request to start one: the combat agent must run so it can.
  const fightActive = session.encounterState?.status === 'active';
  const attackWithoutFight = !fightActive && currentActionKind === 'combat';
  const justCompletedCombat = fightActive &&
    currentAction.actionResult.success &&
    currentActionKind === 'combat' &&
    scenePressure.kind === 'combat' &&
    scenePressure.successfulPressureTurns >= 2;
  const justCompletedDifficultChallenge = isDifficultChallenge(currentAction, scenePressure, currentActionKind);
  const turnsSinceSceneChange = countSameSceneTurns(turnsSinceLastEncounterEnded(history, session), scenePressure.kind);
  const turnsSinceCombat = turnsSinceKind(history, 'combat');
  const mode = session.gameMode ?? 'balanced';
  const staleThreshold = mode === 'zug-ma-geddon' ? 1 : mode === 'fast' ? 2 : mode === 'balanced' ? 4 : 5;
  const shouldAdvance = staleChoiceCount >= 2 || turnsSinceSceneChange >= staleThreshold;
  const advanceNow = shouldAdvance && advanceCampaignNow(history, session, turnsSinceSceneChange, staleThreshold);
  // An unresolved seed is due when the scene has been in pressure past the stale threshold,
  // or when the party has gone too many actions without any encounter (an exploration
  // scene never reads as pressure). suggestedNextBeat then forces the AI to commit to it.
  const seedDueAfter = SEED_DUE_AFTER_ACTIONS[mode];
  const seedDue = (shouldAdvance && (scenePressure.kind === 'combat' || scenePressure.kind === 'challenge')) ||
    (seedDueAfter !== undefined && actionsWithoutEncounter(history, session) >= seedDueAfter);
  const sceneText = [session.scene, ...history.slice(-2).map(turn => turn.narration), currentAction.actionAttempt].join(' ');
  const pendingSeedName = seedDue ? findPendingSeedName(session, sceneText) : undefined;
  // Three high turns alone are not enough: climax pressure needs the chapter finale or a due prepared encounter.
  const hasClimaxSignal = session.adventure?.phase === 'finale' || pendingSeedName !== undefined;
  const shouldClimax = hasClimaxSignal &&
    scenePressure.previousTensionLevels.filter(level => level === 'high').length >= 3 &&
    !!(session.storySummary || session.dmPrep);
  const directive = ((): SceneMomentum['directive'] => {
    if (justCompletedCombat || justCompletedDifficultChallenge) {
      return 'victory_exit';
    }
    if (fightActive && currentActionKind === 'combat' && scenePressure.kind === 'combat' && currentAction.actionResult.success) {
      return 'close_combat';
    }
    if (shouldClimax) {
      return 'climax_pressure';
    }
    if (attackWithoutFight) {
      return 'press_current_scene';
    }
    if (advanceNow) {
      return 'advance_campaign';
    }
    return scenePressure.kind === 'combat' || scenePressure.kind === 'challenge' ? 'press_current_scene' : 'start_scene';
  })();

  return {
    directive,
    staleChoiceCount,
    turnsSinceSceneChange,
    turnsSinceCombat,
    justCompletedCombat,
    justCompletedDifficultChallenge,
    suggestedNextBeat: suggestedNextBeatFor({ directive, pressure: scenePressure, justCompletedDifficultChallenge, pendingSeedName, attackWithoutFight: attackWithoutFight && directive === 'press_current_scene', gameMode: mode }),
    reason: `Deterministic momentum: pressure=${scenePressure.kind}, staleChoices=${staleChoiceCount}, turnsSinceSceneChange=${turnsSinceSceneChange}, successfulPressureTurns=${scenePressure.successfulPressureTurns}.`,
  };
}
