import { createId } from '../lib/ids.js';
import { ensureHeroAppearance, ensurePartyAppearances } from './heroAppearanceService.js';
import { ImageService } from './imageService.js';
import { StorySummaryService, type CampaignBriefTimings } from './storySummaryService.js';
import { broadcastInstantStartOriginReady, broadcastInstantStartReady, broadcastSessionChanged, broadcastUpdate } from '../realtime/sessionEvents.js';
import { refreshDmPrepImageBriefAndPreview, triggerPreviewRegen } from './sessionPreviewService.js';
import { pickRandomPartyArchetypes, type WorldSeed } from '../data/instantStartArchetypes.js';
import type { Character, SessionState, TurnResult } from '../types.js';
import type { StoredOperation } from '../repositories/operationRepository.js';
import { runSessionOperation } from './sessionOperationService.js';
import { generateAndCommitInitialTurn } from './initialTurnService.js';
import { attachTurnImage } from './turnSideEffectService.js';
import { RealmOriginStoryService } from './realmOriginStoryService.js';
import { characterRepository } from '../repositories/characterRepository.js';
import { currentPictureBudgetExhausted } from './usageLimitService.js';
import { generateImageBrief } from '../providers/ai/images/imageBriefProvider.js';

export function buildInstantStartParty(sessionId: string): Character[] {
  const archetypes = pickRandomPartyArchetypes();
  return archetypes.map(archetype => ({
    id: createId(),
    name: archetype.name,
    class: archetype.class,
    species: archetype.species,
    quirk: archetype.quirk,
    hp: archetype.maxHp,
    max_hp: archetype.maxHp,
    status: 'active' as const,
    stats: archetype.stats,
    inventory: [],
    avatarUrl: ImageService.generateInitialsSvg(archetype.name, sessionId),
    avatarPrompt: '',
    avatarStorageKey: '',
    avatarStorageProvider: 'local',
  }));
}

// Runs after turn 1 is stored, so it no longer competes with the first narration.
export async function generateAvatars(party: Character[], sessionId: string): Promise<void> {
  // Checked once: parallel requests can overshoot the daily picture budget by at most the party size.
  if (currentPictureBudgetExhausted()) {
    return;
  }
  await Promise.allSettled(party.map(async char => {
    try {
      const result = await ImageService.generateAvatar(await ensureHeroAppearance(char), sessionId);
      // Narrow per-character write: never rewrite the whole session from a stale copy,
      // which could undo gameplay committed while the avatar was generating.
      characterRepository.updateAvatar(char.id, result.url, result.prompt, result.storageKey, result.storageProvider);
      broadcastUpdate(sessionId, 'image_ready', { target: 'character_avatar', characterId: char.id, imageUrl: result.url });
    } catch (err) {
      console.warn(`[InstantStart] Avatar generation failed for ${char.name}:`, err);
    }
  }));
}

// Used only when turn 1's image brief fails (narration sets no image prompt).
export const OPENING_SCENE_FALLBACK_PROMPT = 'A fantasy realm establishing scene';

// The opening picture, painted like every later turn's: skipped with the picture budget
// spent, and drawn from an image brief of turn 1's narration.
export async function generateOpeningSceneImage(sessionId: string, initialTurn: TurnResult, forTurn: SessionState): Promise<void> {
  if (currentPictureBudgetExhausted()) {
    return;
  }
  try {
    const party = await ensurePartyAppearances(forTurn.party);
    const activeCharacter = forTurn.party.find(c => c.id === forTurn.activeCharacterId);
    const brief = await generateImageBrief(
      initialTurn.narration,
      forTurn.worldDescription ?? sessionId,
      activeCharacter?.name,
      initialTurn.currentTensionLevel,
      undefined,
      party,
    ).catch(err => {
      console.warn('[InstantStart] Opening image brief failed:', err);
      return null;
    });
    const imageResult = await ImageService.generateImage(
      brief || initialTurn.imagePrompt || OPENING_SCENE_FALLBACK_PROMPT,
      sessionId,
      forTurn.turn,
      undefined,
      undefined,
      {
        worldDescription: forTurn.worldDescription,
        dmPrepImageBrief: forTurn.dmPrepImageBrief,
        party,
        featuredCharacterId: forTurn.activeCharacterId,
        currentTensionLevel: initialTurn.currentTensionLevel,
      },
    );
    if (imageResult && initialTurn.id) {
      // Kept so turn 2's picture continues the opening scene.
      await attachTurnImage(sessionId, initialTurn.id, imageResult, brief ?? undefined);
    }
  } catch (err) {
    console.error('[InstantStart] Scene image generation failed:', err);
  }
}

