import { describe, expect, it } from 'vitest';
import type { SessionState, TurnResult } from '../types.js';
import { buildDeterministicEpilogue, buildEpiloguePrompt } from './adventureConclusionService.js';

describe('buildDeterministicEpilogue', () => {
  it('keeps hero and place names capitalized', () => {
    const session = {
      displayName: 'The Lost Crown',
      party: [{ id: 'z', name: 'Zara' }],
      adventure: { objective: 'Find the crown of Eldoria.', participatingHeroIds: ['z'] },
    } as unknown as SessionState;
    const history = [{ characterId: 'z', lastAction: { actionAttempt: 'Zara casts a fireball at the Shadow of Eldoria', actionResult: { success: true, roll: 15, statUsed: 'magic' } } }] as unknown as TurnResult[];
    const text = buildDeterministicEpilogue(session, history, 'success');
    expect(text).toContain('"Find the crown of Eldoria", done');
    expect(text).toContain('Zara will be remembered for this: "Zara casts a fireball at the Shadow of Eldoria".');
  });
});

describe('buildEpiloguePrompt', () => {
  const promptFor = (...playedBy: Array<'ai' | 'family'>) => buildEpiloguePrompt({
    displayName: 'Death By Paperwork',
    party: playedBy.map((by, i) => ({ id: `h${i}`, name: `Hero${i}`, playedBy: by })),
  } as unknown as SessionState, [], 'success');

  it('says one person played and never to speak of "the family" with one family hero', () => {
    const prompt = promptFor('family', 'ai', 'ai');
    expect(prompt).toContain('"familyHeroes":1,"heroesPlayedByAi":["Hero1","Hero2"]');
    expect(prompt).toContain('never of "the family" or "the players"');
    expect(prompt).not.toContain('family fantasy game-night');
  });

  it('keeps the family wording with two family heroes', () => {
    const prompt = promptFor('family', 'family', 'ai');
    expect(prompt).toContain('Write the ending of a family fantasy game-night adventure');
    expect(prompt).not.toContain('One person played');
    expect(prompt).not.toContain('familyHeroes');
  });
});
