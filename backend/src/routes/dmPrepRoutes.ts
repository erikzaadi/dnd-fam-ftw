import { Router } from 'express';
import { z } from 'zod';
import { ADVENTURE_FORMAT_VALUES } from '../types.js';
import { checkDmPrep } from '../lib/dmPrepCheck.js';
import { parseBody } from './routeValidation.js';

// DM Prep tools that need no adventure. The check is free: no AI call, so no paid-work
// admission.

const MAX_DM_PREP_CHARS = 50_000;

const checkBodySchema = z.object({
  dmPrep: z.string().max(MAX_DM_PREP_CHARS),
  adventureFormat: z.enum(ADVENTURE_FORMAT_VALUES).optional(),
});

export const createDmPrepRouter = () => {
  const router = Router();

  router.post('/dm-prep/check', (req, res) => {
    const body = parseBody(req, res, checkBodySchema);
    if (!body) {
      return;
    }
    res.json(checkDmPrep(body.dmPrep, body.adventureFormat));
  });

  return router;
};
