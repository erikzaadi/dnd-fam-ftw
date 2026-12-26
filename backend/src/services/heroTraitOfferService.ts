import { z } from 'zod';
import { SIGNATURE_TRAIT_LEVEL, TRAIT_OFFER_SIZE, TRAIT_SCHOOLS, clampTraitEffect, nextTraitOfferLevel, parseTraitEffect, traitEffectCap } from '@dnd-fam-ftw/shared';
import { createOpenAIClient, getModelForTier, getTierRequestSettings, warnIfEmptyTruncation } from '../providers/ai/openAiClient.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { characterRepository } from '../repositories/characterRepository.js';
import { withTransaction } from '../persistence/transaction.js';
import { broadcastSessionChanged, broadcastUpdate } from '../realtime/sessionEvents.js';
import { runBackground } from '../middleware/runBackground.js';
import { applyGuardedSessionMutation, type GuardedMutationResult } from './sessionMutationService.js';
import { devLog } from '../lib/devLog.js';
import { parseTraitThemes } from '../lib/traitThemes.js';
import type { Character, HeroTrait, HeroTraitEffect, HeroTraitOffer, SessionState } from '../types.js';

// Trait offers (long-lived adventures): when a hero reaches level 3, 6 or 9 the AI offers
// three traits that fit the hero, at least one of them a support trait. Offers are
// generated after the turn commits and stored once on the hero, so a reload shows the
// same choices. Level 10 brings one bigger signature trait, granted with no pick.

const TIMEOUT_MS = 15_000;
const MAX_NAME_CHARS = 40;
const MAX_DESCRIPTION_CHARS = 160;

export type TraitOfferContext = {
  hero: Character;
  level: number;
  worldDescription?: string;
  // The DM Prep TRAIT THEMES section, when the brief has one.
  traitThemes?: string;
};

// Asks the AI for raw trait candidates; returns the parsed JSON or null on failure.
export type TraitAsker = (context: TraitOfferContext, attempt: number) => Promise<unknown>;

