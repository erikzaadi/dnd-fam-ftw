import type { TensionLevel } from '../types';

export type AudioSettings = {
  enabled: boolean;
  musicEnabled: boolean;
  sfxEnabled: boolean;
  masterMuted: boolean;
  musicVolume: number; // 0..1
  sfxVolume: number;   // 0..1
  sillyMode: boolean;
  waitingSound: boolean; // the soft loop while the DM writes
  microphoneTones: boolean; // car mode: when the microphone opens, or closes unheard
};

// Sound is opt-in: `enabled` stays false until the player taps the sound chip (or a toggle).
export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  enabled: false,
  musicEnabled: true,
  sfxEnabled: true,
  masterMuted: false,
  musicVolume: 0.35,
  sfxVolume: 0.6,
  sillyMode: false,
  waitingSound: true,
  microphoneTones: true,
};

export type MusicCategory = 'ambient' | 'danger' | 'ending';

// What the music follows: the fight, the ending, and the tension of the latest turn.
export interface MusicScene {
  inFight: boolean;
  ending?: boolean;
  turn?: { id?: number; tension?: TensionLevel };
}

// Sounds for the big moments of a turn. Each has a folder in public/sound/sfx; an empty one plays nothing.
export type MomentSfx =
  | 'adventure-won'
  | 'adventure-lost'
  | 'rescue'
  | 'fight-won'
  | 'hero-down'
  | 'hero-up'
  | 'fight-start'
  | 'item-found';

export type SfxEvent =
  | MomentSfx
  | 'dice-roll'
  | 'success-small'
  | 'success-roll'
  | 'failed-roll'
  | 'natural-1'
  | 'roll-20'
  | 'level-up'
  | 'narrating';

export interface MusicPlayer {
  start(category: MusicCategory): Promise<void>;
  startNext(category: MusicCategory): Promise<void>;
  stop(): void;
  setVolume(volume: number): void;
  fadeVolumeTo(volume: number, durationMs?: number): void;
}
