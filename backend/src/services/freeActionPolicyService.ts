import type { ActionAttempt, Character, Difficulty, SessionState, TurnResult } from '../types.js';
import { searchable, containsSearchable, intentTextOf } from '../lib/textUtils.js';
import { partyHealOf } from '../lib/healingTarget.js';
import { SUPPORT_INTENTS } from '../lib/actionIntents.js';

const ENCHANT_ACTION_RE = /\b(enchant|enchanting|bless|blessing|empower|empowering|infuse|infusing|imbue|imbuing|charge|charging|strengthen|strengthening|upgrade|upgrading)\b/i;
const PARTY_WIDE_RE = /\b(party|everyone|everybody|all|whole group|the group|the team|teammates|friends|allies|share|shared|together|feast|meal)\b/i;
const BLESS_AID_ACTION_RE = /\b(bless|blessing|aid|assist|inspire|encourage|embolden|bolster|invigorate|uplift|fortify|courage|rally|hymn|melody|song|tune|chant|shield|ward|channel|weave|strengthen|empower|boost|pray|prayer|invoke|invocation|petition|beseech|consecrate|dedicate|devotion|exalt|sanctify)\b/i;
// Who a support action helps, when it names no single hero: the whole party. A rally is
// for the party by its nature.
const SUPPORT_GROUP_RE = /\b(party|everyone|everybody|whole group|the group|the team|my team|our team|teammates|companions|friends|allies|all of us|rally|rallies|rallying)\b/i;
const BLESS_RE = /\b(bless|blessing)\b/i;
const AID_RE = /\b(aid|assist)\b/i;
const SIMPLE_PATH_ACTION_RE = /\b(follow|take|walk|go|move|head|continue|proceed)\b.*\b(path|paths|trail|route|road|track|tracks|passage|tunnel|corridor|hallway)\b/i;

function actionReferencesItem(action: string, itemName: string): boolean {
  const normalizedName = searchable(itemName);
  if (containsSearchable(action, normalizedName)) {
    return true;
  }

  return normalizedName
    .split(' ')
    .filter(part => part.length > 2)
    .some(part => action.includes(part));
}

export function inferActionIntent(action: string, session: SessionState): string | undefined {
  if (ENCHANT_ACTION_RE.test(action) && findEnchantmentTarget(action, session)) {
    return 'improve_item';
  }
  if (!BLESS_AID_ACTION_RE.test(action)) {
    return undefined;
  }
  if (SUPPORT_GROUP_RE.test(action)) {
    return 'party_boost';
  }
  const target = findSupportTarget(action, session);
  if (target) {
    return AID_RE.test(action) ? 'aid_character' : 'bless_character';
  }
  // "Summon a demon to aid with the coffer", "channel the ember into the stair": a
  // support word alone, with no ally or party it is for, helps no one.
  return undefined;
}

// A typed action is support only when it reads as support (bless, aid, rally, song...)
// and names who it helps: an active ally, or the party.
function isTypedSupportAction(action: string, session: SessionState): boolean {
  return BLESS_AID_ACTION_RE.test(action) && (SUPPORT_GROUP_RE.test(action) || !!findSupportTarget(action, session));
}

// A typed action's base target follows the adventure's difficulty. The preview model may
// move it for the situation, but only within this many points either way.
const FREE_ACTION_BASE_TARGET: Record<Difficulty, number> = { easy: 8, normal: 12, hard: 16 };
export const FREE_ACTION_TARGET_BAND = 4;

const isDifficulty = (value: string | undefined): value is Difficulty =>
  value === 'easy' || value === 'normal' || value === 'hard';

export const freeActionBaseTarget = (adventureDifficulty?: string): number =>
  FREE_ACTION_BASE_TARGET[isDifficulty(adventureDifficulty) ? adventureDifficulty : 'normal'];

