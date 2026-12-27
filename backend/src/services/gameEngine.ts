import { Character, SessionState, ActionAttempt, InventoryItem, Choice, type CharacterBuff, type Stat, type Difficulty, type TensionLevel, type TurnResult, type TraitSchool, type EncounterState } from '../types.js';
import { parseTraitSchool, partyDifficultyOffset, schoolDamageBonus, schoolProtection } from '@dnd-fam-ftw/shared';
import { createId } from '../lib/ids.js';
import { CRAFT_ACTION_RE, HAZARD_ACTION_RE, intentTextOf } from '../lib/textUtils.js';
import { handleEncounterStart, applyEncounterUpdate, isAttackAction, isEncounterPaused, targetedActiveEnemy, computeImpactDamage, computeEnemyDamage, inferOrganicEncounterStart, inferSeededEncounterStart, isLockedEncounterSeed, resolveEncounterSeed } from './encounterService.js';
import { availableEncounterSeeds } from '../lib/encounterSeeds.js';
import { supportTraitAdjustments } from './supportTraits.js';
import type { EncounterStartProposal, EncounterUpdateProposal } from '../providers/ai/narration/narrationSchemas.js';

// What a turn proposes before engine validation: narration/choices plus suggested
// state changes. Structurally a TurnResult; scene changes are optional extras.
export type TurnProposal = Partial<TurnResult> & { newScene?: string; newSceneId?: string };

export class GameEngine {
  private static DIFFICULTIES = {
    easy: 8,
    normal: 12,
    hard: 16
  };

  private static DAMAGE_BY_DIFFICULTY = {
    easy: 1,
    normal: 2,
    hard: 3,
    none: 0
  };

  // Damage to the acting hero on a failed roll. In an active fight: the agent's amount,
  // else by the action's own difficulty, plus 1 for a strong failure and 2 for an extreme
  // one. Outside a fight a failure costs nothing, except 1 HP for a real hazard (named in
  // the action, or damage the agent proposed) or a hard roll failed badly.
  private static failureDamage(state: SessionState, attempt: ActionAttempt, aiDamage: number | null): number {
    const result = attempt.actionResult;
    if (state.encounterState?.status !== 'active') {
      if (aiDamage !== null) {
        return Math.min(1, aiDamage);
      }
      const failedBadly = result.difficulty === 'hard' && (result.impact === 'strong' || result.impact === 'extreme');
      return failedBadly || HAZARD_ACTION_RE.test(intentTextOf(attempt)) ? 1 : 0;
    }
    if (aiDamage !== null) {
      return aiDamage;
    }
    const base = this.DAMAGE_BY_DIFFICULTY[result.difficulty ?? 'normal'] ?? 2;
    return base + (result.impact === 'strong' ? 1 : result.impact === 'extreme' ? 2 : 0);
  }

  private static normalize(s: string): string {
    return s.toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  private static cleanItemName(name: string): string {
    return name.split('').filter(c => c.charCodeAt(0) > 31 && c.charCodeAt(0) !== 127).join('').trim();
  }

  private static normalizeItemName(name: string): string {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^(a|an|the)\s+/, '')
      .replace(/\s+/g, '');
  }

  private static partyHasItem(party: Character[], itemName: string): boolean {
    const normalizedNewName = this.normalizeItemName(itemName);
    return !!normalizedNewName && party.some(character =>
      character.inventory.some(item => this.normalizeItemName(item.name) === normalizedNewName)
    );
  }

  private static appendLootNarration(aiSuggestedChanges: Record<string, unknown>, characterName: string, itemName: string): void {
    if (typeof aiSuggestedChanges.narration !== 'string') {
      return;
    }
    const normalizedNarration = this.normalizeItemName(aiSuggestedChanges.narration);
    const normalizedItem = this.normalizeItemName(itemName);
    if (normalizedItem && normalizedNarration.includes(normalizedItem)) {
      return;
    }
    aiSuggestedChanges.narration = `${aiSuggestedChanges.narration} ${characterName} claims ${itemName} from the aftermath.`;
  }

  private static shouldGrantOrganicEncounterLoot(state: SessionState, encounter: NonNullable<SessionState['encounterState']>): boolean {
    if (state.gameMode === 'zug-ma-geddon') {
      return false;
    }
    const resolvedEnemies = encounter.enemies.filter(enemy => enemy.status !== 'active');
    const meaningfulVictory = resolvedEnemies.some(enemy => enemy.role !== 'minion' || enemy.maxHp > 2);
    if (!meaningfulVictory) {
      return false;
    }
    if (state.difficulty === 'easy' || state.difficulty === 'normal') {
      return true;
    }
    return resolvedEnemies.some(enemy =>
      enemy.role === 'elite' ||
      enemy.role === 'boss' ||
      enemy.maxHp >= 8 ||
      !!encounter.objective
    );
  }

  private static organicEncounterLootName(encounter: NonNullable<SessionState['encounterState']>): string {
    const TROPHY_NAMES = [
      'Battle Relic', 'Victory Shard', "Champion's Charm", 'Triumph Gem',
      'Valor Crystal', 'Hero\'s Emblem', 'Glory Stone', 'Combat Sigil',
      'Conquest Trophy', 'Warrior\'s Token', 'Might Remnant', 'Power Fragment',
    ];
    const seed = encounter.name + (encounter.lastResolvedEnemyName ?? '');
    const hash = seed.split('').reduce((acc, c) => (acc * 31 + c.charCodeAt(0)) & 0xffff, 0);
    return TROPHY_NAMES[hash % TROPHY_NAMES.length];
  }

