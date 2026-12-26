import type { AgentDiagnostic } from '@dnd-fam-ftw/shared';
import type { ChoiceTrait } from '../../../services/choiceTraits.js';
import type { ResolvedTurnFacts } from '../../../services/resolvedTurn.js';
import type { AdventureDirective, CharacterBuff, ChoiceFlavor, Difficulty, EncounterSeed, EncounterState, GameMode, Impact, NarratedRiddle, ObjectiveOutcome, SceneClock, SceneClockTick, SceneGoalReport, SceneMomentum, ScenePressure, Stat, TensionLevel, TraitSchool } from '../../../types.js';
import type { EncounterStartProposal, EncounterUpdateProposal } from './narrationSchemas.js';

export type NarrationChoice = {
  label: string;
  difficulty: Difficulty;
  stat: Stat;
  difficultyValue: number;
  narration?: string;
  riddleAnswer?: string;
  riddleCorrect?: boolean;
  flavor?: ChoiceFlavor;
  helperCharacterName?: string;
  itemOwnerName?: string;
  itemName?: string;
  environmentFeature?: string;
  traitName?: string;
};

export type NarrationInput = {
  scene: string;
  storySummary?: string;
  scenePressure?: ScenePressure;
  sceneMomentum?: SceneMomentum;
  actingCharacterName?: string;
  nextCharacterName?: string;
  // The next hero's traits an idea may use.
  choiceTraits?: ChoiceTrait[];
  party: Array<{
    name: string;
    class: string;
    species: string;
    hp: number;
    maxHp: number;
    stats: { might: number; magic: number; mischief: number };
    status: 'active' | 'downed';
    quirk?: string;
    gender?: string;
    history?: string;
    level?: number;
    traits?: Array<{ name: string; description: string; effect?: string }>;
    buffs?: CharacterBuff[];
    // AI heroes (#376): the AI plays this hero, in this role. Missing for family heroes.
    aiHeroRole?: 'healer' | 'tank' | 'helper';
  }>;
  inventory: Array<{
    ownerName: string;
    name: string;
    description: string;
    statBonuses: { might?: number; magic?: number; mischief?: number };
    healValue?: number;
    consumable?: boolean;
    transferable?: boolean;
    tags?: string[];
    effect?: string;
    charges?: number;
    condition?: string;
    boundToCharacterName?: string;
  }>;
  actionAttempt: string;
  actionResult: {
    success: boolean;
    roll?: number;
    statUsed?: Stat;
    statBonus?: number;
    itemBonus?: number;
    helperBonus?: number;
    helperCharacterName?: string;
    choiceItemBonus?: number;
    choiceItemName?: string;
    choiceItemOwnerName?: string;
    characterBonus?: number;
    characterBonusLabel?: string;
    buffBonus?: number;
    buffBonusLabel?: string;
    total?: number;
    margin?: number;
    difficultyTarget?: number;
    impact?: Impact;
    difficulty?: string;
    summary: string;
  };
  recentHistory: string[];
  previousChoiceLabels?: string[];
  previousChoiceItemNames?: string[];
  previousChoiceFlavors?: ChoiceFlavor[];
  selectedChoiceFlavor?: ChoiceFlavor;
  tone: string;
  gameMode?: GameMode;
  narrationStyle?: 'plain' | 'grand';
  dmPrep?: string;
  dmPrepEncounters?: EncounterSeed[];
  // Long-lived adventures: DM Prep places the party isn't high enough level to enter yet.
  lockedLocations?: Array<{ name: string; minLevel: number }>;
  isFirstTurn?: boolean;
  interventionRescue?: boolean;
  sanctuaryRecovery?: boolean;
  // The rest step after a rescue: the fight is paused for this action.
  restStep?: boolean;
  actionIntent?: string;
  encounterState?: EncounterState;
  encounterJustResolved?: boolean;
  encounterLootHint?: string;
  resolvedEncounterEnemyNames?: string[];
  // Private one-evening / chapter wrap-up guidance. Never quoted to players.
  adventureDirective?: AdventureDirective;
  // This turn is an AI hero's (#376): keep it brief and in role, hand the scene to this family hero.
  aiHeroTurn?: { nextFamilyHeroName?: string };
  // Ideas only: what the family suggested for the AI hero who is up, in their own words.
  familyHint?: string;
  // What the party is working on in this scene; done once achieved.
  sceneGoal?: { text: string; done?: boolean; clock?: SceneClock };
  sceneClockTick?: SceneClockTick;
  // resolved_first strategy: consequences already decided and applied. Narration and
  // choices describe/build on them and must not introduce other mechanical changes.
  resolvedTurn?: ResolvedTurnFacts;
};

