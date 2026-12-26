import { readStorage } from '../lib/storage';
import { audioMixer } from './audioMixer';
import { musicPlayer } from './musicPlayer';
import { SfxPlayer } from './sfxPlayer';
import type { AudioSettings, SfxEvent } from './audioTypes';
import { audioCatalog } from 'virtual:audio-catalog';

export class AudioManager {
  private settings: AudioSettings;
  private sfxPlayer: SfxPlayer;
  private unlocked = false;
  private pendingPlayback = false;

  constructor() {
    const stored = readStorage('dnd-audio-settings');
    // Same defaults as useAudioSettings: sound is opt-in.
    this.settings = stored ? JSON.parse(stored) : {
      enabled: false,
      musicEnabled: true,
      sfxEnabled: true,
      masterMuted: false,
      musicVolume: 0.35,
      sfxVolume: 0.6,
      sillyMode: false,
    };
    this.sfxPlayer = new SfxPlayer(this.settings);
  }

  public get isUnlocked() {
    return this.unlocked;
  }

  // Anything audible (music, sfx, narration) waits for the player's opt-in on this page load.
  public get isAudible() {
    return this.unlocked && this.settings.enabled && !this.settings.masterMuted;
  }

  public unlockOnFirstGesture() {
    if (this.unlocked || this.gestureListenersAdded) {
      return;
    }
    this.gestureListenersAdded = true;
    const handler = () => {
      this.unlock();
    };
    document.addEventListener('click', handler, { once: true });
    document.addEventListener('keydown', handler, { once: true });
    document.addEventListener('touchstart', handler, { once: true });
  }

  public unlock() {
    if (this.unlocked) {
      return;
    }
    // Mark unlocked optimistically - Safari requires the gesture context to stay
    // synchronous; awaiting a promise can lose the user-gesture association.
    this.unlocked = true;
    audioMixer.open();
    document.dispatchEvent(new CustomEvent('audio-unlocked'));

    const silent = new Audio();
    silent.src = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=";
    silent.play().then(() => {
      if (this.pendingPlayback && this.settings.musicEnabled) {
        this.pendingPlayback = false;
        if (this.lastTension === 'high') {
          this.startDangerMusic();
        } else {
          this.startAmbientMusic();
        }
      }
    }).catch(e => {
      console.warn('[AudioManager] Silent play failed (audio may still work)', e);
      // Keep unlocked=true - music will attempt to play on next user action anyway.
      if (this.pendingPlayback && this.settings.musicEnabled) {
        this.pendingPlayback = false;
        if (this.lastTension === 'high') {
          this.startDangerMusic();
        } else {
          this.startAmbientMusic();
        }
      }
    });
  }

  public updateSettings(settings: AudioSettings) {
    this.settings = settings;
    this.sfxPlayer.updateSettings(settings);

    // Hierarchy: enabled > masterMuted > musicEnabled > volume
    if (!settings.enabled) {
      musicPlayer.stop();
      return;
    }

    musicPlayer.setVolume(settings.musicVolume);
    audioMixer.master.fadeTo(settings.masterMuted ? 0 : 1);

    if (!settings.musicEnabled) {
      musicPlayer.stop();
    } else if (!settings.masterMuted) {
      if (this.lastTension === 'high') {
        this.startDangerMusic();
      } else {
        this.startAmbientMusic();
      }
    }
    // masterMuted=true: the master gain already silenced it, leave it running
  }

  private lastTension: 'low' | 'medium' | 'high' | null = null;
  private narratingAudio: HTMLAudioElement | null = null;
  private roll20Audio: HTMLAudioElement | null = null;
  private gestureListenersAdded = false;

  public setTension(level: 'low' | 'medium' | 'high') {
    if (this.lastTension === level) {
      return;
    }
    
    this.lastTension = level;

    if (level === 'high') {
      this.startDangerMusic();
    } else {
      this.startAmbientMusic();
    }
  }

  public async startAmbientMusic() {
    if (!this.settings.enabled || !this.settings.musicEnabled || this.settings.masterMuted) {
      return;
    }
    if (!this.unlocked) {
      this.pendingPlayback = true;
      return;
    }
    await musicPlayer.start('ambient');
  }

  public async startDangerMusic() {
    if (!this.settings?.enabled || !this.settings?.musicEnabled || this.settings.masterMuted || !this.unlocked) {
      return;
    }
    await musicPlayer.start('danger');
  }

  public async skipTrack() {
    if (!this.settings.enabled || !this.settings.musicEnabled || this.settings.masterMuted || !this.unlocked) {
      return;
    }
    const category = this.lastTension === 'high' ? 'danger' : 'ambient';
    await musicPlayer.startNext(category);
  }

  public stopMusic() {
    musicPlayer.stop();
  }

  public playSfx(event: SfxEvent) {
    this.stopNarratingAudio();
    if (!this.unlocked) {
      return;
    }
    const { diceRoll, successRoll, failedRoll, roll20 } = audioCatalog.sfx;
    if (event === 'dice-roll') {
      this.sfxPlayer.playWithSillyChance(diceRoll.normal, diceRoll.silly);
    } else if (event === 'success-roll') {
      this.sfxPlayer.playWithSillyChance(successRoll.normal, successRoll.silly);
    } else if (event === 'failed-roll') {
      this.sfxPlayer.playWithSillyChance(failedRoll.normal, failedRoll.silly);
    } else if (event === 'roll-20') {
      this.roll20Audio = this.sfxPlayer.playWithSillyChance(roll20.normal, roll20.silly);
    } else if (event === 'level-up') {
      // The same huzzah the MCP turn card plays, after a natural 20's sound rather than over it.
      const playHuzzah = () => this.sfxPlayer.playRandom(roll20.normal.filter(file => file.endsWith('/huzzah-1.mp3')));
      if (this.roll20Audio && !this.roll20Audio.paused && !this.roll20Audio.ended) {
        this.roll20Audio.addEventListener('ended', playHuzzah, { once: true });
      } else {
        playHuzzah();
      }
    }
  }

  public startNarrating() {
    if (!this.settings?.enabled || !this.settings?.sfxEnabled || this.settings.masterMuted || !this.unlocked) {
      return;
    }
    musicPlayer.fadeVolumeTo(this.settings.musicVolume * 0.5);
    this.narratingAudio = this.sfxPlayer.playRandom(audioCatalog.sfx.narrating.normal);
  }

  private stopNarratingAudio() {
    if (this.narratingAudio) {
      this.narratingAudio.pause();
      this.narratingAudio.currentTime = 0;
      this.narratingAudio = null;
    }
  }

  public stopNarrating() {
    this.stopNarratingAudio();
    musicPlayer.fadeVolumeTo(this.settings.musicVolume);
  }
}

export const audioManager = new AudioManager();
