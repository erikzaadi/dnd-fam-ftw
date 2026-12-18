import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { cleanupIntegrationEnvironment, insertSessionState, makeTestSession, setupIntegrationEnvironment } from '../tests/integration/testSessionFixtures.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { editHero } from './heroEditService.js';
import { ImageService } from './imageService.js';

vi.mock('./heroAppearanceService.js', () => ({ ensureHeroAppearance: (hero: unknown) => hero }));
vi.mock('./sessionPreviewService.js', () => ({ triggerPreviewRegen: vi.fn() }));

const session = makeTestSession();
const hero = session.party[0];
const input = { session, heroId: hero.id, namespaceId: 'local', characterData: { ...hero, name: 'Pippa' } };
const read = async () => (await sessionRepository.getSession(session.id))!;
let paths: ReturnType<typeof setupIntegrationEnvironment>;
beforeAll(async () => {
  paths = setupIntegrationEnvironment('edit-hero');
  Object.assign(hero, { appearance: 'Red hat', level: 2, xp: 100, traits: [{ name: 'Brave', description: 'Stands tall' }] });
  await insertSessionState(session);
});
afterAll(() => cleanupIntegrationEnvironment(paths));

it('refuses stale saves and denied repaints without spending on a stale request or writing', async () => {
  const admitRepaint = vi.fn(() => ({ ok: false as const, code: 'picture_limit', message: 'No pictures left' }));
  const automatic = { ...input, session: { ...session, savingsMode: false }, admitRepaint };
  expect(editHero({ ...automatic, expectedRevision: 4 })).toMatchObject({ ok: false, body: { error: 'stale_revision' } });
  expect(admitRepaint).not.toHaveBeenCalled();
  expect(editHero(automatic)).toMatchObject({ ok: false, body: { error: 'picture_limit' } });
  expect(admitRepaint).toHaveBeenCalledOnce();
  expect((await read()).party[0].name).toBe('Pip');
  expect(sessionRepository.getRevision(session.id)).toBe(0);
});

it('keeps play state and clears the fixed look when editing with pictures off', async () => {
  const before = (await read()).party[0];
  const characterData = { ...hero, species: 'Elf', level: 9, xp: 999, hp: 0, traits: [], inventory: [{ name: 'Fake' }], status: 'downed' };
  const result = editHero({ ...input, session: await read(), characterData });
  expect(result).toMatchObject({ ok: true, repainting: false, hero: { avatarUrl: ImageService.generateInitialsSvg(hero.name, session.id) } });
  const saved = (await read()).party[0];
  expect(saved.appearance).toBeUndefined();
  expect(saved).toMatchObject({ species: 'Elf', level: before.level, xp: before.xp, hp: 8, status: 'active', inventory: [], traits: before.traits });
});

it('starts an automatic portrait after saving', async () => {
  const paint = vi.spyOn(ImageService, 'generateAvatar').mockResolvedValue({ url: '/pip', prompt: '', storageKey: '', storageProvider: 'local' });
  expect(editHero({ ...input, session: { ...await read(), savingsMode: false } })).toMatchObject({ ok: true, repainting: true });
  await vi.waitFor(() => expect(paint).toHaveBeenCalledOnce());
});
