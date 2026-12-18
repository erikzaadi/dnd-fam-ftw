import { storySoFar } from '@dnd-fam-ftw/shared';
import crypto from 'crypto';
import { withTransaction } from '../persistence/transaction.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { storyShareRepository } from '../repositories/storyShareRepository.js';
import { turnHistoryRepository } from '../repositories/turnHistoryRepository.js';
import type { SessionState, SharedStory, StoryShareCreated, StoryShareStatus } from '../types.js';
import { absoluteImageUrl, previewDescription, type PreviewMeta } from './sharePreviewService.js';

// Shared story links (#221). A realm member shares an adventure as a read-only
// public page at /story/<token>. Only the token's SHA-256 is stored, like member
// invitations, so the link is returned once; sharing again makes a new link and turns
// the old one off.

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const digestToken = (token: string): string => crypto.createHash('sha256').update(token).digest('hex');

export const getStoryShareStatus = (sessionId: string): StoryShareStatus => {
  const share = storyShareRepository.getActiveForSession(sessionId);
  return { shared: !!share, createdAt: share?.created_at ?? null };
};

export const createStoryShare = (sessionId: string, createdByUserId: string | null, now: number = Date.now()): StoryShareCreated => {
  const token = crypto.randomBytes(32).toString('base64url');
  withTransaction(() => {
    storyShareRepository.revokeAllForSessionSync(sessionId, now);
    storyShareRepository.insertSync({
      id: crypto.randomUUID(),
      session_id: sessionId,
      token_digest: digestToken(token),
      created_by_user_id: createdByUserId,
      created_at: now,
    });
  });
  return { token, createdAt: now };
};

export const revokeStoryShare = (sessionId: string, now: number = Date.now()): void => {
  storyShareRepository.revokeAllForSessionSync(sessionId, now);
};

const nonEmpty = (value: string | null | undefined): string | undefined =>
  typeof value === 'string' && value.trim() ? value : undefined;

// Builds the public story field by field, so nothing new on a session, hero or turn
// reaches the public page unless it is added here on purpose.
export const projectSharedStory = (session: SessionState, history: Awaited<ReturnType<typeof turnHistoryRepository.getTurnHistory>>): SharedStory => {
  const narrated = [...history]
    .sort((a, b) => (a.id ?? 0) - (b.id ?? 0))
    .filter(turn => nonEmpty(turn.narration));
  const last = narrated[narrated.length - 1];
  const epilogue = last?.turnType === 'conclusion' ? last.narration : null;
  const storyTurns = epilogue != null ? narrated.slice(0, -1) : narrated;
  return {
    title: session.displayName,
    status: session.gameOver ? 'fallen' : session.adventure?.status === 'completed' ? 'ended' : 'in_progress',
    recap: storySoFar(session.storySummary),
    heroes: session.party.map(hero => {
      const avatarUrl = nonEmpty(hero.avatarUrl);
      return { name: hero.name, class: hero.class, ...(avatarUrl && { avatarUrl }) };
    }),
    turns: storyTurns.map(turn => {
      const imageUrl = nonEmpty(turn.imageUrl);
      return { narration: turn.narration, ...(imageUrl && { imageUrl }) };
    }),
    epilogue,
  };
};

// The public story for a link token, or null when the token is unknown, malformed or
// revoked, or its adventure is gone.
export const readSharedStory = async (token: string): Promise<SharedStory | null> => {
  if (!TOKEN_PATTERN.test(token)) {
    return null;
  }
  const share = storyShareRepository.getActiveByDigest(digestToken(token));
  if (!share) {
    return null;
  }
  const session = await sessionRepository.getSession(share.session_id);
  if (!session) {
    return null;
  }
  const history = await turnHistoryRepository.getTurnHistory(share.session_id);
  return projectSharedStory(session, history);
};

// What a link preview shows for a shared story (#223): its title, a recap or first line and the first scene picture.
export const storyPreviewMeta = (story: SharedStory): PreviewMeta => {
  const firstText = story.turns[0]?.narration ?? story.epilogue ?? '';
  const firstImage = story.turns.map(turn => absoluteImageUrl(turn.imageUrl)).find(url => url != null) ?? null;
  return {
    title: story.title,
    description: previewDescription(story.status === 'ended' ? firstText : story.recap ?? firstText),
    imageUrl: firstImage,
  };
};
