import { createChatClientForTier } from '../providers/ai/AiProviderFactory.js';
import { getTierRequestSettings, warnIfCutOff, warnIfEmptyTruncation } from '../providers/ai/openAiClient.js';
import { MAX_SEEDS, normalizeEncounterSeeds } from '../lib/encounterSeeds.js';
import { COMBAT_ACTION_RE } from '../lib/textUtils.js';
import { runBackground } from '../middleware/runBackground.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { turnHistoryRepository } from '../repositories/turnHistoryRepository.js';
import { ImageService } from './imageService.js';
import { compileDmPrepPremise } from './dmPrepCompilationService.js';
import type { AdventureFormat, CampaignBriefPart, CampaignBriefSection, EncounterSeed } from '../types.js';
import { answersPromptContext, assembleDraftedBrief, givenAnswers, mergeDraftedSeeds, wantsPart } from './campaignBriefDraft.js';
import { ONE_EVENING_BRIEF_INSTRUCTIONS, parseEveningObjectiveFromBrief, storeEveningObjective } from './adventureObjectiveService.js';

const SUMMARY_INTERVAL = 5;

export const TITLE_STOPWORDS = new Set([
  'lord', 'lady', 'baron', 'baroness', 'sir', 'captain', 'king', 'queen',
  'prince', 'princess', 'count', 'countess', 'duke', 'duchess', 'father',
  'mother', 'brother', 'sister', 'elder', 'archmage', 'the', 'of', 'and',
]);

