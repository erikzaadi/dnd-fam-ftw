import { describe, it, expect, vi, beforeEach, type MockInstance } from 'vitest';
import {
  buildCampaignStateSummaryPrompt,
  openingPremiseFromBrief,
  openThreatNames,
  parseEncounterSeeds,
  StorySummaryService,
  villainMentionedInAction,
} from './storySummaryService.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { turnHistoryRepository } from '../repositories/turnHistoryRepository.js';
import * as dmPrepCompilationService from './dmPrepCompilationService.js';
import * as adventureObjectiveService from './adventureObjectiveService.js';
import type { SessionState, TurnResult } from '../types.js';

describe('StorySummaryService.shouldUpdate', () => {
  it('returns false at turn 0', () => {
    expect(StorySummaryService.shouldUpdate(0)).toBe(false);
  });

  it('returns false at turn 1', () => {
    expect(StorySummaryService.shouldUpdate(1)).toBe(false);
  });

  it('returns false for turns 2-4', () => {
    for (const t of [2, 3, 4]) {
      expect(StorySummaryService.shouldUpdate(t)).toBe(false);
    }
  });

  it('returns true at turn 5', () => {
    expect(StorySummaryService.shouldUpdate(5)).toBe(true);
  });

  it('returns true at subsequent interval turns (10, 15, 20)', () => {
    for (const t of [10, 15, 20]) {
      expect(StorySummaryService.shouldUpdate(t)).toBe(true);
    }
  });

  it('returns false between interval turns', () => {
    for (const t of [6, 7, 8, 9, 11, 13]) {
      expect(StorySummaryService.shouldUpdate(t)).toBe(false);
    }
  });
});

describe('parseEncounterSeeds', () => {
  const VALID_SEEDS = JSON.stringify([
    {
      name: 'Thornwood Guardian',
      triggerHint: 'when party enters the Thornwood',
      enemies: [{ name: 'Vine Beast', role: 'standard', weaknesses: [{ label: 'dry thornwood sap', school: 'fire' }] }],
      areas: [{ label: 'Writhing Roots', tags: ['hazard'] }],
      objective: 'Defeat the guardian',
      lootHint: 'a thornwood key',
    },
  ]);

  it('splits brief text from seeds block', () => {
    const raw = `PREMISE: A dark forest threatens the realm.\nENCOUNTER_SEEDS:\n${VALID_SEEDS}`;
    const { brief, seeds } = parseEncounterSeeds(raw);
    expect(brief).toBe('PREMISE: A dark forest threatens the realm.');
    expect(seeds).toHaveLength(1);
    expect(seeds![0].name).toBe('Thornwood Guardian');
    expect(seeds![0].enemies[0].weaknesses?.[0]).toEqual({ label: 'dry thornwood sap', school: 'fire' });
    expect(seeds![0].lootHint).toBe('a thornwood key');
  });

  it('handles json fenced code block', () => {
    const raw = `PREMISE: Quest.\nENCOUNTER_SEEDS:\n\`\`\`json\n${VALID_SEEDS}\n\`\`\``;
    const { brief, seeds } = parseEncounterSeeds(raw);
    expect(brief).toBe('PREMISE: Quest.');
    expect(seeds).toHaveLength(1);
  });

  it('returns null seeds when marker is absent', () => {
    const { brief, seeds } = parseEncounterSeeds('PREMISE: A quest.');
    expect(brief).toBe('PREMISE: A quest.');
    expect(seeds).toBeNull();
  });

  it('returns null seeds when JSON is malformed', () => {
    const { brief, seeds } = parseEncounterSeeds('PREMISE: Quest.\nENCOUNTER_SEEDS:\nnot json at all');
    expect(brief).toBe('PREMISE: Quest.');
    expect(seeds).toBeNull();
  });

  it('returns null seeds when parsed value is not an array', () => {
    const { brief, seeds } = parseEncounterSeeds('PREMISE: Quest.\nENCOUNTER_SEEDS:\n{"name":"oops"}');
    expect(brief).toBe('PREMISE: Quest.');
    expect(seeds).toBeNull();
  });

  it('fallback A: handles response that is only a bare JSON array', () => {
    const { brief, seeds } = parseEncounterSeeds(VALID_SEEDS);
    expect(brief).toBe('');
    expect(seeds).toHaveLength(1);
    expect(seeds![0].name).toBe('Thornwood Guardian');
  });

  it('fallback A: handles response that is only a fenced JSON array', () => {
    const raw = `\`\`\`json\n${VALID_SEEDS}\n\`\`\``;
    const { brief, seeds } = parseEncounterSeeds(raw);
    expect(brief).toBe('');
    expect(seeds).toHaveLength(1);
  });

  it('fallback B: handles prose followed by fenced JSON with no ENCOUNTER_SEEDS marker', () => {
    const raw = `PREMISE: A dark quest.\nTONE: Adventurous.\n\`\`\`json\n${VALID_SEEDS}\n\`\`\``;
    const { brief, seeds } = parseEncounterSeeds(raw);
    expect(brief).toBe('PREMISE: A dark quest.\nTONE: Adventurous.');
    expect(seeds).toHaveLength(1);
    expect(seeds![0].name).toBe('Thornwood Guardian');
  });
});

