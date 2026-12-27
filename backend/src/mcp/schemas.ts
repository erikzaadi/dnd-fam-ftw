import { z } from 'zod';
import { CAMPAIGN_BRIEF_SECTIONS, TEXT_LIMITS } from '@dnd-fam-ftw/shared';
import { MAX_DM_PREP_CHARS } from '../lib/dmPrepCheck.js';
import { DIFFICULTY_VALUES, GAME_MODE_VALUES } from '../types.js';

// MCP wire contracts. Outputs are an explicit allowlist of player-facing fields: never
// adventure plans, riddle answers, prompts, diagnostics, storage keys, or image URLs
// (generated images are not access-protected yet). DM Prep appears only in the campaign
// tools (check_dm_prep, draft_dm_prep, get_dm_prep, update_dm_prep), for the person
// building the campaign; play tools never return it. Nullable instead of optional, so
// every field is always present in structured results.

const MAX_ID = 100;

export const adventureIdSchema = z.string().trim().min(1).max(MAX_ID)
  .describe('Adventure ID from list_adventures or create_adventure.');

export const listAdventuresInput = {
  cursor: z.string().max(200).optional().describe('nextCursor from a previous list_adventures result.'),
  limit: z.number().int().min(1).max(25).optional().describe('How many adventures to return (default 10, max 25).'),
};

export const getAdventureInput = {
  adventureId: adventureIdSchema,
  historyLimit: z.number().int().min(1).max(10).optional().describe('How many recent story turns to include (default 3, max 10).'),
  beforeTurnId: z.number().int().positive().optional().describe('Page back: only include turns older than this turn ID (historyCursor from a previous result).'),
};

const adventureStatus = z.enum(['active', 'concluding', 'completed', 'party_defeated']);
const adventureFormat = z.enum(['one_evening', 'long_lived']);

export const adventureListItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: adventureStatus,
  format: adventureFormat,
  turn: z.number(),
  lastPlayedAt: z.string().nullable(),
  party: z.array(z.object({ name: z.string(), class: z.string(), species: z.string() })),
});

export const listAdventuresOutput = {
  adventures: z.array(adventureListItemSchema),
  nextCursor: z.string().nullable(),
};

const statsSchema = z.object({ might: z.number(), magic: z.number(), mischief: z.number() });

const traitSchema = z.object({
  name: z.string(),
  description: z.string(),
  // Helps an ally or the whole team.
  support: z.boolean(),
  // What it does in the game and when, in plain words ("Adds +2 healing when Pip heals a
  // teammate. Works on a successful roll."). Null for a trait from before effects existed.
  whenItWorks: z.string().nullable(),
});

export const heroSchema = z.object({
  id: z.string(),
  name: z.string(),
  class: z.string(),
  species: z.string(),
  quirk: z.string(),
  gender: z.string().nullable(),
  // How to say the name out loud, as a plain respelling. Null without a hint.
  pronunciation: z.string().nullable(),
  // One sentence about the hero's earlier adventures, for heroes brought from another adventure.
  history: z.string().nullable(),
  // ai: the server plays this hero (an AI hero, #376) with let_ai_hero_act. family: a player does.
  playedBy: z.enum(['family', 'ai']),
  // What an AI hero does for the party: healer, tank, or helper. Null for a family hero.
  aiRole: z.enum(['healer', 'tank', 'helper']).nullable(),
  hp: z.number(),
  maxHp: z.number(),
  status: z.enum(['active', 'downed']),
  stats: statsSchema,
  inventory: z.array(z.object({
    // Pass as item.itemId to preview_action to use or give this item.
    id: z.string(),
    name: z.string(),
    description: z.string(),
    // For example "+1 might" or "heals 3". Empty when the item has no fixed bonus.
    bonuses: z.array(z.string()),
    consumable: z.boolean(),
    charges: z.number().nullable(),
  })),
  effects: z.array(z.object({
    name: z.string(),
    kind: z.enum(['buff', 'curse']),
    remainingTurns: z.number().nullable(),
  })),
  // Long-lived adventures only; null in one-evening adventures.
  level: z.number().nullable(),
  xp: z.number().nullable(),
  traits: z.array(traitSchema).nullable(),
  // A trait offer waiting for the player's pick (pick_trait). Null when none is waiting.
  traitOffer: z.object({ level: z.number(), options: z.array(traitSchema) }).nullable(),
});

