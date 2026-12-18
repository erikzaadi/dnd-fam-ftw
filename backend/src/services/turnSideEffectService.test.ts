import { beforeEach, describe, expect, it, vi } from 'vitest';
import { queueCompletedTurnSideEffects } from './turnSideEffectService.js';
import type { Character, SessionState, TurnResult } from '../types.js';
import { generateImageBrief } from '../providers/ai/images/imageBriefProvider.js';
import { turnHistoryRepository } from '../repositories/turnHistoryRepository.js';

vi.mock('../realtime/sessionEvents.js', () => ({
  broadcastUpdate: vi.fn(),
  broadcastSessionChanged: vi.fn(),
}));

vi.mock('./storySummaryService.js', () => ({
  StorySummaryService: { maybeUpdate: vi.fn().mockResolvedValue(undefined) },
}));

vi.mock('../repositories/turnHistoryRepository.js', async importOriginal => {
  const original = await importOriginal<typeof import('../repositories/turnHistoryRepository.js')>();
  return { turnHistoryRepository: { ...original.turnHistoryRepository, updateTurnImage: vi.fn().mockResolvedValue(true), getPreviousImageBrief: vi.fn(() => 'a misty bridge at dawn') } };
});

vi.mock('../repositories/sessionRepository.js', async importOriginal => {
  const original = await importOriginal<typeof import('../repositories/sessionRepository.js')>();
  return {
    ...original,
    sessionRepository: {
      ...original.sessionRepository,
      patchEncounterEnemyAvatar: vi.fn().mockResolvedValue(undefined),
      patchEncounterAreaImage: vi.fn().mockResolvedValue(undefined),
    },
  };
});

const imageServiceMocks = vi.hoisted(() => ({
  generateImage: vi.fn(),
  generateEnemyAvatar: vi.fn(),
  generateAreaImage: vi.fn(),
}));

vi.mock('./heroAppearanceService.js', () => ({ ensurePartyAppearances: vi.fn(async (party: unknown) => party) }));

vi.mock('./imageService.js', () => ({
  ImageService: imageServiceMocks,
}));

vi.mock('../providers/ai/images/imageBriefProvider.js', () => ({
  generateImageBrief: vi.fn().mockResolvedValue('a dark forest scene'),
}));

const makeSession = (overrides: Partial<SessionState> = {}): SessionState => ({
  id: 'test-session',
  scene: 'A dark forest',
  sceneId: 'forest-1',
  worldDescription: 'Spooky woods',
  turn: 5,
  party: [],
  activeCharacterId: 'char-1',
  npcs: [],
  quests: [],
  lastChoices: [],
  tone: 'eerie',
  recentHistory: [],
  displayName: 'Test Realm',
  difficulty: 'normal',
  gameMode: 'balanced',
  savingsMode: false,
  interventionState: { rescuesUsed: 0 },
  storySummary: '',
  gameOver: false,
  ...overrides,
});

const makeTurnResult = (overrides: Partial<TurnResult> = {}): TurnResult => ({
  narration: 'Something happened.',
  choices: [],
  imageSuggested: true,
  imagePrompt: 'a dark forest scene',
  currentTensionLevel: 'medium',
  suggestedInventoryAdd: null,
  suggestedInventoryRemove: null,
  suggestedInventoryUpdate: null,
  suggestedRevive: null,
  suggestedHeal: null,
  suggestedBuffAdd: null,
  suggestedBuffRemove: null,
  suggestedDamage: null,
  suggestedEncounterStart: null,
  suggestedEncounterUpdate: null,
  ...overrides,
});

const flushPromises = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