describe('buildCampaignStateSummaryPrompt', () => {
  it('asks for campaign-state fields that keep the next turn moving', () => {
    const prompt = buildCampaignStateSummaryPrompt('Pip found the moon key.', [
      'Pip opened the cellar door.',
      'Zara spotted silver footprints.',
    ]);

    expect(prompt).toContain('Story so far: Pip found the moon key.');
    expect(prompt).toContain('1. Pip opened the cellar door.');
    expect(prompt).toContain('2. Zara spotted silver footprints.');
    expect(prompt).toContain('CURRENT ARC:');
    expect(prompt).toContain('OPEN THREATS: up to 3 named threats');
    expect(prompt).not.toContain('OPEN THREAD:');
    expect(prompt).toContain('NEXT PROMISED BEAT:');
    expect(prompt).toContain('RECENTLY RESOLVED:');
  });
});

describe('openThreatNames', () => {
  it('reads the one-line list, bullets, and an empty list', () => {
    expect(openThreatNames('STORY SO FAR: x\nOPEN THREATS: The Landlord - wants his rent; Ember-Eyed Dragon - was promised the hearth\nNEXT PROMISED BEAT: y'))
      .toEqual(['The Landlord', 'Ember-Eyed Dragon']);
    expect(openThreatNames('OPEN THREATS:\n- The Landlord - wants his rent\n- Cinder Imp: ran off\nRECENTLY RESOLVED: z')).toEqual(['The Landlord', 'Cinder Imp']);
    expect(openThreatNames('OPEN THREATS: none')).toEqual([]);
    expect(openThreatNames('OPEN THREAD: a key')).toEqual([]);
    expect(openThreatNames(undefined)).toEqual([]);
  });
});

describe('villainMentionedInAction', () => {
  it('correctly matches villain name tokens', () => {
    const name = 'Soris the Eternal Scribe';
    expect(villainMentionedInAction(name, 'I strike Soris')).toBe(true);
    expect(villainMentionedInAction(name, 'I attack the scribe')).toBe(true);
    expect(villainMentionedInAction(name, 'I use the magic circle')).toBe(false);
  });

  it('filters out common titles and short tokens', () => {
    const name = 'Lord Bob';
    // 'lord' is a stop-word, 'bob' is <= 3 chars.
    // Significant tokens: []. So it shouldn't match anything.
    expect(villainMentionedInAction(name, 'I hit the Lord')).toBe(false);
    expect(villainMentionedInAction(name, 'I attack Bob')).toBe(false);
  });
});

describe('buildCampaignStateSummaryPrompt with Location Stall and Frozen Villains', () => {
  it('appends location stall instructions if currentScene is provided', () => {
    const prompt = buildCampaignStateSummaryPrompt(
      'Story so far.',
      ['Action A'],
      [],
      [],
      'The Whispering Woods'
    );
    expect(prompt).toContain('The party\'s current location is: "The Whispering Woods".');
    expect(prompt).toContain('LOCATION STALL: party remains in The Whispering Woods');
    expect(prompt).not.toContain('FROZEN CONFRONTATION:');
  });

  it('appends frozen villain instructions if frozenVillains is non-empty', () => {
    const prompt = buildCampaignStateSummaryPrompt(
      'Story so far.',
      ['Action A'],
      ['Malakor the Defiler'],
      ['I search for Malakor', 'I call out to Malakor'],
      undefined
    );
    expect(prompt).not.toContain('LOCATION STALL:');
    expect(prompt).toContain('The following villain(s) have been attacked or repeatedly targeted in player actions');
    expect(prompt).toContain('Malakor the Defiler');
    expect(prompt).toContain('FROZEN CONFRONTATION: <villain name>');
    expect(prompt).toContain('Recent player actions: I search for Malakor | I call out to Malakor');
  });
});

