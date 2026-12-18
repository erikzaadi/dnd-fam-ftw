import { useMemo } from 'react';
import { createHeroShare, fetchHeroShareStatus, heroShareUrl, revokeHeroShare } from '../lib/heroShare';
import { ShareLinkPanel, type ShareLinkApi } from './ShareLinkPanel';

interface ShareHeroPanelProps {
  sessionId: string;
  heroId: string;
  heroName: string;
  className?: string;
}

// "Share this hero" (#243): a public card with the hero's portrait, name, class, level, quirk and earned traits.
export const ShareHeroPanel = ({ sessionId, heroId, heroName, className }: ShareHeroPanelProps) => {
  const api = useMemo<ShareLinkApi>(() => ({
    fetchStatus: () => fetchHeroShareStatus(sessionId, heroId),
    create: () => createHeroShare(sessionId, heroId),
    revoke: () => revokeHeroShare(sessionId, heroId),
    url: heroShareUrl,
  }), [sessionId, heroId]);
  return (
    <ShareLinkPanel
      api={api}
      noun="hero"
      description="Anyone with the link can see this hero's portrait, name, class, level, quirk and earned traits, and the adventure's title, without signing in. No history, emails or realm details."
      shareTitle={heroName}
      testId="share-hero-panel"
      className={className}
    />
  );
};