// The label that matches a target: the nearest of easy 8, normal 12 and hard 16.
const difficultyForTarget = (target: number): Difficulty => {
  if (target <= 10) {
    return 'easy';
  }
  return target >= 14 ? 'hard' : 'normal';
};

export function getFreeActionDifficulty(
  action: string,
  session: SessionState,
  proposedTarget?: number,
): { difficulty: Difficulty; difficultyValue?: number } {
  if (SIMPLE_PATH_ACTION_RE.test(action)) {
    return { difficulty: 'easy', difficultyValue: 7 };
  }

  if (partyHealOf(action, session)) {
    return { difficulty: 'easy', difficultyValue: 8 };
  }

  const base = freeActionBaseTarget(session.difficulty);
  const target = proposedTarget !== undefined && Number.isFinite(proposedTarget)
    ? Math.max(base - FREE_ACTION_TARGET_BAND, Math.min(base + FREE_ACTION_TARGET_BAND, Math.round(proposedTarget)))
    : base;
  const difficulty = difficultyForTarget(target);
  // A target that is just the label's own number needs no explicit value.
  return target === FREE_ACTION_BASE_TARGET[difficulty] ? { difficulty } : { difficulty, difficultyValue: target };
}

// The heroes a heal can reach: the ones it names, else the whole party.
const healCandidates = (heal: { heroes: Character[] }, session: SessionState): Character[] =>
  heal.heroes.length > 0 ? heal.heroes : session.party;

const listNames = (heroes: Character[]): string => heroes.map(hero => hero.name).join(' and ');

export function buildFreeActionWarnings(action: string, session: SessionState): string[] {
  const warnings: string[] = [];

  const heal = partyHealOf(action, session);
  if (heal) {
    const named = heal.heroes.length > 0;
    const hurt = healCandidates(heal, session).filter(c => c.status === 'downed' || c.hp < c.max_hp);
    if (hurt.length > 0) {
      warnings.push(`Healing intent detected. A successful roll will restore ${named ? listNames(hurt) : 'a hurt or downed party member'}.`);
    } else {
      warnings.push(`Healing intent detected, but ${named ? `${listNames(heal.heroes)} ${heal.heroes.length > 1 ? 'are' : 'is'} not` : 'no party member is'} currently hurt.`);
    }
  }

  const enchantmentTarget = findEnchantmentTarget(action, session);
  if (enchantmentTarget) {
    warnings.push(`Enchantment target detected: ${enchantmentTarget.owner.name}'s ${enchantmentTarget.item.name}.`);
  }

  return warnings;
}

export function ensureSuccessfulHealingSuggestion(
  session: SessionState,
  actionAttempt: ActionAttempt,
  turnResult: TurnResult,
): TurnResult {
  const heal = partyHealOf(intentTextOf(actionAttempt), session);
  if (!heal || !actionAttempt.actionResult.success) {
    return turnResult;
  }

  const hasHeal = Array.isArray(turnResult.suggestedHeal) && turnResult.suggestedHeal.length > 0;
  const hasRevive = !!turnResult.suggestedRevive;
  if (hasHeal || hasRevive) {
    return turnResult;
  }

  const everyTarget = heal.heroes.length > 0 || PARTY_WIDE_RE.test(intentTextOf(actionAttempt));
  const candidates = healCandidates(heal, session);
  const activeInjured = candidates.filter(c => c.status === 'active' && c.hp < c.max_hp);
  const downed = candidates.filter(c => c.status === 'downed');
  const impact = actionAttempt.actionResult.impact;
  const healAmount = impact === 'extreme' ? 6 : impact === 'strong' ? 4 : 2;
  const reviveHp = impact === 'extreme' ? 5 : impact === 'strong' ? 4 : 3;

  const suggestedHeal = everyTarget
    ? activeInjured.map(c => ({ characterName: c.name, hp: healAmount }))
    : activeInjured
      .sort((a, b) => (a.hp / a.max_hp) - (b.hp / b.max_hp))
      .slice(0, 1)
      .map(c => ({ characterName: c.name, hp: healAmount }));

  const suggestedRevive = downed.length > 0
    ? { characterName: downed[0].name, hp: reviveHp }
    : null;

  if (suggestedHeal.length === 0 && !suggestedRevive) {
    return turnResult;
  }

  return {
    ...turnResult,
    suggestedHeal: suggestedHeal.length > 0 ? suggestedHeal : turnResult.suggestedHeal,
    suggestedRevive: suggestedRevive ?? turnResult.suggestedRevive,
  };
}

