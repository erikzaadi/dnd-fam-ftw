import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session, TurnResult } from '../types';
import { saveTyping } from '../lib/useTypedText';
import { useSessionRuntime } from '../session/useSessionRuntime';
import { SessionPage } from './Session';

const speech = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let narrating = false;
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    isNarrating: () => narrating,
    set: (value: boolean) => {
      narrating = value;
      listeners.forEach(listener => listener());
    },
  };
});

vi.mock('../session/useSessionRuntime', () => ({ useSessionRuntime: vi.fn() }));
vi.mock('../tts/narrationTtsService', () => ({
  narrationTtsService: {
    subscribe: speech.subscribe,
    isNarrating: speech.isNarrating,
    isNarrationSpeaking: speech.isNarrating,
    isNarrationAvailable: () => false,
    speakNarration: vi.fn(),
    stopNarration: vi.fn(),
  },
}));
vi.mock('../audio/audioManager', () => ({
  audioManager: { setTension: vi.fn(), startNarrating: vi.fn(), stopNarrating: vi.fn(), playSfx: vi.fn(), isAudible: false },
}));
vi.mock('../audio/useAudioSettings', () => ({ useAudioSettings: () => ({ settings: { masterMuted: true }, setMasterMuted: vi.fn() }) }));
vi.mock('../hooks/useCapabilities', () => ({ useCapabilities: () => ({ capabilities: { hasTts: false } }) }));

// 100 letters: 3.5 seconds of typing.
// Shows in three parts, a second apart.
const NARRATION = 'The bridge sways. '.repeat(6).slice(0, 100);
const family = { id: 'fam-1', name: 'Grom', class: 'Fighter', species: 'Orc', quirk: 'Stubborn', hp: 12, max_hp: 15, status: 'active', stats: { might: 3, magic: 0, mischief: 1 }, inventory: [] };
const healer = { id: 'ai-1', name: 'Bramble', class: 'Cleric', species: 'Gnome', quirk: 'Hums', hp: 10, max_hp: 10, status: 'active', stats: { might: 1, magic: 3, mischief: 1 }, inventory: [], playedBy: 'ai', aiRole: 'healer' };

const playAiHeroTurn = vi.fn();

// The adventure with the AI hero (or, with an id, someone else) up and one fresh turn.
const renderSession = async (activeCharacterId = 'ai-1') => {
  const session = {
    id: 'session-ai', displayName: 'Bridge', scene: 'Rope bridge', turn: 8, savingsMode: true,
    interventionState: { rescuesUsed: 0 }, activeCharacterId, party: [family, healer],
  } as unknown as Session;
  const turn = { id: 7, narration: NARRATION, choices: [], imagePrompt: null, imageSuggested: false } as unknown as TurnResult;
  const history = [turn];
  let presenter: Parameters<typeof useSessionRuntime>[0]['presenter'];
  vi.mocked(useSessionRuntime).mockImplementation(options => {
    presenter = options.presenter;
    return {
      session,
      history,
      olderTurnCount: 0,
      turnPhase: 'ready',
      busy: false,
      actionError: null,
      setActionError: vi.fn(),
      previewThinking: false,
      actionPreview: null,
      connectionState: 'connected',
      revisionRef: { current: 0 },
      playAiHeroTurn,
    } as unknown as ReturnType<typeof useSessionRuntime>;
  });
  render(
    <MemoryRouter initialEntries={['/session/session-ai']}>
      <Routes>
        <Route path="/session/:id" element={<SessionPage />} />
      </Routes>
    </MemoryRouter>,
  );
  await act(async () => {
    presenter?.onTurnAppended?.(turn, 0);
  });
};

const panel = () => within(screen.getByTestId('ai-hero-turn-panel'));
const strip = () => within(screen.getByTestId('ai-hero-turn-strip'));

// One second per act, so each tick's render schedules the next tick.
const wait = async (seconds: number) => {
  for (let i = 0; i < seconds; i++) {
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
  }
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({}) }));
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  playAiHeroTurn.mockResolvedValue({ ok: true });
});