export const encounterSchema = z.object({
  name: z.string(),
  round: z.number(),
  objective: z.string().nullable(),
  enemies: z.array(z.object({
    name: z.string(),
    role: z.string(),
    hp: z.number(),
    maxHp: z.number(),
    status: z.string(),
    // Only weaknesses the heroes have discovered and not yet broken (matches the encounter panel).
    knownWeaknesses: z.array(z.string()),
    traits: z.array(z.string()),
  })),
});

export const operationSchema = z.object({
  id: z.string(),
  requestId: z.string(),
  kind: z.string(),
  status: z.enum(['accepted', 'running', 'completed', 'failed']),
  resultRevision: z.number().nullable(),
  turnId: z.number().nullable(),
  errorCode: z.string().nullable(),
  // UTC ISO 8601 times ending in Z: accepted, last change, and done (null while it runs).
  createdAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
});

export const turnSchema = z.object({
  turnId: z.number().nullable(),
  // When the turn was committed (UTC ISO 8601, ending in Z). Null when it is not known.
  createdAt: z.string().nullable(),
  turnType: z.string(),
  heroName: z.string().nullable(),
  // True when an AI hero's turn was played by the server (let_ai_hero_act or the website).
  playedByAi: z.boolean(),
  action: z.object({
    text: z.string(),
    success: z.boolean(),
    roll: z.number(),
    // What was added to the die, one entry per part that is not zero. reason says why a
    // social edge or spotlight was given; null for the other parts, whose label says it.
    bonuses: z.array(z.object({ label: z.string(), amount: z.number(), reason: z.string().nullable() })),
    // The die plus the bonuses, compared with target (a natural 20 always succeeds, a natural 1 always fails). Null without a roll.
    total: z.number().nullable(),
    target: z.number().nullable(),
    stat: z.string(),
  }).nullable(),
  rollNarration: z.string().nullable(),
  narration: z.string(),
  changes: z.array(z.string()),
  // Heroes who levelled up on this turn (long-lived adventures only).
  levelUps: z.array(z.object({ heroName: z.string(), level: z.number() })),
  // True when the scene has a picture on the website. The picture itself is not sent.
  hasImage: z.boolean(),
});

export const getAdventureOutput = {
  id: z.string(),
  title: z.string(),
  revision: z.number(),
  turn: z.number(),
  status: adventureStatus,
  format: adventureFormat,
  chapter: z.number().nullable(),
  phase: z.string().nullable(),
  objective: z.string().nullable(),
  resolution: z.string().nullable(),
  wrapUpRequested: z.boolean(),
  // How the party came together, shown before the opening scene. Null until it is written.
  originStory: z.string().nullable(),
  // This player's website setting (on unless "always ask me first"): clean previews go out after an Undo window.
  autoConfirmSafe: z.boolean(),
  // off: no pictures. on_demand: generate_scene_image when the player asks. automatic: every scene.
  imagePolicy: z.enum(['off', 'on_demand', 'automatic']),
  // Settings the player can change with manage_adventure set_settings.
  difficulty: z.string(),
  pacing: z.string(),
  narrationStyle: z.enum(['plain', 'grand']),
  ideasEveryTurn: z.boolean(),
  // The hero who is up. Null (and activeHeroIsAi false) once the adventure has ended.
  activeHeroId: z.string().nullable(),
  activeHeroName: z.string().nullable(),
  // True when the hero who is up is an AI hero: call let_ai_hero_act on the player's next message.
  activeHeroIsAi: z.boolean(),
  party: z.array(heroSchema),
  encounter: encounterSchema.nullable(),
  activeOperation: operationSchema.nullable(),
  latestOperation: operationSchema.nullable(),
  history: z.array(turnSchema),
  // Pass as beforeTurnId to read older turns. Null when there are none.
  historyCursor: z.number().nullable(),
};

const requestIdSchema = z.string().trim().min(8).max(100)
  .describe('A fresh unique ID you generate for this write (for example a UUID). Reuse the SAME ID when retrying after a timeout or lost response; the server then returns the original result instead of acting twice.');