describe('turnSideEffectService deduplication', () => {
  beforeEach(() => {
    imageServiceMocks.generateImage.mockReset();
    imageServiceMocks.generateEnemyAvatar.mockReset();
    imageServiceMocks.generateAreaImage.mockReset();
  });

  it('skips a duplicate in-flight scene image job for the same session and turn', async () => {
    let resolveFirst!: () => void;
    imageServiceMocks.generateImage.mockReturnValueOnce(
      new Promise<null>(resolve => {
        resolveFirst = () => resolve(null);
      }),
    );

    const session = makeSession();
    const turnResult = makeTurnResult();

    queueCompletedTurnSideEffects({ sessionId: session.id, namespaceId: 'local', previousSession: session, newState: session, turnResult });
    queueCompletedTurnSideEffects({ sessionId: session.id, namespaceId: 'local', previousSession: session, newState: session, turnResult });

    resolveFirst();
    await vi.waitFor(() => expect(imageServiceMocks.generateImage).toHaveBeenCalledTimes(1));
    await flushPromises();
  });

  it('allows a new scene image job after the previous one settles', async () => {
    imageServiceMocks.generateImage.mockResolvedValue(null);

    const session = makeSession();
    const turnResult = makeTurnResult();

    queueCompletedTurnSideEffects({ sessionId: session.id, namespaceId: 'local', previousSession: session, newState: session, turnResult });
    await vi.waitFor(() => expect(imageServiceMocks.generateImage).toHaveBeenCalledTimes(1));
    await flushPromises();

    queueCompletedTurnSideEffects({ sessionId: session.id, namespaceId: 'local', previousSession: session, newState: session, turnResult });
    await vi.waitFor(() => expect(imageServiceMocks.generateImage).toHaveBeenCalledTimes(2));
  });

  it('skips duplicate in-flight encounter enemy avatar jobs', async () => {
    let resolveFirst!: () => void;
    imageServiceMocks.generateEnemyAvatar.mockReturnValueOnce(
      new Promise<{ url: string }>(resolve => {
        resolveFirst = () => resolve({ url: '' });
      }),
    );

    const encounter = {
      id: 'enc-1',
      name: 'Goblin Ambush',
      status: 'active' as const,
      round: 1,
      enemies: [{ id: 'enemy-1', name: 'Goblin', role: 'minion' as const, hp: 3, maxHp: 3, status: 'active' as const }],
      areas: [],
    };
    const previousSession = makeSession({ encounterState: undefined });
    const newState = makeSession({ encounterState: encounter });
    const turnResult = makeTurnResult({ imageSuggested: false });

    queueCompletedTurnSideEffects({ sessionId: newState.id, namespaceId: 'local', previousSession, newState, turnResult });
    queueCompletedTurnSideEffects({ sessionId: newState.id, namespaceId: 'local', previousSession, newState, turnResult });

    resolveFirst();
    await vi.waitFor(() => expect(imageServiceMocks.generateEnemyAvatar).toHaveBeenCalledTimes(1));
    await flushPromises();
  });
});

describe('turnSideEffectService featured hero', () => {
  const hero = (id: string, name: string) => ({ id, name, species: 'Elf', class: 'Ranger' }) as Character;
  const party = [hero('char-1', 'Ayla'), hero('char-2', 'Brom')];

  beforeEach(() => {
    imageServiceMocks.generateImage.mockReset().mockResolvedValue(null);
    vi.mocked(generateImageBrief).mockClear();
  });

  it('features the hero who acted, not the hero who acts next', async () => {
    const session = makeSession({ id: 'featured-actor', party, activeCharacterId: 'char-2' });
    queueCompletedTurnSideEffects({ sessionId: session.id, namespaceId: 'local', previousSession: session, newState: session, turnResult: makeTurnResult({ characterId: 'char-1' }) });
    await vi.waitFor(() => expect(imageServiceMocks.generateImage).toHaveBeenCalledTimes(1));
    expect(vi.mocked(generateImageBrief).mock.calls[0][2]).toBe('Ayla');
    expect(imageServiceMocks.generateImage.mock.calls[0][5]).toMatchObject({ featuredCharacterId: 'char-1' });
  });

  it('paints a turn without an actor with no featured hero', async () => {
    const session = makeSession({ id: 'featured-none', party, activeCharacterId: 'char-2' });
    queueCompletedTurnSideEffects({ sessionId: session.id, namespaceId: 'local', previousSession: session, newState: session, turnResult: makeTurnResult() });
    await vi.waitFor(() => expect(imageServiceMocks.generateImage).toHaveBeenCalledTimes(1));
    expect(vi.mocked(generateImageBrief).mock.calls[0][2]).toBeUndefined();
    expect(imageServiceMocks.generateImage.mock.calls[0][5].featuredCharacterId).toBeUndefined();
  });
});

describe('turnSideEffectService scene continuity', () => {
  it('passes the previous brief on and keeps the new brief with the picture', async () => {
    imageServiceMocks.generateImage.mockReset().mockResolvedValue({ url: 'http://img/7.jpg', storageKey: 'k7', storageProvider: 'local' });
    vi.mocked(generateImageBrief).mockClear();
    const session = makeSession({ id: 'continuity' });
    queueCompletedTurnSideEffects({ sessionId: session.id, namespaceId: 'local', previousSession: session, newState: session, turnResult: makeTurnResult({ id: 7 }) });
    await vi.waitFor(() => expect(turnHistoryRepository.updateTurnImage).toHaveBeenCalledWith('continuity', 7, 'http://img/7.jpg', 'k7', 'local', 'a dark forest scene'));
    expect(turnHistoryRepository.getPreviousImageBrief).toHaveBeenCalledWith('continuity', 7);
    expect(vi.mocked(generateImageBrief).mock.calls[0][4]).toBe('a misty bridge at dawn');
  });
});
