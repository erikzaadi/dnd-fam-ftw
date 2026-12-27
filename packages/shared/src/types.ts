export type CharacterStatus = 'active' | 'downed';

export type GameMode = 'cinematic' | 'balanced' | 'fast' | 'zug-ma-geddon';
export type Stat = 'might' | 'magic' | 'mischief';
export type Difficulty = 'easy' | 'normal' | 'hard';
export type TensionLevel = 'low' | 'medium' | 'high';
export type Impact = 'normal' | 'strong' | 'extreme';
export type ChoiceFlavor = 'standard' | 'spotlight' | 'combo' | 'social' | 'item' | 'environment';
export type ScenePressureKind = 'combat' | 'challenge' | 'calm' | 'unknown';
export type MomentumDirective =
  | 'start_scene'
  | 'press_current_scene'
  | 'close_combat'
  | 'victory_exit'
  | 'advance_campaign'
  | 'climax_pressure';

export interface ScenePressure {
  kind: ScenePressureKind;
  pressureTurns: number;
  successfulPressureTurns: number;
  previousTensionLevels: TensionLevel[];
  reason: string;
}

export interface SceneMomentum {
  directive: MomentumDirective;
  staleChoiceCount: number;
  turnsSinceSceneChange: number;
  turnsSinceCombat: number;
  justCompletedCombat: boolean;
  justCompletedDifficultChallenge: boolean;
  suggestedNextBeat: string;
  reason: string;
}

export interface InventoryItem {
  id: string;
  name: string;
  description: string;
  statBonuses?: { might?: number; magic?: number; mischief?: number };
  healValue?: number;
  transferable?: boolean;
  consumable?: boolean;
  tags?: string[];
  effect?: string;
  charges?: number;
  condition?: string;
  boundToCharacterId?: string;
  // The hero who crafted this item, or improved it for a teammate. Kept until the item's first use in a
  // fight settles their support XP, then cleared.
  makerCharacterId?: string;
}

export interface BaseEffect {
  id: string;
  name: string;
  description: string;
  statBonuses?: { might?: number; magic?: number; mischief?: number };
  damagePerTurn?: number;
  remainingTurns?: number;
  remainingUses?: number;
  sourceCharacterName?: string;
}

export interface CharacterBuff extends BaseEffect {
  kind?: 'buff' | 'curse';
  // The hero whose turn gave this buff to another hero (never set for a self-buff or a
  // curse), and the encounter it was given in, if one was being fought. Support XP pays
  // the giver when the buff helps a roll in that same encounter.
  givenByCharacterId?: string;
  givenInEncounterId?: string;
}

export interface EncounterEffect extends BaseEffect {
  kind: 'buff' | 'curse' | 'damage_over_time' | 'control' | 'marked';
}

export interface EncounterWeakness {
  // Player-facing flavor label. Mechanics use school/stat below.
  id: string;
  label: string;
  school?: 'fire' | 'frost' | 'light' | 'shadow' | 'nature' | 'storm' | 'mind' | 'force' | 'holy' | 'mechanical';
  stat?: 'might' | 'magic' | 'mischief';
  damageMultiplier?: number;
  bonusDamage?: number;
  revealed: boolean;
  broken?: boolean;
}

export interface EncounterResistance {
  id: string;
  label: string;
  school?: EncounterWeakness['school'];
  stat?: EncounterWeakness['stat'];
  damageMultiplier: number;
}

export interface EncounterArea {
  id: string;
  label: string;
  description: string;
  tags: string[];
  effect?: string;
  imageUrl?: string;
}

export interface EncounterEnemy {
  id: string;
  name: string;
  aliases?: string[];
  role: 'minion' | 'standard' | 'elite' | 'boss' | 'hazard';
  hp: number;
  maxHp: number;
  armor?: number;
  traits?: string[];
  weaknesses?: EncounterWeakness[];
  resistances?: EncounterResistance[];
  effects?: EncounterEffect[];
  intent?: string;
  status: 'active' | 'defeated' | 'fled' | 'surrendered';
  avatarUrl?: string;
}

export interface EncounterEnemyChange {
  enemyId: string;
  enemyName: string;
  hpChange: number;
  newStatus?: EncounterEnemy['status'];
}

export interface EncounterState {
  id: string;
  name: string;
  status: 'active' | 'defeated' | 'fled' | 'surrendered' | 'resolved';
  enemies: EncounterEnemy[];
  areas: EncounterArea[];
  round: number;
  objective?: string;
  lastResolvedEnemyName?: string;
  // Set by the first-wipe rescue: this many committed turns (the rescue turn, then one
  // rest step) skip combat while the fight stays active with its enemies frozen.
  pausedTurns?: number;
  // Long-lived adventures: heroes already paid the support XP award in this encounter.
  supportXpPaidHeroIds?: string[];
}

// Where an encounter seed fits in a long-lived adventure: early (levels 1-3),
// mid (4-6) or climax (7-10).
export type EncounterStage = 'early' | 'mid' | 'climax';

