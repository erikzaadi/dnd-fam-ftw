import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { McpPrincipal } from '../services/accessTokenService.js';
import { findArchetypeByClass } from '../data/instantStartArchetypes.js';
import { addHero, removeHero } from '../services/heroEditService.js';
import { afterTraitPick, pickTrait } from '../services/heroTraitOfferService.js';
import { admitPaidCall } from './admission.js';
import { toHero, toTrait } from './projection.js';
import { addHeroInput, addHeroOutput, MAX_MCP_PARTY, pickTraitInput, pickTraitOutput, removeHeroInput, removeHeroOutput } from './schemas.js';
import { audit, hasScope, loadOwnedSession, NOT_FOUND_MESSAGE, scopeHint, toolError } from './toolSupport.js';

// Stats for a hero described by class, as create_adventure sets them.
const BALANCED_STATS = { might: 2, magic: 2, mischief: 3 };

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
    const trait = toTrait({ ...offered, name: traitName, description: offered?.description ?? '' }, hero?.name ?? 'The hero');
    return {
      content: [{ type: 'text', text: `${hero?.name ?? 'The hero'} learned ${trait.name}: ${trait.description}` }],
      structuredContent: { heroId, trait, revision: result.revision },
    };
  });

  server.registerTool('add_hero', {
    title: 'Add a hero',
    description: 'Add a new hero to a running adventure when a player joins, like the website\'s Assemble Heroes. The server sets stats and hit points from the class; the hero starts at level 1. '
      + `At most ${MAX_MCP_PARTY} heroes in a party. Refused while a turn is resolving. With automatic pictures it spends one picture call for the portrait; otherwise free.`,
    inputSchema: addHeroInput,
    outputSchema: addHeroOutput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ adventureId, expectedRevision, name, class: heroClass, species, quirk, gender, pronunciation, playedBy, aiRole }) => {
    const startedAt = Date.now();
    const tool = 'add_hero';
    const refuse = (code: string, message: string) => {
      audit(principal, tool, startedAt, code, adventureId);
      return toolError(message, code);
    };
    if (!hasScope(principal, 'adventures:play')) {
      return refuse('forbidden', `This connection cannot change adventures. ${scopeHint(principal, 'Play turns')}`);
    }
    if (aiRole && playedBy !== 'ai') {
      return refuse('invalid_request', 'Only an AI hero can have an aiRole.');
    }
    const session = await loadOwnedSession(principal, adventureId);
    if (!session) {
      return refuse('not_found', NOT_FOUND_MESSAGE);
    }
    const stats = { ...(findArchetypeByClass(heroClass)?.stats ?? BALANCED_STATS) };
    const result = addHero({
      session,
      namespaceId: principal.namespaceId,
      characterData: { name, class: heroClass, species, quirk: quirk ?? '', stats, ...(gender ? { gender } : {}), ...(pronunciation ? { pronunciation } : {}), playedBy, aiRole },
      progress: { level: 1, xp: 0 },
      expectedRevision,
      maxPartySize: MAX_MCP_PARTY,
      admitPortrait: () => admitPaidCall(principal, Date.now(), 'assistant_image'),
    });
    if (!result.ok) {
      return refuse(String(result.body.error), String(result.body.message ?? 'The hero cannot join right now.'));
    }
    audit(principal, tool, startedAt, 'ok', adventureId);
    const { hero, revision, painting } = result;
    return {
      content: [{ type: 'text', text: `${hero.name} the ${hero.species} ${hero.class} joined the party (revision ${revision}).${painting ? ' The portrait is being painted.' : ''}` }],
      structuredContent: { hero: toHero(hero, session.adventure?.format), revision, painting },
    };
  });

  server.registerTool('remove_hero', {
    title: 'Remove a hero',
    description: 'Remove a hero from an adventure, only when the player asks. First confirm the hero\'s name with the player: the hero, its items and its progress are gone for good. '
      + 'When the removed hero was up, the turn passes to the next hero. The party always keeps one family hero. Refused while a turn is resolving. Free: no AI cost.',
    inputSchema: removeHeroInput,
    outputSchema: removeHeroOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, async ({ adventureId, heroId, expectedRevision }) => {
    const startedAt = Date.now();
    const tool = 'remove_hero';
    const refuse = (code: string, message: string) => {
      audit(principal, tool, startedAt, code, adventureId);
      return toolError(message, code);
    };
    if (!hasScope(principal, 'adventures:play')) {
      return refuse('forbidden', `This connection cannot change adventures. ${scopeHint(principal, 'Play turns')}`);
    }
    const session = await loadOwnedSession(principal, adventureId);
    if (!session) {
      return refuse('not_found', NOT_FOUND_MESSAGE);
    }
    // The website may empty a party it is still assembling; a party at play keeps a hero.
    if (session.party.length === 1 && session.party[0].id === heroId) {
      return refuse('last_hero', 'This is the only hero in the party, so it can\'t leave. Add another hero first.');
    }
    const result = await removeHero({ session, namespaceId: principal.namespaceId, heroId, expectedRevision });
    if (!result.ok) {
      const code = String(result.body.error);
      return refuse(code, code === 'not_found' ? 'Hero not found in this adventure. Read the adventure for hero ids.' : String(result.body.message ?? 'The hero cannot leave right now.'));
    }
    audit(principal, tool, startedAt, 'ok', adventureId);
    const { hero, activeHeroId, revision } = result;
    const next = activeHeroId ? session.party.find(member => member.id === activeHeroId)?.name : null;
    return {
      content: [{ type: 'text', text: `${hero.name} left the party (revision ${revision}).${next && session.activeCharacterId === heroId ? ` ${next} is up next.` : ''}` }],
      structuredContent: { removedHeroId: hero.id, activeHeroId, revision },
    };
  });
};
