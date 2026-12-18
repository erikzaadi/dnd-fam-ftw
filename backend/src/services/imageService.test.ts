import os from 'os';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildImagePrompt, ImageService, IMAGE_PROMPT_STYLE, SHARED_ART_STYLE, safeFileNamePart } from './imageService.js';
import { LocalImageStorageProvider } from '../providers/storage/LocalImageStorageProvider.js';
import { getConfig, resetConfigForTests } from '../config/env.js';
import type { ImageProvider } from '../providers/ai/images/ImageProvider.js';
import type { ImageStorageProvider, StoredImage } from '../providers/storage/ImageStorageProvider.js';

const TEST_IMG_DIR = path.join(os.tmpdir(), `dnd-test-imgs-${Date.now()}`);

beforeAll(() => {
  process.env.LOCAL_IMAGE_STORAGE_PATH = TEST_IMG_DIR;
  process.env.LOCAL_IMAGE_PUBLIC_BASE_URL = '/test-images';
  process.env.IMAGE_STORAGE_PROVIDER = 'local';
  process.env.SQLITE_DB_PATH = path.join(os.tmpdir(), `dnd-test-state-img-${Date.now()}.sqlite`);
});

afterAll(() => {
  try {
    fs.rmSync(TEST_IMG_DIR, { recursive: true, force: true });
  } catch {
    // ignore
  }
});

const FAKE_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function makeMockStorage(existingKeys: Set<string> = new Set()): ImageStorageProvider & { stored: Map<string, Buffer>; contentTypes: Map<string, string> } {
  const stored = new Map<string, Buffer>();
  const contentTypes = new Map<string, string>();
  return {
    stored,
    contentTypes,
    putImage: async ({ key, contentType, body }: { key: string; contentType: string; body: Buffer; cacheControl?: string }): Promise<StoredImage> => {
      stored.set(key, body);
      contentTypes.set(key, contentType);
      return { key, publicUrl: `http://mock-storage/${key}` };
    },
    getPublicUrl: (key: string): string => `http://mock-storage/${key}`,
    exists: async (key: string): Promise<boolean> => existingKeys.has(key) || stored.has(key),
    deleteImage: async (): Promise<void> => { /* no-op */ },
    getImage: async (key: string) => (stored.has(key) ? { body: stored.get(key)!, contentType: contentTypes.get(key) ?? 'image/png' } : null),
  };
}

function makeMockImageProvider(returnUrl: string = FAKE_DATA_URL): ImageProvider & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    generateImage: async ({ prompt }: { prompt: string }): Promise<{ url: string; contentType: string; extension: string }> => {
      calls.push(prompt);
      return { url: returnUrl, contentType: 'image/jpeg', extension: 'jpg' };
    },
  };
}

