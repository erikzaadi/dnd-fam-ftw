import { describe, expect, it } from 'vitest';
import type { ActionAttempt, AdventureProgress, SceneGoal, SessionState } from '../types.js';
import {
  advanceArcAfterTurn,
  buildAdventureDirective,
  buildAdventureProgress,
  changeAdventureFormat,
  computePacingTargets,
  createInitialArc,
  parseArc,
  requestWrapUp,
  SCENE_GOAL_IDLE_LIMIT,
  serializeArc,
  tickSceneClock,
  withProposedSceneGoal,
  type ArcTurnFacts,
} from './adventureLifecycleService.js';

const evening = (overrides: Partial<AdventureProgress> = {}): AdventureProgress => ({
  ...buildAdventureProgress({ format: 'one_evening', status: 'active', arc: createInitialArc(), objective: 'Rescue the baker', partySize: 2 }),
  ...overrides,
});

const facts = (overrides: Partial<ArcTurnFacts> = {}): ArcTurnFacts => ({
  countsAsPlayerAction: true,
  actingCharacterId: 'a',
  partySize: 2,
  rollSucceeded: true,
  objectiveOutcome: null,
  encounterResolvedThisTurn: false,
  partyWiped: false,
  narrationFailed: false,
  ...overrides,
});

const playTurns = (start: AdventureProgress, count: number, turnFacts: Partial<ArcTurnFacts> = {}): AdventureProgress => {
  let progress = start;
  for (let i = 0; i < count; i++) {
    progress = advanceArcAfterTurn(progress, facts(turnFacts)).progress;
  }
  return progress;
};

const session = (adventure: AdventureProgress): SessionState => ({
  id: 's', scene: 'Bakery', sceneId: 'b', turn: 1, party: [
    { id: 'a', name: 'Pip', class: 'Rogue', species: 'Halfling', quirk: '', hp: 5, max_hp: 5, status: 'active', stats: { might: 1, magic: 1, mischief: 3 }, inventory: [] },
    { id: 'b', name: 'Zara', class: 'Wizard', species: 'Elf', quirk: '', hp: 5, max_hp: 5, status: 'active', stats: { might: 1, magic: 3, mischief: 1 }, inventory: [] },
  ],
  activeCharacterId: 'a', npcs: [], quests: [], lastChoices: [], tone: '', recentHistory: [], displayName: 'Realm',
  difficulty: 'normal', savingsMode: true, interventionState: { rescuesUsed: 0 }, storySummary: '', adventure,
});

describe('pacing targets', () => {
  it('scales with party size and starts from the budget point', () => {
    expect(computePacingTargets(2, 0)).toEqual({ developmentAt: 3, finaleAt: 8, resolveBy: 12 });
    expect(computePacingTargets(5, 0)).toEqual({ developmentAt: 5, finaleAt: 10, resolveBy: 15 });
    expect(computePacingTargets(2, 6).finaleAt).toBe(14);
  });
});

