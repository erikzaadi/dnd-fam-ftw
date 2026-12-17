import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import type { StoryShareCreated, StoryShareStatus } from '../types';
import { Tooltip } from './Tooltip';

// What one kind of share link (a story, a hero) needs from the API.
export interface ShareLinkApi {
  fetchStatus: () => Promise<StoryShareStatus | null>;
  create: () => Promise<StoryShareCreated | null>;
  revoke: () => Promise<boolean>;
  // The full public address for a token.
  url: (token: string) => string;
}

export interface ShareLinkPanelProps {
  api: ShareLinkApi;
  // "story" or "hero": used in the switch, the link label and messages.
  noun: string;
  description: string;
  // Title for the phone share sheet.
  shareTitle: string;
  testId: string;
  className?: string;
}

type ShareState =
  | { kind: 'loading' }
  | { kind: 'off' }
  // The link itself is known only right after it was made: the server keeps just a hash.
  | { kind: 'on'; link: string | null };

// "Share this <noun>": a public, read-only link that anyone can open signed out.
// Turning it off stops the link at once. Hidden on TVs, which can't share. The caller
// keeps `api` stable (memoized) so the status is read once.
export const ShareLinkPanel = ({ api, noun, description, shareTitle, testId, className = '' }: ShareLinkPanelProps) => {
  const { user } = useAuth();
  const [state, setState] = useState<ShareState>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const isTv = !!user?.deviceSession;

  useEffect(() => {
    if (isTv) {
      return;
    }
    let cancelled = false;
    api.fetchStatus()
      .then(status => {
        if (!cancelled) {
          setState(status?.shared ? { kind: 'on', link: null } : { kind: 'off' });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setState({ kind: 'off' });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [api, isTv]);

  if (isTv || state.kind === 'loading') {
    return null;
  }

  const makeLink = async () => {
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const created = await api.create();
      if (created) {
        setState({ kind: 'on', link: api.url(created.token) });
      } else {
        setError(`Could not share this ${noun}. Try again in a moment.`);
      }
    } catch {
      setError(`Could not share this ${noun}. Try again in a moment.`);
    } finally {
      setBusy(false);
    }
  };

  const stopSharing = async () => {
    setBusy(true);
    setError(null);
    try {
      if (await api.revoke()) {
        setState({ kind: 'off' });
      } else {
        setError('Could not stop sharing. Try again in a moment.');
      }
    } catch {
      setError('Could not stop sharing. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  };

  const toggle = () => {
    void (state.kind === 'on' ? stopSharing() : makeLink());
  };

  const copy = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setError('Could not copy. Select the link and copy it yourself.');
    }
  };

  const canShareSheet = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const link = state.kind === 'on' ? state.link : null;

  return (
    <div className={`w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/80 p-4 text-left ${className}`} data-testid={testId} onClick={e => e.stopPropagation()}>
      <label className="flex items-start gap-3 cursor-pointer">
        <input
          type="checkbox"
          role="switch"
          checked={state.kind === 'on'}
          disabled={busy}
          onChange={toggle}
          className="mt-1"
          aria-label={`Share this ${noun}`}
        />
        <span>
          <span className="block font-black uppercase tracking-widest text-sm text-amber-400">Share this {noun}</span>
          <span className="block text-xs text-slate-400">{description}</span>
        </span>
      </label>

      {link && (
        <div className="mt-3 flex flex-col gap-2">
          <input
            type="text"
            readOnly
            value={link}
            aria-label={`${noun[0].toUpperCase()}${noun.slice(1)} link`}
            onFocus={e => e.target.select()}
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-200"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void copy(link)}
              className="flex-1 rounded-xl border border-amber-600/40 bg-amber-600/10 py-2 text-xs font-black uppercase tracking-widest text-amber-400 hover:bg-amber-600/20"
            >
              {copied ? 'Copied!' : 'Copy link'}
            </button>
            {canShareSheet && (
              <button
                type="button"
                onClick={() => void navigator.share({ title: shareTitle, url: link }).catch(() => undefined)}
                className="flex-1 rounded-xl border border-slate-700 bg-slate-800 py-2 text-xs font-black uppercase tracking-widest text-slate-300 hover:bg-slate-700"
              >
                Share...
              </button>
            )}
          </div>
        </div>
      )}

      {state.kind === 'on' && !link && (
        <div className="mt-3 flex items-center justify-between gap-2 text-xs text-slate-400">
          <span>This {noun} is shared.</span>
          <Tooltip content="For safety the link is shown only once. A new link works the same, and the old one stops working." position="top" align="right">
            <button
              type="button"
              disabled={busy}
              onClick={() => void makeLink()}
              className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 font-black uppercase tracking-widest text-slate-300 hover:bg-slate-700 disabled:opacity-50"
            >
              Get a new link
            </button>
          </Tooltip>
        </div>
      )}

      {error && <p className="mt-2 text-xs text-rose-400" role="alert">{error}</p>}
    </div>
  );
};