  private static isNonOffensiveEncounterAction(encounter: EncounterState, actionAttempt: ActionAttempt, aiSuggestedChanges?: Record<string, unknown>): boolean {
    const text = intentTextOf(actionAttempt);
    const hasHealing = Array.isArray(aiSuggestedChanges?.suggestedHeal) && aiSuggestedChanges.suggestedHeal.length > 0;
    const hasRevive = !!aiSuggestedChanges?.suggestedRevive;
    // An attack stays an attack even when it mentions a shield, protecting or helping, or
    // when another agent adds a buff or item change (a chipped sword). Only an explicit
    // heal or revive of a hero ("throw a potion to Mia") outranks the combat verb.
    if (isAttackAction(encounter, text)) {
      return hasHealing || hasRevive;
    }
    if (/(?<![\w-])(?:heal(?:ing)?-\w|(heal|healing|mend|restore|revive|prayer|bless|aid|help|support|bolster|rally|inspire|encourage|protect|shield|recover|rest|stabilize)(?![\w-]))/i.test(text)) {
      return true;
    }
    const hasItemUpdate = !!aiSuggestedChanges?.suggestedInventoryUpdate;
    const hasBuff = Array.isArray(aiSuggestedChanges?.suggestedBuffAdd) && aiSuggestedChanges.suggestedBuffAdd.length > 0;
    return hasHealing || hasRevive || hasBuff || hasItemUpdate;
  }

  // The narrator chose this hit's damage, weak points included, so the trait bonus is
  // added on top: once, to the targeted enemy's entry (or the first), and scaled by a
  // resistance of the action's stat or school.
  private static withTraitBonusOnAiDamage(
    encounter: NonNullable<SessionState['encounterState']>,
    update: EncounterUpdateProposal,
    actionAttempt: ActionAttempt,
    traitBonus: number,
  ): EncounterUpdateProposal {
    const entries = update.enemyDamage ?? [];
    const target = targetedActiveEnemy(encounter, intentTextOf(actionAttempt));
    const entry = (target && entries.find(e => e.enemyId === target.id || (e.enemyName && this.normalize(e.enemyName) === this.normalize(target.name))))
      ?? entries[0];
    if (!entry) {
      return update;
    }
    const enemy = encounter.enemies.find(e => e.id === entry.enemyId || (entry.enemyName && this.normalize(e.name) === this.normalize(entry.enemyName)));
    const { statUsed, school } = actionAttempt.actionResult;
    const resistance = enemy?.resistances?.find(r => r.stat === statUsed || (school !== undefined && r.school === school));
    const bonus = resistance ? Math.round(traitBonus * resistance.damageMultiplier) : traitBonus;
    // A copy: the proposal belongs to the caller and stays as the agent proposed it.
    return { ...update, enemyDamage: entries.map(e => e === entry ? { ...e, amount: e.amount + Math.max(0, bonus) } : e) };
  }

