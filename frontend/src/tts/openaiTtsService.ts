import { reportSpeech } from '../lib/useTypedText';
import { apiFetch } from '../lib/api';
import type { OpenAiTtsVoice } from './ttsTypes';
import { OPENAI_TTS_DEFAULT_VOICE } from './ttsTypes';
import { getStaticPhrasePath } from './staticTtsPhrasesService';

const TTS_CACHE_MAX_BYTES = 10 * 1024 * 1024;
const TTS_REQUEST_TIMEOUT_MS = 15000;

// A request that ran out of time is a failure the caller may recover from.
// A request aborted by stop() is the player's choice and stays an AbortError.
export class TtsRequestTimeoutError extends Error {
  constructor() {
    super('AI narration request timed out');
    this.name = 'TtsRequestTimeoutError';
  }
}

type OpenAiTtsInput = {
  text: string;
  voice?: OpenAiTtsVoice;
  turnId?: number | string;
  cacheKey?: string;
  volume?: number;
};

type CacheEntry = {
  url: string;
  bytes: number;
};

function cacheKey(turnId: number | string, voice: OpenAiTtsVoice) {
  return `${turnId}:${voice}`;
}

class OpenAiTtsService {
  private currentAudio: HTMLAudioElement | null = null;
  private currentResolve: (() => void) | null = null;
  private currentAbortController: AbortController | null = null;
  private playbackGeneration = 0;
  private _speaking = false;
  private cache = new Map<string, CacheEntry>();
  private cacheTotalBytes = 0;

  public isSupported(): boolean {
    return typeof window !== 'undefined' && typeof Audio !== 'undefined' && typeof URL !== 'undefined';
  }

  public isSpeaking(): boolean {
    return this._speaking;
  }

  public async speakNarration({ text, voice = OPENAI_TTS_DEFAULT_VOICE, turnId, cacheKey: explicitCacheKey, volume = 1 }: OpenAiTtsInput): Promise<void> {
    if (!this.isSupported()) {
      return;
    }

    this.stop();
    const generation = this.playbackGeneration;

    // Serve static phrase directly if available - zero latency, zero API cost
    if (explicitCacheKey) {
      const staticPath = getStaticPhrasePath(explicitCacheKey, voice);
      if (staticPath) {
        await this.playUrl(staticPath, volume, generation, text);
        return;
      }
    }

    const key = explicitCacheKey
      ? `${explicitCacheKey}:${voice}`
      : (turnId === undefined ? null : cacheKey(turnId, voice));
    const cached = key ? this.cache.get(key) : null;
    if (cached && key) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      await this.playUrl(cached.url, volume, generation, text);
      return;
    }

    const controller = new AbortController();
    this.currentAbortController = controller;
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, TTS_REQUEST_TIMEOUT_MS);
    try {
      const response = await apiFetch('/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, voice }),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`OpenAI TTS failed with ${response.status}`);
      }

      const audioBuffer = await response.arrayBuffer();
      const bytes = audioBuffer.byteLength;
      const blob = new Blob([audioBuffer], { type: 'audio/mpeg' });
      const url = URL.createObjectURL(blob);

      if (generation !== this.playbackGeneration) {
        URL.revokeObjectURL(url);
        return;
      }

      await this.playUrl(url, volume, generation, text);

      if (key) {
        this.storeCacheEntry(key, { url, bytes });
      } else {
        URL.revokeObjectURL(url);
      }
    } catch (error) {
      if (timedOut) {
        throw new TtsRequestTimeoutError();
      }
      throw error;
    } finally {
      window.clearTimeout(timeout);
      if (this.currentAbortController === controller) {
        this.currentAbortController = null;
      }
    }
  }

  public stop(): void {
    this.playbackGeneration += 1;
    if (this.currentAbortController) {
      this.currentAbortController.abort();
      this.currentAbortController = null;
    }
    if (this.currentAudio) {
      this.currentAudio.pause();
      this.currentAudio.currentTime = 0;
      this.currentAudio = null;
    }
    if (this.currentResolve) {
      this.currentResolve();
      this.currentResolve = null;
    }
    this._speaking = false;
  }

  public clearCache(): void {
    for (const entry of this.cache.values()) {
      URL.revokeObjectURL(entry.url);
    }
    this.cache.clear();
    this.cacheTotalBytes = 0;
  }

  private storeCacheEntry(key: string, entry: CacheEntry): void {
    const existing = this.cache.get(key);
    if (existing) {
      URL.revokeObjectURL(existing.url);
      this.cacheTotalBytes -= existing.bytes;
      this.cache.delete(key);
    }

    while (this.cacheTotalBytes + entry.bytes > TTS_CACHE_MAX_BYTES && this.cache.size > 0) {
      const oldestKey = this.cache.keys().next().value as string | undefined;
      if (!oldestKey) {
        break;
      }
      const oldest = this.cache.get(oldestKey);
      if (oldest) {
        URL.revokeObjectURL(oldest.url);
        this.cacheTotalBytes -= oldest.bytes;
      }
      this.cache.delete(oldestKey);
    }

    if (entry.bytes <= TTS_CACHE_MAX_BYTES) {
      this.cache.set(key, entry);
      this.cacheTotalBytes += entry.bytes;
    } else {
      URL.revokeObjectURL(entry.url);
    }
  }

  private playUrl(url: string, volume: number, generation: number, text: string): Promise<void> {
    return new Promise(resolve => {
      if (generation !== this.playbackGeneration) {
        resolve();
        return;
      }

      const audio = new Audio(url);
      this.currentAudio = audio;
      this._speaking = true;
      audio.volume = Math.max(0, Math.min(1, volume));

      const finish = () => {
        if (generation !== this.playbackGeneration) {
          resolve();
          return;
        }
        if (this.currentAudio === audio) {
          this.currentAudio = null;
          this._speaking = false;
        }
        if (this.currentResolve === finish) {
          this.currentResolve = null;
        }
        resolve();
      };

      this.currentResolve = finish;
      audio.ontimeupdate = () => reportSpeech(text, audio.currentTime / audio.duration);
      audio.onended = () => {
        reportSpeech(text, 1);
        finish();
      };
      audio.onerror = finish;

      audio.play().catch(() => finish());
    });
  }
}

export const openAiTtsService = new OpenAiTtsService();