const expectedRevisionSchema = z.number().int().min(0)
  .describe('The adventure revision you last read (get_adventure or a previous result). If the story moved on, the call is refused and you should read the adventure again.');

export const previewActionInput = {
  adventureId: adventureIdSchema,
  expectedRevision: expectedRevisionSchema,
  action: z.string().trim().min(1).max(TEXT_LIMITS.playerAction).describe('What the player says their hero tries, in the player\'s own words. Do not embellish or decide the outcome.'),
  clarifications: z.array(z.object({
    question: z.string().min(1).max(300).describe('The question the server asked.'),
    answer: z.string().trim().min(1).max(TEXT_LIMITS.playerAction).describe('The player\'s own answer.'),
  }).strict()).max(2).optional().describe('Earlier server questions about this same draft and the player\'s answers, oldest first.'),
  item: z.object({
    use: z.enum(['use_item', 'give_item']),
    itemId: z.string().min(1).max(100).describe('Item id from the hero\'s inventory in get_adventure.'),
    ownerHeroId: z.string().min(1).max(100).describe('The hero who is up (activeHeroId in get_adventure): only they can use or give gear, from their own inventory.'),
    targetHeroId: z.string().min(1).max(100).optional().describe('Required for give_item; optional for using an item on another hero.'),
  }).strict().optional().describe('Only when the player explicitly uses or gives a specific inventory item.'),
  requestId: z.string().trim().min(8).max(100).optional().describe('Optional. Reuse the same ID when retrying this exact preview after a timeout, so it is not paid for twice.'),
};

export const previewActionOutput = {
  outcome: z.enum(['preview', 'clarification']),
  // Pass to confirm_action. Null for a clarification, or when the story moved while previewing.
  previewId: z.string().nullable(),
  revision: z.number(),
  heroName: z.string().nullable(),
  // The server's question when outcome is clarification. Ask the player; never answer it yourself.
  question: z.string().nullable(),
  originalAction: z.string().nullable(),
  interpretedAction: z.string().nullable(),
  stat: z.string().nullable(),
  difficulty: z.string().nullable(),
  target: z.number().nullable(),
  bonuses: z.array(z.string()),
  warnings: z.array(z.string()),
  itemAction: z.object({
    kind: z.enum(['item_use', 'item_give']),
    itemName: z.string(),
    ownerName: z.string(),
    targetName: z.string().nullable(),
  }).nullable(),
  // True for a clean preview (no warnings, gear, or clarification) while the player has
  // not chosen "always ask me first": send it with confirm_action undoWindow true.
  autoConfirmEligible: z.boolean(),
};

export const confirmActionInput = {
  adventureId: adventureIdSchema,
  previewId: z.string().trim().min(1).max(100).optional().describe('previewId from preview_action. Send this or ideaId.'),
  ideaId: z.number().int().positive().optional().describe('ideaId from get_ideas, for the idea the player picked. Send this or previewId.'),
  expectedRevision: expectedRevisionSchema,
  requestId: requestIdSchema,
  undoWindow: z.boolean().optional().describe('true when sending an autoConfirmEligible preview without asking: the server waits a few seconds first, and cancelling this call stops it. Leave false after the player explicitly confirmed.'),
};

export const getIdeasInput = {
  adventureId: adventureIdSchema,
  expectedRevision: expectedRevisionSchema,
};

export const getIdeasOutput = {
  heroId: z.string().describe('The hero who is up, whom the ideas are for.'),
  heroName: z.string(),
  ideas: z.array(z.object({
    ideaId: z.number().describe('Pass to confirm_action as ideaId to play this idea.'),
    text: z.string(),
    stat: z.string().describe('might, magic or mischief.'),
    difficulty: z.string(),
    target: z.number().nullable().describe('The roll needed, when known.'),
    riddleAnswer: z.boolean().describe('True when the idea answers a riddle (no roll).'),
    trait: z.string().nullable().describe('The hero\'s trait this idea uses, or null.'),
  })),
  revision: z.number(),
};

