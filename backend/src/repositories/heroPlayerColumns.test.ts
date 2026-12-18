import { describe, expect, it } from 'vitest';
import { partyKeepsFamilyHero } from '@dnd-fam-ftw/shared';
import { readHeroPlayer, writeHeroPlayer } from './heroPlayerColumns.js';

describe('hero player columns', () => {
  it('reads a family hero, or a row from before AI heroes, with neither field', () => {
    expect(readHeroPlayer({ played_by: 'family', ai_role: null })).toEqual({});
    expect(readHeroPlayer({})).toEqual({});
    expect(readHeroPlayer({ played_by: 'family', ai_role: 'healer' })).toEqual({});
  });

  it('reads an AI hero with its role, and an unknown role as the helper role', () => {
    expect(readHeroPlayer({ played_by: 'ai', ai_role: 'tank' })).toEqual({ playedBy: 'ai', aiRole: 'tank' });
    expect(readHeroPlayer({ played_by: 'ai', ai_role: 'bard' })).toEqual({ playedBy: 'ai', aiRole: 'helper' });
    expect(readHeroPlayer({ played_by: 'ai', ai_role: null })).toEqual({ playedBy: 'ai', aiRole: 'helper' });
  });

  it('writes a family hero without a role, and an AI hero with one', () => {
    expect(writeHeroPlayer({})).toEqual({ played_by: 'family', ai_role: null });
    expect(writeHeroPlayer({ playedBy: 'family', aiRole: 'healer' })).toEqual({ played_by: 'family', ai_role: null });
    expect(writeHeroPlayer({ playedBy: 'ai', aiRole: 'healer' })).toEqual({ played_by: 'ai', ai_role: 'healer' });
    expect(writeHeroPlayer({ playedBy: 'ai' })).toEqual({ played_by: 'ai', ai_role: 'helper' });
  });
});

describe('partyKeepsFamilyHero', () => {
  it('needs one family hero in a party that has heroes', () => {
    expect(partyKeepsFamilyHero([])).toBe(true);
    expect(partyKeepsFamilyHero([{}, { playedBy: 'ai' }])).toBe(true);
    expect(partyKeepsFamilyHero([{ playedBy: 'family' }])).toBe(true);
    expect(partyKeepsFamilyHero([{ playedBy: 'ai' }, { playedBy: 'ai' }])).toBe(false);
  });
});
