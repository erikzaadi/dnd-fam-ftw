import { describe, expect, it } from 'vitest';
import type { ActionAttempt, Character, EncounterState } from '../types.js';
import type { GetOperationView } from './schemas.js';
import { renderOperationText, renderPreviewText, toCombatView, toEncounterView, toMcpTurn, toPreviewView } from './projection.js';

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
      bonuses: [{ label: 'might', amount: 5 }, { label: 'help from Pip', amount: 2 }, { label: 'social edge', amount: 1 }],
    });
    expect(text).toContain('Mia tried: Lift the gate -> rolled 7, +5 might, +2 help from Pip, +1 social edge = 15 vs 12, success.');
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

describe('toPreviewView', () => {
  it('lists the stat, item bonuses for that stat by name, and active buffs', () => {
    const view = toPreviewView({
      originalAction: 'lift', interpretedAction: 'Mia lifts the gate', stat: 'might', difficulty: 'normal', difficultyValue: 12, warnings: [],
      helperBonus: 2, helperCharacterName: 'Pip',
    }, 1, hero, true);
    expect(view.bonuses).toEqual(['+5 might', '+1 might from Iron Sword', '+1 Inspired', '+2 help from Pip']);
    expect(renderPreviewText(view)).toContain('Bonuses: +5 might; +1 might from Iron Sword; +1 Inspired; +2 help from Pip');
  });
});
