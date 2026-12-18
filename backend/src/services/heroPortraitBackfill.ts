import { getUsageContext } from '../lib/usageContext.js';
import { runBackground } from '../middleware/runBackground.js';
import { broadcastSessionChanged, broadcastUpdate } from '../realtime/sessionEvents.js';
import { characterRepository } from '../repositories/characterRepository.js';
import type { Character, ImagePolicy, SessionState } from '../types.js';
import { ImageService } from './imageService.js';
import { ensureHeroAppearance } from './heroAppearanceService.js';
import { admitPaidWork } from './paidWorkAdmission.js';
import { triggerPreviewRegen } from './sessionPreviewService.js';

// Heroes made while pictures were off carry an initials avatar
// (ImageService.generateInitialsSvg). When the adventure switches to automatic
// pictures, those heroes get a real portrait in the background, the same way an
// edited hero does: image_ready per hero, then one story preview refresh.

const INITIALS_AVATAR_MARKER = '/avatar_initials_';

export const hasInitialsAvatar = (hero: Pick<Character, 'avatarUrl'>): boolean =>
  !!hero.avatarUrl && hero.avatarUrl.includes(INITIALS_AVATAR_MARKER);

export const imagePolicyOf = (session: SessionState): ImagePolicy =>
  session.imagePolicy ?? (session.savingsMode ? 'off' : 'automatic');

// Starts portrait jobs when the policy moves to automatic from something else.
// Returns how many portraits were started (0 when nothing applies or the realm may
// not start paid work right now).
export const startMissingPortraits = (session: SessionState, previousPolicy: ImagePolicy, nextPolicy: ImagePolicy, namespaceId: string): number => {
  if (nextPolicy !== 'automatic' || previousPolicy === 'automatic') {
    return 0;
  }
  const heroes = session.party.filter(hasInitialsAvatar);
  if (heroes.length === 0) {
    return 0;
  }
  const admission = admitPaidWork('portraits', { namespaceId, attribution: getUsageContext()?.attribution });
  if (!admission.ok) {
    console.warn(`[Portraits] Not painting ${heroes.length} hero portrait(s) for session=${session.id}: ${admission.refusal.error}`);
    return 0;
  }
  const sessionId = session.id;
  runBackground(`avatar-backfill session=${sessionId} heroes=${heroes.length}`, async () => {
    const painted = await Promise.all(heroes.map(async hero => {
      try {
        const result = await ImageService.generateAvatar(await ensureHeroAppearance(hero), sessionId);
        if (!result.storageKey) {
          // generateAvatar fell back to initials: nothing new to show.
          return false;
        }
        characterRepository.updateAvatar(hero.id, result.url, result.prompt, result.storageKey, result.storageProvider);
        broadcastUpdate(sessionId, 'image_ready', { target: 'character_avatar', characterId: hero.id, imageUrl: result.url });
        return true;
      } catch (err) {
        console.error(`[Portraits] Portrait failed for char=${hero.id} session=${sessionId}`, err);
        return false;
      }
    }));
    if (painted.some(Boolean)) {
      triggerPreviewRegen(sessionId, namespaceId);
      broadcastSessionChanged(namespaceId, sessionId, 'updated');
    }
  });
  return heroes.length;
};