describe('advanceArcAfterTurn', () => {
  it('moves opening -> development -> finale on committed player actions only', () => {
    expect(playTurns(evening(), 3).phase).toBe('development');
    const finale = playTurns(evening(), 8);
    expect(finale.phase).toBe('finale');
    expect(finale.finaleStartedAtCount).toBe(8);
    // Non-player turns (initial, rescue) never count.
    expect(advanceArcAfterTurn(evening(), facts({ countsAsPlayerAction: false })).progress.playerActionCount).toBe(0);
  });

  it('never resolves on the finale setup turn, and needs committed facts afterwards', () => {
    const finale = playTurns(evening(), 8);
    const setup = advanceArcAfterTurn(finale, facts({ objectiveOutcome: 'resolved_success' }));
    expect(setup.resolution).toBeUndefined();

    const failedClaim = advanceArcAfterTurn(setup.progress, facts({ rollSucceeded: false, objectiveOutcome: 'resolved_success' }));
    expect(failedClaim.resolution).toBeUndefined();
    expect(failedClaim.progress.decisiveAttempts).toBe(1);

    const won = advanceArcAfterTurn(failedClaim.progress, facts({ rollSucceeded: true, objectiveOutcome: 'resolved_success' }));
    expect(won.resolution).toBe('success');
    expect(won.progress).toMatchObject({ status: 'concluding', phase: 'epilogue' });
  });

  it('accepts a setback ending only after an earlier failed attempt', () => {
    const decisive = advanceArcAfterTurn(playTurns(evening(), 8), facts()).progress;
    const firstFail = advanceArcAfterTurn(decisive, facts({ rollSucceeded: false, objectiveOutcome: 'resolved_setback' }));
    expect(firstFail.resolution).toBeUndefined();
    const secondFail = advanceArcAfterTurn(firstFail.progress, facts({ rollSucceeded: false, objectiveOutcome: 'resolved_setback' }));
    expect(secondFail.resolution).toBe('setback');
  });

  it('treats a finale encounter resolved while narration failed as success', () => {
    const decisive = advanceArcAfterTurn(playTurns(evening(), 8), facts()).progress;
    expect(advanceArcAfterTurn(decisive, facts({ encounterResolvedThisTurn: true, narrationFailed: true })).resolution).toBe('success');
  });

  it('does not end the chapter when a fight ends and a working narrator reports nothing', () => {
    const decisive = advanceArcAfterTurn(playTurns(evening(), 8), facts()).progress;
    expect(advanceArcAfterTurn(decisive, facts({ encounterResolvedThisTurn: true })).resolution).toBeUndefined();
  });

  it('never resolves on a party wipe', () => {
    const decisive = advanceArcAfterTurn(playTurns(evening(), 8), facts()).progress;
    expect(advanceArcAfterTurn(decisive, facts({ partyWiped: true, objectiveOutcome: 'resolved_success' })).resolution).toBeUndefined();
  });

  it('never resolves the chapter on an AI hero turn, and keeps the decisive try for a family hero (#376)', () => {
    const decisive = advanceArcAfterTurn(playTurns(evening(), 8), facts()).progress;
    const aiWin = advanceArcAfterTurn(decisive, facts({ playedByAi: true, objectiveOutcome: 'resolved_success' }));
    expect(aiWin.resolution).toBeUndefined();
    expect(aiWin.progress.status).toBe('active');
    expect(advanceArcAfterTurn(decisive, facts({ playedByAi: true, encounterResolvedThisTurn: true, narrationFailed: true })).resolution).toBeUndefined();
    const aiMiss = advanceArcAfterTurn(decisive, facts({ playedByAi: true, rollSucceeded: false }));
    expect(aiMiss.progress.decisiveAttempts).toBe(decisive.decisiveAttempts);

    const familyWin = advanceArcAfterTurn(aiWin.progress, facts({ objectiveOutcome: 'resolved_success' }));
    expect(familyWin.resolution).toBe('success');
  });

  it('offers keep-going or end-here instead of looping forever', () => {
    const overtime = playTurns(evening(), 14, { rollSucceeded: false });
    expect(overtime.status).toBe('active');
    expect(overtime.continueOffered).toBe(true);
  });

  it('applies no ending pressure to long-lived sessions', () => {
    const longLived = playTurns(evening({ format: 'long_lived' }), 30);
    expect(longLived.phase).toBe('development');
    expect(longLived.status).toBe('active');
    expect(buildAdventureDirective(session(longLived))).toBeUndefined();
  });
});

describe('wrap up and format changes', () => {
  it('wrap-up requests a finale without inventing an outcome, even when long-lived', () => {
    const wrapped = requestWrapUp(playTurns(evening({ format: 'long_lived' }), 5));
    expect(wrapped).toMatchObject({ wrapUpRequested: true, phase: 'finale', finaleStartedAtCount: 5, status: 'active' });
    expect(buildAdventureDirective(session(wrapped))?.decisiveMoment).toBe(false);
    const next = advanceArcAfterTurn(wrapped, facts()).progress;
    expect(buildAdventureDirective(session(next))?.decisiveMoment).toBe(true);
  });

  it('switching back to one evening starts a fresh budget from the current point', () => {
    const longLived = playTurns(evening({ format: 'long_lived' }), 20);
    const evening2 = changeAdventureFormat(longLived, 'one_evening');
    expect(evening2.budgetStartCount).toBe(20);
    expect(advanceArcAfterTurn(evening2, facts()).progress.phase).not.toBe('finale');
  });
});

