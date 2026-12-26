import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AUDIO_SETTINGS } from './audioTypes';
import { SfxPlayer } from './sfxPlayer';

const settings = { ...DEFAULT_AUDIO_SETTINGS, enabled: true };
const normal = ['/a.mp3', '/b.mp3', '/c.mp3'];
const silly = ['/silly/x.mp3'];

let played: { src: string; playbackRate: number; preservesPitch: boolean }[] = [];

// Small seeded generator, so a failure repeats.
const seedRandom = (seed: number) => {
  let state = seed;
  vi.spyOn(Math, 'random').mockImplementation(() => {
    state = (state * 1664525 + 1013904223) % 2 ** 32;
    return state / 2 ** 32;
  });
};

beforeEach(() => {
  played = [];
  seedRandom(616);
  vi.stubGlobal('Audio', class {
    src: string;
    volume = 1;
    playbackRate = 1;
    preservesPitch = true;
    constructor(src: string) {
      this.src = src;
    }
    play() {
      played.push(this);
      return Promise.resolve();
    }
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('SfxPlayer', () => {
  it('never plays the same file twice in a row, and plays them all', () => {
    const player = new SfxPlayer(settings);
    for (let i = 0; i < 100; i++) {
      player.playRandom(normal);
    }
    expect(played.some((audio, i) => audio.src === played[i - 1]?.src)).toBe(false);
    expect(new Set(played.map(audio => audio.src)).size).toBe(3);
  });

  it('repeats a file that has no others, at a slightly different speed and pitch', () => {
    const player = new SfxPlayer(settings);
    for (let i = 0; i < 100; i++) {
      player.playRollSound(['/dice.mp3'], []);
    }
    const rates = played.map(audio => audio.playbackRate);
    expect(Math.min(...rates)).toBeGreaterThanOrEqual(0.95);
    expect(Math.max(...rates)).toBeLessThanOrEqual(1.05);
    expect(new Set(rates).size).toBeGreaterThan(50);
    expect(played.every(audio => !audio.preservesPitch)).toBe(true);
  });

  it('plays a silly clip at most once every three rolls, and only in silly mode', () => {
    const player = new SfxPlayer({ ...settings, sillyMode: true });
    for (let i = 0; i < 100; i++) {
      player.playRollSound(normal, silly);
      // The dice have no silly files and do not count as a roll.
      player.playRollSound(['/dice.mp3'], []);
    }
    const stings = played.filter(audio => audio.src !== '/dice.mp3').map(audio => silly.includes(audio.src));
    const gaps = stings.flatMap((isSilly, i) => (isSilly ? [i] : [])).map((at, i, all) => at - (all[i - 1] ?? -3));
    expect(gaps.length).toBeGreaterThan(10);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(3);

    played = [];
    player.updateSettings(settings);
    player.playRollSound(normal, silly, true);
    expect(silly).not.toContain(played[0].src);
  });
});
