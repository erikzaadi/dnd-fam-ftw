import { Router, type Request } from 'express';
import type { getConfig } from '../config/env.js';
import { healthRepository } from '../repositories/healthRepository.js';
import { resolveTtsTarget } from '../services/ttsTarget.js';

interface SystemRoutesOptions {
  config: ReturnType<typeof getConfig>;
  hasCloudAI: boolean;
}

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * True only for a call made on the server itself straight to the backend port (the
 * deploy verify step, rollback, the restore drill). nginx connects from loopback too,
 * so a request that carries a forwarding header or a public Host name counts as
 * outside, whatever `trust proxy` says.
 */
export const isDirectLocalRequest = (req: Request): boolean => {
  if (!LOOPBACK_ADDRESSES.has(req.socket.remoteAddress ?? '')) {
    return false;
  }
  if (req.get('x-forwarded-for') !== undefined || req.get('x-real-ip') !== undefined || req.get('forwarded') !== undefined) {
    return false;
  }
  const hostname = (req.get('host') ?? '').toLowerCase().replace(/:\d+$/, '');
  return LOCAL_HOSTNAMES.has(hostname);
};

export const createSystemRouter = ({ config, hasCloudAI }: SystemRoutesOptions) => {
  const router = Router();

  // Public: the smoke test and certificate renewal call it over https. Outside callers
  // get only status and version (200 or 503); database details are for local calls.
  router.get('/health', (req, res) => {
    const local = isDirectLocalRequest(req);
    let migrations: number;
    try {
      ({ migrations } = healthRepository.checkDatabase());
    } catch (err) {
      // Keep error details in the server log.
      console.error('Health check: database read failed', err);
      res.status(503).json(local
        ? { status: 'error', version: config.APP_VERSION, db: 'error' }
        : { status: 'error', version: config.APP_VERSION });
      return;
    }
    res.json(local
      ? { status: 'ok', version: config.APP_VERSION, db: 'ok', migrations }
      : { status: 'ok', version: config.APP_VERSION });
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
