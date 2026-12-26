import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioMixer } from './audioMixer';

class FakeNode {
  target: FakeNode | null = null;
  connect(node: FakeNode) {
    this.target = node;
    return node;
  }
}

class FakeGain extends FakeNode {
  context: FakeContext;
  gain = { cancelScheduledValues: vi.fn(), setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() };
  constructor(context: FakeContext) {
    super();
    this.context = context;
  }
}

class FakeContext {
  static last: FakeContext;
  currentTime = 0;
  state = 'suspended';
  destination = new FakeNode();
  sources: Array<FakeNode & { element: HTMLAudioElement }> = [];
  resume = vi.fn(() => {
    this.state = 'running';
    return Promise.resolve();
  });
  constructor() {
    FakeContext.last = this;
  }
  notes: { frequency: { value: number }; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; gain: () => FakeNode | null }[] = [];
  createOscillator() {
    const node = Object.assign(new FakeNode(), { frequency: { value: 0 }, start: vi.fn(), stop: vi.fn() });
    this.notes.push(Object.assign(node, { gain: () => node.target }));
    return node;
  }
  createGain() {
    return new FakeGain(this);
  }
  createMediaElementSource(element: HTMLAudioElement) {
    const source = Object.assign(new FakeNode(), { element });
    this.sources.push(source);
    return source;
  }
}

const fakeElement = () => ({ volume: 1 }) as HTMLAudioElement;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('with Web Audio', () => {
  beforeEach(() => {
    vi.stubGlobal('AudioContext', FakeContext);
  });

  it('routes an element through its own gain, its bus and the master, and never sets its volume', () => {
    const mixer = new AudioMixer();
    mixer.music.fadeTo(0.35);
    mixer.open();
    const element = fakeElement();
    mixer.connect(element, 'music').fadeTo(0);
    mixer.master.fadeTo(0);

    const channel = FakeContext.last.sources[0].target as FakeGain;
    const music = channel.target as FakeGain;
    const master = music.target as FakeGain;
    expect(master.target).toBe(FakeContext.last.destination);
    expect(channel.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 0);
    expect(music.gain.setValueAtTime).toHaveBeenLastCalledWith(0.35, 0);
    expect(master.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 0);
    expect(element.volume).toBe(1);
  });

  it('starts a new ramp from where the running one is', () => {
    const mixer = new AudioMixer();
    mixer.open();
    const fader = mixer.connect(fakeElement(), 'music');
    const { gain } = FakeContext.last.sources[0].target as FakeGain;
    fader.fadeTo(0, 1000);
    expect(gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 1);

    FakeContext.last.currentTime = 0.5;
    fader.fadeTo(1, 1000);
    expect(gain.setValueAtTime).toHaveBeenLastCalledWith(0.5, 0.5);
    expect(gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, 1.5);
  });

  it('plays notes one after another on the effects bus, in under 300 ms', () => {
    const mixer = new AudioMixer();
    mixer.open();
    mixer.playNotes([660, 880]);
    const [first, second] = FakeContext.last.notes;
    expect([first.frequency.value, second.frequency.value]).toEqual([660, 880]);
    expect(second.start.mock.calls[0][0]).toBe(first.stop.mock.calls[0][0]);
    expect(second.stop.mock.calls[0][0]).toBeLessThan(0.3);
    const effect = mixer.connect(fakeElement(), 'sfx');
    expect(effect).toBeDefined();
    expect(first.gain()?.target).toBe(FakeContext.last.sources[0].target?.target);
  });

  it('resumes on the next tap after iOS interrupts it', () => {
    new AudioMixer().open();
    const context = FakeContext.last;
    context.state = 'interrupted';
    document.dispatchEvent(new Event('click'));
    expect(context.state).toBe('running');
    expect(context.resume).toHaveBeenCalledTimes(2);
  });
});

describe('without Web Audio', () => {
  it('sets the element volume from the channel, bus and master', () => {
    vi.useFakeTimers();
    const mixer = new AudioMixer();
    mixer.open();
    mixer.music.fadeTo(0.4);
    const element = fakeElement();
    const fader = mixer.connect(element, 'music');
    expect(element.volume).toBeCloseTo(0.4);

    fader.fadeTo(0, 1000);
    vi.advanceTimersByTime(500);
    expect(element.volume).toBeCloseTo(0.2);
    vi.advanceTimersByTime(500);
    expect(element.volume).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    fader.fadeTo(1);
    mixer.master.fadeTo(0);
    expect(element.volume).toBe(0);
  });
});