export interface EncounterSeed {
  name: string;
  triggerHint: string;
  enemies: Array<{
    name: string;
    role: EncounterEnemy['role'];
    weaknesses?: Array<{ label: string; school?: EncounterWeakness['school'] }>;
    traits?: string[];
    avatarUrl?: string;
  }>;
  areas: Array<{ label: string; tags: string[]; effect?: string; imageUrl?: string }>;
  objective?: string;
  lootHint?: string;
  // Long-lived adventures only: seeds whose stage fits the party's level are preferred.
  stage?: EncounterStage;
  // Long-lived adventures only: never starts while the party's average level is below this.
  minLevel?: number;
}

// Result of checking a DM Prep brief (POST /dm-prep/check): what the game will read from
// it, without any AI call.
export type SkippedSeedReason = 'no_name' | 'no_enemy' | 'bad_role' | 'over_limit' | 'invalid';

export interface SkippedSeed {
  // Position in the written list, from 0.
  index: number;
  name?: string;
  reason: SkippedSeedReason;
  // For 'invalid': the field that didn't fit, like "enemies.0.weaknesses.0.school".
  field?: string;
}

export interface DmPrepCheckSeed {
  name: string;
  enemyCount: number;
  roles: Array<EncounterSeed['enemies'][number]['role']>;
  stage?: EncounterStage;
  minLevel?: number;
}

export interface DmPrepCheckResult {
  // Section labels found, in DM_PREP.md order ("PREMISE", "VILLAIN", ...).
  sections: string[];
  // True when the text has an ENCOUNTER_SEEDS: block.
  hasSeedBlock: boolean;
  seeds: DmPrepCheckSeed[];
  skippedSeeds: SkippedSeed[];
  gates: Array<{ name: string; minLevel: number }>;
  // Short plain sentences, empty when nothing needs a look.
  warnings: string[];
}

export interface EncounterStartProposal {
  name: string;
  enemies: Array<{
    name: string;
    role: EncounterEnemy['role'];
    traits?: string[] | null;
    weaknesses?: Array<{ label: string; school?: EncounterWeakness['school'] | null }> | null;
  }>;
  areas?: Array<{
    label: string;
    description?: string | null;
    tags?: string[] | null;
  }> | null;
  objective?: string | null;
  lootHint?: string | null;
}

export type ImageReadyPayload =
  | { target: 'scene'; imageUrl: string; turnId: number }
  | { target: 'encounter_enemy'; encounterId: string; enemyId: string; imageUrl: string }
  | { target: 'encounter_area'; encounterId: string; areaId: string; imageUrl: string }
  | { target: 'character_avatar'; characterId: string; imageUrl: string }
  | { target: 'session_preview'; imageUrl: string };

export type ImageReadyEvent = { type: 'image_ready' } & ImageReadyPayload;

// Who plays a hero (#376). Missing means the family.
export type HeroPlayedBy = 'family' | 'ai';
// What an AI hero does for the party: heals, draws the fight, or helps the next family hero.
export type AiHeroRole = 'healer' | 'tank' | 'helper';

export interface Character {
  id: string;
  name: string;
  class: string;
  species: string;
  quirk: string;
  hp: number;
  max_hp: number;
  status: CharacterStatus;
  avatarUrl?: string;
  avatarPrompt?: string;
  // One short fixed look (species, build, hair, clothing colors, signature item), written
  // once by the server and used in the portrait and every scene picture.
  appearance?: string;
  avatarStorageKey?: string;
  avatarStorageProvider?: string;
  gender?: string;
  // How to say the name, as a plain respelling ("THRUM-bo"), for voice play. Never shown in place of the name.
  pronunciation?: string;
  history?: string;
  sessionName?: string;
  // Hero progression (1 to 10). Stored for every hero; only long-lived adventures
  // award XP. Missing means level 1 with 0 XP.
  level?: number;
  xp?: number;
  // Long-lived adventures: traits the hero has picked, oldest first. Missing means none.
  traits?: HeroTrait[];
  // A trait offer waiting for the hero's pick, kept so a reload shows the same choices.
  traitOffer?: HeroTraitOffer;
  // Missing means a family hero. An AI hero always has a role; a family hero never has one.
  playedBy?: HeroPlayedBy;
  aiRole?: AiHeroRole;
  stats: {
    might: number;
    magic: number;
    mischief: number;
  };
  inventory: InventoryItem[];
  buffs?: CharacterBuff[];
}

// A damage school: the same schools enemy weak points and resistances use.
export type TraitSchool = NonNullable<EncounterWeakness['school']>;

// What a support trait does: heal, a short buff, a bigger combo helper bonus, or a
// boost to an item a teammate carries.
export type SupportTraitKind = 'heal' | 'buff' | 'combo' | 'item';

// The one bounded effect of a trait. Numbers are capped by the trait's level
// (clampTraitEffect), and team-wide support effects are capped lower than single-ally ones.
export type HeroTraitEffect =
  | { kind: 'school_damage'; school: TraitSchool; bonus: number }
  | { kind: 'school_protection'; school: TraitSchool; amount: number }
  // A narrow story perk: the trait's description, passed to the narrator, no numbers.
  | { kind: 'story_perk' }
  | { kind: 'support'; support: SupportTraitKind; target: 'ally' | 'team'; amount: number };

