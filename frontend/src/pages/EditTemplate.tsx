import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { CampaignTemplate } from '@dnd-fam-ftw/shared';
import { answersForEdit } from '../campaignWizard/wizardAnswers';
import { SiteHeader } from '../components/SiteHeader';
import { useAuth } from '../contexts/AuthContext';
import { loadFirstRunPreferences } from '../firstRun/firstRunPreferences';
import { apiFetch } from '../lib/api';
import { CampaignWizard } from './CreateSession';

// /templates/:id/edit: a campaign template opened in the campaign wizard's Grognard
// steps (#161). Saving changes only the template, never adventures started from it.

type Loaded =
  | { kind: 'loading' }
  | { kind: 'failed'; message: string }
  | { kind: 'ready'; template: CampaignTemplate };

const Message = ({ children }: { children: string }) => (
  <div className="h-screen bg-slate-950 text-white flex flex-col">
    <SiteHeader />
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="max-w-md text-sm text-slate-300">{children}</p>
      <Link to="/templates" className="text-xs font-black uppercase tracking-widest text-amber-500 hover:text-amber-400">Back to templates</Link>
    </div>
  </div>
);

const EditTemplateWizard = ({ templateId }: { templateId: string }) => {
  const { user } = useAuth();
  const realm = user?.namespaceId ?? 'local';
  const preferredPace = useMemo(() => loadFirstRunPreferences().preferredGameMode, []);
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });

  useEffect(() => {
    let cancelled = false;
    apiFetch(`/campaign-templates/${encodeURIComponent(templateId)}`)
      .then(async res => {
        const data = await res.json().catch(() => ({}));
        if (cancelled) {
          return;
        }
        setLoaded(res.ok
          ? { kind: 'ready', template: data as CampaignTemplate }
          : { kind: 'failed', message: (data as { message?: string }).message ?? 'This template could not be opened.' });
      })
      .catch(() => {
        if (!cancelled) {
          setLoaded({ kind: 'failed', message: 'This template could not be opened. Try again in a moment.' });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [templateId]);

  if (user?.deviceSession) {
    return <Message>Templates can be changed from a phone or computer, not from a TV.</Message>;
  }
  if (loaded.kind === 'loading') {
    return <Message>Opening the template...</Message>;
  }
  if (loaded.kind === 'failed') {
    return <Message>{loaded.message}</Message>;
  }
  const { template } = loaded;
  return (
    <CampaignWizard
      realm={realm}
      preferredPace={preferredPace}
      edit={{
        templateId,
        revision: template.revision,
        displayName: template.name,
        adventureFormat: 'long_lived',
        dmPrep: template.dmPrep,
        party: template.party,
        answers: answersForEdit({
          revision: template.revision,
          dmPrep: template.dmPrep,
          finished: false,
          displayName: template.name,
          ...(template.worldDescription ? { worldDescription: template.worldDescription } : {}),
          difficulty: template.difficulty,
          gameMode: template.gameMode,
          adventureFormat: 'long_lived',
        }, preferredPace),
      }}
    />
  );
};

export const EditTemplate = () => {
  const { id = '' } = useParams();
  // Keyed by template: opening another one starts from its own DM Prep.
  return <EditTemplateWizard key={id} templateId={id} />;
};
