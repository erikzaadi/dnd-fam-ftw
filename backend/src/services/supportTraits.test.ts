import { describe, expect, it, vi } from 'vitest';
import { GameEngine } from './gameEngine.js';
import type { ActionAttempt, Character, HeroTrait, HeroTraitEffect, SessionState } from '../types.js';

const support = (kind: 'heal' | 'buff' | 'combo' | 'item', target: 'ally' | 'team', amount: number, level = 6): HeroTrait => ({
  name: `${kind} ${target}`,
  description: 'Helps the party.',
  support: true,
  level,
  effect: { kind: 'support', support: kind, target, amount } satisfies HeroTraitEffect,
});

const hero = (id: string, name: string, traits: HeroTrait[] = [], overrides: Partial<Character> = {}): Character => ({
  id,
  name,
  class: 'Adventurer',
  species: 'Human',
  quirk: 'Whistles',
  hp: 4,
  max_hp: 20,
  status: 'active',
  stats: { might: 1, magic: 1, mischief: 1 },
  inventory: [],
  traits,
  ...overrides,
});

const session = (party: Character[], withFight = false): SessionState => ({
  id: 'session-1',
  scene: 'A meadow',
  sceneId: 'meadow-1',
  turn: 1,
  party,
  activeCharacterId: party[0].id,
  npcs: [],
  quests: [],
  lastChoices: [],
  tone: 'thrilling',
  recentHistory: [],
  displayName: 'Test World',
  difficulty: 'normal',
  savingsMode: false,
  interventionState: { rescuesUsed: 0 },
  storySummary: '',
  ...(withFight && {
    encounterState: {
      id: 'enc-1',
      name: 'Goblin Brawl',
      status: 'active',
      round: 1,
      enemies: [{ id: 'enemy-1', name: 'Goblin', role: 'standard', hp: 20, maxHp: 20, status: 'active' }],
      areas: [],
    },
  }),
});

const attempt = (text: string, success = true, helper?: string): ActionAttempt => ({
  actionAttempt: text,
  actionResult: {
    success,
    roll: success ? 14 : 3,
    statUsed: 'magic',
    impact: 'normal',
    ...(helper && { helperBonus: 2, helperCharacterName: helper }),
  },
});

const hpOf = (state: SessionState, name: string) => state.party.find(c => c.name === name)!.hp;

describe('heal support traits', () => {
  it('adds a single-ally heal to the teammate the hero heals', () => {
    const party = [hero('a', 'Mira', [support('heal', 'ally', 3)]), hero('b', 'Barnaby')];
    const result = GameEngine.updateState(session(party), attempt('I mend Barnaby'), { suggestedHeal: [{ characterName: 'Barnaby', hp: 2 }] });
    expect(hpOf(result, 'Barnaby')).toBe(9);
  });

  it('adds a single-ally heal to one teammate, and a team heal to everyone healed', () => {
    const heals = { suggestedHeal: [{ characterName: 'Mira', hp: 2 }, { characterName: 'Barnaby', hp: 2 }, { characterName: 'Thorne', hp: 2 }] };
    const ally = GameEngine.updateState(session([hero('a', 'Mira', [support('heal', 'ally', 3)]), hero('b', 'Barnaby'), hero('c', 'Thorne')]), attempt('We rest by the fire'), heals);
    expect([hpOf(ally, 'Mira'), hpOf(ally, 'Barnaby'), hpOf(ally, 'Thorne')]).toEqual([6, 9, 6]);
    const team = GameEngine.updateState(session([hero('a', 'Mira', [support('heal', 'team', 2)]), hero('b', 'Barnaby'), hero('c', 'Thorne')]), attempt('We rest by the fire'), heals);
    expect([hpOf(team, 'Mira'), hpOf(team, 'Barnaby'), hpOf(team, 'Thorne')]).toEqual([8, 8, 8]);
  });

  it('holds each effect to its cap, with team effects one lower', () => {
    const heals = { suggestedHeal: [{ characterName: 'Barnaby', hp: 1 }] };
    const ally = GameEngine.updateState(session([hero('a', 'Mira', [support('heal', 'ally', 9, 3)]), hero('b', 'Barnaby')]), attempt('I mend Barnaby'), heals);
    expect(hpOf(ally, 'Barnaby')).toBe(4 + 1 + 2);
    const team = GameEngine.updateState(session([hero('a', 'Mira', [support('heal', 'team', 9, 3)]), hero('b', 'Barnaby')]), attempt('I mend Barnaby'), heals);
    expect(hpOf(team, 'Barnaby')).toBe(4 + 1 + 1);
  });

  it('adds nothing when the action fails', () => {
    const party = [hero('a', 'Mira', [support('heal', 'ally', 3)]), hero('b', 'Barnaby')];
    const result = GameEngine.updateState(session(party), attempt('I mend Barnaby', false), { suggestedHeal: [{ characterName: 'Barnaby', hp: 2 }] });
    expect(hpOf(result, 'Barnaby')).toBe(6);
  });

  it('leaves the proposal as it was proposed', () => {
    const proposal = { suggestedHeal: [{ characterName: 'Barnaby', hp: 2 }] };
    GameEngine.updateState(session([hero('a', 'Mira', [support('heal', 'ally', 3)]), hero('b', 'Barnaby')]), attempt('I mend Barnaby'), proposal);
    expect(proposal.suggestedHeal[0].hp).toBe(2);
  });
});