export function getSignificantNameTokens(fullName: string): string[] {
  return fullName
    .toLowerCase()
    .split(/[\s'-]+/)
    .filter(word => word.length > 3 && !TITLE_STOPWORDS.has(word));
}

export function villainMentionedInAction(villainName: string, action: string): boolean {
  const tokens = getSignificantNameTokens(villainName);
  const lowerAction = action.toLowerCase();
  return tokens.some(t => lowerAction.includes(t));
}

// Names on the summary's OPEN THREATS list ("<name> - <stake>; <name> - <stake>"). Also
// reads a list written as bullets on the following lines.
export function openThreatNames(summary: string | undefined): string[] {
  const list = summary?.match(/OPEN THREATS:([\s\S]*?)(?=\n[A-Z][A-Z ]+:|$)/)?.[1] ?? '';
  return list
    .split(/[;\n]/)
    .map(entry => entry.replace(/^[\s*-]+/, '').split(/ - |:/)[0].trim())
    .filter(name => name && !/^none\b/i.test(name));
}

export const buildCampaignStateSummaryPrompt = (
  previousSummary: string | undefined,
  recentNarrations: string[],
  frozenVillains: string[] = [],
  recentActions: string[] = [],
  currentScene?: string,
): string => {
  const previous = previousSummary
    ? `Story so far: ${previousSummary}\n\n`
    : '';
  let prompt = `${previous}Recent events:\n${recentNarrations.map((n, i) => `${i + 1}. ${n}`).join('\n')}\n\nWrite a concise campaign state summary that helps the next turn move forward. Use this format exactly:
STORY SO FAR: 2-4 factual sentences about key events, discoveries, victories, setbacks, and current location.
CURRENT ARC: Early discovery | Mid escalation | Climax - choose one and add a short reason.
OPEN THREATS: up to 3 named threats or NPCs with an unresolved stake, on one line as "<name> - <what is unresolved>; <name> - <what is unresolved>", or "none". Keep every entry from the previous OPEN THREATS list unless the events show the party dealt with it. A threat that merely went quiet is still open.
NEXT PROMISED BEAT: one concrete next beat the DM should pay off soon.
RECENTLY RESOLVED: one combat, challenge, clue, or scene that should not be repeated.`;

  if (currentScene) {
    prompt += `\n\nThe party's current location is: "${currentScene}".
If the recent narrations show the party has remained in this same location throughout,
add exactly this line at the end:
LOCATION STALL: party remains in ${currentScene} - move them to the place they are heading for.`;
  }

  if (frozenVillains.length > 0) {
    prompt += `\n\nThe following villain(s) have been attacked or repeatedly targeted in player actions but have not become
an active encounter: ${frozenVillains.join(', ')}.
If this is confirmed by the recent actions below, add exactly this line at the end:
FROZEN CONFRONTATION: <villain name> - targeted by players but never escalated.

Recent player actions: ${recentActions.join(' | ')}`;
  }

  return prompt;
};

export const ENCOUNTER_SEEDS_MARKER = 'ENCOUNTER_SEEDS:';

// The brief's prose sections come first and the ENCOUNTER_SEEDS JSON last, so a reply
// that runs out of budget loses the seeds first. A 2000-token budget could stop
// before them, so a quick start would get no prepared encounters.
const CAMPAIGN_BRIEF_MAX_TOKENS = 3000;

export type CampaignBriefTimings = { briefMs?: number; compileMs?: number };

type GenerateCampaignBriefOptions = {
  mediaMode?: 'background' | 'inline';
  onMediaReady?: () => void | Promise<void>;
  // Called once the image brief is stored, without waiting for encounter seed pictures.
  onImageBriefReady?: () => void;
  // When set, background media generation waits for this promise before starting.
  // Used by instant-start to keep heavy image/LLM work from competing with the
  // first-turn narration call for API throughput.
  mediaGate?: Promise<void>;
  // one_evening briefs also define tonight's bounded objective and private payoff.
  adventureFormat?: AdventureFormat;
  // Filled in as each step ends, also when it fails.
  timings?: CampaignBriefTimings;
  // Instant start plays turn 1 from a short opening brief; the full brief must keep it.
  openingBrief?: string;
};

const DIFFICULTY_GUIDANCE: Record<string, string> = {
  easy: 'Stakes are low and forgiving - threats are scary but survivable, setbacks are temporary, and the villain can be reasoned with.',
  normal: 'Balanced stakes - real danger exists but the party has a fair chance if they are clever.',
  hard: 'High stakes and unforgiving - the villain is ruthless, consequences are permanent, and failure has real costs.',
};
const GAME_MODE_GUIDANCE: Record<string, string> = {
  cinematic: 'Focus on drama, character moments, and narrative twists over combat.',
  balanced: 'Mix of combat, exploration, and social challenges.',
  fast: 'Keep it punchy - short scenes, quick escalation, minimal filler.',
  'zug-ma-geddon': 'Pure combat chaos. Every location is an arena. Every NPC is either an enemy or a meatshield.',
};

const buildRealmContext = (worldDescription?: string, displayName?: string, difficulty?: string, gameMode?: string): string => {
  const nameContext = displayName?.trim() ? `\nRealm name: "${displayName.trim()}"` : '';
  const descContext = worldDescription?.trim() ? `\nRealm description: "${worldDescription.trim()}"` : '';
  const difficultyNote = difficulty ? `\nDifficulty: ${difficulty} - ${DIFFICULTY_GUIDANCE[difficulty] ?? ''}` : '';
  const gameModeNote = gameMode ? `\nGame mode: ${gameMode} - ${GAME_MODE_GUIDANCE[gameMode] ?? ''}` : '';
  return `${nameContext}${descContext}${difficultyNote}${gameModeNote}`;
};

const OPENING_BRIEF_MAX_TOKENS = 400;
const OPENING_BRIEF_TIMEOUT_MS = 15_000;
// Same cap as the compiled premise (dmPrepCompilationService.ts).
const OPENING_PREMISE_MAX_CHARS = 600;

// The opening brief's DM context for turn 1: everything but tonight's lines, which
// reach the narrator through the stored adventure objective.
export const openingPremiseFromBrief = (opening: string): string => {
  const premise = opening
    .split('\n')
    .map(line => line.trim())
    .filter(line => line && !/^TONIGHT'?S (OBJECTIVE|PAYOFF):/i.test(line))
    .join('\n');
  return premise.length > OPENING_PREMISE_MAX_CHARS ? premise.slice(0, OPENING_PREMISE_MAX_CHARS) : premise;
};

const tryParseJsonArray = (text: string): EncounterSeed[] | null => {
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const jsonStr = fenceMatch ? fenceMatch[1].trim() : text.trim();
  try {
    return normalizeEncounterSeeds(JSON.parse(jsonStr));
  } catch {
    return null;
  }
};

export const parseEncounterSeeds = (raw: string): { brief: string; seeds: EncounterSeed[] | null } => {
  const markerIdx = raw.indexOf(ENCOUNTER_SEEDS_MARKER);
  if (markerIdx === -1) {
    const candidate = raw.trim();
    // Fallback A: entire response is a bare or fenced JSON array
    if (candidate.startsWith('[') || candidate.startsWith('```')) {
      const seeds = tryParseJsonArray(candidate);
      if (seeds) {
        return { brief: '', seeds };
      }
    }
    // Fallback B: prose + trailing fenced JSON block (AI omitted the ENCOUNTER_SEEDS: marker)
    const lastFenceIdx = candidate.lastIndexOf('```');
    const firstFenceIdx = candidate.indexOf('```');
    if (firstFenceIdx !== -1 && lastFenceIdx !== firstFenceIdx) {
      const fenceBlock = candidate.slice(firstFenceIdx);
      const seeds = tryParseJsonArray(fenceBlock);
      if (seeds) {
        return { brief: candidate.slice(0, firstFenceIdx).trim(), seeds };
      }
    }
    return { brief: candidate, seeds: null };
  }
  const brief = raw.slice(0, markerIdx).trim();
  const jsonRaw = raw.slice(markerIdx + ENCOUNTER_SEEDS_MARKER.length).trim();
  const seeds = tryParseJsonArray(jsonRaw);
  return { brief, seeds };
};

// The brief format the model follows, one line per section.
const briefFormatLines = (format: AdventureFormat | undefined): Array<{ section: CampaignBriefSection; line: string }> => {
  const [tonightObjective, tonightPayoff] = ONE_EVENING_BRIEF_INSTRUCTIONS.split('\n');
  return [
    { section: 'PREMISE', line: 'PREMISE: (1-2 sentences - the core quest, what is at stake, and why the party matters)' },
    { section: 'TONE', line: 'TONE: (family-friendly tone guidance: wonder, danger level, humor style, and one thing to avoid)' },
    { section: 'VILLAIN', line: 'VILLAIN: (name + motivation + sympathetic detail + one tell or behaviour the DM can reuse)' },
    { section: 'RECURRING NPCS', line: 'RECURRING NPCS: (2 NPCs with names, roles, quirks, and how they can help or complicate things)' },
    { section: 'FACTIONS', line: 'FACTIONS: (2 groups with simple goals, one potential ally and one source of trouble)' },
    { section: 'LOCATIONS', line: 'LOCATIONS: (3 key locations, each with a one-line description, obstacle, and notable NPC or clue)' },
    { section: 'SETUP/PAYOFF', line: 'SETUP/PAYOFF: (2 quest objects, clues, passwords, or tokens the party can find early and use later; name where each is found and what later challenge it helps solve)' },
    { section: 'SECRETS', line: 'SECRETS: (3 hidden truths or reveals to uncover over time)' },
    { section: 'ENCOUNTERS', line: 'ENCOUNTERS: (one combat, one exploration challenge, one social challenge, one magical/weird challenge)' },
    { section: 'TREASURE', line: 'TREASURE: (2-3 thematic rewards or items that feel tied to the world)' },
    ...(format === 'long_lived' ? [{ section: 'TRAIT THEMES' as const, line: 'TRAIT THEMES: (2-3 sources of hero talents in this world, like an order that teaches a kind of magic or a spirit that blesses those who protect a place; heroes\' level-up traits draw on them)' }] : []),
    { section: 'STAGES', line: 'STAGES: Early - | Mid - | Climax -' },
    { section: 'DM NOTE', line: 'DM NOTE: (one pacing rule and one fail-forward rule for this campaign)' },
    ...(format === 'one_evening'
      ? [{ section: "TONIGHT'S OBJECTIVE" as const, line: tonightObjective }, { section: "TONIGHT'S PAYOFF" as const, line: tonightPayoff }]
      : []),
  ];
};

const BRIEF_SPECIFICITY = 'Be specific: invent names, places, visual details, clues, and recurring motifs. This guides the AI Dungeon Master turn by turn. Keep it playful, adventurous, and safe for a family table.';

const ENCOUNTER_SEEDS_INSTRUCTIONS = `ENCOUNTER_SEEDS:
A JSON array covering ALL encounters across EVERY stage of the campaign (Early, Mid, and Climax). Include at least one seed per stage. Seeds represent any situation where the party faces something they must fight, disable, bypass, outwit, or negotiate with - including combat enemies, exploration hazards with entity-like threats (creatures, constructs, phantoms, traps with guardians), and climax confrontations. Pure puzzle or social scenes with no opposing entity may be omitted. The climax confrontation MUST always be included. Aim for 3-5 seeds total. Each entry must follow this schema exactly:
{
  "name": "string - short encounter name like Thornwood Guardian",
  "triggerHint": "string - when this encounter fires, e.g. when party enters the Thornwood or approaches the vault",
  "enemies": [
    {
      "name": "string",
      "role": "minion|standard|elite|boss|hazard",
      "weaknesses": [{ "label": "free-form player-facing weakness label, e.g. 'mirror flash', 'old oath', 'cracked moonstone', 'rusted hinge', 'thornwood sap'. Something concrete a hero can target or use (a material, a part, a sound or light, a true name), never an abstract quality like 'bold teamwork' or 'courage'", "school": "the constrained magic/mechanical category that exploits this weakness: fire|frost|light|shadow|nature|storm|mind|force|holy|mechanical|null" }],
      "traits": ["string"]
    }
  ],
  "areas": [{ "label": "string", "tags": ["string"], "effect": "optional 1-sentence quirky or dangerous area effect, e.g. 'slippery ice floor', 'arcane surge zone', 'crumbling ledge'. Omit if none." }],
  "objective": "string - optional combat objective beyond simple defeat",
  "lootHint": "string - one thematic item the party earns from this encounter. Must be a specific named object (e.g. 'tideborn shard', 'sealed crest letter', 'cursed recipe scroll') - never a generic phrase and never a name that echoes the encounter name or enemy names. Omit if no fitting item exists."
}
The JSON block must be a valid JSON array with no extra text or prose inside it. Omit keys with null or empty values.`;

export type DraftCampaignBriefInput = {
  worldDescription?: string;
  displayName?: string;
  difficulty?: string;
  gameMode?: string;
  adventureFormat?: AdventureFormat;
  // Instant start plays turn 1 from a short opening brief; the full brief must keep it.
  openingBrief?: string;
  // The player's text per section, kept word for word; the draft fills the rest.
  answers?: Partial<Record<CampaignBriefSection, string>>;
  // Seeds the player wrote, kept as written.
  seeds?: EncounterSeed[];
  // Only these parts are drafted and returned.
  only?: CampaignBriefPart[];
  // Names the request in logs, like "session=abc".
  label?: string;
  timings?: CampaignBriefTimings;
};

// The campaign brief prompt, or null when there is nothing left to draft (every wanted
// part was written by the player).
export const buildCampaignBriefPrompt = (input: DraftCampaignBriefInput): string | null => {
  const realmContext = buildRealmContext(input.worldDescription, input.displayName, input.difficulty, input.gameMode);
  const openingContext = input.openingBrief?.trim()
    ? `\n\nThis adventure has already started from the opening below. Keep every name, the villain, the opening location${input.adventureFormat === 'one_evening' ? ", tonight's objective and tonight's payoff" : ''} exactly as written, and build the rest of the brief around them:\n"""\n${input.openingBrief.trim()}\n"""`
    : '';
  const given = givenAnswers(input.answers);
  const lines = briefFormatLines(input.adventureFormat).filter(({ section }) => wantsPart(input.only, section) && !given[section]);
  const draftSeeds = wantsPart(input.only, 'ENCOUNTER_SEEDS') && (input.seeds?.length ?? 0) < MAX_SEEDS;
  if (lines.length === 0 && !draftSeeds) {
    return null;
  }
  const formatPart = lines.length > 0
    ? `\n\nUse this format exactly:\n${lines.map(({ line }) => `${line}\n`).join('')}\n${BRIEF_SPECIFICITY}`
    : '\n\nWrite no prose sections, only the block below.';
  const seedsPart = draftSeeds
    ? `\n\n${lines.length > 0 ? 'After the prose sections above, append' : 'Write'} one machine-readable block:\n${ENCOUNTER_SEEDS_INSTRUCTIONS}`
    : '';
  return `Generate a structured DM campaign brief for a family fantasy adventure.${realmContext}${openingContext}${answersPromptContext(given, input.seeds)}${formatPart}${seedsPart}`;
};

export class StorySummaryService {
  static shouldUpdate(turn: number): boolean {
    return turn > 1 && turn % SUMMARY_INTERVAL === 0;
  }

  static async maybeUpdate(sessionId: string, turn: number): Promise<void> {
    if (!this.shouldUpdate(turn)) {
      return;
    }
    try {
      const [session, history] = await Promise.all([
        sessionRepository.getSession(sessionId),
        turnHistoryRepository.getTurnHistory(sessionId),
      ]);
      if (!session) {
        return;
      }

      const recentTurns = history.slice(-SUMMARY_INTERVAL);
      const recentNarrations = recentTurns.map(h => h.narration);
      if (recentNarrations.length === 0) {
        return;
      }

      const recentActions = recentTurns
        .map(h => h.lastAction?.actionAttempt ?? '')
        .filter(Boolean);

      const resolvedNames = new Set(
        (session.pastEncounters ?? [])
          .flatMap(enc => enc.enemies.map(e => e.name.toLowerCase()))
      );
      const hasActiveEncounter = session.encounterState?.status === 'active';

      const targetedSeedVillains = (session.dmPrepEncounters ?? [])
        .flatMap(seed => seed.enemies)
        .filter(e => (e.role === 'boss' || e.role === 'elite') && e.name.length > 6)
        .map(e => e.name)
        .filter(name => recentActions.filter(a => villainMentionedInAction(name, a)).length >= 2);
      // An open threat may be an NPC the party only talks to, so it takes an attack to count.
      const attackedThreats = openThreatNames(session.storySummary)
        .filter(name => recentActions.some(a => COMBAT_ACTION_RE.test(a) && villainMentionedInAction(name, a)));
      const frozenVillains = hasActiveEncounter ? [] : [...new Set([...targetedSeedVillains, ...attackedThreats])]
        .filter(name => !resolvedNames.has(name.toLowerCase()));

      const prompt = buildCampaignStateSummaryPrompt(
        session.storySummary,
        recentNarrations,
        frozenVillains,
        recentActions,
        session.scene,
      );

      const summary = await this.callSummarize(prompt);
      if (summary) {
        const stored = await sessionRepository.updateStorySummary(sessionId, summary, turn);
        if (stored) {
          console.log(`[Summary] Updated at turn ${turn} for session ${sessionId}`);
        } else {
          console.log(`[Summary] Discarded stale summary from turn ${turn} for session ${sessionId}`);
        }
      }
    } catch (err) {
      console.warn('[Summary] maybeUpdate failed:', err);
    }
  }

  static async updateAfterIntervention(sessionId: string, interventionNarration: string, sourceTurn: number, outcome: 'intervention' | 'sanctuary'): Promise<void> {
    try {
      const session = await sessionRepository.getSession(sessionId);
      if (!session) {
        return;
      }

      const previous = session.storySummary ? `Previous Summary: ${session.storySummary}\n\n` : '';
      const prompt = `${previous}A major turning point occurred: "${interventionNarration}"\n\nWrite a NEW, concise story summary (2-4 sentences). 
${outcome === 'sanctuary'
    ? `CRITICAL: The party has just been moved to a safe new location. Explicitly state that they have LEFT the previous scene and its fight behind.
Focus only on the current situation and the essential journey, ignoring defeated or bypassed enemies from the past.`
    : `CRITICAL: The party has just been rescued and pulled a short step back from the fight. The same foes are still nearby and the fight will resume: say so explicitly.
Focus on the current situation and the essential journey.`}
If the previous summary has an OPEN THREATS line, copy it as the last line, without any threat this turning point resolved.`;

      const summary = await this.callSummarize(prompt);
      if (summary && await sessionRepository.updateStorySummary(sessionId, summary, sourceTurn ?? session.turn)) {
        console.log(`[Summary] Updated after intervention for session ${sessionId}`);
      }
    } catch (err) {
      console.warn('[Summary] updateAfterIntervention failed:', err);
    }
  }

  // A short brief that is enough for the opening turn: premise, villain, where it
  // starts and (one evening) tonight's objective. Stores it as the adventure's DM Prep
  // and premise until the full brief replaces them. Returns null on failure.
  static async generateOpeningBrief(
    sessionId: string,
    worldDescription: string | undefined,
    displayName?: string,
    difficulty?: string,
    gameMode?: string,
    options: { adventureFormat?: AdventureFormat } = {},
  ): Promise<string | null> {
    try {
      const prompt = `Write the opening of a DM campaign brief for a family fantasy adventure. Only the opening: the rest of the brief is written later and must fit it.${buildRealmContext(worldDescription, displayName, difficulty, gameMode)}

Use this format exactly, and nothing else:
PREMISE: (1-2 sentences - the core quest, what is at stake, and why the party matters)
VILLAIN: (name + motivation + one tell or behaviour the DM can reuse)
OPENING LOCATION: (where the adventure begins: a named place, one vivid visual detail, and the first problem the party faces there)
${options.adventureFormat === 'one_evening' ? `${ONE_EVENING_BRIEF_INSTRUCTIONS}
` : ''}
Be specific: invent names and places. Keep it playful, adventurous, and safe for a family table. At most 130 words. No em dashes.`;

      const raw = await this.callSummarize(prompt, OPENING_BRIEF_MAX_TOKENS, OPENING_BRIEF_TIMEOUT_MS, `opening brief session=${sessionId}`);
      const opening = raw.trim();
      const premise = openingPremiseFromBrief(opening);
      if (!/PREMISE:/i.test(premise)) {
        console.warn(`[Campaign] Opening brief for session ${sessionId} has no premise; waiting for the full brief`);
        return null;
      }
      await sessionRepository.patchSession(sessionId, { dmPrep: opening, compiledDmPrep: premise });
      if (options.adventureFormat === 'one_evening') {
        const tonight = parseEveningObjectiveFromBrief(opening);
        if (tonight) {
          storeEveningObjective(sessionId, tonight);
        }
      }
      console.log(`[Campaign] Opening brief stored for session ${sessionId} chars=${opening.length}`);
      return opening;
    } catch (err) {
      console.warn('[Campaign] generateOpeningBrief failed:', err);
      return null;
    }
  }

  // A campaign brief and its seeds, drafted and parsed, with nothing stored. With answers,
  // seeds or only, the model drafts just the missing parts and the player's own text is
  // put back word for word. Null when the reply is empty; errors reach the caller.
  static async draftCampaignBrief(input: DraftCampaignBriefInput): Promise<{ brief: string; seeds: EncounterSeed[] | null } | null> {
    const timings = input.timings ?? {};
    const given = givenAnswers(input.answers);
    const prompt = buildCampaignBriefPrompt(input);
    let raw = '';
    if (prompt) {
      const briefStart = Date.now();
      raw = await this.callSummarize(prompt, CAMPAIGN_BRIEF_MAX_TOKENS, 50_000, `campaign brief ${input.label ?? 'draft'}`).finally(() => {
        timings.briefMs = Date.now() - briefStart;
      });
      if (!raw) {
        return null;
      }
    }
    const plain = !input.only && Object.keys(given).length === 0 && !input.seeds?.length;
    if (plain) {
      return parseEncounterSeeds(raw);
    }
    const drafted = raw ? parseEncounterSeeds(raw) : { brief: '', seeds: null };
    return {
      brief: assembleDraftedBrief(drafted.brief, given, input.only),
      seeds: wantsPart(input.only, 'ENCOUNTER_SEEDS') ? mergeDraftedSeeds(input.seeds, drafted.seeds) : null,
    };
  }

  static async generateCampaignBrief(
    sessionId: string,
    worldDescription: string | undefined,
    displayName?: string,
    difficulty?: string,
    gameMode?: string,
    options: GenerateCampaignBriefOptions = {},
  ): Promise<string | null> {
    const timings = options.timings ?? {};
    try {
      const drafted = await this.draftCampaignBrief({
        worldDescription,
        displayName,
        difficulty,
        gameMode,
        adventureFormat: options.adventureFormat,
        openingBrief: options.openingBrief,
        label: `session=${sessionId}`,
        timings,
      });
      if (drafted) {
        const { brief, seeds } = drafted;
        if (!seeds?.length) {
          console.warn(`[Campaign] Brief for session ${sessionId} has no encounter seeds; prepared encounters are off for this adventure`);
        }
        await sessionRepository.patchSession(sessionId, { dmPrep: brief });
        if (options.adventureFormat === 'one_evening') {
          const tonight = parseEveningObjectiveFromBrief(brief);
          if (tonight) {
            storeEveningObjective(sessionId, tonight);
          }
        }
        const compileStart = Date.now();
        const compiled = await compileDmPrepPremise(brief).finally(() => {
          timings.compileMs = Date.now() - compileStart;
        });
        if (compiled) {
          await sessionRepository.patchSession(sessionId, { compiledDmPrep: compiled });
          console.log(`[Campaign] Compiled dmPrep premise for session ${sessionId} chars=${compiled.length}`);
        }
        const generateMedia = async () => {
          const storeImageBrief = async () => {
            const imageBrief = await this.generateDmPrepImageBrief(brief, sessionId);
            await sessionRepository.patchSession(sessionId, { dmPrepImageBrief: imageBrief });
            options.onImageBriefReady?.();
          };
          const [seededWithMedia] = await Promise.all([
            this.generateSeedMedia(seeds, sessionId),
            storeImageBrief(),
          ]);
          await sessionRepository.patchSession(sessionId, { dmPrepEncounters: seededWithMedia });
          if (seededWithMedia) {
            console.log(`[Campaign] ${seededWithMedia.length} encounter seed(s) stored for session ${sessionId}`);
          }
          await options.onMediaReady?.();
        };
        if (options.mediaMode === 'inline') {
          await generateMedia();
        } else if (options.mediaGate) {
          console.log(`[Campaign] Brief ready for session ${sessionId} - media deferred until gate opens`);
          void options.mediaGate.then(() => {
            runBackground(`campaign-media session=${sessionId}`, generateMedia);
          });
        } else {
          console.log(`[Campaign] Brief ready for session ${sessionId} - media generating in background`);
          runBackground(`campaign-media session=${sessionId}`, generateMedia);
        }
        return brief;
      }
      return null;
    } catch (err) {
      console.warn('[Campaign] generateCampaignBrief failed:', err);
      return null;
    }
  }

  static async generateDmPrepImageBrief(dmPrep: string | undefined | null, sessionId?: string): Promise<string | null> {
    if (!dmPrep?.trim()) {
      return null;
    }

    try {
      const prompt = `Summarize this D&D campaign prep into visual-only cues for an image prompt.

Focus only on things that should be visible in a single realm preview image:
- main boss or main threat
- mini-bosses
- recurring NPC archetypes
- iconic story items or artifacts
- signature locations, factions, creatures, colors, silhouettes, and motifs

Omit plot instructions, secrets, pacing notes, mechanics, long lore, and anything not visually renderable.
Avoid wording that implies text, signs, labels, books, maps, scrolls, plaques, inscriptions, runes, glyphs, or symbols.
Return one compact comma-separated phrase, max 45 words.

DM PREP:
${dmPrep}`;

      const label = sessionId ? `DM prep image brief session=${sessionId}` : 'DM prep image brief';
      const brief = await this.callSummarize(prompt, 120, 12_000, label);
      return brief || null;
    } catch (err) {
      console.warn('[Campaign] DM prep image brief generation failed:', err);
      return null;
    }
  }

  // keepExisting: enemies and areas that already have a picture keep it (hand-written
  // seeds carry over pictures from the seeds they replace).
  static async generateSeedMedia(seeds: EncounterSeed[] | null, sessionId: string, options: { keepExisting?: boolean } = {}): Promise<EncounterSeed[] | null> {
    if (!seeds?.length) {
      return seeds;
    }
    const session = await sessionRepository.getSession(sessionId);
    if (session?.savingsMode) {
      return seeds;
    }
    const updated = await Promise.all(seeds.map(async seed => {
      const [enemies, areas] = await Promise.all([
        Promise.all(seed.enemies.map(async enemy => {
          if (options.keepExisting && enemy.avatarUrl) {
            return enemy;
          }
          try {
            const result = await ImageService.generateEnemyAvatar(enemy, sessionId);
            return result.url ? { ...enemy, avatarUrl: result.url } : enemy;
          } catch {
            return enemy;
          }
        })),
        Promise.all(seed.areas.map(async area => {
          if (options.keepExisting && area.imageUrl) {
            return area;
          }
          try {
            const result = await ImageService.generateAreaImage(area, sessionId);
            return result.url ? { ...area, imageUrl: result.url } : area;
          } catch {
            return area;
          }
        })),
      ]);
      return { ...seed, enemies, areas };
    }));
    return updated;
  }

  private static async callSummarize(prompt: string, maxTokens = 900, timeoutMs = 20_000, label = 'summary'): Promise<string> {
    const { client, model } = createChatClientForTier('async');
    const start = Date.now();
    console.log(`[Summary] Starting ${label} model=${model} maxTokens=${maxTokens} timeoutMs=${timeoutMs}`);
    try {
      const response = await client.chat.completions.create({
        model,
        messages: [{ role: 'user', content: prompt }],
        max_completion_tokens: maxTokens,
        ...getTierRequestSettings('async'),
      }, { signal: AbortSignal.timeout(timeoutMs) });
      const completionTokens = response.usage?.completion_tokens;
      console.log(`[Summary] Finished ${label} in ${Date.now() - start}ms${completionTokens !== undefined ? ` completionTokens=${completionTokens}/${maxTokens}` : ''}`);
      warnIfEmptyTruncation(`Summary ${label}`, model, response.choices[0]);
      warnIfCutOff(`Summary ${label}`, model, response.choices[0]);
      const msg = response.choices[0].message;
      const raw = msg.content || (msg as unknown as Record<string, string>)['reasoning_content'] || '';
      return raw.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    } catch (err) {
      console.warn(`[Summary] Failed ${label} after ${Date.now() - start}ms`, err);
      throw err;
    }
  }
}
