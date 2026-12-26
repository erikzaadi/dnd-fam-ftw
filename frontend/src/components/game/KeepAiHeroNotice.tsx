import { useState } from 'react';
import type { Character } from '../../types';

interface KeepAiHeroNoticeProps {
  hero: Character;
  // A preview or turn is running: the switch waits until it is done.
  disabled: boolean;
  // Saves the hero as a family hero; resolves to the server's error or null.
  onKeep: () => Promise<string | null>;
}

// Shown above the action box while the family plays an AI hero's turn (#524): one tap
// makes the family play that hero from now on.
export const KeepAiHeroNotice = ({ hero, disabled, onKeep }: KeepAiHeroNoticeProps) => {
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (saved) {
    return null;
  }

  const keep = async () => {
    if (saving) {
      return;
    }
    setSaving(true);
    setError(null);
    const message = await onKeep();
    setSaving(false);
    if (message) {
      setError(message);
      return;
    }
    setSaved(true);
  };

  return (
    <div data-testid="keep-ai-hero" className="flex flex-col gap-2 rounded-xl border border-sky-700/50 bg-sky-950/30 px-3 py-2">
      <p className="text-sm text-sky-100">{hero.name} is the AI&apos;s hero. Want to play {hero.name} from now on?</p>
      <button
        type="button"
        onClick={() => {
          void keep();
        }}
        disabled={disabled || saving}
        className="self-start rounded-full border border-sky-400/60 px-3 py-1 text-xs font-black uppercase tracking-widest text-sky-200 hover:bg-sky-500/20 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {saving ? 'Saving...' : `Play ${hero.name} from now on`}
      </button>
      {error && (
        <p role="alert" className="text-xs text-rose-300">{error}</p>
      )}
    </div>
  );
};