describe('buff support traits', () => {
  const inspired = (characterName: string) => ({ characterName, name: 'Inspired', description: 'Ready for anything.', kind: 'buff' as const, statBonuses: { might: 1 } });

  it('makes a buff for one teammate stronger, within the buff cap', () => {
    const party = [hero('a', 'Mira', [support('buff', 'ally', 3)]), hero('b', 'Barnaby'), hero('c', 'Thorne')];
    const result = GameEngine.updateState(session(party), attempt('I cheer them on'), { suggestedBuffAdd: [inspired('Barnaby'), inspired('Thorne')] });
    expect(result.party[1].buffs?.[0].statBonuses?.might).toBe(2);
    expect(result.party[2].buffs?.[0].statBonuses?.might).toBe(1);
  });

  it('makes every buff stronger for a team effect, and a buff without a stat bonus last longer', () => {
    const party = [hero('a', 'Mira', [support('buff', 'team', 1)]), hero('b', 'Barnaby'), hero('c', 'Thorne')];
    const glow = { characterName: 'Thorne', name: 'Glowing', description: 'Softly lit.', kind: 'buff' as const, remainingTurns: 2 };
    const result = GameEngine.updateState(session(party), attempt('I cheer them on'), { suggestedBuffAdd: [inspired('Barnaby'), glow] });
    expect(result.party[1].buffs?.[0].statBonuses?.might).toBe(2);
    expect(result.party[2].buffs?.[0].remainingTurns).toBe(3);
  });

  it('never strengthens a curse', () => {
    const party = [hero('a', 'Mira', [support('buff', 'team', 1)]), hero('b', 'Barnaby')];
    const jinx = { characterName: 'Barnaby', name: 'Jinxed', description: 'Unlucky.', kind: 'curse' as const, statBonuses: { might: -1 } };
    const result = GameEngine.updateState(session(party), attempt('I cheer them on'), { suggestedBuffAdd: [jinx] });
    expect(result.party[1].buffs?.[0].statBonuses?.might).toBe(-1);
  });
});

describe('combo support traits', () => {
  const fighters = (helperTraits: HeroTrait[]) => [hero('a', 'Barnaby'), hero('b', 'Mira', helperTraits), hero('c', 'Thorne')];

  it('adds damage when the helper joins a successful combo attack', () => {
    const result = GameEngine.updateState(session(fighters([support('combo', 'ally', 2)]), true), attempt('I strike the goblin', true, 'Mira'), {});
    expect(result.encounterState!.enemies[0].hp).toBe(16);
    const plain = GameEngine.updateState(session(fighters([]), true), attempt('I strike the goblin', true, 'Mira'), {});
    expect(plain.encounterState!.enemies[0].hp).toBe(18);
  });

  it('adds healing when the combo heals', () => {
    const result = GameEngine.updateState(session(fighters([support('combo', 'ally', 2)])), attempt('Together we mend Thorne', true, 'Mira'), { suggestedHeal: [{ characterName: 'Thorne', hp: 2 }] });
    expect(hpOf(result, 'Thorne')).toBe(8);
  });

  it('adds nothing on a failed combo', () => {
    const result = GameEngine.updateState(session(fighters([support('combo', 'ally', 2)]), true), attempt('I strike the goblin', false, 'Mira'), {});
    expect(result.encounterState!.enemies[0].hp).toBe(20);
  });

  it('never changes the roll', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const helped = GameEngine.resolveAction(hero('a', 'Barnaby'), 'I strike the goblin', 'might', 'normal', 14, { name: 'Mira', bonus: 2 });
    const helpedByTrait = GameEngine.resolveAction(hero('a', 'Barnaby', [support('combo', 'ally', 4)]), 'I strike the goblin', 'might', 'normal', 14, { name: 'Mira', bonus: 2 });
    vi.restoreAllMocks();
    expect(helpedByTrait.actionResult).toEqual(helped.actionResult);
  });
});

describe('item support traits', () => {
  it('improves the item a teammate carries', () => {
    const party = [
      hero('a', 'Mira', [support('item', 'ally', 2)]),
      hero('b', 'Barnaby', [], { inventory: [{ id: 'i1', name: 'Healing Potion', description: 'Red and fizzy.', healValue: 3 }, { id: 'i2', name: 'Wand', description: 'Sparks.', charges: 2 }] }),
    ];
    const potion = GameEngine.updateState(session(party), attempt('I enchant the potion'), { suggestedInventoryUpdate: { characterName: 'Barnaby', itemName: 'Healing Potion', healValue: 4 } });
    expect(potion.party[1].inventory[0].healValue).toBe(6);
    const wand = GameEngine.updateState(session(party), attempt('I recharge the wand'), { suggestedInventoryUpdate: { characterName: 'Barnaby', itemName: 'Wand', description: 'Sparks brightly.' } });
    expect(wand.party[1].inventory[1].charges).toBe(4);
  });

  it('leaves the hero\'s own items to the usual rules', () => {
    const party = [hero('a', 'Mira', [support('item', 'ally', 2)], { inventory: [{ id: 'i1', name: 'Healing Potion', description: 'Red.', healValue: 3 }] }), hero('b', 'Barnaby')];
    const result = GameEngine.updateState(session(party), attempt('I enchant my potion'), { suggestedInventoryUpdate: { characterName: 'Mira', itemName: 'Healing Potion', healValue: 4 } });
    expect(result.party[0].inventory[0].healValue).toBe(4);
  });
});
