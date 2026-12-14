import { describe, expect, it } from 'vitest';
import { openingState, showsOriginOnLoad } from './originView';

describe('showsOriginOnLoad', () => {
  it('shows on the first load of the opening turn, as before', () => {
    expect(showsOriginOnLoad({ initial: true, wasEmpty: true, turns: 1, hasOriginStory: false })).toBe(true);
    expect(showsOriginOnLoad({ initial: false, wasEmpty: true, turns: 1, hasOriginStory: true })).toBe(true);
  });

  it('shows before the opening turn once the origin story is stored', () => {
    expect(showsOriginOnLoad({ initial: true, wasEmpty: true, turns: 0, hasOriginStory: true })).toBe(true);
  });

  it('waits when neither the story nor the opening turn is in', () => {
    expect(showsOriginOnLoad({ initial: true, wasEmpty: true, turns: 0, hasOriginStory: false })).toBe(false);
  });

  it('does not show for an adventure already under way', () => {
    expect(showsOriginOnLoad({ initial: true, wasEmpty: true, turns: 4, hasOriginStory: true })).toBe(false);
    expect(showsOriginOnLoad({ initial: false, wasEmpty: false, turns: 1, hasOriginStory: true })).toBe(false);
  });
});

describe('openingState', () => {
  it('is ready once a turn is in, pending before, failed on an error', () => {
    expect(openingState(1, null)).toBe('ready');
    expect(openingState(1, 'old error')).toBe('ready');
    expect(openingState(0, null)).toBe('pending');
    expect(openingState(0, 'The DM lost the thread')).toBe('failed');
  });
});
