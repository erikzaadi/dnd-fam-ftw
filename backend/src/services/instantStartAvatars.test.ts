import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { broadcastUpdate } from '../realtime/sessionEvents.js';
import { characterRepository } from '../repositories/characterRepository.js';
import type { Character } from '../types.js';
import { ImageService } from './imageService.js';
import { generateAvatars } from './instantStartService.js';
import { currentPictureBudgetExhausted } from './usageLimitService.js';

vi.mock('./usageLimitService.js', () => ({ currentPictureBudgetExhausted: vi.fn() }));
vi.mock('../realtime/sessionEvents.js', () => ({ broadcastUpdate: vi.fn() }));
vi.mock('./heroAppearanceService.js', () => ({ ensureHeroAppearance: vi.fn(async (hero: unknown) => hero), ensurePartyAppearances: vi.fn(async (party: unknown) => party) }));

type Avatar = Awaited<ReturnType<typeof ImageService.generateAvatar>>;
const party = ['a', 'b', 'c'].map(id => ({ id, name: id })) as unknown as Character[];
const avatar = (id: string): Avatar => ({ url: `/${id}.webp`, prompt: 'p', storageKey: `${id}.webp`, storageProvider: 'local' });

describe('generateAvatars', () => {
  let generate: MockInstance<typeof ImageService.generateAvatar>;
  let updateAvatar: MockInstance<typeof characterRepository.updateAvatar>;

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.mocked(broadcastUpdate).mockReset();
    vi.mocked(currentPictureBudgetExhausted).mockReset().mockReturnValue(false);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    generate = vi.spyOn(ImageService, 'generateAvatar');
    updateAvatar = vi.spyOn(characterRepository, 'updateAvatar').mockImplementation(() => {});
  });

  it('starts all avatars at once and saves each as it lands, even when one fails', async () => {
    const pending: { resolve: (value: Avatar) => void; reject: (err: Error) => void }[] = [];
    generate.mockImplementation(() => new Promise((resolve, reject) => {
      pending.push({ resolve, reject });
    }));

    const done = generateAvatars(party, 's1');
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(3));

    pending[2].resolve(avatar('c'));
    await vi.waitFor(() => expect(broadcastUpdate).toHaveBeenCalledTimes(1));
    expect(updateAvatar.mock.calls.map(call => call[0])).toEqual(['c']);

    pending[0].reject(new Error('painter asleep'));
    pending[1].resolve(avatar('b'));
    await done;
    expect(updateAvatar.mock.calls.map(call => call[0])).toEqual(['c', 'b']);
    expect(broadcastUpdate).toHaveBeenLastCalledWith('s1', 'image_ready', { target: 'character_avatar', characterId: 'b', imageUrl: '/b.webp' });
  });

  it('makes no request when the daily picture budget is spent', async () => {
    vi.mocked(currentPictureBudgetExhausted).mockReturnValue(true);
    await generateAvatars(party, 's1');
    expect(generate).not.toHaveBeenCalled();
  });
});