// A trait a hero earns on a level-up in a long-lived adventure.
export interface HeroTrait {
  name: string;
  description: string;
  // Helps an ally or the whole team rather than only the hero.
  support?: boolean;
  // The level the trait was offered at.
  level?: number;
  // Traits from before effects existed have none.
  effect?: HeroTraitEffect;
}

// The choices offered to a hero for one level, waiting for their pick.
export interface HeroTraitOffer {
  level: number;
  options: HeroTrait[];
}

export interface InterventionState {
  rescuesUsed: number;
}

export interface Choice {
  // Stable id of a stored suggestion (turn_choices row). Only choices of the latest
  // turn are valid to submit; older ids are rejected as stale.
  id?: number;
  label: string;
  difficulty: Difficulty;
  stat: Stat;
  difficultyValue?: number;
  narration?: string;
  // Public marker: this choice answers a riddle, so it resolves without a roll.
  // Which answer is right is server-only (the backend Choice type in backend/src/types.ts).
  kind?: 'riddle_answer';
  flavor?: ChoiceFlavor;
  helperCharacterName?: string;
  itemOwnerName?: string;
  itemName?: string;
  environmentFeature?: string;
  // The acting hero's trait this choice uses, by its exact name. Adds no roll bonus by itself.
  traitName?: string;
}

// conclusion: the adventure's ending (no choices). chapter_start: opening of a continued world.
export type TurnType = 'normal' | 'intervention' | 'sanctuary' | 'conclusion' | 'chapter_start';

// Adventure lifecycle. Independent of difficulty, pacing (gameMode) and interaction mode.
export type AdventureFormat = 'one_evening' | 'long_lived';
// Separate from party-wipe gameOver: completed means the story reached a deliberate ending.
export type AdventureStatus = 'active' | 'concluding' | 'completed';
export type AdventurePhase = 'opening' | 'development' | 'finale' | 'epilogue';
export type AdventureResolution = 'success' | 'setback' | 'ended_early';
// Narration's proposal about the chapter objective. The server accepts a resolution
// only when committed facts (roll result, encounter outcome) support it.
export type ObjectiveOutcome = 'none' | 'advanced' | 'resolved_success' | 'resolved_setback';

// Failed rolls fill it. When it is full, the consequence has really happened.
export interface SceneClock {
  segments: number;
  filled: number;
  consequence: string;
}

// What the party is working on in the current scene: the step below the chapter objective.
// Server-only: toPublicAdventure strips it before anything reaches a client.
export interface SceneGoal {
  text: string;
  // playerActionCount when the goal was set.
  setAtCount: number;
  // playerActionCount when the party last worked on it. A goal left alone too long is dropped.
  lastTriedAtCount?: number;
  // Achieved. Kept until the next goal replaces it.
  done?: boolean;
  clock?: SceneClock;
}

// Persisted chapter progress. Contains no private DM material.
export interface AdventureArcState {
  chapter: number;
  phase: AdventurePhase;
  // Committed player actions in this chapter (initial, rescue and conclusion turns do not count).
  playerActionCount: number;
  // Count at which the current one-evening budget started (reset when switching back from long-lived).
  budgetStartCount: number;
  participatingHeroIds: string[];
  wrapUpRequested: boolean;
  finaleStartedAtCount?: number;
  // Failed decisive attempts during the finale (a setback ending needs at least one earlier failure).
  decisiveAttempts: number;
  // Set when the finale ran long without resolution: views offer keep playing or end here.
  continueOffered?: boolean;
  resolution?: AdventureResolution;
  conclusionTurnId?: number;
  // Encounters won this chapter whose XP is already settled: recorded when the chapter
  // switches format, so switching to long-lived pays each earlier win only once.
  xpPaidEncounterIds?: string[];
  // Riddles solved and NPC deals struck this chapter that earn the story award, at most
  // MAX_STORY_XP_AWARDS_PER_CHAPTER. Recorded in every format; paid is true once the
  // party got the XP (at once when long-lived, or when the chapter switches to long-lived).
  storyXpAwards?: StoryXpAward[];
  sceneGoal?: SceneGoal;
  // The scene or fight where the last party rally granted buffs (freeActionPolicyService
  // partyRallyScope): a party rally grants buffs at most once there.
  partyRallyScope?: string;
}

export interface StoryXpAward {
  kind: 'riddle_solved' | 'npc_deal';
  // The riddle id, or the NPC's normalized name for a deal (one deal per NPC per chapter).
  key: string;
  paid: boolean;
}

export interface AdventureProgress extends AdventureArcState {
  format: AdventureFormat;
  status: AdventureStatus;
  objective?: string;
  // One-evening pacing targets in playerActionCount terms (absent for long-lived).
  finaleTargetAt?: number;
  resolveByTarget?: number;
  // Only in what clients get (toPublicAdventure): the open scene goal's clock without its text.
  sceneClock?: Pick<SceneClock, 'segments' | 'filled'>;
}

export interface HpChange {
  characterId: string;
  characterName: string;
  change: number;
  newHp: number;
  maxHp: number;
}

// A hero who levelled up on this turn (long-lived adventures only).
export interface LevelChange {
  characterId: string;
  characterName: string;
  newLevel: number;
  maxHpGain: number;
}

export interface InventoryChange {
  characterName: string;
  itemName: string;
  type: 'added' | 'removed' | 'updated';
}

