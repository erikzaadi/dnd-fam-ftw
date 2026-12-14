import type { BuffChange, Character, CharacterBuff, EncounterEnemyChange, EncounterState, HpChange, InventoryChange, SessionState } from '../types.js';

// The encounter a committed turn belongs to: the one active before it, or one it started.
export const getTurnEncounterId = (
  previousSession: Pick<SessionState, 'encounterState'>,
  newState: Pick<SessionState, 'encounterState'>,
): string | undefined => {
  if (previousSession.encounterState?.status === 'active') {
    return previousSession.encounterState.id;
  }
  if (newState.encounterState?.status === 'active' && previousSession.encounterState?.id !== newState.encounterState.id) {
    return newState.encounterState.id;
  }
  return undefined;
};

export const computeHpChanges = (before: Character[], after: Character[]): HpChange[] => {
  const changes: HpChange[] = [];
  for (const beforeChar of before) {
    const afterChar = after.find(c => c.id === beforeChar.id);
    if (afterChar && afterChar.hp !== beforeChar.hp) {
      changes.push({
        characterId: beforeChar.id,
        characterName: beforeChar.name,
        change: afterChar.hp - beforeChar.hp,
        newHp: afterChar.hp,
        maxHp: beforeChar.max_hp,
      });
    }
  }
  return changes;
};

export const computeInventoryChanges = (before: Character[], after: Character[]): InventoryChange[] => {
  const changes: InventoryChange[] = [];
  for (const beforeChar of before) {
    const afterChar = after.find(c => c.id === beforeChar.id);
    if (!afterChar) {
      continue;
    }
    const beforeIds = new Set(beforeChar.inventory.map(i => i.id));
    const afterIds = new Set(afterChar.inventory.map(i => i.id));
    const beforeById = new Map(beforeChar.inventory.map(i => [i.id, i]));
    for (const item of afterChar.inventory) {
      if (!beforeIds.has(item.id)) {
        changes.push({ characterName: afterChar.name, itemName: item.name, type: 'added' });
        continue;
      }
      const beforeItem = beforeById.get(item.id);
      if (beforeItem && JSON.stringify(beforeItem) !== JSON.stringify(item)) {
        changes.push({ characterName: afterChar.name, itemName: item.name, type: 'updated' });
      }
    }
    for (const item of beforeChar.inventory) {
      if (!afterIds.has(item.id)) {
        changes.push({ characterName: beforeChar.name, itemName: item.name, type: 'removed' });
      }
    }
  }
  return changes;
};

export const computeEncounterEnemyChanges = (
  before: EncounterState | null | undefined,
  after: EncounterState | null | undefined,
): EncounterEnemyChange[] => {
  if (!before || !after || before.id !== after.id) {
    return [];
  }
  const changes: EncounterEnemyChange[] = [];
  for (const beforeEnemy of before.enemies) {
    const afterEnemy = after.enemies.find(e => e.id === beforeEnemy.id);
    if (!afterEnemy) {
      continue;
    }
    const hpChange = afterEnemy.hp - beforeEnemy.hp;
    const statusChanged = afterEnemy.status !== beforeEnemy.status;
    if (hpChange !== 0 || statusChanged) {
      changes.push({
        enemyId: beforeEnemy.id,
        enemyName: beforeEnemy.name,
        hpChange,
        ...(statusChanged && { newStatus: afterEnemy.status }),
      });
    }
  }
  return changes;
};

// Buffs count down only on their holder's own turn (GameEngine.decrementTurnBuffs ticks
// the acting hero). So an existing buff was refreshed when its remainingTurns did not go
// down for the acting hero, or went up for anyone else, or when another hero gave it
// again. A buff that only waited through another hero's turn is unchanged and reports
// nothing.
const wasRefreshed = (before: CharacterBuff, after: CharacterBuff, tickedThisTurn: boolean): boolean => {
  if (after.givenByCharacterId && after.givenByCharacterId !== before.givenByCharacterId) {
    return true;
  }
  if (typeof after.remainingTurns !== 'number' || typeof before.remainingTurns !== 'number') {
    return false;
  }
  return tickedThisTurn ? after.remainingTurns >= before.remainingTurns : after.remainingTurns > before.remainingTurns;
};

export const computeBuffChanges = (before: Character[], after: Character[], actingCharId: string): BuffChange[] => {
  const changes: BuffChange[] = [];
  for (const beforeChar of before) {
    const afterChar = after.find(c => c.id === beforeChar.id);
    if (!afterChar) {
      continue;
    }
    const tickedThisTurn = beforeChar.id === actingCharId;
    const beforeBuffMap = new Map((beforeChar.buffs ?? []).map(b => [b.id, b]));
    const afterIds = new Set((afterChar.buffs ?? []).map(b => b.id));
    for (const buff of afterChar.buffs ?? []) {
      const beforeBuff = beforeBuffMap.get(buff.id);
      if (!beforeBuff) {
        changes.push({ characterName: afterChar.name, buffName: buff.name, kind: buff.kind ?? 'buff', type: 'added' });
      } else if (wasRefreshed(beforeBuff, buff, tickedThisTurn)) {
        changes.push({ characterName: afterChar.name, buffName: buff.name, kind: buff.kind ?? 'buff', type: 'added' });
      }
    }
    for (const buff of beforeChar.buffs ?? []) {
      if (!afterIds.has(buff.id)) {
        changes.push({ characterName: beforeChar.name, buffName: buff.name, kind: buff.kind ?? 'buff', type: 'removed' });
      }
    }
  }
  return changes;
};
