import { describe, expect, it } from 'vitest';
import { nextCardIndex } from './cardNavigation';

describe('nextCardIndex', () => {
  it('moves between cards with arrows and h/j/k/l', () => {
    expect(nextCardIndex({ key: 'ArrowRight', current: 0, count: 3, focusOnPage: false })).toBe(1);
    expect(nextCardIndex({ key: 'j', current: 1, count: 3, focusOnPage: false })).toBe(2);
    expect(nextCardIndex({ key: 'ArrowUp', current: 2, count: 3, focusOnPage: false })).toBe(1);
    expect(nextCardIndex({ key: 'h', current: 1, count: 3, focusOnPage: false })).toBe(0);
  });

  it('leaves the key alone at the first and last card', () => {
    expect(nextCardIndex({ key: 'ArrowDown', current: 2, count: 3, focusOnPage: false })).toBeNull();
    expect(nextCardIndex({ key: 'k', current: 0, count: 3, focusOnPage: false })).toBeNull();
  });

  it('focuses the first card from the page, except on Up and Down so the page scrolls', () => {
    expect(nextCardIndex({ key: 'ArrowRight', current: -1, count: 3, focusOnPage: true })).toBe(0);
    expect(nextCardIndex({ key: 'j', current: -1, count: 3, focusOnPage: true })).toBe(0);
    expect(nextCardIndex({ key: 'ArrowDown', current: -1, count: 3, focusOnPage: true })).toBeNull();
    expect(nextCardIndex({ key: 'ArrowUp', current: -1, count: 3, focusOnPage: true })).toBeNull();
  });

  it('leaves arrow keys to a menu or other control that has focus', () => {
    expect(nextCardIndex({ key: 'ArrowDown', current: -1, count: 3, focusOnPage: false })).toBeNull();
    expect(nextCardIndex({ key: 'ArrowRight', current: -1, count: 3, focusOnPage: false })).toBeNull();
  });

  it('ignores other keys and an empty list', () => {
    expect(nextCardIndex({ key: 'x', current: 0, count: 3, focusOnPage: false })).toBeNull();
    expect(nextCardIndex({ key: 'ArrowRight', current: -1, count: 0, focusOnPage: true })).toBeNull();
  });
});
