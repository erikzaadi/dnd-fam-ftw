import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AdventurePanel } from './AdventurePanel';
import type { AdventureProgress } from '../../types';

const renderPanel = (sceneClock?: AdventureProgress['sceneClock']) => render(
  <AdventurePanel
    adventure={{ chapter: 1, phase: 'development', playerActionCount: 3, budgetStartCount: 0, participatingHeroIds: [], wrapUpRequested: false, decisiveAttempts: 0, format: 'one_evening', status: 'active', sceneClock }}
    disabled={false}
    onWrapUp={() => {}}
    onEndHere={() => {}}
    onToggleLongLived={() => {}}
  />,
);

describe('AdventurePanel scene clock', () => {
  it('shows how full the clock is', () => {
    renderPanel({ segments: 4, filled: 2 });
    expect(screen.getByRole('img', { name: 'Trouble building: 2 of 4' })).toBeTruthy();
  });

  it('shows nothing without a clock', () => {
    renderPanel();
    expect(screen.queryByRole('img')).toBeNull();
  });
});