describe('StorySummaryService.maybeUpdate candidate derivation', () => {
  let getSessionSpy: MockInstance;
  let getTurnHistorySpy: MockInstance;
  let updateSummarySpy: MockInstance;
  let callSummarizeSpy: MockInstance;

  beforeEach(() => {
    vi.restoreAllMocks();
    getSessionSpy = vi.spyOn(sessionRepository, 'getSession');
    getTurnHistorySpy = vi.spyOn(turnHistoryRepository, 'getTurnHistory');
    updateSummarySpy = vi.spyOn(sessionRepository, 'updateStorySummary').mockResolvedValue(true);
    callSummarizeSpy = vi.spyOn(
      StorySummaryService as unknown as {
        callSummarize: (prompt: string, maxTokens?: number, timeoutMs?: number, label?: string) => Promise<string>;
      },
      'callSummarize'
    ).mockResolvedValue('NEW_SUMMARY');
  });

  it('treats an open threat the party attacked as frozen, not one they talked to or already beat', async () => {
    getSessionSpy.mockResolvedValue({
      id: 'sess-124',
      scene: 'Cinderstep Market',
      storySummary: 'OPEN THREATS: Ember Dragon - woke up; Grumbling Landlord - wants rent; Cinder Imp - on the loose\nNEXT PROMISED BEAT: x',
      pastEncounters: [{ enemies: [{ name: 'Cinder Imp' }] }],
    } as unknown as SessionState);
    getTurnHistorySpy.mockResolvedValue([
      { narration: 'Turn 1', lastAction: { actionAttempt: 'Strike the dragon with my hammer' } },
      { narration: 'Turn 2', lastAction: { actionAttempt: 'Ask the landlord about the rent' } },
      { narration: 'Turn 3', lastAction: { actionAttempt: 'Attack the imp' } },
    ] as unknown as TurnResult[]);

    await StorySummaryService.maybeUpdate('sess-124', 5);

    expect(callSummarizeSpy.mock.calls[0][0]).toContain('an active encounter: Ember Dragon.');
  });

  it('correctly derives frozen villains and calls summarize', async () => {
    const session = {
      id: 'sess-123',
      scene: 'The Frozen Caves',
      storySummary: 'Prev summary.',
      encounterState: { status: 'none' }, // inactive
      pastEncounters: [
        { enemies: [{ name: 'Dead Skeleton' }] }
      ],
      dmPrepEncounters: [
        {
          name: 'Malakor Encounter',
          enemies: [
            { name: 'Malakor the Defiler', role: 'boss' }, // role is boss, len > 6
            { name: 'Mini Imp', role: 'standard' }, // standard role, ignored
            { name: 'Tiny', role: 'elite' }, // elite, but name length <= 6, ignored
            { name: 'Dead Skeleton', role: 'boss' }, // already resolved, ignored
          ]
        }
      ]
    } as unknown as SessionState;

    const history = [
      { narration: 'Turn 1', lastAction: { actionAttempt: 'We look for Malakor.' } },
      { narration: 'Turn 2', lastAction: { actionAttempt: 'We search the room.' } },
      { narration: 'Turn 3', lastAction: { actionAttempt: 'I slash at Malakor.' } },
      { narration: 'Turn 4', lastAction: { actionAttempt: 'We take a rest.' } },
      { narration: 'Turn 5', lastAction: { actionAttempt: 'We run away.' } },
    ] as unknown as TurnResult[];

    getSessionSpy.mockResolvedValue(session);
    getTurnHistorySpy.mockResolvedValue(history);

    await StorySummaryService.maybeUpdate('sess-123', 5);

    expect(callSummarizeSpy).toHaveBeenCalled();
    const promptPassed = callSummarizeSpy.mock.calls[0][0];

    // Malakor the Defiler has been mentioned twice (Turn 1, Turn 3)
    expect(promptPassed).toContain('Malakor the Defiler');
    // Mini Imp is ignored
    expect(promptPassed).not.toContain('Mini Imp');
    // Tiny is ignored (name <= 6 chars)
    expect(promptPassed).not.toContain('Tiny');
    // Dead Skeleton is ignored (resolved)
    expect(promptPassed).not.toContain('Dead Skeleton');

    expect(promptPassed).toContain('The party\'s current location is: "The Frozen Caves"');
    expect(updateSummarySpy).toHaveBeenCalledWith('sess-123', 'NEW_SUMMARY', 5);
  });

  it('returns empty frozen villains if encounter is active', async () => {
    const session = {
      id: 'sess-123',
      scene: 'The Frozen Caves',
      storySummary: 'Prev summary.',
      encounterState: { status: 'active' }, // active!
      dmPrepEncounters: [
        {
          name: 'Malakor Encounter',
          enemies: [
            { name: 'Malakor the Defiler', role: 'boss' }
          ]
        }
      ]
    } as unknown as SessionState;

    const history = [
      { narration: 'Turn 1', lastAction: { actionAttempt: 'We look for Malakor.' } },
      { narration: 'Turn 2', lastAction: { actionAttempt: 'We search the room.' } },
      { narration: 'Turn 3', lastAction: { actionAttempt: 'I slash at Malakor.' } },
      { narration: 'Turn 4', lastAction: { actionAttempt: 'We take a rest.' } },
      { narration: 'Turn 5', lastAction: { actionAttempt: 'We run away.' } },
    ] as unknown as TurnResult[];

    getSessionSpy.mockResolvedValue(session);
    getTurnHistorySpy.mockResolvedValue(history);

    await StorySummaryService.maybeUpdate('sess-123', 5);

    expect(callSummarizeSpy).toHaveBeenCalled();
    const promptPassed = callSummarizeSpy.mock.calls[0][0];

    // Malakor is frozen, but active combat disables frozen villain detection
    expect(promptPassed).not.toContain('Malakor the Defiler');
  });
});

