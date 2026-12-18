import { describe, expect, it } from 'vitest';
import { aiPlayedLine } from './aiHeroTurn';
import type { Character, TurnResult } from '../types';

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
