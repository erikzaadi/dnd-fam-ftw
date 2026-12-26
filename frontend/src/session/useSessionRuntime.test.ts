import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session, SessionOperation, TurnResult } from '../types';
import { PREVIEW_REFRESHED_WARNING, useSessionRuntime, type SessionRuntimePresenter } from './useSessionRuntime';

type Handlers = Record<string, (...args: unknown[]) => void>;

const mocks = vi.hoisted(() => ({
  handlers: {} as Handlers,
  apiFetch: vi.fn(),
  fetchSessionSnapshot: vi.fn(),
  submitSessionOperation: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('../lib/api', () => ({ apiFetch: mocks.apiFetch }));
vi.mock('../hooks/useSessionEvents', () => ({
  useSessionEvents: (handlers: Handlers) => {
    mocks.handlers = handlers;
    return { connectionState: 'connected' };
  },
}));
vi.mock('./sessionOperations', () => ({
  fetchSessionSnapshot: mocks.fetchSessionSnapshot,
  submitSessionOperation: mocks.submitSessionOperation,
  isOperationPending: (op: SessionOperation | null | undefined) => op?.status === 'accepted' || op?.status === 'running',
}));

const session = (overrides: Partial<Session> = {}): Session => ({
  id: 's1',
  revision: 3,
  activeCharacterId: 'c1',
  party: [{ id: 'c1', name: 'Pip', inventory: [] }],
  ...overrides,
} as unknown as Session);

const turn = (id: number, overrides: Partial<TurnResult> = {}): TurnResult => ({
  id,
  narration: `Turn ${id}`,
  choices: [],
  ...overrides,
} as unknown as TurnResult);

const json = (body: unknown, ok = true) => Promise.resolve({ ok, json: () => Promise.resolve(body) });

const operation = (overrides: Partial<SessionOperation> = {}): SessionOperation => ({
  id: 'op-1',
  requestId: 'req-1',
  kind: 'action',
  status: 'accepted',
  baseRevision: 3,
  createdAt: '',
  updatedAt: '',
  ...overrides,
});

const setup = async (presenter: SessionRuntimePresenter = {}, history: TurnResult[] = [turn(1)], olderCount = 0) => {
  mocks.apiFetch.mockImplementation((path: string) => {
    if (path === '/session/s1') {
      return json(session());
    }
    if (path === '/session/s1/history?limit=30') {
      return json({ turns: history, olderCount });
    }
    return json({});
  });
  const hook = renderHook(() => useSessionRuntime({ sessionId: 's1', presenter }));
  await waitFor(() => expect(hook.result.current.turnPhase).toBe('ready'));
  return hook;
};

beforeEach(() => {
  mocks.handlers = {};
  mocks.apiFetch.mockReset();
  mocks.fetchSessionSnapshot.mockReset();
  mocks.submitSessionOperation.mockReset();
  mocks.navigate.mockReset();
});

describe('useSessionRuntime', () => {
  it('loads the session and history, and reports the first load to the view', async () => {
    const onHistoryLoaded = vi.fn();
    const hook = await setup({ onHistoryLoaded });
    expect(hook.result.current.history).toHaveLength(1);
    expect(onHistoryLoaded).toHaveBeenCalledWith([turn(1)], expect.objectContaining({ initial: true, wasEmpty: true }));
  });

  it('goes back home when the session does not exist', async () => {
    mocks.apiFetch.mockImplementation(() => json({}, false));
    renderHook(() => useSessionRuntime({ sessionId: 's1' }));
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/'));
  });

  it('walks one action through submitting, resolving, revealing and presenting', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const onTurnComplete = vi.fn(() => 600);
      const hook = await setup({ onTurnComplete });
      mocks.submitSessionOperation.mockResolvedValue({ kind: 'accepted', operation: operation(), replayed: false });

      await act(async () => {
        const result = await hook.result.current.submitTurn({ action: 'Pip sneaks past the cook', statUsed: 'mischief' });
        expect(result).toEqual({ ok: true });
      });
      expect(mocks.submitSessionOperation).toHaveBeenCalledTimes(1);
      expect(mocks.submitSessionOperation.mock.calls[0][1]).toMatchObject({ action: 'Pip sneaks past the cook', statUsed: 'mischief', expectedRevision: 3 });
      expect(hook.result.current.turnPhase).toBe('resolving');
      expect(hook.result.current.busy).toBe(true);

      act(() => mocks.handlers.onRollNarrationDone(null, { roll: 14, success: true, statUsed: 'mischief' }));
      expect(hook.result.current.turnPhase).toBe('revealing');

      act(() => mocks.handlers.onTurnComplete(session({ revision: 4 }), turn(2), { revision: 4 }));
      expect(hook.result.current.history.map(t => t.id)).toEqual([1, 2]);
      expect(hook.result.current.turnPhase).toBe('presenting');
      expect(onTurnComplete).toHaveBeenCalledWith(expect.objectContaining({ revision: 4 }), turn(2), { followUp: false });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });
      expect(hook.result.current.turnPhase).toBe('ready');
      expect(hook.result.current.busy).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('adds a turn once when its event arrives twice', async () => {
    const onTurnAppended = vi.fn();
    const hook = await setup({ onTurnAppended });
    act(() => {
      mocks.handlers.onTurnComplete(session({ revision: 4 }), turn(2), { revision: 4 });
      mocks.handlers.onTurnComplete(session({ revision: 4 }), turn(2), { revision: 4 });
    });
    expect(hook.result.current.history.map(t => t.id)).toEqual([1, 2]);
    expect(onTurnAppended).toHaveBeenCalledTimes(1);
    expect(onTurnAppended).toHaveBeenCalledWith(turn(2), 1);
  });

  it('locks for a turn another viewer submitted, until it lands', async () => {
    const hook = await setup();
    act(() => mocks.handlers.onNarrating({ action: 'Someone else acts' }));
    expect(hook.result.current.turnPhase).toBe('resolving');
    act(() => mocks.handlers.onTurnComplete(session({ revision: 4 }), turn(2), { revision: 4 }));
    expect(hook.result.current.turnPhase).toBe('ready');
  });

  it('stays in recovering until the rescue turn closes the operation', async () => {
    const onFollowUpTurn = vi.fn();
    const hook = await setup({ onFollowUpTurn });
    act(() => mocks.handlers.onNarrating({}));
    act(() => mocks.handlers.onTurnComplete(session({ revision: 4 }), turn(2), { revision: 4, recovering: true }));
    expect(hook.result.current.turnPhase).toBe('recovering');

    act(() => mocks.handlers.onIntervention('A dragon swoops in', session({ revision: 5 }), turn(3), { revision: 5 }));
    expect(hook.result.current.turnPhase).toBe('ready');
    expect(hook.result.current.history.map(t => t.id)).toEqual([1, 2, 3]);
    expect(onFollowUpTurn).toHaveBeenCalledWith('intervention', 'A dragon swoops in', expect.anything(), turn(3));
  });

  it('drops a scene preview when a setting changes, so nothing stale is confirmed', async () => {
    const hook = await setup();
    mocks.apiFetch.mockImplementationOnce(() => json({ interpretedAction: 'Pip rallies the party', stat: 'magic', difficulty: 'normal', previewId: 'p-1' }));
    await act(() => hook.result.current.previewSceneAction({ intent: 'party_boost' }));
    expect(hook.result.current.turnPhase).toBe('confirming');
    expect(hook.result.current.actionPreview).toMatchObject({ previewId: 'p-1', pendingIntent: 'party_boost' });

    act(() => mocks.handlers.onSessionUpdated(4, { difficulty: 'hard' }));
    expect(hook.result.current.actionPreview).toBeNull();
    expect(hook.result.current.turnPhase).toBe('ready');

    // The dropped preview's handle is not sent with a later action of the same text.
    mocks.submitSessionOperation.mockResolvedValue({ kind: 'accepted', operation: operation(), replayed: false });
    await act(async () => {
      await hook.result.current.submitTurn({ action: 'Pip rallies the party' });
    });
    expect(mocks.submitSessionOperation.mock.calls[0][1]).not.toHaveProperty('previewId');
  });

  describe('submitTurn and the last preview', () => {
    const accept = () => mocks.submitSessionOperation.mockResolvedValue({ kind: 'accepted', operation: operation(), replayed: false });

    // Behaviour change (plan 6 B1). Before: text equal to the last preview got its id.
    // After: unpreviewed text is sent as it is; confirming goes through confirmPreview.
    it('sends text equal to an earlier preview as raw text', async () => {
      const hook = await setup();
      mocks.apiFetch.mockImplementationOnce(() => json({ interpretedAction: 'Pip juggles knives', stat: 'mischief', difficulty: 'normal', previewId: 'p-2' }));
      await act(() => hook.result.current.previewAction('juggle'));
      act(() => hook.result.current.clearPreview());
      accept();
      await act(async () => {
        await hook.result.current.submitTurn({ action: 'Pip juggles knives', statUsed: 'mischief' });
      });
      expect(mocks.submitSessionOperation.mock.calls[0][1]).not.toHaveProperty('previewId');
    });

    it('never attaches a preview id to an explicit choice', async () => {
      const hook = await setup();
      mocks.apiFetch.mockImplementationOnce(() => json({ interpretedAction: 'Hide', stat: 'mischief', difficulty: 'normal', previewId: 'p-3' }));
      await act(() => hook.result.current.previewAction('hide'));
      accept();
      await act(async () => {
        await hook.result.current.submitTurn({ action: 'Hide', choiceId: 1 });
      });
      expect(mocks.submitSessionOperation.mock.calls[0][1]).not.toHaveProperty('previewId');
    });
  });

  describe('confirmPreview', () => {
    const accept = () => mocks.submitSessionOperation.mockResolvedValue({ kind: 'accepted', operation: operation(), replayed: false });
    const body = () => mocks.submitSessionOperation.mock.calls[0][1] as Record<string, unknown>;

    it('sends the captured preview by its id after the preview state was cleared', async () => {
      const hook = await setup();
      mocks.apiFetch.mockImplementationOnce(() => json({ interpretedAction: 'Pip juggles knives', stat: 'mischief', difficulty: 'hard', previewId: 'p-1' }));
      let preview = null as Awaited<ReturnType<typeof hook.result.current.previewAction>>;
      await act(async () => {
        preview = await hook.result.current.previewAction('juggle');
      });
      act(() => hook.result.current.dismissPreview());
      accept();
      let result: unknown;
      await act(async () => {
        result = await hook.result.current.confirmPreview(preview!);
      });
      expect(result).toEqual({ ok: true });
      expect(body()).toMatchObject({ action: 'Pip juggles knives', previewId: 'p-1', statUsed: 'mischief', difficulty: 'hard' });
    });

    it('confirms a target and intent shortcut by id alone', async () => {
      const hook = await setup();
      mocks.apiFetch.mockImplementationOnce(() => json({ interpretedAction: 'Pip blesses Bo', stat: 'magic', difficulty: 'normal', previewId: 'p-4' }));
      await act(() => hook.result.current.previewSceneAction({ intent: 'bless_character', targetCharacterId: 'c2' }));
      const preview = hook.result.current.actionPreview!;
      accept();
      await act(async () => {
        await hook.result.current.confirmPreview(preview);
      });
      expect(body()).toMatchObject({ action: 'Pip blesses Bo', previewId: 'p-4' });
      // Undefined fields are dropped from the JSON body.
      expect(body().actionIntent).toBeUndefined();
      expect(body().targetCharacterId).toBeUndefined();
    });

    it('confirms an item preview without a roll', async () => {
      const hook = await setup();
      accept();
      await act(async () => {
        await hook.result.current.confirmPreview({
          previewId: 'p-5', originalAction: 'Give the potion to Bo', interpretedAction: 'Pip gives Bo the potion',
          stat: 'might', difficulty: 'normal', warnings: [], itemAction: { kind: 'item_give', itemName: 'Potion', ownerName: 'Pip', targetName: 'Bo' },
        });
      });
      expect(body()).toMatchObject({ action: 'Pip gives Bo the potion', previewId: 'p-5', statUsed: 'none' });
    });

    it('sends the player\'s own words when asked (riddle answers)', async () => {
      const hook = await setup();
      accept();
      await act(async () => {
        await hook.result.current.confirmPreview(
          { previewId: 'p-6', originalAction: 'an echo', interpretedAction: 'Pip answers: an echo', stat: 'magic', difficulty: 'normal', warnings: [] },
          { useOriginalAction: true },
        );
      });
      expect(body()).toMatchObject({ action: 'an echo', previewId: 'p-6' });
    });

    it('returns a stale-preview refusal from the server', async () => {
      const hook = await setup();
      mocks.submitSessionOperation.mockResolvedValue({ kind: 'rejected', status: 409, error: 'stale_preview', message: 'Review it again.' });
      mocks.fetchSessionSnapshot.mockResolvedValue(null);
      let result: unknown;
      await act(async () => {
        result = await hook.result.current.confirmPreview({ previewId: 'p-7', originalAction: 'x', interpretedAction: 'x', stat: 'magic', difficulty: 'normal', warnings: [] });
      });
      expect(result).toEqual({ ok: false, error: 'stale_preview', message: 'Review it again.' });
      expect(hook.result.current.turnPhase).toBe('ready');
    });

    it('sends a failed preview with the client mechanics its warning promised', async () => {
      const hook = await setup();
      mocks.apiFetch.mockImplementationOnce(() => Promise.reject(new Error('offline')));
      await act(() => hook.result.current.previewSceneAction({ intent: 'party_boost' }, {}, 'Pip rallies'));
      const preview = hook.result.current.actionPreview!;
      expect(preview.clientFallback).toBe(true);
      accept();
      await act(async () => {
        await hook.result.current.confirmPreview(preview);
      });
      expect(body()).toMatchObject({ action: 'Pip rallies', statUsed: 'mischief', actionIntent: 'party_boost' });
      expect(body()).not.toHaveProperty('previewId');
    });

    // Behaviour change (plan 6 decision 1). Before: a preview without an id was sent as
    // unpreviewed text with the client's mechanics. After: one fresh preview, then a refusal.
    it('asks for a fresh preview once when the preview has no id, then refuses', async () => {
      const onPreviewReady = vi.fn();
      const hook = await setup({ onPreviewReady });
      mocks.apiFetch.mockImplementation((path: string) => path === '/session/s1/preview-action'
        ? json({ interpretedAction: 'Pip juggles knives', stat: 'mischief', difficulty: 'normal' })
        : json({}));
      let first = null as Awaited<ReturnType<typeof hook.result.current.previewAction>>;
      await act(async () => {
        first = await hook.result.current.previewAction('juggle');
      });

      let result: unknown;
      await act(async () => {
        result = await hook.result.current.confirmPreview(first!);
      });
      expect(result).toMatchObject({ ok: false, error: 'preview_refreshed' });
      expect(mocks.submitSessionOperation).not.toHaveBeenCalled();
      expect(onPreviewReady).toHaveBeenCalledTimes(2);
      const fresh = hook.result.current.actionPreview!;
      expect(fresh).not.toBe(first);
      // A warning makes every view wait for an explicit confirm.
      expect(fresh.warnings).toContain(PREVIEW_REFRESHED_WARNING);

      await act(async () => {
        result = await hook.result.current.confirmPreview(fresh);
      });
      expect(result).toMatchObject({ ok: false, error: 'preview_stale', message: 'The story moved on. Preview your action again.' });
      expect(hook.result.current.actionError).toBe('The story moved on. Preview your action again.');
      expect(mocks.submitSessionOperation).not.toHaveBeenCalled();
    });

    it('refuses a preview without an id that it cannot preview again', async () => {
      const hook = await setup();
      let result: unknown;
      await act(async () => {
        result = await hook.result.current.confirmPreview({ originalAction: 'x', interpretedAction: 'x', stat: 'magic', difficulty: 'normal', warnings: [] });
      });
      expect(result).toMatchObject({ ok: false, error: 'preview_stale' });
      expect(mocks.submitSessionOperation).not.toHaveBeenCalled();
    });
  });

  it('keeps a failed turn readable and unlocks the view', async () => {
    const onTurnError = vi.fn();
    const hook = await setup({ onTurnError });
    mocks.submitSessionOperation.mockResolvedValue({ kind: 'accepted', operation: operation(), replayed: false });
    await act(async () => {
      await hook.result.current.submitTurn({ action: 'Charge' });
    });
    act(() => mocks.handlers.onTurnError('turn_failed', 'The DM lost the thread', { revision: 3 }));
    expect(hook.result.current.turnPhase).toBe('ready');
    expect(hook.result.current.actionError).toBe('The DM lost the thread');
    expect(onTurnError).toHaveBeenCalledWith('turn_failed', 'The DM lost the thread');
  });

  it('returns a refusal without locking the view', async () => {
    const hook = await setup();
    mocks.submitSessionOperation.mockResolvedValue({ kind: 'rejected', status: 409, error: 'stale_choice', message: 'Pick from the latest options.' });
    mocks.fetchSessionSnapshot.mockResolvedValue(null);
    let result: unknown;
    await act(async () => {
      result = await hook.result.current.submitTurn({ action: 'Old idea', choiceId: 7 });
    });
    expect(result).toEqual({ ok: false, error: 'stale_choice', message: 'Pick from the latest options.' });
    expect(hook.result.current.turnPhase).toBe('ready');
    expect(hook.result.current.actionError).toBe('Pick from the latest options.');
  });

  describe('playAiHeroTurn', () => {
    it('asks the server to play the AI hero\'s turn', async () => {
      const hook = await setup();
      mocks.submitSessionOperation.mockResolvedValue({ kind: 'accepted', operation: operation(), replayed: false });
      let result: unknown;
      await act(async () => {
        result = await hook.result.current.playAiHeroTurn(true);
      });
      expect(result).toEqual({ ok: true });
      expect(mocks.submitSessionOperation).toHaveBeenCalledWith('/session/s1/ai-hero-turn', expect.objectContaining({ auto: true }));
      await act(async () => {
        await hook.result.current.playAiHeroTurn(false, 'Look after Mia');
      });
      expect(mocks.submitSessionOperation).toHaveBeenLastCalledWith('/session/s1/ai-hero-turn', expect.objectContaining({ auto: false, hint: 'Look after Mia' }));
    });

    it('stays quiet when the countdown lost a race with another viewer', async () => {
      const hook = await setup();
      mocks.submitSessionOperation.mockResolvedValue({ kind: 'rejected', status: 409, error: 'stale_revision', message: 'Someone else moved first.' });
      mocks.fetchSessionSnapshot.mockResolvedValue(null);
      let result: unknown;
      await act(async () => {
        result = await hook.result.current.playAiHeroTurn(true);
      });
      expect(result).toEqual(expect.objectContaining({ ok: false, quiet: true }));
      expect(hook.result.current.actionError).toBeNull();
    });

    it('stays quiet and passes on the wait when the table is still reading', async () => {
      const hook = await setup();
      mocks.submitSessionOperation.mockResolvedValue({ kind: 'rejected', status: 409, error: 'ai_turn_too_soon', message: 'Still reading.', retryAfterSeconds: 7 });
      mocks.fetchSessionSnapshot.mockResolvedValue(null);
      let result: unknown;
      await act(async () => {
        result = await hook.result.current.playAiHeroTurn(true);
      });
      expect(result).toEqual(expect.objectContaining({ ok: false, quiet: true, retryAfterSeconds: 7 }));
      expect(hook.result.current.actionError).toBeNull();
    });

    it('shows a refusal when a person pressed Act now', async () => {
      const hook = await setup();
      mocks.submitSessionOperation.mockResolvedValue({ kind: 'rejected', status: 409, error: 'stale_revision', message: 'Someone else moved first.' });
      mocks.fetchSessionSnapshot.mockResolvedValue(null);
      await act(async () => {
        await hook.result.current.playAiHeroTurn(false);
      });
      expect(hook.result.current.actionError).toBe('Someone else moved first.');
    });
  });

  it('reconciles on reconnect and ends a wait whose events were missed', async () => {
    const onWaitEnded = vi.fn();
    const hook = await setup({ onWaitEnded });
    mocks.submitSessionOperation.mockResolvedValue({ kind: 'accepted', operation: operation(), replayed: false });
    await act(async () => {
      await hook.result.current.submitTurn({ action: 'Charge' });
    });
    expect(hook.result.current.busy).toBe(true);

    mocks.fetchSessionSnapshot.mockResolvedValue({
      revision: 4,
      session: session({ revision: 4 }),
      history: [turn(1), turn(2)],
      olderCount: 0,
      activeOperation: null,
      latestOperation: operation({ status: 'completed' }),
    });
    await act(async () => {
      mocks.handlers.onConnected();
    });
    await waitFor(() => expect(hook.result.current.turnPhase).toBe('ready'));
    expect(hook.result.current.history.map(t => t.id)).toEqual([1, 2]);
    expect(onWaitEnded).toHaveBeenCalledWith(null);
  });

  it('shows why an opening turn failed before this view opened', async () => {
    const hook = await setup({}, []);
    mocks.fetchSessionSnapshot.mockResolvedValue({
      revision: 3,
      session: session(),
      history: [],
      olderCount: 0,
      activeOperation: null,
      latestOperation: operation({ kind: 'start', status: 'failed', errorMessage: 'The DM lost the thread' }),
    });
    await act(async () => {
      mocks.handlers.onConnected();
    });
    await waitFor(() => expect(hook.result.current.actionError).toBe('The DM lost the thread'));
  });

  describe('history in pages', () => {
    const ids = (hook: Awaited<ReturnType<typeof setup>>) => hook.result.current.history.map(t => t.id);
    const reconnect = async (history: TurnResult[], olderCount: number) => {
      mocks.fetchSessionSnapshot.mockResolvedValue({ revision: 4, session: session({ revision: 4 }), history, olderCount, activeOperation: null, latestOperation: null });
      await act(async () => {
        mocks.handlers.onConnected();
      });
    };
    // Turns 5 and 6 are loaded, 1 to 4 are older; asking once brings 3 and 4.
    const setupWithOlderLoaded = async (presenter: SessionRuntimePresenter = {}) => {
      const hook = await setup(presenter, [turn(5), turn(6)], 4);
      expect(hook.result.current.olderTurnCount).toBe(4);
      mocks.apiFetch.mockImplementation((path: string) => {
        expect(path).toBe('/session/s1/history?limit=30&before=5');
        return json({ turns: [turn(3), turn(4)], olderCount: 2 });
      });
      await act(async () => {
        expect(await hook.result.current.loadOlderTurns()).toBe(true);
      });
      return hook;
    };

    it('puts older turns in front and tells the view how far indexes moved', async () => {
      const onOlderTurnsLoaded = vi.fn();
      const hook = await setupWithOlderLoaded({ onOlderTurnsLoaded });
      expect(ids(hook)).toEqual([3, 4, 5, 6]);
      expect(hook.result.current.olderTurnCount).toBe(2);
      expect(onOlderTurnsLoaded).toHaveBeenCalledWith(2);
    });

    it('keeps older turns when a reconnect brings the latest page again', async () => {
      const onHistoryLoaded = vi.fn();
      const hook = await setupWithOlderLoaded({ onHistoryLoaded });
      await reconnect([turn(5), turn(6)], 4);
      expect(ids(hook)).toEqual([3, 4, 5, 6]);
      expect(hook.result.current.olderTurnCount).toBe(2);
      expect(onHistoryLoaded).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ latestChanged: false }));

      await reconnect([turn(6), turn(7)], 5);
      expect(ids(hook)).toEqual([3, 4, 5, 6, 7]);
      expect(hook.result.current.olderTurnCount).toBe(2);
    });

    it('starts over from the latest page when it missed more than a page', async () => {
      const hook = await setupWithOlderLoaded();
      await reconnect([turn(40), turn(41)], 39);
      expect(ids(hook)).toEqual([40, 41]);
      expect(hook.result.current.olderTurnCount).toBe(39);
    });

    it('adds a page once when it was asked for twice, and reports a failed load', async () => {
      const hook = await setup({}, [turn(5)], 4);
      mocks.apiFetch.mockImplementation(() => json({ turns: [turn(3), turn(4)], olderCount: 2 }));
      await act(async () => {
        await Promise.all([hook.result.current.loadOlderTurns(), hook.result.current.loadOlderTurns()]);
      });
      expect(ids(hook)).toEqual([3, 4, 5]);

      mocks.apiFetch.mockImplementation(() => json({}, false));
      await act(async () => {
        expect(await hook.result.current.loadOlderTurns()).toBe(false);
      });
      expect(ids(hook)).toEqual([3, 4, 5]);
    });
  });
});
