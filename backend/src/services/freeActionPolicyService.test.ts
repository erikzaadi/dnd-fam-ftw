import { describe, expect, it } from 'vitest';
import type { ActionAttempt, Character, SessionState, TurnResult } from '../types.js';
import {
  buildFreeActionWarnings,
  dropRedundantBuffAdds,
  dropUnearnedBuffAdds,
  ensureSuccessfulEnchantmentSuggestion,
  ensureSuccessfulHealingSuggestion,
  getFreeActionDifficulty,
  inferActionIntent,
  isNoFailureDamageAction,
  limitPartyRally,
  suppressFailedSupportDamage,
} from './freeActionPolicyService.js';

const makeChar = (overrides: Partial<Character> = {}): Character => ({
  id: 'hero-1',
  name: 'Barnaby',
  class: 'Mage',
  species: 'Human',
  quirk: 'Afraid of butterflies',
  hp: 10,
  max_hp: 10,
  status: 'active',
  stats: { might: 1, magic: 2, mischief: 3 },
  inventory: [],
  ...overrides,
});

const makeSession = (overrides: Partial<SessionState> = {}): SessionState => ({
  id: 'session-1',
  scene: 'A forked forest path',
  sceneId: 'scene-1',
  turn: 1,
  party: [makeChar()],
  activeCharacterId: 'hero-1',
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
  ...overrides,
});

const makeAttempt = (overrides: Partial<ActionAttempt> = {}): ActionAttempt => ({
  actionAttempt: 'Heal the whole party',
  actionResult: {
    success: true,
    roll: 14,
    statUsed: 'magic',
    impact: 'normal',
  },
  ...overrides,
});

const makeTurnResult = (overrides: Partial<TurnResult> = {}): TurnResult => ({
  narration: 'Warm light closes the worst wounds.',
  choices: [],
  imagePrompt: null,
  imageSuggested: false,
  suggestedHeal: null,
  suggestedRevive: null,
  suggestedBuffAdd: null,
  suggestedBuffRemove: null,
  ...overrides,
});

const targetOf = (action: string, difficulty = 'normal', proposed?: number) =>
  getFreeActionDifficulty(action, makeSession({ difficulty, party: [makeChar(), makeChar({ id: 'hero-2', name: 'Mia' })] }), proposed);

