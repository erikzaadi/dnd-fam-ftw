import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ChronicleDrawer } from './ChronicleDrawer';
import type { Character, TurnResult } from '../../types';
import type { TtsSettings } from '../../tts/ttsTypes';

vi.mock('../../lib/api', () => ({
  imgSrc: (url: string | null | undefined) => url ?? null,
}));
vi.mock('./StatIcon', () => ({ StatImg: () => null }));
vi.mock('./D20', () => ({ D20: () => null }));
vi.mock('./RollBreakdown', () => ({ RollBreakdown: () => null }));
vi.mock('../../lib/game', () => ({ beatTarget: () => '10' }));
vi.mock('../NarrationTtsButton', () => ({ NarrationTtsButton: () => null }));

const makeTurn = (id: number): TurnResult => ({
  id,
  narration: `Turn ${id} narration`,
  choices: [],
  imagePrompt: null,
  imageSuggested: false,
  turnType: 'normal',
});

const HISTORY = [makeTurn(1), makeTurn(2), makeTurn(3)];
const TTS_SETTINGS: TtsSettings = {
  enabled: false,
  autoSpeakNarration: false,
  provider: 'browser',
  rate: 1,
  pitch: 1,
  volume: 1,
  preferredVoiceURI: null,
  preferredVoiceName: null,
  preferredLang: null,
  preferredStyle: 'neutral',
  browserGenderHint: 'any',
  openAiVoice: 'cedar',
  openAiVoiceChosen: true,
};

const renderDrawer = (
  viewedTurnIdx: number,
  onSelectTurn = vi.fn(),
  onClose = vi.fn(),
  history: TurnResult[] = HISTORY,
  party: Character[] = []
) =>
  render(
    <ChronicleDrawer
      history={history}
      olderTurnCount={0}
      onLoadOlder={vi.fn()}
      party={party}
      onClose={onClose}
      onSelectTurn={onSelectTurn}
      viewedTurnIdx={viewedTurnIdx}
      ttsSettings={TTS_SETTINGS}
      hasTts={false}
    />
  );

