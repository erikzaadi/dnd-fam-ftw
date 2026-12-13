import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseTraitSchool, schoolDamageBonus, schoolProtection } from '@dnd-fam-ftw/shared';
import { computeEnemyDamage } from './encounterService.js';
import { GameEngine } from './gameEngine.js';
import type { ActionAttempt, Character, EncounterEnemy, EncounterState, HeroTrait, SessionState } from '../types.js';

const fireTrait: HeroTrait = { name: 'Ember Heart', description: 'Flames answer the call.', level: 6, effect: { kind: 'school_damage', school: 'fire', bonus: 2 } };
const smallFireTrait: HeroTrait = { name: 'Spark', description: 'A little flame.', level: 3, effect: { kind: 'school_damage', school: 'fire', bonus: 1 } };
const frostWard: HeroTrait = { name: 'Frost Ward', description: 'Cold slides off.', level: 6, effect: { kind: 'school_protection', school: 'frost', amount: 2 } };

const makeHero = (traits: HeroTrait[] = []): Character => ({
  id: 'hero-1',
  name: 'Barnaby',
  class: 'Mage',
  species: 'Human',
  quirk: 'Hums while casting',
  hp: 10,
  max_hp: 10,
  status: 'active',
  stats: { might: 1, magic: 2, mischief: 1 },
  inventory: [],
  traits,
});

const makeEnemy = (overrides: Partial<EncounterEnemy> = {}): EncounterEnemy => ({
  id: 'enemy-1',
  name: 'Goblin',
  role: 'standard',
  hp: 20,
  maxHp: 20,
  status: 'active',
  ...overrides,
});

const makeSession = (hero: Character, enemy?: EncounterEnemy): SessionState => ({
  id: 'session-1',
  scene: 'A Dark Cave',
  sceneId: 'cave-1',
  turn: 1,
  party: [hero],
  activeCharacterId: hero.id,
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
  ...(enemy && {
    encounterState: { id: 'enc-1', name: 'Goblin Brawl', status: 'active', round: 1, enemies: [enemy], areas: [] } satisfies EncounterState,
  }),
});

const hit = (school?: 'fire' | 'frost'): ActionAttempt => ({
  actionAttempt: 'I hurl flame at the goblin',
  actionResult: { success: true, roll: 14, statUsed: 'magic', impact: 'normal', ...(school && { school }) },
});

const miss: ActionAttempt = { actionAttempt: 'I dodge the ice breath', actionResult: { success: false, roll: 4, statUsed: 'might', difficulty: 'normal' } };

describe('school trait lookups', () => {
  it('uses the best matching damage trait, without stacking', () => {
    expect(schoolDamageBonus([smallFireTrait, fireTrait], 'fire')).toBe(2);
    expect(schoolDamageBonus([fireTrait], 'frost')).toBe(0);
    expect(schoolDamageBonus([fireTrait], undefined)).toBe(0);
    expect(schoolDamageBonus(undefined, 'fire')).toBe(0);
  });

  it('uses the best matching protection trait', () => {
    expect(schoolProtection([frostWard, fireTrait], 'frost')).toBe(2);
    expect(schoolProtection([frostWard], 'fire')).toBe(0);
  });

  it('reads a school from untrusted input', () => {
    expect(parseTraitSchool(' Fire ')).toBe('fire');
    expect(parseTraitSchool('lava')).toBeUndefined();
    expect(parseTraitSchool(null)).toBeUndefined();
  });
});

describe('computeEnemyDamage with a school', () => {
  it('applies a revealed weak point of the action school', () => {
    const enemy = makeEnemy({ weaknesses: [{ id: 'w1', label: 'dry bark', school: 'fire', revealed: true }] });
    expect(computeEnemyDamage(enemy, 2, 'magic', 'fire')).toBe(3);
    expect(computeEnemyDamage(enemy, 2, 'magic')).toBe(2);
  });

  it('applies a resistance of the action school', () => {
    const enemy = makeEnemy({ resistances: [{ id: 'r1', label: 'ember scales', school: 'fire', damageMultiplier: 0.5 }] });
    expect(computeEnemyDamage(enemy, 4, 'magic', 'fire')).toBe(2);
    expect(computeEnemyDamage(enemy, 4, 'magic', 'frost')).toBe(4);
  });
});

