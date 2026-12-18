import { createId, createQuickStartId } from '../lib/ids.js';
import { findArchetypeByClass } from '../data/instantStartArchetypes.js';
import { broadcastSessionChanged } from '../realtime/sessionEvents.js';
import { adventureCreateCommandRepository, type CreateCommandRow } from '../repositories/adventureCreateCommandRepository.js';
import { operationRepository, toPublicOperation } from '../repositories/operationRepository.js';
import { DEFAULT_AI_HERO_ROLE } from '@dnd-fam-ftw/shared';
import type { AdventureFormat, AiHeroRole, Character, Difficulty, GameMode, HeroPlayedBy, SessionOperation, SessionState } from '../types.js';
import { ImageService } from './imageService.js';
import { buildInstantStartParty } from './instantStartService.js';
import { cloneOnboardingAdventure, createInstantStartSession, startInstantStartOpening } from './quickStartService.js';
import { acceptSessionOperation, hashOperationPayload, runSessionOperation } from './sessionOperationService.js';
import { generateAndCommitInitialTurn } from './initialTurnService.js';
import { runBackground } from '../middleware/runBackground.js';
import { generateSessionDisplayName } from './sessionNameService.js';
import { generateHandWrittenSeedPictures, splitHandWrittenDmPrep } from './handWrittenDmPrep.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { turnHistoryRepository } from '../repositories/turnHistoryRepository.js';
import { AdventureCapReached, assertAdventureCap, checkAdventureCap, refusalStatus } from './paidWorkAdmission.js';
import { campaignTemplateRepository, type CampaignTemplateRecord } from '../repositories/campaignTemplateRepository.js';
import { heroesFromTemplateParty, startFromTemplate } from './campaignTemplateStart.js';

// Durable adventure creation for clients without the website's setup screens (MCP
// create_adventure, quick_start_adventure, start_onboarding_adventure). The command is recorded before any generation and advances through
// phases, so a retry, a concurrent duplicate, or a restart resumes the same session
// instead of creating another one. Paid work that may have run before a crash (the
// opening turn) is never re-run automatically: the failed start operation is reported
// and a deliberate retry_opening request starts it again.

// playedBy ai makes an AI hero (#376); its role defaults to helper. Missing means a family hero.
export type HeroDescription = { name: string; class: string; species: string; quirk?: string; playedBy?: HeroPlayedBy; aiRole?: AiHeroRole };

export type CreateAdventureInput = {
  // With a template, optional: it replaces the template's world description.
  premise?: string;
  heroes: 'auto' | HeroDescription[];
  // Auto party only: how many heroes (default 3).
  partySize?: number;
  format: AdventureFormat;
  // off (default): no pictures at all. on_demand: only scenes a player asks for.
  images?: 'off' | 'on_demand';
  difficulty?: string;
  gameMode?: GameMode;
  // DM Prep the player built: stored as written (seeds split off), turn 1 starts from it
  // and no brief is generated. An adventure with DM Prep is always long-lived.
  dmPrep?: string;
  // A campaign template of this realm (#162), never together with dmPrep: its DM Prep,
  // seeds, settings and ready party, as POST /session/create with templateId. A ready
  // party is used unless heroes are described.
  templateId?: string;
};

// With DM Prep or a template the adventure is long-lived, whatever format was asked for.
export const effectiveFormat = (input: CreateAdventureInput): AdventureFormat =>
  (input.dmPrep || input.templateId ? 'long_lived' : input.format);

const templateFor = (input: AdventureStartInput, namespaceId: string): CampaignTemplateRecord | null =>
  ('start' in input || !input.templateId ? null : campaignTemplateRepository.get(namespaceId, input.templateId));

// The website's one-tap starts: instant start (random world and party, opening generated)
// and the onboarding campaign clone (opening copied, no operation).
export type OneTapStartInput = { start: 'quick_start'; images?: 'off' | 'on_demand' } | { start: 'onboarding' };

type AdventureStartInput = CreateAdventureInput | OneTapStartInput;

