import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EncounterBuilder } from './EncounterStep';
import { draftsToSeeds } from '../../campaignWizard/encounterDrafts';
import type { EncounterDraft } from '../../campaignWizard/encounterDrafts';

let latest: EncounterDraft[] = [];
const record = (drafts: EncounterDraft[]) => {
  latest = drafts;
};

const Harness = () => {
  const [drafts, setDrafts] = useState<EncounterDraft[]>([]);
  return <EncounterBuilder drafts={drafts} onChange={next => {
    record(next);
    setDrafts(next);
  }} />;
};

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('EncounterBuilder', () => {
  it('adds, edits and removes encounters and enemies', () => {
    record([]);
    render(<Harness />);
    click('Add an encounter');
    type('Encounter 1 name', 'Bridge Ambush');
    type('Encounter 1 starts when', 'when the party crosses the bridge');
    type('Encounter 1 enemy 1 name', 'Rust Boss');
    type('Encounter 1 enemy 1 role', 'elite');
    expect(screen.getByText('Elite: 9-14 HP, tougher than standard.')).toBeTruthy();
    click('Add a weakness');
    type('Encounter 1 enemy 1 weakness 1', 'oil can');
    type('Encounter 1 enemy 1 weakness 1 school', 'mechanical');
    type('Encounter 1 enemy 1 traits', 'loud');
    fireEvent.keyDown(screen.getByLabelText('Encounter 1 enemy 1 traits'), { key: 'Enter' });
    click('Add an enemy');
    type('Encounter 1 enemy 2 name', 'Rust Rat');
    click('Add an area');
    type('Encounter 1 area 1 name', 'Planks');
    type('Encounter 1 area 1 tags', 'unstable');
    fireEvent.keyDown(screen.getByLabelText('Encounter 1 area 1 tags'), { key: ',' });
    type('Encounter 1 stage', 'climax');

    expect(draftsToSeeds(latest)).toEqual([{
      name: 'Bridge Ambush',
      triggerHint: 'when the party crosses the bridge',
      stage: 'climax',
      enemies: [
        { name: 'Rust Boss', role: 'elite', weaknesses: [{ label: 'oil can', school: 'mechanical' }], traits: ['loud'] },
        { name: 'Rust Rat', role: 'standard' },
      ],
      areas: [{ label: 'Planks', tags: ['unstable'] }],
    }]);

    click('Remove loud');
    expect(draftsToSeeds(latest)[0].enemies[0]).not.toHaveProperty('traits');
    click('Remove encounter 1 enemy 1');
    expect(draftsToSeeds(latest)[0].enemies).toEqual([{ name: 'Rust Rat', role: 'standard' }]);
    click('Remove encounter 1');
    expect(latest).toEqual([]);
  });

  it('stops at four encounters', () => {
    record([]);
    render(<Harness />);
    for (let i = 0; i < 4; i++) {
      click('Add an encounter');
    }
    expect(screen.queryByRole('button', { name: 'Add an encounter' })).toBeNull();
    expect(screen.getByText('That is the most encounters an adventure can hold: 4.')).toBeTruthy();
    expect(latest).toHaveLength(4);
  });
});
