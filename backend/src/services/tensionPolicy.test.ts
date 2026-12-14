import { describe, expect, it } from 'vitest';
import type { EncounterState, SessionState, TensionLevel } from '../types.js';
import { applyTensionPolicy, type TensionPolicyInput } from './tensionPolicy.js';

type PolicyState = Pick<SessionState, 'encounterState' | 'party' | 'gameMode'>;

const party = (hp = 8): SessionState['party'] => [{
  id: 'char-pip',
  name: 'Pip',
  class: 'Rogue',
  species: 'Halfling',
  quirk: 'Always hungry',
  hp,
  max_hp: 10,
  status: 'active',
  stats: { might: 2, magic: 1, mischief: 4 },
  inventory: [],
}];

const encounter = (status: EncounterState['status'], pausedTurns?: number): EncounterState => ({
  id: 'enc-1',
  name: 'Goblin ambush',
  status,
  enemies: [],
  ...(pausedTurns !== undefined && { pausedTurns }),
} as unknown as EncounterState);

const state = (overrides: Partial<PolicyState> = {}): PolicyState => ({ party: party(), ...overrides });

const turn = (overrides: Partial<TensionPolicyInput> & { success?: boolean } = {}): TensionLevel => {
  const { success = false, ...rest } = overrides;
  return applyTensionPolicy({
    proposed: 'high',
    previousLevels: ['medium'],
    previousSession: state(),
    newState: state(),
    attempt: { actionResult: { success, roll: success ? 18 : 3, statUsed: 'might' } },
    ...rest,
  });
};

describe('applyTensionPolicy', () => {
  it('does not open the adventure at high', () => {
    expect(turn({ previousLevels: [], isOpening: true })).toBe('medium');
    expect(turn({ previousLevels: [], isOpening: true, proposed: 'low' })).toBe('low');
  });

  it('opens at high when an encounter starts on the first turn', () => {
    expect(turn({ previousLevels: [], newState: state({ encounterState: encounter('active') }) })).toBe('high');
  });

  it('is high during an active encounter', () => {
    const active = state({ encounterState: encounter('active') });
    expect(turn({ proposed: 'low', previousLevels: ['low'], previousSession: active, newState: active, success: true })).toBe('high');
  });

  it('is high on the turn an encounter starts, even from low', () => {
    expect(turn({ previousLevels: ['low'], newState: state({ encounterState: encounter('active') }) })).toBe('high');
  });

  it.each(['defeated', 'fled', 'surrendered', 'resolved'] as const)('resets to medium when an encounter ends as %s', (status) => {
    expect(turn({
      previousLevels: ['high', 'high', 'high'],
      previousSession: state({ encounterState: encounter('active') }),
      newState: state({ encounterState: encounter(status) }),
    })).toBe('medium');
  });

  it('resets to medium when the ended encounter was already archived', () => {
    expect(turn({ proposed: 'low', previousLevels: ['high'], previousSession: state({ encounterState: encounter('active') }) })).toBe('medium');
  });

  it('rises at most one step per turn', () => {
    expect(turn({ previousLevels: ['low'], newState: state({ party: party(6) }) })).toBe('medium');
  });

  it('does not lock high after one failed roll', () => {
    const hurt = state({ party: party(6) });
    // The failure with damage may raise the level once.
    expect(turn({ previousLevels: ['medium'], newState: hurt })).toBe('high');
    // A calm success afterwards brings it down even when the narrator still says high.
    expect(turn({ previousLevels: ['medium', 'high'], success: true })).toBe('medium');
  });

  it('steps down one level per calm success', () => {
    expect(turn({ previousLevels: ['high'], success: true })).toBe('medium');
    expect(turn({ proposed: 'medium', previousLevels: ['high', 'medium'], success: true })).toBe('low');
    expect(turn({ proposed: 'low', previousLevels: ['medium', 'low'], success: true })).toBe('low');
  });

  it('still drops after a success when the narrator proposes a lower level', () => {
    expect(turn({ proposed: 'low', previousLevels: ['medium'], success: true })).toBe('low');
  });

  it('rises one step after a success that reveals a new danger', () => {
    expect(turn({ proposed: 'medium', previousLevels: ['low'], success: true })).toBe('medium');
    expect(turn({ proposed: 'high', previousLevels: ['low'], success: true })).toBe('medium');
    expect(turn({ proposed: 'high', previousLevels: ['low', 'medium'], success: true })).toBe('high');
  });

  it('keeps the high cap for raised successes', () => {
    expect(turn({ proposed: 'high', previousLevels: ['medium', 'high', 'high'], success: true })).toBe('medium');
  });

  it('treats a heal as calm even when the narrator raises the level', () => {
    expect(turn({ proposed: 'high', previousLevels: ['medium'], previousSession: state({ party: party(5) }), success: true })).toBe('low');
  });

  it('treats a heal as calm', () => {
    expect(turn({ previousLevels: ['high'], previousSession: state({ party: party(5) }) })).toBe('medium');
  });

  it('treats the rest step of a paused encounter as calm', () => {
    const paused = state({ encounterState: encounter('active', 1) });
    expect(turn({ previousLevels: ['high'], previousSession: paused, newState: paused })).toBe('medium');
  });

  it('treats a failure with no damage and no raise as calm', () => {
    expect(turn({ proposed: 'high', previousLevels: ['high'] })).toBe('medium');
  });

  it('keeps the proposal when it is lower than the step allows', () => {
    expect(turn({ proposed: 'low', previousLevels: ['high'], newState: state({ party: party(6) }) })).toBe('low');
  });

  it('caps high at two turns in a row outside an encounter', () => {
    const hurt = state({ party: party(6) });
    expect(turn({ previousLevels: ['medium', 'high'], newState: hurt })).toBe('high');
    expect(turn({ previousLevels: ['medium', 'high', 'high'], newState: hurt })).toBe('medium');
  });

  it('keeps zug-ma-geddon at high', () => {
    expect(turn({ proposed: 'low', previousLevels: ['high', 'high'], newState: state({ gameMode: 'zug-ma-geddon' }), success: true })).toBe('high');
  });

  it('treats an unknown proposal as medium', () => {
    expect(turn({ proposed: undefined, previousLevels: ['medium'], newState: state({ party: party(6) }) })).toBe('medium');
  });
});
