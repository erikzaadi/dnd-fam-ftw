import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { Settings } from './Settings';
import { typingEnabled } from '../lib/useTypedText';

vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: { deviceSession: true }, config: {} }) }));
vi.mock('../components/SiteHeader', () => ({ SiteHeader: () => null }));
vi.mock('../hooks/useCapabilities', () => ({ useCapabilities: () => ({ capabilities: {} }) }));
vi.mock('../lib/api', () => ({ imgSrc: (url: string) => url, apiFetch: async () => ({ json: async () => ({ imagesEnabled: true }) }) }));

it('keeps the sentence reveal on by default and saves the TV device preference', async () => {
  render(<MemoryRouter><Settings /></MemoryRouter>);
  fireEvent.click(await screen.findByText('Narration'));
  const toggle = screen.getByRole('button', { name: 'Show narration a sentence at a time' });
  expect(toggle).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(toggle);
  expect(typingEnabled()).toBe(false);
  localStorage.clear();
});