describe('freeActionPolicyService', () => {
  it('previews simple path actions as easy', () => {
    expect(targetOf('Follow the hidden path')).toEqual({
      difficulty: 'easy',
      difficultyValue: 7,
    });
  });

  it('warns when healing can affect an injured party member', () => {
    const warnings = buildFreeActionWarnings('heal the party', makeSession({
      party: [makeChar({ hp: 4, max_hp: 10 })],
    }));

    expect(warnings[0]).toContain('Healing intent detected');
  });

  it('heals when the confirmed interpretation is a heal, whatever language the player typed', () => {
    const session = makeSession({ party: [makeChar({ hp: 6 }), makeChar({ id: 'hero-2', name: 'Mia', hp: 3 })] });
    const heal = (intentText: string) => ensureSuccessfulHealingSuggestion(
      session,
      makeAttempt({ actionAttempt: 'Jag kastar en läkande besvärjelse', intentText }),
      { narration: '', choices: [], imagePrompt: null, imageSuggested: false },
    ).suggestedHeal?.map(entry => entry.characterName);
    expect(heal('Barnaby casts a healing spell')).toEqual(['Mia']);
    expect(heal('Barnaby casts a healing spell on the whole group')).toEqual(['Barnaby', 'Mia']);
  });

  it('counts a hyphen after heal or healing as healing intent', () => {
    expect(targetOf('I cast a healing-spell on Mia')).toEqual({ difficulty: 'easy', difficultyValue: 8 });
    expect(targetOf('I fire a heal-bolt at Mia')).toEqual({ difficulty: 'easy', difficultyValue: 8 });
    expect(targetOf('I trip the self-healing golem')).toEqual({ difficulty: 'normal' });
  });

  it('does not treat hyphenated enemy names like sleep-stealing as healing intent', () => {
    const action = 'Conjure an illusion to frighten the sleep-stealing tinker with authority';
    const warnings = buildFreeActionWarnings(action, makeSession({
      party: [makeChar({ hp: 4, max_hp: 10 })],
    }));

    expect(warnings).toHaveLength(0);
    expect(targetOf(action)).toEqual({ difficulty: 'normal' });
  });

  it('still detects healing words at hyphen-free boundaries', () => {
    expect(targetOf('Rest by the fire to recover')).toEqual({
      difficulty: 'easy',
      difficultyValue: 8,
    });
  });

  describe('typed action targets', () => {
    it('follows the adventure difficulty', () => {
      expect(targetOf('Pry open the coffer', 'easy')).toEqual({ difficulty: 'easy' });
      expect(targetOf('Pry open the coffer', 'normal')).toEqual({ difficulty: 'normal' });
      expect(targetOf('Pry open the coffer', 'hard')).toEqual({ difficulty: 'hard' });
      expect(targetOf('Pry open the coffer', 'something-else')).toEqual({ difficulty: 'normal' });
    });

    it('takes a situational target within four of the base', () => {
      expect(targetOf('Attack the dragon', 'normal', 15)).toEqual({ difficulty: 'hard', difficultyValue: 15 });
      expect(targetOf('Knock on the crawlspace entrance', 'normal', 9)).toEqual({ difficulty: 'easy', difficultyValue: 9 });
      expect(targetOf('Attack the dragon', 'hard', 18.4)).toEqual({ difficulty: 'hard', difficultyValue: 18 });
    });

    it('clamps a proposed target outside the band', () => {
      expect(targetOf('Attack the dragon', 'normal', 25)).toEqual({ difficulty: 'hard' });
      expect(targetOf('Attack the dragon', 'easy', 1)).toEqual({ difficulty: 'easy', difficultyValue: 4 });
      expect(targetOf('Attack the dragon', 'hard', 30)).toEqual({ difficulty: 'hard', difficultyValue: 20 });
    });

    it('keeps simple paths and healing easy on any adventure', () => {
      expect(targetOf('Follow the hidden path', 'hard', 18)).toEqual({ difficulty: 'easy', difficultyValue: 7 });
      expect(targetOf('Rest by the fire to recover', 'hard', 18)).toEqual({ difficulty: 'easy', difficultyValue: 8 });
    });
  });

  it('adds fallback healing when a successful healing action omitted suggestedHeal', () => {
    const turnResult = ensureSuccessfulHealingSuggestion(
      makeSession({ party: [makeChar({ name: 'Barnaby', hp: 5, max_hp: 10 })] }),
      makeAttempt(),
      makeTurnResult(),
    );

    expect(turnResult.suggestedHeal).toEqual([{ characterName: 'Barnaby', hp: 2 }]);
  });

  it('treats a shared victory feast as party-wide recovery', () => {
    const turnResult = ensureSuccessfulHealingSuggestion(
      makeSession({
        party: [
          makeChar({ id: 'hero-1', name: 'Barnaby', hp: 5, max_hp: 10 }),
          makeChar({ id: 'hero-2', name: 'Zara', hp: 7, max_hp: 10 }),
        ],
      }),
      makeAttempt({
        actionAttempt: 'Rest and share a "victory feast" to regain strength',
        actionResult: {
          success: true,
          roll: 18,
          statUsed: 'might',
          impact: 'strong',
        },
      }),
      makeTurnResult(),
    );

    expect(turnResult.suggestedHeal).toEqual([
      { characterName: 'Barnaby', hp: 4 },
      { characterName: 'Zara', hp: 4 },
    ]);
  });

  it('adds fallback revive for a downed party member', () => {
    const turnResult = ensureSuccessfulHealingSuggestion(
      makeSession({ party: [makeChar({ name: 'Zara', hp: 0, status: 'downed' })] }),
      makeAttempt({ actionAttempt: 'revive Zara' }),
      makeTurnResult(),
    );

    expect(turnResult.suggestedRevive).toEqual({ characterName: 'Zara', hp: 3 });
  });

  it('adds fallback item update when a successful enchantment names another hero item', () => {
    const swordOwner = makeChar({
      id: 'hero-2',
      name: 'Zara',
      inventory: [{
        id: 'sword-1',
        name: 'Moon Sword',
        description: 'A silver blade.',
        statBonuses: { might: 1 },
      }],
    });
    const turnResult = ensureSuccessfulEnchantmentSuggestion(
      makeSession({
        party: [makeChar({ id: 'hero-1', name: 'Barnaby' }), swordOwner],
        activeCharacterId: 'hero-1',
      }),
      makeAttempt({
        actionAttempt: 'Enchant Zara Moon Sword with bright magic',
        actionResult: {
          success: true,
          roll: 16,
          statUsed: 'magic',
          impact: 'normal',
        },
      }),
      makeTurnResult(),
    );

    expect(turnResult.suggestedInventoryUpdate).toMatchObject({
      characterName: 'Zara',
      itemName: 'Moon Sword',
      statBonuses: { might: 1, magic: 1 },
      condition: 'Enchanted',
    });
  });
});

