import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionState } from '../types.js';
import { generateAndCommitInitialTurn } from './initialTurnService.js';
import { runInstantStartBackground } from './instantStartService.js';
import { StorySummaryService } from './storySummaryService.js';

vi.mock('./initialTurnService.js', () => ({ generateAndCommitInitialTurn: vi.fn() }));
vi.mock('./sessionPreviewService.js', () => ({ refreshDmPrepImageBriefAndPreview: vi.fn(), triggerPreviewRegen: vi.fn() }));
vi.mock('./realmOriginStoryService.js', () => ({ RealmOriginStoryService: { generate: vi.fn(async () => undefined) } }));
vi.mock('../realtime/sessionEvents.js', () => ({
  broadcastInstantStartOriginReady: vi.fn(),
  broadcastInstantStartReady: vi.fn(),
  broadcastSessionChanged: vi.fn(),
  broadcastUpdate: vi.fn(),
}));

const session = { id: 's1', party: [], gameMode: 'balanced' } as unknown as SessionState;

const metricsLines = async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runInstantStartBackground('s1', session, 'ns', { displayName: 'Realm', worldDescription: 'A world' }, null);
  return log.mock.calls.map(call => String(call[0])).filter(line => line.startsWith('[Metrics] instant_start'));
};

describe('instant_start metrics line', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(StorySummaryService, 'generateOpeningBrief').mockResolvedValue(null);
    vi.spyOn(StorySummaryService, 'generateCampaignBrief').mockImplementation(async (...args) => {
      Object.assign(args[5]!.timings!, { briefMs: 120, compileMs: 30 });
      return 'brief';
    });
    vi.mocked(generateAndCommitInitialTurn).mockResolvedValue({
      turn: { id: 1 },
      state: { savingsMode: true },
    } as unknown as Awaited<ReturnType<typeof generateAndCommitInitialTurn>>);
  });

  it('is logged once with every step on success', async () => {
    const lines = await metricsLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/ session=s1 openingMs=none briefMs=120 compileMs=30 firstTurnMs=\d+ totalMs=\d+ brief=generated briefFailed=false turnFailed=false$/);
  });

  it('is logged once when the first turn fails', async () => {
    vi.mocked(generateAndCommitInitialTurn).mockRejectedValue(new Error('no narrator'));
    const lines = await metricsLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/ briefFailed=false turnFailed=true$/);
  });

  it('is logged once when the brief fails', async () => {
    vi.mocked(StorySummaryService.generateCampaignBrief).mockRejectedValue(new Error('no brief'));
    const lines = await metricsLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/ briefMs=none compileMs=none .* briefFailed=true turnFailed=false$/);
  });

  it('marks the full brief pending when turn 1 started from the opening brief', async () => {
    vi.mocked(StorySummaryService.generateOpeningBrief).mockResolvedValue('PREMISE: Bridges fall.');
    vi.mocked(StorySummaryService.generateCampaignBrief).mockReturnValue(new Promise(() => {}));
    const lines = await metricsLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/ openingMs=\d+ briefMs=pending compileMs=pending .* briefFailed=false turnFailed=false$/);
  });
});