export interface BuffChange {
  characterName: string;
  buffName: string;
  kind: 'buff' | 'curse';
  type: 'added' | 'removed';
}

export interface ActionAttempt {
  actionAttempt: string;
  // The confirmed preview's interpretation (English). Intent checks read it through
  // intentTextOf; the shown and stored text stays actionAttempt.
  intentText?: string;
  actionResult: {
    success: boolean;
    roll: number;
    statUsed: Stat | 'none';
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
    impact?: Impact;
    isCritical?: boolean;
    difficultyTarget?: number;
    // The action's own difficulty label (choice, confirmed preview, or submitted).
    difficulty?: Difficulty;
    // The action's school, from a confirmed preview. School damage traits and enemy weak
    // points and resistances of that school apply to its damage, never to the roll.
    school?: TraitSchool;
  };
}

export type AgentErrorKind =
  | 'refusal'
  | 'content_filter'
  | 'length'
  | 'no_parsed'
  | 'schema'
  | 'network'
  | 'timeout';

export interface AgentDiagnostic {
  agent: string;
  durationMs: number;
  status: 'ok' | 'timeout' | 'fallback' | 'retry';
  errorKind?: AgentErrorKind;
  errorMessage?: string;
}

export interface TurnResult {
  id?: number;
  // When the turn was committed, as SQLite stores it (UTC). Only on turns read back from history.
  createdAt?: string;
  encounterId?: string;
  narration: string;
  choices: Choice[];
  // Suggested choices are current only for this revision and acting hero. Missing on
  // turns from before ideas existed: then they count as current while the turn is latest.
  ideasRevision?: number;
  ideasCharacterId?: string;
  // The ideas came from the deterministic fallback, not the model.
  ideasDegraded?: boolean;
  // The AI played this turn for its AI hero (#376). Missing on turns a family played.
  playedByAi?: boolean;
  rollNarration?: string;
  imagePrompt: string | null;
  imageSuggested: boolean;
  imageUrl?: string | null;
  suggestedInventoryAdd?: (Omit<InventoryItem, 'id'> & { targetCharacterName?: string; boundToCharacterName?: string; fromNpcName?: string | null }) | null;
  suggestedInventoryRemove?: { characterName: string; itemName: string; toNpcName?: string | null } | null;
  suggestedInventoryUpdate?: {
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
  suggestedRevive?: { characterName: string; hp: number } | null;
  suggestedHeal?: Array<{ characterName: string; hp: number }> | null;
  suggestedBuffAdd?: Array<{ characterName: string } & Omit<CharacterBuff, 'id'>> | null;
  suggestedBuffRemove?: { characterName: string; buffName: string } | null;
  suggestedDamage?: number | null;
  // The school of that damage, when it has one: school protection traits reduce it.
  suggestedDamageSchool?: TraitSchool | null;
  lastAction?: ActionAttempt | null;
  characterId?: string;
  turnType?: TurnType;
  currentTensionLevel?: TensionLevel;
  hpChanges?: HpChange[];
  inventoryChanges?: InventoryChange[];
  buffChanges?: BuffChange[];
  encounterEnemyChanges?: EncounterEnemyChange[];
  levelChanges?: LevelChange[];
  narrationRetried?: boolean;
  narrationFailed?: boolean;
  choicesFailed?: boolean;
  choicesEscalated?: boolean;
  narrationValidationError?: string;
  narrationRetryValidationError?: string;
  suggestedEncounterStart?: EncounterStartProposal | null;
  suggestedEncounterUpdate?: unknown | null;
  objectiveOutcome?: ObjectiveOutcome | null;
  agentDiagnostics?: AgentDiagnostic[];
}

export interface SessionPreview {
  lastPlayedAt?: string;
  activeHeroName?: string;
  id: string;
  displayName: string;
  worldDescription?: string;
  storySummary?: string;
  dmPrep?: string;
  difficulty: string;
  gameMode: string;
  gameOver?: boolean;
  adventureFormat?: AdventureFormat;
  adventureStatus?: AdventureStatus;
  previewImageUrl?: string;
  party: {
    id: string;
    name: string;
    class: string;
    species: string;
    avatarUrl?: string;
    hp: number;
    max_hp: number;
    quirk?: string;
    xp?: number;
    traits?: Pick<HeroTrait, 'name' | 'description' | 'support'>[];
  }[];
}

// riddle_recovery: server-initiated, closes a riddle whose answer could not be found.
export type SessionOperationKind = 'action' | 'start' | 'wrap_up' | 'end_here' | 'continue_world' | 'riddle_recovery';
export type SessionOperationStatus = 'accepted' | 'running' | 'completed' | 'failed';
// resolving: normal turn work. recovering: rescue/sanctuary follow-up after a party wipe.
// concluding: generating a finale or epilogue.
export type SessionOperationPhase = 'resolving' | 'recovering' | 'concluding';

export interface SessionOperation {
  id: string;
  requestId: string;
  kind: SessionOperationKind;
  status: SessionOperationStatus;
  phase?: SessionOperationPhase;
  baseRevision: number;
  resultRevision?: number;
  turnId?: number;
  errorCode?: string;
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
}

// 409 responses from mutation endpoints. All are retryable after the client refreshes.
export type OperationConflictCode = 'operation_in_progress' | 'stale_revision' | 'request_id_conflict' | 'adventure_completed' | 'stale_preview' | 'preview_mismatch' | 'item_unavailable' | 'riddle_unclear' | 'riddle_answer_unknown' | 'clarification_limit';

export interface OperationAcceptedResponse {
  queued: boolean;
  replayed?: boolean;
  operation: SessionOperation;
}

// Image generation for one adventure. off: never. on_demand: only when a player asks
// for a scene picture. automatic: scenes, avatars, and previews as the story goes.
export type ImagePolicy = 'off' | 'on_demand' | 'automatic';

export interface Session {
  id: string;
  scene: string;
  turn: number;
  // Incremented by every committed gameplay or settings mutation.
  revision?: number;
  // Onboarding only: the first viewer asks for ideas once, by itself.
  onboardingIdeasPending?: boolean;
  // Realm setting "Suggest ideas each turn": views ask for ideas once per new turn.
  autoIdeas?: boolean;
  narrationStyle?: 'plain' | 'grand';
  party: Character[];
  activeCharacterId: string;
  displayName: string;
  // Derived from imagePolicy (true unless automatic). Kept for older clients.
  savingsMode: boolean;
  imagePolicy?: ImagePolicy;
  gameMode?: GameMode;
  adventure?: AdventureProgress;
  interventionState: InterventionState;
  gameOver?: boolean;
  previewImageUrl?: string;
  encounterState?: EncounterState;
  pastEncounters?: EncounterState[];
  originStory?: string;
  originStoryImageUrl?: string;
}

// Coherent view used to reconcile a client after (re)connecting.
// Some turns of an adventure, oldest first. olderCount: how many came before the first.
export interface TurnHistoryPage {
  turns: TurnResult[];
  olderCount: number;
}

export interface SessionSnapshot {
  revision: number;
  session: Session;
  // Every turn, or the latest ones when the request had a historyLimit.
  history: TurnResult[];
  olderCount: number;
  activeOperation: SessionOperation | null;
  latestOperation: SessionOperation | null;
}

export interface AppSettings {
  imagesEnabled: boolean;
}

export type SignupMode = 'invite_only' | 'open';

// Usage tiers, shown as "Adventurer", "Patron of the Realm", and "Founding Realm".
export type UsageTier = 'free' | 'supporter' | 'unlimited';

export type UsageLimitKind = 'text' | 'pictures' | 'sessions' | 'turns';

// GET /namespace/usage: the signed-in group's tier, limits, and today's usage.
// null limits are unlimited.
export interface NamespaceUsageResponse {
  tier: UsageTier;
  tierLabel: string;
  // When a donation upgrade runs out (ISO), or null for tiers that do not expire.
  tierExpiresAt: string | null;
  limits: {
    textCreditsPerDay: number | null;
    picturesPerDay: number | null;
    maxSessions: number | null;
    maxTurns: number | null;
  };
  today: {
    textCredits: number;
    pictures: number;
  };
  sessionCount: number;
  // Next daily reset (ISO, 00:00 UTC).
  resetsAt: string;
  // Pictures are paused (daily picture budget spent, or the realm-wide spend limit).
  picturesPaused: boolean;
  // Donation page for "Support the realm", or null when not configured.
  supportUrl: string | null;
  // Days of higher limits a donation from the sign-in email grants, or null when
  // donations are not matched automatically.
  donationUpgradeDays: number | null;
  // The group's open "Ask for more" request, if any.
  limitRequest: { status: 'pending'; createdAt: string } | null;
}

// POST /namespace/limit-request
export interface LimitRequestBody {
  note?: string;
}

export interface LimitRequestErrorResponse {
  error: 'already_requested' | 'not_needed' | 'too_many_requests';
  message: string;
}

// Error body for requests refused by a usage limit (HTTP 429).
export interface LimitReachedResponse {
  error: 'limit_reached';
  kind: UsageLimitKind;
  tier: UsageTier;
  message: string;
  // When the daily budget resets (ISO), or null for limits that do not reset.
  resetsAt: string | null;
}

// GET /auth/config: public, never contains secrets.
export interface AuthConfigResponse {
  enabled: boolean;
  signupMode: SignupMode;
  providers: {
    google: boolean;
    email: boolean;
  };
  // TV sign-in (device pairing) is available.
  deviceSignIn: boolean;
}

// POST /auth/email/start (202)
export interface EmailSignInStartResponse {
  challengeId: string;
  maskedEmail: string;
  resendAfterSeconds: number;
  expiresInSeconds: number;
}

// POST /auth/email/resend (200)
export interface EmailSignInResendResponse {
  resendAfterSeconds: number;
  expiresInSeconds: number;
}

// POST /auth/email/verify (200): where the app should go next, relative to its base path.
export interface EmailSignInVerifyResponse {
  next: '/' | '/namespace-picker' | '/request-invite';
}

// Error bodies from the /auth/email/* endpoints.
export interface EmailSignInErrorResponse {
  error: 'invalid_email' | 'invalid_code' | 'expired' | 'rate_limited' | 'email_unavailable';
  attemptsLeft?: number;
  retryAfterSeconds?: number;
}

// GET /auth/me
export interface AuthMeResponse {
  enabled: boolean;
  email: string | null;
  namespaceId: string;
  // Signed in as a TV (device pairing): gameplay only.
  deviceSession?: boolean;
}

// POST /auth/device/start (202). The device token itself is an HttpOnly cookie.
export interface DevicePairingStartResponse {
  userCode: string;
  expiresInSeconds: number;
  intervalSeconds: number;
}

// GET /auth/device/poll (200). On approved, the response also sets the sign-in cookie.
export interface DevicePairingPollResponse {
  status: 'pending' | 'slow_down' | 'approved' | 'denied' | 'expired';
}

// POST /auth/device/lookup (200)
export interface DevicePairingLookupResponse {
  deviceLabel: string;
  createdAt: number;
  expiresAt: number;
}

// POST /auth/device/approve (200). signedOutLabel: the TV signed out to stay within 5.
export interface DevicePairingApproveResponse {
  deviceLabel: string;
  signedOutLabel: string | null;
}

// Error bodies from /auth/device/lookup, approve and deny.
export interface DevicePairingErrorResponse {
  error: 'invalid_code' | 'rate_limited' | 'not_member';
  retryAfterSeconds?: number;
}

// GET /auth/devices: the signed-in user's TVs. Times are epoch ms.
export interface DeviceGrantSummary {
  id: string;
  label: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
}

// 409 body when the browser's X-Namespace-Id header (the namespace it believes is
// active) no longer matches the cookie, e.g. another tab switched realms. The header
// is a consistency check only: the cookie, not the header, selects the namespace.
export interface NamespaceChangedResponse {
  error: 'namespace_changed';
}

// 401 body when the sign-in is valid but the cookie's namespace is no longer one
// of the user's memberships. The client can recover via the session namespace routes.
export interface NamespaceAccessLostResponse {
  error: 'Invalid or expired session';
  code: 'namespace_access_lost';
}

export interface SessionNamespace {
  id: string;
  name: string;
  // The signed-in user owns this realm (responsible for its usage).
  isOwner: boolean;
}

// GET /auth/session/namespaces - memberships of the signed-in user.
export interface SessionNamespacesResponse {
  // Null when the cookie's namespace is no longer a membership.
  currentNamespaceId: string | null;
  namespaces: SessionNamespace[];
  // Member invitations are on and this user may invite to the current realm.
  canInvite: boolean;
}

// Member invitations ("Invite your party").
export type InvitationDelivery = 'sending' | 'sent' | 'failed';

export interface InvitationSummary {
  id: string;
  email: string;
  // True when the signed-in user sent it (members only see their own).
  mine: boolean;
  createdAt: string;
  expiresAt: string;
  expired: boolean;
  delivery: InvitationDelivery;
  // When the resend cooldown ends (ISO).
  resendAvailableAt: string;
}

// GET /namespace/invitations
export interface NamespaceInvitationsResponse {
  enabled: boolean;
  canInvite: boolean;
  isOwner: boolean;
  memberInvitesEnabled: boolean;
  invitations: InvitationSummary[];
}

export type InvitationErrorCode =
  | 'invites_disabled'
  | 'forbidden'
  | 'invalid_email'
  | 'already_member'
  | 'rate_limited'
  | 'cooldown'
  | 'delivery_failed'
  | 'realm_not_ready'
  | 'not_found';

export interface InvitationErrorResponse {
  error: InvitationErrorCode;
  message: string;
  retryAfterSeconds?: number;
}

// POST /namespace/invitations and /namespace/invitations/:id/resend
export interface InvitationSentResponse {
  invitation: InvitationSummary;
}

// What a matching token reveals. Random tokens only ever get 'invalid'.
export type InvitationState = 'valid' | 'expired' | 'revoked' | 'superseded' | 'accepted' | 'disabled' | 'invalid';

// POST /auth/invitations/inspect
export interface InspectInvitationResponse {
  state: InvitationState;
  realmName?: string;
  // Masked, e.g. "j***@example.com".
  inviter?: string;
  recipient?: string;
  expiresAt?: string;
  // Who this browser is signed in as, relative to the invitation.
  currentAccount?: 'none' | 'recipient' | 'other';
  // For 'accepted': the signed-in recipient can still enter the realm.
  canOpenRealm?: boolean;
}

// POST /auth/invitations/accept error body.
export interface AcceptInvitationErrorResponse {
  error: InvitationState | 'signed_in_as_other' | 'signup_closed' | 'rate_limited';
}

// Personal access tokens for the MCP endpoint. A token grants one
// namespace and these scopes; the secret is shown once at creation.
export type AccessTokenScope = 'adventures:read' | 'adventures:play' | 'adventures:create' | 'images:generate';

export interface AccessTokenSummary {
  id: string;
  label: string;
  // First characters of the secret, to tell tokens apart. Never the full secret.
  prefix: string;
  namespaceId: string;
  namespaceName: string | null;
  scopes: AccessTokenScope[];
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

// GET /access-tokens
export interface AccessTokenListResponse {
  // MCP is enabled on this server and the signed-in user has MCP access in this realm
  // (per-user override, or the realm tier is in MCP_DEFAULT_TIERS).
  eligible: boolean;
  // MCP is enabled on this server at all (Settings shows the section to everyone).
  mcpAvailable: boolean;
  // Assistants can connect by signing in (MCP_OAUTH_ENABLED), without a token.
  oauthAvailable: boolean;
  // The user may ask for access now (not eligible, not blocked, nothing open, under the cap).
  canRequestAccess: boolean;
  // The user's latest access request while it is still relevant (open or declined).
  accessRequest: McpAccessRequestState | null;
  mcpUrl: string | null;
  namespaceName: string | null;
  maxActiveTokens: number;
  tokens: AccessTokenSummary[];
}

export interface McpAccessRequestState {
  status: 'pending' | 'denied';
  createdAt: string;
}

// POST /access-tokens/request errors
export interface McpAccessRequestErrorResponse {
  error: 'not_available' | 'not_needed' | 'already_requested' | 'too_many_requests';
  message: string;
}

// GET /access-tokens/grants: assistants connected through OAuth sign-in.
export interface OAuthGrantSummary {
  id: string;
  clientName: string | null;
  // Host of the app's Client ID Metadata Document URL; null for unverified apps.
  verifiedHost: string | null;
  namespaceId: string;
  namespaceName: string | null;
  scopes: AccessTokenScope[];
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

// GET /oauth-consent/:requestId: what an MCP client asks for, shown on the consent page.
export interface OAuthConsentDetailsResponse {
  client: {
    // Self-declared for unverified apps.
    name: string | null;
    // Host of the app's Client ID Metadata Document URL; null for unverified apps.
    verifiedHost: string | null;
    // Where the browser returns after the decision (host only).
    redirectHost: string;
  };
  requestedScopes: AccessTokenScope[];
  realms: { id: string; name: string; eligible: boolean }[];
  currentNamespaceId: string;
  expiresAt: string;
}

// POST /oauth-consent/:requestId
export interface OAuthConsentDecisionResponse {
  redirectUrl: string;
}

// POST /access-tokens and POST /access-tokens/:id/rotate (201)
export interface AccessTokenCreatedResponse {
  token: AccessTokenSummary;
  secret: string;
}

// GET /access-tokens/auto-confirm: this player's MCP auto-confirm setting per adventure
// in the signed-in realm.
export interface AutoConfirmListResponse {
  adventures: { id: string; title: string; enabled: boolean }[];
}

export interface Capabilities {
  hasCloudAI: boolean;
  hasTts: boolean;
  ttsLegacyModel: boolean;
  // Voices the server's narrator can speak. Absent on older servers: treat as all voices.
  ttsVoices?: OpenAiTtsVoice[];
}

// Saved voice ids must stay readable forever: never remove an id, only stop offering it.
export const OPENAI_TTS_VOICES = ['ash', 'cedar', 'marin', 'sage', 'shimmer', 'fable', 'onyx', 'nova'] as const;
export type OpenAiTtsVoice = typeof OPENAI_TTS_VOICES[number];

export const OPENAI_TTS_VOICE_LABELS: Record<OpenAiTtsVoice, string> = {
  ash:     'Ash (epic storyteller)',
  cedar:   'Cedar (warm narrator)',
  marin:   'Marin (clear narrator)',
  sage:    'Sage (calm)',
  shimmer: 'Shimmer (light)',
  fable:   'Fable (storybook)',
  onyx:    'Onyx (deep)',
  nova:    'Nova (bright)',
};

// cedar and marin require gpt-4o-mini-tts; not available on tts-1 / tts-1-hd
export const OPENAI_TTS_VOICES_GPT4O_ONLY = new Set<OpenAiTtsVoice>(['cedar', 'marin']);

// fable, onyx and nova exist only on the /audio/speech models; the Realtime narrator cannot speak them.
export const OPENAI_TTS_VOICES_SPEECH_ONLY = new Set<OpenAiTtsVoice>(['fable', 'onyx', 'nova']);

export const OPENAI_TTS_DEFAULT_VOICE: OpenAiTtsVoice = 'ash';

// The voice that will actually speak: the requested one when the narrator supports it,
// else the default, else the first supported voice. Never changes the saved preference.
export function resolveTtsVoice(requested: OpenAiTtsVoice, supported: readonly OpenAiTtsVoice[]): OpenAiTtsVoice {
  if (supported.length === 0 || supported.includes(requested)) {
    return requested;
  }
  return supported.includes(OPENAI_TTS_DEFAULT_VOICE) ? OPENAI_TTS_DEFAULT_VOICE : supported[0];
}

export type SessionListEventType = 'connected' | 'heartbeat' | 'session_changed' | 'preview_image_available' | 'instant_start_ready' | 'instant_start_origin_ready';

// One question-and-answer round about a draft action. The client carries the whole
// exchange with the original draft, so the server can read them together.
// POST /session/:id/ask response: a short DM answer to an out-of-character question
// ("Ask the DM"). Transient: never stored, never advances the story.
export interface AskDmPayload {
  turnId: number;
  revision: number;
  question: string;
  answer: string;
}

// POST /session/:id/ideas response and the ideas_updated event payload.
export interface IdeasPayload {
  turnId: number;
  revision: number;
  characterId: string;
  choices: Choice[];
  degraded: boolean;
}

export interface ActionClarification {
  question: string;
  answer: string;
}

// Returned by /preview-action instead of a preview when the server needs one more
// detail. Nothing is stored or mutated; the player answers and previews again.
export interface PreviewClarification {
  kind: 'clarification';
  question: string;
  previewRevision: number;
}

export interface FreeActionPreview {
  // Server-issued handle binding this preview's mechanics to the session revision.
  // Sent back on confirmation; a stale handle is rejected so the player re-previews.
  previewId?: string;
  // Set for a draft with gear attached (use/give an item): resolved without a roll.
  itemAction?: {
    kind: 'item_use' | 'item_give';
    itemName: string;
    ownerName: string;
    targetName?: string;
  };
  originalAction: string;
  interpretedAction: string;
  narration?: string;
  stat: Stat;
  difficulty: Difficulty;
  difficultyValue?: number;
  warnings: string[];
  helperBonus?: number;
  helperCharacterName?: string;
  choiceItemBonus?: number;
  choiceItemName?: string;
  choiceItemOwnerName?: string;
  characterBonus?: number;
  characterBonusLabel?: string;
  // Why the hero gets that bonus, for example: a social move, "heal".
  characterBonusReason?: string;
  flavor?: ChoiceFlavor;
  pendingIntent?: string;
  pendingTargetCharacterId?: string;
  // Client-only, never sent by the server: the preview request failed and the client
  // filled in defaults. Confirming it sends the client's mechanics, as its warning says.
  clientFallback?: boolean;
  school?: 'fire' | 'frost' | 'light' | 'shadow' | 'nature' | 'storm' | 'mind' | 'force' | 'holy' | 'mechanical' | null;
  actionTags?: string[];
  likelyEnemyId?: string;
  likelyEnemyName?: string;
  weakPointMatch?: { label: string; description: string } | null;
}

// A saved campaign a realm can start new adventures from (#156). Every adventure
// started from one is long-lived. The list answers summaries; GET /campaign-templates/:id
// adds the settings and the DM Prep.
export interface CampaignTemplateSummary {
  id: string;
  name: string;
  // A one-line premise.
  description: string;
  encounterCount: number;
  hasParty: boolean;
  // Send back as expectedRevision when saving a change.
  revision: number;
  createdAt: number;
  updatedAt: number;
}

// A hero of a template's ready party (#160): who the hero is, never progress or items.
export interface TemplateHero {
  name: string;
  class: string;
  species: string;
  quirk: string;
  stats: { might: number; magic: number; mischief: number };
  gender?: string;
  history?: string;
  // Reused in every adventure made from the template, never painted again.
  avatarUrl?: string;
  // AI heroes (#376): missing means the family plays the hero.
  playedBy?: HeroPlayedBy;
  aiRole?: AiHeroRole;
}

export interface CampaignTemplate extends CampaignTemplateSummary {
  worldDescription?: string;
  difficulty: Difficulty;
  gameMode: GameMode;
  // Prose plus a trailing ENCOUNTER_SEEDS block (without pictures), as the campaign
  // wizard edits it and GET /session/:id/dm-prep answers it.
  dmPrep: string;
  // Empty without a ready party.
  party: TemplateHero[];
}

export interface CampaignTemplateListResponse {
  templates: CampaignTemplateSummary[];
  // How many templates a realm may keep.
  limit: number;
}

// Shared story links (#214). A realm member shares an adventure at any stage as a read-only
// public page. Only a hash of the link token is stored, so the link is shown once.
export interface StoryShareStatus {
  shared: boolean;
  // When the current link was made, epoch milliseconds; null when not shared.
  createdAt: number | null;
}

export interface StoryShareCreated {
  // The link token for /story/<token>. Returned only once.
  token: string;
  createdAt: number;
}

export interface SharedStoryHero {
  name: string;
  class: string;
  avatarUrl?: string;
}

export interface SharedStoryTurn {
  narration: string;
  imageUrl?: string;
}

// The public view of a shared story: public recap, status, narration and pictures, never DM Prep,
// riddle answers, player-typed actions, realm or user details.
export interface SharedStory {
  status: 'in_progress' | 'ended' | 'fallen';
  recap: string | null;
  title: string;
  heroes: SharedStoryHero[];
  turns: SharedStoryTurn[];
  // The final conclusion turn's narration, when the adventure has one.
  epilogue: string | null;
}

// Shared hero links (#243): the same shapes as story links, for one hero.
export type HeroShareStatus = StoryShareStatus;
export type HeroShareCreated = StoryShareCreated;

// The public view of a shared hero: portrait, name, class, level and the adventure's
// title only, never quirks, history, realm or user details.
export interface SharedHero {
  name: string;
  class: string;
  // levelLabel(): "Level 4", or "Level 10, Ten-acious" at the top.
  levelLabel: string;
  avatarUrl?: string;
  adventureTitle: string;
  // Omitted when blank.
  quirk?: string;
  // Earned traits without their effects; omitted when the hero has none. whenItWorks is
  // the plain line describeTraitWhen() builds, missing for a trait without an effect.
  traits?: (Pick<HeroTrait, 'name' | 'description' | 'support'> & { whenItWorks?: string })[];
}
