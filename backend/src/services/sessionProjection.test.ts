import { describe, expect, it } from 'vitest';
import type { AdventureProgress, Choice, SessionState, TurnResult } from '../types.js';
import { toPublicAdventure, toPublicChoice, toPublicSession, toPublicTurn } from './sessionProjection.js';

const correct: Choice = { id: 1, label: 'Answer: a piano', difficulty: 'normal', stat: 'magic', riddleAnswer: 'a piano', riddleCorrect: true };
const wrong: Choice = { id: 2, label: 'Answer: a jailer', difficulty: 'normal', stat: 'magic', riddleAnswer: 'a jailer', riddleCorrect: false };
const plain: Choice = { id: 3, label: 'Search the door frame', difficulty: 'easy', stat: 'mischief', flavor: 'standard' };

describe('toPublicChoice', () => {
  it('replaces riddle answers with a marker that does not reveal correctness', () => {
    expect(toPublicChoice(correct)).toEqual({ id: 1, label: 'Answer: a piano', difficulty: 'normal', stat: 'magic', kind: 'riddle_answer' });
    expect(toPublicChoice(wrong)).toEqual({ id: 2, label: 'Answer: a jailer', difficulty: 'normal', stat: 'magic', kind: 'riddle_answer' });
  });

  it('leaves ordinary choices unchanged', () => {
    expect(toPublicChoice(plain)).toEqual(plain);
  });
});

describe('toPublicTurn / toPublicSession', () => {
  it('strips riddle fields from turn choices without mutating the stored turn', () => {
    const turn: TurnResult = { narration: 'A riddle.', choices: [correct, wrong, plain], imagePrompt: null, imageSuggested: false };
    const publicTurn = toPublicTurn(turn);
    expect(JSON.stringify(publicTurn)).not.toMatch(/riddleAnswer|riddleCorrect/);
    expect(turn.choices[0].riddleCorrect).toBe(true);
  });

  it('strips a newly posed riddle\'s answer from the turn', () => {
    const turn = { narration: 'A riddle.', choices: [], imagePrompt: null, imageSuggested: false, narratedRiddle: { canonicalAnswer: 'a piano', aliases: ['piano'] } };
    expect(JSON.stringify(toPublicTurn(turn))).not.toMatch(/narratedRiddle|piano/);
  });

  it('strips narration\'s raw scene goal proposals from the turn', () => {
    const turn = { narration: 'A vent.', choices: [], imagePrompt: null, imageSuggested: false, sceneGoal: 'Clear the vent', sceneGoalAttempted: true, sceneGoalAchieved: true, sceneClockConsequence: 'The market freezes' };
    expect(JSON.stringify(toPublicTurn(turn))).not.toMatch(/sceneGoal|sceneClock/);
  });

  it('never sends the private scene goal with the session', () => {
    const adventure = { chapter: 1, objective: 'Warm the market', sceneGoal: { text: 'Clear the vent', setAtCount: 1 } } as AdventureProgress;
    const publicSession = toPublicSession({ id: 's1', lastChoices: [], adventure } as unknown as SessionState);
    expect(publicSession.adventure).toEqual({ chapter: 1, objective: 'Warm the market' });
    expect(adventure.sceneGoal).toBeDefined();
  });

  it('sends only how full the scene clock is', () => {
    const clock = { segments: 4, filled: 2, consequence: 'The market freezes' };
    const adventure = { chapter: 1, sceneGoal: { text: 'Clear the vent', setAtCount: 1, clock } } as AdventureProgress;
    expect(toPublicAdventure(adventure)).toEqual({ chapter: 1, sceneClock: { segments: 4, filled: 2 } });
    expect(toPublicAdventure({ ...adventure, sceneGoal: { ...adventure.sceneGoal!, done: true } })).toEqual({ chapter: 1 });
  });

  it('strips riddle fields from the session\'s latest choices', () => {
    const session = { id: 's1', lastChoices: [correct, wrong], dmPrep: 'secret' } as unknown as SessionState;
    const publicSession = toPublicSession(session) as unknown as Record<string, unknown>;
    expect(JSON.stringify(publicSession)).not.toMatch(/riddleAnswer|riddleCorrect/);
    expect(publicSession.dmPrep).toBeUndefined();
    expect((publicSession.lastChoices as Choice[]).map(c => c.kind)).toEqual(['riddle_answer', 'riddle_answer']);
  });
});
