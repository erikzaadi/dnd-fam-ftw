import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetConfigForTests } from '../config/env.js';
import { runWithUsageContext } from '../lib/usageContext.js';
import { campaignTemplateRepository } from '../repositories/campaignTemplateRepository.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { accountService } from '../services/accountService.js';
import { StorySummaryService } from '../services/storySummaryService.js';
import { createUsageContext } from '../services/usageAttribution.js';
import { cleanupIntegrationEnvironment, setupIntegrationEnvironment, type IntegrationTestPaths } from '../tests/integration/testSessionFixtures.js';
import type { EncounterSeed } from '../types.js';
import { createGameRouter } from './gameRoutes.js';

// Starting an adventure from a campaign template (#159): POST /session/create with templateId.

vi.mock('../services/sessionPreviewService.js', () => ({
  refreshDmPrepImageBriefAndPreview: vi.fn(),
  triggerPreviewRegen: vi.fn(),
}));
vi.mock('../services/adventureObjectiveService.js', async importOriginal => ({
  ...await importOriginal<typeof import('../services/adventureObjectiveService.js')>(),
  ensureEveningObjective: vi.fn(async () => undefined),
  refreshChapterPayoff: vi.fn(async () => undefined),
}));
vi.mock('../services/sessionNameService.js', () => ({
  generateSessionDisplayName: vi.fn(async () => 'Bell Valley'),
}));

const PROSE = 'PREMISE: A grumpy dragon stole every bell in Tinkerdale.\n\nVILLAIN: Clangor, a lonely dragon.';
const SEEDS: EncounterSeed[] = [{
  name: 'Belfry Ambush',
  triggerHint: 'when the party climbs the bell tower',
  enemies: [{ name: 'Clangor', role: 'boss', avatarUrl: '/images/clangor.png' }],
  areas: [{ label: 'Bell Loft', tags: ['high'], imageUrl: '/images/loft.png' }],
}];

let paths: IntegrationTestPaths;
let server: Server;
let baseUrl: string;
let home: string;
let other: string;
let seedMedia: ReturnType<typeof vi.spyOn>;

