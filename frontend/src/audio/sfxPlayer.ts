import type { AudioSettings } from './audioTypes';

// AbortError just means a pause() interrupted a pending play() - expected when
// tracked sfx (e.g. the narrating whoosh) are cut short by the next event.
function warnUnlessAborted(e: unknown) {
  if (e instanceof Error && e.name === 'AbortError') {
    return;
  }
  console.warn('[SfxPlayer] Playback failed', e);
}

export class SfxPlayer {
  private settings: AudioSettings;

  constructor(settings: AudioSettings) {
    this.settings = settings;
  }

  public updateSettings(settings: AudioSettings) {
    this.settings = settings;
  }

  // Returns the started audio, or null when nothing plays.
  public play(path: string): HTMLAudioElement | null {
    if (!this.settings.enabled || !this.settings.sfxEnabled || this.settings.masterMuted) {
      return null;
    }
    const audio = new Audio(path);
    audio.volume = this.settings.sfxVolume;
    audio.play().catch(warnUnlessAborted);
    return audio;
  }

  public playRandom(options: readonly string[]): HTMLAudioElement | null {
    if (options.length === 0) {
      return null;
    }
    return this.play(options[Math.floor(Math.random() * options.length)]);
  }

  public playWithSillyChance(normal: readonly string[], silly: readonly string[]): HTMLAudioElement | null {
    const useSilly = this.settings.sillyMode && silly.length > 0 && Math.random() < 0.5;
    return this.playRandom(useSilly ? silly : normal);
  }
}
