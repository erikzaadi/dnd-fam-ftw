import os from 'os';
import path from 'path';
import fs from 'fs';
import type { Server } from 'http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb, initializeDatabase } from '../persistence/database.js';
import { operationRepository } from '../repositories/operationRepository.js';
import { turnHistoryRepository } from '../repositories/turnHistoryRepository.js';
import { resetMcpRateLimits } from './auth.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { ImageService } from '../services/imageService.js';
import * as admission from './admission.js';
import { setTraitWaitMsForTests } from './playTools.js';
import { createPilot, insertSession, makeCallTool, setMcpTestEnv, startMcpServer } from './testHarness.js';

vi.mock('../services/heroAppearanceService.js', () => ({ ensureHeroAppearance: (hero: unknown) => hero }));
vi.mock('../services/sessionPreviewService.js', () => ({ triggerPreviewRegen: vi.fn() }));
vi.mock('../services/statSuggestionService.js', async importOriginal => ({
  ...await importOriginal<typeof import('../services/statSuggestionService.js')>(),
  previewFreeAction: async () => ({ stat: 'mischief', interpretedAction: 'Distract the troll with a silly dance' }),
}));

const DB_PATH = path.join(os.tmpdir(), `dnd-mcp-hero-test-${Date.now()}.sqlite`);

let server: Server;
let callTool: ReturnType<typeof makeCallTool>;
let pilotA: ReturnType<typeof createPilot>;
let pilotB: ReturnType<typeof createPilot>;
let seq = 0;

const OFFER = {
  level: 3,
  options: [
    { name: 'Loud Lute', description: 'Songs that sting.', level: 3, effect: { kind: 'school_damage', school: 'fire', bonus: 1 } },
    { name: 'Patch Up', description: 'Tends scrapes.', level: 3, support: true, effect: { kind: 'support', support: 'heal', target: 'ally', amount: 1 } },
  ],
};

// A hero at level 3 with one earlier trait and, unless told otherwise, a trait offer waiting.
const newSession = (format: 'long_lived' | 'one_evening' = 'long_lived', offer: object | null = OFFER) => {
  const id = `hero-${++seq}`;
  const heroId = insertSession(id, pilotA.namespaceId, `Troll Bridge ${seq}`);
  getDb().prepare('UPDATE sessions SET adventure_format = ? WHERE id = ?').run(format, id);
  getDb().prepare('UPDATE characters SET level = 3, xp = 120, traits = ?, trait_offer = ? WHERE id = ?').run(
    JSON.stringify([{ name: 'Quick Feet', description: 'First to dash.', level: 1, effect: { kind: 'story_perk' } }]),
    offer ? JSON.stringify(offer) : null,
    heroId,
  );
  return { id, heroId };
};

type Hero = { level: number | null; xp: number | null; traits: { name: string; description: string; support: boolean }[] | null; traitOffer: { level: number; options: { name: string }[] } | null };
type Response = Awaited<ReturnType<typeof callTool>>;
const structured = <T>(response: Response): T => response.body?.result?.structuredContent as T;
const isError = (response: Response) => response.body?.result?.isError === true;
const text = (response: Response) => response.body?.result?.content?.[0]?.text ?? '';
const readHero = async (id: string) => structured<{ party: Hero[] }>(await callTool(pilotA.secret, 'get_adventure', { adventureId: id })).party[0];
const pick = (id: string, heroId: string, traitName = 'Patch Up', extra: Record<string, unknown> = {}) =>
  callTool(pilotA.secret, 'pick_trait', { adventureId: id, heroId, traitName, expectedRevision: 0, ...extra });

beforeAll(() => {
  setMcpTestEnv(DB_PATH);
  initializeDatabase();
  pilotA = createPilot('hero-a@example.com');
  pilotB = createPilot('hero-b@example.com');
  const started = startMcpServer();
  server = started.server;
  callTool = makeCallTool(started.baseUrl);
});

beforeEach(() => {
  resetMcpRateLimits();
  vi.restoreAllMocks();
});

afterAll(() => {
  server?.close();
  fs.rmSync(DB_PATH, { force: true });
});