// generateCampaignBrief starts encounter media in the background; stub it so no
// test leaves image or session work running after it ends.
const stubBackgroundMedia = () => {
  vi.spyOn(StorySummaryService, 'generateSeedMedia').mockImplementation(async seeds => seeds);
  vi.spyOn(StorySummaryService, 'generateDmPrepImageBrief').mockResolvedValue(null);
};

describe('StorySummaryService.generateCampaignBrief - compiledDmPrep', () => {
  let patchSessionSpy: MockInstance;
  let compileSpy: MockInstance;

  beforeEach(() => {
    vi.restoreAllMocks();

    vi.spyOn(
      StorySummaryService as unknown as {
        callSummarize: (prompt: string, maxTokens?: number, timeoutMs?: number, label?: string) => Promise<string>;
      },
      'callSummarize'
    ).mockResolvedValue('PREMISE: A dark forest threatens the realm.\nENCOUNTER_SEEDS:\n[]');

    patchSessionSpy = vi.spyOn(sessionRepository, 'patchSession').mockResolvedValue(undefined);
    compileSpy = vi.spyOn(dmPrepCompilationService, 'compileDmPrepPremise').mockResolvedValue('compiled-dm-prep');
    stubBackgroundMedia();
  });

  it('compiles dmPrep synchronously and patches compiledDmPrep before returning', async () => {
    const result = await StorySummaryService.generateCampaignBrief(
      'sess-brief',
      'A world of magic and peril',
      'The Realm',
      'normal',
      'balanced',
      { mediaMode: 'background' },
    );

    expect(result).not.toBeNull();
    expect(compileSpy).toHaveBeenCalledOnce();
    expect(compileSpy).toHaveBeenCalledWith('PREMISE: A dark forest threatens the realm.');

    const patchCalls = patchSessionSpy.mock.calls as Array<[string, Record<string, unknown>]>;
    const compiledPatch = patchCalls.find(call => call[1].compiledDmPrep !== undefined);
    expect(compiledPatch).toBeDefined();
    expect(compiledPatch![1].compiledDmPrep).toBe('compiled-dm-prep');
  });

  it('skips compiledDmPrep patch when compileDmPrepPremise returns null', async () => {
    compileSpy.mockResolvedValue(null);

    await StorySummaryService.generateCampaignBrief(
      'sess-brief-null',
      'A world of magic',
      undefined,
      undefined,
      undefined,
      { mediaMode: 'background' },
    );

    const patchCalls = patchSessionSpy.mock.calls as Array<[string, Record<string, unknown>]>;
    const compiledPatch = patchCalls.find(call => call[1].compiledDmPrep !== undefined);
    expect(compiledPatch).toBeUndefined();
  });
});

