import { describe, expect, it } from 'vitest';
import { summarize } from './summarize.mjs';

const spec = (title: string, status: string, attachments: string[] = [], message?: string) => ({
  title,
  tests: [{ results: [{ status, attachments: attachments.map(name => ({ name, path: `/results/${name}` })), error: message && { message } }] }],
});

// The parts of Playwright's JSON report that a compare run fills in: specs sit in nested suites.
const report = {
  suites: [{
    specs: [
      spec('home phone', 'passed'),
      spec('home wide', 'failed', ['home.wide-expected.png', 'home.wide-actual.png', 'home.wide-diff.png', 'error-context'], 'Error: home.wide.png'),
    ],
    suites: [{
      specs: [
        spec('play-combat phone', 'failed', ['play-combat.phone-actual.png', 'play-combat.phone-diff.png', 'play-combat.phone.crop-actual.png', 'play-combat.phone.crop-diff.png']),
        spec('play-combat wide', 'failed', ['play-combat.wide-expected.png', 'play-combat.wide-actual.png']),
        spec('hero-popup phone', 'passed'),
        spec('car phone', 'failed', ['error-context'], '\u001b[31mError: no car\u001b[39m\n  at line 1'),
        spec('settings phone', 'timedOut', [], 'Test timeout of 30000ms exceeded.'),
      ],
    }],
  }],
};
const manifest = {
  screens: [
    { id: 'home', title: 'Home', files: ['home.phone.png', 'home.wide.png'] },
    { id: 'play-combat', title: 'Play: a fight', files: ['play-combat.phone.png', 'play-combat.phone.crop.png', 'play-combat.wide.png', 'play-combat.wide.crop.png'] },
    { id: 'hero-popup', title: 'Hero popup', files: ['hero-popup.phone.png', 'hero-popup.phone.crop.png'] },
    { id: 'car', title: 'Car mode', files: [] },
  ],
};
const baseline = ['home.phone.png', 'home.wide.png', 'play-combat.phone.png', 'play-combat.phone.crop.png', 'play-combat.wide.png'];

const entries = summarize(report, manifest, baseline);
const find = (id: string, size: string) => entries.find(entry => entry.id === id && entry.size === size);

describe('summarize', () => {
  it('lists every screen and size once', () => {
    expect(entries).toHaveLength(7);
    expect(find('home', 'phone')).toEqual({ id: 'home', title: 'Home', size: 'phone', status: 'same' });
  });

  it('names the three pictures of a changed screen', () => {
    expect(find('home', 'wide')).toMatchObject({
      status: 'changed', before: 'home.wide.before.png', after: 'home.wide.after.png', diff: 'home.wide.diff.png', diffPath: '/results/home.wide-diff.png',
    });
  });

  it('shows the crop when the crop changed', () => {
    expect(find('play-combat', 'phone')).toMatchObject({ status: 'changed', after: 'play-combat.phone.crop.after.png', full: 'play-combat.phone.after.png' });
  });

  it('leaves the diff out when Playwright made none', () => {
    expect(find('play-combat', 'wide')).toMatchObject({ status: 'changed', diffPath: undefined });
    expect(find('play-combat', 'wide')).not.toHaveProperty('diff');
  });

  it('calls a screen without a baseline new', () => {
    expect(find('hero-popup', 'phone')).toMatchObject({ status: 'new', after: 'hero-popup.phone.crop.after.png', full: 'hero-popup.phone.after.png' });
  });

  it('reports a screen that never got its picture, with the first line of the error', () => {
    expect(find('car', 'phone')).toMatchObject({ status: 'failed', error: 'Error: no car' });
    expect(find('settings', 'phone')).toMatchObject({ status: 'failed', title: 'settings', error: 'Test timeout of 30000ms exceeded.' });
  });
});
