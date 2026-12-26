import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioManager } from './audioManager';

vi.mock('virtual:audio-catalog', () => ({
  audioCatalog: { music: {}, sfx: {
    diceRoll: { normal: [], silly: [] }, successRoll: { normal: [], silly: [] }, failedRoll: { normal: [], silly: [] },
    roll20: { normal: ['/sfx/roll-20/huzzah-1.mp3'], silly: [] },
  } },
}));
vi.mock('./musicPlayer', () => ({ musicPlayer: { setVolume: vi.fn(), setMuted: vi.fn(), stop: vi.fn(), start: vi.fn() } }));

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