describe('StorySummaryService.generateCampaignBrief - encounter seeds', () => {
  let callSummarizeSpy: MockInstance;
  let warnSpy: MockInstance;

  beforeEach(() => {
    vi.restoreAllMocks();
    callSummarizeSpy = vi.spyOn(
      StorySummaryService as unknown as {
        callSummarize: (prompt: string, maxTokens?: number, timeoutMs?: number, label?: string) => Promise<string>;
      },
      'callSummarize'
    );
    vi.spyOn(sessionRepository, 'patchSession').mockResolvedValue(undefined);
    vi.spyOn(dmPrepCompilationService, 'compileDmPrepPremise').mockResolvedValue('compiled-dm-prep');
    stubBackgroundMedia();
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  const seedWarnings = () => warnSpy.mock.calls.filter(call => String(call[0]).includes('has no encounter seeds'));

  it('asks for a budget large enough for the seeds block', async () => {
    callSummarizeSpy.mockResolvedValue('PREMISE: A dark forest.\nENCOUNTER_SEEDS:\n[]');

    await StorySummaryService.generateCampaignBrief('sess-budget', 'A forest', undefined, undefined, undefined, { mediaMode: 'background' });

    expect(callSummarizeSpy.mock.calls[0][1]).toBeGreaterThanOrEqual(3000);
  });

  it('keeps the prose brief and warns when the seeds JSON was cut off', async () => {
    callSummarizeSpy.mockResolvedValue('PREMISE: A dark forest.\nENCOUNTER_SEEDS:\n[{"name": "Thornwood Guar');

    const brief = await StorySummaryService.generateCampaignBrief('sess-cut', 'A forest', undefined, undefined, undefined, { mediaMode: 'background' });

    expect(brief).toBe('PREMISE: A dark forest.');
    expect(seedWarnings()).toHaveLength(1);
    expect(String(seedWarnings()[0][0])).toContain('sess-cut');
  });

  it('does not warn when the brief has seeds', async () => {
    const seeds = JSON.stringify([{ name: 'Thornwood Guardian', triggerHint: 'in the woods', enemies: [{ name: 'Vine Beast', role: 'standard' }], areas: [] }]);
    callSummarizeSpy.mockResolvedValue(`PREMISE: A dark forest.\nENCOUNTER_SEEDS:\n${seeds}`);

    await StorySummaryService.generateCampaignBrief('sess-ok', 'A forest', undefined, undefined, undefined, { mediaMode: 'background' });

    expect(seedWarnings()).toHaveLength(0);
  });
});

describe('opening brief', () => {
  const OPENING = [
    'PREMISE: The bridges of the Imperium are crumbling and only the party can find out why.',
    'VILLAIN: Chancellor Vex, who sells the bridge stones to rebuild her own tower.',
    'OPENING LOCATION: The Market Bridge, cracks glowing blue under the stalls.',
    "TONIGHT'S OBJECTIVE: Stop the Market Bridge from falling before the evening bells.",
    "TONIGHT'S PAYOFF: The blue cracks lead to Vex's tower.",
  ].join('\n');

  let callSummarizeSpy: MockInstance;
  let patchSessionSpy: MockInstance;
  let storeObjectiveSpy: MockInstance;

  beforeEach(() => {
    vi.restoreAllMocks();
    callSummarizeSpy = vi.spyOn(
      StorySummaryService as unknown as {
        callSummarize: (prompt: string, maxTokens?: number, timeoutMs?: number, label?: string) => Promise<string>;
      },
      'callSummarize'
    );
    patchSessionSpy = vi.spyOn(sessionRepository, 'patchSession').mockResolvedValue(undefined);
    storeObjectiveSpy = vi.spyOn(adventureObjectiveService, 'storeEveningObjective').mockReturnValue(true);
    vi.spyOn(dmPrepCompilationService, 'compileDmPrepPremise').mockResolvedValue('compiled-dm-prep');
    stubBackgroundMedia();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('openingPremiseFromBrief keeps the premise, villain and location but not tonight\'s lines', () => {
    const premise = openingPremiseFromBrief(OPENING);
    expect(premise).toContain('PREMISE: The bridges');
    expect(premise).toContain('VILLAIN: Chancellor Vex');
    expect(premise).toContain('OPENING LOCATION: The Market Bridge');
    expect(premise).not.toContain('TONIGHT');
    expect(openingPremiseFromBrief(`PREMISE: ${'x'.repeat(900)}`)).toHaveLength(600);
  });

  it('stores the opening as DM Prep and premise, and tonight\'s objective, with a small budget', async () => {
    callSummarizeSpy.mockResolvedValue(OPENING);

    const opening = await StorySummaryService.generateOpeningBrief('sess-open', 'Failing bridges', 'The Crumbling Imperium', 'normal', 'fast', { adventureFormat: 'one_evening' });

    expect(opening).toBe(OPENING);
    expect(callSummarizeSpy.mock.calls[0][1]).toBeLessThanOrEqual(400);
    expect(callSummarizeSpy.mock.calls[0][0]).toContain("TONIGHT'S OBJECTIVE:");
    expect(callSummarizeSpy.mock.calls[0][0]).toContain('Realm name: "The Crumbling Imperium"');
    expect(patchSessionSpy).toHaveBeenCalledWith('sess-open', { dmPrep: OPENING, compiledDmPrep: openingPremiseFromBrief(OPENING) });
    expect(storeObjectiveSpy).toHaveBeenCalledWith('sess-open', {
      objective: 'Stop the Market Bridge from falling before the evening bells.',
      payoff: "The blue cracks lead to Vex's tower.",
    });
  });

  it('asks for no objective in a long-lived adventure', async () => {
    callSummarizeSpy.mockResolvedValue(OPENING.split('\n').slice(0, 3).join('\n'));

    await StorySummaryService.generateOpeningBrief('sess-long', 'Failing bridges', undefined, 'normal', 'fast', { adventureFormat: 'long_lived' });

    expect(callSummarizeSpy.mock.calls[0][0]).not.toContain("TONIGHT'S OBJECTIVE:");
    expect(storeObjectiveSpy).not.toHaveBeenCalled();
  });

  it('returns null and stores nothing when the reply has no premise or the call fails', async () => {
    callSummarizeSpy.mockResolvedValueOnce('Sorry, I cannot help with that.');
    expect(await StorySummaryService.generateOpeningBrief('sess-bad', 'x')).toBeNull();

    callSummarizeSpy.mockRejectedValueOnce(new Error('timeout'));
    expect(await StorySummaryService.generateOpeningBrief('sess-fail', 'x')).toBeNull();

    expect(patchSessionSpy).not.toHaveBeenCalled();
  });

  it('the full brief prompt carries the opening and asks to keep it', async () => {
    callSummarizeSpy.mockResolvedValue('PREMISE: Full.\nENCOUNTER_SEEDS:\n[]');

    await StorySummaryService.generateCampaignBrief('sess-full', 'Failing bridges', undefined, 'normal', 'fast', {
      mediaMode: 'background',
      adventureFormat: 'one_evening',
      openingBrief: OPENING,
    });

    const prompt = callSummarizeSpy.mock.calls[0][0] as string;
    expect(prompt).toContain('has already started from the opening below');
    expect(prompt).toContain("tonight's objective");
    expect(prompt).toContain('VILLAIN: Chancellor Vex');
  });

  it('the full brief prompt has no opening section without an opening brief', async () => {
    callSummarizeSpy.mockResolvedValue('PREMISE: Full.\nENCOUNTER_SEEDS:\n[]');

    await StorySummaryService.generateCampaignBrief('sess-plain', 'Failing bridges', undefined, 'normal', 'fast', { mediaMode: 'background' });

    expect(callSummarizeSpy.mock.calls[0][0]).not.toContain('already started');
  });
});
