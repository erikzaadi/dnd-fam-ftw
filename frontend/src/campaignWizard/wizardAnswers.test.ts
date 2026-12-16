import { beforeEach, describe, expect, it } from 'vitest';
import { installMockLocalStorage } from '../test/mockLocalStorage';
import {
  clearWizardAnswers,
  createSessionBody,
  defaultWizardAnswers,
  loadWizardAnswers,
  emptyWizardStory,
  saveWizardAnswers,
  wizardBrief,
  wizardDmPrep,
  wizardStorageKey,
} from './wizardAnswers';

beforeEach(() => {
  installMockLocalStorage();
});

describe('wizard answers storage', () => {
  it('starts on the flow choice with the setup pace', () => {
    expect(loadWizardAnswers('ns-a', 'fast')).toEqual(defaultWizardAnswers('fast'));
    expect(defaultWizardAnswers('fast')).toMatchObject({ flow: 'apprentice', step: -1, gameMode: 'fast', length: 'one_evening' });
  });

  it('keeps answers per realm', () => {
    saveWizardAnswers('ns-a', { ...defaultWizardAnswers('balanced'), idea: 'Candy caves', step: 2 });
    expect(loadWizardAnswers('ns-a', 'balanced')).toMatchObject({ idea: 'Candy caves', step: 2 });
    expect(loadWizardAnswers('ns-b', 'balanced').idea).toBe('');
    clearWizardAnswers('ns-a');
    expect(loadWizardAnswers('ns-a', 'balanced').idea).toBe('');
  });

  it('falls back to defaults field by field for damaged entries', () => {
    localStorage.setItem(wizardStorageKey('ns-a'), JSON.stringify({ flow: 'expert', step: 99, difficulty: 'brutal', idea: 'Moon gate', gameMode: 7 }));
    expect(loadWizardAnswers('ns-a', 'cinematic')).toEqual({ ...defaultWizardAnswers('cinematic'), idea: 'Moon gate', step: 4 });
    localStorage.setItem(wizardStorageKey('ns-a'), 'not json');
    expect(loadWizardAnswers('ns-a', 'cinematic')).toEqual(defaultWizardAnswers('cinematic'));
  });
});

describe('story answers', () => {
  it('loads answers stored before the story steps existed', () => {
    localStorage.setItem(wizardStorageKey('ns-a'), JSON.stringify({ flow: 'advanced', step: 1, idea: 'Bells', dmPrep: 'VILLAIN: Clangor' }));
    expect(loadWizardAnswers('ns-a', 'balanced')).toMatchObject({ flow: 'advanced', step: 1, idea: 'Bells', dmPrep: 'VILLAIN: Clangor', dmPrepEdited: true, story: emptyWizardStory() });
  });

  it('keeps stored story answers and reads places field by field', () => {
    const story = { ...emptyWizardStory(), villain: 'Clangor', places: [{ name: 'The Mansion', description: 'creaky', minLevel: 3 }] };
    saveWizardAnswers('ns-a', { ...defaultWizardAnswers('balanced'), story });
    expect(loadWizardAnswers('ns-a', 'balanced').story).toEqual(story);
    localStorage.setItem(wizardStorageKey('ns-a'), JSON.stringify({ story: { tone: 7, places: [null, { name: 'Dock', minLevel: 'high' }] } }));
    expect(loadWizardAnswers('ns-a', 'balanced').story).toEqual({ ...emptyWizardStory(), places: [{ name: 'Dock', description: '', minLevel: null }] });
  });

  it('builds the brief from the idea and the story answers', () => {
    const answers = { ...defaultWizardAnswers('balanced'), idea: 'Bells', story: { ...emptyWizardStory(), villain: 'Clangor', places: [{ name: 'The Mansion', minLevel: 3 }] } };
    expect(wizardBrief(answers)).toBe('PREMISE: Bells\n\nVILLAIN: Clangor\n\nLOCATIONS:\n- The Mansion (level 3+)');
    expect(wizardBrief({ ...answers, story: emptyWizardStory() })).toBe('');
  });

  it('uses the built brief until the player edits the review box', () => {
    const answers = { ...defaultWizardAnswers('balanced'), story: { ...emptyWizardStory(), villain: 'Clangor' } };
    expect(wizardDmPrep(answers)).toBe('VILLAIN: Clangor');
    expect(wizardDmPrep({ ...answers, dmPrep: 'My own plan', dmPrepEdited: true })).toBe('My own plan');
    expect(wizardDmPrep({ ...answers, dmPrep: '', dmPrepEdited: true })).toBe('');
  });
});

describe('createSessionBody', () => {
  const answers = { ...defaultWizardAnswers('balanced'), idea: '  Candy caves ', difficulty: 'hard' as const, dmPrep: 'VILLAIN: the Toffee King', dmPrepEdited: true };

  it('Apprentice keeps the chosen length and sends no DM Prep', () => {
    expect(createSessionBody({ ...answers, flow: 'apprentice', length: 'long_lived' })).toEqual({
      worldDescription: 'Candy caves', difficulty: 'hard', gameMode: 'balanced', adventureFormat: 'long_lived',
    });
    expect(createSessionBody({ ...answers, flow: 'apprentice' }).adventureFormat).toBe('one_evening');
  });

  it('Advanced is always long-lived and sends the DM Prep', () => {
    expect(createSessionBody({ ...answers, flow: 'advanced', length: 'one_evening' })).toEqual({
      worldDescription: 'Candy caves', difficulty: 'hard', gameMode: 'balanced', adventureFormat: 'long_lived', dmPrep: 'VILLAIN: the Toffee King',
    });
    expect(createSessionBody({ ...answers, flow: 'advanced', dmPrep: '   ' })).not.toHaveProperty('dmPrep');
    const built = { ...answers, flow: 'advanced' as const, dmPrepEdited: false, story: { ...emptyWizardStory(), secrets: 'The dragon is lonely' } };
    expect(createSessionBody(built).dmPrep).toBe('PREMISE: Candy caves\n\nSECRETS: The dragon is lonely');
  });
});
