import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioManager, MIN_MOOD_MS } from './audioManager';
import { musicPlayer } from './musicPlayer';

vi.mock('virtual:audio-catalog', () => ({
  audioCatalog: { music: {}, sfx: {
    diceRoll: { normal: [], silly: [] }, successRoll: { normal: [], silly: [] }, failedRoll: { normal: [], silly: [] },
    roll20: { normal: ['/sfx/roll-20/huzzah-1.mp3'], silly: [] },
  } },
}));
vi.mock('./musicPlayer', () => ({ musicPlayer: { setVolume: vi.fn(), stop: vi.fn(), start: vi.fn(), fadeVolumeTo: vi.fn() } }));

const settings = { enabled: true, musicEnabled: false, sfxEnabled: true, masterMuted: false, musicVolume: 0, sfxVolume: 1, sillyMode: false };

describe('the level-up sound', () => {
  let started: FakeAudio[] = [];
  class FakeAudio extends EventTarget {
    src: string;
    paused = true;
    ended = false;
    volume = 1;
    constructor(src = '') {
      super();
      this.src = src;
    }
    play() {
      this.paused = false;
      started.push(this);
      return Promise.resolve();
    }
  }
  const huzzahs = () => started.filter(audio => audio.src.endsWith('huzzah-1.mp3'));
  const manager = (overrides: Partial<typeof settings> = {}) => {
    const audio = new AudioManager();
    audio.updateSettings({ ...settings, ...overrides });
    audio.unlock();
    return audio;
  };

  beforeEach(() => {
    started = [];
    vi.stubGlobal('Audio', FakeAudio);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('plays the huzzah, and nothing with sound effects off', () => {
    manager().playSfx('level-up');
    expect(huzzahs()).toHaveLength(1);
    manager({ sfxEnabled: false }).playSfx('level-up');
    expect(huzzahs()).toHaveLength(1);
  });

  it('waits for the sound of a natural 20 to end', () => {
    const audio = manager();
    audio.playSfx('roll-20');
    audio.playSfx('level-up');
    expect(huzzahs()).toHaveLength(1);
    huzzahs()[0].dispatchEvent(new Event('ended'));
    expect(huzzahs()).toHaveLength(2);
  });
});

describe('ducking', () => {
  it('follows the strongest reason, and a settings change keeps it', () => {
    const audio = new AudioManager();
    const lastFade = () => vi.mocked(musicPlayer.fadeVolumeTo).mock.lastCall?.[0];
    audio.updateSettings({ ...settings, musicVolume: 0.4 });
    audio.setDucked('waiting', true);
    expect(lastFade()).toBeCloseTo(0.2);
    audio.setDucked('speech', true);
    expect(lastFade()).toBeCloseTo(0.14);
    audio.updateSettings({ ...settings, musicVolume: 1 });
    expect(musicPlayer.setVolume).toHaveBeenLastCalledWith(0.35);
    audio.setDucked('speech', false);
    audio.setDucked('waiting', false);
    expect(lastFade()).toBe(1);
  });
});

describe('the music mood', () => {
  let turnId = 0;
  let audio: AudioManager;
  const nextTurn = (tension: 'low' | 'high', inFight = false, ending = false) =>
    audio.setScene({ inFight, ending, turn: { id: ++turnId, tension } });
  const moods = () => vi.mocked(musicPlayer.start).mock.calls.map(([mood]) => mood);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('Audio', class {
      play() {
        return Promise.resolve();
      }
    });
    audio = new AudioManager();
    audio.unlock();
    audio.updateSettings({ ...settings, musicEnabled: true });
    vi.mocked(musicPlayer.start).mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('starts and ends battle music at once with a fight', () => {
    nextTurn('low');
    nextTurn('high', true);
    nextTurn('high');
    expect(moods()).toEqual(['ambient', 'danger', 'ambient']);
    // The turn that ended the fight does not count as a tense one.
    nextTurn('high');
    vi.advanceTimersByTime(MIN_MOOD_MS);
    expect(moods()).toEqual(['ambient', 'danger', 'ambient']);
  });

  it('needs two tense turns in a row, and counts a turn once', () => {
    nextTurn('low');
    vi.advanceTimersByTime(MIN_MOOD_MS);
    nextTurn('high');
    audio.setScene({ inFight: false, turn: { id: turnId, tension: 'high' } });
    nextTurn('low');
    nextTurn('high');
    expect(moods()).toEqual(['ambient']);
    nextTurn('high');
    expect(moods()).toEqual(['ambient', 'danger']);
  });

  it('keeps a mood for its minimum time, then follows the latest turn', () => {
    nextTurn('low');
    nextTurn('high');
    nextTurn('high');
    vi.advanceTimersByTime(MIN_MOOD_MS - 1);
    expect(moods()).toEqual(['ambient']);
    vi.advanceTimersByTime(1);
    expect(moods()).toEqual(['ambient', 'danger']);

    nextTurn('low');
    nextTurn('high');
    nextTurn('high');
    vi.advanceTimersByTime(MIN_MOOD_MS);
    expect(moods()).toEqual(['ambient', 'danger']);
  });

  it('settles at once for the ending, and forgets the mood when the music stops', () => {
    nextTurn('low');
    vi.advanceTimersByTime(MIN_MOOD_MS);
    nextTurn('high');
    nextTurn('high');
    nextTurn('low', false, true);
    expect(moods()).toEqual(['ambient', 'danger', 'ambient']);

    nextTurn('high');
    nextTurn('high');
    audio.stopMusic();
    vi.advanceTimersByTime(MIN_MOOD_MS);
    expect(moods()).toHaveLength(3);
  });

  it('starts battle music on the first tap when the player comes back mid-fight', async () => {
    audio = new AudioManager();
    audio.updateSettings({ ...settings, musicEnabled: true });
    nextTurn('high', true);
    expect(moods()).toEqual([]);
    audio.unlock();
    await vi.advanceTimersByTimeAsync(0);
    expect(moods()).toEqual(['danger']);
  });

  it('stays silent on pages without an adventure when sound is turned on there', async () => {
    nextTurn('low');
    audio.stopMusic();
    audio.updateSettings({ ...settings, musicEnabled: true });
    expect(moods()).toEqual(['ambient']);
  });
});
