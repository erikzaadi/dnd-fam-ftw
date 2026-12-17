import { useMemo } from 'react';
import { createStoryShare, fetchStoryShareStatus, revokeStoryShare, storyShareUrl } from '../lib/storyShare';
import { ShareLinkPanel, type ShareLinkApi } from './ShareLinkPanel';

interface ShareStoryPanelProps {
  sessionId: string;
  className?: string;
}

// "Share this story" for an ended adventure (#222).
export const ShareStoryPanel = ({ sessionId, className }: ShareStoryPanelProps) => {
  const api = useMemo<ShareLinkApi>(() => ({
    fetchStatus: () => fetchStoryShareStatus(sessionId),
    create: () => createStoryShare(sessionId),
    revoke: () => revokeStoryShare(sessionId),
    url: storyShareUrl,
  }), [sessionId]);
  return (
    <ShareLinkPanel
      api={api}
      noun="story"
      description="Anyone with the link can read the story and see the heroes and scene pictures, without signing in. No DM notes, emails or realm details."
      shareTitle="Our adventure"
      testId="share-story-panel"
      className={className}
    />
  );
};
