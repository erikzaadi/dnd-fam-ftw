import { apiFetch } from './api';
import { writeStorage } from './storage';

export async function startGuidedAdventure(): Promise<{ id: string } | { error: string }> {
  const failure = { error: 'Something went wrong. Try again in a moment.' };
  try {
    const res = await apiFetch('/session/onboarding-start', { method: 'POST' });
    const data = await res.json() as { id?: string; error?: string; message?: string };
    if ((res.status === 403 && data.error === 'session_limit') || data.error === 'limit_reached') {
      return { error: data.message ?? 'Session limit reached for this group.' };
    }
    if (!res.ok || !data.id) {
      return failure;
    }
    writeStorage('onboarding_session_id', data.id);
    return { id: data.id };
  } catch {
    return failure;
  }
}
