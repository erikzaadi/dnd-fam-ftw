import type { Character, TurnResult } from '../types';

// Marks a turn the AI played for its AI hero (#376), so the log tells it apart from family turns.
export const aiPlayedLine = (turn: TurnResult, party: Character[]): string => {
  if (!turn.playedByAi) {
    return '';
  }
  const hero = turn.characterId ? party.find(c => c.id === turn.characterId) : undefined;
  return hero ? `[AI played ${hero.name}'s turn]` : '[AI played this turn]';
};
