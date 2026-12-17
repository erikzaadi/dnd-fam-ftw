import { Router } from 'express';
import { createCharacterRouter } from './characterRoutes.js';
import { createSessionRouter } from './sessionRoutes.js';
import { createDmPrepDraftRouter } from './dmPrepDraftRoutes.js';
import { createStatSuggestionRouter } from './statSuggestionRoutes.js';
import { createTurnRouter } from './turnRoutes.js';
import { createAdventureRouter } from './adventureRoutes.js';
import { createIdeasRouter } from './ideasRoutes.js';
import { createAskRouter } from './askRoutes.js';
import { createDmPrepRouter } from './dmPrepRoutes.js';
import { createCampaignTemplateRouter } from './campaignTemplateRoutes.js';
import { createHeroShareRouter } from './heroShareRoutes.js';
import { createStoryShareRouter } from './storyShareRoutes.js';

export const createGameRouter = () => {
  const router = Router();

  router.use(createSessionRouter());
  router.use(createDmPrepDraftRouter());
  router.use(createStatSuggestionRouter());
  router.use(createCharacterRouter());
  router.use(createTurnRouter());
  router.use(createAdventureRouter());
  router.use(createIdeasRouter());
  router.use(createAskRouter());
  router.use(createDmPrepRouter());
  router.use(createCampaignTemplateRouter());
  router.use(createStoryShareRouter());
  router.use(createHeroShareRouter());

  return router;
};
