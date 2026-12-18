import type { Choice as PublicChoice, ActionAttempt, SceneMomentum, ScenePressure, Session, EncounterState, EncounterSeed, TurnResult as PublicTurnResult } from '@dnd-fam-ftw/shared';

export type * from '@dnd-fam-ftw/shared';

// Server-side choice: the public shape plus which riddle answer it offers and whether
// it is right. Never sent to clients: toPublicChoice (sessionProjection.ts) strips it.
// These local declarations take precedence over the shared re-export above.
export interface Choice extends PublicChoice {
  riddleAnswer?: string;
  riddleCorrect?: boolean;
}

export type { PublicChoice };

export interface TurnResult extends Omit<PublicTurnResult, 'choices'> {
  choices: Choice[];
  // Set by limitPartyRally when this turn's party rally granted buffs: the scene or
  // fight it counts for. Kept in the chapter progress so the next rally there grants nothing.
  partyRallyScope?: string;
}

export const GAME_MODE_VALUES = ['cinematic', 'balanced', 'fast', 'zug-ma-geddon'] as const;
export const STAT_VALUES = ['might', 'magic', 'mischief'] as const;
export const DIFFICULTY_VALUES = ['easy', 'normal', 'hard'] as const;
export const TENSION_LEVEL_VALUES = ['low', 'medium', 'high'] as const;
export const IMPACT_VALUES = ['normal', 'strong', 'extreme'] as const;
export const CHOICE_FLAVOR_VALUES = ['standard', 'spotlight', 'combo', 'social', 'item', 'environment'] as const;
export const ADVENTURE_FORMAT_VALUES = ['one_evening', 'long_lived'] as const;
export const IMAGE_POLICY_VALUES = ['off', 'on_demand', 'automatic'] as const;
export const ACCESS_TOKEN_SCOPE_VALUES = ['adventures:read', 'adventures:play', 'adventures:create', 'images:generate'] as const;
export const OBJECTIVE_OUTCOME_VALUES = ['none', 'advanced', 'resolved_success', 'resolved_setback'] as const;

// Private per-turn guidance from adventureLifecycleService. Reaches prompts only,
// never clients or player-visible text.
export interface AdventureDirective {
  format: import('@dnd-fam-ftw/shared').AdventureFormat;
  phase: import('@dnd-fam-ftw/shared').AdventurePhase;
  objective?: string;
  // Private chapter payoff from DM Prep: steer toward it, never reveal it verbatim.
  chapterPayoff?: string;
  instruction: string;
  // Heroes who have not yet had a meaningful turn this chapter.
  heroesAwaitingSpotlight?: string[];
  // True when this turn's action is an attempt at the decisive finale moment:
  // narration reports objectiveOutcome.
  decisiveMoment: boolean;
}

// A riddle posed by this turn's narration. Server-only: the answer never leaves the
// server (toPublicTurn strips it) and it is persisted in session_riddles, not turn_history.
export interface NarratedRiddle {
  prompt?: string;
  // Missing when narration posed a riddle but gave no usable answer.
  canonicalAnswer?: string;
  aliases: string[];
}

// This turn's failed roll moved the scene clock. ranOut: the consequence happens now.
export interface SceneClockTick {
  fact: string;
  ranOut: boolean;
}

// Narration's scene goal proposals. Server-only: the accepted goal is in AdventureArcState.
export interface SceneGoalReport {
  sceneGoal?: string | null;
  // What happens if the party fails too often: gives a newly set goal a clock.
  sceneClockConsequence?: string | null;
  // The action deliberately worked on the goal, whether it succeeded or not.
  sceneGoalAttempted?: boolean | null;
  sceneGoalAchieved?: boolean | null;
}

export type ServerTurnResult = TurnResult & SceneGoalReport & { narratedRiddle?: NarratedRiddle | null };

export interface SessionState extends Session {
  sceneId: string;
  worldDescription?: string;
  dmPrep?: string;
  compiledDmPrep?: string;
  dmPrepImageBrief?: string;
  encounterState?: EncounterState;
  pastEncounters?: EncounterState[];
  dmPrepEncounters?: EncounterSeed[];
  npcs: string[];
  quests: string[];
  lastChoices: Choice[];
  tone: string;
  recentHistory: string[];
  difficulty: string;
  storySummary: string;
  // Private chapter payoff (adventure_plan column). Stripped by toPublicSession.
  adventurePlan?: string;
}

export interface AIInput extends SessionState, ActionAttempt {
  characterId: string;
  scenePressure?: ScenePressure;
  sceneMomentum?: SceneMomentum;
  interventionRescue?: boolean;
  sanctuaryRecovery?: boolean;
  // The rest step after a rescue: the fight is paused for this action.
  restStep?: boolean;
  actionIntent?: string;
  recentChoiceLabels?: string[];
  adventureDirective?: AdventureDirective;
  sceneClockTick?: SceneClockTick;
  // The AI hero's turn (#376): set only by the AI hero turn route, never from a request.
  aiHeroTurn?: { nextFamilyHeroName?: string };
}
