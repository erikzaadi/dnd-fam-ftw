import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const generate = vi.fn();
  const edit = vi.fn();
  const OpenAI = vi.fn(function OpenAIMock() {
    return { images: { generate, edit } };
  });
  return { OpenAI, generate, edit };
});

vi.mock('openai', async importOriginal => ({ ...await importOriginal<typeof import('openai')>(), default: mocks.OpenAI }));

const { OpenAIImageProvider } = await import('./OpenAIImageProvider.js');

const picture = (b64: string) => ({ data: [{ b64_json: b64 }] });
const referenceImages = [{ body: Buffer.from('portrait'), contentType: 'image/jpeg' }];

describe('OpenAIImageProvider', () => {
  beforeEach(() => {
    process.env.OPENAI_API_KEY = 'test-key';
    mocks.generate.mockReset().mockResolvedValue(picture('plain'));
    mocks.edit.mockReset().mockResolvedValue(picture('edited'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('paints from the prompt alone without references', async () => {
    const result = await new OpenAIImageProvider().generateImage({ prompt: 'A bridge' });
    expect(result.url).toBe('data:image/jpeg;base64,plain');
    expect(mocks.edit).not.toHaveBeenCalled();
  });

  it('sends the portraits to the edits endpoint when given', async () => {
    const result = await new OpenAIImageProvider().generateImage({ prompt: 'A bridge', referenceImages });
    expect(result.url).toBe('data:image/jpeg;base64,edited');
    const request = mocks.edit.mock.calls[0][0] as { image: unknown[]; prompt: string };
    expect(request.image).toHaveLength(1);
    expect(request.prompt).toContain('reference pictures are portraits of the heroes');
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it('falls back to a plain picture when the request with references fails', async () => {
    mocks.edit.mockRejectedValue(new Error('references not supported'));
    const result = await new OpenAIImageProvider().generateImage({ prompt: 'A bridge', referenceImages });
    expect(result.url).toBe('data:image/jpeg;base64,plain');
    expect(mocks.generate.mock.calls[0][0]).toMatchObject({ prompt: 'A bridge' });
  });
});
