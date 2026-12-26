import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TtsSettings } from './ttsTypes';

const mocks = vi.hoisted(() => ({
  openAi: {
    isSupported: vi.fn(() => true),
    isSpeaking: vi.fn(() => false),
    stop: vi.fn(),
    speakNarration: vi.fn(),
  },
  browser: {
    isSupported: vi.fn(() => true),
    isSpeaking: vi.fn(() => false),
    stop: vi.fn(),
    speakNarration: vi.fn(),
  },
  audio: { isAudible: true, setDucked: vi.fn() },
}));

vi.mock('./openaiTtsService', () => ({ openAiTtsService: mocks.openAi }));
vi.mock('./browserTtsService', () => ({ browserTtsService: mocks.browser }));
vi.mock('../audio/audioManager', () => ({ audioManager: mocks.audio }));

import { narrationTtsService } from './narrationTtsService';

const settings: TtsSettings = {
  enabled: true,
  autoSpeakNarration: true,
  provider: 'openai',
  volume: 1,
  rate: 1,
  pitch: 1,
  preferredVoiceURI: null,
  preferredVoiceName: null,
  preferredLang: null,
  preferredStyle: 'neutral',
  browserGenderHint: 'any',
  openAiVoice: 'ash',
  openAiVoiceChosen: false,
};

const speak = (overrides: Partial<Parameters<typeof narrationTtsService.speakNarration>[0]> = {}) =>
  narrationTtsService.speakNarration({ text: 'The door creaks open.', settings, hasTts: true, ...overrides });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.openAi.isSupported.mockReturnValue(true);
  mocks.browser.isSupported.mockReturnValue(true);
  mocks.openAi.speakNarration.mockResolvedValue(undefined);
  mocks.browser.speakNarration.mockResolvedValue(undefined);
  mocks.audio.isAudible = true;
});

describe('narrationTtsService.speakNarration', () => {
  it('uses the AI narrator alone when it succeeds', async () => {
    await speak();

    expect(mocks.openAi.speakNarration).toHaveBeenCalledWith(expect.objectContaining({ text: 'The door creaks open.', voice: 'ash' }));
    expect(mocks.browser.speakNarration).not.toHaveBeenCalled();
  });

  it('falls back to the browser voice when the AI narrator fails', async () => {
    mocks.openAi.speakNarration.mockRejectedValue(new Error('OpenAI TTS failed with 502'));

    await speak();

    expect(mocks.browser.speakNarration).toHaveBeenCalledWith('The door creaks open.', settings);
  });

  it('falls back in car mode too, which always tries the AI narrator first', async () => {
    mocks.openAi.speakNarration.mockRejectedValue(new Error('OpenAI TTS failed with 503'));

    await speak({ carMode: true, hasTts: false, settings: { ...settings, provider: 'browser' } });

    expect(mocks.openAi.speakNarration).toHaveBeenCalled();
    expect(mocks.browser.speakNarration).toHaveBeenCalled();
  });

  it('stays silent when the request was aborted', async () => {
    mocks.openAi.speakNarration.mockRejectedValue(new DOMException('aborted', 'AbortError'));

    await speak();

    expect(mocks.browser.speakNarration).not.toHaveBeenCalled();
  });

  it('stays silent when autoplay was blocked', async () => {
    mocks.openAi.speakNarration.mockRejectedValue(new DOMException('blocked', 'NotAllowedError'));

    await speak();

    expect(mocks.browser.speakNarration).not.toHaveBeenCalled();
  });

  it('stays silent when narration was stopped while the AI request was failing', async () => {
    mocks.openAi.speakNarration.mockImplementation(async () => {
      narrationTtsService.stopNarration();
      throw new Error('OpenAI TTS failed with 502');
    });

    await speak();

    expect(mocks.browser.speakNarration).not.toHaveBeenCalled();
  });

  it('stays silent after a failure on a device without browser speech', async () => {
    mocks.openAi.speakNarration.mockRejectedValue(new Error('OpenAI TTS failed with 502'));
    mocks.browser.isSupported.mockReturnValue(false);

    await speak();

    expect(mocks.browser.speakNarration).not.toHaveBeenCalled();
  });

  it('does nothing when narration is turned off', async () => {
    await speak({ settings: { ...settings, enabled: false } });

    expect(mocks.openAi.speakNarration).not.toHaveBeenCalled();
    expect(mocks.browser.speakNarration).not.toHaveBeenCalled();
  });

  it('does nothing until the player opts in to sound', async () => {
    mocks.audio.isAudible = false;

    await speak();

    expect(mocks.openAi.speakNarration).not.toHaveBeenCalled();
    expect(mocks.browser.speakNarration).not.toHaveBeenCalled();
  });
});

describe('narrationTtsService.isNarrating', () => {
  it('is true from asking until the narration ends, and tells subscribers both times', async () => {
    let finish!: () => void;
    mocks.openAi.speakNarration.mockReturnValue(new Promise<void>(resolve => {
      finish = resolve;
    }));
    const heard: boolean[] = [];
    const unsubscribe = narrationTtsService.subscribe(() => heard.push(narrationTtsService.isNarrating()));

    const spoken = speak();
    expect(narrationTtsService.isNarrating()).toBe(true);
    finish();
    await spoken;
    unsubscribe();

    expect(heard).toEqual([true, false]);
  });

  it('ends at once when stopped, and stays on for the narration that replaced an older one', async () => {
    const finish: (() => void)[] = [];
    mocks.openAi.speakNarration.mockImplementation(() => new Promise<void>(resolve => finish.push(resolve)));

    const first = speak();
    const second = speak();
    finish[0]();
    await first;
    expect(narrationTtsService.isNarrating()).toBe(true);

    narrationTtsService.stopNarration();
    expect(narrationTtsService.isNarrating()).toBe(false);
    finish[1]();
    await second;
  });

  it('stays off when sound is off', async () => {
    mocks.audio.isAudible = false;
    const spoken = speak();
    expect(narrationTtsService.isNarrating()).toBe(false);
    await spoken;
  });
});

describe('ducking the music under narration', () => {
  const ducked = () => mocks.audio.setDucked.mock.calls.map(([, on]) => on);

  it('ducks while speaking and restores when it ends', async () => {
    await speak();
    expect(mocks.audio.setDucked.mock.calls).toEqual([['speech', true], ['speech', false]]);
  });

  it('restores when narration is stopped', async () => {
    let finish!: () => void;
    mocks.openAi.speakNarration.mockReturnValue(new Promise<void>(resolve => {
      finish = resolve;
    }));
    const spoken = speak();
    narrationTtsService.stopNarration();
    expect(ducked()).toEqual([true, false]);
    finish();
    await spoken;
    expect(ducked()).toEqual([true, false]);
  });

  it('restores when both voices fail', async () => {
    mocks.openAi.speakNarration.mockRejectedValue(new Error('OpenAI TTS failed with 502'));
    mocks.browser.speakNarration.mockRejectedValue(new Error('no voice'));
    await expect(speak()).rejects.toThrow('no voice');
    expect(ducked()).toEqual([true, false]);
  });

  it('stays ducked for newer narration when the replaced one ends', async () => {
    const finish: (() => void)[] = [];
    mocks.openAi.speakNarration.mockImplementation(() => new Promise<void>(resolve => finish.push(resolve)));
    const first = speak();
    const second = speak();
    finish[0]();
    await first;
    expect(ducked().at(-1)).toBe(true);
    finish[1]();
    await second;
    expect(ducked().at(-1)).toBe(false);
  });
});