function findEnchantmentTarget(action: string, session: SessionState) {
  if (!ENCHANT_ACTION_RE.test(action)) {
    return null;
  }

  const normalizedAction = searchable(action);
  return session.party
    .flatMap(owner => owner.inventory.map(item => ({ owner, item })))
    .find(({ item }) => actionReferencesItem(normalizedAction, item.name)) ?? null;
}

export function ensureSuccessfulEnchantmentSuggestion(
  session: SessionState,
  actionAttempt: ActionAttempt,
  turnResult: TurnResult,
): TurnResult {
  if (!actionAttempt.actionResult.success || turnResult.suggestedInventoryUpdate) {
    return turnResult;
  }

  const target = findEnchantmentTarget(intentTextOf(actionAttempt), session);
  if (!target) {
    return turnResult;
  }

  const stat = actionAttempt.actionResult.statUsed === 'none' ? 'magic' : actionAttempt.actionResult.statUsed;
  const currentBonuses = target.item.statBonuses ?? {};
  const currentBonus = currentBonuses[stat] ?? 0;
  const nextBonus = Math.min(3, Math.max(currentBonus + 1, 1));
  const existingTags = target.item.tags ?? [];
  const tags = existingTags.includes('Enchanted') ? existingTags : [...existingTags, 'Enchanted'];
  const description = target.item.description.trim()
    ? `${target.item.description.trim()} It hums with a fresh enchantment.`
    : 'It hums with a fresh enchantment.';

  return {
    ...turnResult,
    suggestedInventoryUpdate: {
      characterName: target.owner.name,
      itemName: target.item.name,
      description,
      statBonuses: {
        ...currentBonuses,
        [stat]: nextBonus,
      },
      tags,
      condition: 'Enchanted',
    },
  };
}

function findSupportTarget(action: string, session: SessionState): Character | null {
  if (!BLESS_AID_ACTION_RE.test(action)) {
    return null;
  }
  const normalizedAction = searchable(action);
  return session.party.find(c =>
    c.id !== session.activeCharacterId &&
    c.status !== 'downed' &&
    containsSearchable(normalizedAction, c.name)
  ) ?? null;
}

