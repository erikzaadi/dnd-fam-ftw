import { describe, expect, it } from 'vitest';
import type { ActionAttempt, Character, EncounterSeed, EncounterState, SessionState, TurnResult } from '../types.js';
import { buildAdventureProgress, createInitialArc } from './adventureLifecycleService.js';
import { buildSceneMomentum, buildScenePressure, turnPressureKind } from './sceneMomentumService.js';

const makeSession = (overrides: Partial<SessionState> = {}): SessionState => ({
  id: 'session-1',
  scene: 'A ruined tower',
  sceneId: 'tower-1',
  turn: 4,
  party: [],
  activeCharacterId: '',
  displayName: 'Momentum Test',
  savingsMode: false,
  interventionState: { rescuesUsed: 0 },
  npcs: [],
  quests: [],
  lastChoices: [],
  tone: 'thrilling',
  recentHistory: [],
  difficulty: 'normal',
  gameMode: 'fast',
  storySummary: '',
  ...overrides,
});

const action = (actionAttempt: string, success = true, difficultyTarget = 12): ActionAttempt => ({
  actionAttempt,
  actionResult: {
    success,
    roll: success ? 15 : 4,
    statUsed: 'might',
    difficultyTarget,
  },
});

const turn = (overrides: Partial<TurnResult> = {}): TurnResult => ({
  narration: 'A wolf attacks from the broken stair.',
  choices: [
    { label: 'Strike the wolf', difficulty: 'normal', stat: 'might', difficultyValue: 12 },
    { label: 'Dodge the wolf', difficulty: 'normal', stat: 'mischief', difficultyValue: 12 },
    { label: 'Blast the wolf', difficulty: 'normal', stat: 'magic', difficultyValue: 12 },
  ],
  imagePrompt: null,
  imageSuggested: false,
  currentTensionLevel: 'high',
  lastAction: action('Strike the wolf', true),
  ...overrides,
});

const wolfFight: NonNullable<SessionState['encounterState']> = { id: 'enc-wolves', name: 'Wolves', status: 'active', enemies: [], areas: [], round: 1 };

