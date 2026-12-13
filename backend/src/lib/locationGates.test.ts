import { describe, expect, it } from 'vitest';
import { lockedLocationGates, parseLocationGates } from './locationGates.js';

const brief = `PREMISE: Find the lost lantern before the long night.
LOCATIONS: 1) Willow Market - a busy square; 2) The Mansion (level 3+) - a creaky house on the hill; 3) Sunken Vault (Level 6 and up)
- **Ember Spire** (lvl 9 or higher): the dragon's roost
SECRETS: The mayor hides a key.`;

describe('parseLocationGates', () => {
  it('reads gated places in the common brief styles', () => {
    expect(parseLocationGates(brief)).toEqual([
      { name: 'The Mansion', minLevel: 3 },
      { name: 'Sunken Vault', minLevel: 6 },
      { name: 'Ember Spire', minLevel: 9 },
    ]);
  });

  it('returns nothing for a brief without gates', () => {
    expect(parseLocationGates('LOCATIONS: Willow Market, The Mansion, Sunken Vault')).toEqual([]);
    expect(parseLocationGates(undefined)).toEqual([]);
    expect(parseLocationGates('')).toEqual([]);
  });

  it('ignores levels outside 1 to 10 and keeps the first mention of a place', () => {
    expect(parseLocationGates('Moon Gate (level 12+)\nThe Mansion (level 3+)\nThe Mansion (level 5+)')).toEqual([
      { name: 'The Mansion', minLevel: 3 },
    ]);
  });

  it('skips a gate with no readable place name', () => {
    expect(parseLocationGates('LOCATIONS: (level 3+)')).toEqual([]);
  });
});

describe('lockedLocationGates', () => {
  const party = (...levels: number[]) => levels.map(level => ({ level }));

  it('lists the places above the party average level in long-lived adventures', () => {
    expect(lockedLocationGates(brief, 'long_lived', party(1, 2)).map(gate => gate.name)).toEqual(['The Mansion', 'Sunken Vault', 'Ember Spire']);
    expect(lockedLocationGates(brief, 'long_lived', party(3, 4)).map(gate => gate.name)).toEqual(['Sunken Vault', 'Ember Spire']);
    expect(lockedLocationGates(brief, 'long_lived', party(10))).toEqual([]);
  });

  it('ignores gates in one-evening adventures', () => {
    expect(lockedLocationGates(brief, 'one_evening', party(1))).toEqual([]);
    expect(lockedLocationGates(brief, undefined, party(1))).toEqual([]);
  });
});
