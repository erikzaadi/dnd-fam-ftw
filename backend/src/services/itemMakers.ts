import type { ActionAttempt, Character, EncounterState, InventoryItem } from '../types.js';

// Items a hero crafted, or improved for a teammate (#65, #66). The engine stores that hero
// on the item (makerCharacterId); its first use by another hero in a fight settles their
// support XP.

// What the acting hero used this turn that another hero crafted or improved: the item of an item-use
// turn, or on a roll, gear whose stat bonus counted or that the action marked. `party` is
// the party before the turn, so a consumed item is still there.
export const usedMakerItems = (
  party: Character[],
  actingCharId: string,
  attempt: ActionAttempt,
  usedItemId?: string,
): InventoryItem[] => {
  const actor = party.find(hero => hero.id === actingCharId);
  const { statUsed, choiceItemName, choiceItemOwnerName } = attempt.actionResult;
  return (actor?.inventory ?? []).filter(item => {
    if (!item.makerCharacterId || item.makerCharacterId === actingCharId) {
      return false;
    }
    const countedInRoll = statUsed !== 'none' && (item.statBonuses?.[statUsed] ?? 0) > 0;
    const marked = choiceItemOwnerName === actor?.name && choiceItemName === item.name;
    return item.id === usedItemId || countedInRoll || marked;
  });
};

// A settled item never pays its maker again.
export const clearMakers = (party: Character[], items: InventoryItem[]): Character[] => {
  const settled = new Set(items.map(item => item.id));
  return items.length === 0 ? party : party.map(hero => ({
    ...hero,
    inventory: hero.inventory.map(item => settled.has(item.id) ? { ...item, makerCharacterId: undefined } : item),
  }));
};

// The makers who earn the support award: each once, and only if not yet paid in this encounter.
export const unpaidMakerIds = (items: InventoryItem[], encounter: EncounterState | undefined): string[] =>
  [...new Set(items.flatMap(item => item.makerCharacterId ?? []))]
    .filter(id => !encounter?.supportXpPaidHeroIds?.includes(id));
