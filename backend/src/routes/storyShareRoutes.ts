import { Router } from 'express';
import { getUsageContext } from '../lib/usageContext.js';
import { denyDeviceSessions } from '../middleware/auth.js';
import { registerSessionIdParam } from '../middleware/sessionParam.js';
import { loadIndexTemplate, renderPreviewPage, sitePageUrl } from '../services/sharePreviewService.js';
import { createStoryShare, getStoryShareStatus, isStoryShareable, readSharedStory, revokeStoryShare, storyPreviewMeta } from '../services/storyShareService.js';

// Shared story links (#221): realm members turn sharing on and off for an ended
// adventure. TVs can see whether a story is shared but not change it.
export const createStoryShareRouter = () => {
  const router = Router();
  registerSessionIdParam(router);

  router.get('/session/:id/story-share', (req, res) => {
    res.json(getStoryShareStatus(req.session!.id));
  });

  // Makes a new link (turning off any earlier one) and returns its token once.
  router.post('/session/:id/story-share', denyDeviceSessions, (req, res) => {
    const session = req.session!;
    if (!isStoryShareable(session)) {
      res.status(409).json({ error: 'adventure_not_ended', message: 'Only an ended adventure can be shared.' });
      return;
    }
    res.status(201).json(createStoryShare(session.id, getUsageContext()?.userId ?? null));
  });

  router.delete('/session/:id/story-share', denyDeviceSessions, (req, res) => {
    revokeStoryShare(req.session!.id);
    res.json(getStoryShareStatus(req.session!.id));
  });

  return router;
};

// The public, signed-out read of a shared story. Mounted before the auth middleware.
export const createPublicStoryRouter = () => {
  const router = Router();

  router.get('/story/:token', async (req, res, next) => {
    try {
      // Revoking must take effect at once, and story pages stay out of search engines.
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex');
      const story = await readSharedStory(req.params.token as string);
      if (!story) {
        res.status(404).json({ error: 'story_not_shared' });
        return;
      }
      res.json(story);
    } catch (error) {
      next(error);
    }
  });

  // The website's /story/<token> page as HTML with the story's link preview tags (#223).
  // The CDN or nginx sends /story/* here (see docs/operations.md); the page then loads
  // the app as usual. Unknown or revoked links get the site's generic tags.
  router.get('/preview/story/:token', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex');
      const template = await loadIndexTemplate();
      if (!template) {
        res.status(503).type('text/plain').send('Story page unavailable');
        return;
      }
      const token = req.params.token as string;
      const story = await readSharedStory(token);
      const html = renderPreviewPage(
        template,
        story ? storyPreviewMeta(story) : null,
        story ? sitePageUrl(`story/${token}`) : null,
      );
      res.status(200).type('html').send(html);
    } catch (error) {
      next(error);
    }
  });

  return router;
};
