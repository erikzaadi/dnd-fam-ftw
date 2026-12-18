import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetConfigForTests } from '../config/env.js';
import { runWithUsageContext } from '../lib/usageContext.js';
import { getDb } from '../persistence/database.js';
import { campaignTemplateRepository, MAX_TEMPLATES_PER_REALM } from '../repositories/campaignTemplateRepository.js';
import { accountService } from '../services/accountService.js';
import { createUsageContext } from '../services/usageAttribution.js';
import { cleanupIntegrationEnvironment, insertSessionState, makeTestSession, setupIntegrationEnvironment, type IntegrationTestPaths } from '../tests/integration/testSessionFixtures.js';
import type { CampaignTemplate, CampaignTemplateListResponse } from '../types.js';
import { createCampaignTemplateRouter } from './campaignTemplateRoutes.js';

let paths: IntegrationTestPaths;
let server: Server;
let baseUrl: string;
let home: { userId: string; namespaceId: string };
let other: { userId: string; namespaceId: string };

const SEEDS_TEXT = (enemy: string) => `VILLAIN: Clangor, the bell that rings backwards

ENCOUNTER_SEEDS:
${JSON.stringify([{ name: 'Belfry Ambush', triggerHint: 'in the tower', enemies: [{ name: enemy, role: 'boss', avatarUrl: 'https://evil.example/x.png' }], areas: [] }])}`;

