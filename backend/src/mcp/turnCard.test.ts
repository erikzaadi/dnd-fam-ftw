import { afterEach, expect, it, vi } from 'vitest';
import { renderCard } from './turnCard.js';
import type { GetOperationView } from './schemas.js';

afterEach(() => vi.unstubAllGlobals());

function draw(fields: Partial<GetOperationView>) {
  const nodes: { tag: string; textContent: string; append: () => void; onclick?: () => void; disabled?: boolean }[] = [];
  vi.stubGlobal('document', { createElement(tag: string) {
    nodes.push({ tag, textContent: '', append() {} });
    return nodes.at(-1);
  } });
  vi.stubGlobal('window', {});
  const sendMessage = vi.fn().mockResolvedValue({});
  const view = { done: true, revision: 2, operation: { status: 'completed' }, turns: [], ...fields };
  renderCard(view as GetOperationView, { replaceChildren() {}, append() {} } as HTMLElement,
    { sendMessage } as unknown as Parameters<typeof renderCard>[2], 'test', 100);
  return { nodes, buttons: nodes.filter(node => node.tag === 'button'), sendMessage };
}

it('keeps running and finished adventures free of controls', () => {
  const running = draw({ done: false });
  expect(running.nodes[0].textContent).toBe('The DM is writing...');
  expect(running.buttons).toHaveLength(0);
  expect(draw({ nextHero: null }).buttons).toHaveLength(0);
});

it('uses literal story text, dice, health and family controls', () => {
  const { nodes, buttons } = draw({
    turns: [{ turnId: 1, turnType: 'normal', playedByAi: false, rollNarration: null, hasImage: false,
      heroName: 'Pip', narration: '<b>Run!</b>', changes: [], levelUps: [],
      action: { stat: 'might', text: 'Leap', roll: 16, bonuses: [{ label: 'might', amount: 3 }, { label: 'Jinxed', amount: -1 }], total: 18, target: 12, success: true } }],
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