describe('buildAdventureDirective', () => {
  it('never makes an AI hero turn the decisive attempt (#376)', () => {
    const decisive = advanceArcAfterTurn(playTurns(evening(), 8), facts()).progress;
    expect(buildAdventureDirective(session(decisive))?.decisiveMoment).toBe(true);
    const support = buildAdventureDirective(session(decisive), { aiHeroTurn: true });
    expect(support?.decisiveMoment).toBe(false);
    expect(support?.instruction).toContain('a family hero gets the decisive try');
    expect(buildAdventureDirective(session(playTurns(evening(), 3)), { aiHeroTurn: true })).toEqual(buildAdventureDirective(session(playTurns(evening(), 3))));
  });

  it('names heroes who have not had a moment yet and includes the private payoff', () => {
    const directive = buildAdventureDirective({ ...session(playTurns(evening(), 3)), adventurePlan: 'The key opens the oven vault' });
    expect(directive?.heroesAwaitingSpotlight).toEqual(['Zara']);
    expect(directive?.chapterPayoff).toBe('The key opens the oven vault');
    expect(directive?.instruction).not.toContain('oven vault');
  });
});

describe('scene goal', () => {
  const openGoal = { text: 'Clear the heat vent', setAtCount: 1 };

  it('stores a proposed goal only when none is open', () => {
    const set = advanceArcAfterTurn(evening(), facts({ sceneGoal: '  Clear the heat vent ' })).progress;
    expect(set.sceneGoal).toEqual(openGoal);
    const kept = advanceArcAfterTurn(set, facts({ sceneGoal: 'Find the dragon' })).progress;
    expect(kept.sceneGoal).toEqual(openGoal);
    expect(advanceArcAfterTurn(evening(), facts({ sceneGoal: '  ' })).progress.sceneGoal).toBeUndefined();
  });

  it('accepts "achieved" on a success or a turn without a roll, never on a failure or a wipe', () => {
    const progress = evening({ sceneGoal: openGoal });
    const goalAfter = (overrides: Partial<ArcTurnFacts>) =>
      advanceArcAfterTurn(progress, facts({ sceneGoalAchieved: true, ...overrides })).progress.sceneGoal;
    expect(goalAfter({ rollSucceeded: true })).toEqual({ ...openGoal, done: true });
    expect(goalAfter({ rollSucceeded: null })).toEqual({ ...openGoal, done: true });
    expect(goalAfter({ rollSucceeded: false })).toEqual(openGoal);
    expect(goalAfter({ partyWiped: true })).toEqual(openGoal);
  });

  it('never accepts "achieved" on an AI hero turn (#376)', () => {
    const progress = evening({ sceneGoal: openGoal });
    const after = advanceArcAfterTurn(progress, facts({ sceneGoalAchieved: true, sceneGoalAttempted: true, playedByAi: true })).progress;
    expect(after.sceneGoal).toEqual({ ...openGoal, lastTriedAtCount: 1 });
  });

  it('pays the goal off on its own turn and sets the next one only after it', () => {
    const progress = evening({ format: 'long_lived', sceneGoal: openGoal });
    const paidOff = advanceArcAfterTurn(progress, facts({ sceneGoalAchieved: true, sceneGoal: 'Find the dragon' })).progress;
    expect(paidOff.sceneGoal).toEqual({ ...openGoal, done: true });
    expect(advanceArcAfterTurn(paidOff, facts()).progress.sceneGoal).toEqual({ ...openGoal, done: true });
    expect(advanceArcAfterTurn(paidOff, facts({ sceneGoal: 'Find the dragon' })).progress.sceneGoal)
      .toEqual({ text: 'Find the dragon', setAtCount: 2 });
  });

  it('drops a goal the party walked away from, unless they come back to it in time', () => {
    const start = evening({ format: 'long_lived', playerActionCount: 1, sceneGoal: openGoal });
    const almost = playTurns(start, SCENE_GOAL_IDLE_LIMIT - 1);
    expect(almost.sceneGoal).toEqual(openGoal);
    expect(playTurns(almost, 1).sceneGoal).toBeUndefined();

    // A failed attempt counts as coming back.
    const revisited = playTurns(almost, 1, { sceneGoalAttempted: true, rollSucceeded: false });
    expect(revisited.sceneGoal).toEqual({ ...openGoal, lastTriedAtCount: revisited.playerActionCount });
    expect(playTurns(revisited, SCENE_GOAL_IDLE_LIMIT - 1).sceneGoal).toBeDefined();
    expect(playTurns(revisited, SCENE_GOAL_IDLE_LIMIT).sceneGoal).toBeUndefined();
  });

  it('survives storage and caps a rambling goal', () => {
    const progress = withProposedSceneGoal(createInitialArc(), { sceneGoal: 'x'.repeat(500) });
    expect(progress.sceneGoal?.text).toHaveLength(160);
    expect(parseArc(serializeArc(progress)).sceneGoal).toEqual(progress.sceneGoal);
  });
});

