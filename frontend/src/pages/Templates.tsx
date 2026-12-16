import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { TEXT_LIMITS } from '@dnd-fam-ftw/shared';
import type { CampaignTemplate, CampaignTemplateListResponse, CampaignTemplateSummary } from '@dnd-fam-ftw/shared';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { SiteHeader } from '../components/SiteHeader';
import { useAuth } from '../contexts/AuthContext';
import { apiFetch } from '../lib/api';

// /templates (#161): the realm's campaign templates, to rename, edit in the wizard or
// delete. Adventures already started from a template never change with it. A TV sign-in
// can only look.

const encountersLabel = (count: number) => count === 1 ? '1 prepared encounter' : `${count} prepared encounters`;

const errorMessage = async (res: Response | null, fallback: string): Promise<string> => {
  const data = res ? await res.json().catch(() => ({})) as { message?: string } : {};
  return data.message ?? fallback;
};

const RenameForm = ({
  template,
  onSaved,
  onStale,
  onCancel,
}: {
  template: CampaignTemplateSummary;
  onSaved: (template: CampaignTemplateSummary) => void;
  // Someone changed the template meanwhile: the list reloads so the next try is current.
  onStale: () => void;
  onCancel: () => void;
}) => {
  const [name, setName] = useState(template.name);
  const [description, setDescription] = useState(template.description);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      return;
    }
    setSaving(true);
    setError(null);
    const res = await apiFetch(`/campaign-templates/${encodeURIComponent(template.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedRevision: template.revision, name: name.trim(), description: description.trim() }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      setError(await errorMessage(res, 'Could not rename the template. Try again in a moment.'));
      if (res?.status === 409) {
        onStale();
      }
      return;
    }
    onSaved(await res.json() as CampaignTemplate);
  };

  return (
    <form onSubmit={event => void submit(event)} className="space-y-2" aria-label={`Rename ${template.name}`}>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Template name</span>
        <input
          type="text"
          value={name}
          onChange={event => setName(event.target.value)}
          maxLength={TEXT_LIMITS.templateName}
          autoFocus
          disabled={saving}
          className="w-full rounded-xl border-2 border-slate-700 bg-black/40 px-3 py-2 text-sm text-slate-200 outline-none focus:border-amber-500/50"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">One-line description</span>
        <input
          type="text"
          value={description}
          onChange={event => setDescription(event.target.value)}
          maxLength={TEXT_LIMITS.templateDescription}
          disabled={saving}
          className="w-full rounded-xl border-2 border-slate-700 bg-black/40 px-3 py-2 text-sm text-slate-200 outline-none focus:border-amber-500/50"
        />
      </label>
      {error && <p role="alert" className="text-xs text-rose-400">{error}</p>}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={saving || !name.trim()}
          className="rounded-xl bg-amber-600 px-4 py-2 text-xs font-black uppercase tracking-widest text-white transition-colors hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="rounded-xl border-2 border-slate-700 px-4 py-2 text-xs font-black uppercase tracking-widest text-slate-400 transition-colors hover:border-slate-500"
        >
          Cancel
        </button>
      </div>
    </form>
  );
};

const actionClass = 'rounded-xl border-2 border-slate-700 px-3 py-1.5 text-xs font-black uppercase tracking-widest text-slate-300 transition-colors hover:border-amber-500/60 hover:text-amber-200';

export const Templates = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canManage = !user?.deviceSession;
  const [templates, setTemplates] = useState<CampaignTemplateSummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<CampaignTemplateSummary | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Bumped to load the list again, after someone else changed a template.
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    let cancelled = false;
    apiFetch('/campaign-templates')
      .then(async res => {
        if (!res.ok) {
          throw new Error('templates');
        }
        const data = await res.json() as Partial<CampaignTemplateListResponse>;
        if (!cancelled) {
          setLoadError(null);
          setTemplates(Array.isArray(data.templates) ? data.templates : []);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError('The templates could not be loaded. Try again in a moment.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [reloads]);

  const confirmDelete = async () => {
    const template = deleting;
    setDeleting(null);
    if (!template) {
      return;
    }
    const res = await apiFetch(`/campaign-templates/${encodeURIComponent(template.id)}`, { method: 'DELETE' }).catch(() => null);
    if (!res?.ok) {
      setDeleteError(await errorMessage(res, `Could not delete "${template.name}". Try again in a moment.`));
      return;
    }
    setDeleteError(null);
    setTemplates(current => current?.filter(item => item.id !== template.id) ?? null);
  };

  const renamed = (updated: CampaignTemplateSummary) => {
    setRenaming(null);
    setTemplates(current => current?.map(item => item.id === updated.id ? { ...item, ...updated } : item) ?? null);
  };

  return (
    <div className="h-screen bg-slate-950 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-slate-900 via-slate-950 to-slate-950 text-white flex flex-col overflow-hidden">
      <SiteHeader />
      {deleting && (
        <ConfirmDialog
          message={`Delete "${deleting.name}"? Adventures already started from it are not affected.`}
          confirmLabel="Delete"
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleting(null)}
        />
      )}
      <div className="flex-1 overflow-y-auto px-4 md:px-6 py-6 min-h-0">
        <div className="max-w-2xl mx-auto space-y-6">
          <div className="space-y-2">
            <h1 className="text-3xl md:text-4xl font-black uppercase italic tracking-tighter text-amber-300">Campaign Templates</h1>
            <p className="text-sm text-slate-400">
              Saved campaigns to start new adventures from, with &quot;From a template&quot; when you start a new adventure.
              Changing or deleting a template never changes adventures already started from it.
            </p>
          </div>

          {loadError && <p role="alert" className="text-sm text-rose-400">{loadError}</p>}
          {deleteError && <p role="alert" className="text-sm text-rose-400">{deleteError}</p>}
          {templates === null && !loadError && <p className="text-sm text-slate-400">Loading templates...</p>}
          {templates?.length === 0 && (
            <p className="text-sm text-slate-400">
              This realm has no templates yet. Save one with &quot;Save as template&quot; on the Grognard review step, or from an adventure&apos;s dialog on the home page.
            </p>
          )}

          {templates && templates.length > 0 && (
            <ul className="space-y-3" aria-label="Templates">
              {templates.map(template => (
                <li key={template.id} className="space-y-3 rounded-[20px] border-2 border-slate-800 bg-slate-900 p-4">
                  {renaming === template.id ? (
                    <RenameForm template={template} onSaved={renamed} onStale={() => setReloads(count => count + 1)} onCancel={() => setRenaming(null)} />
                  ) : (
                    <div>
                      <p className="font-black text-amber-300">{template.name}</p>
                      {template.description && <p className="mt-0.5 text-sm text-slate-300">{template.description}</p>}
                      <p className="mt-1 text-xs text-slate-500">
                        {encountersLabel(template.encounterCount)}{template.hasParty ? ', comes with a ready party' : ''}
                      </p>
                    </div>
                  )}
                  {canManage && renaming !== template.id && (
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => setRenaming(template.id)} className={actionClass} aria-label={`Rename ${template.name}`}>Rename</button>
                      <button type="button" onClick={() => navigate(`/templates/${encodeURIComponent(template.id)}/edit`)} className={actionClass} aria-label={`Edit ${template.name}`}>Edit</button>
                      <button
                        type="button"
                        onClick={() => setDeleting(template)}
                        className="rounded-xl border-2 border-rose-900/60 px-3 py-1.5 text-xs font-black uppercase tracking-widest text-rose-300 transition-colors hover:border-rose-500/60"
                        aria-label={`Delete ${template.name}`}
                      >
                        Delete
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