beforeAll(async () => {
  paths = setupIntegrationEnvironment('template-start-routes');
  resetConfigForTests();
  const homeUser = accountService.createUser('template-start@example.com', 'Home');
  const otherUser = accountService.createUser('template-start-other@example.com', 'Other');
  home = homeUser.namespaceId;
  other = otherUser.namespaceId;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const realm = req.header('x-test-realm') === 'other' ? otherUser : homeUser;
    req.namespaceId = realm.namespaceId;
    runWithUsageContext(createUsageContext(realm.namespaceId, realm.userId), next);
  });
  app.use(createGameRouter());
  await new Promise<void>(resolve => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

beforeEach(() => {
  seedMedia?.mockRestore();
  seedMedia = vi.spyOn(StorySummaryService, 'generateSeedMedia').mockImplementation(async seeds => seeds);
});

afterAll(() => {
  server.close();
  cleanupIntegrationEnvironment(paths);
  resetConfigForTests();
});

const createFrom = async (body: Record<string, unknown>, realm = 'home') => {
  const res = await fetch(`${baseUrl}/session/create`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-realm': realm },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() as Record<string, unknown> };
};

const saveTemplate = () => {
  const result = campaignTemplateRepository.create(home, {
    name: 'Bells of Tinkerdale',
    description: 'A dragon took the bells.',
    worldDescription: 'A village of bells',
    difficulty: 'hard',
    gameMode: 'fast',
    dmPrep: PROSE,
    dmPrepEncounters: SEEDS,
  }, null);
  if (!result.ok) {
    throw new Error('template not saved');
  }
  return result.template;
};

describe('POST /session/create with templateId', () => {
  it('creates a long-lived adventure from the template as saved, reusing its seed pictures', async () => {
    const template = saveTemplate();
    const res = await createFrom({ templateId: template.id, adventureFormat: 'one_evening' });
    expect(res.status).toBe(200);
    const session = (await sessionRepository.getSession(res.body.id as string))!;
    expect(session.worldDescription).toBe('A village of bells');
    expect(session.difficulty).toBe('hard');
    expect(session.gameMode).toBe('fast');
    expect(session.dmPrep).toBe(PROSE);
    expect(session.dmPrepEncounters).toEqual(SEEDS);
    expect(session.adventure?.format).toBe('long_lived');
    expect(session.party).toEqual([]);
    // Every picture is already there, so none is painted again.
    expect(seedMedia).not.toHaveBeenCalled();
  });

  it('takes what the request changes, keeps pictures of seeds that kept their name, and leaves the template alone', async () => {
    const template = saveTemplate();
    const changedSeeds = [{ ...SEEDS[0], enemies: [{ name: 'Clangor', role: 'boss' }, { name: 'Bell Imp', role: 'minion' }] }];
    const dmPrep = `PREMISE: Bells, but quieter.\n\nENCOUNTER_SEEDS:\n${JSON.stringify(changedSeeds)}`;
    const res = await createFrom({ templateId: template.id, difficulty: 'easy', worldDescription: 'Quiet bells', dmPrep });
    expect(res.status).toBe(200);
    const session = (await sessionRepository.getSession(res.body.id as string))!;
    expect(session.difficulty).toBe('easy');
    expect(session.gameMode).toBe('fast');
    expect(session.worldDescription).toBe('Quiet bells');
    expect(session.dmPrep).toBe('PREMISE: Bells, but quieter.');
    expect(session.dmPrepEncounters?.[0].enemies).toEqual([
      { name: 'Clangor', role: 'boss', avatarUrl: '/images/clangor.png' },
      { name: 'Bell Imp', role: 'minion' },
    ]);
    expect(session.dmPrepEncounters?.[0].areas[0].imageUrl).toBe('/images/loft.png');
    const stored = campaignTemplateRepository.get(home, template.id)!;
    expect(stored.dmPrep).toBe(PROSE);
    expect(stored.dmPrepEncounters).toEqual(SEEDS);
    expect(stored.revision).toBe(0);
  });

  it('starts two independent adventures from one template', async () => {
    const template = saveTemplate();
    const first = await createFrom({ templateId: template.id });
    const second = await createFrom({ templateId: template.id });
    const firstSession = (await sessionRepository.getSession(first.body.id as string))!;
    await sessionRepository.patchSession(firstSession.id, { dmPrep: 'Changed in the first one.', dmPrepEncounters: [] });
    const secondSession = (await sessionRepository.getSession(second.body.id as string))!;
    expect(secondSession.dmPrep).toBe(PROSE);
    expect(secondSession.dmPrepEncounters).toEqual(SEEDS);
    expect(campaignTemplateRepository.get(home, template.id)!.dmPrepEncounters).toEqual(SEEDS);
  });

  it('an empty DM Prep sent with the template means the AI writes one', async () => {
    const template = saveTemplate();
    const brief = vi.spyOn(StorySummaryService, 'generateCampaignBrief').mockResolvedValue(null);
    const res = await createFrom({ templateId: template.id, dmPrep: '' });
    expect(res.status).toBe(200);
    const session = (await sessionRepository.getSession(res.body.id as string))!;
    expect(session.dmPrep ?? '').toBe('');
    expect(session.dmPrepEncounters ?? []).toEqual([]);
    expect(brief).toHaveBeenCalled();
    brief.mockRestore();
  });

  it('creates the template\'s ready party as new heroes at level 1 with full HP and nothing carried', async () => {
    const result = campaignTemplateRepository.create(home, {
      name: 'Bells with friends',
      description: '',
      worldDescription: null,
      difficulty: 'normal',
      gameMode: 'balanced',
      dmPrep: PROSE,
      dmPrepEncounters: null,
      party: [
        { name: 'Pip', class: 'Rogue', species: 'Halfling', quirk: 'Hums', stats: { might: 2, magic: 1, mischief: 4 }, avatarUrl: '/images/pip.png' },
        { name: 'Zara', class: 'Wizard', species: 'Elf', quirk: 'Reads', stats: { might: 1, magic: 5, mischief: 2 }, history: 'Lost a bell.' },
      ],
    }, null);
    if (!result.ok) {
      throw new Error('template not saved');
    }
    const first = await createFrom({ templateId: result.template.id });
    const second = await createFrom({ templateId: result.template.id });
    const session = (await sessionRepository.getSession(first.body.id as string))!;
    expect(session.party.map(hero => hero.name)).toEqual(['Pip', 'Zara']);
    expect(session.activeCharacterId).toBe(session.party[0].id);
    for (const hero of session.party) {
      expect(hero).toMatchObject({ level: 1, xp: 0, status: 'active', inventory: [] });
      expect(hero.hp).toBe(hero.max_hp);
      expect(hero.max_hp).toBeGreaterThan(0);
      expect(hero.traits ?? []).toEqual([]);
    }
    expect(session.party[0].avatarUrl).toBe('/images/pip.png');
    expect(session.party[1].avatarUrl).toBeTruthy();
    expect(session.party[1].history).toBe('Lost a bell.');
    const other = (await sessionRepository.getSession(second.body.id as string))!;
    expect(other.party.map(hero => hero.id)).not.toContain(session.party[0].id);
  });

  it('keeps which heroes of the ready party the AI plays, with their role (#376)', async () => {
    const result = campaignTemplateRepository.create(home, {
      name: 'Bells with a healer',
      description: '',
      worldDescription: null,
      difficulty: 'normal',
      gameMode: 'balanced',
      dmPrep: PROSE,
      dmPrepEncounters: null,
      party: [
        { name: 'Pip', class: 'Rogue', species: 'Halfling', quirk: 'Hums', stats: { might: 2, magic: 1, mischief: 4 } },
        { name: 'Tamsin', class: 'Cleric', species: 'Gnome', quirk: 'Brews tea', stats: { might: 1, magic: 4, mischief: 2 }, playedBy: 'ai', aiRole: 'healer' },
      ],
    }, null);
    if (!result.ok) {
      throw new Error('template not saved');
    }
    const created = await createFrom({ templateId: result.template.id });
    const session = (await sessionRepository.getSession(created.body.id as string))!;
    expect(session.party.map(hero => [hero.name, hero.playedBy, hero.aiRole])).toEqual([['Pip', undefined, undefined], ['Tamsin', 'ai', 'healer']]);
  });

  it('refuses a template of another realm, or one that is gone', async () => {
    const template = saveTemplate();
    const before = (await sessionRepository.listSessions(other)).length;
    expect(await createFrom({ templateId: template.id }, 'other')).toMatchObject({ status: 404, body: { error: 'template_not_found' } });
    expect((await sessionRepository.listSessions(other)).length).toBe(before);
    expect((await createFrom({ templateId: 'missing' })).status).toBe(404);
  });
});