// A healing word is a heal only when it is for the party (#543).
describe('who a heal is for', () => {
  const CHARM = 'Barnaby attempts to charm Duke Aldric, speaking softly to the wounded soul beneath his fury and asking for help restoring the bell.';
  const fight = (miaHp: number, zedHp = 10) => makeSession({
    party: [makeChar(), makeChar({ id: 'mia', name: 'Mia', hp: miaHp }), makeChar({ id: 'zed', name: 'Zed', hp: zedHp })],
    encounterState: {
      id: 'fight', name: 'The Duke', status: 'active', areas: [], round: 1,
      enemies: [{ id: 'duke', name: 'Duke Aldric', aliases: ['duke', 'aldric'], role: 'boss', hp: 20, maxHp: 20, status: 'active' }],
    },
  });
  const healed = (session: SessionState, actionAttempt: string) => ensureSuccessfulHealingSuggestion(session, makeAttempt({ actionAttempt }), makeTurnResult());

  it('warns nothing and keeps the preview target for a charm that asks for help restoring a bell', () => {
    expect(buildFreeActionWarnings(CHARM, fight(10))).toEqual([]);
    expect(getFreeActionDifficulty(CHARM, fight(10), 14)).toEqual({ difficulty: 'hard', difficultyValue: 14 });
  });

  it.each([CHARM, 'restore the bell', 'heal the duke'])('heals no hero, forces no target and gives no free pass: %s', action => {
    expect(healed(fight(3), action).suggestedHeal).toBeNull();
    expect(getFreeActionDifficulty(action, fight(3), 15)).toEqual({ difficulty: 'hard', difficultyValue: 15 });
    expect(isNoFailureDamageAction(action, fight(3))).toBe(false);
  });

  it.each(['heal Mia', 'drink a potion'])('still heals a hurt hero at target 8 with a warning: %s', action => {
    expect(getFreeActionDifficulty(action, fight(3), 15)).toEqual({ difficulty: 'easy', difficultyValue: 8 });
    expect(buildFreeActionWarnings(action, fight(3))).toEqual([expect.stringContaining('A successful roll will restore')]);
    expect(healed(fight(3), action).suggestedHeal).toEqual([{ characterName: 'Mia', hp: 2 }]);
    expect(isNoFailureDamageAction(action, fight(3))).toBe(true);
  });

  it('names the hero in the warning and heals that hero, not the most hurt one', () => {
    expect(buildFreeActionWarnings('heal Mia', fight(6, 1))).toEqual(['Healing intent detected. A successful roll will restore Mia.']);
    expect(healed(fight(6, 1), 'heal Mia').suggestedHeal).toEqual([{ characterName: 'Mia', hp: 2 }]);
    expect(buildFreeActionWarnings('heal Mia', fight(10, 1))).toEqual(['Healing intent detected, but Mia is not currently hurt.']);
  });
});

