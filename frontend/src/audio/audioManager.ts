import { readStorage } from '../lib/storage';
import { audioMixer } from './audioMixer';
import { musicPlayer } from './musicPlayer';
import { SfxPlayer } from './sfxPlayer';
import { DEFAULT_AUDIO_SETTINGS, type AudioSettings, type MomentSfx, type MusicCategory, type MusicScene, type SfxEvent } from './audioTypes';
import { audioCatalog } from 'virtual:audio-catalog';

// Outside fights a mood lasts at least this long, so tense scenes don't flip the music every turn.
export const MIN_MOOD_MS = 90_000;
const TENSE_TURNS_FOR_BATTLE_MUSIC = 2;

// Fast turns stay quiet: the waiting sound starts only when the DM takes longer than this.
const WAITING_SOUND_DELAY_MS = 1500;
const WAITING_SOUND_LEVEL = 0.5; // of the effects volume

// How loud the music stays under other sound, as a share of its volume.
const DUCK_LEVELS = { waiting: 0.5, speech: 0.35, microphone: 0.35 };
type DuckReason = keyof typeof DUCK_LEVELS;

const MOMENT_FOLDERS: Record<MomentSfx, string> = {
  'adventure-won': 'adventureWon',
  'adventure-lost': 'adventureLost',
  rescue: 'rescue',
  'fight-won': 'fightWon',
  'hero-down': 'heroDown',
  'hero-up': 'heroUp',
  'fight-start': 'fightStart',
  'item-found': 'itemFound',
};

const isMoment = (event: SfxEvent): event is MomentSfx => event in MOMENT_FOLDERS;

// Two rising notes: speak now. Two lower, falling ones: nothing was heard.
const MICROPHONE_NOTES = { open: [660, 880], unheard: [440, 330] };

type SfxFiles = (typeof audioCatalog.sfx)[string];

// Missing or empty folders are normal: files are added over time.
const sfxFiles = (key: string): SfxFiles => audioCatalog.sfx[key] ?? { normal: [], silly: [] };

const withFallback = (files: SfxFiles, fallback: SfxFiles): SfxFiles => ({
  normal: files.normal.length > 0 ? files.normal : fallback.normal,
  silly: files.silly.length > 0 ? files.silly : fallback.silly,
});

export class AudioManager {
  private settings: AudioSettings;
  private sfxPlayer: SfxPlayer;
  private unlocked = false;
  // An adventure (or the music test) asked for music; other pages stay silent.
  private musicWanted = false;

  constructor() {
    const stored = readStorage('dnd-audio-settings');
    this.settings = { ...DEFAULT_AUDIO_SETTINGS, ...(stored && JSON.parse(stored)) };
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
    if (!this.canPlayWaitingSound()) {
      this.stopNarrating();
    }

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
  private waitingTimer: ReturnType<typeof setTimeout> | null = null;
  private stopWaitingLoop: (() => void) | null = null;
  // The latest roll sting, moment or level-up sound: the next one waits for it.
  private sting: HTMLAudioElement | null = null;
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
    let mood: MusicCategory = inFight || this.tenseTurns >= TENSE_TURNS_FOR_BATTLE_MUSIC ? 'danger' : 'ambient';
    // The ending has its own music once files are added, and calm music until then.
    if (ending) {
      mood = audioCatalog.music.ending?.length ? 'ending' : 'ambient';
    }
    if (this.moodSince === null) {
      this.switchMood(mood);
    } else if (mood !== this.mood) {
      const waitMs = fightChanged || ending || this.mood === 'ending' ? 0 : this.moodSince + MIN_MOOD_MS - Date.now();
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

  public playSfx(event: SfxEvent, alwaysSilly = false) {
    this.stopNarrating();
    if (!this.unlocked) {
      return;
    }
    const playRoll = ({ normal, silly }: SfxFiles) => this.sfxPlayer.playRollSound(normal, silly, alwaysSilly);
    if (event === 'dice-roll') {
      playRoll(sfxFiles('diceRoll'));
    } else if (event === 'success-small') {
      this.sting = playRoll(withFallback(sfxFiles('successSmall'), sfxFiles('successRoll')));
    } else if (event === 'success-roll') {
      this.sting = playRoll(sfxFiles('successRoll'));
    } else if (event === 'natural-1') {
      this.sting = playRoll(withFallback(sfxFiles('natural1'), sfxFiles('failedRoll')));
    } else if (event === 'failed-roll') {
      this.sting = playRoll(sfxFiles('failedRoll'));
    } else if (event === 'roll-20') {
      this.sting = playRoll(sfxFiles('roll20'));
    } else if (event === 'level-up') {
      // The same huzzah the MCP turn card plays.
      this.playAfterSting(sfxFiles('roll20').normal.filter(file => file.endsWith('/huzzah-1.mp3')));
    } else if (isMoment(event)) {
      this.playAfterSting(sfxFiles(MOMENT_FOLDERS[event]).normal);
    }
  }

  // After the sound of the roll (or an earlier moment) rather than over it.
  private playAfterSting(files: readonly string[]) {
    if (files.length === 0) {
      return;
    }
    if (this.sting && !this.sting.paused && !this.sting.ended) {
      this.sting.addEventListener('ended', () => this.playAfterSting(files), { once: true });
    } else {
      this.sting = this.sfxPlayer.playRandom(files);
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

  public playMicrophoneTone(tone: keyof typeof MICROPHONE_NOTES) {
    if (this.isAudible && this.settings.sfxEnabled && this.settings.microphoneTones) {
      audioMixer.playNotes(MICROPHONE_NOTES[tone]);
    }
  }

  private canPlayWaitingSound() {
    return this.isAudible && this.settings.sfxEnabled && this.settings.waitingSound;
  }

  // The DM started writing: a soft loop plays if it takes a while, until stopNarrating or the next effect.
  public startNarrating() {
    if (!this.canPlayWaitingSound() || this.waitingTimer || this.stopWaitingLoop) {
      return;
    }
    this.waitingTimer = setTimeout(() => {
      this.waitingTimer = null;
      this.stopWaitingLoop = this.sfxPlayer.playLoop(sfxFiles('narrating').normal, WAITING_SOUND_LEVEL);
      this.setDucked('waiting', this.stopWaitingLoop !== null);
    }, WAITING_SOUND_DELAY_MS);
  }

  public stopNarrating() {
    if (this.waitingTimer) {
      clearTimeout(this.waitingTimer);
      this.waitingTimer = null;
    }
    this.stopWaitingLoop?.();
    this.stopWaitingLoop = null;
    this.setDucked('waiting', false);
  }
}

export const audioManager = new AudioManager();
