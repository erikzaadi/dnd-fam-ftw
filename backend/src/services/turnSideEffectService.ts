import { broadcastUpdate } from '../realtime/sessionEvents.js';
import type { SessionState, TurnResult } from '../types.js';
import { runBackground } from '../middleware/runBackground.js';
import { ImageService } from './imageService.js';
import { getImageStorageProvider } from '../providers/storage/storageProviderFactory.js';
import { StorySummaryService } from './storySummaryService.js';
import { devLog } from '../lib/devLog.js';
import { generateImageBrief } from '../providers/ai/images/imageBriefProvider.js';
import { ensurePartyAppearances } from './heroAppearanceService.js';
import { currentPictureBudgetExhausted } from './usageLimitService.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { turnHistoryRepository } from '../repositories/turnHistoryRepository.js';
import { nextTraitOfferLevel } from '@dnd-fam-ftw/shared';
import { ensureTraitOffers } from './heroTraitOfferService.js';

interface CompletedTurnSideEffectsInput {
  sessionId: string;
  namespaceId: string | undefined;
  previousSession: SessionState;
  newState: SessionState;
  turnResult: TurnResult;
}

const inFlightImageJobs = new Set<string>();

type GeneratedImage = { url: string; storageKey: string; storageProvider: string };

// Binds a late image to one exact turn. If the turn (or its session) was deleted while
// the image was generating, the stored file is removed instead of being orphaned.
export const attachTurnImage = async (sessionId: string, turnId: number, image: GeneratedImage, brief?: string): Promise<void> => {
  const attached = await turnHistoryRepository.updateTurnImage(sessionId, turnId, image.url, image.storageKey, image.storageProvider, brief);
  if (attached) {
    broadcastUpdate(sessionId, 'image_ready', { target: 'scene', imageUrl: image.url, turnId });
    return;
  }
  devLog.log(`[Images] Discarding image for missing turn=${turnId} session=${sessionId}`);
  if (image.storageKey) {
    await getImageStorageProvider().deleteImage(image.storageKey).catch(err => {
      console.warn(`[Images] Failed to delete discarded image key=${image.storageKey}:`, err);
    });
  }
};

export const queueCompletedTurnSideEffects = ({
  sessionId,
  previousSession,
  newState,
  turnResult,
}: CompletedTurnSideEffectsInput) => {
  // Party wipe follow-ups (rescue, sanctuary, game over) are gameplay, not enrichment:
  // they run inside the turn's operation (see partyRecoveryService).
  runBackground(`story-summary session=${sessionId} turn=${newState.turn}`, () => StorySummaryService.maybeUpdate(sessionId, newState.turn));
  queueTraitOffers(sessionId, newState);
  queueTurnImageGeneration(sessionId, previousSession, newState, turnResult);
  queueEncounterImageGeneration(sessionId, previousSession, newState);
};

// A hero who reached a trait level (long-lived adventures) gets their offer made in the
// background; a failed attempt is retried after the next turn.
export const queueTraitOffers = (sessionId: string, state: SessionState) => {
  if (state.adventure?.format === 'long_lived' && state.party.some(hero => nextTraitOfferLevel(hero) !== null)) {
    runBackground(`trait-offers session=${sessionId}`, () => ensureTraitOffers(sessionId));
  }
};