describe('dropRedundantBuffAdds', () => {
  const inspiredChar = () => makeChar({
    name: 'Barnaby',
    buffs: [{ id: 'buff-1', name: 'Inspired', kind: 'buff', description: 'Fired up.', statBonuses: { might: 1 }, remainingTurns: 2 }],
  });

  const inspiredAdd = (characterName: string) => ({
    characterName,
    name: 'Inspired',
    kind: 'buff' as const,
    description: 'Fired up.',
    statBonuses: { might: 1 },
    remainingTurns: 2,
  });

  it('drops a buff the target already carries on a non-support action', () => {
    const turnResult = dropRedundantBuffAdds(
      makeSession({ party: [inspiredChar()] }),
      makeTurnResult({ suggestedBuffAdd: [inspiredAdd('Barnaby')] }),
    );

    expect(turnResult.suggestedBuffAdd).toBeNull();
  });

  it('keeps buffs for targets that do not have them', () => {
    const turnResult = dropRedundantBuffAdds(
      makeSession({ party: [inspiredChar(), makeChar({ id: 'hero-2', name: 'Zara' })] }),
      makeTurnResult({ suggestedBuffAdd: [inspiredAdd('Barnaby'), inspiredAdd('Zara')] }),
    );

    expect(turnResult.suggestedBuffAdd).toEqual([inspiredAdd('Zara')]);
  });

  it('allows deliberate support actions to refresh an existing buff', () => {
    const turnResult = dropRedundantBuffAdds(
      makeSession({ party: [inspiredChar()] }),
      makeTurnResult({ suggestedBuffAdd: [inspiredAdd('Barnaby')] }),
      'party_boost',
    );

    expect(turnResult.suggestedBuffAdd).toEqual([inspiredAdd('Barnaby')]);
  });

  it('matches buff names case-insensitively', () => {
    const turnResult = dropRedundantBuffAdds(
      makeSession({ party: [inspiredChar()] }),
      makeTurnResult({ suggestedBuffAdd: [{ ...inspiredAdd('Barnaby'), name: 'inspired' }] }),
    );

    expect(turnResult.suggestedBuffAdd).toBeNull();
  });
});

describe('dropUnearnedBuffAdds', () => {
  const inspired = (characterName: string) => ({ characterName, name: 'Inspired', kind: 'buff' as const, description: 'Fired up.', statBonuses: { might: 1 }, remainingTurns: 2 });
  const jinxed = { characterName: 'Durogg', name: 'Jinxed', kind: 'curse' as const, description: 'Shadow luck.', statBonuses: { magic: -1 }, remainingUses: 1 };
  const attempt = (action: string, success = true): ActionAttempt => ({ actionAttempt: action, actionResult: { success, roll: 15, statUsed: 'magic' } });

  it('drops buffs an attack hands out, keeping curses from the threat', () => {
    const turnResult = dropUnearnedBuffAdds(
      makeSession(),
      attempt('Durogg attempts to unleash an arcane blast at the Arcane Sentinel'),
      makeTurnResult({ suggestedBuffAdd: [inspired('Thrull'), inspired('Grimbane'), jinxed] }),
    );

    expect(turnResult.suggestedBuffAdd).toEqual([jinxed]);
  });

  it('keeps buffs from a successful support action', () => {
    const turnResult = dropUnearnedBuffAdds(
      makeSession(),
      attempt('Carrotson bursts into an enlightening song, attempting to rally the party'),
      makeTurnResult({ suggestedBuffAdd: [inspired('Thrull')] }),
    );

    expect(turnResult.suggestedBuffAdd).toEqual([inspired('Thrull')]);
  });

  it('keeps buffs for support intents, and drops them for a failed support attempt', () => {
    expect(dropUnearnedBuffAdds(makeSession(), attempt('Pip helps out'), makeTurnResult({ suggestedBuffAdd: [inspired('Thrull')] }), 'aid_character').suggestedBuffAdd)
      .toEqual([inspired('Thrull')]);
    expect(dropUnearnedBuffAdds(makeSession(), attempt('Carrotson tries to rally the party', false), makeTurnResult({ suggestedBuffAdd: [inspired('Thrull')] })).suggestedBuffAdd)
      .toBeNull();
  });

  it('drops buffs from a support word that helps no ally, and keeps them when an ally is named', () => {
    const party = makeSession({
      party: [makeChar({ id: 'hero-1', name: 'Illindra' }), makeChar({ id: 'hero-2', name: 'Baynecrest' })],
      activeCharacterId: 'hero-1',
    });
    expect(dropUnearnedBuffAdds(party, attempt('Summon a huge fire demon to aid with opening the iron coffer'), makeTurnResult({ suggestedBuffAdd: [inspired('Baynecrest')] })).suggestedBuffAdd)
      .toBeNull();
    expect(dropUnearnedBuffAdds(party, attempt('Channel the ember into the exposed stair'), makeTurnResult({ suggestedBuffAdd: [inspired('Baynecrest')] })).suggestedBuffAdd)
      .toBeNull();
    expect(dropUnearnedBuffAdds(party, attempt('I aid Baynecrest'), makeTurnResult({ suggestedBuffAdd: [inspired('Baynecrest')] })).suggestedBuffAdd)
      .toEqual([inspired('Baynecrest')]);
  });
});

