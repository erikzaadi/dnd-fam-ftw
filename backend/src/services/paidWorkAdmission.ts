import type { UsageAttribution } from '../lib/usageContext.js';
import type { LimitReachedResponse } from '../types.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { checkPictureBudget, checkTextBudget, getEffectiveLimits } from './usageLimitService.js';

// Paid-work admission: whether a realm may start work that spends AI budget, decided
// once where the work enters (a website route, read-aloud, an assistant tool). Each
// adapter renders the structured refusal its own way (HTTP status, MCP tool error).
//
// What stays elsewhere, on purpose:
//   - the provider backstop (checkProviderAdmission, usageRecordingFetch.ts) with its
//     looser thresholds, so work already under way can finish
//   - picture checks right before generation (sceneImageService, automatic turn images)
//   - the MCP per-grant daily counter (mcp/admission.ts): a write, not a quota check
//   - the per-adventure turn cap (turnActionInput.ts)
// Admission reads the attribution decided at the entry point (createUsageContext) and
// never resolves the owner itself.

export type PaidWorkCheck = 'owner' | 'text' | 'picture';

const REALM_OWNER_MISSING_MESSAGE = 'This realm is being set up. Ask the site operator to finish it, then try again.';

// The checks each kind runs at entry, in order. Moving a check or adding one changes
// what players see: name it as a behaviour change.
const POLICY = {
  // Website routes that start AI work. A realm without a valid owner gets a clear
  // refusal before the provider backstop would refuse mid-request.
  website: ['owner', 'text'],
  // Player summaries, asked for over GET: the adventure so far, and a hero's past
  // adventure (admitted only once there are turns to summarize).
  summary: ['owner', 'text'],
  history_summary: ['owner', 'text'],
  // Read-aloud: no early owner refusal (the backstop refuses).
  tts: ['text'],
  // Assistant (MCP) tools. The per-grant counter runs after these (mcp/admission.ts).
  assistant: ['owner', 'text'],
  // An assistant scene picture: the image brief spends text, the painting a picture.
  assistant_image: ['owner', 'text', 'picture'],
  // Hero portraits started when an adventure turns pictures on: skipped quietly
  // (the setting still changes) when refused.
  portraits: ['owner', 'picture'],
} as const satisfies Record<string, readonly PaidWorkCheck[]>;

export type PaidWorkKind = keyof typeof POLICY;

export type PaidWorkRefusal =
  | LimitReachedResponse
  | { error: 'realm_owner_missing'; message: string };

export type PaidWorkAdmission = { ok: true } | { ok: false; refusal: PaidWorkRefusal };

// The realm the work is for, as the entry point's usage context sees it.
export type PaidWorkRealm = { namespaceId: string; attribution?: UsageAttribution };

export const admitPaidWork = (kind: PaidWorkKind, realm: PaidWorkRealm, now: Date = new Date()): PaidWorkAdmission => {
  for (const check of POLICY[kind]) {
    if (check === 'owner' && realm.attribution === 'unresolved') {
      return { ok: false, refusal: { error: 'realm_owner_missing', message: REALM_OWNER_MISSING_MESSAGE } };
    }
    if (check === 'text' || check === 'picture') {
      const budget = check === 'text'
        ? checkTextBudget(realm.namespaceId, { now })
        : checkPictureBudget(realm.namespaceId, { now });
      if (budget) {
        return { ok: false, refusal: budget };
      }
    }
  }
  return { ok: true };
};

// One status per refusal code, for the website and assistant adventure creation alike.
const REFUSAL_STATUS: Record<string, number> = {
  limit_reached: 429,
  token_daily_limit: 429,
  session_limit: 403,
  realm_owner_missing: 503,
  paid_tools_disabled: 503,
};

export const refusalStatus = (code: string): number => REFUSAL_STATUS[code] ?? 429;

// HTTP status for a refusal.
export const paidWorkRefusalStatus = (refusal: PaidWorkRefusal): number => refusalStatus(refusal.error);

export type AdventureCapRefusal = { error: 'session_limit'; limit: number; message: string };

// The realm's adventure cap (separate from daily usage). Synchronous, so it can run in
// the same transaction as the insert. Adventures in the realm count; a pending
// assistant reservation does not.
export const checkAdventureCap = (namespaceId: string): AdventureCapRefusal | null => {
  const { maxSessions } = getEffectiveLimits(namespaceId);
  if (maxSessions === null || sessionRepository.countSessionsInNamespace(namespaceId) < maxSessions) {
    return null;
  }
  return {
    error: 'session_limit',
    limit: maxSessions,
    message: `Your group has reached its limit of ${maxSessions} adventure(s). Delete an old adventure to start a new one.`,
  };
};

// Thrown from inside an adventure insert when the realm is already at its cap.
export class AdventureCapReached extends Error {
  constructor(readonly refusal: AdventureCapRefusal) {
    super(refusal.message);
    this.name = 'AdventureCapReached';
  }
}

// For the insert transaction: the count and the insert happen together, so two
// creators can never both take the last slot.
export const assertAdventureCap = (namespaceId: string): void => {
  const refusal = checkAdventureCap(namespaceId);
  if (refusal) {
    throw new AdventureCapReached(refusal);
  }
};
