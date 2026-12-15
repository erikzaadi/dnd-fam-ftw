import type { AdventureFormat, Difficulty, GameMode } from '../types';

// Choices offered by the campaign wizard's basic steps.

export const DIFFICULTY_OPTIONS: Array<{ id: Difficulty; label: string; description: string }> = [
  { id: 'easy', label: 'Easy', description: 'Rolls target ~8. Fail = -1 HP. Good for younger players or a chill adventure.' },
  { id: 'normal', label: 'Normal', description: 'Rolls target ~12. Fail = -2 HP. The intended experience.' },
  { id: 'hard', label: 'Hard', description: 'Rolls target ~16. Fail = -3 HP. Punishing. Heroes earn every victory.' },
];

export const PACING_OPTIONS: Array<{ id: GameMode; label: string; description: string }> = [
  { id: 'cinematic', label: 'Cinematic', description: 'Rich story, world-building, and character moments. Combat is rare and meaningful.' },
  { id: 'balanced', label: 'Balanced', description: 'A mix of story and action. Expect a challenge every 4-5 turns. The default experience.' },
  { id: 'fast', label: 'Fast', description: 'High stakes from the start. A fight or challenge appears every 2 turns.' },
  { id: 'zug-ma-geddon', label: 'ZUG-MA-GEDDON', description: 'STRAIGHT TO BATTLE. Every turn is chaos. Not for the faint of heart.' },
];

export const LENGTH_OPTIONS: Array<{ id: AdventureFormat; label: string; description: string }> = [
  { id: 'one_evening', label: 'One evening', description: 'An adventure for tonight, with a beginning, a finale, and an ending.' },
  { id: 'long_lived', label: 'Long-lived world', description: 'Keeps going across game nights, with no automatic ending. Heroes earn XP and level up.' },
];

export const difficultyLabel = (id: Difficulty) => DIFFICULTY_OPTIONS.find(option => option.id === id)?.label ?? id;
export const pacingLabel = (id: GameMode) => PACING_OPTIONS.find(option => option.id === id)?.label ?? id;
export const lengthLabel = (id: AdventureFormat) => LENGTH_OPTIONS.find(option => option.id === id)?.label ?? id;