describe('limitPartyRally', () => {
  const inspired = (characterName: string) => ({ characterName, name: 'Inspired', kind: 'buff' as const, description: 'Fired up.', statBonuses: { might: 1 }, remainingTurns: 2 });
  const party = (overrides: Partial<SessionState> = {}) => makeSession({
    party: [makeChar({ id: 'hero-1', name: 'Pip' }), makeChar({ id: 'hero-2', name: 'Zara' }), makeChar({ id: 'hero-3', name: 'Bram' })],
    activeCharacterId: 'hero-1',
    sceneId: 'scene-7',
    ...overrides,
  });
  const rally = () => makeTurnResult({ suggestedBuffAdd: [inspired('Zara'), inspired('Bram')] });

  it('lets the first party rally in a scene grant its buffs and marks the scene', () => {
    const result = limitPartyRally(party(), rally(), 'party_boost');
    expect(result.suggestedBuffAdd).toEqual([inspired('Zara'), inspired('Bram')]);
    expect(result.partyRallyScope).toBe('scene:scene-7');
  });

  it('grants nothing for a second party rally in the same scene', () => {
    const session = party({ adventure: { partyRallyScope: 'scene:scene-7' } as SessionState['adventure'] });
    expect(limitPartyRally(session, rally(), 'party_boost').suggestedBuffAdd).toBeNull();
    // Buffs for several heroes count as a rally without the intent too.
    expect(limitPartyRally(session, rally()).suggestedBuffAdd).toBeNull();
  });

  it('allows a rally again in a new scene, and counts a fight as its own place', () => {
    const rallied = { partyRallyScope: 'scene:scene-6' } as SessionState['adventure'];
    expect(limitPartyRally(party({ adventure: rallied }), rally(), 'party_boost').suggestedBuffAdd).toHaveLength(2);
    const inFight = party({
      adventure: { partyRallyScope: 'scene:scene-7' } as SessionState['adventure'],
      encounterState: { id: 'enc-1', name: 'Ambush', status: 'active', round: 1, areas: [], enemies: [] },
    });
    expect(limitPartyRally(inFight, rally(), 'party_boost').partyRallyScope).toBe('encounter:enc-1');
  });

  it('leaves a single-hero blessing alone, even after a rally', () => {
    const session = party({ adventure: { partyRallyScope: 'scene:scene-7' } as SessionState['adventure'] });
    const bless = makeTurnResult({ suggestedBuffAdd: [inspired('Zara')] });
    expect(limitPartyRally(session, bless, 'bless_character')).toBe(bless);
  });
});

