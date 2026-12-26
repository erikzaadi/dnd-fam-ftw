import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EncounterAreaCard, EncounterPanel } from './EncounterPanel';
import type { EncounterState } from '../../types';

const makeEncounter = (overrides: Partial<EncounterState> = {}): EncounterState => ({
  id: 'enc-1',
  name: 'Goblin Brawl',
  status: 'active',
  round: 2,
  enemies: [
    {
      id: 'enemy-1',
      name: 'Goblin Chief',
      role: 'boss',
      hp: 12,
      maxHp: 20,
      status: 'active',
    },
  ],
  areas: [],
  ...overrides,
});

describe('EncounterPanel', () => {
  it('renders encounter name and round', () => {
    render(<EncounterPanel encounter={makeEncounter()} />);
    expect(screen.getByText('Goblin Brawl')).toBeTruthy();
    expect(screen.getByText('Round 2')).toBeTruthy();
  });

  it('renders enemy name and role', () => {
    render(<EncounterPanel encounter={makeEncounter()} />);
    expect(screen.getByText('Goblin Chief')).toBeTruthy();
    expect(screen.getByText('[Boss]')).toBeTruthy();
  });

  it('shows HP bar for active enemy', () => {
    render(<EncounterPanel encounter={makeEncounter()} />);
    const bar = screen.getByRole('progressbar', { name: /Goblin Chief HP/i });
    expect(bar).toBeTruthy();
  });

  it('shows wounded label for 50-75% HP', () => {
    const enc = makeEncounter({
      enemies: [{ id: 'e1', name: 'Guard', role: 'standard', hp: 4, maxHp: 6, status: 'active' }],
    });
    render(<EncounterPanel encounter={enc} />);
    expect(screen.getByText('Wounded')).toBeTruthy();
  });

  it('shows staggering label for 25-50% HP', () => {
    const enc = makeEncounter({
      enemies: [{ id: 'e1', name: 'Guard', role: 'standard', hp: 2, maxHp: 6, status: 'active' }],
    });
    render(<EncounterPanel encounter={enc} />);
    expect(screen.getByText('Staggering')).toBeTruthy();
  });

  it('shows nearly broken label for below 25% HP', () => {
    const enc = makeEncounter({
      enemies: [{ id: 'e1', name: 'Guard', role: 'standard', hp: 1, maxHp: 6, status: 'active' }],
    });
    render(<EncounterPanel encounter={enc} />);
    expect(screen.getByText('Nearly Broken')).toBeTruthy();
  });

  it('shows defeated label for HP 0', () => {
    const enc = makeEncounter({
      enemies: [{ id: 'e1', name: 'Guard', role: 'standard', hp: 0, maxHp: 6, status: 'defeated' }],
    });
    render(<EncounterPanel encounter={enc} />);
    expect(screen.getByText('Defeated')).toBeTruthy();
  });

  it('shows fled status', () => {
    const enc = makeEncounter({
      enemies: [{ id: 'e1', name: 'Goblin Scout', role: 'minion', hp: 0, maxHp: 2, status: 'fled' }],
    });
    render(<EncounterPanel encounter={enc} />);
    expect(screen.getByText('Fled')).toBeTruthy();
  });

  it('shows revealed weaknesses as tags', () => {
    const enc = makeEncounter({
      enemies: [{
        id: 'e1',
        name: 'Vine Beast',
        role: 'standard',
        hp: 6,
        maxHp: 6,
        status: 'active',
        weaknesses: [
          { id: 'w1', label: 'fire', school: 'fire', revealed: true },
          { id: 'w2', label: 'cold', school: 'frost', revealed: false },
        ],
      }],
    });
    render(<EncounterPanel encounter={enc} />);
    expect(screen.getByText(/fire/i)).toBeTruthy();
    expect(screen.queryByText(/cold/i)).toBeNull();
  });

  it('does not show broken weaknesses', () => {
    const enc = makeEncounter({
      enemies: [{
        id: 'e1',
        name: 'Vine Beast',
        role: 'standard',
        hp: 6,
        maxHp: 6,
        status: 'active',
        weaknesses: [
          { id: 'w1', label: 'fire', school: 'fire', revealed: true, broken: true },
        ],
      }],
    });
    render(<EncounterPanel encounter={enc} />);
    expect(screen.queryByText(/fire/i)).toBeNull();
  });

  it('shows active enemy effects with remaining turns', () => {
    const enc = makeEncounter({
      enemies: [{
        id: 'e1',
        name: 'Guard',
        role: 'standard',
        hp: 5,
        maxHp: 6,
        status: 'active',
        effects: [{ id: 'ef1', name: 'Burning', description: 'On fire', kind: 'damage_over_time', remainingTurns: 2 }],
      }],
    });
    render(<EncounterPanel encounter={enc} />);
    expect(screen.getByText(/Burning \(2\)/)).toBeTruthy();
  });

  it('shows encounter objective when set', () => {
    const enc = makeEncounter({ objective: 'Defeat the chief' });
    render(<EncounterPanel encounter={enc} />);
    expect(screen.getByText('Defeat the chief')).toBeTruthy();
  });

  it('shows encounter areas', () => {
    const enc = makeEncounter({
      areas: [
        { id: 'a1', label: 'Broken Crates', description: 'Splintered wood', tags: ['cover'] },
        { id: 'a2', label: 'Torch Sconce', description: 'Lit torch', tags: ['fire'] },
      ],
    });
    render(<EncounterPanel encounter={enc} />);
    expect(screen.getByText('Broken Crates')).toBeTruthy();
    expect(screen.getByText('Torch Sconce')).toBeTruthy();
  });

  it('shows locations as short rows with label, tags and effect', () => {
    const enc = makeEncounter({
      areas: [
        { id: 'a1', label: 'Bubbling Vent', description: 'Hot steam', tags: ['hazard', 'steam'], effect: 'Scalds the careless', imageUrl: '/images/vent.png' },
        { id: 'a2', label: 'Bell Platform', description: 'A huge bronze bell', tags: ['high ground'], imageUrl: '/images/bell.png' },
      ],
    });
    render(<EncounterPanel encounter={enc} />);
    const vent = screen.getByTestId('encounter-area-a1');
    expect(vent.className).toContain('h-[60px]');
    expect(vent.className).not.toContain('aspect-');
    expect(within(vent).getByText('Bubbling Vent')).toBeTruthy();
    expect(within(vent).getByText('hazard')).toBeTruthy();
    expect(within(vent).getByText('steam')).toBeTruthy();
    expect(within(vent).getByText(/Scalds the careless/)).toBeTruthy();
    // With an effect, the description is left out to keep the row short.
    expect(within(vent).queryByText('Hot steam')).toBeNull();
    const bell = screen.getByTestId('encounter-area-a2');
    expect(within(bell).getByText('A huge bronze bell')).toBeTruthy();
  });

  it('opens a location picture in the lightbox and closes it', () => {
    const enc = makeEncounter({
      areas: [{ id: 'a1', label: 'Bubbling Vent', description: '', tags: [], imageUrl: '/images/vent.png' }],
    });
    render(<EncounterPanel encounter={enc} />);
    expect(screen.queryByRole('img', { name: 'Bubbling Vent' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'View Bubbling Vent image' }));
    expect(screen.getByRole('img', { name: 'Bubbling Vent' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close area lightbox' }));
    expect(screen.queryByRole('img', { name: 'Bubbling Vent' })).toBeNull();
  });

  it('shows a short placeholder while a location picture is being made', () => {
    const enc = makeEncounter({
      areas: [{ id: 'a1', label: 'Bell Platform', description: '', tags: [] }],
    });
    render(<EncounterPanel encounter={enc} />);
    const row = screen.getByTestId('encounter-area-a1');
    expect(row.className).toContain('h-[60px]');
    expect(within(row).getByTestId('encounter-area-placeholder')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /View Bell Platform image/ })).toBeNull();
  });

  it('applies layout classes from the parent', () => {
    render(<EncounterPanel encounter={makeEncounter()} className="xl:max-h-[40%] xl:overflow-y-auto" />);
    const panel = screen.getByTestId('encounter-panel');
    expect(panel.className).toContain('xl:max-h-[40%]');
    expect(panel.className).toContain('xl:overflow-y-auto');
  });

  it('keeps the Chronicle compact card unchanged', () => {
    const area = { id: 'a1', label: 'Bubbling Vent', description: '', tags: ['hazard'], imageUrl: '/images/vent.png' };
    render(<EncounterAreaCard area={area} compact />);
    expect(screen.queryByTestId('encounter-area-a1')).toBeNull();
    const card = screen.getByRole('button', { name: 'View Bubbling Vent image' });
    expect(card.className).toContain('min-h-[48px]');
    fireEvent.click(card);
    expect(screen.getByRole('img', { name: 'Bubbling Vent' })).toBeTruthy();
  });

  it('renders multiple enemies', () => {
    const enc = makeEncounter({
      enemies: [
        { id: 'e1', name: 'Goblin A', role: 'minion', hp: 2, maxHp: 2, status: 'active' },
        { id: 'e2', name: 'Goblin B', role: 'minion', hp: 0, maxHp: 2, status: 'defeated' },
      ],
    });
    render(<EncounterPanel encounter={enc} />);
    expect(screen.getByText('Goblin A')).toBeTruthy();
    expect(screen.getByText('Goblin B')).toBeTruthy();
    expect(screen.getByText('Fresh')).toBeTruthy();
    expect(screen.getByText('Defeated')).toBeTruthy();
  });

  it('renders avatar image when avatarUrl is present', () => {
    const enc = makeEncounter({
      enemies: [{ id: 'e1', name: 'Goblin Chief', role: 'boss', hp: 12, maxHp: 20, status: 'active', avatarUrl: '/images/goblin.png' }],
    });
    const { container } = render(<EncounterPanel encounter={enc} />);
    const img = container.querySelector('img[alt="Goblin Chief"]');
    expect(img).toBeTruthy();
  });

  it('renders avatar skeleton when avatarUrl is absent', () => {
    const enc = makeEncounter({
      enemies: [{ id: 'e1', name: 'Goblin Chief', role: 'boss', hp: 12, maxHp: 20, status: 'active' }],
    });
    const { container } = render(<EncounterPanel encounter={enc} />);
    const skeleton = container.querySelector('.animate-pulse.rounded-full');
    expect(skeleton).toBeTruthy();
  });
});
