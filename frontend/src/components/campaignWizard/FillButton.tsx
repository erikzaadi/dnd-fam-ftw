import { useState } from 'react';
import type { CampaignBriefPart, DraftCampaignBriefResult } from '@dnd-fam-ftw/shared';
import { apiFetch } from '../../lib/api';
import { REALM_USAGE_MESSAGES } from '../../lib/realmUsageMessages';
import { applyDraft, draftRequest, missingParts, storyChanged } from '../../campaignWizard/fillDraft';
import type { StoryStepId, WizardAnswers } from '../../campaignWizard/wizardAnswers';

// Asks the AI to fill the empty fields of some story steps. Nothing is sent until the
// player presses it; a refusal or failure leaves every answer as it was.

const BUDGET_REFUSALS = new Set(['limit_reached', 'token_daily_limit']);
const FAILED = 'The AI could not fill this in right now. Your answers are kept.';
const NOTHING_NEW = 'The AI had nothing to add this time. Your answers are kept.';

type FillState =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'problem'; message: string; canRetry: boolean };

export const FillButton = ({
  answers,
  steps,
  label,
  onDrafted,
}: {
  answers: WizardAnswers;
  steps: readonly StoryStepId[];
  label: string;
  // Called with the reply; apply it to the current answers with applyDraft.
  onDrafted: (result: DraftCampaignBriefResult, only: CampaignBriefPart[]) => void;
}) => {
  const [state, setState] = useState<FillState>({ kind: 'idle' });
  const only = missingParts(answers.story, steps);
  if (only.length === 0 && state.kind !== 'busy') {
    return null;
  }

  const fill = async () => {
    setState({ kind: 'busy' });
    try {
      const res = await apiFetch('/dm-prep/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draftRequest(answers, only)),
      });
      const data: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        const refusal = data as { error?: string; message?: string };
        if (res.status === 429 && refusal.error && BUDGET_REFUSALS.has(refusal.error)) {
          setState({ kind: 'problem', message: REALM_USAGE_MESSAGES.text, canRetry: false });
          return;
        }
        if (res.status === 503 && refusal.message) {
          setState({ kind: 'problem', message: refusal.message, canRetry: false });
          return;
        }
        setState({ kind: 'problem', message: FAILED, canRetry: true });
        return;
      }
      const result = data as DraftCampaignBriefResult;
      if (typeof result.brief !== 'string') {
        setState({ kind: 'problem', message: FAILED, canRetry: true });
        return;
      }
      if (!storyChanged(answers.story, applyDraft(answers.story, answers.idea, result, only))) {
        setState({ kind: 'problem', message: NOTHING_NEW, canRetry: true });
        return;
      }
      onDrafted(result, only);
      setState({ kind: 'idle' });
    } catch {
      setState({ kind: 'problem', message: FAILED, canRetry: true });
    }
  };

  const busy = state.kind === 'busy';
  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => void fill()}
        disabled={busy}
        className={`rounded-xl border-2 border-purple-900/60 bg-purple-950/30 px-4 py-2 text-xs font-black uppercase tracking-widest text-purple-200 transition-colors hover:border-purple-500/60 disabled:cursor-wait ${busy ? 'animate-pulse' : ''}`}
      >
        {busy ? 'The AI is writing...' : label}
      </button>
      {state.kind === 'problem' && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-amber-800/60 bg-slate-900/80 px-3 py-2 text-sm text-slate-200">
          <span>{state.message}</span>
          {state.canRetry && (
            <button type="button" onClick={() => void fill()} className="shrink-0 text-xs font-black uppercase tracking-wider text-amber-500 hover:text-amber-400">
              Try again
            </button>
          )}
        </div>
      )}
    </div>
  );
};