export const letAiHeroActInput = {
  adventureId: adventureIdSchema,
  expectedRevision: expectedRevisionSchema,
  requestId: requestIdSchema,
  hint: z.string().trim().max(TEXT_LIMITS.aiHeroHint).optional().describe('The player\'s own words when they suggest what the AI hero might do without deciding it ("maybe Zara should look after Mia"). If the player says what the hero does, preview it as their action instead. Never invent a hint. In a run it is for the first turn only.'),
  untilFamilyHero: z.boolean().optional().describe('true: play the AI heroes one after another, in one operation, until a family hero is up. Only when the player asked for AI turns in a row. Default: one turn.'),
  stopBeforeHeroId: z.string().trim().min(1).max(100).optional().describe('With untilFamilyHero: stop before this AI hero, because the player said they will play it themselves.'),
  maxTurns: z.number().int().min(1).optional().describe('With untilFamilyHero: play at most this many AI turns. Default and cap: the number of AI heroes in the party.'),
};

export const operationResultOutput = {
  operation: operationSchema,
  replayed: z.boolean(),
  // Suggested wait before calling get_operation.
  retryAfterSeconds: z.number().nullable(),
};

export const getOperationInput = {
  adventureId: adventureIdSchema,
  operationId: z.string().trim().min(1).max(100).optional().describe('Operation id from confirm_action, let_ai_hero_act, create_adventure, quick_start_adventure, or manage_adventure.'),
  requestId: z.string().trim().min(1).max(100).optional().describe('The requestId of a write whose response was lost. Use when you have no operationId.'),
  waitSeconds: z.number().int().min(0).max(25).optional().describe('Wait up to this many seconds for the operation to finish before answering (default 20).'),
  afterTurnId: z.number().int().min(0).optional().describe('Return only turns newer than this turnId, and answer as soon as there is one instead of waiting for the operation to finish. 0 for the first call.'),
};

export const getOperationOutput = {
  operation: operationSchema,
  done: z.boolean(),
  partyHealth: z.array(heroSchema.pick({ name: true, hp: true, maxHp: true, status: true }).extend({
    isAi: z.boolean(),
    isActive: z.boolean(),
  })).nullable(),
  revision: z.number().nullable(),
  // Turns this operation committed, oldest first (an action can also add rescue or ending turns).
  // Holds the turns so far while done is false. With afterTurnId, only newer ones.
  turns: z.array(turnSchema),
  retryAfterSeconds: z.number().nullable(),
  message: z.string().nullable(),
  // The hero who is up once the operation is done. isAi: its turn waits for the player's next message.
  nextHero: z.object({ name: z.string(), isAi: z.boolean() }).nullable(),
  // Set when the operation's turns were part of a fight: started (with the foes), still
  // going (with their health), or ended. summary is ready-to-show text.
  combat: z.object({
    started: z.boolean(),
    ended: z.boolean(),
    outcome: z.enum(['active', 'defeated', 'fled', 'surrendered', 'resolved']),
    encounter: encounterSchema,
    summary: z.array(z.string()),
  }).nullable(),
  // Only for a completed start operation (a new adventure's opening): present this before the opening scene.
  opening: z.object({
    title: z.string(),
    originStory: z.string().nullable(),
    party: z.array(z.object({
      name: z.string(),
      class: z.string(),
      species: z.string(),
      quirk: z.string(),
      history: z.string().nullable(),
    })),
  }).nullable(),
  // Heroes with a trait to pick once the operation is done, in party order.
  traitOffers: z.array(z.object({
    heroId: z.string(),
    heroName: z.string(),
    level: z.number(),
    options: z.array(traitSchema),
  })),
  // Signature traits (level 10, no pick) that heroes earned in this operation.
  grantedTraits: z.array(z.object({
    heroId: z.string(),
    heroName: z.string(),
    name: z.string(),
    description: z.string(),
    whenItWorks: z.string().nullable(),
  })),
};

export const askDmInput = {
  adventureId: adventureIdSchema,
  question: z.string().trim().min(1).max(300).describe('The player\'s out-of-character question about the current scene, in their words.'),
};

export const askDmOutput = {
  answer: z.string(),
  turnId: z.number(),
  revision: z.number(),
};

const heroText = (max: number) => z.string().trim().min(1).max(max);

const heroStat = z.number().int().min(1).max(5);

