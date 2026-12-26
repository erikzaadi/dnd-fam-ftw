import type { AIInput, Character, HeroTrait } from '../types.js';

// The next hero's traits an idea may be marked with (#605). `use` is set when the trait's
// effect fits the scene and says what the idea must do for the bonus to apply.
export type ChoiceTrait = { name: string; use?: string };

const toChoiceTrait = (trait: HeroTrait, allies: Character[], enemyPresent: boolean): ChoiceTrait[] => {
  const { name, effect } = trait;
  if (!effect || effect.kind === 'story_perk') {
    return [{ name }];
  }
  if (effect.kind === 'school_damage') {
    return enemyPresent ? [{ name, use: `attack an enemy with ${effect.school}` }] : [];
  }
  // Protection is passive.
  if (effect.kind !== 'support') {
    return [];
  }
  switch (effect.support) {
  case 'heal': {
    const hurt = allies.filter(ally => ally.hp < ally.max_hp).map(ally => ally.name);
    return hurt.length > 0 ? [{ name, use: `heal a hurt ally (${hurt.join(', ')})` }] : [];
  }
  case 'buff':
    return allies.length > 0 ? [{ name, use: 'give an ally a boost' }] : [];
  case 'item': {
    const owners = allies.filter(ally => ally.inventory.length > 0).map(ally => ally.name);
    return owners.length > 0 ? [{ name, use: `improve an item an ally carries (${owners.join(', ')})` }] : [];
  }
  // A combo trait works when this hero helps on someone else's turn (supportTraits.ts),
  // so none of the hero's own ideas can use it.
  default:
    return [];
  }
};

export const choiceTraitsFor = (input: Pick<AIInput, 'party' | 'activeCharacterId' | 'encounterState' | 'adventure'>): ChoiceTrait[] => {
  const hero = input.party.find(c => c.id === input.activeCharacterId);
  // Traits play a part in long-lived adventures only.
  if (!hero?.traits || input.adventure?.format === 'one_evening') {
    return [];
  }
  const allies = input.party.filter(c => c.id !== hero.id && c.status === 'active');
  const enemyPresent = input.encounterState?.status === 'active' && input.encounterState.enemies.some(enemy => enemy.status === 'active');
  return hero.traits.flatMap(trait => toChoiceTrait(trait, allies, enemyPresent));
};
