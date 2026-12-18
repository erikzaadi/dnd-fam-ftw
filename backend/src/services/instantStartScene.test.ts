import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { SessionState, TurnResult } from '../types.js';
import { generateImageBrief } from '../providers/ai/images/imageBriefProvider.js';
import { ImageService } from './imageService.js';
import { generateOpeningSceneImage, OPENING_SCENE_FALLBACK_PROMPT } from './instantStartService.js';
import { attachTurnImage } from './turnSideEffectService.js';
import { currentPictureBudgetExhausted } from './usageLimitService.js';

vi.mock('../providers/ai/images/imageBriefProvider.js', () => ({ generateImageBrief: vi.fn() }));
vi.mock('./usageLimitService.js', () => ({ currentPictureBudgetExhausted: vi.fn() }));
vi.mock('./heroAppearanceService.js', () => ({ ensureHeroAppearance: vi.fn(async (hero: unknown) => hero), ensurePartyAppearances: vi.fn(async (party: unknown) => party) }));
vi.mock('./turnSideEffectService.js', () => ({ attachTurnImage: vi.fn(async () => undefined) }));
vi.mock('../realtime/sessionEvents.js', () => ({
  broadcastInstantStartOriginReady: vi.fn(),
  broadcastInstantStartReady: vi.fn(),
  broadcastSessionChanged: vi.fn(),
  broadcastUpdate: vi.fn(),
}));

const turn = { id: 1, narration: 'Mira steps onto the cracked Market Bridge.', currentTensionLevel: 'medium' } as unknown as TurnResult;
const state = {
  id: 's1',
  turn: 1,
  worldDescription: 'An empire of failing bridges',
  activeCharacterId: 'c1',
  party: [{ id: 'c1', name: 'Mira' }],
} as unknown as SessionState;
const picture = { url: '/s1-1.webp', prompt: 'p', storageKey: 's1-1.webp', storageProvider: 'local' } as Awaited<ReturnType<typeof ImageService.generateImage>>;

describe('generateOpeningSceneImage', () => {
  let generateImage: MockInstance<typeof ImageService.generateImage>;

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(currentPictureBudgetExhausted).mockReset().mockReturnValue(false);
    vi.mocked(generateImageBrief).mockReset();
    vi.mocked(attachTurnImage).mockClear();
    generateImage = vi.spyOn(ImageService, 'generateImage').mockResolvedValue(picture);
  });

  it('paints the opening picture from an image brief of turn 1', async () => {
    vi.mocked(generateImageBrief).mockResolvedValue('Mira on a glowing cracked bridge');

    await generateOpeningSceneImage('s1', turn, state);

    expect(generateImageBrief).toHaveBeenCalledWith(turn.narration, 'An empire of failing bridges', 'Mira', 'medium', undefined, state.party);
    expect(generateImage.mock.calls[0][0]).toBe('Mira on a glowing cracked bridge');
    expect(attachTurnImage).toHaveBeenCalledWith('s1', 1, picture, 'Mira on a glowing cracked bridge');
  });

  it('falls back to the fixed prompt when the brief fails, and still paints', async () => {
    vi.mocked(generateImageBrief).mockResolvedValueOnce(null);
    await generateOpeningSceneImage('s1', turn, state);
    expect(generateImage.mock.calls[0][0]).toBe(OPENING_SCENE_FALLBACK_PROMPT);

    vi.mocked(generateImageBrief).mockRejectedValueOnce(new Error('timeout'));
    await generateOpeningSceneImage('s1', turn, state);
    expect(generateImage.mock.calls[1][0]).toBe(OPENING_SCENE_FALLBACK_PROMPT);
    expect(attachTurnImage).toHaveBeenCalledTimes(2);
  });

  it('requests nothing when the picture budget is spent', async () => {
    vi.mocked(currentPictureBudgetExhausted).mockReturnValue(true);

    await generateOpeningSceneImage('s1', turn, state);

    expect(generateImageBrief).not.toHaveBeenCalled();
    expect(generateImage).not.toHaveBeenCalled();
  });
});