export const editHeroInput = z.object({
  adventureId: adventureIdSchema,
  heroId: z.string().trim().min(1).max(MAX_ID),
  expectedRevision: expectedRevisionSchema,
  name: heroText(TEXT_LIMITS.heroName).optional(),
  class: heroText(TEXT_LIMITS.heroClass).optional(),
  species: heroText(TEXT_LIMITS.heroSpecies).optional(),
  gender: z.string().trim().max(TEXT_LIMITS.heroGender).optional(),
  pronunciation: z.string().trim().max(TEXT_LIMITS.heroPronunciation).optional().describe('How to say the name, as a plain respelling such as "THRUM-bo" (not IPA). Empty clears it.'),
  quirk: z.string().trim().max(TEXT_LIMITS.heroQuirk).optional(),
  history: z.string().trim().max(TEXT_LIMITS.heroHistory).optional(),
  playedBy: z.enum(['family', 'ai']).optional().describe('Keep at least one family hero.'),
  aiRole: z.enum(['healer', 'tank', 'helper']).optional().describe('Only for a hero played by AI.'),
  stats: z.object({ might: heroStat, magic: heroStat, mischief: heroStat }).strict().optional(),
}).strict();

export const editHeroOutput = z.object({
  hero: heroSchema,
  revision: z.number(),
  repainting: z.boolean(),
});

// The most heroes a party can have through MCP, as in create_adventure.
export const MAX_MCP_PARTY = 5;

export const addHeroInput = {
  adventureId: adventureIdSchema,
  expectedRevision: expectedRevisionSchema,
  name: heroText(TEXT_LIMITS.heroName),
  class: heroText(TEXT_LIMITS.heroClass).describe('e.g. Wizard, Knight, Rogue, Bard. Stats and hit points come from the class.'),
  species: heroText(TEXT_LIMITS.heroSpecies).describe('e.g. Elf, Gnome, Talking Cat.'),
  quirk: z.string().trim().max(TEXT_LIMITS.heroQuirk).optional(),
  gender: z.string().trim().max(TEXT_LIMITS.heroGender).optional(),
  pronunciation: z.string().trim().max(TEXT_LIMITS.heroPronunciation).optional().describe('How to say the name, as a plain respelling such as "THRUM-bo" (not IPA). Only when the player gives one.'),
  playedBy: z.enum(['family', 'ai']).optional().describe('family (default): a player plays this hero. ai: the server plays it with let_ai_hero_act. Only when the player asks for an AI hero.'),
  aiRole: z.enum(['healer', 'tank', 'helper']).optional().describe('Only with playedBy ai: healer, tank or helper (the default).'),
};

export const addHeroOutput = {
  hero: heroSchema,
  revision: z.number(),
  painting: z.boolean().describe('True when a portrait is being painted in the background.'),
};

export const removeHeroInput = {
  adventureId: adventureIdSchema,
  heroId: z.string().trim().min(1).max(MAX_ID).describe('The hero\'s id from get_adventure.'),
  expectedRevision: expectedRevisionSchema,
};

export const removeHeroOutput = {
  removedHeroId: z.string(),
  activeHeroId: z.string().nullable().describe('The hero who is up now.'),
  revision: z.number(),
};

