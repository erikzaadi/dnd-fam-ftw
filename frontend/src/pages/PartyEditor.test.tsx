import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Session } from '../types';
import { PartyEditor } from './CharacterAssembly';

const api = vi.hoisted(() => vi.fn());
vi.mock('../lib/api', () => ({ apiFetch: api, imgSrc: (path: string) => path }));
vi.mock('../components/CharacterForm', () => ({
  CharacterForm: ({ onSave }: { onSave: React.FormEventHandler<HTMLFormElement> }) => (
    <form onSubmit={onSave}>
      <input name="name" defaultValue="Zara" />
      <button>Save hero</button>
    </form>
  ),
}));

const session = {
  id: 'forest',
  party: [{ id: 'pip', name: 'Pip', class: 'Mage', species: 'Elf', stats: {} }],
} as unknown as Session;
const changed = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  api.mockImplementation(async (path: string) => Response.json(path === '/characters/all' ? [] : session));
  render(<MemoryRouter><PartyEditor session={session} id={session.id} onChange={changed} /></MemoryRouter>);
});

it.each([
  [/Add Another Hero/, '/character/create', 'POST'],
  [/✎/, '/character/pip', 'PUT'],
] as const)('saves from %s and reports the refreshed party', async (label, path, method) => {
  fireEvent.click(screen.getByRole('button', { name: label }));
  fireEvent.click(screen.getByText('Save hero'));
  await waitFor(() => expect(changed).toHaveBeenCalledWith(session));
  expect(api).toHaveBeenCalledWith(path, expect.objectContaining({ method, body: expect.stringContaining('"name":"Zara"') }));
});

it('confirms before removing a hero', async () => {
  fireEvent.click(screen.getByText('✕'));
  expect(changed).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Confirm'));
  await waitFor(() => expect(changed).toHaveBeenCalledWith(session));
  expect(api).toHaveBeenCalledWith('/session/forest/character/pip', { method: 'DELETE' });
});

it('switches the player and reports the refreshed session', async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Let the AI play Pip' }));
  await waitFor(() => expect(changed).toHaveBeenCalledWith(session));
  expect(api).toHaveBeenCalledWith('/character/pip', expect.objectContaining({ body: expect.stringContaining('"playedBy":"ai"') }));
});