export type CreateAdventureResult =
  | { ok: true; sessionId: string; operation: SessionOperation | null; replayed: boolean }
  | { ok: false; status: number; error: string; message: string };

const DEFAULT_AUTO_PARTY_SIZE = 3;
// Every hero has 7 stat points, each stat 1-5 (same as the character form).
const BALANCED_STATS = { might: 2, magic: 2, mischief: 3 };

const fail = (status: number, error: string, message: string): CreateAdventureResult => ({ ok: false, status, error, message });

const capRefusal = (limit: number): CreateAdventureResult =>
  fail(403, 'session_limit', `This realm has reached its limit of ${limit} adventure(s). Delete an old one on the website to start a new one.`);

// Server-derived hero: stats and HP come from the class archetype, never from the caller.
export const buildDescribedHero = (hero: HeroDescription, sessionId: string): Character => {
  const archetype = findArchetypeByClass(hero.class);
  const maxHp = archetype?.maxHp ?? 10;
  return {
    id: createId(),
    name: hero.name.trim(),
    class: hero.class.trim(),
    species: hero.species.trim(),
    quirk: hero.quirk?.trim() ?? '',
    hp: maxHp,
    max_hp: maxHp,
    status: 'active',
    stats: { ...(archetype?.stats ?? BALANCED_STATS) },
    inventory: [],
    avatarUrl: ImageService.generateInitialsSvg(hero.name.trim(), sessionId),
    avatarPrompt: '',
    avatarStorageKey: '',
    avatarStorageProvider: 'local',
    ...(hero.playedBy === 'ai' && { playedBy: 'ai' as const, aiRole: hero.aiRole ?? DEFAULT_AI_HERO_ROLE }),
  };
};

const buildParty = (input: AdventureStartInput, session: SessionState, namespaceId: string): Character[] => {
  const sessionId = session.id;
  if ('start' in input) {
    return buildInstantStartParty(sessionId);
  }
  // A template's ready party, unless the player described heroes. A template deleted
  // since the adventure was created falls back to an automatic party.
  const readyParty = input.heroes === 'auto' ? templateFor(input, namespaceId)?.party ?? [] : [];
  if (readyParty.length > 0) {
    return heroesFromTemplateParty(readyParty, session);
  }
  if (input.heroes === 'auto') {
    const size = input.partySize ?? DEFAULT_AUTO_PARTY_SIZE;
    let party = buildInstantStartParty(sessionId);
    while (party.length < size) {
      party = [...party, ...buildInstantStartParty(sessionId)].filter((hero, index, all) => all.findIndex(other => other.name === hero.name) === index);
    }
    return party.slice(0, size);
  }
  return input.heroes.map(hero => buildDescribedHero(hero, sessionId));
};

const operationFor = (command: CreateCommandRow): SessionOperation | null =>
  command.operation_id ? toPublicOperation(operationRepository.get(command.session_id, command.operation_id)) : null;

// One in-flight resume per command, so concurrent duplicates wait for the same work.
const inFlight = new Map<string, Promise<CreateAdventureResult>>();

