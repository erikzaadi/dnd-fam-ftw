import { fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { installMockLocalStorage } from '../test/mockLocalStorage';
import { Home } from './Home';

const tour = vi.hoisted(() => vi.fn(() => <div>Home tour</div>));

vi.mock('../components/SetupTutorialOverlay', () => ({ SetupTutorialOverlay: tour }));
vi.mock('../components/FirstRunWizard', () => ({
  FirstRunWizard: ({ onComplete }: { onComplete: (id: string) => void }) =>
    <button onClick={() => onComplete('guided')}>Start guided</button>,
}));
vi.mock('../components/SiteHeader', () => ({ SiteHeader: () => null }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ enabled: false }) }));
vi.mock('../lib/eventStream', () => ({ openEventStream: () => undefined }));
vi.mock('../lib/api', () => ({
  apiFetch: async (path: string) => Response.json(path === '/sessions' ? [] : { maxSessions: null }),
  imgSrc: (path: string) => path,
}));

it('defers the Home tour until returning from the guided adventure', async () => {
  installMockLocalStorage();
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/session/guided" element={<Link to="/">Return home</Link>} />
      </Routes>
    </MemoryRouter>,
  );

  fireEvent.click(screen.getByText('Start guided'));
  const back = await screen.findByText('Return home');
  expect(tour).not.toHaveBeenCalled();
  fireEvent.click(back);
  expect(await screen.findByText('Home tour')).toBeInTheDocument();
});