  private static editDistance(a: string, b: string): number {
    const m = a.length, n = b.length;
    const dp: number[][] = Array.from({ length: m + 1 }, (_, i) =>
      Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
    );
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        dp[i][j] = a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
      }
    }
    return dp[m][n];
  }

  private static capItemStatBonuses(statBonuses: InventoryItem['statBonuses']): InventoryItem['statBonuses'] {
    if (!statBonuses) {
      return undefined;
    }
    const capped: InventoryItem['statBonuses'] = {};
    for (const stat of ['might', 'magic', 'mischief'] as const) {
      const value = statBonuses[stat];
      if (typeof value === 'number' && value > 0) {
        capped[stat] = Math.min(3, Math.max(0, Math.round(value)));
      }
    }
    return Object.keys(capped).length > 0 ? capped : undefined;
  }

  private static totalStatBonus(statBonuses: InventoryItem['statBonuses']): number {
    return Object.values(statBonuses ?? {}).reduce((sum, value) => sum + (value ?? 0), 0);
  }

  private static capEffectStatBonuses(statBonuses: CharacterBuff['statBonuses']): CharacterBuff['statBonuses'] {
    if (!statBonuses) {
      return undefined;
    }
    const capped: CharacterBuff['statBonuses'] = {};
    for (const stat of ['might', 'magic', 'mischief'] as const) {
      const value = statBonuses[stat];
      if (typeof value === 'number' && value !== 0) {
        capped[stat] = Math.min(2, Math.max(-2, Math.round(value)));
      }
    }
    return Object.keys(capped).length > 0 ? capped : undefined;
  }

  public static buildBuffBonus(character: Character, statName: Stat): { bonus: number; label?: string } {
    const buffEntries = (character.buffs ?? [])
      .map(buff => ({ buff, bonus: buff.statBonuses?.[statName] ?? 0 }))
      .filter(entry => entry.bonus !== 0);
    const rawBonus = buffEntries.reduce((sum, entry) => sum + entry.bonus, 0);
    const bonus = Math.min(3, Math.max(-3, rawBonus));
    if (bonus === 0) {
      return { bonus: 0 };
    }
    const positiveCount = buffEntries.filter(entry => entry.bonus > 0).length;
    const negativeCount = buffEntries.filter(entry => entry.bonus < 0).length;
    const fallbackLabel = positiveCount > 0 && negativeCount > 0
      ? 'effects'
      : positiveCount > 0
        ? 'buffs'
        : 'curses';
    return {
      bonus,
      label: buffEntries.length === 1 ? buffEntries[0].buff.name : fallbackLabel,
    };
  }

  private static cleanBuff(rawBuff: Omit<CharacterBuff, 'id'>): Omit<CharacterBuff, 'id'> | null {
    const name = typeof rawBuff.name === 'string' ? rawBuff.name.trim() : '';
    const description = typeof rawBuff.description === 'string' ? rawBuff.description.trim() : '';
    if (!name || !description) {
      return null;
    }

    const statBonuses = this.capEffectStatBonuses(rawBuff.statBonuses);
    const hasTurns = typeof rawBuff.remainingTurns === 'number';
    const hasUses = typeof rawBuff.remainingUses === 'number';
    const remainingTurns = hasTurns
      ? Math.min(3, Math.max(1, Math.round(rawBuff.remainingTurns!)))
      : undefined;
    const remainingUses = hasUses
      ? Math.min(3, Math.max(1, Math.round(rawBuff.remainingUses!)))
      : undefined;
    const fallbackDuration = !remainingTurns && !remainingUses ? { remainingTurns: 2 } : {};

    return {
      name,
      description,
      ...(rawBuff.kind === 'curse' || rawBuff.kind === 'buff' ? { kind: rawBuff.kind } : {}),
      ...(statBonuses && { statBonuses }),
      ...(remainingTurns && { remainingTurns }),
      ...(remainingUses && { remainingUses }),
      ...fallbackDuration,
      ...(typeof rawBuff.sourceCharacterName === 'string' && rawBuff.sourceCharacterName.trim() && {
        sourceCharacterName: rawBuff.sourceCharacterName.trim(),
      }),
    };
  }

  private static refreshOrAddBuff(character: Character, buff: Omit<CharacterBuff, 'id'>): void {
    character.buffs = character.buffs ?? [];
    const existing = character.buffs.find(active => this.normalize(active.name) === this.normalize(buff.name));
    if (existing) {
      existing.description = buff.description;
      existing.kind = buff.kind;
      existing.statBonuses = buff.statBonuses;
      existing.sourceCharacterName = buff.sourceCharacterName;
      existing.remainingTurns = buff.remainingTurns;
      existing.remainingUses = buff.remainingUses;
      existing.givenByCharacterId = buff.givenByCharacterId;
      existing.givenInEncounterId = buff.givenInEncounterId;
      return;
    }
    character.buffs.push({ id: createId(), ...buff });
  }

  private static decrementUsedBuffs(character: Character, statName: Stat | 'none'): void {
    if (statName === 'none' || !character.buffs?.length) {
      return;
    }
    for (const buff of character.buffs) {
      if ((buff.statBonuses?.[statName] ?? 0) !== 0 && typeof buff.remainingUses === 'number') {
        buff.remainingUses = Math.max(0, buff.remainingUses - 1);
      }
    }
    character.buffs = character.buffs.filter(buff => (buff.remainingUses ?? 1) > 0);
  }

  private static decrementTurnBuffs(character: Character): void {
    if (!character.buffs?.length) {
      return;
    }
    for (const buff of character.buffs) {
      if (typeof buff.remainingTurns === 'number') {
        buff.remainingTurns = Math.max(0, buff.remainingTurns - 1);
      }
    }
    character.buffs = character.buffs.filter(buff => (buff.remainingTurns ?? 1) > 0);
  }

  private static cleanItemTags(tags: unknown): string[] | undefined {
    if (!Array.isArray(tags)) {
      return undefined;
    }
    const cleaned = tags
      .filter((tag): tag is string => typeof tag === 'string')
      .map(tag => tag.trim())
      .filter(Boolean)
      .slice(0, 5);
    return cleaned.length > 0 ? cleaned : undefined;
  }

  // Fuzzy character lookup: exact → normalized contains → class match → closest edit distance
  public static findCharacter(party: Character[], targetName: string): Character | undefined {
    if (!targetName) {
      return undefined;
    }
    const t = this.normalize(targetName);

    const exact = party.find(c => c.name.toLowerCase() === targetName.toLowerCase());
    if (exact) {
      return exact;
    }

    const normalized = party.find(c => {
      const n = this.normalize(c.name);
      return n === t || n.includes(t) || t.includes(n);
    });
    if (normalized) {
      return normalized;
    }

    const byClass = party.find(c => t.includes(this.normalize(c.class)));
    if (byClass) {
      return byClass;
    }

    // Closest edit distance within threshold of 3
    let best: Character | undefined;
    let bestDist = 4;
    for (const c of party) {
      const dist = this.editDistance(t, this.normalize(c.name));
      if (dist < bestDist) {
        bestDist = dist; best = c; 
      }
    }
    return best;
  }

  // Returns the id of the next active (non-downed) character after currentId.
  // Used to tell the AI who will act NEXT so choices are generated for the right character.
  public static getNextActiveCharacter(party: Character[], currentId: string): string {
    const activeIdx = party.findIndex(c => c.id === currentId);
    if (activeIdx === -1 || party.length === 0) {
      return currentId;
    }
    let nextIdx = (activeIdx + 1) % party.length;
    let attempts = 0;
    while (party[nextIdx].status === 'downed' && attempts < party.length) {
      nextIdx = (nextIdx + 1) % party.length;
      attempts++;
    }
    return party[nextIdx].status !== 'downed' ? party[nextIdx].id : currentId;
  }

  public static rollDice(stat: number): { roll: number; total: number } {
    const roll = Math.floor(Math.random() * 20) + 1;
    return { roll, total: roll + stat };
  }

  // The number a roll must meet: the action's own target plus the party-level offset
  // (partyDifficultyOffset, 0 outside long-lived adventures). Bonuses never change it.
  public static difficultyTarget(difficulty: Difficulty, difficultyValue: number | undefined, targetOffset = 0): number {
    return (difficultyValue ?? this.DIFFICULTIES[difficulty] ?? 12) + Math.max(0, targetOffset);
  }

  public static checkSuccess(total: number, difficultyLabel: Difficulty | number): boolean {
    const difficulty = typeof difficultyLabel === 'number'
      ? difficultyLabel
      : (this.DIFFICULTIES[difficultyLabel] || 12);
    return total >= difficulty;
  }

  public static isPartyWiped(state: SessionState): boolean {
    return state.party.length > 0 && state.party.every(c => c.status === 'downed');
  }

  public static getRescueLimit(difficulty: string): number {
    if (difficulty === 'zug-ma-geddon') {
      return 0;
    }
    if (difficulty === 'hard') {
      return 1;
    }
    if (difficulty === 'normal') {
      return 2;
    }
    // easy: endless
    return Infinity;
  }

  // Shared by both rescues: downed heroes back at 1 HP, buffs cleared, first hero acts.
  private static reviveDownedParty(state: SessionState): SessionState {
    const newState: SessionState = JSON.parse(JSON.stringify(state));
    for (const char of newState.party) {
      if (char.status === 'downed') {
        char.status = 'active';
        char.hp = 1;
        char.buffs = [];
      }
    }
    if (newState.party.length > 0) {
      newState.activeCharacterId = newState.party[0].id;
    }
    newState.interventionState = { rescuesUsed: (state.interventionState?.rescuesUsed ?? 0) + 1 };
    return newState;
  }

  // Later wipes: the party wakes somewhere safe, so the fight is over. Archived directly
  // (not through applyEncounterUpdate) so it grants no victory loot.
  public static applySanctuaryRecovery(state: SessionState): SessionState {
    const newState = this.reviveDownedParty(state);
    if (newState.encounterState?.status === 'active') {
      newState.pastEncounters = [...(newState.pastEncounters ?? []), { ...newState.encounterState, status: 'resolved' }];
      newState.encounterState = undefined;
    }
    return newState;
  }

  // First wipe: the rescuer pulls the party a step back. The fight pauses with its enemies
  // frozen for the rescue turn and one rest step, then resumes.
  public static applyIntervention(state: SessionState): SessionState {
    const newState = this.reviveDownedParty(state);
    if (newState.encounterState?.status === 'active') {
      newState.encounterState.pausedTurns = 2;
    }
    return newState;
  }

  public static applyItemUse(
    state: SessionState,
    actingCharId: string,
    itemId: string,
    targetCharId: string
  ): { newState: SessionState; actionAttempt: ActionAttempt; error?: string } {
    const newState: SessionState = JSON.parse(JSON.stringify(state));
    const actingChar = newState.party.find(c => c.id === actingCharId);
    if (!actingChar) {
      return { newState, actionAttempt: { actionAttempt: 'use item', actionResult: { success: false, roll: 0, statUsed: 'none' } }, error: 'Acting character not found' };
    }

    const itemIdx = actingChar.inventory.findIndex(i => i.id === itemId);
    if (itemIdx === -1) {
      return { newState, actionAttempt: { actionAttempt: 'use item', actionResult: { success: false, roll: 0, statUsed: 'none' } }, error: 'Item not found in inventory' };
    }

    const item = actingChar.inventory[itemIdx];
    const targetChar = newState.party.find(c => c.id === targetCharId) ?? actingChar;

    let description = `${actingChar.name} used ${item.name}`;
    if (targetChar.id !== actingChar.id) {
      description += ` on ${targetChar.name}`;
    }

    // Apply heal
    if (item.healValue && item.healValue > 0) {
      const wasDown = targetChar.status === 'downed';
      targetChar.hp = Math.min(targetChar.max_hp, targetChar.hp + item.healValue);
      if (targetChar.hp > 0 && targetChar.status === 'downed') {
        targetChar.status = 'active';
        targetChar.buffs = [];
      }
      description += wasDown
        ? `, reviving ${targetChar.name} to ${targetChar.hp} HP`
        : `, healing ${targetChar.name} for ${item.healValue} HP`;
    }

    // Remove consumable after successful use
    if (item.consumable) {
      actingChar.inventory.splice(itemIdx, 1);
    }

    return {
      newState,
      actionAttempt: {
        actionAttempt: description,
        actionResult: { success: true, roll: 0, statUsed: 'none' }
      }
    };
  }

  public static applyGiveItem(
    state: SessionState,
    actingCharId: string,
    itemId: string,
    targetCharId: string
  ): { newState: SessionState; actionAttempt: ActionAttempt; error?: string } {
    const newState: SessionState = JSON.parse(JSON.stringify(state));
    const actingChar = newState.party.find(c => c.id === actingCharId);
    const targetChar = newState.party.find(c => c.id === targetCharId);

    if (!actingChar || !targetChar) {
      return { newState, actionAttempt: { actionAttempt: 'give item', actionResult: { success: false, roll: 0, statUsed: 'none' } }, error: 'Character not found' };
    }

    const itemIdx = actingChar.inventory.findIndex(i => i.id === itemId);
    if (itemIdx === -1) {
      return { newState, actionAttempt: { actionAttempt: 'give item', actionResult: { success: false, roll: 0, statUsed: 'none' } }, error: 'Item not found in inventory' };
    }

    const item = actingChar.inventory[itemIdx];
    if (item.transferable === false) {
      return { newState, actionAttempt: { actionAttempt: 'give item', actionResult: { success: false, roll: 0, statUsed: 'none' } }, error: 'Item is not transferable' };
    }

    actingChar.inventory.splice(itemIdx, 1);
    targetChar.inventory.push(item);

    return {
      newState,
      actionAttempt: {
        actionAttempt: `${actingChar.name} gave ${item.name} to ${targetChar.name}`,
        actionResult: { success: true, roll: 0, statUsed: 'none' }
      }
    };
  }

  public static resolveAction(
    character: Character,
    action: string,
    statName: Stat | 'none',
    difficulty: Difficulty = 'normal',
    difficultyValue?: number,
    helper?: { name: string; bonus: number },
    choiceItem?: { name: string; ownerName: string; bonus: number },
    characterEdge?: { label: string; bonus: number },
    targetOffset = 0,
    school?: TraitSchool,
  ): ActionAttempt {
    if (statName === 'none') {
      return {
        actionAttempt: action,
        actionResult: {
          success: true,
          roll: 0,
          statUsed: 'none'
        }
      };
    }

    const statValue = character.stats[statName];
    const itemBonus = character.inventory.reduce((sum, item) => sum + (item.statBonuses?.[statName] ?? 0), 0);
    const helperBonus = helper?.bonus ?? 0;
    const choiceItemBonus = choiceItem?.bonus ?? 0;
    const characterBonus = characterEdge?.bonus ?? 0;
    const { bonus: buffBonus, label: buffBonusLabel } = this.buildBuffBonus(character, statName);
    const { roll, total } = this.rollDice(statValue);
    const target = this.difficultyTarget(difficulty, difficultyValue, targetOffset);
    const finalTotal = total + itemBonus + helperBonus + choiceItemBonus + characterBonus + buffBonus;
    const success = roll === 20 || (roll !== 1 && this.checkSuccess(finalTotal, target));
    const margin = success ? finalTotal - target : target - finalTotal;
    const impact = roll === 1 || roll === 20 || margin >= 12
      ? 'extreme'
      : margin >= 8
        ? 'strong'
        : 'normal';

    return {
      actionAttempt: action,
      actionResult: {
        success,
        roll,
        statUsed: statName,
        statBonus: statValue,
        impact,
        difficultyTarget: target,
        difficulty,
        ...(itemBonus > 0 && { itemBonus }),
        ...(helperBonus > 0 && { helperBonus }),
        ...(helperBonus > 0 && helper?.name && { helperCharacterName: helper.name }),
        ...(choiceItemBonus > 0 && { choiceItemBonus }),
        ...(choiceItemBonus > 0 && choiceItem?.name && { choiceItemName: choiceItem.name }),
        ...(choiceItemBonus > 0 && choiceItem?.ownerName && { choiceItemOwnerName: choiceItem.ownerName }),
        ...(characterBonus > 0 && { characterBonus }),
        ...(characterBonus > 0 && characterEdge?.label && { characterBonusLabel: characterEdge.label }),
        ...(buffBonus !== 0 && { buffBonus }),
        ...(buffBonus !== 0 && buffBonusLabel && { buffBonusLabel }),
        ...(school && { school }),
      }
    };
  }

  // Typed entry point for applying a turn's AI proposal. updateState still reads the
  // proposal defensively (every field is validated with typeof/Array.isArray), so the
  // one unchecked conversion lives here instead of at every caller.
  public static applyTurnProposal(state: SessionState, actionAttempt: ActionAttempt, proposal: TurnProposal): SessionState {
    return this.updateState(state, actionAttempt, proposal as unknown as Record<string, unknown>);
  }

  public static updateState(state: SessionState, actionAttempt: ActionAttempt, aiSuggestedChanges?: Record<string, unknown>): SessionState {
    const newState: SessionState = JSON.parse(JSON.stringify(state));
    newState.turn += 1;

    // 1. History
    newState.recentHistory.push(actionAttempt.actionAttempt);
    if (newState.recentHistory.length > 5) {
      newState.recentHistory.shift();
    }

    // 2. Resolve mechanics (HP, Inventory)
    if (newState.party.length > 0) {
      const activeIdx = newState.party.findIndex(c => c.id === state.activeCharacterId);
      const actingChar = activeIdx !== -1 ? newState.party[activeIdx] : newState.party[0];
      // Support traits raise this action's healing, buffs, item improvement and combo damage.
      const support = supportTraitAdjustments(newState.party, actingChar, actionAttempt, aiSuggestedChanges);

      // HP damage on failure (see failureDamage for the rules in and outside a fight)
      // Skip damage entirely if the AI set healing for another character (support/heal action)
      const healTargets = Array.isArray(aiSuggestedChanges?.suggestedHeal)
        ? (aiSuggestedChanges.suggestedHeal as Array<{ characterName: string }>).map(h => this.normalize(h.characterName))
        : [];
      const isHealingOther = healTargets.length > 0 && !healTargets.includes(this.normalize(actingChar.name));

      if (!actionAttempt.actionResult.success && actionAttempt.actionResult.statUsed !== 'none' && !isHealingOther) {
        const aiDamage = typeof aiSuggestedChanges?.suggestedDamage === 'number'
          ? (aiSuggestedChanges.suggestedDamage as number)
          : null;

        let damage = this.failureDamage(state, actionAttempt, aiDamage);

        // School protection traits soften damage of their school, never below 1.
        const protection = schoolProtection(actingChar.traits, parseTraitSchool(aiSuggestedChanges?.suggestedDamageSchool));
        if (damage > 0 && protection > 0) {
          damage = Math.max(1, damage - protection);
        }

        if (damage > 0) {
          actingChar.hp = Math.max(0, actingChar.hp - damage);
          if (actingChar.hp === 0) {
            actingChar.status = 'downed';
            actingChar.buffs = [];
          }
        }
      }

      this.decrementUsedBuffs(actingChar, actionAttempt.actionResult.statUsed);

      // Character revival from AI suggestion (perform action that narratively revives a downed party member)
      const revive = aiSuggestedChanges?.suggestedRevive as { characterName: string; hp: number } | null | undefined;
      if (revive && typeof revive === 'object' && revive.characterName) {
        const target = GameEngine.findCharacter(newState.party, revive.characterName);
        if (target && target.status === 'downed') {
          target.hp = Math.min(target.max_hp, Math.max(1, Math.round(revive.hp)));
          target.status = 'active';
          target.buffs = [];
        }
      }

      // HP healing: also handles downed targets in case AI used suggestedHeal instead of suggestedRevive
      const heals = (support.heals ?? aiSuggestedChanges?.suggestedHeal) as Array<{ characterName: string; hp: number }> | null | undefined;
      if (Array.isArray(heals)) {
        for (const heal of heals) {
          const target = GameEngine.findCharacter(newState.party, heal.characterName);
          if (!target) {
            continue;
          }
          if (target.status === 'downed') {
            // AI should have used suggestedRevive but did not, so revive anyway
            target.hp = Math.min(target.max_hp, Math.max(1, Math.round(heal.hp)));
            target.status = 'active';
            target.buffs = [];
          } else {
            target.hp = Math.min(target.max_hp, target.hp + Math.max(0, Math.round(heal.hp)));
          }
        }
      }

      // Fallback: if action succeeded with a resurrect/revive intent and the AI omitted suggestedRevive,
      // find any downed character whose name appears in the action text and revive them.
      if (actionAttempt.actionResult.success && !revive && !Array.isArray(heals)) {
        const actionText = intentTextOf(actionAttempt).toLowerCase();
        if (/\b(resurrect|revive|bring.*back|bring.*life|return.*life|wake.*up|restore.*life)\b/.test(actionText)) {
          for (const c of newState.party) {
            if (c.status === 'downed' && actionText.includes(c.name.toLowerCase())) {
              c.hp = Math.max(1, Math.round(c.max_hp / 4));
              c.status = 'active';
              c.buffs = [];
              break;
            }
          }
        }
      }

      // Inventory remove from AI suggestion (trade/vendor: item given away)
      let removedItem: InventoryItem | undefined;
      const remove = aiSuggestedChanges?.suggestedInventoryRemove as { characterName: string; itemName: string } | null | undefined;
      if (remove && typeof remove === 'object' && remove.characterName && remove.itemName) {
        const owner = GameEngine.findCharacter(newState.party, remove.characterName);
        if (owner) {
          const idx = owner.inventory.findIndex(i =>
            i.name.toLowerCase().includes(remove.itemName.toLowerCase()) ||
            remove.itemName.toLowerCase().includes(i.name.toLowerCase())
          );
          if (idx !== -1) {
            [removedItem] = owner.inventory.splice(idx, 1);
          }
        }
      }

      // Inventory add from AI suggestion (assign id, optional targetCharacterName for trades)
      const item = aiSuggestedChanges?.suggestedInventoryAdd;
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const newItem = item as Omit<InventoryItem, 'id'> & { targetCharacterName?: string; boundToCharacterName?: string; fromNpcName?: string };
        const { targetCharacterName, boundToCharacterName, fromNpcName: _fromNpcName, ...itemData } = newItem;
        if (typeof itemData.name === 'string') {
          itemData.name = this.cleanItemName(itemData.name);
        }
        const recipient = targetCharacterName
          ? (GameEngine.findCharacter(newState.party, targetCharacterName) ?? actingChar)
          : actingChar;
        if (itemData.name && !this.partyHasItem(newState.party, itemData.name)) {
          const boundToCharacter = typeof boundToCharacterName === 'string'
            ? GameEngine.findCharacter(newState.party, boundToCharacterName)
            : undefined;
          const { success, statUsed } = actionAttempt.actionResult;
          const crafted = success && statUsed !== 'none' && CRAFT_ACTION_RE.test(intentTextOf(actionAttempt));
          // Removed and added in one turn is a hand-over: the item keeps its maker.
          const handedOver = removedItem && this.normalizeItemName(removedItem.name) === this.normalizeItemName(itemData.name);
          recipient.inventory.push({
            ...itemData,
            statBonuses: this.capItemStatBonuses(itemData.statBonuses),
            tags: this.cleanItemTags(itemData.tags),
            charges: typeof itemData.charges === 'number' ? Math.min(9, Math.max(0, Math.round(itemData.charges))) : undefined,
            boundToCharacterId: boundToCharacter?.id ?? itemData.boundToCharacterId,
            makerCharacterId: handedOver ? removedItem?.makerCharacterId : crafted ? actingChar.id : undefined,
            id: createId(),
          });
        }
      }

      // Inventory update from AI suggestion (bless/enchant/reveal/damage an existing item)
      const update = (support.inventoryUpdate ?? aiSuggestedChanges?.suggestedInventoryUpdate) as (Partial<InventoryItem> & {
        characterName?: string;
        itemName?: string;
        boundToCharacterName?: string;
      }) | null | undefined;
      if (update && typeof update === 'object' && update.characterName && update.itemName) {
        const owner = GameEngine.findCharacter(newState.party, update.characterName);
        if (owner) {
          const targetItem = owner.inventory.find(i =>
            i.name.toLowerCase().includes(update.itemName!.toLowerCase()) ||
            update.itemName!.toLowerCase().includes(i.name.toLowerCase())
          );
          if (targetItem) {
            if (typeof update.name === 'string' && update.name.trim()) {
              targetItem.name = update.name.trim();
            }
            if (typeof update.description === 'string' && update.description.trim()) {
              targetItem.description = update.description.trim();
            }
            if (update.statBonuses) {
              const bonusBefore = this.totalStatBonus(targetItem.statBonuses);
              targetItem.statBonuses = this.capItemStatBonuses(update.statBonuses);
              // Only a successful roll that really raised a teammate's item can earn support XP.
              if (
                actionAttempt.actionResult.success && actionAttempt.actionResult.statUsed !== 'none' &&
                owner.id !== actingChar.id && this.totalStatBonus(targetItem.statBonuses) > bonusBefore
              ) {
                targetItem.makerCharacterId = actingChar.id;
              }
            }
            if (typeof update.healValue === 'number') {
              targetItem.healValue = Math.min(10, Math.max(0, Math.round(update.healValue)));
            }
            if (typeof update.consumable === 'boolean') {
              targetItem.consumable = update.consumable;
            }
            if (typeof update.transferable === 'boolean') {
              targetItem.transferable = update.transferable;
            }
            if (update.tags) {
              targetItem.tags = this.cleanItemTags(update.tags);
            }
            if (typeof update.effect === 'string') {
              targetItem.effect = update.effect.trim() || undefined;
            }
            if (typeof update.charges === 'number') {
              targetItem.charges = Math.min(9, Math.max(0, Math.round(update.charges)));
            }
            if (typeof update.condition === 'string') {
              targetItem.condition = update.condition.trim() || undefined;
            }
            if (typeof update.boundToCharacterName === 'string') {
              targetItem.boundToCharacterId = GameEngine.findCharacter(newState.party, update.boundToCharacterName)?.id;
            }
          }
        }
      }

      // Paused fight (after a rescue): enemies, effects and round stay exactly as they are.
      if (isEncounterPaused(newState) && newState.encounterState) {
        const left = (newState.encounterState.pausedTurns ?? 0) - 1;
        newState.encounterState.pausedTurns = left > 0 ? left : undefined;
      } else if (newState.encounterState?.status === 'active') {
        // Encounter: always apply update when active (ticks DoT, increments round); auto-damage when AI omitted enemy damage
        const aiEncounterUpdate = aiSuggestedChanges?.suggestedEncounterUpdate;
        const baseUpdate: EncounterUpdateProposal = (aiEncounterUpdate && typeof aiEncounterUpdate === 'object')
          ? aiEncounterUpdate as EncounterUpdateProposal
          : {};

        const isNonOffensiveEncounterAction = this.isNonOffensiveEncounterAction(newState.encounterState, actionAttempt, aiSuggestedChanges);
        if (isNonOffensiveEncounterAction) {
          baseUpdate.enemyDamage = [];
          baseUpdate.enemyStatus = [];
        }
        const aiDealtDamage = (baseUpdate.enemyDamage?.length ?? 0) > 0;
        const { success, statUsed, impact, school } = actionAttempt.actionResult;
        // A school damage trait adds to the damage after the roll, before weak points and
        // resistances, so it goes through them like the rest of the hit.
        // A combo helper's combo trait adds the same way.
        const traitBonus = success && statUsed !== 'none' && !isNonOffensiveEncounterAction
          ? schoolDamageBonus(actingChar.traits, school) + support.comboDamage
          : 0;
        if (success && statUsed !== 'none' && !aiDealtDamage && !isNonOffensiveEncounterAction) {
          const activeEnemy = targetedActiveEnemy(newState.encounterState, intentTextOf(actionAttempt));
          if (activeEnemy) {
            const baseDamage = computeImpactDamage(impact) + traitBonus;
            const damage = computeEnemyDamage(activeEnemy, baseDamage, statUsed, school);
            baseUpdate.enemyDamage = [{ enemyId: activeEnemy.id, enemyName: activeEnemy.name, amount: damage, reason: 'auto' }];
          }
        }
        const finalUpdate = aiDealtDamage && traitBonus > 0
          ? this.withTraitBonusOnAiDamage(newState.encounterState, baseUpdate, actionAttempt, traitBonus)
          : baseUpdate;

        const updated = applyEncounterUpdate(newState.encounterState, finalUpdate);
        if (updated.status !== 'active' && newState.encounterState.status === 'active') {
          newState.pastEncounters = [...(newState.pastEncounters ?? []), updated];
          // Grant loot immediately on encounter resolution - do not wait for the next turn's AI
          const encSeed = resolveEncounterSeed(updated.name, newState.dmPrepEncounters ?? []);
          const topStat = (Object.entries(actingChar.stats) as Array<[keyof typeof actingChar.stats, number]>)
            .sort(([, a], [, b]) => b - a)[0][0];
          if (encSeed?.lootHint) {
            const lootName = this.cleanItemName(encSeed.lootHint);
            if (lootName && !this.partyHasItem(newState.party, lootName)) {
              actingChar.inventory.push({ id: createId(), name: lootName, description: '', tags: [], statBonuses: { [topStat]: 1 } });
              if (aiSuggestedChanges) {
                this.appendLootNarration(aiSuggestedChanges, actingChar.name, lootName);
              }
            }
          } else if (!encSeed && this.shouldGrantOrganicEncounterLoot(state, updated)) {
            const lootName = this.cleanItemName(this.organicEncounterLootName(updated));
            if (lootName && !this.partyHasItem(newState.party, lootName)) {
              actingChar.inventory.push({
                id: createId(),
                name: lootName,
                description: 'A trophy earned in battle.',
                tags: ['trophy'],
                statBonuses: { [topStat]: 1 },
              });
              if (aiSuggestedChanges) {
                this.appendLootNarration(aiSuggestedChanges, actingChar.name, lootName);
              }
            }
          }
        }
        newState.encounterState = updated;
      }

      // Long-lived adventures: a seed above the party's level never starts, even when named.
      const startableSeeds = availableEncounterSeeds(newState.dmPrepEncounters, newState.adventure?.format, newState.party);
      const encounterStart = aiSuggestedChanges?.suggestedEncounterStart;
      if (
        encounterStart && typeof encounterStart === 'object' && !Array.isArray(encounterStart) &&
        !isLockedEncounterSeed((encounterStart as EncounterStartProposal).name, newState.dmPrepEncounters, startableSeeds)
      ) {
        const started = handleEncounterStart(
          encounterStart as EncounterStartProposal,
          startableSeeds,
          newState.encounterState,
          newState.pastEncounters,
          partyDifficultyOffset(newState.adventure?.format, newState.party),
        );
        if (started) {
          newState.encounterState = started;
        }
      }
      // Only attempt inferred encounter start when no encounter is running AND
      // the encounter didn't just resolve this turn (victory narration would
      // otherwise immediately re-trigger the same seed).
      const encounterJustResolved =
        state.encounterState?.status === 'active' &&
        newState.encounterState?.status !== 'active';
      if (!encounterJustResolved && newState.encounterState?.status !== 'active') {
        const inferenceInput = {
          narration: typeof aiSuggestedChanges?.narration === 'string' ? aiSuggestedChanges.narration : null,
          imagePrompt: typeof aiSuggestedChanges?.imagePrompt === 'string' ? aiSuggestedChanges.imagePrompt : null,
          choices: Array.isArray(aiSuggestedChanges?.choices) ? aiSuggestedChanges.choices as Choice[] : null,
          actionAttempt: actionAttempt.actionAttempt,
          currentTensionLevel: typeof aiSuggestedChanges?.currentTensionLevel === 'string' ? aiSuggestedChanges.currentTensionLevel as TensionLevel : null,
          suggestedDamage: typeof aiSuggestedChanges?.suggestedDamage === 'number' ? aiSuggestedChanges.suggestedDamage : null,
          npcs: newState.npcs,
          protectedNames: [
            ...(newState.adventure?.objective ? [newState.adventure.objective] : []),
            ...newState.party.flatMap(c => c.inventory.map(item => item.name)),
          ],
        };
        const inferredEncounterStart = inferSeededEncounterStart(
          inferenceInput,
          startableSeeds,
          newState.encounterState,
        ) ?? inferOrganicEncounterStart(inferenceInput, newState.encounterState);
        if (inferredEncounterStart && !isLockedEncounterSeed(inferredEncounterStart.name, newState.dmPrepEncounters, startableSeeds)) {
          const started = handleEncounterStart(
            inferredEncounterStart,
            startableSeeds,
            newState.encounterState,
            newState.pastEncounters,
            partyDifficultyOffset(newState.adventure?.format, newState.party),
          );
          if (started) {
            newState.encounterState = started;
          }
        }
      }

      this.decrementTurnBuffs(actingChar);

      const buffRemove = aiSuggestedChanges?.suggestedBuffRemove as { characterName: string; buffName: string } | null | undefined;
      if (buffRemove && typeof buffRemove === 'object' && buffRemove.characterName && buffRemove.buffName) {
        const target = GameEngine.findCharacter(newState.party, buffRemove.characterName);
        if (target?.buffs?.length) {
          const buffName = this.normalize(buffRemove.buffName);
          target.buffs = target.buffs.filter(buff => this.normalize(buff.name) !== buffName);
        }
      }

      const buffAdds = (support.buffAdds ?? aiSuggestedChanges?.suggestedBuffAdd) as Array<{ characterName: string } & Omit<CharacterBuff, 'id'>> | null | undefined;
      if (Array.isArray(buffAdds)) {
        // A buff the acting hero gives another hero records who gave it, and the
        // encounter it was given in when a real fight was on (not a rescue's rest step),
        // so support XP can pay the giver once it helps a roll.
        const fightEncounterId = state.encounterState?.status === 'active' && !isEncounterPaused(state)
          ? state.encounterState.id
          : undefined;
        for (const buffAdd of buffAdds) {
          const target = GameEngine.findCharacter(newState.party, buffAdd.characterName);
          const cleaned = this.cleanBuff(buffAdd);
          if (target && target.status === 'active' && cleaned) {
            const givenToAnother = target.id !== actingChar.id && cleaned.kind !== 'curse';
            this.refreshOrAddBuff(target, givenToAnother
              ? { ...cleaned, givenByCharacterId: actingChar.id, ...(fightEncounterId && { givenInEncounterId: fightEncounterId }) }
              : cleaned);
          }
        }
      }

      // 3. TURN ROTATION (round-robin, skip downed)
      let nextIdx = (activeIdx + 1) % newState.party.length;
      let attempts = 0;
      while (newState.party[nextIdx].status === 'downed' && attempts < newState.party.length) {
        nextIdx = (nextIdx + 1) % newState.party.length;
        attempts++;
      }
      // If all downed, activeCharacterId stays as-is (wipe handled by caller)
      if (newState.party[nextIdx].status !== 'downed') {
        newState.activeCharacterId = newState.party[nextIdx].id;
      }
    }

    // 4. Scene Transition & Choices Update
    if (aiSuggestedChanges && Array.isArray(aiSuggestedChanges.choices)) {
      newState.lastChoices = aiSuggestedChanges.choices as Choice[];
    }

    if (aiSuggestedChanges && typeof aiSuggestedChanges.newScene === 'string') {
      newState.scene = aiSuggestedChanges.newScene;
      newState.sceneId = (aiSuggestedChanges.newSceneId as string) || createId();
    }

    return newState;
  }

  public static computeDeterministicHpChange(
    session: SessionState,
    actingCharId: string,
    actionAttempt: ActionAttempt,
  ): { characterId: string; characterName: string; change: number; newHp: number; maxHp: number } | null {
    const { success, statUsed } = actionAttempt.actionResult;
    if (success || statUsed === 'none') {
      return null;
    }
    const actingChar = session.party.find(c => c.id === actingCharId);
    if (!actingChar || actingChar.status === 'downed') {
      return null;
    }
    const damage = this.failureDamage(session, actionAttempt, null);
    if (damage <= 0) {
      return null;
    }
    return {
      characterId: actingChar.id,
      characterName: actingChar.name,
      change: -damage,
      newHp: Math.max(0, actingChar.hp - damage),
      maxHp: actingChar.max_hp,
    };
  }
}
