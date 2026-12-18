import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { McpPrincipal } from '../services/accessTokenService.js';
import { afterTraitPick, pickTrait } from '../services/heroTraitOfferService.js';
import { pickTraitInput, pickTraitOutput } from './schemas.js';
import { audit, hasScope, loadOwnedSession, NOT_FOUND_MESSAGE, scopeHint, toolError } from './toolSupport.js';

export const registerHeroTools = (server: McpServer, principal: McpPrincipal): void => {
  server.registerTool('pick_trait', {
    title: 'Pick a hero trait',
    description: 'Pick one trait from a hero\'s traitOffer (long-lived adventures, after a level up). Only the player picks: read the offered traits aloud, then send the player\'s choice. Never pick for them. Free: no AI cost.',
    inputSchema: pickTraitInput,
    outputSchema: pickTraitOutput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ adventureId, heroId, traitName, expectedRevision }) => {
    const startedAt = Date.now();
    const tool = 'pick_trait';
    if (!hasScope(principal, 'adventures:play')) {
      audit(principal, tool, startedAt, 'forbidden');
      return toolError(`This connection cannot change adventures. ${scopeHint(principal, 'Play turns')}`);
    }
    const session = await loadOwnedSession(principal, adventureId);
    if (!session) {
      audit(principal, tool, startedAt, 'not_found');
      return toolError(NOT_FOUND_MESSAGE);
    }
    const hero = session.party.find(candidate => candidate.id === heroId);
    const offered = hero?.traitOffer?.options.find(option => option.name === traitName);
    const result = pickTrait(session, heroId, traitName, expectedRevision);
    if (!result.ok) {
      const code = String(result.body.error);
      audit(principal, tool, startedAt, code, adventureId);
      return toolError(code === 'not_found' ? 'Hero not found in this adventure. Read the adventure for hero ids.' : result.body.message, code);
    }
    afterTraitPick(principal.namespaceId, adventureId);
    audit(principal, tool, startedAt, 'ok', adventureId);
    const trait = { name: traitName, description: offered?.description ?? '', support: !!offered?.support };
    return {
      content: [{ type: 'text', text: `${hero?.name ?? 'The hero'} learned ${trait.name}: ${trait.description}` }],
      structuredContent: { heroId, trait, revision: result.revision },
    };
  });
};
