import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runInstantStartBackground } from './instantStartService.js';
import { StorySummaryService } from './storySummaryService.js';
import { generateAndCommitInitialTurn } from './initialTurnService.js';
import { refreshDmPrepImageBriefAndPreview, triggerPreviewRegen } from './sessionPreviewService.js';
import type { SessionState, TurnResult } from '../types.js';

vi.mock('./initialTurnService.js', () => ({ generateAndCommitInitialTurn: vi.fn() }));
vi.mock('./sessionPreviewService.js', () => ({ triggerPreviewRegen: vi.fn(), refreshDmPrepImageBriefAndPreview: vi.fn() }));
vi.mock('./realmOriginStoryService.js', () => ({ RealmOriginStoryService: { generate: vi.fn(async () => 'origin') } }));
vi.mock('../realtime/sessionEvents.js', () => ({
  broadcastInstantStartReady: vi.fn(),
  broadcastSessionChanged: vi.fn(),
  broadcastUpdate: vi.fn(),
}));
vi.mock('./storySummaryService.js', () => ({
  StorySummaryService: { generateOpeningBrief: vi.fn(), generateCampaignBrief: vi.fn() },
}));

const SEED = { displayName: 'The Crumbling Imperium', worldDescription: 'An empire of failing bridges' };

const session = { id: 'qs-1', party: [], savingsMode: true, gameMode: 'fast', adventure: { format: 'one_evening' } } as unknown as SessionState;

const committedTurn = () => ({
  turn: { id: 1, narration: 'It begins.', choices: [] } as unknown as TurnResult,
  state: { ...session, turn: 2 } as SessionState,
});

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => {
    resolve = r;
  });
  return { promise, resolve };
};

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.mocked(StorySummaryService.generateOpeningBrief).mockReset();
  vi.mocked(StorySummaryService.generateCampaignBrief).mockReset();
  vi.mocked(generateAndCommitInitialTurn).mockReset().mockResolvedValue(committedTurn());
  vi.mocked(triggerPreviewRegen).mockReset();
  vi.mocked(refreshDmPrepImageBriefAndPreview).mockReset();
});

describe('quick start opening brief', () => {
  it('starts the first turn from the opening brief while the full brief is still being written', async () => {
    vi.mocked(StorySummaryService.generateOpeningBrief).mockResolvedValue('PREMISE: Bridges fall.');
    const full = deferred<string | null>();
    vi.mocked(StorySummaryService.generateCampaignBrief).mockReturnValue(full.promise);

    await runInstantStartBackground('qs-1', session, 'ns', SEED, null);

    expect(generateAndCommitInitialTurn).toHaveBeenCalledTimes(1);
    const briefOptions = vi.mocked(StorySummaryService.generateCampaignBrief).mock.calls[0][5];
    expect(briefOptions?.openingBrief).toBe('PREMISE: Bridges fall.');
    expect(briefOptions?.adventureFormat).toBe('one_evening');

    // The full brief's own media job starts the preview once its image brief is stored.
    briefOptions?.onImageBriefReady?.();
    full.resolve('PREMISE: Bridges fall.\nSECRETS: ...');
    await full.promise;
    await Promise.resolve();
    expect(triggerPreviewRegen).toHaveBeenCalledTimes(1);
    expect(triggerPreviewRegen).toHaveBeenCalledWith('qs-1', 'ns');
  });

  it('waits for the full brief before the first turn when the opening brief fails', async () => {
    vi.mocked(StorySummaryService.generateOpeningBrief).mockResolvedValue(null);
    const order: string[] = [];
    vi.mocked(StorySummaryService.generateCampaignBrief).mockImplementation(async () => {
      await Promise.resolve();
      order.push('full-brief');
      return 'PREMISE: Full.';
    });
    vi.mocked(generateAndCommitInitialTurn).mockImplementation(async () => {
      order.push('turn');
      return committedTurn();
    });

    await runInstantStartBackground('qs-1', session, 'ns', SEED, null);

    expect(order).toEqual(['full-brief', 'turn']);
    expect(vi.mocked(StorySummaryService.generateCampaignBrief).mock.calls[0][5]?.openingBrief).toBeUndefined();
  });

  it('still starts the preview once when the full brief fails after turn 1', async () => {
    vi.mocked(StorySummaryService.generateOpeningBrief).mockResolvedValue('PREMISE: Bridges fall.');
    vi.mocked(StorySummaryService.generateCampaignBrief).mockResolvedValue(null);

    await runInstantStartBackground('qs-1', session, 'ns', SEED, null);
    await Promise.resolve();

    expect(triggerPreviewRegen).toHaveBeenCalledTimes(1);
    expect(triggerPreviewRegen).toHaveBeenCalledWith('qs-1', 'ns');
  });

  it('starts the first turn from given DM Prep without writing any brief', async () => {
    const given = { ...session, difficulty: 'hard', dmPrep: 'PREMISE: The Tin King stole the bells.', adventure: { format: 'long_lived' } } as unknown as SessionState;

    await runInstantStartBackground('qs-1', given, 'ns', SEED, null, { dmPrepGiven: true });
    await Promise.resolve();

    expect(StorySummaryService.generateOpeningBrief).not.toHaveBeenCalled();
    expect(StorySummaryService.generateCampaignBrief).not.toHaveBeenCalled();
    expect(generateAndCommitInitialTurn).toHaveBeenCalledTimes(1);
    // Premise, image brief and preview come from the given text, once, after turn 1.
    expect(refreshDmPrepImageBriefAndPreview).toHaveBeenCalledWith('qs-1', 'PREMISE: The Tin King stole the bells.', 'ns');
    expect(triggerPreviewRegen).not.toHaveBeenCalled();
  });

  it('writes the briefs at the adventure\'s own difficulty', async () => {
    vi.mocked(StorySummaryService.generateOpeningBrief).mockResolvedValue('PREMISE: Bridges fall.');
    vi.mocked(StorySummaryService.generateCampaignBrief).mockResolvedValue('PREMISE: Full.');

    await runInstantStartBackground('qs-1', { ...session, difficulty: 'easy' } as SessionState, 'ns', SEED, null);

    expect(vi.mocked(StorySummaryService.generateOpeningBrief).mock.calls[0][3]).toBe('easy');
    expect(vi.mocked(StorySummaryService.generateCampaignBrief).mock.calls[0][3]).toBe('easy');
  });
});
