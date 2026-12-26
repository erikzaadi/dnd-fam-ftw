import { browserTtsService } from './browserTtsService';
import { openAiTtsService } from './openaiTtsService';
import type { TtsSettings, OpenAiTtsVoice } from './ttsTypes';
import { devLog } from '../lib/devLog';
import { effectiveTtsVoice } from './ttsVoiceSupport';
import { audioManager } from '../audio/audioManager';

type SpeakNarrationInput = {
  text: string;
  settings: TtsSettings;
  hasTts: boolean;
  turnId?: number | string;
  cacheKey?: string;
  mainNarration?: boolean;
  carMode?: boolean;
};

function voiceFromSettings(settings: TtsSettings): OpenAiTtsVoice {
  return effectiveTtsVoice(settings.openAiVoice);
}

class NarrationTtsService {
  // Bumped by every stop, so a failed AI request can tell whether it is still wanted.
  private generation = 0;
  private narrating = false;
  private listeners = new Set<() => void>();

  // For useSyncExternalStore: true from the moment narration is asked for (loading
  // included) until it ends, fails or is stopped.
  public isNarrating = (): boolean => this.narrating;

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private setNarrating(narrating: boolean): void {
    if (this.narrating !== narrating) {
      this.narrating = narrating;
      audioManager.setDucked('speech', narrating);
      this.listeners.forEach(listener => listener());
    }
  }

  public isNarrationAvailable(settings: TtsSettings, hasTts: boolean, mainNarration = true): boolean {
    if (!settings.enabled) {
      return false;
    }
    if (mainNarration && settings.provider === 'openai' && hasTts) {
      return openAiTtsService.isSupported() || browserTtsService.isSupported();
    }
    return browserTtsService.isSupported();
  }

  public isNarrationSpeaking(): boolean {
    return openAiTtsService.isSpeaking() || browserTtsService.isSpeaking();
  }

  public stopNarration(): void {
    this.generation += 1;
    openAiTtsService.stop();
    browserTtsService.stop();
    this.setNarrating(false);
  }

  public async speakNarration(input: SpeakNarrationInput): Promise<void> {
    // Narration is part of the sound opt-in: silent until the player turns sound on.
    if (!input.settings.enabled || !audioManager.isAudible) {
      return;
    }

    this.stopNarration();
    const generation = this.generation;
    this.setNarrating(true);
    try {
      await this.speak(input, generation);
    } finally {
      // Newer narration that replaced this one keeps the flag.
      if (generation === this.generation) {
        this.setNarrating(false);
      }
    }
  }

  private async speak({
    text,
    settings,
    hasTts,
    turnId,
    cacheKey,
    mainNarration = true,
    carMode = false,
  }: SpeakNarrationInput, generation: number): Promise<void> {
    const shouldUseOpenAi = mainNarration && settings.provider === 'openai' && hasTts && openAiTtsService.isSupported();
    if (shouldUseOpenAi || carMode) {
      try {
        await openAiTtsService.speakNarration({
          text,
          voice: voiceFromSettings(settings),
          turnId,
          cacheKey,
          volume: settings.volume,
        });
        return;
      } catch (error) {
        // Stopped, replaced by newer narration, or blocked by autoplay rules:
        // the player did not ask to hear this, so nothing else may start speaking.
        if (generation !== this.generation) {
          return;
        }
        if (error instanceof DOMException && (error.name === 'AbortError' || error.name === 'NotAllowedError')) {
          return;
        }
        // The AI narrator failed (provider error, timeout, not configured):
        // this one utterance falls back to the device voice.
        devLog.warn('[TTS] AI narration failed, using the browser voice:', error);
        if (!browserTtsService.isSupported()) {
          return;
        }
      }
    }

    await browserTtsService.speakNarration(text, settings);
  }
}

export const narrationTtsService = new NarrationTtsService();
