import type { HeroShareCreated, HeroShareStatus, SharedHero } from '../types';
import { apiFetch, apiUrl, publicAssetUrl } from './api';

// Shared hero links (#243): a realm member shares one hero as a public card.

const sharePath = (sessionId: string, heroId: string) =>
  `/session/${sessionId}/heroes/${encodeURIComponent(heroId)}/share`;

// The full address of a shared hero page, for copying and the phone share sheet.
export const heroShareUrl = (token: string): string =>
  new URL(publicAssetUrl(`hero/${token}`), window.location.origin).href;

export const fetchHeroShareStatus = async (sessionId: string, heroId: string): Promise<HeroShareStatus | null> => {
  const res = await apiFetch(sharePath(sessionId, heroId));
  return res.ok ? await res.json() as HeroShareStatus : null;
};

export const createHeroShare = async (sessionId: string, heroId: string): Promise<HeroShareCreated | null> => {
  const res = await apiFetch(sharePath(sessionId, heroId), { method: 'POST' });
  return res.ok ? await res.json() as HeroShareCreated : null;
};

export const revokeHeroShare = async (sessionId: string, heroId: string): Promise<boolean> => {
  const res = await apiFetch(sharePath(sessionId, heroId), { method: 'DELETE' });
  return res.ok;
};

export type SharedHeroResult =
  | { status: 'ok'; hero: SharedHero }
  | { status: 'not_shared' }
  | { status: 'error' };

// Public read: no cookie and no realm header, the token is all it takes.
export const fetchSharedHero = async (token: string): Promise<SharedHeroResult> => {
  try {
    const res = await fetch(apiUrl(`/hero/${encodeURIComponent(token)}`));
    if (res.status === 404) {
      return { status: 'not_shared' };
    }
    if (!res.ok) {
      return { status: 'error' };
    }
    return { status: 'ok', hero: await res.json() as SharedHero };
  } catch {
    return { status: 'error' };
  }
};
