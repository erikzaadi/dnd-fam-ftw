import type { CampaignTemplateSummary } from '@dnd-fam-ftw/shared';

// The template step of the campaign wizard (#159): the realm's saved templates to pick
// from. Create adventure (the wizard's main button) and Modify before creating both wait
// for a pick.

const encountersLabel = (count: number) => count === 1 ? '1 prepared encounter' : `${count} prepared encounters`;

export const TemplatePicker = ({
  templates,
  selectedId,
  onSelect,
  onModify,
  busy,
}: {
  // Null while the list loads.
  templates: CampaignTemplateSummary[] | null;
  selectedId?: string;
  onSelect: (id: string) => void;
  onModify: () => void;
  busy: boolean;
}) => {
  if (templates === null) {
    return <p className="text-sm text-slate-400">Loading templates...</p>;
  }
  if (templates.length === 0) {
    return (
      <p className="text-sm text-slate-400">
        This realm has no templates yet. Save one with &quot;Save as template&quot; on the Grognard review step, or from an adventure&apos;s dialog on the home page.
      </p>
    );
  }
  const picked = templates.some(template => template.id === selectedId);
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-400">
        Create the adventure as the template was saved, or change it first. Changes go only into the new adventure, never into the template.
      </p>
      <div className="grid gap-2" role="group" aria-label="Templates">
        {templates.map(template => (
          <button
            key={template.id}
            type="button"
            onClick={() => onSelect(template.id)}
            aria-pressed={template.id === selectedId}
            className={`rounded-2xl border-2 px-4 py-3 text-left transition-colors ${template.id === selectedId ? 'border-amber-500 bg-amber-600/15 text-white' : 'border-slate-700 bg-slate-900/70 text-slate-300 hover:border-slate-500'}`}
          >
            <span className="block text-sm font-black text-amber-300">{template.name}</span>
            {template.description && <span className="mt-0.5 block text-sm leading-snug">{template.description}</span>}
            <span className="mt-1 block text-xs text-slate-500">
              {encountersLabel(template.encounterCount)}{template.hasParty ? ', comes with a ready party' : ''}
            </span>
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={onModify}
        disabled={!picked || busy}
        className="rounded-xl border-2 border-purple-900/60 px-4 py-2 text-xs font-black uppercase tracking-widest text-purple-200 transition-colors hover:border-purple-500/60 disabled:cursor-not-allowed disabled:opacity-50"
      >
        Modify before creating
      </button>
    </div>
  );
};
