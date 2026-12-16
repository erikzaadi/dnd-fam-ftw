import { useState } from 'react';
import type { FormEvent } from 'react';
import { TEXT_LIMITS } from '@dnd-fam-ftw/shared';
import { apiFetch } from '../lib/api';

export type SaveTemplateResult = { ok: true } | { ok: false; message: string };

// POSTs a template (POST /campaign-templates or POST /session/:id/save-template) and turns
// the answer into a message a family can read.
export const postTemplate = async (path: string, body: object): Promise<SaveTemplateResult> => {
  try {
    const res = await apiFetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      return { ok: true };
    }
    const data = await res.json().catch(() => ({})) as { message?: string };
    return { ok: false, message: data.message ?? 'Could not save the template. Try again in a moment.' };
  } catch {
    return { ok: false, message: 'Could not save the template. Try again in a moment.' };
  }
};

type Phase = 'idle' | 'naming' | 'saving' | 'saved';

// "Save as template": asks for a name (prefilled), saves, then says it was saved.
// Used on the wizard's review step and in the adventure dialog on Home.
export const SaveTemplateButton = ({
  defaultName,
  save,
  disabled,
  disabledHint,
}: {
  defaultName: string;
  save: (name: string) => Promise<SaveTemplateResult>;
  disabled?: boolean;
  disabledHint?: string;
}) => {
  const [phase, setPhase] = useState<Phase>('idle');
  const [name, setName] = useState(defaultName);
  const [savedName, setSavedName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const startNaming = () => {
    setName(defaultName);
    setError(null);
    setPhase('naming');
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      return;
    }
    setPhase('saving');
    setError(null);
    const result = await save(trimmed);
    if (result.ok) {
      setSavedName(trimmed);
      setPhase('saved');
      return;
    }
    setError(result.message);
    setPhase('naming');
  };

  if (phase === 'saved') {
    return (
      <p role="status" className="text-sm font-semibold text-emerald-300">
        Saved as template &quot;{savedName}&quot;.
      </p>
    );
  }

  if (phase === 'idle') {
    return (
      <div className="space-y-1">
        <button
          type="button"
          onClick={startNaming}
          disabled={disabled}
          className="rounded-xl border-2 border-slate-700 px-4 py-2 text-xs font-black uppercase tracking-widest text-slate-300 transition-colors hover:border-amber-500/60 hover:text-amber-200 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Save as template
        </button>
        {disabled && disabledHint && <p className="text-xs text-slate-500">{disabledHint}</p>}
      </div>
    );
  }

  const saving = phase === 'saving';
  return (
    <form onSubmit={event => void submit(event)} className="space-y-2" aria-label="Save as template">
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
      {error && <p role="alert" className="text-xs text-rose-400">{error}</p>}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={saving || !name.trim()}
          className="rounded-xl bg-amber-600 px-4 py-2 text-xs font-black uppercase tracking-widest text-white transition-colors hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save template'}
        </button>
        <button
          type="button"
          onClick={() => setPhase('idle')}
          disabled={saving}
          className="rounded-xl border-2 border-slate-700 px-4 py-2 text-xs font-black uppercase tracking-widest text-slate-400 transition-colors hover:border-slate-500"
        >
          Cancel
        </button>
      </div>
    </form>
  );
};
