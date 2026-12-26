import { audioCatalog } from 'virtual:audio-catalog';
import { audioMixer, type Fader } from './audioMixer';
import type { MusicCategory, MusicPlayer } from './audioTypes';

const CROSSFADE_DURATION = 5000;

export class WebMusicPlayer implements MusicPlayer {
  private channels: [HTMLAudioElement, HTMLAudioElement];
  // One per channel, made on first playback: the mixer opens with the player's opt-in.
  private faders: [Fader, Fader] | null = null;
  private activeChannelIndex = 0;
  private currentCategory: MusicCategory | null = null;
  private currentTrack: string | null = null;
  private currentTrackPlayCount = 0;
  private crossfadeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.channels = [new Audio(), new Audio()];
    this.channels.forEach((audio, index) => {
      audio.loop = false;
      audio.onended = () => {
        if (index !== this.activeChannelIndex) {
          return;
        }

        if (this.currentTrackPlayCount < 2) {
          this.currentTrackPlayCount++;
          audio.currentTime = 0;
          audio.play().catch(e => {
            if (e instanceof Error && e.name !== 'AbortError') {
              console.warn('Music loop failed', e);
            }
          });
        } else {
          this.playNext();
        }
      };
    });
  }

  public setVolume(volume: number) {
    audioMixer.music.fadeTo(volume);
  }

  // Smoothly ramp toward a new volume (e.g. ducking under narration sfx).
  public fadeVolumeTo(volume: number, durationMs = 350) {
    audioMixer.music.fadeTo(volume, durationMs);
  }

  public async start(category: MusicCategory): Promise<void> {
    if (this.currentCategory === category && this.currentTrack && !this.channels[this.activeChannelIndex].paused) {
      return;
    }

    this.currentCategory = category;
    await this.playNext(true);
  }

  public async skipTrack(): Promise<void> {
    await this.playNext(true);
  }

  public async startNext(category: MusicCategory): Promise<void> {
    this.currentCategory = category;
    await this.playNext(true);
  }

  public stop() {
    this.clearCrossfadeTimer();
    this.currentCategory = null;
    this.currentTrack = null;
    this.currentTrackPlayCount = 0;
    this.channels.forEach(audio => {
      audio.pause();
      audio.src = '';
    });
  }

  private async playNext(_forceFade = false) {
    if (!this.currentCategory) {
      return;
    }

    const tracks = audioCatalog.music[this.currentCategory] as readonly string[];
    if (tracks.length === 0) {
      return;
    }

    let nextTrack = tracks[Math.floor(Math.random() * tracks.length)];
    if (tracks.length > 1 && nextTrack === this.currentTrack) {
      nextTrack = tracks.find(t => t !== this.currentTrack) || nextTrack;
    }

    this.currentTrack = nextTrack;
    this.currentTrackPlayCount = 1;
    this.faders ??= [audioMixer.connect(this.channels[0], 'music'), audioMixer.connect(this.channels[1], 'music')];
    const outgoingIndex = this.activeChannelIndex;
    const incomingIndex = 1 - outgoingIndex;
    const incoming = this.channels[incomingIndex];

    // An older crossfade would otherwise still stop this channel when it ends.
    this.clearCrossfadeTimer();
    incoming.src = nextTrack;
    this.faders[incomingIndex].fadeTo(0);
    audioMixer.resume();

    try {
      await incoming.play();
      this.crossfade(outgoingIndex, incomingIndex, this.faders);
      this.activeChannelIndex = incomingIndex;
    } catch (e: unknown) {
      if (e instanceof Error && e.name !== 'AbortError') {
        console.warn('Music playback failed', e);
      }
    }
  }

  private clearCrossfadeTimer() {
    if (this.crossfadeTimer) {
      clearTimeout(this.crossfadeTimer);
      this.crossfadeTimer = null;
    }
  }

  private crossfade(outgoingIndex: number, incomingIndex: number, faders: [Fader, Fader]) {
    this.clearCrossfadeTimer();
    faders[outgoingIndex].fadeTo(0, CROSSFADE_DURATION);
    faders[incomingIndex].fadeTo(1, CROSSFADE_DURATION);
    this.crossfadeTimer = setTimeout(() => {
      this.crossfadeTimer = null;
      const outgoing = this.channels[outgoingIndex];
      outgoing.pause();
      outgoing.src = '';
    }, CROSSFADE_DURATION);
  }
}

export const musicPlayer = new WebMusicPlayer();
