import { getConfig } from '../config/env.js';
import { authChallengeRepository } from '../repositories/authChallengeRepository.js';
import type { McpPrincipal } from '../services/accessTokenService.js';
import { getUsageContext } from '../lib/usageContext.js';
import { admitPaidWork } from '../services/paidWorkAdmission.js';

const DAY_MS = 24 * 60 * 60 * 1000;

const grantBucket = (principal: McpPrincipal): string => `mcp-paid:${principal.grantId}`;
const dayStart = (now: number): number => Math.floor(now / DAY_MS) * DAY_MS;

// This grant's assistant actions today and its ceiling, read without counting (get_usage).
// Refused attempts past the ceiling still count, so used is capped at the ceiling.
export const grantPaidCallsToday = (principal: McpPrincipal, now: number = Date.now()): { used: number; limit: number } => {
  const limit = getConfig().MCP_DAILY_PAID_CALLS_PER_TOKEN;
  return { used: Math.min(authChallengeRepository.readRateLimit(grantBucket(principal), dayStart(now)), limit), limit };
};

export type McpAdmission = { ok: true } | { ok: false; code: string; message: string };

// Admission for tools that spend AI budget. The namespace's daily usage budget is the
// same one the website uses; the per-grant daily ceiling (one personal token, or one
// connected assistant) bounds a misbehaving host.
// Every attempt counts, including ones that later fail.
export const admitPaidCall = (principal: McpPrincipal, now: number = Date.now(), kind: 'assistant' | 'assistant_image' = 'assistant'): McpAdmission => {
  const ceiling = getConfig().MCP_DAILY_PAID_CALLS_PER_TOKEN;
  if (ceiling === 0) {
    return { ok: false, code: 'paid_tools_disabled', message: 'Playing through an assistant is paused on this server right now. Reading adventures still works.' };
  }
  // An ownerless realm is refused here, before the grant counter, so it uses up no attempt.
  const admission = admitPaidWork(kind, { namespaceId: principal.namespaceId, attribution: getUsageContext()?.attribution }, new Date(now));
  if (!admission.ok) {
    const { refusal } = admission;
    // Picture refusals keep the code assistants already know.
    const code = refusal.error === 'limit_reached' && refusal.kind === 'pictures' ? 'picture_limit' : refusal.error;
    return { ok: false, code, message: refusal.message };
  }
  const count = authChallengeRepository.incrementRateLimit(grantBucket(principal), dayStart(now));
  if (count > ceiling) {
    return { ok: false, code: 'token_daily_limit', message: `This token reached its ${ceiling} assistant actions for today. It resets at midnight UTC.` };
  }
  return { ok: true };
};