describe('scene momentum', () => {
  it('marks the second successful combat pressure turn as a victory exit', () => {
    const history = [turn()];
    const currentAction = action('Force the last wolf back');
    const pressure = buildScenePressure(history, currentAction, 'The wolf fight fills the tower stair.');
    const momentum = buildSceneMomentum(history, currentAction, makeSession({ encounterState: wolfFight }), pressure);

    expect(pressure.kind).toBe('combat');
    expect(pressure.successfulPressureTurns).toBeGreaterThanOrEqual(2);
    expect(momentum.directive).toBe('victory_exit');
    expect(momentum.justCompletedCombat).toBe(true);
    expect(momentum.suggestedNextBeat).toContain('defeated encounter');
  });

  it('closes combat after the first successful combat pressure turn', () => {
    const currentAction = action('Strike the wolf');
    const pressure = buildScenePressure([], currentAction, 'The wolf fight fills the tower stair.');
    const momentum = buildSceneMomentum([], currentAction, makeSession({ encounterState: wolfFight }), pressure);

    expect(momentum.directive).toBe('close_combat');
    expect(momentum.justCompletedCombat).toBe(false);
  });

  describe('attacks with no tracked fight', () => {
    it('asks for a fight to start instead of closing one', () => {
      const currentAction = action('Attack the approaching landlord with thorny magic');
      const pressure = buildScenePressure([], currentAction, 'A furnace shaft');
      const momentum = buildSceneMomentum([], currentAction, makeSession({ scene: 'A furnace shaft' }), pressure);

      expect(momentum.directive).toBe('press_current_scene');
      expect(momentum.suggestedNextBeat).toContain('suggestedEncounterStart');
      expect(momentum.suggestedNextBeat).toContain('never narrate this as a fight that already ended');
    });

    it('never calls a second successful attack a won fight', () => {
      const history = [turn()];
      const currentAction = action('Force the last wolf back');
      const pressure = buildScenePressure(history, currentAction, 'The wolf fight fills the tower stair.');
      const momentum = buildSceneMomentum(history, currentAction, makeSession(), pressure);

      expect(momentum.justCompletedCombat).toBe(false);
      expect(momentum.directive).not.toBe('victory_exit');
      expect(momentum.directive).not.toBe('close_combat');
      expect(momentum.suggestedNextBeat).toContain('suggestedEncounterStart');
    });

    it('also asks on a failed attack', () => {
      const currentAction = action('Attack the dragon with my axe', false);
      const pressure = buildScenePressure([], currentAction, 'A bronze doorway');
      const momentum = buildSceneMomentum([], currentAction, makeSession({ scene: 'A bronze doorway' }), pressure);

      expect(momentum.suggestedNextBeat).toContain('suggestedEncounterStart');
    });

    it('leaves a calm action alone', () => {
      const currentAction = action('Read the carved sign');
      const pressure = buildScenePressure([], currentAction, 'A quiet mill');
      const momentum = buildSceneMomentum([], currentAction, makeSession({ scene: 'A quiet mill' }), pressure);

      expect(momentum.suggestedNextBeat).not.toContain('suggestedEncounterStart');
    });
  });

  it('advances fast mode when choices are stale', () => {
    const currentAction = action('Look around');
    const session = makeSession({
      lastChoices: [
        { label: 'Search the room', difficulty: 'easy', stat: 'mischief', difficultyValue: 8 },
        { label: 'Inspect the room', difficulty: 'easy', stat: 'magic', difficultyValue: 8 },
        { label: 'Wait and listen', difficulty: 'easy', stat: 'mischief', difficultyValue: 8 },
      ],
    });
    const pressure = buildScenePressure([], currentAction, 'A quiet hallway');
    const momentum = buildSceneMomentum([], currentAction, session, pressure);

    expect(momentum.staleChoiceCount).toBeGreaterThanOrEqual(2);
    expect(momentum.directive).toBe('advance_campaign');
  });

  it('treats a successful difficult challenge as a victory exit', () => {
    const currentAction = action('Disarm the collapsing rune bridge', true, 15);
    const pressure = buildScenePressure([], currentAction, 'A rune bridge challenge blocks the road.');
    const momentum = buildSceneMomentum([], currentAction, makeSession(), pressure);

    expect(pressure.kind).toBe('challenge');
    expect(momentum.directive).toBe('victory_exit');
    expect(momentum.justCompletedDifficultChallenge).toBe(true);
  });

  it('does not mark a non-pressure action as victory exit just because recent turns were tense', () => {
    const history = [
      turn({
        narration: 'A shadow hangs over the village after the Beacon theft.',
        choices: [
          { label: 'Scout the woods', difficulty: 'normal', stat: 'mischief', difficultyValue: 11 },
          { label: 'Question Finnian', difficulty: 'normal', stat: 'mischief', difficultyValue: 11 },
          { label: 'Consult the mayor', difficulty: 'normal', stat: 'magic', difficultyValue: 11 },
        ],
        lastAction: action('Scout the village for clues', true, 10),
      }),
      turn({
        narration: 'The hidden path leads to a cliff route under Lady Umbra\'s shadow.',
        choices: [
          { label: 'Study the cliff path', difficulty: 'normal', stat: 'magic', difficultyValue: 12 },
          { label: 'Search for Beacon clues', difficulty: 'normal', stat: 'mischief', difficultyValue: 12 },
          { label: 'Ask about Lady Umbra', difficulty: 'normal', stat: 'magic', difficultyValue: 12 },
        ],
        lastAction: action('Scout the woods for signs of the Beacon', true, 11),
      }),
    ];
    const currentAction = action('Charge down the narrow path, seeking out Lady Umbra\'s lair', true, 12);
    const pressure = buildScenePressure(history, currentAction, 'A cliff path');
    const momentum = buildSceneMomentum(history, currentAction, makeSession({ scene: 'A cliff path' }), pressure);

    expect(pressure.kind).toBe('unknown');
    expect(momentum.justCompletedCombat).toBe(false);
    expect(momentum.justCompletedDifficultChallenge).toBe(false);
    expect(momentum.directive).not.toBe('victory_exit');
  });

  it('does not count a successful regroup action as another combat hit', () => {
    const history = [
      turn({
        narration: 'The Shadowkin snarl from the mist.',
        choices: [
          { label: 'Strike the Shadowkin', difficulty: 'normal', stat: 'might', difficultyValue: 12 },
          { label: 'Bind them with vines', difficulty: 'normal', stat: 'magic', difficultyValue: 12 },
          { label: 'Find better footing', difficulty: 'normal', stat: 'mischief', difficultyValue: 12 },
        ],
        lastAction: action('Strike the Shadowkin', true, 12),
      }),
    ];
    const currentAction = action('Regroup and heal before proceeding', true, 12);
    const pressure = buildScenePressure(history, currentAction, 'Misty Glade');
    const momentum = buildSceneMomentum(history, currentAction, makeSession({ scene: 'Misty Glade' }), pressure);

    expect(pressure.kind).toBe('combat');
    expect(pressure.successfulPressureTurns).toBe(1);
    expect(momentum.directive).not.toBe('victory_exit');
  });

  it('treats resolved combat turns as calm so victories do not reopen the same fight', () => {
    const resolvedTurn = turn({
      narration: 'With the last of the Shadowkin defeated, a radiant path opens ahead.',
      choices: [
        { label: 'Venture down the shimmering path', difficulty: 'normal', stat: 'mischief', difficultyValue: 12 },
        { label: 'Consult the glade magic', difficulty: 'normal', stat: 'magic', difficultyValue: 12 },
        { label: 'Prepare for the next chamber', difficulty: 'normal', stat: 'might', difficultyValue: 12 },
      ],
      lastAction: action('Rally Pundemic to strike the Shadowkin', true, 12),
    });
    const currentAction = action('Venture down the shimmering path', false, 12);
    const pressure = buildScenePressure([resolvedTurn], currentAction, 'Misty Glade');

    expect(turnPressureKind(resolvedTurn)).toBe('calm');
    expect(pressure.kind).toBe('calm');
    expect(pressure.successfulPressureTurns).toBe(0);
  });

  describe('scene pressure feedback loop', () => {
    const quietTurn = (overrides: Partial<TurnResult> = {}): TurnResult => turn({
      narration: 'The party crosses a mossy bridge toward the old mill.',
      choices: [
        { label: 'Climb the mill wheel', difficulty: 'normal', stat: 'mischief', difficultyValue: 12 },
        { label: 'Read the carved sign', difficulty: 'normal', stat: 'magic', difficultyValue: 12 },
        { label: 'Lift the fallen beam', difficulty: 'normal', stat: 'might', difficultyValue: 12 },
      ],
      lastAction: action('Cross the bridge', true),
      currentTensionLevel: 'high',
      ...overrides,
    });

    it('does not treat high tension alone as a challenge', () => {
      expect(turnPressureKind(quietTurn())).toBe('unknown');
    });

    it('does not count shadow, guard or escape text alone as pressure', () => {
      for (const word of ['shadow', 'shadows', 'guard', 'escape']) {
        expect(turnPressureKind(quietTurn({ narration: `A ${word} falls across the mossy bridge.`, currentTensionLevel: 'medium' }))).toBe('unknown');
      }
    });

    it('ignores turns from before the last encounter ended', () => {
      const fightTurn = turn({ encounterId: 'enc-1' });
      const history = [fightTurn, fightTurn, quietTurn({ currentTensionLevel: 'low' })];
      const currentAction = action('Walk toward the mill');
      const encounters = {
        pastEncounters: [{ id: 'enc-1', name: 'Wolves', status: 'defeated' as const, enemies: [], areas: [], round: 2 }],
      };
      const pressure = buildScenePressure(history, currentAction, 'A quiet mill', encounters);

      expect(pressure.kind).toBe('calm');
      expect(pressure.pressureTurns).toBe(0);
      expect(pressure.previousTensionLevels).toEqual(['low']);
      expect(buildScenePressure(history, currentAction, 'A quiet mill').kind).toBe('combat');
    });

    it('keeps turns of a still-active encounter', () => {
      const history = [turn({ encounterId: 'enc-2' })];
      const encounters = { encounterState: { id: 'enc-2', name: 'Wolves', status: 'active' as const, enemies: [], areas: [], round: 1 } };
      expect(buildScenePressure(history, action('Walk on'), 'A quiet mill', encounters).kind).toBe('combat');
    });

    it('does not push climax pressure from three high turns without a finale or a due seed', () => {
      const history = [quietTurn(), quietTurn(), quietTurn()];
      const currentAction = action('Walk toward the mill');
      const session = makeSession({ gameMode: 'cinematic', storySummary: 'The party hunts the Moon Thief.' });
      const pressure = buildScenePressure(history, currentAction, 'A quiet mill');
      const momentum = buildSceneMomentum(history, currentAction, session, pressure);

      expect(pressure.previousTensionLevels).toEqual(['high', 'high', 'high']);
      expect(momentum.directive).not.toBe('climax_pressure');
    });

    it('pushes climax pressure in the chapter finale after three high turns', () => {
      const history = [quietTurn(), quietTurn(), quietTurn()];
      const currentAction = action('Walk toward the mill');
      const adventure = { ...buildAdventureProgress({ format: 'one_evening', status: 'active', arc: createInitialArc(), partySize: 1 }), phase: 'finale' as const };
      const session = makeSession({ gameMode: 'cinematic', storySummary: 'The party hunts the Moon Thief.', adventure });
      const pressure = buildScenePressure(history, currentAction, 'A quiet mill');

      expect(buildSceneMomentum(history, currentAction, session, pressure).directive).toBe('climax_pressure');
    });
  });

  describe('prepared encounter nudge in long-lived adventures', () => {
    const seed = (name: string, extra: Partial<EncounterSeed> = {}): EncounterSeed => ({
      name,
      triggerHint: '',
      enemies: [{ name: `${name} foe`, role: 'standard' }],
      areas: [],
      ...extra,
    });
    const hero = (level: number): Character => ({
      id: `hero-${level}`,
      name: 'Pip',
      class: 'Rogue',
      species: 'Halfling',
      quirk: 'Hums',
      hp: 10,
      max_hp: 10,
      status: 'active',
      stats: { might: 1, magic: 1, mischief: 3 },
      inventory: [],
      level,
    });
    const nudgeFor = (level: number) => {
      const history = [turn({ lastAction: action('Strike the wolf', false) }), turn({ lastAction: action('Strike the wolf', false) })];
      const currentAction = action('Strike the wolf', false);
      const pressure = buildScenePressure(history, currentAction, 'The wolf fight fills the tower stair.');
      const session = makeSession({
        party: [hero(level)],
        adventure: buildAdventureProgress({ format: 'long_lived', status: 'active', arc: createInitialArc(), partySize: 1 }),
        dmPrepEncounters: [
          seed('Dragon of the Spire', { stage: 'climax', minLevel: 7 }),
          seed('Wolf Pack', { stage: 'early' }),
        ],
      });
      return buildSceneMomentum(history, currentAction, session, pressure).suggestedNextBeat;
    };

    it('skips a prepared encounter the party is not ready for', () => {
      expect(nudgeFor(2)).toContain('"Wolf Pack"');
    });

    it('prefers the encounter whose stage fits the party level', () => {
      expect(nudgeFor(8)).toContain('"Dragon of the Spire"');
    });
  });
  describe('prepared encounters in calm scenes', () => {
    const seed = (name: string, triggerHint = ''): EncounterSeed => ({
      name,
      triggerHint,
      enemies: [{ name: `${name} foe`, role: 'standard' }],
      areas: [],
    });
    const calmTurn = (overrides: Partial<TurnResult> = {}): TurnResult => turn({
      narration: 'Ash drifts past carved sigils in the quiet chamber.',
      choices: [
        { label: 'Trace the sigils', difficulty: 'normal', stat: 'magic', difficultyValue: 12 },
        { label: 'Climb the shelf', difficulty: 'normal', stat: 'mischief', difficultyValue: 12 },
        { label: 'Lift the slab', difficulty: 'normal', stat: 'might', difficultyValue: 12 },
      ],
      lastAction: action('Trace the sigils', true),
      currentTensionLevel: 'medium',
      ...overrides,
    });
    const pastFight = (id: string, name: string): EncounterState => ({ id, name, status: 'defeated', enemies: [], areas: [], round: 3 });
    const beatAfter = (previousActions: number, gameMode: SessionState['gameMode'], overrides: Partial<SessionState> = {}) => {
      const history = Array.from({ length: previousActions }, () => calmTurn());
      const currentAction = action('Read the next sigil');
      const session = makeSession({
        scene: 'A quiet chamber of sigils',
        gameMode,
        dmPrepEncounters: [seed('Ash Wardens'), seed('Mill Ghost')],
        ...overrides,
      });
      const pressure = buildScenePressure(history, currentAction, session.scene, session);
      return buildSceneMomentum(history, currentAction, session, pressure).suggestedNextBeat;
    };

    it('makes the next seed due after six calm actions in balanced mode', () => {
      expect(beatAfter(5, 'balanced')).toContain('suggestedEncounterStart');
      expect(beatAfter(5, 'balanced')).toContain('"Ash Wardens"');
      expect(beatAfter(4, 'balanced')).not.toContain('suggestedEncounterStart');
    });

    it('makes it due after four in fast mode and eight in cinematic mode', () => {
      expect(beatAfter(3, 'fast')).toContain('"Ash Wardens"');
      expect(beatAfter(2, 'fast')).not.toContain('suggestedEncounterStart');
      expect(beatAfter(7, 'cinematic')).toContain('"Ash Wardens"');
      expect(beatAfter(6, 'cinematic')).not.toContain('suggestedEncounterStart');
    });

    it('prefers a seed whose trigger hint matches the scene', () => {
      const beat = beatAfter(5, 'balanced', {
        dmPrepEncounters: [seed('Mill Ghost', 'when the party reaches the old mill'), seed('Sigil Keepers', 'when the heroes read the chamber sigils')],
      });
      expect(beat).toContain('"Sigil Keepers"');
    });

    it('never makes a resolved seed due again', () => {
      const beat = beatAfter(5, 'balanced', {
        pastEncounters: [pastFight('old', 'Ash Wardens')],
      });
      expect(beat).toContain('"Mill Ghost"');
    });

    it('counts only actions since the last encounter ended', () => {
      const history = [
        ...Array.from({ length: 5 }, () => calmTurn()),
        calmTurn({ encounterId: 'enc-old' }),
        calmTurn(),
      ];
      const currentAction = action('Read the next sigil');
      const session = makeSession({
        scene: 'A quiet chamber of sigils',
        gameMode: 'balanced',
        dmPrepEncounters: [seed('Ash Wardens')],
        pastEncounters: [pastFight('enc-old', 'Old Fight')],
      });
      const pressure = buildScenePressure(history, currentAction, session.scene, session);
      expect(buildSceneMomentum(history, currentAction, session, pressure).suggestedNextBeat).not.toContain('suggestedEncounterStart');
    });

    it('never makes a seed due in zug-ma-geddon from calm actions alone', () => {
      expect(beatAfter(10, 'zug-ma-geddon')).not.toContain('"Ash Wardens"');
    });
  });

  describe('advance_campaign cooldown', () => {
    const labels = ['Follow the ash trail', 'Question the old keeper', 'Pry open the iron grate', 'Climb the bell rope', 'Read the faded map', 'Taste the well water'];
    const calmTurn = (n: number, choices?: TurnResult['choices']): TurnResult => turn({
      narration: `The party walks the quiet orchard, step ${n}.`,
      choices: choices ?? [0, 1, 2].map(offset => ({ label: `${labels[(n + offset) % labels.length]} ${n}`, difficulty: 'normal', stat: 'magic', difficultyValue: 12 })),
      lastAction: action(`Walk on ${n}`),
      currentTensionLevel: 'low',
    });
    // Each turn's offered choices are the previous turn's choices, as in a real adventure.
    const directivesOver = (turns: number, gameMode: SessionState['gameMode'], choices?: TurnResult['choices']) => {
      const directives: string[] = [];
      for (let length = 0; length < turns; length++) {
        const history = Array.from({ length }, (_, n) => calmTurn(n, choices));
        const currentAction = action(`Walk on ${length}`);
        const session = makeSession({ scene: 'A quiet orchard', gameMode, lastChoices: choices ?? history.at(-1)?.choices ?? [] });
        const pressure = buildScenePressure(history, currentAction, session.scene, session);
        directives.push(buildSceneMomentum(history, currentAction, session, pressure).directive);
      }
      return directives;
    };

    it('never gives advance_campaign on two turns in a row in a calm scene', () => {
      for (const mode of ['fast', 'balanced', 'cinematic'] as const) {
        const directives = directivesOver(16, mode);
        expect(directives).toContain('advance_campaign');
        directives.forEach((directive, index) => {
          if (directive === 'advance_campaign') {
            expect(directives.slice(index + 1, index + 3)).not.toContain('advance_campaign');
          }
        });
      }
    });

    it('gives it once every three turns once the scene is stale', () => {
      const directives = directivesOver(12, 'balanced');
      const advanceTurns = directives.flatMap((directive, index) => directive === 'advance_campaign' ? [index] : []);
      expect(advanceTurns).toEqual([3, 6, 9]);
    });

    it('also cools down when stale choices ask for it every turn', () => {
      const generic = [
        { label: 'Search', difficulty: 'normal' as const, stat: 'magic' as const, difficultyValue: 12 },
        { label: 'Look', difficulty: 'normal' as const, stat: 'magic' as const, difficultyValue: 12 },
        { label: 'Wait', difficulty: 'normal' as const, stat: 'magic' as const, difficultyValue: 12 },
      ];
      // From the second turn on, so every offered set of choices is in the history.
      const directives = directivesOver(7, 'cinematic', generic).slice(1);
      expect(directives[0]).toBe('advance_campaign');
      directives.forEach((directive, index) => {
        if (directive === 'advance_campaign') {
          expect(directives[index + 1]).not.toBe('advance_campaign');
        }
      });
    });

    it('asks to pay off what is already open first', () => {
      const directives = directivesOver(4, 'balanced');
      expect(directives[3]).toBe('advance_campaign');
      const history = Array.from({ length: 3 }, (_, n) => calmTurn(n));
      const session = makeSession({ scene: 'A quiet orchard', gameMode: 'balanced', lastChoices: history.at(-1)?.choices ?? [] });
      const currentAction = action('Walk on 3');
      const beat = buildSceneMomentum(history, currentAction, session, buildScenePressure(history, currentAction, session.scene, session)).suggestedNextBeat;
      expect(beat).toContain('Pay off what is already open');
    });
  });
});
