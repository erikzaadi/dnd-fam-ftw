import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { SessionState } from '../types.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { compileDmPrepPremise } from './dmPrepCompilationService.js';
import { generateAndCommitInitialTurn } from './initialTurnService.js';
import { runInstantStartBackground } from './instantStartService.js';
import { triggerPreviewRegen } from './sessionPreviewService.js';
import { StorySummaryService } from './storySummaryService.js';

vi.mock('./dmPrepCompilationService.js', () => ({ compileDmPrepPremise: vi.fn() }));
vi.mock('./initialTurnService.js', () => ({ generateAndCommitInitialTurn: vi.fn() }));
vi.mock('./sessionPreviewService.js', () => ({ triggerPreviewRegen: vi.fn() }));
vi.mock('./realmOriginStoryService.js', () => ({ RealmOriginStoryService: { generate: vi.fn(async () => undefined) } }));
vi.mock('../realtime/sessionEvents.js', () => ({
  broadcastInstantStartOriginReady: vi.fn(),
  broadcastInstantStartReady: vi.fn(),
  broadcastSessionChanged: vi.fn(),
  broadcastUpdate: vi.fn(),
}));

const session = { id: 's1', party: [], gameMode: 'balanced' } as unknown as SessionState;
const start = () => runInstantStartBackground('s1', session, 'ns', { displayName: 'Realm', worldDescription: 'A world' }, null);

describe('quick start DM prep and preview', () => {
  let callSummarize: MockInstance;
  let imageBrief: MockInstance;
  let finishSeedMedia: () => void;
  // What was stored or started, in order.
  let events: string[];

  beforeEach(() => {
    vi.restoreAllMocks();
    events = [];
    for (const method of ['log', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation(() => {});
    }
    callSummarize = vi.spyOn(
      StorySummaryService as unknown as { callSummarize: () => Promise<string> },
      'callSummarize',
    ).mockResolvedValue('PREMISE: A dark forest.\nENCOUNTER_SEEDS:\n[]');
    // The opening-brief path has its own tests (instantStartOpening.test.ts): these cover
    // the full brief, which turn 1 waits for when there is no opening brief.
    vi.spyOn(StorySummaryService, 'generateOpeningBrief').mockResolvedValue(null);
    imageBrief = vi.spyOn(StorySummaryService, 'generateDmPrepImageBrief').mockResolvedValue('dark forest');
    vi.spyOn(StorySummaryService, 'generateSeedMedia').mockReturnValue(new Promise(resolve => {
      finishSeedMedia = () => resolve([]);
    }));
    vi.spyOn(sessionRepository, 'patchSession').mockImplementation(async (_id, fields) => {
      events.push(...Object.keys(fields));
    });
    vi.mocked(compileDmPrepPremise).mockReset().mockResolvedValue('compiled');
    vi.mocked(triggerPreviewRegen).mockReset().mockImplementation(() => {
      events.push('preview');
    });
    vi.mocked(generateAndCommitInitialTurn).mockReset().mockImplementation(async () => {
      events.push('turn 1');
      return { turn: { id: 1 }, state: { savingsMode: true } } as unknown as Awaited<ReturnType<typeof generateAndCommitInitialTurn>>;
    });
  });

  it('compiles and writes the image brief once, and starts the preview before the seed pictures finish', async () => {
    await start();
    await vi.waitFor(() => expect(triggerPreviewRegen).toHaveBeenCalled());
    expect(events).toEqual(['dmPrep', 'compiledDmPrep', 'turn 1', 'dmPrepImageBrief', 'preview']);

    finishSeedMedia();
    await vi.waitFor(() => expect(events.at(-1)).toBe('dmPrepEncounters'));
    expect(compileDmPrepPremise).toHaveBeenCalledTimes(1);
    expect(imageBrief).toHaveBeenCalledTimes(1);
    expect(triggerPreviewRegen).toHaveBeenCalledTimes(1);
    expect(triggerPreviewRegen).toHaveBeenCalledWith('s1', 'ns');
  });

  it('still starts the preview once when the campaign brief fails', async () => {
    callSummarize.mockRejectedValue(new Error('no brief'));
    await start();
    expect(events).toEqual(['turn 1', 'preview']);
    expect(compileDmPrepPremise).not.toHaveBeenCalled();
    expect(imageBrief).not.toHaveBeenCalled();
  });
});