export const createAdventureInput = {
  premise: z.string().trim().min(3).max(600).optional().describe('The player\'s idea for the adventure in their words, e.g. "a silly forest adventure with a grumpy troll". Needed unless templateId is given; with a template it replaces the template\'s world.'),
  heroes: z.union([
    z.literal('auto'),
    z.array(z.object({
      name: heroText(TEXT_LIMITS.heroName),
      class: heroText(TEXT_LIMITS.heroClass).describe('e.g. Wizard, Knight, Rogue, Bard.'),
      species: heroText(TEXT_LIMITS.heroSpecies).describe('e.g. Elf, Gnome, Talking Cat.'),
      quirk: z.string().trim().max(TEXT_LIMITS.heroQuirk).optional(),
      playedBy: z.enum(['family', 'ai']).optional().describe('family (default): a player plays this hero. ai: the server plays it with let_ai_hero_act. Only when the player asks for an AI hero; at least one hero stays a family hero.'),
      aiRole: z.enum(['healer', 'tank', 'helper']).optional().describe('Only with playedBy ai: healer (heals the party), tank (draws the fight), or helper (sets up the next family hero, the default).'),
    }).strict()).min(1).max(MAX_MCP_PARTY),
  ]).optional().describe('"auto" (default) lets the DM make the party, or uses a template\'s ready party. Or describe heroes; the server sets their stats and hit points.'),
  partySize: z.number().int().min(1).max(5).optional().describe('Only with heroes "auto": how many heroes (default 3).'),
  format: z.enum(['one_evening', 'long_lived']).optional().describe('one_evening (default): a story that ends tonight. long_lived only if the player asks for an ongoing campaign.'),
  images: z.enum(['off', 'on_demand']).optional().describe('off (default): text only. on_demand: the player may ask for pictures of scenes later (generate_scene_image).'),
  difficulty: z.enum(DIFFICULTY_VALUES).optional().describe('easy, normal (default), or hard, as on the website.'),
  pacing: z.enum(GAME_MODE_VALUES).optional().describe('cinematic, balanced (default), fast, or zug-ma-geddon: how fast the story moves, as on the website.'),
  dmPrep: z.string().trim().min(1).max(MAX_DM_PREP_CHARS).optional().describe(
    'DM Prep the player built for this adventure, in the DM_PREP.md format (sections, optional ENCOUNTER_SEEDS block). '
    + 'The opening starts from it and no other brief is written. An adventure with DM Prep is always long_lived. It holds secrets: never read it aloud at the table.',
  ),
  templateId: z.string().trim().min(1).max(64).optional().describe(
    'A campaign template id from list_campaign_templates: the adventure starts from its DM Prep, encounter seeds, difficulty, pacing and ready party, and is always long_lived. '
    + 'Not together with dmPrep. difficulty, pacing and premise sent with it win over the template\'s.',
  ),
  requestId: requestIdSchema,
};

export const listCampaignTemplatesInput = {};

export const listCampaignTemplatesOutput = {
  templates: z.array(z.object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
    encounterCount: z.number(),
    hasParty: z.boolean(),
    partySize: z.number(),
  })),
  limit: z.number(),
};

export const saveCampaignTemplateInput = {
  adventureId: adventureIdSchema,
  name: z.string().trim().min(1).max(TEXT_LIMITS.templateName).optional().describe('Template name. Defaults to the adventure\'s name.'),
  description: z.string().trim().max(TEXT_LIMITS.templateDescription).optional().describe('A one-line premise for the template list.'),
  includeParty: z.boolean().optional().describe('Also save the heroes as they were made (never their levels, XP, traits or items), so the campaign comes with a ready party.'),
};

export const saveCampaignTemplateOutput = {
  templateId: z.string(),
  name: z.string(),
  hasParty: z.boolean(),
};

export const quickStartAdventureInput = {
  images: createAdventureInput.images,
  requestId: requestIdSchema,
};

export const startOnboardingAdventureInput = {
  requestId: requestIdSchema,
};

export const createAdventureOutput = {
  adventureId: z.string(),
  operation: operationSchema.nullable(),
  replayed: z.boolean(),
  retryAfterSeconds: z.number().nullable(),
};

export const manageAdventureInput = {
  adventureId: adventureIdSchema,
  action: z.enum(['wrap_up', 'end_here', 'continue_world', 'retry_opening', 'set_images', 'set_settings']).describe(
    'wrap_up: steer the story toward its finale over the next turns. end_here: end now with an epilogue. continue_world: start a new chapter after a completed adventure. retry_opening: start an opening scene that failed to generate. set_images: change when pictures are painted (affects everyone playing this adventure). set_settings: change difficulty, pacing, format, narration style or ideas every turn (affects everyone playing this adventure).',
  ),
  images: z.enum(['off', 'on_demand', 'automatic']).optional().describe('Only for set_images: off, on_demand (only when asked), or automatic (every scene, costs more).'),
  expectedRevision: expectedRevisionSchema,
  requestId: requestIdSchema,
  format: z.enum(['one_evening', 'long_lived']).optional().describe('For continue_world (default one_evening), or with set_settings to switch a running adventure between one evening and long-lived.'),
  difficulty: z.enum(DIFFICULTY_VALUES).optional().describe('Only for set_settings: easy, normal or hard.'),
  pacing: z.enum(GAME_MODE_VALUES).optional().describe('Only for set_settings: cinematic, balanced, fast or zug-ma-geddon.'),
  narrationStyle: z.enum(['plain', 'grand']).optional().describe('Only for set_settings: plain (short, easy sentences) or grand.'),
  ideasEveryTurn: z.boolean().optional().describe('Only for set_settings: write three ready ideas for every new turn.'),
};

