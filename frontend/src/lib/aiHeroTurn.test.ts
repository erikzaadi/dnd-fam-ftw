import { describe, expect, it } from 'vitest';
import { aiHeroTurnState, aiPlayedLine, isLetAiActCommand } from './aiHeroTurn';
import type { Character, Session, TurnResult } from '../types';

const turn = (overrides: Partial<TurnResult> = {}): TurnResult => ({
  narration: 'Something happens.',
  choices: [],
  imagePrompt: null,
  imageSuggested: false,
  ...overrides,
});

const party = [{ id: 'char-2', name: 'Bramble' }] as Character[];

describe('aiPlayedLine', () => {
  it('names the AI hero whose turn the AI played', () => {
    expect(aiPlayedLine(turn({ characterId: 'char-2', playedByAi: true }), party)).toBe("[AI played Bramble's turn]");
  });

  it('still marks an AI turn whose hero is no longer in the party', () => {
    expect(aiPlayedLine(turn({ characterId: 'gone', playedByAi: true }), party)).toBe('[AI played this turn]');
  });

  it('says nothing for a family turn', () => {
    expect(aiPlayedLine(turn({ characterId: 'char-2' }), party)).toBe('');
  });
});

describe('aiHeroTurnState', () => {
  const family = { id: 'char-1', name: 'Grom', status: 'active' } as Character;
  const healer = { id: 'char-2', name: 'Bramble', status: 'active', playedBy: 'ai', aiRole: 'healer' } as Character;
  const session = (overrides: Partial<Session> = {}): Session => ({
    id: 's1',
    activeCharacterId: 'char-2',
    party: [family, healer],
    ...overrides,
  }) as Session;
  const history = [turn({ id: 9 })];

  it('returns the AI hero who is up, keyed by the latest turn', () => {
    expect(aiHeroTurnState(session(), history)).toEqual({ hero: healer, key: 's1:9:char-2', familyHeroesDown: false });
  });

  it('is null while a family hero is up, or when the adventure is over', () => {
    expect(aiHeroTurnState(session({ activeCharacterId: 'char-1' }), history)).toBeNull();
    expect(aiHeroTurnState(session({ gameOver: true }), history)).toBeNull();
    expect(aiHeroTurnState(null, history)).toBeNull();
  });

  it('says when every family hero is down', () => {
    const downed = session({ party: [{ ...family, status: 'downed' }, healer] });
    expect(aiHeroTurnState(downed, history)?.familyHeroesDown).toBe(true);
  });
});

describe('isLetAiActCommand', () => {
  const hero = { name: 'Bramble Thornfoot' };

  it.each(['go', 'Go!', 'act now', 'let the AI act', 'let Bramble act', 'let bramble thornfoot act', 'Bramble, go.'])('lets the AI hero act on %s', text => {
    expect(isLetAiActCommand(text, hero)).toBe(true);
  });

  it.each(['go left', 'I go to the door', 'bramble heals grom'])('treats %s as an action', text => {
    expect(isLetAiActCommand(text, hero)).toBe(false);
  });
});
