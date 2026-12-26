import { audioCatalog } from 'virtual:audio-catalog';
import { audioMixer, type Fader } from './audioMixer';
import type { MusicCategory, MusicPlayer } from './audioTypes';

const CROSSFADE_MS = 5000;
// A seamless loop restarts this long before its end, so MP3 padding does not click.
const LOOP_OVERLAP_MS = 150;
// How long before its end the next round of a loop is loaded.
const LOOP_PREPARE_MS = 3000;

// Seamless loops say so in their file name; the other tracks fade out at the end.
const isSeamlessLoop = (track: string) => /-loop-/.test(track);

const remainingMs = (audio: HTMLAudioElement) => (audio.duration - audio.currentTime) * 1000;

export class WebMusicPlayer implements MusicPlayer {
  private channels: [HTMLAudioElement, HTMLAudioElement];
  // One per channel, made on first playback: the mixer opens with the player's opt-in.
  private faders: [Fader, Fader] | null = null;
  private activeChannelIndex = 0;
  private currentCategory: MusicCategory | null = null;
  private currentTrack: string | null = null;
  // The calm track a battle interrupted, and where.
  private interrupted: { track: string; position: number } | null = null;
  private crossfadeTimer: ReturnType<typeof setTimeout> | null = null;
  private loopTimer: ReturnType<typeof setTimeout> | null = null;
  // Changes with every new playback or stop, so a slow load that was replaced does nothing.
  private playbackId = 0;

  constructor() {
    this.channels = [new Audio(), new Audio()];
    this.channels.forEach((audio, index) => {
      audio.addEventListener('timeupdate', () => {
        if (index === this.activeChannelIndex) {
          this.prepareLoop(audio);
        }
      });
      // A track that fades out plays again; also a loop whose timer came too late (hidden tab).
      audio.addEventListener('ended', () => {
        if (index !== this.activeChannelIndex || !this.currentTrack) {
          return;
        }
        this.clearLoopTimer();
        audio.currentTime = 0;
        audio.play().catch(this.warnUnlessAborted);
      });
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
    const active = this.channels[this.activeChannelIndex];
    if (this.currentCategory === category && this.currentTrack) {
      if (active.paused) {
        audioMixer.resume();
        await active.play().catch(this.warnUnlessAborted);
      }
      return;
    }

    if (this.currentCategory === 'ambient' && this.currentTrack) {
      this.interrupted = { track: this.currentTrack, position: active.currentTime };
    }
    if (category === 'ambient' && this.interrupted) {
      const { track, position } = this.interrupted;
      this.interrupted = null;
      await this.play(category, track, CROSSFADE_MS, position);
      return;
    }
    await this.startNext(category);
  }

  // A different track of the category, when it has one.
  public async startNext(category: MusicCategory): Promise<void> {
    const tracks = audioCatalog.music[category] ?? [];
    const others = tracks.filter(track => track !== this.currentTrack);
    const options = others.length > 0 ? others : tracks;
    if (options.length > 0) {
      await this.play(category, options[Math.floor(Math.random() * options.length)], CROSSFADE_MS);
    }
  }

  public stop() {
    this.playbackId++;
    this.clearCrossfadeTimer();
    this.clearLoopTimer();
    this.currentCategory = null;
    this.currentTrack = null;
    this.interrupted = null;
    this.channels.forEach(audio => {
      audio.pause();
      audio.src = '';
    });
  }

  // Fades the other channel in with the track, and the active one out.
  private async play(category: MusicCategory, track: string, fadeMs: number, position = 0) {
    this.faders ??= [audioMixer.connect(this.channels[0], 'music'), audioMixer.connect(this.channels[1], 'music')];
    const playbackId = ++this.playbackId;
    const previous = { category: this.currentCategory, track: this.currentTrack, index: this.activeChannelIndex };
    const incomingIndex = 1 - previous.index;
    const incoming = this.channels[incomingIndex];
    const outgoing = this.channels[previous.index];

    // An older crossfade would otherwise still stop this channel when it ends.
    this.clearCrossfadeTimer();
    this.clearLoopTimer();
    this.currentCategory = category;
    this.currentTrack = track;
    this.activeChannelIndex = incomingIndex;
    if (incoming.getAttribute('src') !== track) {
      incoming.src = track;
    }
    this.faders[incomingIndex].fadeTo(0);
    audioMixer.resume();

    try {
      await incoming.play();
    } catch (e: unknown) {
      this.warnUnlessAborted(e);
      if (playbackId === this.playbackId) {
        // The old music goes on, and the next start tries again.
        this.currentCategory = previous.category;
        this.currentTrack = previous.track;
        this.activeChannelIndex = previous.index;
      }
      return;
    }
    if (playbackId !== this.playbackId) {
      return;
    }
    if (position > 0) {
      incoming.currentTime = position;
    }
    this.faders[previous.index].fadeTo(0, fadeMs);
    this.faders[incomingIndex].fadeTo(1, fadeMs);
    this.crossfadeTimer = setTimeout(() => {
      this.crossfadeTimer = null;
      outgoing.pause();
      outgoing.src = '';
    }, fadeMs);
  }

  // Near the end of a seamless loop: load it on the other channel and time the restart.
  private prepareLoop(audio: HTMLAudioElement) {
    const { currentCategory: category, currentTrack: track } = this;
    if (!category || !track || !isSeamlessLoop(track) || this.loopTimer || this.crossfadeTimer || !(remainingMs(audio) < LOOP_PREPARE_MS)) {
      return;
    }
    this.channels[1 - this.activeChannelIndex].src = track;
    this.loopTimer = setTimeout(() => {
      this.loopTimer = null;
      // Playback stalled meanwhile: the next timeupdate times it again.
      if (audio.paused || remainingMs(audio) > LOOP_OVERLAP_MS * 2) {
        return;
      }
      void this.play(category, track, LOOP_OVERLAP_MS);
    }, Math.max(0, remainingMs(audio) - LOOP_OVERLAP_MS));
  }

  private clearLoopTimer() {
    if (this.loopTimer) {
      clearTimeout(this.loopTimer);
      this.loopTimer = null;
    }
  }

  private clearCrossfadeTimer() {
    if (this.crossfadeTimer) {
      clearTimeout(this.crossfadeTimer);
      this.crossfadeTimer = null;
    }
  }

  // AbortError only means newer music or a stop replaced this one.
  private warnUnlessAborted = (e: unknown) => {
    if (!(e instanceof Error && e.name === 'AbortError')) {
      console.warn('Music playback failed', e);
    }
  };
}

export const musicPlayer = new WebMusicPlayer();
