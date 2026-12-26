import crypto from 'crypto';
import { describeTraitWhen, levelLabel } from '@dnd-fam-ftw/shared';
import { withTransaction } from '../persistence/transaction.js';
import { heroShareRepository } from '../repositories/heroShareRepository.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import type { Character, HeroShareCreated, HeroShareStatus, SessionState, SharedHero } from '../types.js';
import { absoluteImageUrl, type PreviewMeta } from './sharePreviewService.js';

// Shared hero links (#243): a realm member shares one hero as a read-only public card
// at /hero/<token>. Built like story links (#221): only the token's SHA-256 is stored,
// the link is returned once, and sharing again replaces the old link.

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const digestToken = (token: string): string => crypto.createHash('sha256').update(token).digest('hex');

export const findHero = (session: SessionState, heroId: string): Character | null =>
  session.party.find(hero => hero.id === heroId) ?? null;

export const getHeroShareStatus = (sessionId: string, heroId: string): HeroShareStatus => {
  const share = heroShareRepository.getActiveForHero(sessionId, heroId);
  return { shared: !!share, createdAt: share?.created_at ?? null };
};

export const createHeroShare = (sessionId: string, heroId: string, createdByUserId: string | null, now: number = Date.now()): HeroShareCreated => {
  const token = crypto.randomBytes(32).toString('base64url');
  withTransaction(() => {
    heroShareRepository.revokeAllForHeroSync(sessionId, heroId, now);
    heroShareRepository.insertSync({
      id: crypto.randomUUID(),
      session_id: sessionId,
      character_id: heroId,
      token_digest: digestToken(token),
      created_by_user_id: createdByUserId,
      created_at: now,
    });
  });
  return { token, createdAt: now };
};

export const revokeHeroShare = (sessionId: string, heroId: string, now: number = Date.now()): void => {
  heroShareRepository.revokeAllForHeroSync(sessionId, heroId, now);
};

// Built field by field so nothing else about the hero, the adventure or the realm can
// reach the public card.
export const projectSharedHero = (session: SessionState, hero: Character): SharedHero => {
  const avatarUrl = hero.avatarUrl?.trim() ? hero.avatarUrl : undefined;
  const quirk = hero.quirk?.trim();
  // Never the trait's raw effect or level, nor the pending trait offer: only the plain
  // line the hero popup shows too.
  const traits = (hero.traits ?? []).map(trait => ({
    name: trait.name,
    description: trait.description,
    ...(trait.support && { support: true }),
    ...(trait.effect && { whenItWorks: describeTraitWhen(trait.effect, hero.name) }),
  }));
  return {
    name: hero.name,
    class: hero.class,
    levelLabel: levelLabel(hero.level ?? 1),
    ...(avatarUrl && { avatarUrl }),
    adventureTitle: session.displayName,
    ...(quirk && { quirk }),
    ...(traits.length > 0 && { traits }),
  };
};

// The public hero card for a link token, or null when the token is unknown, malformed
// or revoked, or its hero or adventure is gone.
export const readSharedHero = async (token: string): Promise<SharedHero | null> => {
  if (!TOKEN_PATTERN.test(token)) {
    return null;
  }
  const share = heroShareRepository.getActiveByDigest(digestToken(token));
  if (!share) {
    return null;
  }
  const session = await sessionRepository.getSession(share.session_id);
  const hero = session ? findHero(session, share.character_id) : null;
  return session && hero ? projectSharedHero(session, hero) : null;
};

// What a link preview shows for a shared hero: "Putwick, Level 10, Ten-acious" and the
// portrait.
export const heroPreviewMeta = (hero: SharedHero): PreviewMeta => ({
  title: `${hero.name}, ${hero.levelLabel}`,
  description: `${hero.name} the ${hero.class}, a hero of ${hero.adventureTitle}.`,
  imageUrl: absoluteImageUrl(hero.avatarUrl),
});
