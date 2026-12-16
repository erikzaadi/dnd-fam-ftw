import { apiFetch } from './api';

export type SaveTemplateResult = { ok: true } | { ok: false; message: string };

// POSTs a template (POST /campaign-templates or POST /session/:id/save-template) and turns
// the answer into a message a family can read.
export const postTemplate = async (path: string, body: object): Promise<SaveTemplateResult> => {
  try {
    const res = await apiFetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      return { ok: true };
    }
    const data = await res.json().catch(() => ({})) as { message?: string };
    return { ok: false, message: data.message ?? 'Could not save the template. Try again in a moment.' };
  } catch {
    return { ok: false, message: 'Could not save the template. Try again in a moment.' };
  }
};