describe('ChronicleDrawer keyboard navigation', () => {
  it('calls onClose when Escape is pressed', () => {
    const onClose = vi.fn();
    renderDrawer(1, vi.fn(), onClose);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('calls onSelectTurn with previous index on ArrowLeft', () => {
    const onSelectTurn = vi.fn();
    renderDrawer(2, onSelectTurn);
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(onSelectTurn).toHaveBeenCalledWith(1);
  });

  it('calls onSelectTurn with next index on ArrowUp', () => {
    const onSelectTurn = vi.fn();
    renderDrawer(1, onSelectTurn);
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    expect(onSelectTurn).toHaveBeenCalledWith(2);
  });

  it('calls onSelectTurn with next index on vim k', () => {
    const onSelectTurn = vi.fn();
    renderDrawer(1, onSelectTurn);
    fireEvent.keyDown(window, { key: 'k' });
    expect(onSelectTurn).toHaveBeenCalledWith(2);
  });

  it('calls onSelectTurn with previous index on vim h', () => {
    const onSelectTurn = vi.fn();
    renderDrawer(2, onSelectTurn);
    fireEvent.keyDown(window, { key: 'h' });
    expect(onSelectTurn).toHaveBeenCalledWith(1);
  });

  it('calls onSelectTurn with next index on ArrowRight', () => {
    const onSelectTurn = vi.fn();
    renderDrawer(1, onSelectTurn);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(onSelectTurn).toHaveBeenCalledWith(2);
  });

  it('calls onSelectTurn with previous index on ArrowDown', () => {
    const onSelectTurn = vi.fn();
    renderDrawer(1, onSelectTurn);
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(onSelectTurn).toHaveBeenCalledWith(0);
  });

  it('calls onSelectTurn with previous index on vim j', () => {
    const onSelectTurn = vi.fn();
    renderDrawer(1, onSelectTurn);
    fireEvent.keyDown(window, { key: 'j' });
    expect(onSelectTurn).toHaveBeenCalledWith(0);
  });

  it('calls onSelectTurn with next index on vim l', () => {
    const onSelectTurn = vi.fn();
    renderDrawer(1, onSelectTurn);
    fireEvent.keyDown(window, { key: 'l' });
    expect(onSelectTurn).toHaveBeenCalledWith(2);
  });

  it('does not go below 0 on ArrowLeft at first turn', () => {
    const onSelectTurn = vi.fn();
    renderDrawer(0, onSelectTurn);
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(onSelectTurn).toHaveBeenCalledWith(0);
  });

  it('does not exceed history length on ArrowRight at last turn', () => {
    const onSelectTurn = vi.fn();
    renderDrawer(2, onSelectTurn);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(onSelectTurn).toHaveBeenCalledWith(2);
  });

  it('Enter expands the currently viewed turn and calls onSelectTurn', () => {
    const onSelectTurn = vi.fn();
    renderDrawer(1, onSelectTurn);
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onSelectTurn).toHaveBeenCalledWith(1);
  });

  it('Enter toggles expanded state: second Enter collapses', () => {
    const onSelectTurn = vi.fn();
    renderDrawer(1, onSelectTurn);
    fireEvent.keyDown(window, { key: 'Enter' });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onSelectTurn).toHaveBeenCalledTimes(2);
    expect(onSelectTurn).toHaveBeenCalledWith(1);
  });

  it('renders turn narration rows', () => {
    renderDrawer(0);
    expect(screen.getByText('Turn 1 narration')).toBeInTheDocument();
    expect(screen.getByText('Turn 2 narration')).toBeInTheDocument();
    expect(screen.getByText('Turn 3 narration')).toBeInTheDocument();
  });

  it('shows each turn with its own action, roll, changes, and narration', () => {
    const history: TurnResult[] = [
      { ...makeTurn(1), choices: [{ label: 'Open the chest', difficulty: 'easy', stat: 'mischief' }] },
      {
        ...makeTurn(2),
        characterId: 'char-1',
        lastAction: {
          actionAttempt: 'Open the chest',
          actionResult: { success: true, roll: 20, statUsed: 'mischief', statBonus: 3, impact: 'extreme' },
        },
        inventoryChanges: [{ characterName: 'Pip', itemName: 'Moon Key', type: 'added' }],
      },
    ];
    const party: Character[] = [{
      id: 'char-1',
      name: 'Pip',
      class: 'Rogue',
      species: 'Halfling',
      quirk: 'Sneaky',
      hp: 10,
      max_hp: 10,
      status: 'active',
      stats: { might: 1, magic: 1, mischief: 3 },
      inventory: [],
    }];

    renderDrawer(1, vi.fn(), vi.fn(), history, party);

    // The roll sits on the row of the turn it belongs to, next to that turn's narration.
    expect(screen.getByLabelText('Legendary Success, Natural 20')).toHaveTextContent('20');
    fireEvent.click(screen.getByText('Turn 2 narration'));
    expect(screen.getAllByText('Turn 2 narration')).toHaveLength(2);
    expect(screen.getByText('Pip')).toBeInTheDocument();
    expect(screen.getByText('"Open the chest"')).toBeInTheDocument();
    expect(screen.getByText('Legendary Success')).toBeInTheDocument();
    expect(screen.getByText('Natural 20')).toBeInTheDocument();
    expect(screen.getByText('Moon Key')).toBeInTheDocument();
  });

  it('marks turns the AI played for its AI hero and no others', () => {
    const history: TurnResult[] = [
      { ...makeTurn(1), characterId: 'char-1' },
      { ...makeTurn(2), characterId: 'char-2', playedByAi: true },
    ];
    const hero = (id: string, name: string): Character => ({
      id,
      name,
      class: 'Cleric',
      species: 'Gnome',
      quirk: 'Hums',
      hp: 10,
      max_hp: 10,
      status: 'active',
      stats: { might: 1, magic: 3, mischief: 1 },
      inventory: [],
    });

    renderDrawer(1, vi.fn(), vi.fn(), history, [hero('char-1', 'Pip'), { ...hero('char-2', 'Bramble'), playedBy: 'ai', aiRole: 'healer' }]);

    expect(screen.getAllByTestId('ai-played-badge')).toHaveLength(1);
    fireEvent.click(screen.getByText('Turn 1 narration'));
    expect(screen.getAllByTestId('ai-played-badge')).toHaveLength(1);
    fireEvent.click(screen.getByText('Turn 2 narration'));
    // The expanded AI turn shows the badge beside the hero's name too.
    expect(screen.getAllByTestId('ai-played-badge')).toHaveLength(2);
    expect(screen.getByText('Bramble')).toBeInTheDocument();
  });

  it('highlights the suggestion the next hero picked under the turn that offered it', () => {
    const history: TurnResult[] = [
      { ...makeTurn(1), choices: [{ label: 'Open the chest', difficulty: 'easy', stat: 'mischief' }, { label: 'Leave it', difficulty: 'easy', stat: 'might' }] },
      { ...makeTurn(2), characterId: 'char-1', lastAction: { actionAttempt: 'Open the chest', actionResult: { success: true, roll: 12, statUsed: 'mischief' } } },
    ];

    renderDrawer(0, vi.fn(), vi.fn(), history, []);
    fireEvent.click(screen.getByText('Turn 1 narration'));

    expect(screen.getByText('Ideas offered next')).toBeInTheDocument();
    expect(screen.getByText('Open the chest').parentElement?.className).toContain('border-amber-400');
    expect(screen.getByText('Leave it').parentElement?.className).not.toContain('border-amber-400');
  });

  describe('older turns', () => {
    const drawer = (history: TurnResult[], olderTurnCount: number, onLoadOlder: () => Promise<boolean>, viewedTurnIdx = history.length - 1) => (
      <ChronicleDrawer
        history={history}
        olderTurnCount={olderTurnCount}
        onLoadOlder={onLoadOlder}
        party={[]}
        onClose={vi.fn()}
        onSelectTurn={vi.fn()}
        viewedTurnIdx={viewedTurnIdx}
        ttsSettings={TTS_SETTINGS}
        hasTts={false}
      />
    );

    it('numbers turns from the start of the adventure and keeps the open one open when older ones load', () => {
      const { rerender } = render(drawer([makeTurn(3), makeTurn(4)], 2, vi.fn()));
      fireEvent.click(screen.getByText('Turn 4 narration'));
      expect(screen.getAllByText('Turn 4 narration')).toHaveLength(2);
      expect(screen.getByText('Turn 4 narration', { selector: 'button p' }).closest('button')).toHaveTextContent(/^4/);

      rerender(drawer([makeTurn(1), makeTurn(2), makeTurn(3), makeTurn(4)], 0, vi.fn()));
      expect(screen.getAllByText('Turn 4 narration')).toHaveLength(2);
      expect(screen.getAllByText('Turn 2 narration')).toHaveLength(1);
      expect(screen.queryByText('Show earlier turns')).not.toBeInTheDocument();
    });

    it('loads older turns near the end of the list and when the keys reach the oldest one', async () => {
      const onLoadOlder = vi.fn(() => Promise.resolve(true));
      const { unmount } = render(drawer(HISTORY, 5, onLoadOlder));
      fireEvent.scroll(screen.getByText('Show earlier turns').parentElement!);
      expect(onLoadOlder).toHaveBeenCalledTimes(1);
      await screen.findByText('Show earlier turns');
      unmount();

      render(drawer(HISTORY, 5, onLoadOlder, 0));
      fireEvent.keyDown(window, { key: 'ArrowLeft' });
      expect(onLoadOlder).toHaveBeenCalledTimes(2);
      await screen.findByText('Show earlier turns');
    });

    it('after a failure, tries again only when asked', async () => {
      const onLoadOlder = vi.fn(() => Promise.resolve(false));
      render(drawer(HISTORY, 5, onLoadOlder));
      fireEvent.click(screen.getByText('Show earlier turns'));
      const retry = await screen.findByText('Could not load earlier turns. Try again');
      fireEvent.scroll(retry.parentElement!);
      expect(onLoadOlder).toHaveBeenCalledTimes(1);
      fireEvent.click(retry);
      expect(onLoadOlder).toHaveBeenCalledTimes(2);
      await screen.findByText('Could not load earlier turns. Try again');
    });
  });
});