describe('ImageService.generateImage', () => {
  it('cache miss: calls provider and stores result', async () => {
    const storage = makeMockStorage();
    const provider = makeMockImageProvider();
    const result = await ImageService.generateImage('A dragon attacks', 'sess-1', 1, provider, storage);
    expect(result).not.toBeNull();
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]).toContain('A dragon attacks');
    expect(provider.calls[0]).toContain('Finished standalone fantasy illustration');
    expect(provider.calls[0]).toContain('No text, pseudo-text, glyph rows');
    expect(provider.calls[0]).toContain('No centered overlay text, no stacked title lines');
    expect(provider.calls[0]).toContain('No captions, lettering, numbers, logos');
    expect(provider.calls[0]).toContain('Dungeons and Dragons adventure moment');
    expect(provider.calls[0]).not.toContain('storybook');
    expect(storage.stored.size).toBe(1);
    expect([...storage.stored.keys()][0]).toMatch(/\.jpg$/);
    expect([...storage.contentTypes.values()][0]).toBe('image/jpeg');
    expect(result!.url).toMatch(/^http:\/\/mock-storage\//);
  });

  it('rewrites text-prone scene props into blank visual props', async () => {
    const storage = makeMockStorage();
    const provider = makeMockImageProvider();
    await ImageService.generateImage('A wizard studies a spellbook beside a map, rune plaque, banner, character card, title card, and floating arcane letters', 'sess-text-risk', 1, provider, storage);
    const finalPrompt = provider.calls[0];
    expect(finalPrompt).toContain('plain unmarked props');
    expect(finalPrompt).toContain('plain unmarked parchment chart');
    expect(finalPrompt).toContain('abstract magical glow');
    expect(finalPrompt).toContain('plain cloth standards');
    expect(finalPrompt).toContain('plain unmarked tokens');
    expect(finalPrompt).toContain('zero readable or unreadable text-like marks');
    expect(finalPrompt).not.toContain('spellbook');
    expect(finalPrompt).not.toContain('rune plaque');
    expect(finalPrompt).not.toContain('beside a map');
    expect(finalPrompt).not.toContain('banner, and character card');
    expect(finalPrompt).not.toContain('arcane letters');
    expect(finalPrompt).not.toContain('floating arcane letters');
  });

  it('cache hit: skips provider and returns cached URL', async () => {
    const provider = makeMockImageProvider();
    const prompt = 'A dragon attacks';
    const finalPrompt = buildImagePrompt(prompt, IMAGE_PROMPT_STYLE.scene);
    const hash = crypto.createHash('md5').update(finalPrompt).digest('hex');
    const cachedKey = `sess-cached_turn1_${hash}.png`;
    const storage = makeMockStorage(new Set([cachedKey]));
    const result = await ImageService.generateImage(prompt, 'sess-cached', 1, provider, storage);
    expect(result).not.toBeNull();
    expect(provider.calls).toHaveLength(0);
    expect(result!.url).toContain(cachedKey);
  });

  it('returns null on provider failure', async () => {
    const storage = makeMockStorage();
    const failProvider: ImageProvider = {
      generateImage: async (): Promise<{ url: string; contentType: string; extension: string }> => {
        throw new Error('Provider exploded');
      },
    };
    const result = await ImageService.generateImage('A goblin sneaks', 'sess-fail', 2, failProvider, storage);
    expect(result).toBeNull();
  });

  it('retries with sanitized prompt on content_policy_violation', async () => {
    const storage = makeMockStorage();
    let callCount = 0;
    const receivedPrompts: string[] = [];
    const policyProvider: ImageProvider = {
      generateImage: async ({ prompt }: { prompt: string }): Promise<{ url: string; contentType: string; extension: string }> => {
        callCount++;
        receivedPrompts.push(prompt);
        if (callCount === 1) {
          const err = new Error('Content policy violation') as Error & { code: string };
          err.code = 'content_policy_violation';
          throw err;
        }
        return { url: FAKE_DATA_URL, contentType: 'image/jpeg', extension: 'jpg' };
      },
    };
    const result = await ImageService.generateImage('kill the undead skeleton', 'sess-policy', 3, policyProvider, storage);
    expect(result).not.toBeNull();
    expect(callCount).toBe(2);
    expect(receivedPrompts[1]).not.toContain('undead');
    expect(receivedPrompts[1]).not.toContain('skeleton');
    expect(receivedPrompts[1]).not.toContain('kill');
  });

  it('returns null when sanitized retry also fails', async () => {
    const storage = makeMockStorage();
    const alwaysFailProvider: ImageProvider = {
      generateImage: async (): Promise<{ url: string; contentType: string; extension: string }> => {
        const err = new Error('Content policy') as Error & { code: string };
        err.code = 'content_policy_violation';
        throw err;
      },
    };
    const result = await ImageService.generateImage('undead attack', 'sess-double-policy', 4, alwaysFailProvider, storage);
    expect(result).toBeNull();
  });
});

