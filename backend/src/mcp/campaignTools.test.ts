import os from 'os';
import path from 'path';
import fs from 'fs';
import type { Server } from 'http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb, initializeDatabase } from '../persistence/database.js';
import { campaignTemplateRepository } from '../repositories/campaignTemplateRepository.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { refreshChapterPayoff } from '../services/adventureObjectiveService.js';
import { refreshDmPrepImageBriefAndPreview } from '../services/sessionPreviewService.js';
import { StorySummaryService } from '../services/storySummaryService.js';
import { admitPaidCall } from './admission.js';
import { resetMcpRateLimits } from './auth.js';
import { clearPreviewDedupForTests } from './previewDedup.js';
import { createPilot, insertSession, makeCallTool, setMcpTestEnv, startMcpServer } from './testHarness.js';

vi.mock('./admission.js', async importOriginal => {
  const actual = await importOriginal<typeof import('./admission.js')>();
  return { ...actual, admitPaidCall: vi.fn(actual.admitPaidCall) };
});

vi.mock('../services/sessionPreviewService.js', async importOriginal => ({
  ...await importOriginal<typeof import('../services/sessionPreviewService.js')>(),
  refreshDmPrepImageBriefAndPreview: vi.fn(),
}));
vi.mock('../services/adventureObjectiveService.js', async importOriginal => ({
  ...await importOriginal<typeof import('../services/adventureObjectiveService.js')>(),
  refreshChapterPayoff: vi.fn(async () => undefined),
}));

const DB_PATH = path.join(os.tmpdir(), `dnd-mcp-campaign-test-${Date.now()}.sqlite`);

const SEED = { name: 'Belfry Ambush', triggerHint: 'when the party climbs the bell tower', enemies: [{ name: 'Clangor', role: 'boss' }], areas: [{ label: 'Bell Loft', tags: [] }] };
const DM_PREP = `PREMISE: The Tin King stole the bells.\nVILLAIN: The Tin King.\nLOCATIONS:\n- Rusted Belfry (level 3+): his hideout.\n\nENCOUNTER_SEEDS:\n${JSON.stringify([SEED, { name: 'Empty' }])}`;

let server: Server;
let callTool: ReturnType<typeof makeCallTool>;
let builder: ReturnType<typeof createPilot>;
let reader: ReturnType<typeof createPilot>;
let player: ReturnType<typeof createPilot>;

const structured = <T>(response: Awaited<ReturnType<typeof callTool>>): T => response.body?.result?.structuredContent as T;
const isError = (response: Awaited<ReturnType<typeof callTool>>) => response.body?.result?.isError === true;
const resultText = (response: Awaited<ReturnType<typeof callTool>>) => response.body?.result?.content?.[0]?.text ?? '';

beforeAll(() => {
  setMcpTestEnv(DB_PATH);
  initializeDatabase();
  builder = createPilot('campaign-builder@example.com', ['adventures:create']);
  reader = createPilot('campaign-reader@example.com', []);
  player = createPilot('campaign-player@example.com', ['adventures:play']);
  const started = startMcpServer();
  server = started.server;
  callTool = makeCallTool(started.baseUrl);
});

beforeEach(() => {
  resetMcpRateLimits();
  clearPreviewDedupForTests();
  vi.mocked(admitPaidCall).mockClear();
  vi.mocked(refreshDmPrepImageBriefAndPreview).mockClear();
  vi.mocked(refreshChapterPayoff).mockClear();
  vi.restoreAllMocks();
  vi.spyOn(StorySummaryService, 'generateSeedMedia').mockImplementation(async seeds => seeds);
});

afterAll(() => {
  server?.close();
  fs.rmSync(DB_PATH, { force: true });
});