const advance = async (command: CreateCommandRow, input: AdventureStartInput, replayed: boolean): Promise<CreateAdventureResult> => {
  const { owner_key: ownerKey, request_id: requestId, session_id: sessionId, namespace_id: namespaceId } = command;
  let phase = command.phase;
  let session = await sessionRepository.getSession(sessionId);

  if (phase === 'reserved') {
    const template = templateFor(input, namespaceId);
    if (!session && !('start' in input) && input.templateId && !template) {
      return fail(404, 'template_not_found', 'That template is gone. List the templates again and pick another one.');
    }
    // What the request sends wins over the template, as on the website.
    const fromTemplate = template && !('start' in input)
      ? startFromTemplate(template, {
        ...(input.premise && { worldDescription: input.premise }),
        ...(input.difficulty && { difficulty: input.difficulty as Difficulty }),
        ...(input.gameMode && { gameMode: input.gameMode }),
      })
      : null;
    const handWritten = fromTemplate
      ? fromTemplate.handWritten
      : !('start' in input) && input.dmPrep ? splitHandWrittenDmPrep(input.dmPrep) : null;
    if (!session) {
      // The image policy is set at creation, before any side effect can ask for art.
      // Neither off nor on_demand ever generates pictures by itself.
      // The cap is checked again at the insert: other adventures may have filled the realm
      // since the reservation. The reservation stays, so the same requestId can succeed
      // once the player deletes an adventure.
      try {
        if (!('start' in input)) {
          const images = input.images ?? 'off';
          if (fromTemplate && template) {
            session = await sessionRepository.createSession(fromTemplate.worldDescription, fromTemplate.difficulty, true, namespaceId, fromTemplate.gameMode, handWritten?.dmPrep || undefined, template.name, sessionId, 'long_lived', images, () => assertAdventureCap(namespaceId));
          } else {
            const displayName = await generateSessionDisplayName(input.premise);
            session = await sessionRepository.createSession(input.premise, input.difficulty ?? 'normal', true, namespaceId, input.gameMode ?? 'balanced', handWritten?.dmPrep || undefined, displayName, sessionId, effectiveFormat(input), images, () => assertAdventureCap(namespaceId));
          }
        } else if (input.start === 'quick_start') {
          session = await createInstantStartSession(namespaceId, { savingsMode: true, imagePolicy: input.images ?? 'off', sessionId });
        } else {
          session = await sessionRepository.getSession(cloneOnboardingAdventure(namespaceId, sessionId));
        }
      } catch (err) {
        if (err instanceof AdventureCapReached) {
          return capRefusal(err.refusal.limit);
        }
        throw err;
      }
      broadcastSessionChanged(namespaceId, sessionId, 'created');
    }
    // Also on a resume: the session may have been inserted just before a crash.
    if (session && handWritten?.seeds && !session.dmPrepEncounters?.length) {
      sessionRepository.patchSessionSync(sessionId, { dmPrepEncounters: handWritten.seeds });
      session.dmPrepEncounters = handWritten.seeds;
      console.log(`[DmPrep] ${handWritten.seeds.length} hand-written encounter seed(s) stored for session ${sessionId}`);
      generateHandWrittenSeedPictures(sessionId, handWritten.seeds);
    }
    // The onboarding clone already has its party and opening scene: nothing left to start.
    phase = 'start' in input && input.start === 'onboarding' ? 'started' : 'session_created';
    adventureCreateCommandRepository.setPhase(ownerKey, requestId, phase, null, Date.now());
  }
  if (!session) {
    return fail(410, 'adventure_deleted', 'This adventure was deleted after it was created. Start a new one with a new requestId.');
  }

  if (phase === 'session_created') {
    if (session.party.length === 0) {
      session.party = buildParty(input, session, namespaceId);
      session.activeCharacterId = session.party[0].id;
      await sessionRepository.updateSession(sessionId, session);
    }
    phase = 'party_ready';
    adventureCreateCommandRepository.setPhase(ownerKey, requestId, phase, null, Date.now());
  }

  if (phase === 'party_ready') {
    // A template's DM Prep counts as given, like DM Prep the player wrote.
    const dmPrepGiven = !('start' in input) && (!!input.dmPrep || (!!input.templateId && (!!session.dmPrep?.trim() || !!session.dmPrepEncounters?.length)));
    const acceptance = startInstantStartOpening(session, namespaceId, `create:${requestId}`, { dmPrepGiven });
    if (acceptance.type === 'missing') {
      return fail(410, 'adventure_deleted', 'This adventure was deleted after it was created. Start a new one with a new requestId.');
    }
    if (acceptance.type === 'conflict') {
      return fail(409, acceptance.code, acceptance.message);
    }
    adventureCreateCommandRepository.setPhase(ownerKey, requestId, 'started', acceptance.operation.id, Date.now());
    if (acceptance.type === 'accepted') {
      broadcastSessionChanged(namespaceId, sessionId, 'updated');
    }
    return { ok: true, sessionId, operation: toPublicOperation(acceptance.operation), replayed };
  }

  return { ok: true, sessionId, operation: operationFor(command), replayed };
};