describe('ImageService.generateAvatar', () => {
  it('cache miss: calls provider and stores result', async () => {
    const storage = makeMockStorage();
    const provider = makeMockImageProvider();
    const char = { name: 'Pip', class: 'Rogue', species: 'Halfling', quirk: 'Talks to plants' };
    const result = await ImageService.generateAvatar(char, 'sess-avatar-1', provider, storage);
    expect(result.url).toBeTruthy();
    expect(result.prompt).toContain('halfling rogue');
    expect(result.prompt).toContain('Extreme close-up avatar of one');
    expect(result.prompt).toContain('extreme tight centered face and shoulders crop');
    expect(result.prompt).toContain('no visible room, desk, table, workbench');
    expect(result.prompt).toContain('callout lines, annotation lines, or reference-sheet layout');
    expect(result.prompt).toContain('crop out hands, weapons, tables, surrounding rooms, props, framed art, and display surfaces');
    expect(result.prompt).toContain('not a figurine, game piece, card art, printed portrait, framed artwork, or display object');
    expect(result.prompt).toContain('No text, pseudo-text, glyph rows');
    expect(result.prompt).not.toContain('fantasy RPG character');
    expect(result.prompt).not.toContain('portrait composition');
    expect(provider.calls).toHaveLength(1);
    expect(storage.stored.size).toBe(1);
  });

  it('cache hit: skips provider', async () => {
    const provider = makeMockImageProvider();
    const char = { name: 'Pip', class: 'Rogue', species: 'Halfling', quirk: 'Talks to plants' };
    const prompt = buildImagePrompt(
      `Extreme close-up avatar of one ${char.species.toLowerCase()} ${char.class.toLowerCase()} adventurer facing the camera against a simple dark atmospheric background with dramatic rim lighting. Determine the character's visual traits from the fantasy species "${char.species}": anatomy, skin, ears, and facial features must unmistakably match that species rather than defaulting to a generic human look (unless the species itself is human). Only the living character's head, shoulders, costume collar, and expression are visible; crop out hands, weapons, tables, surrounding rooms, props, framed art, and display surfaces. The character visibly has expressive theatrical posture.`,
      IMAGE_PROMPT_STYLE.avatar,
    );
    const hash = crypto.createHash('md5').update(prompt).digest('hex');
    const cachedKey = `avatar_sess-avatar-cached_${char.name}_${hash}.png`;
    const storage = makeMockStorage(new Set([cachedKey]));
    const result = await ImageService.generateAvatar(char, 'sess-avatar-cached', provider, storage);
    expect(provider.calls).toHaveLength(0);
    expect(result.url).toContain(cachedKey);
  });

  it('falls back to initials SVG on provider failure', async () => {
    const storage = makeMockStorage();
    const failProvider: ImageProvider = {
      generateImage: async (): Promise<{ url: string; contentType: string; extension: string }> => {
        throw new Error('Avatar provider exploded');
      },
    };
    const char = { name: 'Zomgush', class: 'Barbarian', species: 'Orc', quirk: 'Hates silence' };
    const result = await ImageService.generateAvatar(char, 'sess-avatar-fail', failProvider, storage);
    expect(result.url).toBeTruthy();
    expect(result.url).toContain('avatar_initials');
    expect(storage.stored.size).toBe(0);
  });

  it('includes gender in prompt when provided', async () => {
    const storage = makeMockStorage();
    const provider = makeMockImageProvider();
    const char = { name: 'Aria', class: 'Mage', species: 'Elf', quirk: 'Loves riddles', gender: 'female' };
    const result = await ImageService.generateAvatar(char, 'sess-avatar-gender', provider, storage);
    expect(result.prompt).toContain('female');
  });

  it("draws the hero's fixed look in the shared art style", async () => {
    const char = { name: 'Aria', class: 'Mage', species: 'Elf', quirk: 'Loves riddles', appearance: 'wiry elf with silver braids, green cloak and brass goggles' };
    const result = await ImageService.generateAvatar(char, 'sess-avatar-look', makeMockImageProvider(), makeMockStorage());
    expect(result.prompt).toContain(`fixed look: ${char.appearance}`);
    expect(result.prompt).toContain(SHARED_ART_STYLE);
  });
});

describe('ImageService scene heroes', () => {
  it('describes the party and the featured hero by their fixed looks, in the shared art style', async () => {
    const provider = makeMockImageProvider();
    const party = [
      { id: 'h1', class: 'Mage', species: 'Elf', quirk: 'Loves riddles', appearance: 'wiry elf with silver braids, green cloak and brass goggles' },
      { id: 'h2', class: 'Fighter', species: 'Dwarf', quirk: 'Snores', appearance: 'stocky dwarf with a red beard and dented iron helm' },
    ];
    await ImageService.generateImage('A bridge at dusk', 'sess-look', 2, provider, makeMockStorage(), { party, featuredCharacterId: 'h2' });
    expect(provider.calls[0]).toContain(`party: ${party[0].appearance}, ${party[1].appearance}`);
    expect(provider.calls[0]).toContain(`featured adventurer: ${party[1].appearance}`);
    expect(provider.calls[0]).toContain(SHARED_ART_STYLE);
    expect(IMAGE_PROMPT_STYLE.avatar).toContain(SHARED_ART_STYLE);
  });
});

