import { audioMixer } from './audioMixer';
import type { AudioSettings } from './audioTypes';

// AbortError just means a pause() interrupted a pending play() - expected when
// tracked sfx (e.g. the narrating whoosh) are cut short by the next event.
function warnUnlessAborted(e: unknown) {
  if (e instanceof Error && e.name === 'AbortError') {
    return;
  }
  console.warn('[SfxPlayer] Playback failed', e);
}

const LOOP_FADE_MS = 300;
// Small random speed and pitch change, so one file sounds less identical.
const RATE_SPREAD = 0.05;
// After a silly clip, at least this many ordinary ones.
const ORDINARY_AFTER_SILLY = 2;

export class SfxPlayer {
  private settings: AudioSettings;
  // The file each list (one per effect) played last.
  private lastFiles = new WeakMap<readonly string[], string>();
  private ordinarySinceSilly = ORDINARY_AFTER_SILLY;

  constructor(settings: AudioSettings) {
    this.settings = settings;
    audioMixer.sfx.fadeTo(settings.sfxVolume);
  }

  public updateSettings(settings: AudioSettings) {
    this.settings = settings;
    audioMixer.sfx.fadeTo(settings.sfxVolume);
  }

  // Returns the started audio, or null when nothing plays.
  public play(path: string): HTMLAudioElement | null {
    if (!this.settings.enabled || !this.settings.sfxEnabled || this.settings.masterMuted) {
      return null;
    }
    const audio = new Audio(path);
    audioMixer.connect(audio, 'sfx');
    audio.play().catch(warnUnlessAborted);
    return audio;
  }

  // Never the same file twice in a row when there are others.
  private pick(options: readonly string[]): string {
    const others = options.filter(file => file !== this.lastFiles.get(options));
    const pool = others.length > 0 ? others : options;
    const file = pool[Math.floor(Math.random() * pool.length)];
    this.lastFiles.set(options, file);
    return file;
  }

  public playRandom(options: readonly string[]): HTMLAudioElement | null {
    if (options.length === 0) {
      return null;
    }
    return this.play(this.pick(options));
  }

  // Loops one of the files at a share of the effects volume. Returns how to fade it out, or null when nothing plays.
  public playLoop(options: readonly string[], level: number): (() => void) | null {
    if (options.length === 0 || !this.settings.enabled || !this.settings.sfxEnabled || this.settings.masterMuted) {
      return null;
    }
    const audio = new Audio(this.pick(options));
    audio.loop = true;
    const fader = audioMixer.connect(audio, 'sfx');
    fader.fadeTo(0);
    fader.fadeTo(level, LOOP_FADE_MS);
    audio.play().catch(warnUnlessAborted);
    return () => {
      fader.fadeTo(0, LOOP_FADE_MS);
      setTimeout(() => audio.pause(), LOOP_FADE_MS);
    };
  }

  // Dice and roll stings. Silly mode swaps in a silly clip now and then; alwaysSilly is for testing them.
  public playRollSound(normal: readonly string[], silly: readonly string[], alwaysSilly = false): HTMLAudioElement | null {
    let useSilly = false;
    if (this.settings.sillyMode && silly.length > 0) {
      useSilly = alwaysSilly || (this.ordinarySinceSilly >= ORDINARY_AFTER_SILLY && Math.random() < 0.5);
      this.ordinarySinceSilly = useSilly ? 0 : this.ordinarySinceSilly + 1;
    }
    const audio = this.playRandom(useSilly ? silly : normal);
    if (audio) {
      audio.preservesPitch = false;
      audio.playbackRate = 1 + (Math.random() * 2 - 1) * RATE_SPREAD;
    }
    return audio;
  }
}