export async function runInstantStartBackground(
  sessionId: string,
  session: SessionState,
  namespaceId: string,
  seed: WorldSeed,
  operation: StoredOperation | null,
  // The player gave DM Prep (stored at creation): turn 1 starts from it, no brief is written.
  options: { dmPrepGiven?: boolean } = {},
): Promise<void> {
  const acceptedAt = Date.now();
  const timings: CampaignBriefTimings = {};
  // The realm name and description were stored at creation; the campaign brief
  // stores its own DM Prep via narrow patches.
  broadcastSessionChanged(namespaceId, sessionId, 'updated');

  // The origin story is shown before the opening scene (website origin view, MCP
  // opening), so start it now instead of when the first viewer asks. One short text
  // call; failures store a fallback. Once stored, the website sends the player in to
  // read it while the opening scene is still being written.
  void RealmOriginStoryService.generate(sessionId).then(() => {
    broadcastInstantStartOriginReady(namespaceId, sessionId);
  }).catch(err => {
    console.warn('[InstantStart] Origin story generation failed:', err);
  });

  // Heavy media work (encounter avatars, area images, image briefs, preview)
  // competes with the first-turn narration call for API throughput and has
  // caused turn-1 narration timeouts. Gate all of it until turn 1 is stored.
  let releaseMediaGate = (): void => {};
  const mediaGate = new Promise<void>(resolve => {
    releaseMediaGate = resolve;
  });

  // Turn 1 only needs a premise and tonight's objective, so it starts from a short
  // opening brief while the full brief (secrets, locations, encounter seeds) is written
  // alongside it. Without an opening brief, turn 1 waits for the full brief as before.
  const adventureFormat = session.adventure?.format ?? 'one_evening';
  const difficulty = session.difficulty || 'normal';
  // Seeds alone count as given DM Prep too, as on the website: no brief replaces them.
  const givenDmPrep = !!options.dmPrepGiven;
  const openingStart = Date.now();
  const openingBrief = givenDmPrep ? null : await StorySummaryService.generateOpeningBrief(
    sessionId,
    seed.worldDescription,
    seed.displayName,
    difficulty,
    session.gameMode,
    { adventureFormat },
  ).catch(err => {
    console.warn('[InstantStart] Opening brief generation failed:', err);
    return null;
  });
  const openingMs = Date.now() - openingStart;

  // Given DM Prep is the brief: turn 1 reads it raw until its premise is compiled.
  const fullBrief = givenDmPrep ? Promise.resolve(session.dmPrep ?? null) : StorySummaryService.generateCampaignBrief(
    sessionId,
    seed.worldDescription,
    seed.displayName,
    difficulty,
    session.gameMode,
    {
      mediaGate,
      adventureFormat,
      timings,
      onImageBriefReady: () => triggerPreviewRegen(sessionId, namespaceId),
      ...(openingBrief && { openingBrief }),
    },
  ).catch(err => {
    console.warn('[InstantStart] Campaign brief generation failed:', err);
    return null;
  });
  // The brief turn 1 starts from: the opening brief, else the full brief.
  const turnBrief = openingBrief ?? await fullBrief;

  const firstTurnStart = Date.now();
  const started: { result?: NonNullable<Awaited<ReturnType<typeof generateAndCommitInitialTurn>>> } = {};
  const work = async () => {
    const result = await generateAndCommitInitialTurn({ sessionId, operationId: operation?.id });
    if (!result) {
      return { error: 'not_found', message: 'Session not found' };
    }
    started.result = result;
  };
  if (operation) {
    await runSessionOperation(operation, work);
  } else {
    await work().catch(err => {
      console.error('[InstantStart] First turn generation failed:', err);
    });
  }

  const now = Date.now();
  // With an opening brief, the full brief is usually still being written here.
  const notYet = openingBrief ? 'pending' : 'none';
  console.log(`[Metrics] instant_start session=${sessionId} openingMs=${openingBrief ? openingMs : 'none'} briefMs=${timings.briefMs ?? notYet} compileMs=${timings.compileMs ?? notYet} firstTurnMs=${now - firstTurnStart} totalMs=${now - acceptedAt} brief=${givenDmPrep ? 'given' : 'generated'} briefFailed=${!givenDmPrep && turnBrief === null} turnFailed=${!started.result}`);

  // Session is playable (or failed visibly) - signal navigation before slow image work.
  broadcastInstantStartReady(namespaceId, sessionId);
  releaseMediaGate();
  if (givenDmPrep) {
    // As after a website create with DM Prep: compile its premise and image brief (and
    // the preview) now that turn 1 no longer competes for the model.
    refreshDmPrepImageBriefAndPreview(sessionId, session.dmPrep, namespaceId);
  } else {
    void fullBrief.then(dmPrep => {
      if (dmPrep === null) {
        // No full brief means no campaign media job to start the preview from.
        triggerPreviewRegen(sessionId, namespaceId);
      }
    });
  }

  const initial = started.result;
  if (!initial) {
    console.error(`[InstantStart] First turn was not committed for session ${sessionId}`);
    return;
  }
  const { turn: initialTurn, state: forTurn } = initial;
  if (forTurn.savingsMode) {
    return;
  }

  // --- Image generation: all start concurrently after user can play ---
  await Promise.allSettled([
    generateAvatars(session.party, sessionId),
    generateOpeningSceneImage(sessionId, initialTurn, forTurn),
  ]);
}