afterEach(() => {
  act(() => speech.set(false));
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('SessionPage with an AI hero up (#515)', () => {
  it('starts the count only once the whole scene is shown', async () => {
    await renderSession();
    expect(panel().getByText("Bramble acts once you've read this")).toBeInTheDocument();
    await wait(1);
    expect(panel().queryByText(/acting in/)).not.toBeInTheDocument();
    await wait(1);
    expect(panel().getByText('Bramble is up, acting in 10')).toBeInTheDocument();
    await wait(9);
    expect(playAiHeroTurn).not.toHaveBeenCalled();
    await wait(1);
    expect(playAiHeroTurn).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('shows the whole scene once the story opens fullscreen', async () => {
    await renderSession();
    await act(async () => {
      fireEvent.keyDown(window, { key: 'n' });
    });
    expect(panel().getByText('Bramble is up, acting in 10')).toBeInTheDocument();
  });

  it('holds the count while the scene is read aloud', async () => {
    saveTyping(false);
    speech.set(true);
    await renderSession();
    await wait(15);
    expect(panel().getByText("Bramble acts once you've read this")).toBeInTheDocument();
    expect(playAiHeroTurn).not.toHaveBeenCalled();
    act(() => speech.set(false));
    expect(panel().getByText('Bramble is up, acting in 10')).toBeInTheDocument();
    await wait(10);
    expect(playAiHeroTurn).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('counts at once with typing off and no read-aloud', async () => {
    saveTyping(false);
    await renderSession();
    expect(panel().getByText('Bramble is up, acting in 10')).toBeInTheDocument();
    await wait(9);
    expect(playAiHeroTurn).not.toHaveBeenCalled();
    await wait(1);
    expect(playAiHeroTurn).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('holds the count while a hint is written and sends the hint', async () => {
    saveTyping(false);
    await renderSession();
    const field = panel().getByLabelText('Give a hint');
    act(() => field.focus());
    await wait(3);
    expect(panel().getByText('Bramble is up, acting in 10')).toBeInTheDocument();
    fireEvent.change(field, { target: { value: ' Look after Grom ' } });
    act(() => field.blur());
    await wait(3);
    expect(panel().getByText('Bramble is up, acting in 10')).toBeInTheDocument();
    fireEvent.change(field, { target: { value: '' } });
    await wait(2);
    expect(panel().getByText('Bramble is up, acting in 8')).toBeInTheDocument();
    fireEvent.change(field, { target: { value: ' Look after Grom ' } });
    await act(async () => {
      fireEvent.click(panel().getByRole('button', { name: /act with this hint/i }));
    });
    expect(playAiHeroTurn).toHaveBeenCalledExactlyOnceWith(false, 'Look after Grom');
  });

  it('shows no AI panel while a family hero is up', async () => {
    await renderSession('fam-1');
    expect(screen.queryByTestId('ai-hero-turn-panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ai-hero-turn-strip')).not.toBeInTheDocument();
  });
});

// jsdom has no layout: the strip's wrapper hides it from xl up, like the phone's bottom bar.
describe('SessionPage on a phone with an AI hero up and the actions closed (#518)', () => {
  it('shows the wait and then the count over the story', async () => {
    await renderSession();
    expect(strip().getByText("Bramble acts once you've read this")).toBeInTheDocument();
    await wait(2);
    expect(strip().getByText('Bramble acts in 10s')).toBeInTheDocument();
    expect(screen.getByTestId('ai-hero-turn-strip').parentElement).toHaveClass('xl:hidden');
  });

  it('lets the AI hero act now', async () => {
    await renderSession();
    await act(async () => {
      fireEvent.click(strip().getByRole('button', { name: 'Act now' }));
    });
    expect(playAiHeroTurn).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('opens the actions with the hero\'s dock when the family takes the turn', async () => {
    await renderSession();
    fireEvent.click(strip().getByRole('button', { name: "I'll play Bramble this turn" }));
    expect(screen.queryByTestId('ai-hero-turn-strip')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ai-hero-turn-panel')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide actions' })).toBeInTheDocument();
    await wait(15);
    expect(playAiHeroTurn).not.toHaveBeenCalled();
  });

  it('gives way to the panel when the actions open', async () => {
    await renderSession();
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Session mobile tools' })).getByRole('button', { name: /actions/i }));
    expect(screen.queryByTestId('ai-hero-turn-strip')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('ai-hero-turn-panel')).toHaveLength(2);
  });
});

describe('SessionPage keeping an AI hero after a take-over (#524)', () => {
  const keepLine = () => screen.queryByTestId('keep-ai-hero');

  it('saves the hero as a family hero and keeps the draft', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => (
      init?.method === 'PUT'
        ? { ok: true, status: 200, json: async () => ({}) }
        : { ok: false, status: 404, json: async () => ({}) }
    ));
    vi.stubGlobal('fetch', fetchMock);
    await renderSession();
    expect(keepLine()).not.toBeInTheDocument();

    fireEvent.click(panel().getByRole('button', { name: /I'll play Bramble this turn/ }));
    expect(screen.getByText("Bramble is the AI's hero. Want to play Bramble from now on?")).toBeInTheDocument();
    const box = screen.getByLabelText('What do you try?') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'Bramble hums a lullaby' } });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Play Bramble from now on' }));
    });

    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(put?.[0]).toContain('/character/ai-1');
    const body = JSON.parse(String(put?.[1]?.body)) as { characterData: Record<string, unknown> };
    expect(body.characterData).toMatchObject({ name: 'Bramble', playedBy: 'family' });
    expect(body.characterData).not.toHaveProperty('aiRole');
    expect(keepLine()).not.toBeInTheDocument();
    expect((screen.getByLabelText('What do you try?') as HTMLTextAreaElement).value).toBe('Bramble hums a lullaby');
  });

  it('shows why the switch failed and keeps the take-over turn', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ message: 'Keep one hero as a family hero.' }) })));
    await renderSession();
    fireEvent.click(panel().getByRole('button', { name: /I'll play Bramble this turn/ }));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Play Bramble from now on' }));
    });

    expect(screen.getByRole('alert')).toHaveTextContent('Keep one hero as a family hero.');
    expect(screen.queryByTestId('ai-hero-turn-panel')).not.toBeInTheDocument();
  });

  it('is absent on a family hero\'s turn', async () => {
    await renderSession('fam-1');
    expect(keepLine()).not.toBeInTheDocument();
  });
});