const clean = (text: string, max: number): string => {
  const trimmed = text.replace(/\s+/g, ' ').replace(/[–—]/g, '-').trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 3).trimEnd()}...` : trimmed;
};

const candidateSchema = z.object({
  name: z.string().trim().min(1),
  description: z.string().trim().min(1),
  support: z.boolean().optional().catch(undefined),
  effect: z.unknown().optional(),
});

// The effect a trait gets when the AI gives none it can use: a support trait heals one
// ally, any other trait is a story perk. A trait counts as support only with a support effect.
const effectFor = (raw: unknown, claimsSupport: boolean, level: number): HeroTraitEffect =>
  parseTraitEffect(raw, level)
  ?? (claimsSupport ? clampTraitEffect({ kind: 'support', support: 'heal', target: 'ally', amount: traitEffectCap(level, 'ally') }, level) : { kind: 'story_perk' });

const withEffect = (trait: Omit<HeroTrait, 'effect' | 'support'>, effect: HeroTraitEffect): HeroTrait => ({
  ...trait,
  ...(effect.kind === 'support' && { support: true }),
  effect,
});

const parseCandidates = (raw: unknown, existing: ReadonlyArray<HeroTrait>, level: number): HeroTrait[] => {
  const list = raw && typeof raw === 'object' && Array.isArray((raw as { traits?: unknown }).traits)
    ? (raw as { traits: unknown[] }).traits
    : [];
  const seen = new Set(existing.map(trait => trait.name.toLowerCase()));
  const traits: HeroTrait[] = [];
  for (const candidate of list) {
    const parsed = candidateSchema.safeParse(candidate);
    if (!parsed.success) {
      continue;
    }
    const name = clean(parsed.data.name, MAX_NAME_CHARS);
    if (seen.has(name.toLowerCase())) {
      continue;
    }
    seen.add(name.toLowerCase());
    traits.push(withEffect({ name, description: clean(parsed.data.description, MAX_DESCRIPTION_CHARS), level }, effectFor(parsed.data.effect, parsed.data.support === true, level)));
  }
  return traits;
};

const offerSize = (level: number): number => (level >= SIGNATURE_TRAIT_LEVEL ? 1 : TRAIT_OFFER_SIZE);

// Built-in support traits, used when the AI offers none twice in a row.
// Their amounts are the cap for the level they are offered at.
const FALLBACK_SUPPORT_TRAITS: ReadonlyArray<{ name: string; description: string; effect: Extract<HeroTraitEffect, { kind: 'support' }> }> = [
  { name: 'Rallying Cry', description: 'A shout of courage that steadies every friend nearby.', effect: { kind: 'support', support: 'buff', target: 'team', amount: 1 } },
  { name: 'Helping Hand', description: 'Always ready to boost a friend who is trying something hard.', effect: { kind: 'support', support: 'combo', target: 'ally', amount: 1 } },
  { name: 'Patch Up', description: 'Quick to tend scrapes and bruises so friends can keep going.', effect: { kind: 'support', support: 'heal', target: 'ally', amount: 1 } },
];

const atCap = (effect: Extract<HeroTraitEffect, { kind: 'support' }>, level: number): HeroTraitEffect =>
  clampTraitEffect({ ...effect, amount: traitEffectCap(level, effect.target) }, level);

const fallbackSupportTrait = (hero: Character, level: number, taken: ReadonlyArray<HeroTrait>): HeroTrait => {
  const names = new Set([...(hero.traits ?? []), ...taken].map(trait => trait.name.toLowerCase()));
  const { effect, ...pick } = FALLBACK_SUPPORT_TRAITS.find(trait => !names.has(trait.name.toLowerCase())) ?? FALLBACK_SUPPORT_TRAITS[0];
  return withEffect({ ...pick, level }, atCap(effect, level));
};

// Built-in offers, used only when the AI returns nothing usable at all.
const fallbackOffer = (hero: Character, level: number): HeroTraitOffer => {
  if (level >= SIGNATURE_TRAIT_LEVEL) {
    return { level, options: [withEffect({ name: `Legend of the ${clean(hero.class, 30)}`, description: `${hero.name}'s greatest talent shines brightest when the whole party needs it.`, level }, atCap({ kind: 'support', support: 'heal', target: 'team', amount: 1 }, level))] };
  }
  const support = fallbackSupportTrait(hero, level, []);
  return {
    level,
    options: [
      withEffect({ name: 'Steady Nerves', description: 'Keeps calm when things get scary.', level }, { kind: 'story_perk' }),
      withEffect({ name: 'Quick Feet', description: 'Always first to dodge, duck or dash.', level }, { kind: 'story_perk' }),
      support,
    ],
  };
};

// Builds a valid offer: the right number of distinct traits, and at least one support
// trait in a three-trait offer. A set with no support trait is asked for once more,
// then repaired with a built-in support trait.
export const buildTraitOffer = async (context: TraitOfferContext, ask: TraitAsker = askAiForTraits): Promise<HeroTraitOffer> => {
  const { hero, level } = context;
  const size = offerSize(level);
  const existing = hero.traits ?? [];
  let best: HeroTrait[] = [];
  for (let attempt = 1; attempt <= 2; attempt++) {
    const traits = parseCandidates(await ask(context, attempt), existing, level).slice(0, size);
    if (traits.length > best.length) {
      best = traits;
    }
    if (traits.length === size && (size === 1 || traits.some(trait => trait.support))) {
      return { level, options: traits };
    }
  }
  if (best.length < size) {
    devLog.warn(`[TraitOffer] no usable AI offer hero=${hero.id} level=${level}, using built-in traits`);
    return fallbackOffer(hero, level);
  }
  if (size > 1 && !best.some(trait => trait.support)) {
    best = [...best.slice(0, size - 1), fallbackSupportTrait(hero, level, best)];
  }
  return { level, options: best };
};

