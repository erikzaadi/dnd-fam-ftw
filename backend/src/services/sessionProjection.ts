import type { AdventureProgress, Choice, PublicChoice, Session, SessionState, TurnResult } from '../types.js';

// Private DM material that must never reach play views (session GET, SSE payloads).
// The DM-facing session list and edit dialog read DM Prep through their own endpoints.
const PRIVATE_SESSION_FIELDS = [
  'dmPrep',
  'compiledDmPrep',
  'dmPrepEncounters',
  'dmPrepImageBrief',
  'adventurePlan',
] as const;

// Riddle correctness is server-only: clients learn that a choice answers a riddle
// (no roll), never whether it is the right answer.
export const toPublicChoice = (choice: Choice): PublicChoice => {
  const { riddleAnswer, riddleCorrect: _riddleCorrect, ...publicChoice } = choice;
  return riddleAnswer ? { ...publicChoice, kind: 'riddle_answer' } : publicChoice;
};

export const toPublicTurn = <T extends TurnResult>(turn: T): T => {
  // narratedRiddle (ServerTurnResult) carries the hidden answer of a newly posed riddle.
  // The scene goal is private, and so are narration's reports about it.
  const { narratedRiddle: _narratedRiddle, sceneGoal: _sceneGoal, sceneGoalAttempted: _sceneGoalAttempted, sceneGoalAchieved: _sceneGoalAchieved, sceneClockConsequence: _sceneClockConsequence, ...publicTurn } =
    turn as T & { narratedRiddle?: unknown; sceneGoal?: unknown; sceneGoalAttempted?: unknown; sceneGoalAchieved?: unknown; sceneClockConsequence?: unknown };
  return { ...publicTurn, choices: turn.choices.map(toPublicChoice) } as T;
};

// Every adventure object sent on its own (not inside a session) goes through this too.
export const toPublicAdventure = (adventure: AdventureProgress): AdventureProgress => {
  const { sceneGoal, ...publicAdventure } = adventure;
  const clock = sceneGoal?.done ? undefined : sceneGoal?.clock;
  // The table sees how full the clock is, never what it is counting toward.
  return { ...publicAdventure, ...(clock && { sceneClock: { segments: clock.segments, filled: clock.filled } }) };
};

export const toPublicSession = <T extends Session | SessionState>(session: T): Session => {
  const copy: Record<string, unknown> = { ...session };
  for (const field of PRIVATE_SESSION_FIELDS) {
    delete copy[field];
  }
  if (session.adventure) {
    copy.adventure = toPublicAdventure(session.adventure);
  }
  if (Array.isArray(copy.lastChoices)) {
    copy.lastChoices = (copy.lastChoices as Choice[]).map(toPublicChoice);
  }
  return copy as unknown as Session;
};
