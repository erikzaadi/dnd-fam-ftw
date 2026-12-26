import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FirstRunWizard } from './FirstRunWizard';
import { installMockLocalStorage } from '../test/mockLocalStorage';

const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  audio: {
    settings: { enabled: true, musicEnabled: true, sfxEnabled: true, masterMuted: false, musicVolume: 0.35, sfxVolume: 0.6, sillyMode: false, waitingSound: true, microphoneTones: true },
    setEnabled: vi.fn(),
    setMusicEnabled: vi.fn(),
    setSfxEnabled: vi.fn(),
    setSillyMode: vi.fn(),
  },
  tts: {
    settings: { enabled: false, autoSpeakNarration: false, provider: 'browser' },
    setProvider: vi.fn(),
    setEnabled: vi.fn(),
    setAutoSpeakNarration: vi.fn(),
  },
  stt: {
    settings: { enabled: false },
    setEnabled: vi.fn(),
  },
}));

vi.mock('../lib/api', () => ({
  apiFetch: mocks.apiFetch,
  imgSrc: (url: string | null | undefined) => url ?? '/images/default_scene.webp',
}));

vi.mock('../hooks/useCapabilities', () => ({
  useCapabilities: () => ({ capabilities: { hasCloudAI: true, hasTts: true }, loading: false }),
}));

vi.mock('../audio/useAudioSettings', () => ({
  useAudioSettings: () => mocks.audio,
}));

vi.mock('../tts/useTtsSettings', () => ({
  useTtsSettings: () => mocks.tts,
}));

vi.mock('../tts/browserTtsService', () => ({
  browserTtsService: { isSupported: () => true },
}));

vi.mock('../stt/useSttSettings', () => ({
  useSttSettings: () => mocks.stt,
}));

vi.mock('../stt/browserSpeechRecognitionService', () => ({
  getSpeechRecognitionCtor: () => null,
}));

beforeEach(() => {
  installMockLocalStorage();
  vi.clearAllMocks();
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn().mockReturnValue({ matches: false }),
  });
  mocks.apiFetch.mockResolvedValue(new Response(JSON.stringify({ imagesEnabled: true }), { status: 200 }));
});

describe('FirstRunWizard', () => {
  it('opens a first visit on the summary and skips without saving settings', () => {
    const onSkip = vi.fn();
    render(<FirstRunWizard onComplete={() => {}} onSkip={onSkip} />);

    expect(screen.getByText('First Setup')).toBeInTheDocument();
    expect(screen.getByText('Ready for the table')).toBeInTheDocument();
    expect(screen.queryByText('How should the story look?')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));

    expect(onSkip).toHaveBeenCalled();
    expect(mocks.tts.setEnabled).not.toHaveBeenCalled();
  });

  it('opens a replay on the Look step', () => {
    render(<FirstRunWizard replay onComplete={() => {}} onSkip={() => {}} />);
    expect(screen.getByText('How should the story look?')).toBeInTheDocument();
  });

  it('changes the defaults through the steps, back to the summary, and saves them', async () => {
    const onComplete = vi.fn();
    render(<FirstRunWizard onComplete={onComplete} onSkip={() => {}} />);

    fireEvent.click(screen.getByRole('button', { name: 'Change the defaults' }));
    expect(screen.getByText('How should the story look?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByText('AI Narrator'));
    fireEvent.click(screen.getByText('Read new turns automatically'));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByText('ZUG-MA-GEDDON'));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByText('Silly mode'));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText(/change voices, audio, images/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Go to Home' }));

    await waitFor(() => expect(onComplete).toHaveBeenCalled());

    expect(mocks.apiFetch).toHaveBeenCalledWith('/settings', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ imagesEnabled: true }),
    }));
    expect(mocks.tts.setProvider).toHaveBeenCalledWith('openai');
    expect(mocks.tts.setEnabled).toHaveBeenCalledWith(true);
    expect(mocks.tts.setAutoSpeakNarration).toHaveBeenCalledWith(true);
    expect(mocks.audio.setSillyMode).toHaveBeenCalledWith(true);
    expect(JSON.parse(localStorage.getItem('dnd-first-run-preferences') ?? '{}')).toEqual({ preferredGameMode: 'zug-ma-geddon' });
  });

  it('persists choices as soon as they are selected', async () => {
    render(<FirstRunWizard replay onComplete={() => {}} onSkip={() => {}} />);

    fireEvent.click(screen.getByText('Saving Mode'));
    await waitFor(() => expect(mocks.apiFetch).toHaveBeenCalledWith('/settings', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ imagesEnabled: false }),
    })));

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByText('AI Narrator'));
    expect(mocks.tts.setProvider).toHaveBeenCalledWith('openai');
    expect(mocks.tts.setEnabled).toHaveBeenCalledWith(true);

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByText('Fast'));
    expect(JSON.parse(localStorage.getItem('dnd-first-run-preferences') ?? '{}')).toEqual({ preferredGameMode: 'fast' });

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByText('Silly mode'));
    expect(mocks.audio.setSillyMode).toHaveBeenCalledWith(true);
  });

  const review = () => {
    const onComplete = vi.fn();
    render(<FirstRunWizard onComplete={onComplete} onSkip={() => {}} />);
    return onComplete;
  };

  it('saves the defaults and starts the guided adventure in one tap', async () => {
    const onComplete = review();
    mocks.apiFetch.mockResolvedValueOnce(new Response('{}')).mockResolvedValueOnce(Response.json({ id: 'guided' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start the guided adventure' }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledWith('guided'));
    expect(mocks.apiFetch).toHaveBeenCalledWith('/settings', expect.objectContaining({ body: JSON.stringify({ imagesEnabled: true }) }));
    expect(JSON.parse(localStorage.getItem('dnd-first-run-preferences') ?? '{}')).toEqual({ preferredGameMode: 'balanced' });
    expect(mocks.apiFetch).toHaveBeenLastCalledWith('/session/onboarding-start', { method: 'POST' });
    expect(localStorage.getItem('onboarding_session_id')).toBe('guided');
  });

  it('keeps Home available when the guided adventure hits a limit', async () => {
    const onComplete = review();
    mocks.apiFetch.mockResolvedValueOnce(new Response('{}')).mockResolvedValueOnce(
      Response.json({ error: 'session_limit', message: 'Realm full' }, { status: 403 }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Start the guided adventure' }));

    expect(await screen.findByText('Realm full')).toBeInTheDocument();
    expect(onComplete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Go to Home' }));
    await waitFor(() => expect(onComplete).toHaveBeenCalledWith());
  });

  it('preselects AI narration on mobile when OpenAI TTS is available', async () => {
    vi.mocked(window.matchMedia).mockReturnValue({ matches: true } as MediaQueryList);
    render(<FirstRunWizard onComplete={() => {}} onSkip={() => {}} />);

    expect(await screen.findByText('AI narrator')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change the defaults' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => {
      expect(screen.getByText('AI Narrator').closest('button')).toHaveClass('border-amber-500');
    });
  });
});
