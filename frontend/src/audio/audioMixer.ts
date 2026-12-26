const FALLBACK_TICK_MS = 25;
const NOTE_SECONDS = 0.12;
const NOTE_LEVEL = 0.4; // of the effects volume

export type AudioBus = 'music' | 'sfx';

// A loudness level (0..1) that can jump or ramp. Bound to a Web Audio gain it schedules
// the ramp there; unbound (no AudioContext) it ticks and tells its listeners.
export class Fader {
  private gain: GainNode | null = null;
  private listeners: Array<() => void> = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private from = 1;
  private to = 1;
  private startedAt = 0;
  private durationMs = 0;

  private now() {
    return this.gain ? this.gain.context.currentTime * 1000 : Date.now();
  }

  // Computed here because AudioParam.value does not follow a running ramp in every browser.
  public get level(): number {
    const elapsed = this.now() - this.startedAt;
    if (elapsed >= this.durationMs) {
      return this.to;
    }
    return this.from + (this.to - this.from) * Math.max(0, elapsed / this.durationMs);
  }

  public bind(gain: GainNode) {
    const level = this.to;
    this.gain = gain;
    this.fadeTo(level);
  }

  public onChange(listener: () => void) {
    this.listeners.push(listener);
  }

  public fadeTo(level: number, durationMs = 0) {
    this.from = this.level;
    this.to = level;
    this.startedAt = this.now();
    this.durationMs = durationMs;

    if (this.gain) {
      const param = this.gain.gain;
      const seconds = this.gain.context.currentTime;
      param.cancelScheduledValues(seconds);
      param.setValueAtTime(durationMs > 0 ? this.from : level, seconds);
      if (durationMs > 0) {
        param.linearRampToValueAtTime(level, seconds + durationMs / 1000);
      }
      return;
    }

    this.stopTicking();
    if (durationMs > 0) {
      this.timer = setInterval(() => {
        if (this.level === this.to) {
          this.stopTicking();
        }
        this.notify();
      }, FALLBACK_TICK_MS);
    }
    this.notify();
  }

  private notify() {
    this.listeners.forEach(listener => listener());
  }

  private stopTicking() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

// Every game sound goes element -> its own gain -> music or effects bus -> master.
// iOS ignores the volume of a media element, so loudness has to live in Web Audio gains.
export class AudioMixer {
  public readonly master = new Fader();
  public readonly music = new Fader();
  public readonly sfx = new Fader();
  private context: AudioContext | null = null;
  private inputs: Record<AudioBus, GainNode> | null = null;

  // Call inside a tap or key press: Safari only starts a context there.
  public open() {
    if (this.context || typeof AudioContext === 'undefined') {
      return;
    }
    const context = new AudioContext();
    const createBus = (fader: Fader, output: AudioNode) => {
      const gain = context.createGain();
      gain.connect(output);
      fader.bind(gain);
      return gain;
    };
    const master = createBus(this.master, context.destination);
    this.inputs = { music: createBus(this.music, master), sfx: createBus(this.sfx, master) };
    this.context = context;
    this.resume();
    // iOS interrupts the context for calls, the lock screen and other apps.
    ['click', 'keydown', 'touchend', 'visibilitychange'].forEach(event => document.addEventListener(event, this.resume));
  }

  // Safari also has an "interrupted" state, so anything but running resumes.
  public resume = () => {
    if (this.context && this.context.state !== 'running') {
      this.context.resume().catch(e => console.warn('[AudioMixer] Resume failed', e));
    }
  };

  // Short soft notes, one after another, at the effects volume. Silent without Web Audio.
  public playNotes(frequencies: readonly number[]) {
    if (!this.context || !this.inputs) {
      return;
    }
    this.resume();
    const { context, inputs } = this;
    frequencies.forEach((frequency, i) => {
      const start = context.currentTime + i * NOTE_SECONDS;
      const end = start + NOTE_SECONDS;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = frequency;
      // Fades in and out, so the note does not click.
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(NOTE_LEVEL, start + NOTE_SECONDS / 4);
      gain.gain.linearRampToValueAtTime(0, end);
      oscillator.connect(gain);
      gain.connect(inputs.sfx);
      oscillator.start(start);
      oscillator.stop(end);
    });
  }

  // Routes an element through a bus and returns its own fader. Once per element.
  public connect(element: HTMLAudioElement, bus: AudioBus): Fader {
    const fader = new Fader();
    if (this.context && this.inputs) {
      const gain = this.context.createGain();
      this.context.createMediaElementSource(element).connect(gain);
      gain.connect(this.inputs[bus]);
      fader.bind(gain);
      this.resume();
      return fader;
    }
    const apply = () => {
      element.volume = fader.level * this[bus].level * this.master.level;
    };
    fader.onChange(apply);
    if (bus === 'music') {
      // Effects are short and new each time: only the lasting music channels follow the buses.
      this.music.onChange(apply);
      this.master.onChange(apply);
    }
    apply();
    return fader;
  }
}

export const audioMixer = new AudioMixer();