export type NarrationOutput = SceneGoalReport & {
  narration: string;
  choices: NarrationChoice[];
  rollNarration?: string;
  currentTensionLevel: TensionLevel;
  suggestedInventoryAdd: {
    name: string;
    description: string;
    targetCharacterName?: string;
    fromNpcName?: string | null;
    statBonuses: { might?: number; magic?: number; mischief?: number };
    healValue?: number;
    consumable?: boolean;
    transferable?: boolean;
    tags?: string[];
    effect?: string;
    charges?: number;
    condition?: string;
    boundToCharacterName?: string;
  } | null;
  suggestedInventoryRemove: { characterName: string; itemName: string; toNpcName?: string | null } | null;
  suggestedInventoryUpdate: {
    characterName: string;
    itemName: string;
    name?: string;
    description?: string;
    statBonuses?: { might?: number; magic?: number; mischief?: number };
    healValue?: number;
    consumable?: boolean;
    transferable?: boolean;
    tags?: string[];
    effect?: string;
    charges?: number;
    condition?: string;
    boundToCharacterName?: string;
  } | null;
  suggestedRevive: { characterName: string; hp: number } | null;
  suggestedHeal: Array<{ characterName: string; hp: number }> | null;
  suggestedBuffAdd: Array<{ characterName: string } & Omit<CharacterBuff, 'id'>> | null;
  suggestedBuffRemove: { characterName: string; buffName: string } | null;
  suggestedDamage: number | null;
  // The school of that damage, when it has one (fire, frost, ...).
  suggestedDamageSchool?: TraitSchool | null;
  suggestedEncounterStart: EncounterStartProposal | null;
  suggestedEncounterUpdate: EncounterUpdateProposal | null | undefined;
  // Narration's proposal about the chapter objective; validated server-side.
  objectiveOutcome?: ObjectiveOutcome | null;
  // Set when this turn's narration poses a riddle. Server-only.
  narratedRiddle?: NarratedRiddle | null;
  narrationRetried?: boolean;
  narrationFailed?: boolean;
  narrationValidationError?: string;
  narrationRetryValidationError?: string;
  // Filled by the orchestrator; optional for other providers.
  choicesFailed?: boolean;
  choicesEscalated?: boolean;
  agentDiagnostics?: AgentDiagnostic[];
};

export type NarrationStreamCallbacks = {
  onChunk: (text: string, field: 'rollNarration' | 'narration') => void;
  onRollNarrationDone?: (rollNarration: string | null) => void;
  onStreamingDone: (narration: string, rollNarration: string | null) => void;
  onAbort: () => void;
};

// Mechanical proposals only (combat, inventory, recovery agents).
export type MechanicsProposal = Pick<NarrationOutput,
  | 'suggestedDamage'
  | 'suggestedDamageSchool'
  | 'suggestedEncounterStart'
  | 'suggestedEncounterUpdate'
  | 'suggestedInventoryAdd'
  | 'suggestedInventoryRemove'
  | 'suggestedInventoryUpdate'
  | 'suggestedRevive'
  | 'suggestedHeal'
  | 'suggestedBuffAdd'
  | 'suggestedBuffRemove'> & {
  agentDiagnostics?: AgentDiagnostic[];
};

// Presentation generated from resolved facts: narration + choices, no mechanics.
export type ResolvedPresentation = Pick<NarrationOutput,
  | 'narration'
  | 'rollNarration'
  | 'currentTensionLevel'
  | 'choices'
  | 'objectiveOutcome'
  | 'narratedRiddle'
  | 'sceneGoal'
  | 'sceneClockConsequence'
  | 'sceneGoalAttempted'
  | 'sceneGoalAchieved'
  | 'narrationFailed'> & {
  choicesFailed?: boolean;
  choicesEscalated?: boolean;
  agentDiagnostics?: AgentDiagnostic[];
};

export interface NarrationProvider {
  generateTurn(input: NarrationInput, callbacks?: NarrationStreamCallbacks): Promise<NarrationOutput>;
  // Suggested actions on request ("Give me ideas") for the scene as it stands. degraded:
  // the deterministic fallback was used.
  generateIdeas?(input: NarrationInput): Promise<{ choices: NarrationChoice[]; degraded: boolean }>;
  // Optional stages for the resolved_first strategy. Providers without them fall
  // back to generateTurn (the parallel comparator).
  proposeMechanics?(input: NarrationInput): Promise<MechanicsProposal>;
  narrateResolved?(input: NarrationInput, callbacks?: NarrationStreamCallbacks): Promise<ResolvedPresentation>;
}
