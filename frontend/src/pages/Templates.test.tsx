import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignTemplateSummary } from '@dnd-fam-ftw/shared';
import { Templates } from './Templates';

const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  auth: { user: { email: 'hero@example.com', namespaceId: 'ns-a', deviceSession: false } } as Record<string, unknown>,
}));

vi.mock('../lib/api', () => ({ apiFetch: mocks.apiFetch }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => mocks.auth }));
vi.mock('../components/SiteHeader', () => ({ SiteHeader: () => null }));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const BELLS: CampaignTemplateSummary = { id: 't1', name: 'Bells', description: 'A dragon took the bells.', encounterCount: 2, hasParty: true, revision: 4, createdAt: 1, updatedAt: 1 };
const FOG: CampaignTemplateSummary = { id: 't2', name: 'Fog', description: '', encounterCount: 1, hasParty: false, revision: 0, createdAt: 1, updatedAt: 1 };

const renderPage = () => render(
  <MemoryRouter initialEntries={['/templates']}>
    <Routes>
      <Route path="/templates" element={<Templates />} />
      <Route path="/templates/:id/edit" element={<p>wizard on the template</p>} />
    </Routes>
  </MemoryRouter>,
);

const call = (method: string) => mocks.apiFetch.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === method);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.user = { email: 'hero@example.com', namespaceId: 'ns-a', deviceSession: false };
});

describe('Templates', () => {
  it('lists each template with its encounters and whether it has a party', async () => {
    mocks.apiFetch.mockResolvedValue(json({ templates: [BELLS, FOG], limit: 50 }));
    renderPage();
    expect(await screen.findByText('Bells')).toBeTruthy();
    expect(screen.getByText('A dragon took the bells.')).toBeTruthy();
    expect(screen.getByText('2 prepared encounters, comes with a ready party')).toBeTruthy();
    expect(screen.getByText('1 prepared encounter')).toBeTruthy();
  });

  it('renames a template against its revision', async () => {
    mocks.apiFetch.mockImplementation((_path: string, init?: RequestInit) => Promise.resolve(
      init?.method === 'PATCH' ? json({ ...BELLS, name: 'Bells, again', revision: 5 }) : json({ templates: [BELLS], limit: 50 }),
    ));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Rename Bells' }));
    fireEvent.change(screen.getByLabelText('Template name'), { target: { value: '  Bells, again ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Bells, again')).toBeTruthy();
    expect(call('PATCH')![0]).toBe('/campaign-templates/t1');
    expect(JSON.parse(call('PATCH')![1].body as string)).toEqual({ expectedRevision: 4, name: 'Bells, again', description: 'A dragon took the bells.' });
  });

  it('shows why a rename failed and reloads the list after a change elsewhere', async () => {
    mocks.apiFetch.mockImplementation((_path: string, init?: RequestInit) => Promise.resolve(
      init?.method === 'PATCH' ? json({ error: 'stale_revision', message: 'This template changed since you opened it.' }, 409) : json({ templates: [BELLS], limit: 50 }),
    ));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Rename Bells' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('This template changed since you opened it.')).toBeTruthy();
    await waitFor(() => expect(mocks.apiFetch.mock.calls.filter(([path, init]) => path === '/campaign-templates' && !init)).toHaveLength(2));
  });

  it('deletes a template after asking', async () => {
    mocks.apiFetch.mockImplementation((_path: string, init?: RequestInit) => Promise.resolve(
      init?.method === 'DELETE' ? json({ success: true }) : json({ templates: [BELLS, FOG], limit: 50 }),
    ));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Fog' }));
    expect(screen.getByText('Delete "Fog"? Adventures already started from it are not affected.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByText('Fog')).toBeNull());
    expect(call('DELETE')![0]).toBe('/campaign-templates/t2');
    expect(screen.getByText('Bells')).toBeTruthy();
  });

  it('opens a template in the wizard', async () => {
    mocks.apiFetch.mockResolvedValue(json({ templates: [BELLS], limit: 50 }));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Bells' }));
    expect(await screen.findByText('wizard on the template')).toBeTruthy();
  });

  it('only lists on a TV, and says when there are none', async () => {
    mocks.auth.user = { email: 'tv@example.com', namespaceId: 'ns-a', deviceSession: true };
    mocks.apiFetch.mockResolvedValue(json({ templates: [BELLS], limit: 50 }));
    const { unmount } = renderPage();
    expect(await screen.findByText('Bells')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Rename Bells' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete Bells' })).toBeNull();
    unmount();
    mocks.apiFetch.mockResolvedValue(json({ templates: [], limit: 50 }));
    renderPage();
    expect(await screen.findByText(/This realm has no templates yet/)).toBeTruthy();
  });
});
