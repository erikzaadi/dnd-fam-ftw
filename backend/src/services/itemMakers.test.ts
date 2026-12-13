import { describe, expect, it } from 'vitest';
import { GameEngine, type TurnProposal } from './gameEngine.js';
import { clearMakers, unpaidMakerIds, usedMakerItems } from './itemMakers.js';
import type { ActionAttempt, Character, EncounterState, InventoryItem } from '../types.js';
import { makeTestSession } from '../tests/integration/testSessionFixtures.js';

const sword: InventoryItem = { id: 'sword', name: 'Sword', description: 'Sharp', statBonuses: { might: 1 } };
const enchanted: InventoryItem = { ...sword, makerCharacterId: 'char-pip' };

const party = (pipItems: InventoryItem[], zaraItems: InventoryItem[]): Character[] => {
  const [pip, zara] = makeTestSession().party;
  return [{ ...pip, inventory: pipItems }, { ...zara, inventory: zaraItems }];
};

const attempt = (result: Partial<ActionAttempt['actionResult']> = {}): ActionAttempt => ({
  actionAttempt: 'Enchant the sword',
  actionResult: { success: true, roll: 14, statUsed: 'magic', impact: 'normal', ...result },
});

describe('recording who improved an item', () => {
  const improve = (heroes: Character[], characterName: string, result?: Partial<ActionAttempt['actionResult']>, might = 2) => {
    const proposal: TurnProposal = { suggestedInventoryUpdate: { characterName, itemName: 'Sword', statBonuses: { might } } };
    const next = GameEngine.applyTurnProposal(makeTestSession({ party: heroes }), attempt(result), proposal);
    return next.party.flatMap(hero => hero.inventory)[0].makerCharacterId;
  };

  it('records the acting hero when a successful roll improves a teammate\'s item', () => {
    expect(improve(party([], [sword]), 'Zara')).toBe('char-pip');
  });

  it('records nothing for an own item, a failed roll, a turn without a roll or an unchanged bonus', () => {
    expect(improve(party([sword], []), 'Pip')).toBeUndefined();
    expect(improve(party([], [sword]), 'Zara', { success: false })).toBeUndefined();
    expect(improve(party([], [sword]), 'Zara', { statUsed: 'none' })).toBeUndefined();
    expect(improve(party([], [sword]), 'Zara', {}, 1)).toBeUndefined();
  });
});

describe('recording who crafted an item', () => {
  const add = (action: string, proposal: TurnProposal, result?: Partial<ActionAttempt['actionResult']>, heroes = party([], [])) => {
    const next = GameEngine.applyTurnProposal(makeTestSession({ party: heroes }), { ...attempt(result), actionAttempt: action }, proposal);
    return next.party.map(hero => hero.inventory.map(item => item.makerCharacterId));
  };
  const potion = { name: 'Potion', description: 'Fizzes' };

  it('records the acting hero on a crafted item, whoever receives it', () => {
    expect(add('I brew a potion', { suggestedInventoryAdd: potion })).toEqual([['char-pip'], []]);
    expect(add('Craft a potion for Zara', { suggestedInventoryAdd: { ...potion, targetCharacterName: 'Zara' } })).toEqual([[], ['char-pip']]);
  });

  it('records nothing for a found item, a failed roll or a turn without a roll', () => {
    expect(add('Search the crate', { suggestedInventoryAdd: potion })).toEqual([[undefined], []]);
    expect(add('Forge ahead to the crate', { suggestedInventoryAdd: potion })).toEqual([[undefined], []]);
    expect(add('I brew a potion', { suggestedInventoryAdd: potion }, { success: false })).toEqual([[undefined], []]);
    expect(add('I brew a potion', { suggestedInventoryAdd: potion }, { statUsed: 'none' })).toEqual([[undefined], []]);
  });

  it('keeps the maker when the story hands the item to another hero', () => {
    const made: InventoryItem = { ...potion, id: 'potion', makerCharacterId: 'char-pip' };
    expect(add('Toss Zara the potion', {
      suggestedInventoryRemove: { characterName: 'Pip', itemName: 'Potion' },
      suggestedInventoryAdd: { ...potion, targetCharacterName: 'Zara' },
    }, {}, party([made], []))).toEqual([[], ['char-pip']]);
  });

  it('keeps the maker when the item is given away', () => {
    const made: InventoryItem = { ...potion, id: 'potion', makerCharacterId: 'char-pip' };
    const { newState } = GameEngine.applyGiveItem(makeTestSession({ party: party([made], []) }), 'char-pip', 'potion', 'char-zara');
    expect(newState.party[1].inventory[0].makerCharacterId).toBe('char-pip');
  });
});

describe('usedMakerItems', () => {
  const used = (heroes: Character[], actorId: string, result: Partial<ActionAttempt['actionResult']>, itemId?: string) =>
    usedMakerItems(heroes, actorId, attempt(result), itemId).map(item => item.id);

  it('counts a bonus that applied to the roll, marked gear and an item-use turn', () => {
    const heroes = party([], [enchanted]);
    expect(used(heroes, 'char-zara', { statUsed: 'might' })).toEqual(['sword']);
    expect(used(heroes, 'char-zara', { statUsed: 'magic', choiceItemName: 'Sword', choiceItemOwnerName: 'Zara' })).toEqual(['sword']);
    expect(used(heroes, 'char-zara', { statUsed: 'none' }, 'sword')).toEqual(['sword']);
  });

  it('counts nothing when the item did not matter, belongs to its maker or was never improved by a teammate', () => {
    expect(used(party([], [enchanted]), 'char-zara', { statUsed: 'magic' })).toEqual([]);
    expect(used(party([], [enchanted]), 'char-pip', { statUsed: 'might' })).toEqual([]);
    expect(used(party([enchanted], []), 'char-pip', { statUsed: 'might' })).toEqual([]);
    expect(used(party([], [sword]), 'char-zara', { statUsed: 'might' })).toEqual([]);
  });
});

describe('clearMakers', () => {
  it('clears only the settled items', () => {
    const other = { ...enchanted, id: 'other' };
    const [, zara] = clearMakers(party([], [enchanted, other]), [enchanted]);
    expect(zara.inventory.map(item => item.makerCharacterId)).toEqual([undefined, 'char-pip']);
  });
});

describe('unpaidMakerIds', () => {
  const encounter: EncounterState = { id: 'enc-1', name: 'Ambush', status: 'active', enemies: [], areas: [], round: 1 };

  it('pays each maker once, and not again in the same encounter', () => {
    const items = [enchanted, { ...enchanted, id: 'other' }];
    expect(unpaidMakerIds(items, encounter)).toEqual(['char-pip']);
    expect(unpaidMakerIds(items, { ...encounter, supportXpPaidHeroIds: ['char-pip'] })).toEqual([]);
  });
});
