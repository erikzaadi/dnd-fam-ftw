import type { TemplateHero } from '@dnd-fam-ftw/shared';
import { AiHeroBadge, HeroPlayerPicker } from '../HeroPlayerPicker';
import type { HeroPlayerValue } from '../../lib/heroPlayer';

// A template's ready party on the edit Review step (#376): who plays each hero. The
// heroes themselves stay as they were saved.
export const TemplatePartyPlayers = ({ party, players, onChange, disabled = false }: {
  party: TemplateHero[];
  players: HeroPlayerValue[];
  onChange: (index: number, value: HeroPlayerValue) => void;
  disabled?: boolean;
}) => (
  <section className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/50 p-4" data-testid="template-party-players">
    <div>
      <p className="text-xs font-black uppercase tracking-widest text-amber-300">Ready party</p>
      <p className="mt-1 text-xs text-slate-400">Choose who plays each hero. A party keeps at least one hero the family plays.</p>
    </div>
    {party.map((hero, index) => (
      <div key={`${hero.name}-${index}`} className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
        <p className="flex items-center gap-2 text-sm font-black text-white">
          <span>{hero.name}</span>
          <span className="text-xs font-semibold text-slate-400">{hero.species} {hero.class}</span>
          {players[index]?.playedBy === 'ai' && <AiHeroBadge role={players[index].aiRole} />}
        </p>
        <HeroPlayerPicker value={players[index]} onChange={value => onChange(index, value)} disabled={disabled} />
      </div>
    ))}
  </section>
);
