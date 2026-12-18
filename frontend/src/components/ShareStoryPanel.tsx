import { useMemo } from 'react';
import { createStoryShare, fetchStoryShareStatus, revokeStoryShare, storyShareUrl } from '../lib/storyShare';
import { ShareLinkPanel, type ShareLinkApi } from './ShareLinkPanel';

interface ShareStoryPanelProps {
  sessionId: string;
  live?: boolean;
  className?: string;
}

export const ShareStoryPanel = ({ sessionId, live = false, className }: ShareStoryPanelProps) => {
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
      description={live
        ? 'Anyone with the link can read the story so far and see the heroes and scene pictures without signing in. The link keeps updating as you play. You can turn it off at any time.'
        : 'Anyone with the link can read the story and see the heroes and scene pictures, without signing in. No DM notes, emails or realm details.'}
      shareTitle="Our adventure"
      testId="share-story-panel"
      className={className}
    />
  );
};
