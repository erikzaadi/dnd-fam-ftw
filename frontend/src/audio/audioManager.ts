import { readStorage } from '../lib/storage';
import { audioMixer } from './audioMixer';
import { musicPlayer } from './musicPlayer';
import { SfxPlayer } from './sfxPlayer';
import type { AudioSettings, MusicCategory, MusicScene, SfxEvent } from './audioTypes';
import { audioCatalog } from 'virtual:audio-catalog';

// Outside fights a mood lasts at least this long, so tense scenes don't flip the music every turn.
export const MIN_MOOD_MS = 90_000;
const TENSE_TURNS_FOR_BATTLE_MUSIC = 2;

// How loud the music stays under other sound, as a share of its volume.
const DUCK_LEVELS = { waiting: 0.5, speech: 0.35, microphone: 0.35 };
type DuckReason = keyof typeof DUCK_LEVELS;

export class AudioManager {
  private settings: AudioSettings;
  private sfxPlayer: SfxPlayer;
  private unlocked = false;
  // An adventure (or the music test) asked for music; other pages stay silent.
  private musicWanted = false;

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
    silent.play().catch(e => {
      console.warn('[AudioManager] Silent play failed (audio may still work)', e);
      // Keep unlocked=true - music will attempt to play on next user action anyway.
    }).then(() => this.playMood());
  }

  public updateSettings(settings: AudioSettings) {
    this.settings = settings;
    this.sfxPlayer.updateSettings(settings);

    // Hierarchy: enabled > masterMuted > musicEnabled > volume
    if (!settings.enabled) {
      musicPlayer.stop();
      return;
    }

    musicPlayer.setVolume(this.duckedMusicVolume());
    audioMixer.master.fadeTo(settings.masterMuted ? 0 : 1);

    if (!settings.musicEnabled) {
      musicPlayer.stop();
    } else if (!settings.masterMuted) {
      this.playMood();
    }
    // masterMuted=true: the master gain already silenced it, leave it running
  }

  private mood: MusicCategory = 'ambient';
  // When the mood started, or null before the first scene.
  private moodSince: number | null = null;
  private moodTimer: ReturnType<typeof setTimeout> | null = null;
  private inFight = false;
  private tenseTurns = 0;
  private sceneTurnId: number | undefined;
  private duckedFor = new Set<DuckReason>();
  private narratingAudio: HTMLAudioElement | null = null;
  private roll20Audio: HTMLAudioElement | null = null;
  private gestureListenersAdded = false;

  // Battle music starts and ends at once with a fight. A run of tense turns also brings it,
  // but outside fights a mood stays for MIN_MOOD_MS first. Safe to call again for the same turn.
  public setScene({ inFight, ending = false, turn }: MusicScene) {
    const fightChanged = this.inFight !== inFight;
    if (inFight || fightChanged || ending) {
      this.tenseTurns = 0;
    } else if (turn && turn.id !== this.sceneTurnId) {
      this.tenseTurns = turn.tension === 'high' ? this.tenseTurns + 1 : 0;
    }
    this.inFight = inFight;
    if (turn) {
      this.sceneTurnId = turn.id;
    }

    this.clearMoodTimer();
    const mood: MusicCategory = inFight || this.tenseTurns >= TENSE_TURNS_FOR_BATTLE_MUSIC ? 'danger' : 'ambient';
    if (this.moodSince === null) {
      this.switchMood(mood);
    } else if (mood !== this.mood) {
      const waitMs = fightChanged || ending ? 0 : this.moodSince + MIN_MOOD_MS - Date.now();
      if (waitMs > 0) {
        this.moodTimer = setTimeout(() => this.switchMood(mood), waitMs);
      } else {
        this.switchMood(mood);
      }
    }
  }

  private switchMood(mood: MusicCategory) {
    this.mood = mood;
    this.musicWanted = true;
    this.moodSince = Date.now();
    this.playMood();
  }

  private clearMoodTimer() {
    if (this.moodTimer) {
      clearTimeout(this.moodTimer);
      this.moodTimer = null;
    }
  }

  private resetScene() {
    this.clearMoodTimer();
    this.mood = 'ambient';
    this.moodSince = null;
    this.inFight = false;
    this.tenseTurns = 0;
    this.sceneTurnId = undefined;
  }

  // Before the unlock this does nothing: the unlock itself starts the mood of that moment.
  private playMood() {
    if (!this.musicWanted || !this.canPlayMusic()) {
      return;
    }
    void musicPlayer.start(this.mood);
  }

  // Calm music outside a running adventure (recap, Settings).
  public startAmbientMusic() {
    this.resetScene();
    this.musicWanted = true;
    this.playMood();
  }

  private canPlayMusic() {
    return this.isAudible && this.settings.musicEnabled;
  }

  public skipTrack() {
    if (!this.canPlayMusic()) {
      return;
    }
    void musicPlayer.startNext(this.mood);
  }

  public stopMusic() {
    this.resetScene();
    this.musicWanted = false;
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

  private duckedMusicVolume() {
    return this.settings.musicVolume * Math.min(1, ...[...this.duckedFor].map(reason => DUCK_LEVELS[reason]));
  }

  // Lowers the music while something else should be heard. Effects are never ducked.
  public setDucked(reason: DuckReason, ducked: boolean) {
    if (this.duckedFor.has(reason) === ducked) {
      return;
    }
    if (ducked) {
      this.duckedFor.add(reason);
    } else {
      this.duckedFor.delete(reason);
    }
    musicPlayer.fadeVolumeTo(this.duckedMusicVolume());
  }

  public startNarrating() {
    if (!this.settings?.enabled || !this.settings?.sfxEnabled || this.settings.masterMuted || !this.unlocked) {
      return;
    }
    this.setDucked('waiting', true);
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
    this.setDucked('waiting', false);
  }
}

export const audioManager = new AudioManager();
