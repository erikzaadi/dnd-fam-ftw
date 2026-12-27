import { describe, expect, it } from 'vitest';
import type { ActionAttempt, Character, EncounterState, SessionOperation, SessionSnapshot, TurnResult } from '../types.js';
import type { GetOperationView } from './schemas.js';
import { renderAdventureText, renderOperationText, renderPreviewText, toAdventureView, toCombatView, toEncounterView, toMcpOperation, toMcpTurn, toPreviewView } from './projection.js';

const encounter = (overrides: Partial<EncounterState> = {}): EncounterState => ({
  id: 'enc-1',
  name: 'The Moonstone Guardian',
  status: 'active',
  round: 2,
  objective: 'Break the cracked moonstone',
  areas: [],
  enemies: [{
    id: 'guardian',
    name: 'Guardian',
    role: 'boss',
    hp: 1,
    maxHp: 33,
    status: 'active',
    traits: ['stone skin'],
    weaknesses: [
      { id: 'w1', label: 'cracked moonstone', revealed: true },
      { id: 'w2', label: 'secret rune', revealed: false },
      { id: 'w3', label: 'shattered eye', revealed: true, broken: true },
    ],
  }],
  ...overrides,
});

describe('toEncounterView', () => {
  it('lists only discovered, unbroken weaknesses, like the encounter panel', () => {
    expect(toEncounterView(encounter()).enemies[0].knownWeaknesses).toEqual(['cracked moonstone']);
  });
});

describe('toCombatView', () => {
  it('describes the foes when a fight starts, without hidden weaknesses', () => {
    const view = toCombatView(encounter({ round: 1 }), true);
    expect(view).toMatchObject({ started: true, ended: false, outcome: 'active' });
    const text = view.summary.join('\n');
    expect(text).toContain('A fight begins: The Moonstone Guardian.');
    expect(text).toContain('Goal: Break the cracked moonstone');
    expect(text).toContain('Guardian, a boss with 1/33 HP: stone skin; weak to cracked moonstone.');
    expect(text).not.toContain('secret rune');
  });

  it('reports remaining health while a fight goes on', () => {
    const view = toCombatView(encounter(), false);
    expect(view.summary).toEqual(['The Moonstone Guardian, round 2: Guardian has 1/33 HP left.']);
  });

  it('reports the outcome when a fight ends', () => {
    const ended = encounter({ status: 'defeated' });
    ended.enemies[0] = { ...ended.enemies[0], hp: 0, status: 'defeated' };
    const view = toCombatView(ended, false);
    expect(view).toMatchObject({ ended: true, outcome: 'defeated' });
    expect(view.summary).toEqual(['The fight is over (The Moonstone Guardian): Guardian is defeated.']);
  });
});

const hero: Character = {
  id: 'mia', name: 'Mia', class: 'Knight', species: 'Human', quirk: '', hp: 10, max_hp: 10, status: 'active',
  stats: { might: 5, magic: 2, mischief: 1 },
  inventory: [
    { id: 'i1', name: 'Iron Sword', description: '', statBonuses: { might: 1 } },
    { id: 'i2', name: 'Wand', description: '', statBonuses: { magic: 2 } },
  ],
  buffs: [{ id: 'b1', name: 'Inspired', description: '', statBonuses: { might: 1 } }],
};

describe('roll breakdown', () => {
  const play = (actionResult: ActionAttempt['actionResult']) => {
    const turn = toMcpTurn({
      narration: 'It happens.', choices: [], imagePrompt: null, imageSuggested: false, characterId: 'mia',
      lastAction: { actionAttempt: 'Lift the gate', actionResult },
    }, [hero]);
    const text = renderOperationText({ operation: { id: 'o', kind: 'action', status: 'completed' }, turns: [turn] } as unknown as GetOperationView);
    return { action: turn.action, text };
  };

  it('names every part that is not zero, with the total', () => {
    const { action, text } = play({
      success: true, roll: 7, statUsed: 'might', statBonus: 5, helperBonus: 2, helperCharacterName: 'Pip',
      characterBonus: 1, characterBonusLabel: 'social edge', difficultyTarget: 12,
    });
    expect(action).toMatchObject({
      roll: 7, total: 15, target: 12,
      bonuses: [
        { label: 'might', amount: 5, reason: null },
        { label: 'help from Pip', amount: 2, reason: null },
        { label: 'social edge', amount: 1, reason: 'a social move like talking, helping or healing' },
      ],
    });
    expect(text).toContain('Mia tried: Lift the gate -> rolled 7, +5 might, +2 help from Pip, +1 social edge (a social move like talking, helping or healing) = 15 vs 12, success.');
  });

  it('says a natural 20 succeeded under the target, and shows curses as a minus', () => {
    const { text } = play({ success: true, roll: 20, statUsed: 'might', statBonus: 1, buffBonus: -2, buffBonusLabel: 'Jinxed', difficultyTarget: 22 });
    expect(text).toContain('-> rolled a natural 20, +1 might, -2 Jinxed = 19 vs 22, success.');
  });

  it('has no dice for a turn without a roll', () => {
    const { action, text } = play({ success: true, roll: 0, statUsed: 'none' });
    expect(action).toMatchObject({ total: null, bonuses: [] });
    expect(text).toContain('Mia tried: Lift the gate -> success.');
    expect(text).not.toContain('rolled');
  });
});

