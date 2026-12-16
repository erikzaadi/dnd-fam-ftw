import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { postTemplate } from '../lib/campaignTemplates';
import { SaveTemplateButton } from './SaveTemplateButton';

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('../lib/api', () => ({ apiFetch: mocks.apiFetch }));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('SaveTemplateButton', () => {
  it('asks for a name, saves it and says so', async () => {
    const save = vi.fn().mockResolvedValue({ ok: true });
    render(<SaveTemplateButton defaultName="Clangor" save={save} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save as template' }));
    const nameBox = screen.getByLabelText('Template name');
    fireEvent.change(nameBox, { target: { value: '  Bells  ' } });
    fireEvent.submit(nameBox.closest('form')!);
    expect(await screen.findByText('Saved as template "Bells".')).toBeTruthy();
    expect(save).toHaveBeenCalledWith('Bells', false);
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('offers to keep the party when the adventure has heroes, unticked at first', async () => {
    const save = vi.fn().mockResolvedValue({ ok: true });
    render(<SaveTemplateButton defaultName="Clangor" save={save} partySize={3} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save as template' }));
    const box = screen.getByRole('checkbox', { name: /Include the party \(3 heroes\)/ }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    fireEvent.click(screen.getByRole('button', { name: 'Save template' }));
    expect(await screen.findByText('Saved as template "Clangor".')).toBeTruthy();
    expect(save).toHaveBeenCalledWith('Clangor', true);
  });

  it('keeps the name and shows the error when saving fails, and Cancel goes back', async () => {
    const save = vi.fn().mockResolvedValue({ ok: false, message: 'Realm is full.' });
    render(<SaveTemplateButton defaultName="Clangor" save={save} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save as template' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save template' }));
    expect(await screen.findByText('Realm is full.')).toBeTruthy();
    expect((screen.getByLabelText('Template name') as HTMLInputElement).value).toBe('Clangor');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Save as template' })).toBeTruthy();
  });

  it('cannot save an empty name, and shows why when disabled', () => {
    const save = vi.fn();
    const { rerender } = render(<SaveTemplateButton defaultName="" save={save} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save as template' }));
    expect((screen.getByRole('button', { name: 'Save template' }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<SaveTemplateButton key="other" defaultName="x" save={save} disabled disabledHint="Save your changes first." />);
    expect((screen.getByRole('button', { name: 'Save as template' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Save your changes first.')).toBeTruthy();
  });
});

describe('postTemplate', () => {
  it('posts JSON and passes on the server message', async () => {
    mocks.apiFetch.mockResolvedValueOnce(json({ id: 't1' }, 201));
    expect(await postTemplate('/session/adv-1/save-template', { name: 'Bells' })).toEqual({ ok: true });
    expect(mocks.apiFetch).toHaveBeenCalledWith('/session/adv-1/save-template', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ name: 'Bells' }),
    }));
    mocks.apiFetch.mockResolvedValueOnce(json({ error: 'dm_prep_required', message: 'No DM Prep yet.' }, 400));
    expect(await postTemplate('/campaign-templates', {})).toEqual({ ok: false, message: 'No DM Prep yet.' });
    mocks.apiFetch.mockRejectedValueOnce(new Error('offline'));
    expect((await postTemplate('/campaign-templates', {})).ok).toBe(false);
  });
});
