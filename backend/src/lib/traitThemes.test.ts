import { describe, expect, it } from 'vitest';
import { MAX_TRAIT_THEMES_CHARS, parseTraitThemes } from './traitThemes.js';

describe('parseTraitThemes', () => {
  it('reads the section up to the next section label', () => {
    const brief = [
      'TREASURE: A bell that never rusts.',
      'TRAIT THEMES: The Bell Order teaches sound magic.',
      'Forest spirits bless those who protect the grove.',
      'STAGES: Early - | Mid - | Climax -',
      'DM NOTE: Keep it moving.',
    ].join('\n');
    expect(parseTraitThemes(brief)).toBe('The Bell Order teaches sound magic. Forest spirits bless those who protect the grove.');
  });

  it('accepts Markdown bold, list items and a section at the end of the brief', () => {
    const brief = 'PREMISE: Save the grove.\n\n**TRAIT THEMES:**\n- the Bell Order teaches sound magic\n- forest spirits bless grove keepers';
    expect(parseTraitThemes(brief)).toBe('- the Bell Order teaches sound magic - forest spirits bless grove keepers');
  });

  it('stops before the encounter seeds block', () => {
    expect(parseTraitThemes('TRAIT THEMES: tide singers\nENCOUNTER_SEEDS:\n[]')).toBe('tide singers');
  });

  it('returns null without the section, or when it is empty', () => {
    expect(parseTraitThemes(undefined)).toBeNull();
    expect(parseTraitThemes('PREMISE: Save the grove.\nDM NOTE: Be kind.')).toBeNull();
    expect(parseTraitThemes('TRAIT THEMES:\nDM NOTE: Be kind.')).toBeNull();
  });

  it('caps long sections', () => {
    const themes = parseTraitThemes(`TRAIT THEMES: ${'sound magic '.repeat(100)}`);
    expect(themes?.length).toBe(MAX_TRAIT_THEMES_CHARS);
    expect(themes?.endsWith('...')).toBe(true);
  });
});