describe('party rally scope', () => {
  it('is kept through later turns and survives storage', () => {
    const rallied = evening({ partyRallyScope: 'scene:s1' });
    const later = playTurns(rallied, 2);
    expect(later.partyRallyScope).toBe('scene:s1');
    expect(parseArc(serializeArc(later)).partyRallyScope).toBe('scene:s1');
  });
});

describe('scene clock', () => {
  const goalAt = (filled: number): SceneGoal => ({ text: 'Clear the heat vent', setAtCount: 1, clock: { segments: 4, filled, consequence: 'The market freezes' } });
  const roll = (success: boolean, impact: ActionAttempt['actionResult']['impact'] = 'normal', statUsed: ActionAttempt['actionResult']['statUsed'] = 'might'): ActionAttempt =>
    ({ actionAttempt: 'Pull the grate', actionResult: { success, roll: 5, statUsed, impact } });

  it('starts empty, and only when the goal was proposed with a consequence', () => {
    const set = advanceArcAfterTurn(evening(), facts({ sceneGoal: 'Clear the heat vent', sceneClockConsequence: ' The market freezes ' })).progress;
    expect(set.sceneGoal).toEqual(goalAt(0));
    expect(advanceArcAfterTurn(evening(), facts({ sceneGoal: 'Clear the heat vent' })).progress.sceneGoal?.clock).toBeUndefined();
  });

  it('fills one segment on a failed roll and two on a strong or extreme failure', () => {
    expect(tickSceneClock(goalAt(0), roll(false))).toMatchObject({ goal: goalAt(1), ranOut: false });
    expect(tickSceneClock(goalAt(0), roll(false, 'strong'))).toMatchObject({ goal: goalAt(2), ranOut: false });
    expect(tickSceneClock(goalAt(1), roll(false, 'extreme'))).toMatchObject({ goal: goalAt(3), ranOut: false });
  });

  it('runs out once, never past its segments', () => {
    const tick = tickSceneClock(goalAt(3), roll(false, 'extreme'));
    expect(tick).toMatchObject({ goal: goalAt(4), ranOut: true });
    expect(tick?.fact).toContain('this happens now: The market freezes');
    expect(tickSceneClock(goalAt(4), roll(false))).toBeNull();
  });

  it('does not move on a success, without a roll, without a clock, or once the goal is done', () => {
    expect(tickSceneClock(goalAt(1), roll(true))).toBeNull();
    expect(tickSceneClock(goalAt(1), roll(false, 'normal', 'none'))).toBeNull();
    expect(tickSceneClock({ text: 'Clear the heat vent', setAtCount: 1 }, roll(false))).toBeNull();
    expect(tickSceneClock({ ...goalAt(1), done: true }, roll(false))).toBeNull();
    expect(tickSceneClock(undefined, roll(false))).toBeNull();
  });

  it('commits the tick and leaves the goal open when the clock runs out', () => {
    const next = advanceArcAfterTurn(evening({ sceneGoal: goalAt(3) }), facts({ rollSucceeded: false, tickedSceneGoal: goalAt(4) })).progress;
    expect(next.sceneGoal).toEqual(goalAt(4));
    expect(next.status).toBe('active');
  });
});
