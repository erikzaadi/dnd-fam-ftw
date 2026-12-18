import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const create = vi.fn();
  const OpenAI = vi.fn(function OpenAIMock() {
    return { chat: { completions: { create } } };
  });
  return { OpenAI, create };
});

vi.mock('openai', () => ({ default: mocks.OpenAI }));

const { generateImageBrief, IMAGE_BRIEF_SYSTEM_PROMPT } = await import('./imageBriefProvider.js');

const userContent = () => (mocks.create.mock.calls[0][0] as { messages: { content: string }[] }).messages[1].content;

describe('generateImageBrief', () => {
  beforeEach(() => {
    process.env.OPENAI_API_KEY = 'test-key';
    mocks.create.mockReset().mockResolvedValue({ choices: [{ finish_reason: 'stop', message: { content: 'Pip on the bridge at dusk' } }] });
  });

  it('sends the previous scene with the continuity rule', async () => {
    expect(await generateImageBrief('Pip crosses.', 'Rune vault', 'Pip', 'medium', 'a misty bridge at dawn')).toBe('Pip on the bridge at dusk');
    expect(userContent()).toContain('Previous scene: a misty bridge at dawn');
    expect(IMAGE_BRIEF_SYSTEM_PROMPT).toContain('keep its place, light, time of day and weather');
  });

  it('sends hero looks with the rule to describe heroes by look, never by name', async () => {
    await generateImageBrief('Pip crosses.', 'Rune vault', 'Pip', 'medium', undefined, [{ name: 'Pip', appearance: 'small halfling in a mustard coat' }, { name: 'Bo' }]);
    expect(userContent()).toContain('Hero looks:\n- Pip: small halfling in a mustard coat');
    expect(userContent()).not.toContain('- Bo');
    expect(IMAGE_BRIEF_SYSTEM_PROMPT).toContain('describe each hero by their look, never by name');
  });

  it('works without a previous scene', async () => {
    await generateImageBrief('Pip crosses.', 'Rune vault', 'Pip', 'medium');
    expect(userContent()).not.toContain('Previous scene');
  });
});
