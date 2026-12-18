import os from 'os';
import path from 'path';
import fs from 'fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { initializeDatabase } from '../persistence/database.js';
import type { Character, ImagePolicy } from '../types.js';
import { ImageService } from './imageService.js';
import { setAdventureImagePolicy } from './adventureLifecycleCommands.js';
import { hasInitialsAvatar } from './heroPortraitBackfill.js';

const mocks = vi.hoisted(() => ({
  triggerPreviewRegen: vi.fn(),
  broadcastUpdate: vi.fn(),
  admitPaidWork: vi.fn((): { ok: true } | { ok: false; refusal: { error: 'limit_reached'; message: string } } => ({ ok: true })),
}));

vi.mock('./sessionPreviewService.js', () => ({ triggerPreviewRegen: mocks.triggerPreviewRegen }));
vi.mock('../realtime/sessionEvents.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../realtime/sessionEvents.js')>()),
  broadcastUpdate: mocks.broadcastUpdate,
}));
vi.mock('./paidWorkAdmission.js', async importOriginal => ({
  ...(await importOriginal<typeof import('./paidWorkAdmission.js')>()),
  admitPaidWork: mocks.admitPaidWork,
}));

const DB_PATH = path.join(os.tmpdir(), `dnd-portrait-backfill-test-${Date.now()}.sqlite`);
const IMAGE_DIR = path.join(os.tmpdir(), `dnd-portrait-backfill-files-${Date.now()}`);

let seq = 0;
const hero = (name: string, avatarUrl: string): Character => ({
  id: `hero-${++seq}`,
  name,
  class: 'Rogue',
  species: 'Gnome',
  quirk: 'Hums',
  hp: 10,
  max_hp: 10,
  status: 'active',
  avatarUrl,
  stats: { might: 1, magic: 1, mischief: 3 },
  inventory: [],
});

const newAdventure = async (imagePolicy: ImagePolicy, party: (sessionId: string) => Character[]) => {
  const created = await sessionRepository.createSession('A mossy keep', 'normal', imagePolicy !== 'automatic', 'local', 'balanced', undefined, 'Mossy Keep', `portraits-${++seq}`, 'one_evening', imagePolicy);
  sessionRepository.updateSessionSync(created.id, { ...created, party: party(created.id) });
  return (await sessionRepository.getSession(created.id))!;
};

const initialsHero = (name: string, sessionId: string) => hero(name, ImageService.generateInitialsSvg(name, sessionId));

beforeAll(() => {
  process.env.SQLITE_DB_PATH = DB_PATH;
  process.env.IMAGE_STORAGE_PROVIDER = 'local';
  process.env.LOCAL_IMAGE_STORAGE_PATH = IMAGE_DIR;
  initializeDatabase();
});

beforeEach(() => {
  vi.restoreAllMocks();
  mocks.triggerPreviewRegen.mockReset();
  mocks.broadcastUpdate.mockReset();
  mocks.admitPaidWork.mockReset();
  mocks.admitPaidWork.mockReturnValue({ ok: true });
});

afterAll(() => {
  fs.rmSync(DB_PATH, { force: true });
  fs.rmSync(IMAGE_DIR, { recursive: true, force: true });
});

const spyAvatars = () => vi.spyOn(ImageService, 'generateAvatar').mockImplementation(async char => ({
  url: `/images/avatar_${char.name}.webp`,
  prompt: `portrait of ${char.name}`,
  storageKey: `avatar_${char.name}.webp`,
  storageProvider: 'local',
}));

describe('turning pictures on', () => {
  it('paints portraits for heroes with initials when pictures go from off to automatic', async () => {
    const generateAvatar = spyAvatars();
    const session = await newAdventure('off', id => [initialsHero('Pip Quill', id), initialsHero('Bram', id)]);

    expect(setAdventureImagePolicy(session, 'automatic', undefined)).toMatchObject({ ok: true });

    await vi.waitFor(() => expect(mocks.triggerPreviewRegen).toHaveBeenCalledTimes(1));
    expect(generateAvatar).toHaveBeenCalledTimes(2);
    const party = (await sessionRepository.getSession(session.id))!.party;
    expect(party.map(h => h.avatarUrl).sort()).toEqual(['/images/avatar_Bram.webp', '/images/avatar_Pip Quill.webp']);
    expect(party.some(hasInitialsAvatar)).toBe(false);
    const imageReady = mocks.broadcastUpdate.mock.calls.filter(([, type]) => type === 'image_ready');
    expect(imageReady.map(([, , payload]) => payload)).toEqual(expect.arrayContaining(party.map(h => ({ target: 'character_avatar', characterId: h.id, imageUrl: h.avatarUrl }))));
  });

  it('starts nothing when pictures were already automatic', async () => {
    const generateAvatar = spyAvatars();
    const session = await newAdventure('automatic', id => [initialsHero('Pip Quill', id)]);

    expect(setAdventureImagePolicy(session, 'automatic', undefined)).toMatchObject({ ok: true });

    await new Promise(resolve => setTimeout(resolve, 20));
    expect(generateAvatar).not.toHaveBeenCalled();
    expect(mocks.triggerPreviewRegen).not.toHaveBeenCalled();
  });

  it('paints only the heroes with initials in a mixed party', async () => {
    const generateAvatar = spyAvatars();
    const painted = hero('Sable', '/images/avatar_sable_real.webp');
    const session = await newAdventure('off', id => [initialsHero('Pip Quill', id), painted]);

    setAdventureImagePolicy(session, 'automatic', undefined);

    await vi.waitFor(() => expect(mocks.triggerPreviewRegen).toHaveBeenCalledTimes(1));
    expect(generateAvatar).toHaveBeenCalledTimes(1);
    expect(generateAvatar.mock.calls[0][0]).toMatchObject({ name: 'Pip Quill' });
    const party = (await sessionRepository.getSession(session.id))!.party;
    expect(party.find(h => h.id === painted.id)?.avatarUrl).toBe('/images/avatar_sable_real.webp');
  });

  it('starts nothing when switching to on_demand', async () => {
    const generateAvatar = spyAvatars();
    const session = await newAdventure('off', id => [initialsHero('Pip Quill', id)]);

    setAdventureImagePolicy(session, 'on_demand', undefined);

    await new Promise(resolve => setTimeout(resolve, 20));
    expect(generateAvatar).not.toHaveBeenCalled();
  });

  it('changes the setting but paints nothing when the realm may not start paid work', async () => {
    const generateAvatar = spyAvatars();
    mocks.admitPaidWork.mockReturnValue({ ok: false, refusal: { error: 'limit_reached', message: 'Out of pictures' } });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const session = await newAdventure('off', id => [initialsHero('Pip Quill', id)]);

    expect(setAdventureImagePolicy(session, 'automatic', undefined)).toMatchObject({ ok: true });

    await new Promise(resolve => setTimeout(resolve, 20));
    expect(mocks.admitPaidWork).toHaveBeenCalledWith('portraits', expect.objectContaining({ namespaceId: 'local' }));
    expect(generateAvatar).not.toHaveBeenCalled();
    expect((await sessionRepository.getSession(session.id))!.imagePolicy).toBe('automatic');
  });
});