export const manageAdventureOutput = {
  action: z.string(),
  // Set for end_here, continue_world, and retry_opening: wait for it with get_operation.
  operation: operationSchema.nullable(),
  replayed: z.boolean(),
  revision: z.number().nullable(),
  retryAfterSeconds: z.number().nullable(),
};

export const pickTraitInput = {
  adventureId: adventureIdSchema,
  heroId: z.string().trim().min(1).max(MAX_ID).describe('The hero\'s id from get_adventure.'),
  traitName: z.string().trim().min(1).max(100).describe('The trait the player picked, exactly as named in the hero\'s traitOffer.'),
  expectedRevision: expectedRevisionSchema,
};

export const pickTraitOutput = {
  heroId: z.string(),
  trait: traitSchema,
  revision: z.number(),
};

// Today's budget (get_usage). Null limits mean no limit on this tier.
export const getUsageOutput = {
  tier: z.string().describe('The realm\'s tier name, as the website shows it.'),
  text: z.object({ used: z.number(), limit: z.number().nullable() }).describe('Text credits used today and the daily limit.'),
  pictures: z.object({ used: z.number(), limit: z.number().nullable() }).describe('Pictures painted today and the daily limit.'),
  picturesPaused: z.boolean().describe('True when no more pictures can be painted today.'),
  adventures: z.object({ used: z.number(), limit: z.number().nullable() }).describe('Adventures in the realm and how many it may keep.'),
  resetsAt: z.string().describe('When today\'s budget resets (ISO, midnight UTC).'),
  connection: z.object({ used: z.number(), limit: z.number() }).describe('Paid assistant actions this connection used today and its daily ceiling.'),
};

// Public share links (hero_share_link, adventure_share_link). The link is shown once, when it is made: only its
// hash is stored.
const shareLinkAction = z.enum(['status', 'create', 'stop'])
  .describe('status: is there a link, and since when. create: make a new public link (turns any earlier one off). stop: turn the link off.');
const confirmPublicSchema = z.boolean().optional()
  .describe('Required as true for create, after the player agreed that anyone with the link can see it.');

export const shareLinkOutput = {
  shared: z.boolean(),
  since: z.string().nullable().describe('When the current link was made (ISO), or null without one.'),
  link: z.string().nullable().describe('The full public link, only right after create. An existing link can\'t be shown again.'),
};

export const heroShareLinkInput = {
  adventureId: adventureIdSchema,
  heroId: z.string().trim().min(1).max(MAX_ID).describe('The hero\'s id from get_adventure.'),
  action: shareLinkAction,
  confirmPublic: confirmPublicSchema,
};

export const heroShareLinkOutput = {
  heroId: z.string(),
  ...shareLinkOutput,
};

export const adventureShareLinkInput = {
  adventureId: adventureIdSchema,
  action: shareLinkAction,
  confirmPublic: confirmPublicSchema,
};

export const adventureShareLinkOutput = {
  adventureId: z.string(),
  ...shareLinkOutput,
};

export const sceneImageInput = {
  adventureId: adventureIdSchema,
  turnId: z.number().int().positive().describe('turnId from get_adventure or get_operation.'),
};

export const generateSceneImageInput = {
  ...sceneImageInput,
  requestId: requestIdSchema,
};

export type AdventureListItem = z.infer<typeof adventureListItemSchema>;
export type McpHero = z.infer<typeof heroSchema>;
export type McpEncounter = z.infer<typeof encounterSchema>;
export type McpOperation = z.infer<typeof operationSchema>;
export type McpTurn = z.infer<typeof turnSchema>;
export type AdventureView = z.infer<z.ZodObject<typeof getAdventureOutput>>;
export type AdventureListView = z.infer<z.ZodObject<typeof listAdventuresOutput>>;
export type PreviewActionView = z.infer<z.ZodObject<typeof previewActionOutput>>;
export type GetOperationView = z.infer<z.ZodObject<typeof getOperationOutput>>;

// Campaign building (DM Prep). These results hold secrets: for the person building the
// campaign, never to be read aloud at the table.

