import { beforeEach, describe, expect, it } from 'vitest';
import { installMockLocalStorage } from '../test/mockLocalStorage';
import type { AdventureDmPrepResponse } from '@dnd-fam-ftw/shared';
import {
  answersForEdit,
  answersFromTemplate,
  briefIdea,
  clearWizardAnswers,
  createSessionBody,
  defaultWizardAnswers,
  loadWizardAnswers,
  emptyWizardStory,
  generatedParty,
  saveWizardAnswers,
  storyFromBrief,
  templateBody,
  templateName,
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
    expect(loadWizardAnswers('ns-a', 'cinematic')).toEqual({ ...defaultWizardAnswers('cinematic'), idea: 'Moon gate', step: 5 });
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

describe('editing an adventure', () => {
  const WIZARD_BRIEF = 'PREMISE: The bells of Tinkerdale are gone.\n\nTONE: Silly and cozy.\n\nVILLAIN: Clangor, a lonely dragon.\n\n'
    + 'LOCATIONS:\n- Willow Market: a busy square\n- Ember Spire (level 7+)\n\nSECRETS: The dragon wants an invitation.';
  const adventure = (dmPrep: string, extra: Partial<AdventureDmPrepResponse> = {}): AdventureDmPrepResponse => ({
    revision: 4, dmPrep, finished: false, displayName: 'Bells', worldDescription: 'Tinkerdale', difficulty: 'hard', gameMode: 'fast', adventureFormat: 'long_lived', ...extra,
  });

  it('reads a wizard-written brief back into the story steps', () => {
    const story = storyFromBrief(WIZARD_BRIEF);
    expect(story).toMatchObject({
      world: 'The bells of Tinkerdale are gone.',
      tone: 'Silly and cozy.',
      villain: 'Clangor, a lonely dragon.',
      secrets: 'The dragon wants an invitation.',
      otherNotes: '',
    });
    expect(story.places).toEqual([
      { name: 'Willow Market', description: 'a busy square', minLevel: null },
      { name: 'Ember Spire', description: '', minLevel: 7 },
    ]);
  });

  it('opens the Advanced basics with the adventure settings, and rebuilds the same brief', () => {
    const answers = answersForEdit(adventure(WIZARD_BRIEF), 'balanced');
    expect(answers).toMatchObject({ flow: 'advanced', step: 0, idea: 'Tinkerdale', difficulty: 'hard', gameMode: 'fast', length: 'long_lived', editing: true, dmPrepEdited: false });
    expect(wizardDmPrep(answers)).toBe(WIZARD_BRIEF);
  });

  it('keeps text the steps have no place for in Other notes', () => {
    const answers = answersForEdit(adventure('Some thoughts before the labels.\n\nVILLAIN: Clangor.'), 'balanced');
    expect(answers.story.otherNotes).toBe('Some thoughts before the labels.');
    expect(wizardDmPrep(answers)).toBe('VILLAIN: Clangor.\n\nSome thoughts before the labels.');
  });

  it('falls back to the default pace when the adventure has none', () => {
    expect(answersForEdit(adventure('', { gameMode: undefined }), 'balanced').gameMode).toBe('balanced');
  });
});

describe('generated heroes', () => {
  const HERO = { name: 'Brakka', class: 'Fighter', species: 'Dwarf', quirk: 'Hums', stats: { might: 5, magic: 1, mischief: 1 } };

  it('keeps the rolled party through a reload, dropping damaged heroes', () => {
    saveWizardAnswers('ns-a', { ...defaultWizardAnswers('balanced'), heroes: { generate: true, size: 2, party: [HERO] } });
    const raw = JSON.parse(localStorage.getItem(wizardStorageKey('ns-a'))!);
    raw.heroes.party.push({ name: '', class: 'Rogue' }, { ...HERO, name: 'Lumi', stats: { might: 9, magic: 'x' } });
    localStorage.setItem(wizardStorageKey('ns-a'), JSON.stringify(raw));
    expect(loadWizardAnswers('ns-a', 'balanced').heroes).toEqual({
      generate: true,
      size: 2,
      party: [HERO, { ...HERO, name: 'Lumi', stats: { might: 5, magic: 1, mischief: 1 } }],
    });
  });

  it('keeps one AI hero with its role through a reload, only beside a family hero (#376)', () => {
    const ai = { ...HERO, name: 'Mossy', playedBy: 'ai' as const, aiRole: 'healer' as const };
    saveWizardAnswers('ns-a', { ...defaultWizardAnswers('balanced'), heroes: { generate: true, size: 1, party: [HERO, ai] } });
    expect(loadWizardAnswers('ns-a', 'balanced').heroes.party).toEqual([HERO, ai]);

    const raw = JSON.parse(localStorage.getItem(wizardStorageKey('ns-a'))!);
    raw.heroes.party.push({ ...ai, name: 'Second AI' }, { ...ai, name: 'Rolecall', aiRole: 'boss' });
    localStorage.setItem(wizardStorageKey('ns-a'), JSON.stringify(raw));
    expect(loadWizardAnswers('ns-a', 'balanced').heroes.party.filter(hero => hero.playedBy === 'ai')).toHaveLength(1);

    saveWizardAnswers('ns-a', { ...defaultWizardAnswers('balanced'), heroes: { generate: true, size: 1, party: [ai] } });
    expect(loadWizardAnswers('ns-a', 'balanced').heroes.party).toEqual([]);
  });

  it('starts making heroes by hand, with a party of three when generating', () => {
    expect(defaultWizardAnswers('balanced').heroes).toEqual({ generate: false, size: 3, party: [] });
    localStorage.setItem(wizardStorageKey('ns-a'), JSON.stringify({ flow: 'apprentice', heroes: { generate: true, size: 9 } }));
    expect(loadWizardAnswers('ns-a', 'balanced').heroes.size).toBe(4);
  });

  it('adds the party only when the Apprentice asked for generated heroes', () => {
    const answers = { ...defaultWizardAnswers('balanced'), heroes: { generate: true, size: 1, party: [HERO] } };
    expect(generatedParty(answers)).toEqual([HERO]);
    expect(generatedParty({ ...answers, heroes: { ...answers.heroes, generate: false } })).toEqual([]);
    expect(generatedParty({ ...answers, flow: 'advanced' })).toEqual([]);
  });
});

describe('templates from the wizard', () => {
  const answers = (idea: string, villain: string) => ({
    ...defaultWizardAnswers('balanced'),
    flow: 'advanced' as const,
    idea,
    story: { ...emptyWizardStory(), villain },
  });

  it('names a template after the villain, else the idea, else a fallback', () => {
    expect(templateName(answers('Bells', 'Clangor, a lonely dragon.'))).toBe('Clangor');
    expect(templateName(answers('The bells are gone.\nSecond line', ''))).toBe('The bells are gone.');
    expect(templateName(answers('', ''))).toBe('My campaign');
    expect(templateName(answers('x'.repeat(200), '')).length).toBe(80);
  });

  it('sends the review step\'s DM Prep and settings', () => {
    const edited = { ...answers('Bells\nmore', 'Clangor'), dmPrep: ' PREMISE: mine. ', dmPrepEdited: true, difficulty: 'hard' as const, gameMode: 'fast' as const };
    expect(templateBody(edited, ' Bells ')).toEqual({
      name: 'Bells', description: 'Bells', worldDescription: 'Bells\nmore', difficulty: 'hard', gameMode: 'fast', dmPrep: 'PREMISE: mine.',
    });
    const built = answers('', 'Clangor');
    expect(templateBody(built, 'Clangor')).toEqual({
      name: 'Clangor', description: '', difficulty: 'normal', gameMode: 'balanced', dmPrep: wizardDmPrep(built).trim(),
    });
  });
});

describe('starting from a template', () => {
  const TEMPLATE = {
    id: 't1', name: 'Bells', description: '', encounterCount: 0, hasParty: false, revision: 0, createdAt: 1, updatedAt: 1,
    worldDescription: 'A village of bells', difficulty: 'hard' as const, gameMode: 'fast' as const, dmPrep: 'PREMISE: Bells.\n\nVILLAIN: Clangor.',
    party: [],
  };

  it('sends only the template id when created as saved', () => {
    expect(createSessionBody({ ...defaultWizardAnswers('balanced'), flow: 'template', templateId: 't1' })).toEqual({ adventureFormat: 'long_lived', templateId: 't1' });
  });

  it('modifying fills the Grognard steps and always sends the DM Prep with the template id', () => {
    const answers = answersFromTemplate(TEMPLATE, defaultWizardAnswers('balanced'));
    expect(answers).toMatchObject({ flow: 'advanced', step: 0, idea: 'A village of bells', difficulty: 'hard', gameMode: 'fast', fromTemplate: { id: 't1', name: 'Bells' } });
    expect(answers.story.villain).toBe('Clangor.');
    expect(briefIdea(answers)).toBe('');
    expect(createSessionBody(answers)).toMatchObject({ templateId: 't1', dmPrep: wizardDmPrep(answers).trim() });
    const cleared = { ...answers, dmPrep: '', dmPrepEdited: true };
    expect(createSessionBody(cleared)).toMatchObject({ templateId: 't1', dmPrep: '' });
  });

  it('keeps the picked and modified template through a reload', () => {
    const answers = answersFromTemplate(TEMPLATE, defaultWizardAnswers('balanced'));
    saveWizardAnswers('ns', answers);
    expect(loadWizardAnswers('ns', 'balanced')).toMatchObject({ templateId: 't1', fromTemplate: { id: 't1', name: 'Bells' } });
  });
});
