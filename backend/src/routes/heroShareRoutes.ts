import { Router, type Request, type Response } from 'express';
import { getUsageContext } from '../lib/usageContext.js';
import { denyDeviceSessions } from '../middleware/auth.js';
import { registerSessionIdParam } from '../middleware/sessionParam.js';
import { createHeroShare, findHero, getHeroShareStatus, heroPreviewMeta, readSharedHero, revokeHeroShare } from '../services/heroShareService.js';
import { loadIndexTemplate, renderPreviewPage, sitePageUrl } from '../services/sharePreviewService.js';

// The hero named in the route, or a 404 when it isn't in this adventure's party.
const heroOr404 = (req: Request, res: Response): string | null => {
  const heroId = req.params.heroId as string;
  if (!findHero(req.session!, heroId)) {
    res.status(404).json({ error: 'hero_not_found' });
    return null;
  }
  return heroId;
};

// Shared hero links (#243): realm members turn sharing on and off for one hero. TVs can
// see whether a hero is shared but not change it.
export const createHeroShareRouter = () => {
  const router = Router();
  registerSessionIdParam(router);

  router.get('/session/:id/heroes/:heroId/share', (req, res) => {
    const heroId = heroOr404(req, res);
    if (heroId) {
      res.json(getHeroShareStatus(req.session!.id, heroId));
    }
  });

  // Makes a new link (turning off any earlier one) and returns its token once.
  router.post('/session/:id/heroes/:heroId/share', denyDeviceSessions, (req, res) => {
    const heroId = heroOr404(req, res);
    if (heroId) {
      res.status(201).json(createHeroShare(req.session!.id, heroId, getUsageContext()?.userId ?? null));
    }
  });

  router.delete('/session/:id/heroes/:heroId/share', denyDeviceSessions, (req, res) => {
    const heroId = heroOr404(req, res);
    if (heroId) {
      revokeHeroShare(req.session!.id, heroId);
      res.json(getHeroShareStatus(req.session!.id, heroId));
    }
  });

  return router;
};

// The public, signed-out read of a shared hero and its link preview page. Mounted
// before the auth middleware.
export const createPublicHeroRouter = () => {
  const router = Router();

  router.get('/hero/:token', async (req, res, next) => {
    try {
      // Revoking must take effect at once, and hero pages stay out of search engines.
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex');
      const hero = await readSharedHero(req.params.token as string);
      if (!hero) {
        res.status(404).json({ error: 'hero_not_shared' });
        return;
      }
      res.json(hero);
    } catch (error) {
      next(error);
    }
  });

  // The website's /hero/<token> page as HTML with the hero's link preview tags. The CDN
  // or nginx sends /hero/* here (see docs/operations.md). Unknown or revoked links get
  // the site's generic tags.
  router.get('/preview/hero/:token', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex');
      const template = await loadIndexTemplate();
      if (!template) {
        res.status(503).type('text/plain').send('Hero page unavailable');
        return;
      }
      const token = req.params.token as string;
      const hero = await readSharedHero(token);
      const html = renderPreviewPage(
        template,
        hero ? heroPreviewMeta(hero) : null,
        hero ? sitePageUrl(`hero/${token}`) : null,
      );
      res.status(200).type('html').send(html);
    } catch (error) {
      next(error);
    }
  });

  return router;
};