describe('get_adventure hero progress', () => {
  it('shows level, XP, traits and a waiting offer in a long-lived adventure, without effect details', async () => {
    const { id } = newSession();
    const res = await callTool(pilotA.secret, 'get_adventure', { adventureId: id });
    const hero = structured<{ party: Hero[] }>(res).party[0];
    expect(hero).toMatchObject({
      level: 3,
      xp: 120,
      traits: [{ name: 'Quick Feet', description: 'First to dash.', support: false, whenItWorks: 'The DM brings this into the story.' }],
      traitOffer: { level: 3, options: [
        { name: 'Loud Lute', description: 'Songs that sting.', support: false, whenItWorks: 'Adds +1 damage when Pip hits with fire. Works on a successful roll.' },
        { name: 'Patch Up', description: 'Tends scrapes.', support: true, whenItWorks: 'Adds +1 healing when Pip heals a teammate. Works on a successful roll.' },
      ] },
    });
    expect(JSON.stringify([hero.traits, hero.traitOffer])).not.toMatch(/effect|school_damage|bonus/);
    expect(text(res)).toContain('Traits: Quick Feet (the DM brings this into the story).');
    expect(text(res)).toContain('Pip reached level 3 and can pick a trait: Loud Lute (Songs that sting. Adds +1 damage when Pip hits with fire. Works on a successful roll.); Patch Up (Tends scrapes. Adds +1 healing when Pip heals a teammate. Works on a successful roll.).');
  });

  it('shows no progress in a one-evening adventure', async () => {
    const { id } = newSession('one_evening');
    const res = await callTool(pilotA.secret, 'get_adventure', { adventureId: id });
    expect(structured<{ party: Hero[] }>(res).party[0]).toMatchObject({ level: null, xp: null, traits: null, traitOffer: null });
    expect(text(res)).not.toContain('pick a trait');
  });
});

describe('pick_trait', () => {
  it('stores the picked trait and clears the offer', async () => {
    const { id, heroId } = newSession();
    const res = await pick(id, heroId);
    expect(isError(res)).toBe(false);
    expect(structured(res)).toEqual({ heroId, trait: { name: 'Patch Up', description: 'Tends scrapes.', support: true, whenItWorks: 'Adds +1 healing when Pip heals a teammate. Works on a successful roll.' }, revision: 1 });
    const hero = await readHero(id);
    expect(hero.traits?.map(trait => trait.name)).toEqual(['Quick Feet', 'Patch Up']);
    expect(hero.traitOffer).toBeNull();
  });

  it('refuses outside long-lived adventures', async () => {
    const { id, heroId } = newSession('one_evening');
    expect(text(await pick(id, heroId))).toContain('not_long_lived');
  });

  it('refuses a trait that was not offered', async () => {
    const { id, heroId } = newSession();
    expect(text(await pick(id, heroId, 'Dragon Breath'))).toContain('trait_not_offered');
  });

  it('refuses when no offer is waiting', async () => {
    const { id, heroId } = newSession('long_lived', null);
    expect(text(await pick(id, heroId))).toContain('no_trait_offer');
  });

  it('refuses an unknown hero', async () => {
    const { id } = newSession();
    expect(text(await pick(id, 'nobody'))).toContain('not_found');
  });

  it('does not find another realm\'s adventure', async () => {
    const { id, heroId } = newSession();
    const res = await callTool(pilotB.secret, 'pick_trait', { adventureId: id, heroId, traitName: 'Patch Up', expectedRevision: 0 });
    expect(text(res)).toContain('Adventure not found');
    expect((await readHero(id)).traitOffer).not.toBeNull();
  });

  it('refuses while a turn is running', async () => {
    const { id, heroId } = newSession();
    operationRepository.accept({ sessionId: id, namespaceId: pilotA.namespaceId, kind: 'action', requestId: `busy-${id}`, payloadHash: 'h' });
    expect(text(await pick(id, heroId))).toContain('operation_in_progress');
    expect((await readHero(id)).traitOffer).not.toBeNull();
  });

  it('refuses a stale revision', async () => {
    const { id, heroId } = newSession();
    expect(isError(await pick(id, heroId, 'Patch Up', { expectedRevision: 5 }))).toBe(true);
    expect((await readHero(id)).traitOffer).not.toBeNull();
  });
});