export function ensureSuccessfulSupportSuggestion(
  session: SessionState,
  actionAttempt: ActionAttempt,
  turnResult: TurnResult,
  actionIntent?: string,
  targetCharacterName?: string,
): TurnResult {
  const hasExistingBuff = Array.isArray(turnResult.suggestedBuffAdd) && turnResult.suggestedBuffAdd.length > 0;
  if (!actionAttempt.actionResult.success || hasExistingBuff || turnResult.suggestedInventoryUpdate) {
    return turnResult;
  }

  const action = intentTextOf(actionAttempt);
  const impact = actionAttempt.actionResult.impact;
  const statUsed = actionAttempt.actionResult.statUsed === 'none' ? 'magic' : actionAttempt.actionResult.statUsed;
  const activeChar = session.party.find(c => c.id === session.activeCharacterId) ?? session.party[0];
  const remainingTurns = impact === 'extreme' ? 3 : 2;

  if (actionIntent === 'bless_character' || actionIntent === 'aid_character') {
    const target = targetCharacterName
      ? session.party.find(c => c.name === targetCharacterName && c.status !== 'downed')
      : findSupportTarget(action, session);
    if (target) {
      const isAid = actionIntent === 'aid_character';
      return {
        ...turnResult,
        suggestedBuffAdd: [{
          characterName: target.name,
          name: isAid ? 'Aided' : 'Blessed',
          kind: 'buff',
          description: `A short-lived ${statUsed} boost from ${activeChar?.name ?? 'an ally'}.`,
          statBonuses: { [statUsed]: 1 },
          remainingTurns: isAid ? undefined : remainingTurns,
          remainingUses: isAid ? 1 : undefined,
          sourceCharacterName: activeChar?.name,
        }],
      };
    }
  }

  if (actionIntent === 'party_boost') {
    const candidates = session.party.filter(c => c.id !== session.activeCharacterId && c.status !== 'downed');
    if (candidates.length > 0) {
      return {
        ...turnResult,
        suggestedBuffAdd: candidates.map(c => ({
          characterName: c.name,
          name: 'Inspired',
          kind: 'buff' as const,
          description: `Inspired by ${activeChar?.name ?? 'an ally'}'s rallying call.`,
          statBonuses: { [statUsed]: 1 },
          remainingTurns,
          sourceCharacterName: activeChar?.name,
        })),
      };
    }
  }

  const supportTarget = findSupportTarget(action, session);
  if (supportTarget) {
    const isAid = AID_RE.test(action);
    const isBlessing = BLESS_RE.test(action);
    return {
      ...turnResult,
      suggestedBuffAdd: [{
        characterName: supportTarget.name,
        name: isBlessing ? 'Blessed' : isAid ? 'Aided' : 'Inspired',
        kind: 'buff',
        description: `A short-lived ${statUsed} boost from ${activeChar?.name ?? 'an ally'}.`,
        statBonuses: { [statUsed]: 1 },
        remainingTurns: isAid ? undefined : remainingTurns,
        remainingUses: isAid ? 1 : undefined,
        sourceCharacterName: activeChar?.name,
      }],
    };
  }

  if (BLESS_AID_ACTION_RE.test(action) && SUPPORT_GROUP_RE.test(action)) {
    const candidates = session.party.filter(c => c.id !== session.activeCharacterId && c.status !== 'downed');
    if (candidates.length > 0) {
      return {
        ...turnResult,
        suggestedBuffAdd: candidates.map(c => ({
          characterName: c.name,
          name: 'Inspired',
          kind: 'buff' as const,
          description: `Inspired by ${activeChar?.name ?? 'an ally'}'s rallying call.`,
          statBonuses: { [statUsed]: 1 },
          remainingTurns,
          sourceCharacterName: activeChar?.name,
        })),
      };
    }
  }

  return turnResult;
}

// Support and healing attempts never punish the acting hero with HP damage on
// failure - the DM prompts promise this, but the agent that owns
// suggestedDamage only runs during encounters, so enforce it deterministically.
export function isNoFailureDamageAction(action: string, session: SessionState, actionIntent?: string): boolean {
  return (!!actionIntent && SUPPORT_INTENTS.has(actionIntent)) || !!partyHealOf(action, session);
}

// What the turn pipeline decides about an action before generation, once: the early
// HP preview and the policies after generation both read this, so they cannot disagree.
export type TurnDecision = {
  intent?: string;
  targetCharName?: string;
  noFailureDamage: boolean;
};

export const decideTurn = (actionText: string, session: SessionState, intent: string | undefined, targetCharName: string | undefined): TurnDecision => ({
  ...(intent !== undefined && { intent }),
  ...(targetCharName !== undefined && { targetCharName }),
  noFailureDamage: isNoFailureDamageAction(actionText, session, intent),
});

export function suppressFailedSupportDamage(
  actionAttempt: ActionAttempt,
  turnResult: TurnResult,
  noFailureDamage: boolean,
): TurnResult {
  if (actionAttempt.actionResult.success || !noFailureDamage) {
    return turnResult;
  }
  if (turnResult.suggestedDamage === 0) {
    return turnResult;
  }
  return { ...turnResult, suggestedDamage: 0 };
}

