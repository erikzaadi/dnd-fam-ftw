import { getConfig } from '../config/env.js';
import { oauthGrantRepository } from '../repositories/oauthGrantRepository.js';
import { PRUNE_ENDED_GRANTS_AFTER_MS } from './tokenService.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

// Grants last used (or, never used, made) before this moment count as unused.
export const unusedSince = (days: number, now: number): number => now - days * DAY_MS;

export function runOAuthMaintenance(now: number = Date.now()): void {
  const days = getConfig().MCP_OAUTH_IDLE_DAYS;
  if (days > 0) {
    for (const grant of oauthGrantRepository.revokeUnused(unusedSince(days, now), now)) {
      console.log(`[OAuth] Grant ${grant.id} revoked: unused for ${days} days`);
    }
  }
  oauthGrantRepository.prune(now, now - PRUNE_ENDED_GRANTS_AFTER_MS);
}

let maintenanceTimer: ReturnType<typeof setInterval> | null = null;

// Runs while MCP_OAUTH_ENABLED is off too, like disconnecting by hand.
export function startOAuthMaintenance(): void {
  if (maintenanceTimer) {
    return;
  }
  const run = () => {
    try {
      runOAuthMaintenance();
    } catch (err) {
      console.warn(`[OAuth] Maintenance failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  run();
  maintenanceTimer = setInterval(run, HOUR_MS);
  maintenanceTimer.unref();
}
