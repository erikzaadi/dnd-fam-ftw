import type { SharedStory, StoryShareCreated, StoryShareStatus } from '../types';
import { apiFetch, apiUrl, publicAssetUrl } from './api';

// Shared story links (#214): a realm member shares an ended adventure as a public page.

// The full address of a shared story page, for copying and the phone share sheet.
export const storyShareUrl = (token: string): string =>
  new URL(publicAssetUrl(`story/${token}`), window.location.origin).href;

export const fetchStoryShareStatus = async (sessionId: string): Promise<StoryShareStatus | null> => {
  const res = await apiFetch(`/session/${sessionId}/story-share`);
  return res.ok ? await res.json() as StoryShareStatus : null;
};

export const createStoryShare = async (sessionId: string): Promise<StoryShareCreated | null> => {
  const res = await apiFetch(`/session/${sessionId}/story-share`, { method: 'POST' });
  return res.ok ? await res.json() as StoryShareCreated : null;
};

export const revokeStoryShare = async (sessionId: string): Promise<boolean> => {
  const res = await apiFetch(`/session/${sessionId}/story-share`, { method: 'DELETE' });
  return res.ok;
};

export type SharedStoryResult =
  | { status: 'ok'; story: SharedStory }
  | { status: 'not_shared' }
  | { status: 'error' };

// Public read: no cookie and no realm header, the token is all it takes.
export const fetchSharedStory = async (token: string): Promise<SharedStoryResult> => {
  try {
    const res = await fetch(apiUrl(`/story/${encodeURIComponent(token)}`));
    if (res.status === 404) {
      return { status: 'not_shared' };
    }
    if (!res.ok) {
      return { status: 'error' };
    }
    return { status: 'ok', story: await res.json() as SharedStory };
  } catch {
    return { status: 'error' };
  }
};