describe('school traits never change the roll', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('gives the same roll and outcome with or without a matching trait', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const plain = GameEngine.resolveAction(makeHero(), 'Cast a fire bolt', 'magic', 'normal', 13, undefined, undefined, undefined, 0, 'fire');
    const withTrait = GameEngine.resolveAction(makeHero([fireTrait]), 'Cast a fire bolt', 'magic', 'normal', 13, undefined, undefined, undefined, 0, 'fire');
    expect(withTrait.actionResult).toEqual(plain.actionResult);
    expect(withTrait.actionResult.school).toBe('fire');
    expect(withTrait.actionResult.success).toBe(true);
  });
});

describe('school damage traits in combat', () => {
  const enemyHpAfter = (hero: Character, attempt: ActionAttempt, enemy = makeEnemy(), proposal: Record<string, unknown> = {}) =>
    GameEngine.updateState(makeSession(hero, enemy), attempt, proposal).encounterState!.enemies[0].hp;

  it('adds the bonus to automatic damage when the action uses the school', () => {
    expect(enemyHpAfter(makeHero([fireTrait]), hit('fire'))).toBe(16);
  });

  it('adds nothing for another school, no school, or a miss', () => {
    expect(enemyHpAfter(makeHero([fireTrait]), hit('frost'))).toBe(18);
    expect(enemyHpAfter(makeHero([fireTrait]), hit())).toBe(18);
    expect(enemyHpAfter(makeHero([fireTrait]), { ...hit('fire'), actionResult: { ...hit('fire').actionResult, success: false } })).toBe(20);
  });

  it('runs the bonus through a weak point of that school', () => {
    const enemy = makeEnemy({ weaknesses: [{ id: 'w1', label: 'dry bark', school: 'fire', revealed: true }] });
    expect(enemyHpAfter(makeHero([fireTrait]), hit('fire'), enemy)).toBe(15);
  });

  it('runs the bonus through a resistance of that school', () => {
    const enemy = makeEnemy({ resistances: [{ id: 'r1', label: 'ember scales', school: 'fire', damageMultiplier: 0.5 }] });
    expect(enemyHpAfter(makeHero([fireTrait]), hit('fire'), enemy)).toBe(18);
  });

  it('adds the bonus once to damage the narrator chose, scaled by a resistance', () => {
    const proposal = { suggestedEncounterUpdate: { enemyDamage: [{ enemyId: 'enemy-1', enemyName: 'Goblin', amount: 3, reason: 'scorch' }] } };
    expect(enemyHpAfter(makeHero([fireTrait]), hit('fire'), makeEnemy(), proposal)).toBe(15);
    const resistant = makeEnemy({ resistances: [{ id: 'r1', label: 'ember scales', school: 'fire', damageMultiplier: 0.5 }] });
    expect(enemyHpAfter(makeHero([fireTrait]), hit('fire'), resistant, proposal)).toBe(16);
    expect(enemyHpAfter(makeHero(), hit('fire'), makeEnemy(), proposal)).toBe(17);
  });
});

describe('school protection traits', () => {
  const heroHpAfter = (hero: Character, proposal: Record<string, unknown>) =>
    GameEngine.updateState(makeSession(hero, makeEnemy()), miss, proposal).party[0].hp;

  it('reduces damage of that school the hero takes', () => {
    expect(heroHpAfter(makeHero([frostWard]), { suggestedDamage: 3, suggestedDamageSchool: 'frost' })).toBe(9);
  });

  it('never reduces a hit below 1', () => {
    expect(heroHpAfter(makeHero([frostWard]), { suggestedDamage: 2, suggestedDamageSchool: 'frost' })).toBe(9);
  });

  it('leaves damage of another school, or none, as it is', () => {
    expect(heroHpAfter(makeHero([frostWard]), { suggestedDamage: 3, suggestedDamageSchool: 'fire' })).toBe(7);
    expect(heroHpAfter(makeHero([frostWard]), { suggestedDamage: 3 })).toBe(7);
    expect(heroHpAfter(makeHero([frostWard]), { suggestedDamage: 0, suggestedDamageSchool: 'frost' })).toBe(10);
  });
});
