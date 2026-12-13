import { clampTraitEffect, MIN_HERO_LEVEL } from '@dnd-fam-ftw/shared';
import type { ActionAttempt, Character, CharacterBuff, HeroTraitEffect, InventoryItem, SupportTraitKind } from '../types.js';

// Support traits (#38): a hero's support effect adds to what their own successful action
// already does for the party. A single-ally effect helps one teammate; a team effect helps
// everyone the action reaches, with the lower team cap. Amounts are capped by the trait's
// level when traits are read (clampTraitEffect), and the engine's own caps on healing,
// buffs and items still apply afterwards. Nothing here touches the roll.

type SupportEffect = Extract<HeroTraitEffect, { kind: 'support' }>;
type HealEntry = { characterName: string; hp: number };
type BuffEntry = { characterName: string } & Omit<CharacterBuff, 'id'>;
type ItemUpdate = Partial<InventoryItem> & { characterName?: string; itemName?: string };

const normalize = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

// Re-capped by the trait's level here too, so a trait that skipped the reader still stays
// within its cap: team effects lower than single-ally ones.
const supportEffects = (hero: Character | undefined, support: SupportTraitKind): SupportEffect[] =>
  (hero?.traits ?? []).flatMap(trait => {
    const effect = trait.effect ? clampTraitEffect(trait.effect, trait.level ?? MIN_HERO_LEVEL) : undefined;
    return effect?.kind === 'support' && effect.support === support ? [effect] : [];
  });

// The best amount of one target kind. Traits of the same kind don't stack.
const best = (effects: SupportEffect[], target?: SupportEffect['target']): number =>
  effects.reduce((max, effect) => (target === undefined || effect.target === target ? Math.max(max, effect.amount) : max), 0);

// What each entry gets: a team effect reaches every entry, a single-ally effect only the
// first teammate (never the acting hero). Without a support effect, nothing.
const perEntryBonus = (names: string[], actorName: string, effects: SupportEffect[]): number[] => {
  const team = best(effects, 'team');
  const ally = best(effects, 'ally');
  const allyIndex = names.findIndex(name => normalize(name) !== normalize(actorName));
  return names.map((_, i) => Math.max(team, i === allyIndex ? ally : 0));
};

const findCharacter = (party: Character[], name: string): Character | undefined =>
  party.find(c => normalize(c.name) === normalize(name));

const raiseHeals = (heals: HealEntry[], bonuses: number[]): HealEntry[] =>
  heals.map((heal, i) => (bonuses[i] > 0 ? { ...heal, hp: heal.hp + bonuses[i] } : heal));

// A stronger buff: its biggest stat bonus grows, or a buff without one lasts longer.
// The engine still caps a buff at +2 per stat and 3 turns or uses.
const raiseBuff = (buff: BuffEntry, bonus: number): BuffEntry => {
  const stats = Object.entries(buff.statBonuses ?? {}).filter(([, value]) => typeof value === 'number' && value > 0) as Array<[keyof NonNullable<CharacterBuff['statBonuses']>, number]>;
  if (stats.length > 0) {
    const [stat, value] = stats.sort(([, a], [, b]) => b - a)[0];
    return { ...buff, statBonuses: { ...buff.statBonuses, [stat]: value + bonus } };
  }
  if (typeof buff.remainingUses === 'number') {
    return { ...buff, remainingUses: buff.remainingUses + bonus };
  }
  return { ...buff, remainingTurns: (buff.remainingTurns ?? 2) + bonus };
};

// A better item: more healing if it heals, more charges if it has charges, else a bigger
// stat bonus. The engine still caps healing at 10, charges at 9 and stat bonuses at 3.
const raiseItem = (update: ItemUpdate, item: InventoryItem | undefined, bonus: number): ItemUpdate => {
  const healValue = update.healValue ?? item?.healValue;
  if (typeof healValue === 'number' && healValue > 0) {
    return { ...update, healValue: healValue + bonus };
  }
  const charges = update.charges ?? item?.charges;
  if (typeof charges === 'number') {
    return { ...update, charges: charges + bonus };
  }
  const stats = Object.entries(update.statBonuses ?? {}).filter(([, value]) => typeof value === 'number' && value > 0) as Array<['might' | 'magic' | 'mischief', number]>;
  if (stats.length > 0) {
    const [stat, value] = stats.sort(([, a], [, b]) => b - a)[0];
    return { ...update, statBonuses: { ...update.statBonuses, [stat]: value + bonus } };
  }
  return update;
};

export type SupportTraitAdjustments = {
  heals?: HealEntry[];
  buffAdds?: BuffEntry[];
  inventoryUpdate?: ItemUpdate;
  // Extra damage to the targeted enemy from a combo helper's trait, on a successful attack.
  comboDamage: number;
};

// Reads the turn's proposal and returns adjusted copies; the proposal itself is never
// changed. Only a successful rolled action counts.
export const supportTraitAdjustments = (
  party: Character[],
  actor: Character,
  attempt: ActionAttempt,
  proposal: Record<string, unknown> | undefined,
): SupportTraitAdjustments => {
  const { success, statUsed, helperBonus, helperCharacterName } = attempt.actionResult;
  if (!success || statUsed === 'none' || !proposal) {
    return { comboDamage: 0 };
  }
  const result: SupportTraitAdjustments = { comboDamage: 0 };

  // Combo: the helper's combo trait adds healing to a healing combo, otherwise damage.
  const helper = helperBonus && helperCharacterName ? findCharacter(party, helperCharacterName) : undefined;
  const combo = helper && normalize(helper.name) !== normalize(actor.name) ? supportEffects(helper, 'combo') : [];

  const heals = Array.isArray(proposal.suggestedHeal) ? proposal.suggestedHeal as HealEntry[] : [];
  if (heals.length > 0) {
    const names = heals.map(h => h.characterName);
    const own = perEntryBonus(names, actor.name, supportEffects(actor, 'heal'));
    const fromCombo = perEntryBonus(names, actor.name, combo);
    const bonuses = own.map((bonus, i) => bonus + fromCombo[i]);
    if (bonuses.some(b => b > 0)) {
      result.heals = raiseHeals(heals, bonuses);
    }
  } else {
    result.comboDamage = best(combo);
  }

  const buffs = Array.isArray(proposal.suggestedBuffAdd) ? proposal.suggestedBuffAdd as BuffEntry[] : [];
  const helpful = buffs.filter(b => b.kind !== 'curse' && !!findCharacter(party, b.characterName));
  const buffEffects = supportEffects(actor, 'buff');
  if (helpful.length > 0 && buffEffects.length > 0) {
    const bonuses = perEntryBonus(helpful.map(b => b.characterName), actor.name, buffEffects);
    result.buffAdds = buffs.map(buff => {
      const i = helpful.indexOf(buff);
      return i >= 0 && bonuses[i] > 0 ? raiseBuff(buff, bonuses[i]) : buff;
    });
  }

  // Item boost: improving an item a teammate carries. One item, so both targets give their amount.
  const update = proposal.suggestedInventoryUpdate as ItemUpdate | null | undefined;
  const itemBonus = best(supportEffects(actor, 'item'));
  if (update && typeof update === 'object' && update.characterName && update.itemName && itemBonus > 0) {
    const owner = findCharacter(party, update.characterName);
    if (owner && normalize(owner.name) !== normalize(actor.name)) {
      const wanted = update.itemName.toLowerCase();
      const item = owner.inventory.find(i => i.name.toLowerCase().includes(wanted) || wanted.includes(i.name.toLowerCase()));
      result.inventoryUpdate = raiseItem(update, item, itemBonus);
    }
  }
  return result;
};