// The recovery agent runs whenever anyone carries a buff, and then tends to hand out
// new ones on unrelated actions (an arcane blast that "inspires" the party). A buff is
// earned only by a support intent, a successful healing action, or a successful action
// that reads as support (bless, aid, rally, song, shield...) and names the ally or the
// party it helps. Curses come from the story's threats and are left alone.
export function dropUnearnedBuffAdds(
  session: SessionState,
  actionAttempt: ActionAttempt,
  turnResult: TurnResult,
  actionIntent?: string,
): TurnResult {
  if (!Array.isArray(turnResult.suggestedBuffAdd) || turnResult.suggestedBuffAdd.length === 0) {
    return turnResult;
  }
  if (actionIntent && SUPPORT_INTENTS.has(actionIntent)) {
    return turnResult;
  }
  const action = intentTextOf(actionAttempt);
  if (actionAttempt.actionResult.success && (isTypedSupportAction(action, session) || partyHealOf(action, session))) {
    return turnResult;
  }
  const kept = turnResult.suggestedBuffAdd.filter(effect => effect.kind === 'curse');
  if (kept.length === turnResult.suggestedBuffAdd.length) {
    return turnResult;
  }
  return { ...turnResult, suggestedBuffAdd: kept.length > 0 ? kept : null };
}

// The recovery agent sometimes grants a buff the target already carries on an
// unrelated action, silently refreshing its duration. Deliberate support
// actions are allowed to refresh; everything else is dropped.
export function dropRedundantBuffAdds(
  session: SessionState,
  turnResult: TurnResult,
  actionIntent?: string,
): TurnResult {
  if (!Array.isArray(turnResult.suggestedBuffAdd) || turnResult.suggestedBuffAdd.length === 0) {
    return turnResult;
  }
  if (actionIntent && SUPPORT_INTENTS.has(actionIntent)) {
    return turnResult;
  }
  const kept = turnResult.suggestedBuffAdd.filter(buff => {
    const target = session.party.find(c => c.name === buff.characterName);
    return !target?.buffs?.some(active => active.name.trim().toLowerCase() === buff.name.trim().toLowerCase());
  });
  if (kept.length === turnResult.suggestedBuffAdd.length) {
    return turnResult;
  }
  return { ...turnResult, suggestedBuffAdd: kept.length > 0 ? kept : null };
}

// Where a party rally counts: the fight while one is on, otherwise the scene.
export const partyRallyScope = (session: SessionState): string =>
  session.encounterState?.status === 'active' ? `encounter:${session.encounterState.id}` : `scene:${session.sceneId}`;

// A party rally (the party_boost intent, or buffs for two or more other heroes) grants
// buffs at most once per scene, or per fight while one is on. A later rally there still
// rolls but grants nothing new; a rally that does grant marks the turn with its scope,
// which the turn's chapter progress keeps (AdventureArcState.partyRallyScope).
export function limitPartyRally(
  session: SessionState,
  turnResult: TurnResult,
  actionIntent?: string,
): TurnResult {
  const adds = Array.isArray(turnResult.suggestedBuffAdd) ? turnResult.suggestedBuffAdd : [];
  const actor = session.party.find(c => c.id === session.activeCharacterId);
  const othersBuffed = new Set(adds
    .filter(effect => effect.kind !== 'curse' && effect.characterName !== actor?.name)
    .map(effect => effect.characterName));
  const isRally = othersBuffed.size > 0 && (actionIntent === 'party_boost' || othersBuffed.size >= 2);
  if (!isRally) {
    return turnResult;
  }
  const scope = partyRallyScope(session);
  if (session.adventure?.partyRallyScope !== scope) {
    return { ...turnResult, partyRallyScope: scope };
  }
  const kept = adds.filter(effect => effect.kind === 'curse' || effect.characterName === actor?.name);
  return { ...turnResult, suggestedBuffAdd: kept.length > 0 ? kept : null };
}