describe('ImageService scene reference portraits', () => {
  const portrait = (key: string) => ({ body: Buffer.from(key), contentType: 'image/jpeg' });
  const party = [
    { id: 'h1', class: 'Mage', species: 'Elf', avatarUrl: '/generated/h1.jpg', avatarStorageKey: 'h1.jpg' },
    { id: 'h2', class: 'Rogue', species: 'Gnome', avatarUrl: '/generated/avatar_initials_s_h2.svg' },
    { id: 'h3', class: 'Bard', species: 'Human', avatarUrl: '/generated/h3.jpg', avatarStorageKey: 'h3.jpg' },
    { id: 'h4', class: 'Monk', species: 'Orc', avatarUrl: '/generated/h4.jpg', avatarStorageKey: 'h4.jpg' },
    { id: 'h5', class: 'Cleric', species: 'Dwarf', avatarUrl: '/generated/h5.jpg', avatarStorageKey: 'h5.jpg' },
  ];
  const paint = async (turn: number) => {
    const storage = makeMockStorage();
    for (const key of ['h1.jpg', 'h3.jpg', 'h4.jpg', 'h5.jpg']) {
      await storage.putImage({ key, contentType: 'image/jpeg', body: portrait(key).body });
    }
    const inputs: Parameters<ImageProvider['generateImage']>[0][] = [];
    const provider: ImageProvider = {
      generateImage: async input => {
        inputs.push(input);
        return { url: FAKE_DATA_URL, contentType: 'image/jpeg', extension: 'jpg' };
      },
    };
    await ImageService.generateImage('A bridge at dusk', 'sess-refs', turn, provider, storage, { party, featuredCharacterId: 'h4' });
    return inputs[0];
  };

  it('sends no portraits with the server setting off', async () => {
    delete process.env.IMAGE_SCENE_REFERENCES;
    resetConfigForTests();
    expect((await paint(1)).referenceImages).toBeUndefined();
  });

  it('sends the featured hero first and up to two more real portraits, never initials avatars', async () => {
    process.env.IMAGE_SCENE_REFERENCES = 'true';
    resetConfigForTests();
    try {
      expect((await paint(2)).referenceImages?.map(ref => ref.body.toString())).toEqual(['h4.jpg', 'h1.jpg', 'h3.jpg']);
    } finally {
      delete process.env.IMAGE_SCENE_REFERENCES;
      resetConfigForTests();
    }
  });
});

describe('ImageService.generateSessionPreview', () => {
  it('includes party species, class, gender, and sanitized visual quirks without character names', async () => {
    const storage = makeMockStorage();
    const provider = makeMockImageProvider();
    const result = await ImageService.generateSessionPreview({
      id: 'sess-preview-1',
      displayName: 'The Punny Realm',
      worldDescription: 'A moonlit mushroom cave',
      dmPrep: 'A goblin king hoards glowing cheese.',
      dmPrepImageBrief: 'goblin king, glowing cheese artifact, mushroom cave throne',
      party: [
        { name: 'Pip', class: 'Rogue', species: 'Halfling', quirk: 'talks to books', gender: 'female' },
        { name: 'Zara', class: 'Wizard', species: 'Elf', quirk: 'collects cursed spoons' },
      ],
    }, provider, storage);

    expect(result).not.toBeNull();
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]).toContain('female Halfling Rogue with a curious scholarly aura and expressive theatrical posture');
    expect(provider.calls[0]).toContain('Elf Wizard with small gleaming trinkets and subtle magical aura');
    expect(provider.calls[0]).toContain('goblin king, glowing cheese artifact, mushroom cave throne');
    expect(provider.calls[0]).toContain('full-bleed');
    expect(provider.calls[0]).toContain('No text, pseudo-text, glyph rows');
    expect(provider.calls[0]).toContain('The center of the image contains only in-world scenery and adventurers');
    expect(provider.calls[0]).toContain('not separate portraits or a title-screen layout');
    expect(provider.calls[0]).toContain('not a book page, parchment sheet, manuscript, illuminated manuscript, title card, poster, trading card');
    expect(provider.calls[0]).not.toContain('talks to books');
    expect(provider.calls[0]).not.toContain('collects cursed spoons');
    expect(provider.calls[0]).not.toContain('storybook');
    expect(provider.calls[0]).not.toContain('Pip');
    expect(provider.calls[0]).not.toContain('Zara');
    expect(provider.calls[0]).not.toContain('The Punny Realm');
  });
});