describe('get_operation new traits', () => {
  type News = { revision: number; traitOffers: { heroId: string; heroName: string; level: number; options: { name: string }[] }[]; grantedTraits: object[] };
  const CLOSING = 'ask what they do next.';

  afterEach(() => {
    setTraitWaitMsForTests(null);
  });

  // A finished turn; with newLevel it leveled the hero up.
  const finishTurn = (id: string, heroId: string, newLevel?: number) => {
    const accepted = operationRepository.accept({ sessionId: id, namespaceId: pilotA.namespaceId, kind: 'action', requestId: `turn-${id}`, payloadHash: 'h' });
    if (accepted.type !== 'accepted') {
      throw new Error('operation not accepted');
    }
    const turnId = turnHistoryRepository.insertTurnResultSync(id, {
      narration: 'Pip feels stronger.', choices: [], imagePrompt: null, imageSuggested: false,
      ...(newLevel && { levelChanges: [{ characterId: heroId, characterName: 'Pip', newLevel, maxHpGain: 2 }] }),
    }, heroId, accepted.operation.id);
    operationRepository.completeSync(accepted.operation.id, turnId, 1);
    return () => callTool(pilotA.secret, 'get_operation', { adventureId: id, operationId: accepted.operation.id, waitSeconds: 0 });
  };
  const inOrder = (whole: string, ...parts: string[]) => {
    const positions = parts.map(part => whole.indexOf(part));
    expect(positions).not.toContain(-1);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  };

  it('asks for the pick after the cheer and before the closing line', async () => {
    const { id, heroId } = newSession();
    const res = await finishTurn(id, heroId, 3)();
    inOrder(text(res), 'Celebrate:', "After the cheer, read Pip's new trait options aloud: Loud Lute (Songs that sting. Adds +1 damage when Pip hits with fire. Works on a successful roll.); Patch Up (Tends scrapes. Adds +1 healing when Pip heals a teammate. Works on a successful roll.).", 'pick_trait', 'Present this to the player');
    expect(text(res).endsWith(CLOSING)).toBe(true);
    expect(structured<News>(res)).toMatchObject({
      traitOffers: [{ heroId, heroName: 'Pip', level: 3, options: [{ name: 'Loud Lute', support: false }, { name: 'Patch Up', support: true }] }],
      grantedTraits: [],
    });
    expect(JSON.stringify(structured<News>(res).traitOffers)).not.toContain('effect');
  });

  it('still names a waiting offer after a turn without a level-up', async () => {
    const { id, heroId } = newSession();
    const res = await finishTurn(id, heroId)();
    expect(text(res)).toContain("Read Pip's new trait options aloud");
    expect(text(res)).not.toContain('After the cheer');
  });

  it('waits for an offer that lands just after the turn', async () => {
    const { id, heroId } = newSession('long_lived', null);
    const read = finishTurn(id, heroId, 3);
    setTimeout(() => {
      getDb().prepare('UPDATE characters SET trait_offer = ? WHERE id = ?').run(JSON.stringify(OFFER), heroId);
    }, 200);
    const res = await read();
    expect(structured<News>(res).traitOffers).toHaveLength(1);
    expect(text(res)).toContain('After the cheer, read');
  });

  it('says the trait comes in a moment when none arrived in time', async () => {
    setTraitWaitMsForTests(50);
    const { id, heroId } = newSession('long_lived', null);
    const res = await finishTurn(id, heroId, 3)();
    inOrder(text(res), 'Celebrate:', 'Pip reached level 3 and will get a trait to pick in a moment. Call get_adventure before the next preview_action', 'Present this to the player');
    expect(structured<News>(res)).toMatchObject({ traitOffers: [], grantedTraits: [] });
  });

  it('names the signature trait earned at level 10, with nothing to pick and the current revision', async () => {
    const { id, heroId } = newSession('long_lived', null);
    const traits = [3, 6, 9].map(level => ({ name: `Trait ${level}`, description: 'Earned.', level }));
    getDb().prepare('UPDATE characters SET level = 10, traits = ? WHERE id = ?').run(JSON.stringify(traits), heroId);
    const read = finishTurn(id, heroId, 10);
    setTimeout(() => {
      getDb().prepare('UPDATE characters SET traits = ? WHERE id = ?').run(JSON.stringify([...traits, { name: 'Endless Picnic', description: 'Feeds a town.', level: 10, effect: { kind: 'support', support: 'heal', target: 'team', amount: 4 } }]), heroId);
      sessionRepository.bumpRevision(id);
    }, 200);
    const res = await read();
    inOrder(text(res), 'Celebrate:', 'After the cheer, tell the player that Pip earned the signature trait Endless Picnic: Feeds a town. Adds +4 healing for each teammate Pip heals. Works on a successful roll.', 'Present this to the player');
    expect(text(res)).not.toContain('pick_trait');
    expect(structured<News>(res)).toMatchObject({
      revision: sessionRepository.getRevision(id),
      traitOffers: [],
      grantedTraits: [{ heroId, heroName: 'Pip', name: 'Endless Picnic', description: 'Feeds a town.', whenItWorks: 'Adds +4 healing for each teammate Pip heals. Works on a successful roll.' }],
    });
  });

  it('says nothing about traits in one-evening adventures', async () => {
    const { id, heroId } = newSession('one_evening');
    const res = await finishTurn(id, heroId)();
    expect(structured<News>(res)).toMatchObject({ traitOffers: [], grantedTraits: [] });
    expect(text(res)).not.toContain('trait options');
  });
});

