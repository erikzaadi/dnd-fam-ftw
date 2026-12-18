import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { McpPrincipal } from '../services/accessTokenService.js';
import { createHeroShare, findHero, getHeroShareStatus, revokeHeroShare } from '../services/heroShareService.js';
import { sitePageUrl } from '../services/sharePreviewService.js';
import { createStoryShare, getStoryShareStatus, revokeStoryShare } from '../services/storyShareService.js';
import type { StoryShareStatus } from '../types.js';
import { adventureShareLinkInput, adventureShareLinkOutput, heroShareLinkInput, heroShareLinkOutput } from './schemas.js';
import { audit, hasScope, loadOwnedSession, NOT_FOUND_MESSAGE, scopeHint, toolError } from './toolSupport.js';

type ShareAction = 'status' | 'create' | 'stop';

// The same links as the website's share panels: only the token's hash is stored, so a
// link is shown once, and making a new one turns the old one off.
const sinceOf = (status: StoryShareStatus): string | null => status.createdAt === null ? null : new Date(status.createdAt).toISOString();

// Reading needs adventures:read; making or stopping a link needs adventures:play.
export const shareScopeError = (principal: McpPrincipal, action: ShareAction): string | null => {
  if (action === 'status') {
    return hasScope(principal, 'adventures:read') ? null : 'This connection cannot read adventures.';
  }
  return hasScope(principal, 'adventures:play') ? null : `This connection cannot change sharing. ${scopeHint(principal, 'Play turns')}`;
};

export const statusText = (what: string, status: StoryShareStatus): string => status.shared
  ? `${what} has a public link since ${sinceOf(status)}. It can't be shown again; making a new link turns this one off.`
  : `${what} has no public link.`;

export const createdText = (what: string, link: string | null, path: string): string => link
  ? `New public link for ${what}: ${link} Anyone with it can see it. Any earlier link no longer works.`
  : `New public link for ${what}: ${path} on this server's website. Anyone with it can see it. Any earlier link no longer works.`;

export const registerShareTools = (server: McpServer, principal: McpPrincipal): void => {
  server.registerTool('hero_share_link', {
    title: 'Hero share link',
    description: 'Check, make or stop a public link to one hero\'s card (portrait, name, class, level, quirk and traits), like the website\'s Share hero. status is read-only. create makes a new link, shown only once, and turns any earlier link off: only when the player asks, and ask them first, because anyone with the link can see the card; then pass confirmPublic: true. stop turns the link off. Free: no AI cost.',
    inputSchema: heroShareLinkInput,
    outputSchema: heroShareLinkOutput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ adventureId, heroId, action, confirmPublic }) => {
    const startedAt = Date.now();
    const tool = 'hero_share_link';
    const scopeError = shareScopeError(principal, action);
    if (scopeError) {
      audit(principal, tool, startedAt, 'forbidden');
      return toolError(scopeError);
    }
    const session = await loadOwnedSession(principal, adventureId);
    if (!session) {
      audit(principal, tool, startedAt, 'not_found');
      return toolError(NOT_FOUND_MESSAGE);
    }
    const hero = findHero(session, heroId);
    if (!hero) {
      audit(principal, tool, startedAt, 'hero_not_found', adventureId);
      return toolError('Hero not found in this adventure. Read the adventure for hero ids.', 'hero_not_found');
    }
    const what = `${hero.name}'s hero card`;
    if (action === 'create') {
      if (confirmPublic !== true) {
        audit(principal, tool, startedAt, 'confirm_public_required', adventureId);
        return toolError(`${what} becomes public to anyone with the link. Ask the player first, then call again with confirmPublic: true.`, 'confirm_public_required');
      }
      const created = createHeroShare(session.id, hero.id, principal.userId);
      const path = `hero/${created.token}`;
      const link = sitePageUrl(path);
      audit(principal, tool, startedAt, 'created', adventureId);
      return {
        content: [{ type: 'text', text: createdText(what, link, `/${path}`) }],
        structuredContent: { heroId: hero.id, shared: true, since: new Date(created.createdAt).toISOString(), link: link ?? `/${path}` },
      };
    }
    if (action === 'stop') {
      revokeHeroShare(session.id, hero.id);
    }
    const status = getHeroShareStatus(session.id, hero.id);
    audit(principal, tool, startedAt, action === 'stop' ? 'stopped' : 'ok', adventureId);
    return {
      content: [{ type: 'text', text: action === 'stop' ? `${what} has no public link now. The old link no longer works.` : statusText(what, status) }],
      structuredContent: { heroId: hero.id, shared: status.shared, since: sinceOf(status), link: null },
    };
  });

  server.registerTool('adventure_share_link', {
    title: 'Adventure share link',
    description: 'Check, make or stop a public link to a whole adventure\'s story (recap, heroes and every scene so far, also while it is still being played), like the website\'s Share story. status is read-only. '
      + 'create makes a new link, shown only once, and turns any earlier link off: only when the player asks, and ask them first, because anyone with the link can read the whole story so far; then pass confirmPublic: true. stop turns the link off. Free: no AI cost.',
    inputSchema: adventureShareLinkInput,
    outputSchema: adventureShareLinkOutput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ adventureId, action, confirmPublic }) => {
    const startedAt = Date.now();
    const tool = 'adventure_share_link';
    const scopeError = shareScopeError(principal, action);
    if (scopeError) {
      audit(principal, tool, startedAt, 'forbidden');
      return toolError(scopeError);
    }
    const session = await loadOwnedSession(principal, adventureId);
    if (!session) {
      audit(principal, tool, startedAt, 'not_found');
      return toolError(NOT_FOUND_MESSAGE);
    }
    const what = `The story of ${session.displayName}`;
    if (action === 'create') {
      if (confirmPublic !== true) {
        audit(principal, tool, startedAt, 'confirm_public_required', adventureId);
        return toolError(`${what} so far becomes public to anyone with the link. Ask the player first, then call again with confirmPublic: true.`, 'confirm_public_required');
      }
      const created = createStoryShare(session.id, principal.userId);
      const path = `story/${created.token}`;
      const link = sitePageUrl(path);
      audit(principal, tool, startedAt, 'created', adventureId);
      return {
        content: [{ type: 'text', text: createdText(`the story of ${session.displayName}`, link, `/${path}`) }],
        structuredContent: { adventureId: session.id, shared: true, since: new Date(created.createdAt).toISOString(), link: link ?? `/${path}` },
      };
    }
    if (action === 'stop') {
      revokeStoryShare(session.id);
    }
    const status = getStoryShareStatus(session.id);
    audit(principal, tool, startedAt, action === 'stop' ? 'stopped' : 'ok', adventureId);
    return {
      content: [{ type: 'text', text: action === 'stop' ? `${what} has no public link now. The old link no longer works.` : statusText(what, status) }],
      structuredContent: { adventureId: session.id, shared: status.shared, since: sinceOf(status), link: null },
    };
  });
};