describe('check_dm_prep', () => {
  it('checks DM Prep for a long-lived adventure with a read-only connection, for free', async () => {
    const response = await callTool(reader.secret, 'check_dm_prep', { dmPrep: DM_PREP });
    expect(isError(response)).toBe(false);
    const result = structured<{ sections: string[]; seeds: { name: string; stage: string | null }[]; skippedSeeds: { index: number; reason: string }[]; gates: unknown[]; warnings: string[] }>(response);
    expect(result.sections).toEqual(expect.arrayContaining(['PREMISE', 'VILLAIN', 'LOCATIONS']));
    expect(result.seeds).toEqual([expect.objectContaining({ name: 'Belfry Ambush', stage: null })]);
    expect(result.skippedSeeds).toEqual([expect.objectContaining({ index: 1, reason: 'no_enemy' })]);
    expect(result.gates).toEqual([{ name: 'Rusted Belfry', minLevel: 3 }]);
    // Long-lived: gates are not warned about as one-evening-only.
    expect(result.warnings.join(' ')).not.toMatch(/only matter in long-lived/);
    expect(resultText(response)).toMatch(/Belfry Ambush/);
    expect(admitPaidCall).not.toHaveBeenCalled();
  });
});

describe('draft_dm_prep', () => {
  it('is refused without adventures:create', async () => {
    const draft = vi.spyOn(StorySummaryService, 'draftCampaignBrief');
    for (const secret of [reader.secret, player.secret]) {
      const response = await callTool(secret, 'draft_dm_prep', { worldDescription: 'A town of bells', requestId: 'draft-refused-1' });
      expect(isError(response)).toBe(true);
      expect(resultText(response)).toMatch(/cannot start new adventures/);
    }
    expect(draft).not.toHaveBeenCalled();
    expect(admitPaidCall).not.toHaveBeenCalled();
  });

  it('drafts a long-lived brief around the player\'s answers as one paid call, storing nothing', async () => {
    const draft = vi.spyOn(StorySummaryService, 'draftCampaignBrief').mockResolvedValue({ brief: 'PREMISE: The Tin King stole the bells.\nVILLAIN: The Tin King.', seeds: [SEED] as never });
    const args = { worldDescription: 'A town of bells', difficulty: 'easy', pacing: 'fast', answers: { PREMISE: 'The Tin King stole the bells.' }, seeds: [SEED], requestId: 'draft-ok-0001' };
    const response = await callTool(builder.secret, 'draft_dm_prep', args);
    expect(isError(response)).toBe(false);
    const result = structured<{ brief: string; seeds: { name: string }[] | null; dmPrep: string; replayed: boolean }>(response);
    expect(result.seeds?.map(seed => seed.name)).toEqual(['Belfry Ambush']);
    expect(result.dmPrep).toMatch(/^PREMISE: The Tin King stole the bells\.\nVILLAIN: The Tin King\.\n\nENCOUNTER_SEEDS:\n/);
    expect(result.replayed).toBe(false);
    expect(resultText(response)).toMatch(/not for the table/);
    expect(draft).toHaveBeenCalledWith(expect.objectContaining({
      adventureFormat: 'long_lived',
      difficulty: 'easy',
      gameMode: 'fast',
      answers: { PREMISE: 'The Tin King stole the bells.' },
      seeds: [SEED],
    }));
    expect(admitPaidCall).toHaveBeenCalledTimes(1);

    // A retry after a lost response returns the same draft without paying again.
    const retried = await callTool(builder.secret, 'draft_dm_prep', args);
    expect(structured<{ replayed: boolean }>(retried).replayed).toBe(true);
    expect(draft).toHaveBeenCalledTimes(1);
    expect(admitPaidCall).toHaveBeenCalledTimes(1);

    const changed = await callTool(builder.secret, 'draft_dm_prep', { ...args, worldDescription: 'A town of drums' });
    expect(resultText(changed)).toMatch(/request_id_conflict/);
  });

  it('drafts only the parts asked for', async () => {
    const draft = vi.spyOn(StorySummaryService, 'draftCampaignBrief').mockResolvedValue({ brief: 'SECRETS: The bells can sing.', seeds: null });
    const response = await callTool(builder.secret, 'draft_dm_prep', { answers: { VILLAIN: 'The Tin King.' }, only: ['SECRETS'], requestId: 'draft-only-0001' });
    expect(structured<{ dmPrep: string; seeds: unknown }>(response)).toMatchObject({ dmPrep: 'SECRETS: The bells can sing.', seeds: null });
    expect(draft).toHaveBeenCalledWith(expect.objectContaining({ only: ['SECRETS'] }));
  });

  it('reports a failed draft and lets the same request try again', async () => {
    const draft = vi.spyOn(StorySummaryService, 'draftCampaignBrief').mockRejectedValueOnce(new Error('model down'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const failed = await callTool(builder.secret, 'draft_dm_prep', { worldDescription: 'A town of bells', requestId: 'draft-fail-0001' });
    expect(resultText(failed)).toMatch(/draft_failed/);
    draft.mockResolvedValueOnce({ brief: 'PREMISE: Bells.', seeds: null });
    const again = await callTool(builder.secret, 'draft_dm_prep', { worldDescription: 'A town of bells', requestId: 'draft-fail-0001' });
    expect(structured<{ dmPrep: string }>(again).dmPrep).toBe('PREMISE: Bells.');
  });

  it('refuses a difficulty the website does not offer', async () => {
    const response = await callTool(builder.secret, 'draft_dm_prep', { difficulty: 'nightmare', requestId: 'draft-enum-0001' });
    expect(response.body?.result?.isError ?? !!response.body?.error).toBe(true);
  });
});

describe('get_dm_prep and update_dm_prep', () => {
  let seq = 0;
  const STORED_SEED = { ...SEED, enemies: [{ name: 'Clangor', role: 'boss', avatarUrl: 'https://images.example.com/clangor.png' }] };
  // An adventure in the builder's realm, mid-chapter, with DM Prep, a stored seed that
  // already has a picture, and a public objective with progress.
  const insertAdventure = (namespaceId: string, options: { gameOver?: boolean } = {}): string => {
    seq += 1;
    const id = `mcp-dm-prep-${seq}`;
    insertSession(id, namespaceId, `Tin Valley ${seq}`, 'PREMISE: The Tin King stole the bells.');
    getDb().prepare('UPDATE sessions SET dm_prep_encounters = ?, adventure_status = ?, adventure_objective = ?, game_over = ? WHERE id = ?')
      .run(JSON.stringify([STORED_SEED]), 'active', 'Ring the great bell', options.gameOver ? 1 : 0, id);
    return id;
  };
  let editor: ReturnType<typeof createPilot>;
  beforeAll(() => {
    editor = createPilot('campaign-editor@example.com', ['adventures:play']);
  });

  it('reads DM Prep with its seeds and check, without pictures', async () => {
    const id = insertAdventure(editor.namespaceId);
    const response = await callTool(editor.secret, 'get_dm_prep', { adventureId: id });
    expect(isError(response)).toBe(false);
    const result = structured<{ dmPrep: string; seeds: { enemies: Record<string, unknown>[] }[]; check: { sections: string[]; seeds: { name: string }[] }; finished: boolean; revision: number }>(response);
    expect(result.dmPrep).toContain('PREMISE: The Tin King stole the bells.');
    expect(result.dmPrep).toContain('ENCOUNTER_SEEDS:');
    expect(result.seeds[0].enemies[0]).not.toHaveProperty('avatarUrl');
    expect(JSON.stringify(response.body)).not.toContain('images.example.com');
    expect(result.check.sections).toContain('PREMISE');
    expect(result.check.seeds.map(seed => seed.name)).toEqual(['Belfry Ambush']);
    expect(result.finished).toBe(false);
    expect(resultText(response)).toContain('not for the table');
  });

  it('treats adventures in another realm as missing', async () => {
    const id = insertAdventure(builder.namespaceId);
    const read = await callTool(editor.secret, 'get_dm_prep', { adventureId: id });
    expect(isError(read)).toBe(true);
    expect(resultText(read)).toContain('Adventure not found');
    const write = await callTool(editor.secret, 'update_dm_prep', { adventureId: id, expectedRevision: 0, dmPrep: 'PREMISE: Mine now.' });
    expect(isError(write)).toBe(true);
    expect(resultText(write)).toContain('Adventure not found');
    expect((await sessionRepository.getSession(id))?.dmPrep).toBe('PREMISE: The Tin King stole the bells.');
  });

  it('refuses an update without adventures:play', async () => {
    const id = insertAdventure(builder.namespaceId);
    const response = await callTool(builder.secret, 'update_dm_prep', { adventureId: id, expectedRevision: 0, dmPrep: 'PREMISE: Changed.' });
    expect(isError(response)).toBe(true);
    expect(resultText(response)).toContain('cannot change adventures');
    expect((await sessionRepository.getSession(id))?.dmPrep).toBe('PREMISE: The Tin King stole the bells.');
  });

  it('updates DM Prep mid-adventure, keeping the objective, progress and the stored seeds', async () => {
    const id = insertAdventure(editor.namespaceId);
    const before = await sessionRepository.getSession(id);
    const response = await callTool(editor.secret, 'update_dm_prep', { adventureId: id, expectedRevision: before?.revision ?? 0, dmPrep: 'PREMISE: The Tin King wants the bells to sing for him alone.' });
    expect(isError(response)).toBe(false);
    const result = structured<{ revision: number; seedCount: number; check: { seeds: { name: string }[] } }>(response);
    expect(result.revision).toBe((before?.revision ?? 0) + 1);
    expect(result.seedCount).toBe(1);
    expect(result.check.seeds.map(seed => seed.name)).toEqual(['Belfry Ambush']);
    const after = await sessionRepository.getSession(id);
    expect(after?.dmPrep).toBe('PREMISE: The Tin King wants the bells to sing for him alone.');
    expect(after?.dmPrepEncounters?.[0].enemies[0].avatarUrl).toBe('https://images.example.com/clangor.png');
    expect(after?.adventure?.objective).toBe(before?.adventure?.objective);
    expect(after?.adventure?.status).toBe('active');
    expect(after?.turn).toBe(before?.turn);
    expect(refreshDmPrepImageBriefAndPreview).toHaveBeenCalledWith(id, 'PREMISE: The Tin King wants the bells to sing for him alone.', editor.namespaceId);
    expect(refreshChapterPayoff).toHaveBeenCalledWith(id);
    expect(admitPaidCall).toHaveBeenCalledTimes(1);
  });

  it('replaces the seeds when the new text has a seed block, keeping pictures of enemies that stay', async () => {
    const id = insertAdventure(editor.namespaceId);
    const read = structured<{ dmPrep: string; revision: number }>(await callTool(editor.secret, 'get_dm_prep', { adventureId: id }));
    const extra = { name: 'Gear Gnomes', triggerHint: 'in the clock works', enemies: [{ name: 'Gear Gnome', role: 'minion' }], areas: [] };
    const dmPrep = `PREMISE: The Tin King stole the bells.\n\nENCOUNTER_SEEDS:\n${JSON.stringify([SEED, extra])}`;
    const response = await callTool(editor.secret, 'update_dm_prep', { adventureId: id, expectedRevision: read.revision, dmPrep });
    expect(structured<{ seedCount: number }>(response).seedCount).toBe(2);
    const after = await sessionRepository.getSession(id);
    expect(after?.dmPrep).toBe('PREMISE: The Tin King stole the bells.');
    expect(after?.dmPrepEncounters?.map(seed => seed.name)).toEqual(['Belfry Ambush', 'Gear Gnomes']);
    expect(after?.dmPrepEncounters?.[0].enemies[0].avatarUrl).toBe('https://images.example.com/clangor.png');
  });

  it('refuses a stale revision and changes nothing', async () => {
    const id = insertAdventure(editor.namespaceId);
    const revision = (await sessionRepository.getSession(id))?.revision ?? 0;
    const response = await callTool(editor.secret, 'update_dm_prep', { adventureId: id, expectedRevision: revision + 5, dmPrep: 'PREMISE: Too late.' });
    expect(isError(response)).toBe(true);
    expect(resultText(response)).toContain('stale_revision');
    expect((await sessionRepository.getSession(id))?.dmPrep).toBe('PREMISE: The Tin King stole the bells.');
    expect(refreshChapterPayoff).not.toHaveBeenCalled();
  });

  it('reads but refuses to change a finished adventure', async () => {
    const id = insertAdventure(editor.namespaceId, { gameOver: true });
    const read = await callTool(editor.secret, 'get_dm_prep', { adventureId: id });
    expect(structured<{ finished: boolean }>(read).finished).toBe(true);
    const response = await callTool(editor.secret, 'update_dm_prep', { adventureId: id, expectedRevision: structured<{ revision: number }>(read).revision, dmPrep: 'PREMISE: After the end.' });
    expect(isError(response)).toBe(true);
    expect(resultText(response)).toContain('adventure_completed');
    expect((await sessionRepository.getSession(id))?.dmPrep).toBe('PREMISE: The Tin King stole the bells.');
  });
});

describe('campaign templates over MCP', () => {
  const HERO = { name: 'Pip', class: 'Bard', species: 'Gnome', quirk: 'Hums', stats: { might: 1, magic: 2, mischief: 4 } };
  const saveTemplate = (namespaceId: string, name: string, party: typeof HERO[] = []) => {
    const result = campaignTemplateRepository.create(namespaceId, {
      name, description: 'The bells are gone.', worldDescription: 'Chimewick', difficulty: 'hard', gameMode: 'fast',
      dmPrep: 'PREMISE: The Tin King stole the bells.', dmPrepEncounters: [SEED] as never, party,
    }, null);
    if (!result.ok) {
      throw new Error('could not save the template');
    }
    return result.template;
  };

  it('lists only this realm\'s templates, with a ready party marked, for free', async () => {
    const lister = createPilot('template-lister@example.com', []);
    const other = createPilot('template-other@example.com', []);
    saveTemplate(lister.namespaceId, 'Silent Bells', [HERO]);
    saveTemplate(other.namespaceId, 'Not yours');
    const response = await callTool(lister.secret, 'list_campaign_templates', {});
    expect(isError(response)).toBe(false);
    const result = structured<{ templates: { name: string; description: string; encounterCount: number; hasParty: boolean; partySize: number }[]; limit: number }>(response);
    expect(result.templates).toEqual([expect.objectContaining({ name: 'Silent Bells', description: 'The bells are gone.', encounterCount: 1, hasParty: true, partySize: 1 })]);
    expect(result.limit).toBe(50);
    expect(resultText(response)).toContain('Comes with a ready party of 1.');
    expect(resultText(response)).not.toContain('Tin King');
    expect(admitPaidCall).not.toHaveBeenCalled();

    const empty = await callTool(other.secret, 'list_campaign_templates', {});
    expect(structured<{ templates: unknown[] }>(empty).templates).toHaveLength(1);
  });

  it('refuses templateId together with dmPrep, and a template from another realm, before creating anything', async () => {
    const starter = createPilot('template-starter@example.com', ['adventures:create']);
    const stranger = createPilot('template-stranger@example.com', ['adventures:create']);
    const template = saveTemplate(stranger.namespaceId, 'Elsewhere');
    const both = await callTool(starter.secret, 'create_adventure', { templateId: template.id, dmPrep: 'PREMISE: Mine.', requestId: 'template-both-0001' });
    expect(isError(both)).toBe(true);
    expect(resultText(both)).toContain('invalid_request');
    const foreign = await callTool(starter.secret, 'create_adventure', { templateId: template.id, requestId: 'template-foreign-0001' });
    expect(isError(foreign)).toBe(true);
    expect(resultText(foreign)).toContain('template_not_found');
    const neither = await callTool(starter.secret, 'create_adventure', { requestId: 'template-none-0001' });
    expect(isError(neither)).toBe(true);
    expect(resultText(neither)).toContain('premise');
    expect(sessionRepository.countSessionsInNamespace(starter.namespaceId)).toBe(0);
    expect(admitPaidCall).not.toHaveBeenCalled();
  });

  describe('save_campaign_template', () => {
    let saver: ReturnType<typeof createPilot>;
    let saveSeq = 0;
    const insertSaveable = (namespaceId: string, dmPrep: string | null = 'PREMISE: The Tin King stole the bells.') => {
      saveSeq += 1;
      const id = `mcp-save-${saveSeq}`;
      const heroId = insertSession(id, namespaceId, `Tin Valley ${saveSeq}`, dmPrep);
      getDb().prepare('UPDATE sessions SET dm_prep_encounters = ? WHERE id = ?').run(dmPrep ? JSON.stringify([SEED]) : null, id);
      getDb().prepare('UPDATE characters SET level = 4, xp = 300, traits = ? WHERE id = ?').run(JSON.stringify([{ name: 'Quick Feet', description: 'First to dash.', level: 1, effect: { kind: 'story_perk' } }]), heroId);
      return id;
    };
    const save = (secret: string, args: Record<string, unknown>) => callTool(secret, 'save_campaign_template', args);
    beforeAll(() => {
      saver = createPilot('template-saver@example.com', ['adventures:create']);
    });

    it('saves a template with and without the party, which list_campaign_templates then shows, for free', async () => {
      const id = insertSaveable(saver.namespaceId);
      const plain = await save(saver.secret, { adventureId: id });
      expect(isError(plain)).toBe(false);
      const withoutParty = structured<{ templateId: string; name: string; hasParty: boolean }>(plain);
      expect(withoutParty).toMatchObject({ name: expect.stringMatching(/^Tin Valley/), hasParty: false });
      const withParty = structured<{ templateId: string; name: string; hasParty: boolean }>(await save(saver.secret, { adventureId: id, name: 'Bells again', description: 'Replay night', includeParty: true }));
      expect(withParty).toMatchObject({ name: 'Bells again', hasParty: true });
      expect(resultText(await save(saver.secret, { adventureId: id, name: 'Third' }))).toContain('create_adventure');

      const listed = structured<{ templates: { id: string; name: string; hasParty: boolean; encounterCount: number }[] }>(await callTool(saver.secret, 'list_campaign_templates', {})).templates;
      expect(listed).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: withoutParty.templateId, hasParty: false, encounterCount: 1 }),
        expect.objectContaining({ id: withParty.templateId, name: 'Bells again', hasParty: true }),
      ]));

      // Heroes as they were made: never levels, XP, traits or items, and no turns.
      const stored = campaignTemplateRepository.get(saver.namespaceId, withParty.templateId)!;
      expect(stored.party).toEqual([expect.objectContaining({ name: 'Pip', class: 'Bard', species: 'Gnome' })]);
      expect(JSON.stringify(stored)).not.toMatch(/Quick Feet|"xp"|"level"|inventory|"turns"|storySummary/);
      expect(admitPaidCall).not.toHaveBeenCalled();
    });

    it('refuses an adventure without DM Prep, and the template limit, saving nothing', async () => {
      const bare = insertSaveable(saver.namespaceId, null);
      const noPrep = await save(saver.secret, { adventureId: bare });
      expect(isError(noPrep)).toBe(true);
      expect(resultText(noPrep)).toContain('(dm_prep_required)');

      const full = createPilot('template-full@example.com', ['adventures:create']);
      for (let i = 0; i < 50; i++) {
        saveTemplate(full.namespaceId, `Filler ${i}`);
      }
      const atLimit = await save(full.secret, { adventureId: insertSaveable(full.namespaceId) });
      expect(isError(atLimit)).toBe(true);
      expect(resultText(atLimit)).toContain('(template_limit_reached)');
      expect(campaignTemplateRepository.list(full.namespaceId)).toHaveLength(50);
    });

    it('refuses a connection without the create permission, and does not find another realm\'s adventure', async () => {
      const player = createPilot('template-player@example.com', ['adventures:play']);
      const own = insertSaveable(player.namespaceId);
      const noScope = await save(player.secret, { adventureId: own });
      expect(isError(noScope)).toBe(true);
      expect(resultText(noScope)).toContain('cannot save campaigns');
      const foreign = await save(saver.secret, { adventureId: own });
      expect(resultText(foreign)).toContain('Adventure not found');
      expect(campaignTemplateRepository.list(player.namespaceId)).toHaveLength(0);
    });
  });
});
