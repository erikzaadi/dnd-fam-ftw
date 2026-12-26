import { useEffect, useState } from 'react';
import type { SessionPreview } from '../types';
import { apiFetch } from '../lib/api';

export function usePreviously(id: string, turns: number, unavailable: boolean, fallback: string) {
  const [summary, setSummary] = useState('');
  const [dismissed, setDismissed] = useState(false);
  const eligible = !dismissed && !unavailable && turns > 1;
  useEffect(() => {
    if (!eligible) {
      return;
    }
    let cancelled = false;
    // The list already has the saved summary and time. The TLDR endpoint spends AI credits.
    apiFetch('/sessions').then(res => res.json()).then((rows: SessionPreview[]) => {
      const row = rows.find(item => item.id === id);
      if (!cancelled && row?.lastPlayedAt && Date.now() - Date.parse(row.lastPlayedAt) > 6 * 60 * 60 * 1000) {
        setSummary(row.storySummary?.trim() || fallback);
      }
    }).catch(() => { /* Catch-up is optional. */ });
    return () => {
      cancelled = true;
    };
  }, [id, eligible, fallback]);
  return { summary: eligible ? summary : '', dismiss: () => setDismissed(true) };
}
