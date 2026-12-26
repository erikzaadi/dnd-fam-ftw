import { describeTraitWhen } from '@dnd-fam-ftw/shared';
import type { HeroTrait } from '../types';

// The small muted line under a trait's description: what it does in the game and when.
// Pass the trait and its hero, or a ready line (the shared hero page gets it from the
// server). Traits from before effects existed have no line.
type TraitWhenLineProps = { text?: string } | { trait: Pick<HeroTrait, 'effect'>; heroName: string };

export const TraitWhenLine = (props: TraitWhenLineProps) => {
  const text = 'trait' in props ? props.trait.effect && describeTraitWhen(props.trait.effect, props.heroName) : props.text;
  return text ? <p className="text-[11px] text-slate-500 mt-1" data-testid="trait-when">{text}</p> : null;
};