beforeAll(async () => {
  paths = setupIntegrationEnvironment('campaign-templates');
  resetConfigForTests();
  home = accountService.createUser('templates-home@example.com', 'Home');
  other = accountService.createUser('templates-other@example.com', 'Other');
  const app = express();
  app.use(express.json({ limit: '200kb' }));
  app.use((req, _res, next) => {
    const realm = req.get('x-test-realm') === 'other' ? other : home;
    req.namespaceId = realm.namespaceId;
    runWithUsageContext(createUsageContext(realm.namespaceId, realm.userId), next);
  });
  app.use(createCampaignTemplateRouter());
  await new Promise<void>(resolve => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  cleanupIntegrationEnvironment(paths);
  resetConfigForTests();
});

const call = (method: string, path: string, body?: unknown, realm: 'home' | 'other' = 'home') => fetch(`${baseUrl}${path}`, {
  method,
  headers: { 'content-type': 'application/json', 'x-test-realm': realm },
  body: body === undefined ? undefined : JSON.stringify(body),
});

const create = async (body: Record<string, unknown> = {}) => {
  const res = await call('POST', '/campaign-templates', { name: 'The Backwards Bell', dmPrep: SEEDS_TEXT('Clangor'), ...body });
  expect(res.status).toBe(201);
  return await res.json() as CampaignTemplate;
};

describe('campaign template routes', () => {
  it('creates, reads, lists, updates and deletes inside the realm', async () => {
    const created = await create({ description: 'A bell that rings backwards', difficulty: 'hard', gameMode: 'cinematic', worldDescription: 'A foggy town' });
    expect(created).toMatchObject({
      name: 'The Backwards Bell',
      description: 'A bell that rings backwards',
      difficulty: 'hard',
      gameMode: 'cinematic',
      worldDescription: 'A foggy town',
      encounterCount: 1,
      hasParty: false,
      revision: 0,
    });
    // Seeds are split off and joined back without pictures.
    expect(created.dmPrep).toContain('VILLAIN: Clangor');
    expect(created.dmPrep).toContain('ENCOUNTER_SEEDS:');
    expect(created.dmPrep).not.toContain('evil.example');

    const list = await (await call('GET', '/campaign-templates')).json() as CampaignTemplateListResponse;
    expect(list.limit).toBe(MAX_TEMPLATES_PER_REALM);
    expect(list.templates.map(template => template.id)).toContain(created.id);
    expect(list.templates[0]).not.toHaveProperty('dmPrep');

    const read = await call('GET', `/campaign-templates/${created.id}`);
    expect(await read.json()).toEqual(created);

    const patched = await call('PATCH', `/campaign-templates/${created.id}`, { expectedRevision: 0, name: 'The Bell, Again', difficulty: 'easy' });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({ name: 'The Bell, Again', difficulty: 'easy', gameMode: 'cinematic', revision: 1, encounterCount: 1 });

    expect((await call('DELETE', `/campaign-templates/${created.id}`)).status).toBe(200);
    expect((await call('GET', `/campaign-templates/${created.id}`)).status).toBe(404);
  });

  it('answers 404 for a template in another realm', async () => {
    const created = await create();
    const list = await (await call('GET', '/campaign-templates', undefined, 'other')).json() as CampaignTemplateListResponse;
    expect(list.templates.map(template => template.id)).not.toContain(created.id);
    expect((await call('GET', `/campaign-templates/${created.id}`, undefined, 'other')).status).toBe(404);
    expect((await call('PATCH', `/campaign-templates/${created.id}`, { expectedRevision: 0, name: 'Stolen' }, 'other')).status).toBe(404);
    expect((await call('DELETE', `/campaign-templates/${created.id}`, undefined, 'other')).status).toBe(404);
    expect(campaignTemplateRepository.get(home.namespaceId, created.id)?.name).toBe('The Backwards Bell');
  });

  it('refuses a stale revision, so two editors do not overwrite each other', async () => {
    const created = await create();
    expect((await call('PATCH', `/campaign-templates/${created.id}`, { expectedRevision: 0, name: 'First' })).status).toBe(200);
    const stale = await call('PATCH', `/campaign-templates/${created.id}`, { expectedRevision: 0, name: 'Second' });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: 'stale_revision', currentRevision: 1 });
    expect(campaignTemplateRepository.get(home.namespaceId, created.id)?.name).toBe('First');
  });

  it('keeps seed pictures when a seed keeps its name, and drops seeds a save leaves out', async () => {
    const created = await create();
    getDb().prepare('UPDATE campaign_templates SET dm_prep_encounters = ? WHERE id = ?').run(JSON.stringify([
      { name: 'Belfry Ambush', triggerHint: 'in the tower', enemies: [{ name: 'Clangor', role: 'boss', avatarUrl: '/img/clangor.png' }], areas: [] },
    ]), created.id);

    const edited = await call('PATCH', `/campaign-templates/${created.id}`, { expectedRevision: 0, dmPrep: SEEDS_TEXT('Clangor') });
    expect(edited.status).toBe(200);
    expect(campaignTemplateRepository.get(home.namespaceId, created.id)?.dmPrepEncounters[0].enemies[0].avatarUrl).toBe('/img/clangor.png');

    const prose = await call('PATCH', `/campaign-templates/${created.id}`, { expectedRevision: 1, dmPrep: 'VILLAIN: Only prose now' });
    expect(await prose.json()).toMatchObject({ encounterCount: 0, dmPrep: 'VILLAIN: Only prose now' });
  });

  it('validates names and refuses an empty DM Prep', async () => {
    expect((await call('POST', '/campaign-templates', { name: '   ', dmPrep: 'VILLAIN: x' })).status).toBe(400);
    expect((await call('POST', '/campaign-templates', { name: 'x'.repeat(81), dmPrep: 'VILLAIN: x' })).status).toBe(400);
    const empty = await call('POST', '/campaign-templates', { name: 'Nothing', dmPrep: '  ' });
    expect(empty.status).toBe(400);
    expect(await empty.json()).toMatchObject({ error: 'dm_prep_required' });
    expect((await call('PATCH', '/campaign-templates/x', { name: 'No revision' })).status).toBe(400);
  });

  it('saves an adventure\'s campaign without its story so far, finished or not', async () => {
    await insertSessionState(makeTestSession({
      id: 'save-source',
      party: [],
      displayName: 'The Bell Tower',
      worldDescription: 'A foggy town',
      difficulty: 'hard',
      gameMode: 'fast',
      dmPrep: 'VILLAIN: Clangor, the bell that rings backwards',
      storySummary: 'The heroes already beat Clangor in the belfry.',
      turn: 40,
      gameOver: true,
    }));
    getDb().prepare('UPDATE sessions SET namespace_id = ?, dm_prep_encounters = ? WHERE id = ?').run(home.namespaceId, JSON.stringify([
      { name: 'Belfry Ambush', triggerHint: 'in the tower', enemies: [{ name: 'Clangor', role: 'boss', avatarUrl: '/img/clangor.png' }], areas: [] },
    ]), 'save-source');

    const res = await call('POST', '/session/save-source/save-template', {});
    expect(res.status).toBe(201);
    const saved = await res.json() as CampaignTemplate;
    expect(saved).toMatchObject({ name: 'The Bell Tower', worldDescription: 'A foggy town', difficulty: 'hard', gameMode: 'fast', encounterCount: 1, hasParty: false });
    expect(saved.dmPrep).toContain('VILLAIN: Clangor');
    expect(saved.dmPrep).not.toContain('already beat');
    // The template reuses the adventure's seed pictures.
    expect(campaignTemplateRepository.get(home.namespaceId, saved.id)?.dmPrepEncounters[0].enemies[0].avatarUrl).toBe('/img/clangor.png');

    const named = await call('POST', '/session/save-source/save-template', { name: 'Bells, again', description: 'Replay night' });
    expect(await named.json()).toMatchObject({ name: 'Bells, again', description: 'Replay night' });

    expect((await call('POST', '/session/save-source/save-template', {}, 'other')).status).toBe(404);
  });

  it('saves the party only when asked, as who the heroes are', async () => {
    await insertSessionState(makeTestSession({ id: 'save-party', dmPrep: 'VILLAIN: Clangor' }));
    getDb().prepare('UPDATE sessions SET namespace_id = ? WHERE id = ?').run(home.namespaceId, 'save-party');

    const without = await call('POST', '/session/save-party/save-template', {});
    expect(await without.json()).toMatchObject({ hasParty: false, party: [] });

    const withParty = await call('POST', '/session/save-party/save-template', { includeParty: true });
    expect(withParty.status).toBe(201);
    const saved = await withParty.json() as CampaignTemplate;
    expect(saved.hasParty).toBe(true);
    expect(saved.party).toEqual([
      { name: 'Pip', class: 'Rogue', species: 'Halfling', quirk: 'Always hungry', stats: { might: 2, magic: 1, mischief: 4 } },
      { name: 'Zara', class: 'Wizard', species: 'Elf', quirk: 'Talks to books', stats: { might: 1, magic: 5, mischief: 2 } },
    ]);
    expect(campaignTemplateRepository.get(home.namespaceId, saved.id)?.party).toEqual(saved.party);
  });

  it('saves who plays each hero with the party (#376)', async () => {
    const base = makeTestSession({ id: 'save-ai-party', dmPrep: 'VILLAIN: Clangor' });
    await insertSessionState({ ...base, party: base.party.map((member, index) => ({ ...member, id: `${member.id}-ai-save`, ...(index === 1 ? { playedBy: 'ai' as const, aiRole: 'tank' as const } : {}) })), activeCharacterId: `${base.party[0].id}-ai-save` });
    getDb().prepare('UPDATE sessions SET namespace_id = ? WHERE id = ?').run(home.namespaceId, 'save-ai-party');

    const res = await call('POST', '/session/save-ai-party/save-template', { includeParty: true });
    expect(res.status).toBe(201);
    const saved = await res.json() as CampaignTemplate;
    expect(saved.party.map(member => [member.name, member.playedBy, member.aiRole])).toEqual([['Pip', undefined, undefined], ['Zara', 'ai', 'tank']]);
    expect(campaignTemplateRepository.get(home.namespaceId, saved.id)?.party).toEqual(saved.party);
  });

  it('changes who plays each hero of the ready party on an edit, and keeps a family hero (#376)', async () => {
    await insertSessionState(makeTestSession({ id: 'edit-players', dmPrep: 'VILLAIN: Clangor' }));
    getDb().prepare('UPDATE sessions SET namespace_id = ? WHERE id = ?').run(home.namespaceId, 'edit-players');
    const saved = await (await call('POST', '/session/edit-players/save-template', { includeParty: true })).json() as CampaignTemplate;

    const edited = await call('PATCH', `/campaign-templates/${saved.id}`, { expectedRevision: 0, partyPlayers: [{ playedBy: 'family' }, { playedBy: 'ai', aiRole: 'healer' }] });
    expect(edited.status).toBe(200);
    const after = await edited.json() as CampaignTemplate;
    expect(after.party.map(member => [member.name, member.playedBy, member.aiRole])).toEqual([['Pip', undefined, undefined], ['Zara', 'ai', 'healer']]);
    expect(after.party[1].stats).toEqual(saved.party[1].stats);

    // An AI hero with no role named gets the default one; a hero switched back to the family loses its role.
    const defaulted = await (await call('PATCH', `/campaign-templates/${saved.id}`, { expectedRevision: 1, partyPlayers: [{ playedBy: 'ai' }, { playedBy: 'family' }] })).json() as CampaignTemplate;
    expect(defaulted.party.map(member => [member.playedBy, member.aiRole])).toEqual([['ai', 'helper'], [undefined, undefined]]);

    const allAi = await call('PATCH', `/campaign-templates/${saved.id}`, { expectedRevision: 2, partyPlayers: [{ playedBy: 'ai' }, { playedBy: 'ai' }] });
    expect(allAi.status).toBe(409);
    expect(await allAi.json()).toMatchObject({ error: 'needs_family_hero' });

    const wrongSize = await call('PATCH', `/campaign-templates/${saved.id}`, { expectedRevision: 2, partyPlayers: [{ playedBy: 'family' }] });
    expect(wrongSize.status).toBe(400);
    expect(await wrongSize.json()).toMatchObject({ error: 'party_changed' });

    // An edit that names no players keeps the party as it is.
    const renamed = await (await call('PATCH', `/campaign-templates/${saved.id}`, { expectedRevision: 2, name: 'Renamed' })).json() as CampaignTemplate;
    expect(renamed.party).toEqual(defaulted.party);
  });

  it('refuses to save an adventure without DM Prep', async () => {
    await insertSessionState(makeTestSession({ id: 'save-empty', party: [], dmPrep: undefined }));
    getDb().prepare('UPDATE sessions SET namespace_id = ? WHERE id = ?').run(home.namespaceId, 'save-empty');
    const res = await call('POST', '/session/save-empty/save-template', {});
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'dm_prep_required' });
  });

  it('refuses a template past the realm limit', async () => {
    const realm = accountService.createUser('templates-full@example.com', 'Full');
    for (let index = campaignTemplateRepository.count(realm.namespaceId); index < MAX_TEMPLATES_PER_REALM; index++) {
      const result = campaignTemplateRepository.create(realm.namespaceId, { name: `T${index}`, description: '', worldDescription: null, difficulty: 'normal', gameMode: 'balanced', dmPrep: 'VILLAIN: x', dmPrepEncounters: null }, realm.userId);
      expect(result.ok).toBe(true);
    }
    const refused = campaignTemplateRepository.create(realm.namespaceId, { name: 'One too many', description: '', worldDescription: null, difficulty: 'normal', gameMode: 'balanced', dmPrep: 'VILLAIN: x', dmPrepEncounters: null }, realm.userId);
    expect(refused).toEqual({ ok: false, reason: 'limit_reached' });
    expect(campaignTemplateRepository.count(realm.namespaceId)).toBe(MAX_TEMPLATES_PER_REALM);
  });

  it('answers the limit over HTTP with a clear message', async () => {
    for (let index = campaignTemplateRepository.count(home.namespaceId); index < MAX_TEMPLATES_PER_REALM; index++) {
      campaignTemplateRepository.create(home.namespaceId, { name: `Filler ${index}`, description: '', worldDescription: null, difficulty: 'normal', gameMode: 'balanced', dmPrep: 'VILLAIN: x', dmPrepEncounters: null }, home.userId);
    }
    const res = await call('POST', '/campaign-templates', { name: 'Over', dmPrep: 'VILLAIN: x' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'template_limit_reached', limit: MAX_TEMPLATES_PER_REALM });
  });

  it('deletes the realm\'s templates with the realm', () => {
    const realm = accountService.createUser('templates-gone@example.com', 'Gone');
    const saved = campaignTemplateRepository.create(realm.namespaceId, { name: 'Doomed', description: '', worldDescription: null, difficulty: 'normal', gameMode: 'balanced', dmPrep: 'VILLAIN: x', dmPrepEncounters: null }, realm.userId);
    expect(saved.ok).toBe(true);
    expect(accountService.deleteUser('templates-gone@example.com')).toMatchObject({ ok: true, deletedNamespaceIds: [realm.namespaceId] });
    expect(campaignTemplateRepository.count(realm.namespaceId)).toBe(0);
  });
});
