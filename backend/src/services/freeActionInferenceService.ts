import type { Character, ChoiceFlavor, InventoryItem, SessionState } from '../types.js';
import { searchable, containsSearchable } from '../lib/textUtils.js';

export const COMBO_HELPER_BONUS = 2;
export const CHOICE_ITEM_BONUS = 2;
export const CHARACTER_EDGE_BONUS = 2;

const FREE_ACTION_MAX_INFERRED_BONUSES = 2;
const SOCIAL_ACTION_RE = /\b(charm|convince|persuade|deceive|trick|lie|bluff|negotiate|bargain|barter|haggle|intimidate|threaten|appeal|plead|comfort|reassure|taunt|distract|perform|sing|talk|speak|ask|question|interrogate|befriend|heal|healing|restore|restoring|mend|mending|soothe|soothing|aid|help|support|rally|encourage|teleport|teleporting|transport|transporting|relocate|relocating|evacuate|evacuating|portal|gateway|waygate)\b/i;
const SPOTLIGHT_ACTION_RE = /\b(signature|instinct|training|heritage|background|memory|quirk|talent|specialty|speciality|faith|divine|holy|sneak|stealth|shadow|arcane|spell|rage|brute|protect|shield)\b/i;

export type InferredFreeActionBonuses = {
  helperCharacter?: Character;
  choiceItemOwner?: Character;
  choiceItem?: InventoryItem;
  characterEdge?: { label: string; bonus: number; reason: string; flavor: Extract<ChoiceFlavor, 'social' | 'spotlight'> };
};

export type FreeActionBonusPreview = {
  helperBonus?: number;
  helperCharacterName?: string;
  choiceItemBonus?: number;
  choiceItemName?: string;
  choiceItemOwnerName?: string;
  characterBonus?: number;
  characterBonusLabel?: string;
  characterBonusReason?: string;
  flavor?: Extract<ChoiceFlavor, 'social' | 'spotlight'>;
};

const firstName = (name: string): string => name.split(/\s+/)[0] ?? name;

const actionReferencesCharacter = (normalizedAction: string, character: Character): boolean =>
  containsSearchable(normalizedAction, character.name) ||
  containsSearchable(normalizedAction, firstName(character.name));

const actionReferencesItem = (normalizedAction: string, item: InventoryItem): boolean =>
  containsSearchable(normalizedAction, item.name) ||
  item.name.split(/\s+/).some(part => containsSearchable(normalizedAction, part));

// What in the action puts the hero in the spotlight, or null when nothing does.
const spotlightReason = (normalizedAction: string, character: Character): string | null => {
  if (containsSearchable(normalizedAction, character.class)) {
    return 'uses the hero\'s class';
  }
  if (containsSearchable(normalizedAction, character.species)) {
    return 'uses the hero\'s species';
  }
  const quirkWords = searchable(character.quirk)
    .split(' ')
    .filter(word => word.length >= 5);
  const historyWords = searchable(character.history)
    .split(' ')
    .filter(word => word.length >= 6);
  if (quirkWords.some(word => normalizedAction.includes(word))) {
    return 'uses the hero\'s quirk';
  }
  if (historyWords.some(word => normalizedAction.includes(word))) {
    return 'uses the hero\'s history';
  }
  const move = SPOTLIGHT_ACTION_RE.exec(normalizedAction)?.[0];
  return move ? `a signature move, "${move}"` : null;
};

export const inferFreeActionBonuses = (
  action: string,
  character: Character,
  session: SessionState,
): InferredFreeActionBonuses => {
  const normalizedAction = searchable(action);
  let inferredCount = 0;
  const result: InferredFreeActionBonuses = {};

  const helperCharacter = session.party.find(c =>
    c.id !== character.id &&
    c.status === 'active' &&
    actionReferencesCharacter(normalizedAction, c)
  );
  if (helperCharacter) {
    result.helperCharacter = helperCharacter;
    inferredCount++;
  }

  const itemMatch = session.party
    .filter(c => c.status === 'active')
    .flatMap(owner => owner.inventory.map(item => ({ owner, item })))
    .find(({ item }) => actionReferencesItem(normalizedAction, item));
  if (itemMatch && inferredCount < FREE_ACTION_MAX_INFERRED_BONUSES) {
    result.choiceItemOwner = itemMatch.owner;
    result.choiceItem = itemMatch.item;
    inferredCount++;
  }

  if (inferredCount < FREE_ACTION_MAX_INFERRED_BONUSES) {
    const socialMove = SOCIAL_ACTION_RE.exec(normalizedAction)?.[0];
    const spotlight = socialMove ? null : spotlightReason(normalizedAction, character);
    if (socialMove) {
      result.characterEdge = { label: 'social edge', bonus: CHARACTER_EDGE_BONUS, reason: `a social move, "${socialMove}"`, flavor: 'social' };
    } else if (spotlight) {
      result.characterEdge = { label: 'spotlight', bonus: CHARACTER_EDGE_BONUS, reason: spotlight, flavor: 'spotlight' };
    }
  }

  return result;
};

export const toFreeActionBonusPreview = (bonuses: InferredFreeActionBonuses): FreeActionBonusPreview => ({
  ...(bonuses.helperCharacter && {
    helperBonus: COMBO_HELPER_BONUS,
    helperCharacterName: bonuses.helperCharacter.name,
  }),
  ...(bonuses.choiceItem && bonuses.choiceItemOwner && {
    choiceItemBonus: CHOICE_ITEM_BONUS,
    choiceItemName: bonuses.choiceItem.name,
    choiceItemOwnerName: bonuses.choiceItemOwner.name,
  }),
  ...(bonuses.characterEdge && {
    characterBonus: bonuses.characterEdge.bonus,
    characterBonusLabel: bonuses.characterEdge.label,
    characterBonusReason: bonuses.characterEdge.reason,
    flavor: bonuses.characterEdge.flavor,
  }),
});