describe('ImageService.generateInitialsSvg', () => {
  it('produces correct two-word initials', () => {
    const svgUrl = ImageService.generateInitialsSvg('Barnaby Foxwick', 'sess-svg-1');
    const filePath = path.join(TEST_IMG_DIR, `avatar_initials_sess-svg-1_Barnaby_Foxwick.svg`);
    expect(fs.existsSync(filePath)).toBe(true);
    expect(fs.readFileSync(filePath, 'utf8')).toContain('>BF<');
    expect(svgUrl).toContain('avatar_initials_sess-svg-1_Barnaby_Foxwick.svg');
  });

  it('produces first-two-chars initials for single-word name', () => {
    ImageService.generateInitialsSvg('Zomgush', 'sess-svg-2');
    const content = fs.readFileSync(path.join(TEST_IMG_DIR, `avatar_initials_sess-svg-2_Zomgush.svg`), 'utf8');
    expect(content).toContain('>ZO<');
  });

  it('produces valid SVG markup and URL with configured base path', () => {
    const svgUrl = ImageService.generateInitialsSvg('Test Hero', 'sess-svg-3');
    const content = fs.readFileSync(path.join(TEST_IMG_DIR, `avatar_initials_sess-svg-3_Test_Hero.svg`), 'utf8');
    expect(content).toContain('<svg');
    expect(content).toContain('</svg>');
    expect(content).toContain('<polygon');
    expect(content).toContain('<text');
    expect(svgUrl).toMatch(/^\/test-images\//);
  });
});

describe('ImageService file names from hero names', () => {
  const filesUnder = (dir: string): string[] => fs.readdirSync(dir, { recursive: true }).map(String);

  it('keeps initials avatars inside the picture folder whatever the name', () => {
    for (const name of ['a/../../x', '..', 'Odd#Name?%', 'C:\\hero']) {
      const svgUrl = ImageService.generateInitialsSvg(name, 'sess-svg-safe');
      const fileName = svgUrl.split('/').pop()!;
      expect(fileName).toMatch(/^avatar_initials_sess-svg-safe_[A-Za-z0-9_-]+\.svg$/);
      expect(fs.existsSync(path.join(TEST_IMG_DIR, fileName))).toBe(true);
    }
    // The old file name would have resolved to x.svg next to the picture folder.
    expect(fs.existsSync(path.join(path.dirname(TEST_IMG_DIR), 'x.svg'))).toBe(false);
    expect(filesUnder(TEST_IMG_DIR).every(f => !f.includes('..'))).toBe(true);
  });

  it('escapes the initials in the SVG text', () => {
    ImageService.generateInitialsSvg('<b', 'sess-svg-escape');
    const content = fs.readFileSync(path.join(TEST_IMG_DIR, 'avatar_initials_sess-svg-escape__b.svg'), 'utf8');
    expect(content).toContain('>&lt;B<');
  });

  it('builds the avatar storage key from a safe name', () => {
    expect(safeFileNamePart('a/../b c#?%')).toBe('a____b_c___');
    expect(safeFileNamePart('sess-1_Ok')).toBe('sess-1_Ok');
  });
});

describe('LocalImageStorageProvider keys', () => {
  it('refuses keys outside the storage folder', async () => {
    const storage = new LocalImageStorageProvider(getConfig());
    await expect(storage.putImage({ key: '../outside.jpg', contentType: 'image/jpeg', body: Buffer.from('x') })).rejects.toThrow();
    expect(fs.existsSync(path.join(path.dirname(TEST_IMG_DIR), 'outside.jpg'))).toBe(false);
    expect(await storage.exists('../outside.jpg')).toBe(false);
    await expect(storage.deleteImage('../outside.jpg')).resolves.toBeUndefined();

    await storage.putImage({ key: 'inside.jpg', contentType: 'image/jpeg', body: Buffer.from('x') });
    expect(await storage.exists('inside.jpg')).toBe(true);
  });
});

describe('ImageService.getDefaultImage', () => {
  it('returns the fallback path', () => {
    expect(ImageService.getDefaultImage()).toBe('/images/default_scene.webp');
  });
});
