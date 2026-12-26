import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebMusicPlayer } from './musicPlayer';

vi.mock('virtual:audio-catalog', () => ({
  audioCatalog: { music: { ambient: ['/calm-loop-1.mp3', '/calm-2.mp3'], danger: ['/battle-3.mp3'] }, sfx: {} },
}));

class FakeAudio extends EventTarget {
  static all: FakeAudio[] = [];
  src = '';
  volume = 1;
  paused = true;
  currentTime = 0;
  duration = 100;
  failNext = false;
  constructor() {
    super();
    FakeAudio.all.push(this);
  }
  getAttribute() {
    return this.src;
  }
  play() {
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(new Error('blocked'));
    }
    this.paused = false;
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
}

const playing = () => FakeAudio.all.filter(audio => !audio.paused).map(audio => audio.src);
const channel = (src: string) => FakeAudio.all.find(audio => audio.src === src && !audio.paused)!;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('Audio', FakeAudio);
  vi.spyOn(Math, 'random').mockReturnValue(0);
  FakeAudio.all = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('WebMusicPlayer', () => {
  it('goes back to the calm track where the battle interrupted it', async () => {
    const player = new WebMusicPlayer();
    await player.start('ambient');
    vi.advanceTimersByTime(5000);
    channel('/calm-loop-1.mp3').currentTime = 42;

    await player.start('danger');
    vi.advanceTimersByTime(5000);
    expect(playing()).toEqual(['/battle-3.mp3']);

    await player.start('ambient');
    vi.advanceTimersByTime(5000);
    expect(playing()).toEqual(['/calm-loop-1.mp3']);
    expect(channel('/calm-loop-1.mp3').currentTime).toBe(42);
  });

  it('restarts a seamless loop on the other channel just before it ends', async () => {
    const player = new WebMusicPlayer();
    await player.start('ambient');
    vi.advanceTimersByTime(5000);
    const first = channel('/calm-loop-1.mp3');
    first.currentTime = 98;
    first.dispatchEvent(new Event('timeupdate'));
    first.currentTime = 99.85;
    await vi.advanceTimersByTimeAsync(1850);
    expect(playing()).toEqual(['/calm-loop-1.mp3', '/calm-loop-1.mp3']);

    await vi.advanceTimersByTimeAsync(150);
    expect(first.paused).toBe(true);
    expect(channel('/calm-loop-1.mp3').volume).toBe(1);
  });

  it('plays a track that fades out again from its start', async () => {
    const player = new WebMusicPlayer();
    await player.start('danger');
    const track = channel('/battle-3.mp3');
    track.currentTime = 100;
    track.dispatchEvent(new Event('timeupdate'));
    track.paused = true;
    track.dispatchEvent(new Event('ended'));
    expect(track).toMatchObject({ src: '/battle-3.mp3', paused: false, currentTime: 0 });
  });

  it('skips to another track of the same mood', async () => {
    const player = new WebMusicPlayer();
    await player.start('ambient');
    await player.startNext('ambient');
    vi.advanceTimersByTime(5000);
    expect(playing()).toEqual(['/calm-2.mp3']);
  });

  it('keeps the old music when the new track fails, and tries again on the next start', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const player = new WebMusicPlayer();
    await player.start('ambient');
    vi.advanceTimersByTime(5000);
    FakeAudio.all.find(audio => audio.paused)!.failNext = true;
    await player.start('danger');
    expect(playing()).toEqual(['/calm-loop-1.mp3']);

    await player.start('danger');
    vi.advanceTimersByTime(5000);
    expect(playing()).toEqual(['/battle-3.mp3']);
  });

  it('stays silent when stopped while a track loads', async () => {
    const player = new WebMusicPlayer();
    const started = player.start('ambient');
    player.stop();
    await started;
    vi.advanceTimersByTime(5000);
    expect(playing()).toEqual([]);
  });
});
