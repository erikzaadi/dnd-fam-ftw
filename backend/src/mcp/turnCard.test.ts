import { afterEach, expect, it, vi } from 'vitest';
import { renderCard } from './turnCard.js';
import type { AdventureView, GetOperationView } from './schemas.js';

afterEach(() => vi.unstubAllGlobals());

type Node = { tag: string; textContent: string; append: () => void; remove: () => void; onclick?: () => void; disabled?: boolean };
const cheerSound = 'data:audio/mpeg;base64,huzzah';

function draw(fields: Partial<GetOperationView> | AdventureView) {
  const nodes: Node[] = [];
  vi.stubGlobal('document', { createElement(tag: string) {
    nodes.push({ tag, textContent: '', append() {}, remove() {} });
    return nodes.at(-1);
  } });
  vi.stubGlobal('window', {});
  const sendMessage = vi.fn().mockResolvedValue({});
  const view = 'history' in fields ? fields : { done: true, revision: 2, operation: { status: 'completed' }, turns: [], ...fields };
  renderCard(view as GetOperationView, { replaceChildren() {}, append() {} } as HTMLElement,
    { sendMessage } as unknown as Parameters<typeof renderCard>[2], 'test', 100, cheerSound);
  return { nodes, buttons: nodes.filter(node => node.tag === 'button'), sendMessage };
}

type Turn = GetOperationView['turns'][number];
const turn = (overrides: Partial<Turn> = {}): Turn => ({
  turnId: 5, createdAt: null, turnType: 'normal', playedByAi: false, rollNarration: null, hasImage: false, heroName: 'Pip', narration: 'Huzzah.',
  changes: [], levelUps: [], action: { stat: 'might', text: 'Leap', roll: 12, bonuses: [], total: 12, target: 10, success: true }, ...overrides,
});
const natural20 = (overrides: Partial<Turn> = {}) => turn({ action: { stat: 'might', text: 'Leap', roll: 20, bonuses: [], total: 20, target: 10, success: true }, ...overrides });

// Audio stand-in: records what played, and play() resolves or rejects like a host would.
const stubAudio = (blocked = false) => {
  const played: string[] = [];
  vi.stubGlobal('Audio', function Audio(this: unknown, src: string) {
    return { play: () => {
      played.push(src);
      return blocked ? Promise.reject(new Error('NotAllowedError')) : Promise.resolve();
    } };
  });
  return played;
};
const stubStorage = () => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) });
};

it('keeps running and finished adventures free of controls', () => {
  const running = draw({ done: false });
  expect(running.nodes[0].textContent).toBe('The DM is writing...');
  expect(running.buttons).toHaveLength(0);
  expect(draw({ nextHero: null }).buttons).toHaveLength(0);
  // A turn saved while more follow is shown, still without controls.
  const partial = draw({ done: false, turns: [turn()] });
  expect(partial.nodes.map(node => node.textContent)).toEqual(expect.arrayContaining(['Huzzah.', 'The DM is writing...']));
  expect(partial.buttons).toHaveLength(0);
});

it('uses literal story text, dice, health and family controls', () => {
  const { nodes, buttons } = draw({
    turns: [{ turnId: 1, createdAt: null, turnType: 'normal', playedByAi: false, rollNarration: null, hasImage: false,
      heroName: 'Pip', narration: '<b>Run!</b>', changes: [], levelUps: [],
      action: { stat: 'might', text: 'Leap', roll: 16, bonuses: [{ label: 'might', amount: 3, reason: null }, { label: 'Jinxed', amount: -1, reason: null }], total: 18, target: 12, success: true } }],
    combat: { encounter: { enemies: [{ name: 'Troll', hp: 4, maxHp: 9 }] } } as GetOperationView['combat'],
    nextHero: { name: 'Pip', isAi: false },
  });
  expect(nodes.map(node => node.textContent)).toEqual(expect.arrayContaining([
    'Pip · Leap · 16 + 3 might - 1 Jinxed = 18 vs 12 · Success', '<b>Run!</b>', 'Troll', '4 / 9',
  ]));
  expect(buttons.map(button => button.textContent)).toEqual(['Send', 'Give me ideas']);
});

it('sends the AI request only once and ignores stale controls', () => {
  const nextHero = { name: 'Pip', isAi: true };
  const { buttons, sendMessage } = draw({ nextHero });
  buttons[0].onclick!();
  buttons[0].onclick!();
  expect(sendMessage).toHaveBeenCalledExactlyOnceWith({ role: 'user', content: [{ type: 'text', text: 'Let Pip act' }] });
  const stale = draw({ nextHero, operation: { resultRevision: 1 } as GetOperationView['operation'] });
  stale.buttons[0].onclick!();
  expect(stale.sendMessage).not.toHaveBeenCalled();
});

it('plays the same cheer on a rolled natural 20 and on a level-up, once each (#564, #621)', () => {
  stubStorage();
  const played = stubAudio();
  draw({ turns: [natural20()] });
  expect(played).toEqual([cheerSound]);
  draw({ turns: [natural20()] });
  expect(played).toHaveLength(1);
  draw({ turns: [turn({ turnId: 6, createdAt: null, levelUps: [{ heroName: 'Pip', level: 2 }] })] });
  expect(played).toEqual([cheerSound, cheerSound]);
});

it('plays nothing for an ordinary roll, a natural 20 without a roll, or an adventure\'s history', () => {
  const played = stubAudio();
  draw({ turns: [turn()] });
  draw({ turns: [turn({ action: { stat: 'none', text: 'Wave', roll: 20, bonuses: [], total: null, target: null, success: true } })] });
  draw({ id: 'test', revision: 2, status: 'completed', history: [natural20()], party: [], activeOperation: null } as unknown as AdventureView);
  expect(played).toEqual([]);
});

it('offers a play button when the host blocks the sound', async () => {
  const played = stubAudio(true);
  const { nodes } = draw({ turns: [natural20({ levelUps: [{ heroName: 'Pip', level: 2 }] })] });
  await vi.waitFor(() => expect(nodes.some(node => node.textContent === 'Play the cheer')).toBe(true));
  nodes.find(node => node.textContent === 'Play the cheer')!.onclick!();
  expect(played).toEqual([cheerSound, cheerSound]);
});