describe('preview_action with a trait offer waiting', () => {
  it('names the offer on the first preview only', async () => {
    const { id } = newSession();
    const preview = () => callTool(pilotA.secret, 'preview_action', { adventureId: id, expectedRevision: 0, action: 'I dance for the troll' });
    const first = await preview();
    expect(isError(first)).toBe(false);
    expect(text(first)).toContain('Pip reached level 3 and can pick a trait: Loud Lute');
    const second = await preview();
    expect(isError(second)).toBe(false);
    expect(text(second)).not.toContain('can pick a trait');
  });
});

describe('add_hero', () => {
  const add = (id: string, extra: Record<string, unknown> = {}, secret = pilotA.secret) =>
    callTool(secret, 'add_hero', { adventureId: id, expectedRevision: 0, name: 'Bram', class: 'Knight', species: 'Dwarf', quirk: 'Snores', ...extra });
  type Added = { hero: { id: string; name: string; class: string; level: number | null; hp: number; maxHp: number; stats: { might: number; magic: number; mischief: number } }; revision: number; painting: boolean };

  it('adds a hero at level 1 with stats and hit points from the class, for free with pictures off', async () => {
    const { id } = newSession();
    const admit = vi.spyOn(admission, 'admitPaidCall');
    const res = await add(id);
    expect(isError(res)).toBe(false);
    const added = structured<Added>(res);
    expect(added).toMatchObject({ revision: 1, painting: false, hero: { name: 'Bram', class: 'Knight', level: 1, hp: 12, maxHp: 12, stats: { might: 4, magic: 2, mischief: 1 } } });
    const party = (await sessionRepository.getSession(id))!.party;
    expect(party.map(hero => hero.name)).toEqual(['Pip', 'Bram']);
    expect(party[1]).toMatchObject({ level: 1, xp: 0, quirk: 'Snores' });
    expect(party[1].avatarUrl).toContain('avatar_initials');
    expect(admit).not.toHaveBeenCalled();
  });

  it('refuses a full party, a running turn, a stale revision and another realm\'s adventure', async () => {
    const { id } = newSession();
    for (let i = 0; i < 4; i++) {
      expect(isError(await add(id, { name: `Extra ${i}`, expectedRevision: i }))).toBe(false);
    }
    expect(text(await add(id, { expectedRevision: 4 }))).toContain('(party_full)');

    const busy = newSession();
    operationRepository.accept({ sessionId: busy.id, namespaceId: pilotA.namespaceId, kind: 'action', requestId: `busy-add-${busy.id}`, payloadHash: 'h' });
    expect(text(await add(busy.id))).toContain('operation_in_progress');

    const stale = newSession();
    expect(text(await add(stale.id, { expectedRevision: 3 }))).toContain('stale_revision');
    expect(text(await add(stale.id, {}, pilotB.secret))).toContain('Adventure not found');
    expect((await sessionRepository.getSession(stale.id))!.party).toHaveLength(1);
  });

  it('counts one picture call with automatic pictures, and writes nothing without picture budget', async () => {
    const { id } = newSession();
    getDb().prepare("UPDATE sessions SET image_policy = 'automatic' WHERE id = ?").run(id);
    const admit = vi.spyOn(admission, 'admitPaidCall');
    const paint = vi.spyOn(ImageService, 'generateAvatar').mockResolvedValue({ url: '/bram', prompt: '', storageKey: '', storageProvider: 'local' });
    admit.mockReturnValueOnce({ ok: false, code: 'picture_limit', message: 'No pictures left' });
    expect(text(await add(id))).toContain('picture_limit');
    expect((await sessionRepository.getSession(id))!.party).toHaveLength(1);
    expect(sessionRepository.getRevision(id)).toBe(0);
    expect(paint).not.toHaveBeenCalled();

    admit.mockClear();
    expect(structured<Added>(await add(id))).toMatchObject({ revision: 1, painting: true });
    expect(admit).toHaveBeenCalledOnce();
    expect(admit).toHaveBeenCalledWith(expect.anything(), expect.any(Number), 'assistant_image');
    await vi.waitFor(() => expect(paint).toHaveBeenCalledOnce());
  });

  it('can add an AI hero with a role, and keeps aiRole for AI heroes only', async () => {
    const { id } = newSession();
    expect(text(await add(id, { aiRole: 'healer' }))).toContain('(invalid_request)');
    expect(structured<{ hero: { playedBy: string; aiRole: string } }>(await add(id, { playedBy: 'ai', aiRole: 'healer' })).hero).toMatchObject({ playedBy: 'ai', aiRole: 'healer' });
  });
});