const SYSTEM_PROMPT = `You create hero traits for a family-friendly tabletop adventure game played by kids and parents.
Return JSON: {"traits": [{"name": string, "description": string, "support": boolean, "effect": object}]}.
- name: 1 to 4 words. description: one short sentence a child can read.
- Each trait fits the hero's class, species and quirk, and is different from the hero's existing traits.
- support is true when the trait helps an ally or the whole team (healing, cheering on, protecting, sharing).
- effect is exactly one of:
  {"kind": "school_damage", "school": string, "bonus": number} for extra damage of one school,
  {"kind": "school_protection", "school": string, "amount": number} for less damage taken from one school,
  {"kind": "story_perk"} for a narrow story ability with no numbers (the description says what it is),
  {"kind": "support", "support": "heal"|"buff"|"combo"|"item", "target": "ally"|"team", "amount": number} for a support trait.
- school is one of: ${TRAIT_SCHOOLS.join(', ')}. Numbers are small; the game caps them by level.
- A support trait must have a support effect. Effects never change dice rolls.
- No em dashes. Nothing scary or violent beyond cartoon adventure.`;

export const traitOfferPrompt = ({ hero, level, worldDescription, traitThemes }: TraitOfferContext, attempt: number): string => {
  const size = offerSize(level);
  const lines = [
    `Hero: ${hero.name}, a ${hero.species} ${hero.class}. Quirk: ${hero.quirk}.`,
    hero.history ? `Story so far: ${hero.history}` : '',
    hero.traits && hero.traits.length > 0 ? `Existing traits: ${hero.traits.map(trait => trait.name).join(', ')}.` : '',
    worldDescription ? `World: ${worldDescription.slice(0, 600)}` : '',
    traitThemes ? `Trait themes of this world: ${traitThemes}\nDraw trait names and flavor from these themes where they fit the hero.` : '',
    size === 1
      ? `The hero reached level ${level}, the highest level. Offer exactly 1 bigger signature trait, the hero's most memorable talent.`
      : `The hero reached level ${level}. Offer exactly ${size} traits to choose from. At least 1 of them must be a support trait (support: true).`,
    attempt > 1 && size > 1 ? 'The last set had no support trait. This time make sure at least one trait has support: true.' : '',
  ];
  return lines.filter(Boolean).join('\n');
};

export const askAiForTraits: TraitAsker = async (context, attempt) => {
  const model = getModelForTier('async');
  const start = Date.now();
  try {
    const response = await createOpenAIClient().chat.completions.create({
      model,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: traitOfferPrompt(context, attempt) },
      ],
      response_format: { type: 'json_object' },
      max_completion_tokens: 600,
      ...getTierRequestSettings('async'),
    }, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    warnIfEmptyTruncation('TraitOffer', model, response.choices[0]);
    devLog.log(`[TraitOffer] done model=${model} durationMs=${Date.now() - start} attempt=${attempt}`);
    return JSON.parse(response.choices[0]?.message?.content ?? '');
  } catch (err) {
    console.warn(`[TraitOffer] AI request failed after ${Date.now() - start}ms:`, err);
    return null;
  }
};

// Shows the table the current party (a new offer, or a pick).
const broadcastParty = async (sessionId: string): Promise<void> => {
  const session = await sessionRepository.getSession(sessionId);
  if (session) {
    broadcastUpdate(sessionId, 'party_update', { session, revision: session.revision ?? 0 });
  }
};

// A level 10 offer from before signature traits were granted (#600): one choice, still pending.
const pendingSignatureTrait = (hero: Character): HeroTrait | undefined =>
  (hero.traitOffer && hero.traitOffer.level >= SIGNATURE_TRAIT_LEVEL ? hero.traitOffer.options[0] : undefined);

export const needsTraitOfferRun = (hero: Character): boolean =>
  nextTraitOfferLevel(hero) !== null || pendingSignatureTrait(hero) !== undefined;

// Adds the signature trait once, in the same guarded write as a pick: a turn that is
// resolving would write its older traits over it, so then it waits for the next run.
const grantSignatureTrait = (sessionId: string, heroId: string, trait: HeroTrait): boolean => withTransaction(() => {
  const stored = characterRepository.getTraitStateSync(sessionId, heroId);
  const traits = stored?.traits ?? [];
  if (!stored || traits.some(owned => owned.level === SIGNATURE_TRAIT_LEVEL)) {
    return false;
  }
  return applyGuardedSessionMutation(sessionId, undefined, () => {
    characterRepository.saveTraitPickSync(sessionId, heroId, [...traits, { ...trait, level: SIGNATURE_TRAIT_LEVEL }]);
  }).ok;
});

