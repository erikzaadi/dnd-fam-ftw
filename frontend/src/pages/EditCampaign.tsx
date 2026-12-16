import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { AdventureDmPrepResponse } from '@dnd-fam-ftw/shared';
import { answersForEdit } from '../campaignWizard/wizardAnswers';
import { SiteHeader } from '../components/SiteHeader';
import { useAuth } from '../contexts/AuthContext';
import { loadFirstRunPreferences } from '../firstRun/firstRunPreferences';
import { apiFetch } from '../lib/api';
import { CampaignWizard } from './CreateSession';

// /session/:id/edit-campaign: an adventure's DM Prep opened in the campaign wizard's
// Advanced steps ("Edit in wizard" in the home screen's edit dialog).

type Loaded =
  | { kind: 'loading' }
  | { kind: 'failed'; message: string }
  | { kind: 'ready'; adventure: AdventureDmPrepResponse };

const Message = ({ children }: { children: string }) => (
  <div className="h-screen bg-slate-950 text-white flex flex-col">
    <SiteHeader />
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="max-w-md text-sm text-slate-300">{children}</p>
      <Link to="/" className="text-xs font-black uppercase tracking-widest text-amber-500 hover:text-amber-400">Back to adventures</Link>
    </div>
  </div>
);

const EditCampaignWizard = ({ sessionId }: { sessionId: string }) => {
  const { user } = useAuth();
  const realm = user?.namespaceId ?? 'local';
  const preferredPace = useMemo(() => loadFirstRunPreferences().preferredGameMode, []);
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });

  useEffect(() => {
    let cancelled = false;
    apiFetch(`/session/${sessionId}/dm-prep`)
      .then(async res => {
        const data = await res.json().catch(() => ({}));
        if (cancelled) {
          return;
        }
        setLoaded(res.ok
          ? { kind: 'ready', adventure: data as AdventureDmPrepResponse }
          : { kind: 'failed', message: (data as { message?: string }).message ?? 'This adventure could not be opened.' });
      })
      .catch(() => {
        if (!cancelled) {
          setLoaded({ kind: 'failed', message: 'This adventure could not be opened. Try again in a moment.' });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  if (loaded.kind === 'loading') {
    return <Message>Opening the campaign plan...</Message>;
  }
  if (loaded.kind === 'failed') {
    return <Message>{loaded.message}</Message>;
  }
  const { adventure } = loaded;
  if (adventure.finished) {
    return <Message>This adventure has ended, so its DM Prep can no longer change.</Message>;
  }
  return (
    <CampaignWizard
      realm={realm}
      preferredPace={preferredPace}
      edit={{
        sessionId,
        revision: adventure.revision,
        displayName: adventure.displayName,
        adventureFormat: adventure.adventureFormat,
        dmPrep: adventure.dmPrep,
        answers: answersForEdit(adventure, preferredPace),
      }}
    />
  );
};

export const EditCampaign = () => {
  const { id = '' } = useParams();
  // Keyed by adventure: opening another one starts from its own DM Prep.
  return <EditCampaignWizard key={id} sessionId={id} />;
};