describe('suppressFailedSupportDamage', () => {
  const failedAttempt = (action: string) => makeAttempt({
    actionAttempt: action,
    actionResult: { success: false, roll: 1, statUsed: 'might', impact: 'extreme', difficultyTarget: 8 },
  });

  it('zeroes damage for a failed party boost', () => {
    const turnResult = suppressFailedSupportDamage(
      failedAttempt('Eytrig raises his shield, bracing the party for the peril ahead.'),
      makeTurnResult({ suggestedDamage: null }),
      isNoFailureDamageAction('Eytrig raises his shield, bracing the party for the peril ahead.', makeSession(), 'party_boost'),
    );

    expect(turnResult.suggestedDamage).toBe(0);
  });

  it('zeroes damage for a failed healing action without an intent', () => {
    const turnResult = suppressFailedSupportDamage(
      failedAttempt('Heal the wounded warrior'),
      makeTurnResult({ suggestedDamage: 2 }),
      isNoFailureDamageAction('Heal the wounded warrior', makeSession({ party: [makeChar({ class: 'Warrior' })] })),
    );

    expect(turnResult.suggestedDamage).toBe(0);
  });

  it('leaves combat failures untouched', () => {
    const turnResult = suppressFailedSupportDamage(
      failedAttempt('Strike the goblin with my axe'),
      makeTurnResult({ suggestedDamage: null }),
      isNoFailureDamageAction('Strike the goblin with my axe', makeSession()),
    );

    expect(turnResult.suggestedDamage).toBeNull();
  });

  it('does nothing on success', () => {
    const turnResult = suppressFailedSupportDamage(
      makeAttempt(),
      makeTurnResult({ suggestedDamage: null }),
      true,
    );

    expect(turnResult.suggestedDamage).toBeNull();
  });
});

describe('inferActionIntent', () => {
  const twoCharSession = () => makeSession({
    party: [
      makeChar({ id: 'hero-1', name: 'Barnaby' }),
      makeChar({ id: 'hero-2', name: 'Zara', status: 'active' }),
    ],
    activeCharacterId: 'hero-1',
  });

  it('returns undefined for a plain combat action', () => {
    expect(inferActionIntent('Strike the goblin with my sword', makeSession())).toBeUndefined();
  });

  it('returns undefined for a movement action', () => {
    expect(inferActionIntent('Sneak past the guard', makeSession())).toBeUndefined();
  });

  it('returns party_boost for a prayer targeting the whole party', () => {
    expect(inferActionIntent('Invoke a prayer to steady the party\'s resolve', makeSession())).toBe('party_boost');
  });

  it('returns party_boost for a rally action', () => {
    expect(inferActionIntent('Rally everyone with a battle cry', makeSession())).toBe('party_boost');
  });

  it('returns party_boost for inspire when no named target', () => {
    expect(inferActionIntent('Inspire the allies with a song', makeSession())).toBe('party_boost');
  });

  it('returns bless_character when a named party member is mentioned', () => {
    const session = twoCharSession();
    expect(inferActionIntent('Bless Zara before she strikes', session)).toBe('bless_character');
  });

  it('returns aid_character when aid verb and named target', () => {
    const session = twoCharSession();
    expect(inferActionIntent('Aid Zara with a distraction', session)).toBe('aid_character');
  });

  it('returns party_boost for chant targeting the whole group', () => {
    expect(inferActionIntent('Chant a war song for everyone', makeSession())).toBe('party_boost');
  });

  it('returns no intent for a support word that names no ally or party', () => {
    expect(inferActionIntent('Dedicate this victory to the gods', makeSession())).toBeUndefined();
    expect(inferActionIntent('Summon a huge fire demon to aid with opening the iron coffer', twoCharSession())).toBeUndefined();
    expect(inferActionIntent('Channel the ember into the exposed stair', twoCharSession())).toBeUndefined();
  });

  it('returns improve_item when enchanting a carried item', () => {
    const sessionWithItem = makeSession({
      party: [makeChar({ inventory: [{ id: 'i1', name: 'Iron Shield', description: 'A sturdy shield.', consumable: false, transferable: true }] })],
    });
    expect(inferActionIntent('Enchant the Iron Shield with protective runes', sessionWithItem)).toBe('improve_item');
  });

  it('returns undefined for healing actions (handled separately)', () => {
    expect(inferActionIntent('Heal the wounded warrior', makeSession())).toBeUndefined();
  });
});