const inFlight = new Set<string>();

// Makes the missing trait offer for every hero who has reached a trait level, once per
// level, and grants the signature trait at level 10. Runs after a turn or a new chapter commits; does nothing in one-evening adventures.
export const ensureTraitOffers = async (sessionId: string, ask: TraitAsker = askAiForTraits): Promise<void> => {
  const session: SessionState | undefined = await sessionRepository.getSession(sessionId);
  if (!session || session.adventure?.format !== 'long_lived') {
    return;
  }
  const traitThemes = parseTraitThemes(session.dmPrep) ?? undefined;
  await Promise.all(session.party.map(async hero => {
    const pending = pendingSignatureTrait(hero);
    const level = pending ? SIGNATURE_TRAIT_LEVEL : nextTraitOfferLevel(hero);
    if (level === null) {
      return;
    }
    const key = `${sessionId}:${hero.id}:${level}`;
    if (inFlight.has(key)) {
      return;
    }
    inFlight.add(key);
    try {
      const offer = pending ? { level, options: [pending] } : await buildTraitOffer({ hero, level, worldDescription: session.worldDescription, traitThemes }, ask);
      if (level === SIGNATURE_TRAIT_LEVEL) {
        if (grantSignatureTrait(sessionId, hero.id, offer.options[0])) {
          console.log(`[TraitOffer] signature trait granted session=${sessionId} hero=${hero.id}`);
          await broadcastParty(sessionId);
        }
        return;
      }
      if (sessionRepository.setTraitOfferIfMissing(sessionId, hero.id, offer)) {
        console.log(`[TraitOffer] offer stored session=${sessionId} hero=${hero.id} level=${level}`);
        await broadcastParty(sessionId);
      }
    } finally {
      inFlight.delete(key);
    }
  }));
};

export type TraitPickResult =
  | GuardedMutationResult
  | { ok: false; status: 404 | 409; body: { error: 'not_found' | 'not_long_lived' | 'no_trait_offer' | 'trait_not_offered'; message: string } };

// A player picks one trait from a hero's pending offer. Only a choice from the stored
// offer is accepted; the pick joins the hero's traits and the offer is cleared, in one
// guarded write (rejected while an action is resolving or, with expectedRevision, on a stale revision).
export const pickTrait = (session: SessionState, characterId: string, traitName: string, expectedRevision?: number): TraitPickResult => {
  if (session.adventure?.format !== 'long_lived') {
    return { ok: false, status: 409, body: { error: 'not_long_lived', message: 'Traits are only picked in long-lived adventures.' } };
  }
  return withTransaction((): TraitPickResult => {
    const stored = characterRepository.getTraitStateSync(session.id, characterId);
    if (!stored) {
      return { ok: false, status: 404, body: { error: 'not_found', message: 'Hero not found' } };
    }
    if (!stored.traitOffer) {
      return { ok: false, status: 409, body: { error: 'no_trait_offer', message: 'This hero has no trait to pick right now.' } };
    }
    const choice = stored.traitOffer.options.find(option => option.name === traitName);
    if (!choice) {
      return { ok: false, status: 409, body: { error: 'trait_not_offered', message: 'That trait was not offered to this hero.' } };
    }
    const picked: HeroTrait = { ...choice, level: stored.traitOffer.level };
    return applyGuardedSessionMutation(session.id, expectedRevision, () => {
      characterRepository.saveTraitPickSync(session.id, characterId, [...(stored.traits ?? []), picked]);
    });
  });
};

// After a pick: tell the realm and the table. A hero who already reached a further trait
// level gets that offer after the next turn, which is admitted as paid work; picking is free.
export const afterTraitPick = (namespaceId: string, sessionId: string): void => {
  broadcastSessionChanged(namespaceId, sessionId, 'updated');
  runBackground(`trait-pick session=${sessionId}`, () => broadcastParty(sessionId));
};