const queueTurnImageGeneration = (
  sessionId: string,
  previousSession: SessionState,
  newState: SessionState,
  turnResult: TurnResult,
) => {
  devLog.log(`[Action] savingsMode=${previousSession.savingsMode}`);
  // Daily picture budget spent: skip the image (and its brief) and keep playing.
  if (previousSession.savingsMode || currentPictureBudgetExhausted()) {
    return;
  }

  const sceneKey = `scene:${sessionId}:${newState.turn}`;
  if (inFlightImageJobs.has(sceneKey)) {
    return;
  }
  inFlightImageJobs.add(sceneKey);

  // The engine has already moved activeCharacterId on: feature the hero who acted.
  const actor = newState.party.find(c => c.id === turnResult.characterId);

  void ensurePartyAppearances(newState.party).then(async party => {
    const brief = await generateImageBrief(
      turnResult.narration,
      newState.worldDescription ?? newState.id,
      actor?.name,
      turnResult.currentTensionLevel,
      turnResult.id ? turnHistoryRepository.getPreviousImageBrief(sessionId, turnResult.id) ?? undefined : undefined,
      party,
    );
    if (!brief) {
      return;
    }
    const result = await ImageService.generateImage(
      brief,
      previousSession.id,
      newState.turn,
      undefined,
      undefined,
      {
        worldDescription: newState.worldDescription,
        dmPrepImageBrief: newState.dmPrepImageBrief,
        party,
        featuredCharacterId: actor?.id,
        currentTensionLevel: turnResult.currentTensionLevel,
      },
    );
    if (result && turnResult.id) {
      await attachTurnImage(sessionId, turnResult.id, result, brief);
    }
  }).catch(err => {
    console.error('[Action] Background image generation failed:', err);
  })
    .finally(() => {
      inFlightImageJobs.delete(sceneKey);
    });
};

const queueEncounterImageGeneration = (
  sessionId: string,
  previousSession: SessionState,
  newState: SessionState,
) => {
  const isNewEncounter =
    newState.encounterState?.status === 'active' &&
    newState.encounterState.id !== previousSession.encounterState?.id;

  if (!isNewEncounter || previousSession.savingsMode) {
    return;
  }

  const encounter = newState.encounterState!;

  for (const enemy of encounter.enemies) {
    if (enemy.avatarUrl) {
      continue;
    }
    const enemyKey = `encounter-enemy:${sessionId}:${encounter.id}:${enemy.id}`;
    if (inFlightImageJobs.has(enemyKey)) {
      continue;
    }
    inFlightImageJobs.add(enemyKey);
    void ImageService.generateEnemyAvatar(
      { name: enemy.name, role: enemy.role, traits: enemy.traits },
      sessionId,
    ).then(async result => {
      if (!result.url) {
        devLog.warn(`[EncounterImages] Avatar generation returned empty URL for enemy "${enemy.name}"`);
        return;
      }
      await sessionRepository.patchEncounterEnemyAvatar(sessionId, encounter.id, enemy.id, result.url);
      broadcastUpdate(sessionId, 'image_ready', { target: 'encounter_enemy', encounterId: encounter.id, enemyId: enemy.id, imageUrl: result.url });
    }).catch(err => {
      console.error(`[EncounterImages] Avatar generation failed for enemy "${enemy.name}":`, err);
    })
      .finally(() => {
        inFlightImageJobs.delete(enemyKey);
      });
  }

  for (const area of encounter.areas) {
    if (area.imageUrl) {
      continue;
    }
    const areaKey = `encounter-area:${sessionId}:${encounter.id}:${area.id}`;
    if (inFlightImageJobs.has(areaKey)) {
      continue;
    }
    inFlightImageJobs.add(areaKey);
    void ImageService.generateAreaImage(
      { label: area.label, description: area.description, tags: area.tags },
      sessionId,
    ).then(async result => {
      if (!result.url) {
        devLog.warn(`[EncounterImages] Area image generation returned empty URL for area "${area.label}"`);
        return;
      }
      await sessionRepository.patchEncounterAreaImage(sessionId, encounter.id, area.id, result.url);
      broadcastUpdate(sessionId, 'image_ready', { target: 'encounter_area', encounterId: encounter.id, areaId: area.id, imageUrl: result.url });
    }).catch(err => {
      console.error(`[EncounterImages] Area image generation failed for area "${area.label}":`, err);
    })
      .finally(() => {
        inFlightImageJobs.delete(areaKey);
      });
  }
};
