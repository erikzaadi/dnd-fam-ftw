import type { AdventureView, GetOperationView } from './schemas.js';

// One made-up result per state of the turn card, for its preview page and pictures
// (scripts/turnCardPreview.ts). Type imports only: the frontend's screen tests read this file.

type Turn = GetOperationView['turns'][number];

const PARTY = [
  { name: 'Pip Gearwise', hp: 8, maxHp: 10, status: 'active' as const, isAi: false, isActive: true },
  { name: 'Mira the Bold', hp: 10, maxHp: 10, status: 'active' as const, isAi: false, isActive: false },
  { name: 'Bramble', hp: 5, maxHp: 12, status: 'active' as const, isAi: true, isActive: false },
];

const TURN: Turn = {
  turnId: 12,
  createdAt: '2026-12-27T18:30:05.000Z',
  turnType: 'normal',
  heroName: 'Mira the Bold',
  playedByAi: false,
  action: {
    text: 'Leap across the broken bridge',
    success: true,
    roll: 13,
    bonuses: [{ label: 'might', amount: 3, reason: null }, { label: 'Anchor Rope', amount: 2, reason: null }, { label: 'Jinxed', amount: -1, reason: null }],
    total: 17,
    target: 12,
    stat: 'might',
  },
  rollNarration: 'The rope sings, and holds.',
  narration: 'Mira lands on the far side in a spray of pebbles. Behind her, the last plank gives up and drops into the mist.\n\nAhead, a brass door hums a tune that Pip almost knows.',
  changes: ['Mira the Bold gains 5 XP'],
  levelUps: [],
  hasImage: false,
};

const OPERATION: GetOperationView = {
  operation: { id: 'op-1', requestId: 'preview-1', kind: 'turn', status: 'completed', resultRevision: 7, turnId: 12, errorCode: null, createdAt: '2026-12-27T18:30:00.000Z', updatedAt: '2026-12-27T18:30:05.000Z', completedAt: '2026-12-27T18:30:05.000Z' },
  done: true,
  partyHealth: PARTY,
  revision: 7,
  turns: [TURN],
  retryAfterSeconds: null,
  message: null,
  nextHero: { name: 'Pip Gearwise', isAi: false },
  combat: null,
  opening: null,
  traitOffers: [],
  grantedTraits: [],
};

const ENDED: AdventureView = {
  id: 'preview',
  title: 'The Singing Door',
  revision: 9,
  turn: 14,
  status: 'completed',
  format: 'one_evening',
  chapter: null,
  phase: null,
  objective: 'Find out who sings behind the door',
  resolution: 'The door was lonely. Now the whole village sings with it.',
  wrapUpRequested: false,
  originStory: null,
  autoConfirmSafe: true,
  imagePolicy: 'off',
  difficulty: 'normal',
  pacing: 'balanced',
  narrationStyle: 'plain',
  ideasEveryTurn: false,
  activeHeroId: null,
  activeHeroName: null,
  activeHeroIsAi: false,
  party: [],
  encounter: null,
  activeOperation: null,
  latestOperation: null,
  history: [{ ...TURN, action: null, rollNarration: null, changes: [], narration: 'The door swings open on a kitchen full of light. "Finally," it hums. "Somebody who knows the second verse."' }],
  historyCursor: null,
};

export const turnCardFixtures: Record<string, GetOperationView | AdventureView> = {
  'roll': OPERATION,
  'combat': {
    ...OPERATION,
    partyHealth: PARTY.map(hero => hero.name === 'Bramble' ? { ...hero, hp: 0, status: 'downed' as const } : hero),
    turns: [{
      ...TURN,
      action: { ...TURN.action!, text: 'Trip the goblin with the rope', success: false, roll: 1, bonuses: [{ label: 'might', amount: 3, reason: null }], total: 4 },
      rollNarration: null,
      narration: 'The rope wraps around the wrong ankles: Bramble\'s. The goblin claps politely, then swings.',
      changes: ['Bramble loses 5 HP', 'Bramble is down'],
    }],
    combat: {
      started: false,
      ended: false,
      outcome: 'active',
      encounter: {
        name: 'Goblins on the bridge',
        round: 2,
        objective: null,
        enemies: [
          { name: 'Goblin Bridge Keeper With a Very Long Name', role: 'elite', hp: 4, maxHp: 9, status: 'active', knownWeaknesses: [], traits: [] },
          { name: 'Goblin Lookout', role: 'minion', hp: 0, maxHp: 4, status: 'defeated', knownWeaknesses: [], traits: [] },
        ],
      },
      summary: [],
    },
  },
  'ai-hero': {
    ...OPERATION,
    partyHealth: PARTY.map(hero => ({ ...hero, isActive: hero.isAi })),
    nextHero: { name: 'Bramble', isAi: true },
  },
  'writing': {
    ...OPERATION,
    operation: { ...OPERATION.operation, status: 'running', resultRevision: null, turnId: null },
    done: false,
    partyHealth: null,
    turns: [],
    nextHero: null,
  },
  'more-coming': {
    ...OPERATION,
    operation: { ...OPERATION.operation, status: 'running' },
    done: false,
    partyHealth: null,
    nextHero: null,
  },
  'ended': ENDED,
  'two-turns': {
    ...OPERATION,
    turns: [
      TURN,
      { ...TURN, turnId: 13, turnType: 'rescue', action: null, rollNarration: null, changes: ['Everyone recovers 2 HP'], narration: 'A lantern bobs out of the mist. "You look like you could use some soup," says the bridge keeper.' },
    ],
  },
};
