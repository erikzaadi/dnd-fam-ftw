import { useEffect, useState } from 'react';
import { apiFetch } from '../../lib/api';
import type { DmPrepCheckResult } from '../../types';

// Reads the brief the way the game will (POST /dm-prep/check, no AI) and says in plain
// words what it found. Advanced adventures are long-lived, so the check runs for that format.

const CHECK_DELAY_MS = 400;

// The answer for one text; a newer text shows "Reading" until its own answer arrives.
type Checked = { text: string; result: DmPrepCheckResult | null };

export const DmPrepCheckPanel = ({ dmPrep }: { dmPrep: string }) => {
  const [checked, setChecked] = useState<Checked | null>(null);
  const text = dmPrep.trim();

  useEffect(() => {
    if (!text) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      apiFetch('/dm-prep/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dmPrep: text, adventureFormat: 'long_lived' }),
      })
        .then(async res => {
          if (!res.ok) {
            throw new Error(`check failed: ${res.status}`);
          }
          const result = await res.json() as DmPrepCheckResult;
          if (!cancelled) {
            setChecked({ text, result });
          }
        })
        .catch(() => {
          if (!cancelled) {
            setChecked({ text, result: null });
          }
        });
    }, CHECK_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [text]);

  if (!text) {
    return (
      <p className="text-sm text-slate-400" data-testid="dm-prep-check">
        No plan written yet. That is fine: the AI Dungeon Master writes one in the background when the adventure is created.
      </p>
    );
  }
  if (checked?.text !== text) {
    return <p className="text-sm text-slate-500" data-testid="dm-prep-check">Reading the plan...</p>;
  }
  if (!checked.result) {
    return <p className="text-sm text-amber-300" data-testid="dm-prep-check">The plan could not be checked right now. You can still create the adventure.</p>;
  }

  const { sections, seeds, skippedSeeds, gates, warnings } = checked.result;
  return (
    <div className="space-y-2 text-sm text-slate-300" data-testid="dm-prep-check">
      <p>
        {sections.length > 0
          ? <>Sections found: <span className="font-bold text-white">{sections.join(', ')}</span>.</>
          : 'No section labels found. Plain notes work too: the AI Dungeon Master reads them as written.'}
      </p>
      {seeds.length > 0 && (
        <p>Encounters ready: <span className="font-bold text-white">{seeds.map(seed => seed.name).join(', ')}</span>.</p>
      )}
      {skippedSeeds.length > 0 && (
        <p className="text-amber-300">{skippedSeeds.length === 1 ? '1 encounter is' : `${skippedSeeds.length} encounters are`} left out.</p>
      )}
      {gates.length > 0 && (
        <p>Places with a level: <span className="font-bold text-white">{gates.map(gate => `${gate.name} (level ${gate.minLevel}+)`).join(', ')}</span>.</p>
      )}
      {warnings.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-amber-300">
          {warnings.map(warning => <li key={warning}>{warning}</li>)}
        </ul>
      )}
    </div>
  );
};
