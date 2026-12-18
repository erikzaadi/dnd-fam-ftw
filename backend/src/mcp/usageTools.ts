import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { McpPrincipal } from '../services/accessTokenService.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { checkPictureBudget, getDailyUsage, getEffectiveLimits, nextUtcReset, tierLabel } from '../services/usageLimitService.js';
import { grantPaidCallsToday } from './admission.js';
import { getUsageOutput } from './schemas.js';
import { audit, hasScope, scopeHint, toolError } from './toolSupport.js';

const remaining = (used: number, limit: number | null): string => limit === null ? 'no limit' : `${Math.max(limit - used, 0)} of ${limit} left`;

export const registerUsageTools = (server: McpServer, principal: McpPrincipal): void => {
  server.registerTool('get_usage', {
    title: 'Today\'s budget',
    description: 'Show what is left of today\'s budget: the realm\'s text and picture use and limits, adventures kept, when it resets, whether pictures are paused, and this connection\'s assistant actions. Free: no AI cost, and reading it uses up nothing. Use it to tell the player how much play is left today, or to suggest turning pictures off.',
    outputSchema: getUsageOutput,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  }, async () => {
    const startedAt = Date.now();
    if (!hasScope(principal, 'adventures:read')) {
      audit(principal, 'get_usage', startedAt, 'forbidden');
      return toolError(`This connection cannot read the realm. ${scopeHint(principal, 'Read adventures')}`);
    }
    // The same numbers as the website's usage page (GET /namespace/usage).
    const now = new Date();
    const limits = getEffectiveLimits(principal.namespaceId);
    const today = getDailyUsage(principal.namespaceId, now);
    const usage = {
      tier: tierLabel(limits.tier),
      text: { used: today.textCredits, limit: limits.textCreditsPerDay },
      pictures: { used: today.pictures, limit: limits.picturesPerDay },
      picturesPaused: checkPictureBudget(principal.namespaceId, { now }) !== null,
      adventures: { used: sessionRepository.countSessionsInNamespace(principal.namespaceId), limit: limits.maxSessions },
      resetsAt: nextUtcReset(now).toISOString(),
      connection: grantPaidCallsToday(principal, now.getTime()),
    };
    audit(principal, 'get_usage', startedAt, 'ok');
    const lines = [
      `Tier: ${usage.tier}.`,
      `Text: ${remaining(usage.text.used, usage.text.limit)} today.`,
      `Pictures: ${usage.picturesPaused ? 'paused for today' : remaining(usage.pictures.used, usage.pictures.limit)}.`,
      `Adventures: ${remaining(usage.adventures.used, usage.adventures.limit)}.`,
      `This connection: ${remaining(usage.connection.used, usage.connection.limit)} assistant actions today.`,
      `Resets at ${usage.resetsAt}.`,
    ];
    return {
      content: [{ type: 'text', text: lines.join('\n') }],
      structuredContent: usage,
    };
  });
};
