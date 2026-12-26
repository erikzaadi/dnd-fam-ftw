import type { TensionLevel } from '../types';

export type AudioSettings = {
  enabled: boolean;
  musicEnabled: boolean;
  sfxEnabled: boolean;
  masterMuted: boolean;
  musicVolume: number; // 0..1
  sfxVolume: number;   // 0..1
  sillyMode: boolean;
};

export type MusicCategory = 'ambient' | 'danger';

// What the music follows: the fight, the ending, and the tension of the latest turn.
export interface MusicScene {
  inFight: boolean;
  ending?: boolean;
  turn?: { id?: number; tension?: TensionLevel };
}

export type SfxEvent =
  | 'dice-roll'
  | 'success-roll'
  | 'failed-roll'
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
