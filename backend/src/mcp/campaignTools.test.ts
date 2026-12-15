import os from 'os';
import path from 'path';
import fs from 'fs';
import type { Server } from 'http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initializeDatabase } from '../persistence/database.js';
import { StorySummaryService } from '../services/storySummaryService.js';
import { admitPaidCall } from './admission.js';
import { resetMcpRateLimits } from './auth.js';
import { clearPreviewDedupForTests } from './previewDedup.js';
import { createPilot, makeCallTool, setMcpTestEnv, startMcpServer } from './testHarness.js';

vi.mock('./admission.js', async importOriginal => {
  const actual = await importOriginal<typeof import('./admission.js')>();
  return { ...actual, admitPaidCall: vi.fn(actual.admitPaidCall) };
});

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
  vi.restoreAllMocks();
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