const dmPrepText = z.string().trim().min(1).max(MAX_DM_PREP_CHARS)
  .describe('DM Prep in the DM_PREP.md format: prose sections, optionally followed by an ENCOUNTER_SEEDS: JSON block.');

export const checkDmPrepInput = {
  dmPrep: dmPrepText,
};

export const checkDmPrepOutput = {
  // Section labels found, in DM_PREP.md order ("PREMISE", "VILLAIN", ...).
  sections: z.array(z.string()),
  hasSeedBlock: z.boolean(),
  seeds: z.array(z.object({
    name: z.string(),
    enemyCount: z.number(),
    roles: z.array(z.string()),
    stage: z.string().nullable(),
    minLevel: z.number().nullable(),
  })),
  skippedSeeds: z.array(z.object({
    index: z.number(),
    name: z.string().nullable(),
    reason: z.string(),
    field: z.string().nullable(),
  })),
  gates: z.array(z.object({ name: z.string(), minLevel: z.number() })),
  // Short plain sentences, empty when nothing needs a look.
  warnings: z.array(z.string()),
};

const MAX_ANSWER_CHARS = TEXT_LIMITS.campaignAnswer;
const MAX_WORLD_CHARS = TEXT_LIMITS.worldDescription;
const MAX_DRAFT_SEEDS = 20;

export const draftDmPrepInput = {
  worldDescription: z.string().trim().max(MAX_WORLD_CHARS).optional().describe('The player\'s idea for the world, in their words.'),
  difficulty: z.enum(DIFFICULTY_VALUES).optional().describe('easy, normal (default), or hard.'),
  pacing: z.enum(GAME_MODE_VALUES).optional().describe('cinematic, balanced (default), fast, or zug-ma-geddon.'),
  answers: z.partialRecord(z.enum(CAMPAIGN_BRIEF_SECTIONS), z.string().trim().max(MAX_ANSWER_CHARS)).optional().describe(
    'What the player already wrote, per DM_PREP.md section (PREMISE, TONE, VILLAIN, RECURRING NPCS, LOCATIONS, SETUP/PAYOFF, SECRETS, ...). Kept word for word; empty sections are drafted.',
  ),
  seeds: z.array(z.record(z.string(), z.unknown())).max(MAX_DRAFT_SEEDS).optional().describe(
    'Encounter seeds the player already wrote, in the ENCOUNTER_SEEDS format from DM_PREP.md. Kept as written; seeds that cannot be used are left out.',
  ),
  only: z.array(z.enum([...CAMPAIGN_BRIEF_SECTIONS, 'ENCOUNTER_SEEDS'])).min(1).optional().describe(
    'Draft only these parts (for "fill this in for me" on one step). The result then holds just them.',
  ),
  requestId: requestIdSchema,
};

export const draftDmPrepOutput = {
  // The prose brief, without the seed block.
  brief: z.string(),
  // The player's seeds first, then the drafted ones; null when there are none.
  seeds: z.array(z.record(z.string(), z.unknown())).nullable(),
  // brief and seeds joined: the text to check with check_dm_prep and pass to create_adventure.
  dmPrep: z.string(),
  replayed: z.boolean(),
};

export const getDmPrepInput = {
  adventureId: adventureIdSchema,
};

export const getDmPrepOutput = {
  adventureId: z.string(),
  // The prose and the seed block joined (seed pictures left out): the text to edit and
  // pass back to update_dm_prep. Null when the adventure has no DM Prep.
  dmPrep: z.string().nullable(),
  // The stored encounter seeds without pictures; null when there are none.
  seeds: z.array(z.record(z.string(), z.unknown())).nullable(),
  check: z.object(checkDmPrepOutput),
  // A finished adventure's DM Prep can be read but no longer changed.
  finished: z.boolean(),
  revision: z.number(),
};

export const updateDmPrepInput = {
  adventureId: adventureIdSchema,
  expectedRevision: expectedRevisionSchema,
  dmPrep: dmPrepText.describe(
    'The whole new DM Prep. A trailing ENCOUNTER_SEEDS: block replaces the stored seeds; without one the stored seeds are kept.',
  ),
};

export const updateDmPrepOutput = {
  adventureId: z.string(),
  revision: z.number(),
  // Encounter seeds the adventure now has.
  seedCount: z.number(),
  check: z.object(checkDmPrepOutput),
};