describe('remove_hero', () => {
  type Removed = { removedHeroId: string; activeHeroId: string | null; revision: number };
  const remove = (id: string, heroId: string, expectedRevision: number, secret = pilotA.secret) =>
    callTool(secret, 'remove_hero', { adventureId: id, heroId, expectedRevision });
  // Pip (active) and Bram, at revision 1.
  const twoHeroes = async () => {
    const { id, heroId } = newSession();
    const res = await callTool(pilotA.secret, 'add_hero', { adventureId: id, expectedRevision: 0, name: 'Bram', class: 'Knight', species: 'Dwarf' });
    const bramId = structured<{ hero: { id: string } }>(res).hero.id;
    return { id, pipId: heroId, bramId };
  };

  it('removes a hero, and the active hero hands the turn on', async () => {
    const { id, pipId, bramId } = await twoHeroes();
    const res = await remove(id, pipId, 1);
    expect(isError(res)).toBe(false);
    expect(structured<Removed>(res)).toEqual({ removedHeroId: pipId, activeHeroId: bramId, revision: 2 });
    expect(text(res)).toContain('Bram is up next');
    const session = (await sessionRepository.getSession(id))!;
    expect(session.party.map(hero => hero.name)).toEqual(['Bram']);
    expect(session.activeCharacterId).toBe(bramId);
  });

  it('removes a hero who is not up without moving the turn', async () => {
    const { id, pipId, bramId } = await twoHeroes();
    expect(structured<Removed>(await remove(id, bramId, 1))).toEqual({ removedHeroId: bramId, activeHeroId: pipId, revision: 2 });
  });

  it('refuses the last family hero, a running turn, a stale revision, an unknown hero and another realm\'s adventure', async () => {
    const { id, heroId } = newSession();
    expect(text(await remove(id, heroId, 0))).toContain('(last_hero)');
    const ai = await callTool(pilotA.secret, 'add_hero', { adventureId: id, expectedRevision: 0, name: 'Zara', class: 'Cleric', species: 'Elf', playedBy: 'ai' });
    expect(isError(ai)).toBe(false);
    expect(text(await remove(id, heroId, 1))).toContain('(needs_family_hero)');
    expect((await sessionRepository.getSession(id))!.party).toHaveLength(2);

    const crowd = await twoHeroes();
    expect(text(await remove(crowd.id, crowd.bramId, 0))).toContain('stale_revision');
    expect(text(await remove(crowd.id, 'nobody', 1))).toContain('Hero not found');
    expect(text(await remove(crowd.id, crowd.bramId, 1, pilotB.secret))).toContain('Adventure not found');
    operationRepository.accept({ sessionId: crowd.id, namespaceId: pilotA.namespaceId, kind: 'action', requestId: `busy-remove-${crowd.id}`, payloadHash: 'h' });
    expect(text(await remove(crowd.id, crowd.bramId, 1))).toContain('operation_in_progress');
    expect((await sessionRepository.getSession(crowd.id))!.party).toHaveLength(2);
  });
});