describe('level-ups and the Celebrate line (#563)', () => {
  const turnWith = (overrides: Partial<TurnResult>): TurnResult => ({
    id: 7, narration: 'The goblins flee.', choices: [], imagePrompt: null, imageSuggested: false, characterId: 'mia', ...overrides,
  });
  const levelUp = { levelChanges: [{ characterId: 'mia', characterName: 'Mia', newLevel: 4, maxHpGain: 2 }] };
  const rolled = (roll: number): Partial<TurnResult> => ({ lastAction: { actionAttempt: 'Swing', actionResult: { success: roll !== 1, roll, statUsed: 'might', statBonus: 5 } } });
  const operationText = (turn: TurnResult) =>
    renderOperationText({ operation: { id: 'o', kind: 'action', status: 'completed' }, turns: [toMcpTurn(turn, [hero])] } as unknown as GetOperationView);

  it('reports a level-up as a change and in levelUps', () => {
    const turn = toMcpTurn(turnWith(levelUp), [hero]);
    expect(turn.levelUps).toEqual([{ heroName: 'Mia', level: 4 }]);
    expect(turn.changes).toContain('Mia reached level 4 (+2 max HP)');
    expect(toMcpTurn(turnWith({}), [hero]).levelUps).toEqual([]);
  });

  it('asks get_operation for one short cheer on a level-up', () => {
    const text = operationText(turnWith(levelUp));
    expect(text).toContain("Celebrate: Mia reached level 4. Cheer once in your own voice, short, like 'HUZZAH!', then present the story.");
    expect(text.match(/Celebrate:/g)).toHaveLength(1);
  });

  it('cheers for a rolled natural 20 only, never a natural 1 or an unrolled action', () => {
    expect(operationText(turnWith(rolled(20)))).toContain("Celebrate: Mia rolled a natural 20. Cheer once in your own voice, short, like 'Natural 20!'");
    expect(operationText(turnWith({ ...rolled(20), ...levelUp }))).toContain('Celebrate: Mia rolled a natural 20; Mia reached level 4.');
    expect(operationText(turnWith(rolled(1)))).not.toContain('Celebrate');
    expect(operationText(turnWith(rolled(14)))).not.toContain('Celebrate');
    expect(operationText(turnWith({ lastAction: { actionAttempt: 'Wave', actionResult: { success: true, roll: 20, statUsed: 'none' } } }))).not.toContain('Celebrate');
  });

  it('shows the level-up in get_adventure history without a Celebrate line', () => {
    const snapshot = {
      session: { id: 's', displayName: 'Goblin Kitchen', turn: 3, party: [hero], activeCharacterId: 'mia', adventure: { format: 'long_lived', status: 'active' } },
      revision: 3,
      history: [turnWith({ ...rolled(20), ...levelUp })],
      activeOperation: null,
      latestOperation: null,
    } as unknown as SessionSnapshot;
    const text = renderAdventureText(toAdventureView(snapshot));
    expect(text).toContain('Changes: Mia reached level 4 (+2 max HP)');
    expect(text).not.toContain('Celebrate');
  });
});

describe('the active hero in get_adventure', () => {
  const view = (session: Record<string, unknown>) => toAdventureView({
    session: { id: 's', displayName: 'Goblin Kitchen', turn: 3, party: [{ ...hero, playedBy: 'ai' }], activeCharacterId: 'mia', ...session },
    revision: 3, history: [], activeOperation: null, latestOperation: null,
  } as unknown as SessionSnapshot);
  const nobody = { activeHeroId: null, activeHeroName: null, activeHeroIsAi: false };

  it('names the hero who is up while the adventure runs', () => {
    expect(view({ adventure: { status: 'active' } })).toMatchObject({ activeHeroId: 'mia', activeHeroName: 'Mia', activeHeroIsAi: true });
  });

  it('names nobody once the adventure is completed or the game is over', () => {
    expect(view({ adventure: { status: 'completed' } })).toMatchObject(nobody);
    expect(view({ adventure: { status: 'active' }, gameOver: true })).toMatchObject(nobody);
  });
});

describe('timestamps', () => {
  it('says in UTC when a turn was committed, or null when it is not known', () => {
    const turn: TurnResult = { id: 7, narration: 'The goblins flee.', choices: [], imagePrompt: null, imageSuggested: false };
    expect(toMcpTurn({ ...turn, createdAt: '2026-12-26 18:30:05' }, []).createdAt).toBe('2026-12-26T18:30:05.000Z');
    expect(toMcpTurn(turn, []).createdAt).toBeNull();
  });

  it('says when an operation was accepted, changed and done', () => {
    const operation = (status: SessionOperation['status']): SessionOperation => ({
      id: 'o', requestId: 'r', kind: 'action', status, baseRevision: 1, createdAt: '2026-12-26 18:30:00', updatedAt: '2026-12-26 18:30:05',
    });
    const times = { createdAt: '2026-12-26T18:30:00.000Z', updatedAt: '2026-12-26T18:30:05.000Z' };
    expect(toMcpOperation(operation('running'))).toMatchObject({ ...times, completedAt: null });
    expect(toMcpOperation(operation('completed'))).toMatchObject({ ...times, completedAt: times.updatedAt });
    expect(toMcpOperation(operation('failed'))).toMatchObject({ ...times, completedAt: times.updatedAt });
  });
});

describe('toPreviewView', () => {
  it('lists the stat, item bonuses for that stat by name, and active buffs', () => {
    const view = toPreviewView({
      originalAction: 'lift', interpretedAction: 'Mia lifts the gate', stat: 'might', difficulty: 'normal', difficultyValue: 12, warnings: [],
      helperBonus: 2, helperCharacterName: 'Pip', characterBonus: 2, characterBonusLabel: 'social edge', characterBonusReason: 'a social move, "heal"',
    }, 1, hero, true);
    expect(view.bonuses).toEqual(['+5 might', '+1 might from Iron Sword', '+1 Inspired', '+2 help from Pip', '+2 social edge (a social move, "heal")']);
    expect(renderPreviewText(view)).toContain('Bonuses: +5 might; +1 might from Iron Sword; +1 Inspired; +2 help from Pip');
  });
});
