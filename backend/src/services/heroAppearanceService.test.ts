import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateHeroAppearance } from '../providers/ai/images/heroAppearanceProvider.js';
import { characterRepository } from '../repositories/characterRepository.js';
import { ensureHeroAppearance, ensurePartyAppearances } from './heroAppearanceService.js';

vi.mock('../providers/ai/images/heroAppearanceProvider.js', () => ({ generateHeroAppearance: vi.fn() }));
vi.mock('../repositories/characterRepository.js', () => ({ characterRepository: { setAppearanceIfMissing: vi.fn() } }));

const hero = (id: string, appearance?: string) => ({ id, species: 'Elf', class: 'Mage', quirk: 'Hums', appearance });

describe('ensureHeroAppearance', () => {
  beforeEach(() => {
    vi.mocked(generateHeroAppearance).mockReset().mockResolvedValue('tall elf in a blue robe');
    vi.mocked(characterRepository.setAppearanceIfMissing).mockReset().mockImplementation((_id, look) => look);
  });

  it('keeps a stored look without asking again', async () => {
    expect(await ensureHeroAppearance(hero('h1', 'old look'))).toMatchObject({ appearance: 'old look' });
    expect(generateHeroAppearance).not.toHaveBeenCalled();
  });

  it('writes a missing look once, even when two pictures ask at the same time', async () => {
    const [a, b] = await Promise.all([ensureHeroAppearance(hero('h2')), ensureHeroAppearance(hero('h2'))]);
    expect(a.appearance).toBe('tall elf in a blue robe');
    expect(b.appearance).toBe('tall elf in a blue robe');
    expect(generateHeroAppearance).toHaveBeenCalledTimes(1);
    expect(characterRepository.setAppearanceIfMissing).toHaveBeenCalledWith('h2', 'tall elf in a blue robe');
  });

  it('uses the look already stored when another writer got there first', async () => {
    vi.mocked(characterRepository.setAppearanceIfMissing).mockReturnValue('first look');
    expect((await ensureHeroAppearance(hero('h3'))).appearance).toBe('first look');
  });

  it('leaves the hero as it was when the look cannot be written', async () => {
    vi.mocked(generateHeroAppearance).mockResolvedValue(null);
    const [result] = await ensurePartyAppearances([hero('h4')]);
    expect(result.appearance).toBeUndefined();
    expect(characterRepository.setAppearanceIfMissing).not.toHaveBeenCalled();
  });
});
