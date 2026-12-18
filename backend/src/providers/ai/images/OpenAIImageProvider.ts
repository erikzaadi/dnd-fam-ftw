import { toFile } from 'openai';
import type { ImagesResponse } from 'openai/resources/images';
import type { ImageGenerationInput, ImageGenerationOutput, ImageProvider } from './ImageProvider.js';
import { createOpenAIClient, getOpenAIImageModel } from '../openAiClient.js';

const FORMAT_DETAILS = {
  png: { contentType: 'image/png', extension: 'png' },
  jpeg: { contentType: 'image/jpeg', extension: 'jpg' },
  webp: { contentType: 'image/webp', extension: 'webp' },
} as const;

const REFERENCE_NOTE = 'The reference pictures are portraits of the heroes in this scene: draw those heroes with the same faces, hair and clothing, in the scene described.';

export class OpenAIImageProvider implements ImageProvider {
  async generateImage(input: ImageGenerationInput): Promise<ImageGenerationOutput> {
    const model = getOpenAIImageModel();
    const outputFormat = input.outputFormat ?? 'jpeg';
    const formatDetails = FORMAT_DETAILS[outputFormat];
    const common = {
      model,
      n: 1,
      size: (input.size ?? '1024x1024') as '1024x1024',
      quality: 'low' as const,
      output_format: outputFormat,
      ...(outputFormat !== 'png' && typeof input.outputCompression === 'number'
        ? { output_compression: input.outputCompression }
        : {}),
    };

    if (input.referenceImages?.length) {
      try {
        const image = await Promise.all(input.referenceImages.map((ref, i) =>
          toFile(ref.body, `hero-${i + 1}.${ref.contentType.split('/')[1] ?? 'png'}`, { type: ref.contentType })));
        const response = await createOpenAIClient().images.edit(
          { ...common, image, prompt: `${input.prompt} ${REFERENCE_NOTE}` },
          { signal: AbortSignal.timeout(120_000) },
        );
        return toOutput(response, formatDetails);
      } catch (err) {
        console.warn(`[Images] Picture with hero references failed, painting without them: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const response = await createOpenAIClient().images.generate({ ...common, prompt: input.prompt }, { signal: AbortSignal.timeout(120_000) });
    return toOutput(response, formatDetails);
  }
}

function toOutput(response: ImagesResponse, formatDetails: { contentType: string; extension: string }): ImageGenerationOutput {
  const item = response.data?.[0];
  if (item?.b64_json) {
    return { url: `data:${formatDetails.contentType};base64,${item.b64_json}`, ...formatDetails };
  }
  if (item?.url) {
    return { url: item.url, ...formatDetails };
  }
  throw new Error('OpenAI image generation returned neither b64_json nor url');
}
