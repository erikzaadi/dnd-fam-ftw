import { describe, expect, it } from 'vitest';
import { findOverusedPhrases } from './overusedPhrases.js';

describe('findOverusedPhrases', () => {
  const narrations = [
    'Ash rises from the vent as Pip pries the panel loose. Cold air spills from the First Hearth. Pip, what do you try?',
    'The stair groans. Ash rises past the lanterns while cold air bites at Zara\'s fingers near the First Hearth. Zara, what do you try?',
    'A seam splits the wall and ash rises in thin threads toward the First Hearth. Bram, what do you try?',
  ];

  it('finds motifs repeated across recent narrations', () => {
    const phrases = findOverusedPhrases(narrations, ['Pip', 'Zara', 'Bram']);
    expect(phrases).toContain('ash rises');
    expect(phrases).toContain('cold air');
  });

  it('never reports hero, NPC or place names', () => {
    const phrases = findOverusedPhrases(narrations, ['Pip', 'Zara', 'Bram']);
    expect(phrases.join(' | ')).not.toMatch(/pip|zara|bram|first hearth|hearth/);
  });

  it('skips phrases that start or end with a filler word', () => {
    const phrases = findOverusedPhrases(narrations, ['Pip', 'Zara', 'Bram']);
    expect(phrases).not.toContain('what do you try');
    expect(phrases).not.toContain('from the');
  });

  it('keeps the longest form of a repeated phrase', () => {
    const phrases = findOverusedPhrases([
      'Ash streams upward through the flue.',
      'Again ash streams upward past the grate.',
    ]);
    expect(phrases).toContain('ash streams upward');
    expect(phrases).not.toContain('ash streams');
    expect(phrases).not.toContain('streams upward');
  });

  it('needs at least two narrations', () => {
    expect(findOverusedPhrases(['Cold air, cold air, cold air.'])).toEqual([]);
  });
});
