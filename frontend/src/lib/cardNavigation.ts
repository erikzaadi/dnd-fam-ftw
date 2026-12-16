// Arrow and h/j/k/l moves between the adventure cards on Home.

interface CardNavigationInput {
  // The pressed key, as shortcutKey() gives it.
  key: string;
  // Index of the card that has focus, or -1 when none does.
  current: number;
  // Number of cards.
  count: number;
  // True when focus is on the page itself (the body), not on another control.
  focusOnPage: boolean;
}

const NEXT_KEYS = new Set(['ArrowRight', 'ArrowDown', 'l', 'j']);
const PREV_KEYS = new Set(['ArrowLeft', 'ArrowUp', 'h', 'k']);

// The card to focus, or null when the key should keep its normal job.
// - Focus in a menu, form or any other control: that control keeps its own arrow keys.
// - No card focused yet: Up and Down scroll the page; the other keys focus the first card.
// - At the first or last card: nothing moves, so the key still scrolls.
export const nextCardIndex = ({ key, current, count, focusOnPage }: CardNavigationInput): number | null => {
  const isNext = NEXT_KEYS.has(key);
  const isPrev = PREV_KEYS.has(key);
  if ((!isNext && !isPrev) || count === 0) {
    return null;
  }
  if (current === -1) {
    if (!focusOnPage || key === 'ArrowUp' || key === 'ArrowDown') {
      return null;
    }
    return 0;
  }
  const next = isNext ? Math.min(count - 1, current + 1) : Math.max(0, current - 1);
  return next === current ? null : next;
};