export const createAdventure = async (params: {
  ownerKey: string;
  namespaceId: string;
  requestId: string;
  input: AdventureStartInput;
  // Budget admission, called only when this request creates something new.
  admit: () => { ok: true } | { ok: false; code: string; message: string };
  now?: number;
}): Promise<CreateAdventureResult> => {
  const { ownerKey, namespaceId, requestId, input } = params;
  const key = `${ownerKey}:${requestId}`;
  const pending = inFlight.get(key);
  if (pending) {
    return pending;
  }
  const payloadHash = hashOperationPayload({ namespaceId, input });
  const run = async (): Promise<CreateAdventureResult> => {
    const existing = adventureCreateCommandRepository.get(ownerKey, requestId);
    if (existing) {
      if (existing.payload_hash !== payloadHash) {
        return fail(409, 'request_id_conflict', 'This requestId was already used to create a different adventure. Use a new requestId.');
      }
      return advance(existing, input, true);
    }
    const cap = checkAdventureCap(namespaceId);
    if (cap) {
      return capRefusal(cap.limit);
    }
    const admission = params.admit();
    if (!admission.ok) {
      return fail(refusalStatus(admission.code), admission.code, admission.message);
    }
    const now = params.now ?? Date.now();
    const reserved = adventureCreateCommandRepository.reserve({
      owner_key: ownerKey,
      request_id: requestId,
      payload_hash: payloadHash,
      namespace_id: namespaceId,
      session_id: 'start' in input && input.start === 'quick_start' ? createQuickStartId() : createId(),
      created_at: now,
    });
    const command = adventureCreateCommandRepository.get(ownerKey, requestId);
    if (!command) {
      return fail(500, 'create_failed', 'Could not record the new adventure. Try again with the same requestId.');
    }
    return advance(command, input, !reserved);
  };
  const promise = run().finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise;
};

// Deliberate retry of an opening that never committed (for example after a restart).
// Only for a session with no turns and no operation in progress.
export const retryOpening = async (sessionId: string, namespaceId: string, requestId: string): Promise<CreateAdventureResult> => {
  const session = await sessionRepository.getSession(sessionId);
  if (!session) {
    return fail(404, 'not_found', 'Adventure not found.');
  }
  const known = operationRepository.getByRequestId(sessionId, requestId);
  if (known) {
    return { ok: true, sessionId, operation: toPublicOperation(known), replayed: true };
  }
  if ((await turnHistoryRepository.getTurnHistory(sessionId)).length > 0) {
    return fail(409, 'already_started', 'This adventure already has its opening scene. Read it with get_adventure.');
  }
  if (session.party.length === 0) {
    return fail(409, 'no_party', 'This adventure has no heroes yet. Finish setting it up on the website.');
  }
  const acceptance = acceptSessionOperation({ sessionId, namespaceId, kind: 'start', requestId, payload: { kind: 'start' } });
  if (acceptance.type === 'missing') {
    return fail(404, 'not_found', 'Adventure not found.');
  }
  if (acceptance.type === 'conflict') {
    return fail(409, acceptance.code, acceptance.message);
  }
  if (acceptance.type === 'accepted') {
    // The campaign brief from the first attempt is kept; only the opening is retried.
    const operation = acceptance.operation;
    runBackground(`retry-opening session=${sessionId} operation=${operation.id}`, () => runSessionOperation(operation, async () => {
      const result = await generateAndCommitInitialTurn({ sessionId, operationId: operation.id });
      if (!result) {
        return { error: 'not_found', message: 'Adventure not found.' };
      }
    }));
  }
  return { ok: true, sessionId, operation: toPublicOperation(acceptance.operation), replayed: acceptance.type === 'replay' };
};
