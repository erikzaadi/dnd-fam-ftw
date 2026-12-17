import { Router } from 'express';
import type { getConfig } from '../config/env.js';
import { healthRepository } from '../repositories/healthRepository.js';
import { resolveTtsTarget } from '../services/ttsTarget.js';

interface SystemRoutesOptions {
  config: ReturnType<typeof getConfig>;
  hasCloudAI: boolean;
}

export const createSystemRouter = ({ config, hasCloudAI }: SystemRoutesOptions) => {
  const router = Router();

  router.get('/health', (_req, res) => {
    let migrations: number;
    try {
      ({ migrations } = healthRepository.checkDatabase());
    } catch (err) {
      // Keep error details in the server log: /health is public.
      console.error('Health check: database read failed', err);
      res.status(503).json({ status: 'error', version: config.APP_VERSION, db: 'error' });
      return;
    }
    res.json({ status: 'ok', version: config.APP_VERSION, db: 'ok', migrations });
  });

  router.get('/capabilities', (_req, res) => {
    const ttsTarget = resolveTtsTarget();
    res.json({
      hasCloudAI,
      // Key presence only: this never proves the provider or model is reachable.
      hasTts: !!process.env.OPENAI_API_KEY,
      ttsLegacyModel: ttsTarget.legacyModel,
      ttsVoices: ttsTarget.voices,
    });
  });

  return router;
};
