import { describe, expect, it } from 'vitest';
import type { Character, EncounterState } from '../types.js';
import { partyHealOf, type HealingScene } from './healingTarget.js';

const hero = (id: string, name: string, heroClass: string): Character => ({
  id, name, class: heroClass, species: 'Human', quirk: 'Hums', hp: 3, max_hp: 10, status: 'active',
  stats: { might: 1, magic: 1, mischief: 1 }, inventory: [],
});

const scene: HealingScene = {
  party: [hero('bo', 'Barnaby Reed', 'Mage'), hero('mia', 'Mia', 'Warrior'), hero('zed', 'Zed', 'Rogue')],
  activeCharacterId: 'bo',
  encounterState: {
    status: 'active',
    enemies: [{ id: 'duke', name: 'Duke Aldric', aliases: ['duke', 'aldric'], status: 'active' }],
  } as unknown as EncounterState,
};
const healed = (action: string) => partyHealOf(action, scene)?.heroes.map(entry => entry.name) ?? null;

describe('partyHealOf', () => {
  it.each([
    ['heal Mia', ['Mia']],
    ['Barnaby moves to heal Mia', ['Mia']],
    ['Heal our brave friend Mia', ['Mia']],
    ['heal Mia and Zed', ['Mia', 'Zed']],
    ['heal the duke and Mia', ['Mia']],
    ['Barnaby restores the bell and moves to heal Zed', ['Zed']],
    ["soothe Mia's wounds", ['Mia']],
    ['restore health to Mia', ['Mia']],
    ['I cast a healing-spell on Mia', ['Mia']],
    ['I fire a heal-bolt at Mia', ['Mia']],
    ['give Mia a healing potion', ['Mia']],
    ['wrap a bandage around Mia', ['Mia']],
    ['take care of Mia', ['Mia']],
    ['ask the spirits to heal Mia', ['Mia']],
    ['Heal the wounded warrior', ['Mia']],
    ['heal myself', ['Barnaby Reed']],
  ])('names the healed heroes: %s', (action, names) => {
    expect(healed(action)).toEqual(names);
  });

  it.each([
    'heal the party', 'heal everyone', 'heal the group and heal Mia', 'revive our allies', 'convince the priest to heal us',
    'cast a healing spell', 'Barnaby casts a healing spell', 'Brew a healing potion for later', 'drink a potion', 'heal', 'heal the wounds',
    'play a soothing song', 'Rest by the fire to recover', 'rest', 'eat my ration', 'sleep at the inn', 'share a meal at the inn',
    'strike the duke, then cast a healing spell', 'Rest while the duke is away',
  ])('is for the whole party or names nobody: %s', action => {
    expect(healed(action)).toEqual([]);
  });

  it.each([
    'Barnaby attempts to charm Duke Aldric, speaking softly to the wounded soul beneath his fury and asking for help restoring the bell',
    'restore the bell', 'restoring the old bell', 'mend the bridge', 'repair and restore the gate', "mend Mia's cloak", 'restore the bell while Mia watches',
    'recover the stolen gem', 'sneak past the sleeping guard', 'hide from the rest of the guards',
    'heal the duke', 'soothe Aldric', 'soothe the duke, healing him', 'cast a healing spell on the duke', 'throw a potion at the duke', 'offer the duke a healing potion',
    'lull the duke to sleep', 'treat the duke to a feast', 'treat the duke to a meal',
    'heal the wounded wolf', 'care for the stray dog', 'cast a healing spell on the stray dog', 'pour the potion over the lock',
    'persuade the guards to rest', 'talk to the priest about healing', 'Strike the duke with my axe',
  ])('is no party heal: %s', action => {
    expect(healed(action)).toBeNull();
  });

  it('knows a foe only while it is an active enemy', () => {
    const calm = { ...scene, encounterState: undefined };
    expect(partyHealOf('offer the duke a healing potion', calm)).toEqual({ heroes: [] });
    expect(partyHealOf('heal the duke', calm)).toBeNull();
  });
});
