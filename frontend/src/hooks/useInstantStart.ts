import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiFetch } from '../lib/api';
import { openEventStream } from '../lib/eventStream';
import { createInstantStartWaiter, isInstantStartViewable } from '../lib/instantStartWait';

const INSTANT_START_FAILED_MESSAGE = "The DM couldn't start an adventure. Try again in a moment.";

export function useInstantStart(refresh?: () => void) {
  const navigate = useNavigate();
  const [startError, setStartError] = useState<{ message: string; realmLink: boolean } | null>(null);
  const [instantStartLoading, setInstantStartLoading] = useState(false);
  const [instantStartWaiter] = useState(createInstantStartWaiter);

  const handleInstantStart = async () => {
    instantStartWaiter.cancel();
    setInstantStartLoading(true);
    setStartError(null);
    try {
      const res = await apiFetch('/session/instant-start', { method: 'POST' });
      if (res.status === 429 || res.status === 403) {
        const data = await res.json().catch(() => null) as { message?: string } | null;
        setStartError({ message: data?.message ?? 'The realm is resting right now. Try again later.', realmLink: true });
        return;
      }
      if (!res.ok) {
        console.error('[InstantStart] POST failed:', res.status, await res.text().catch(() => ''));
        setStartError({ message: INSTANT_START_FAILED_MESSAGE, realmLink: false });
        return;
      }
      const { id } = await res.json() as { id: string };

      // Open it once the origin story or the first turn is in; the realm stream's events
      // usually get here first.
      if (await instantStartWaiter.wait(id, () => isInstantStartViewable(id, apiFetch)) === 'cancelled') {
        return;
      }
      navigate(`/session/${id}`);
    } catch (err) {
      console.error('[InstantStart] Request failed:', err);
      setStartError({ message: INSTANT_START_FAILED_MESSAGE, realmLink: false });
    } finally {
      setInstantStartLoading(false);
    }
  };

  const listen = !!refresh || instantStartLoading;
  useEffect(() => {
    if (!listen) {
      return;
    }
    return openEventStream({
      path: '/sessions/events',
      onMessage: (raw) => {
        const data = JSON.parse(raw) as { type?: string; sessionId?: string };
        if (data.type === 'session_changed' || data.type === 'preview_image_available') {
          refresh?.();
        } else if ((data.type === 'instant_start_ready' || data.type === 'instant_start_origin_ready') && data.sessionId) {
          instantStartWaiter.markReady(data.sessionId);
        } else if (data.type === 'connected') {
          instantStartWaiter.reconcile();
        }
      },
    });
  }, [instantStartWaiter, listen, refresh]);

  // Leaving the page stops a pending instant-start wait.
  useEffect(() => () => instantStartWaiter.cancel(), [instantStartWaiter]);

  return { handleInstantStart, instantStartLoading, startError };
}
