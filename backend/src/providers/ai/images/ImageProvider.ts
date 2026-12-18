export type ImageGenerationInput = {
  prompt: string;
  size?: string;
  outputFormat?: 'png' | 'jpeg' | 'webp';
  outputCompression?: number;
  // Hero portraits for the model to match (up to 3). Providers that cannot use them, or fail
  // with them, paint from the prompt alone.
  referenceImages?: { body: Buffer; contentType: string }[];
};

export type ImageGenerationOutput = {
  url: string;
  contentType: string;
  extension: string;
};

export interface ImageProvider {
  generateImage(input: ImageGenerationInput): Promise<ImageGenerationOutput>;
}
