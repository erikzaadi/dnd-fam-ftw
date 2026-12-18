import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { installMockLocalStorage } from '../test/mockLocalStorage';
import { Home } from './Home';

vi.mock('../components/SetupTutorialOverlay', () => ({ SetupTutorialOverlay: () => null }));
vi.mock('../components/FirstRunWizard', () => ({ FirstRunWizard: () => null }));
vi.mock('../components/SiteHeader', () => ({ SiteHeader: () => null }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ enabled: false }) }));
vi.mock('../lib/eventStream', () => ({ openEventStream: () => undefined }));

const hero = {
  id: 'h1', name: 'Brom', class: 'Fighter', species: 'Human', hp: 10, max_hp: 10,
  traits: [{ name: 'Helper', description: 'Lends a hand', support: true }],
};
const sessions = [
  { id: 'live', displayName: 'Live Realm', adventureFormat: 'long_lived', party: [{ ...hero, quirk: 'Hums' }] },
  { id: 'short', displayName: 'Quest', adventureFormat: 'one_evening', party: [{ ...hero, name: 'Pip', quirk: '' }] },
];

vi.mock('../lib/api', () => ({
  apiFetch: async (path: string) => Response.json(path === '/sessions' ? sessions : { maxSessions: null }),
  imgSrc: (path: string) => path,
}));

beforeEach(() => {
  installMockLocalStorage();
  render(<MemoryRouter><Home /></MemoryRouter>);
});

it('shows the quirk and earned traits in a long-lived adventure', async () => {
  fireEvent.click((await screen.findAllByRole('button', { name: 'Info' }))[0]);
  fireEvent.click(screen.getByRole('button', { name: /Brom/ }));
  expect(screen.getByText('"Hums"')).toBeInTheDocument();
  expect(screen.getByText('Helper')).toBeInTheDocument();
  expect(screen.getByText('Lends a hand')).toBeInTheDocument();
});

it('omits empty quotes and hides progress in a one-evening adventure', async () => {
  fireEvent.click((await screen.findAllByRole('button', { name: 'Info' }))[1]);
  fireEvent.click(screen.getByRole('button', { name: /Pip/ }));
  expect(screen.getAllByText('Pip').length).toBeGreaterThan(1);
  expect(screen.queryByText('""')).toBeNull();
  expect(screen.queryByTestId('hero-traits')).toBeNull();
});
