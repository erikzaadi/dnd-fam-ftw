/**
 * Unified management CLI for dnd-fam-ftw.
 *
 * Usage:
 *   npm run cli -- <resource> [sub-command] [args...] [--json]
 *
 * Resources:
 *   users           list | add <email> [name] | remove <email> [--with-adventures] | set-primary <e> <ns>
 *                   mcp-access <email> [on|off|default] | mcp-list [--json] | mcp-revoke <email>
 *   namespaces      list | create <name> | rename <id> <name> | delete <id>
 *                   sessions <id> | assign-session <sessionId> <nsId>
 *                   add-user <nsId> <email> | set-limits <id> [--max-sessions N] [--max-turns N]
 *                   owners [--apply] [--json] | set-owner <nsId> <email>
 *                   tier <id> [free|supporter|unlimited]
 *   sessions        list [--json] | nuke | seed | export | import | regenerate-dm-prep <id>
 *   metrics         [--json] [--since <ISO date>] | newcomers --since <ISO date> [--json] | usage [--json] [--since <ISO date>] [--namespace <id>] [--by-owner] [--owner-user-id <id>]
 *                   | narration [--json|--format csv] [--failed-only] [--namespace <id>] [--session <id>] [--since <ISO date>]
 *                   | invites [--json] [--since <ISO date>]
 *                   | devices [--json] [--since <ISO date>]
 *   invite-requests list [--json] | approve <email> [--namespace <name>] | clear
 *   limit-requests  list [--status <s>] [--json] | approve <id> [--tier <tier>] | deny <id>
 *   mcp-requests    list [--status <s>] [--json] | approve <id> | deny <id>
 *   mcp-grants      list [--email <e>] [--json] | revoke <id> | revoke-unused [--days <n>] [--dry-run] [--json]
 *   email-outbox    list [--status <s>] [--json] | retry <id> | send-test <address> | owner-report --subject <s> --key <k> < body
 *   donations       list [--outcome <o>] [--since <ISO date>] [--json]
 */

import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import fs from 'fs';
import { text as readText } from 'stream/consumers';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '../../../.env'), quiet: true });

import Database from 'libsql';
import { inviteRequestRepository } from '../repositories/inviteRequestRepository.js';
import { namespaceRepository } from '../repositories/namespaceRepository.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { initializeDatabase } from '../persistence/database.js';
import { adventureArchive, ArchiveImportError, type ImportReport } from '../archive/adventureArchive.js';
import { StorySummaryService } from '../services/storySummaryService.js';
import { getConfig } from '../config/env.js';
import { emailOutboxRepository, type EmailOutboxStatus } from '../repositories/emailOutboxRepository.js';
import { limitRequestRepository, type LimitRequestStatus } from '../repositories/limitRequestRepository.js';
import { accessTokenRepository } from '../repositories/accessTokenRepository.js';
import { oauthGrantRepository, type OAuthGrantListItem } from '../repositories/oauthGrantRepository.js';
import { unusedSince } from '../oauth/maintenance.js';
import { userRepository } from '../repositories/userRepository.js';
import { kofiPaymentRepository, type KofiPaymentOutcome } from '../repositories/kofiPaymentRepository.js';
import { toSqliteTimestamp } from '../repositories/usageRepository.js';
import { getEmailProvider } from '../providers/email/emailProviderFactory.js';
import { USAGE_TIERS, getEffectiveLimits, getNamespaceTier, isUsageTier, tierLabel } from '../services/usageLimitService.js';
import { isMcpEligible } from '../services/accessTokenService.js';
import { mcpAccessRequestService } from '../services/mcpAccessRequestService.js';
import { mcpAccessRequestRepository, type McpAccessRequestStatus } from '../repositories/mcpAccessRequestRepository.js';
import { applyProposedOwners, buildOwnershipReport } from '../realms/ownershipReport.js';
import { addMember, deleteRealm, removeMember, setNamespaceOwner, setPrimary } from '../services/realmAdmin.js';
import { namespaceInviteRepository } from '../repositories/namespaceInviteRepository.js';
import { realmAccess } from '../realms/access.js';
import { accountService } from '../services/accountService.js';
import { deleteAdventure } from '../archive/adventureDeletion.js';
import { deviceMetrics } from '../services/devicePairingService.js';
import { enqueueOwnerReport } from '../services/emailService.js';
import { ONBOARDING_TEMPLATE_SESSION_ID } from './seedOnboarding.js';

const [, , resource, subcommand, ...rest] = process.argv;
const allArgs = [subcommand, ...rest].filter(Boolean);
const jsonMode = process.argv.includes('--json') || process.argv.includes('-j');
const positional = allArgs.filter(a => a !== '--json' && a !== '-j' && !a.startsWith('--')).slice(1);

function parseArgValue(arg: string | undefined): string | undefined {
  if (!arg) {
    return undefined;
  }
  if (arg.includes('=')) {
    return arg.split('=').slice(1).join('=');
  }
  const idx = allArgs.indexOf(arg);
  return idx >= 0 ? allArgs[idx + 1] : undefined;
}

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

function csvCell(value: unknown): string {
  if (value == null) {
    return '';
  }
  const text = String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function writeCsv(rows: Record<string, unknown>[], columns: string[]): void {
  process.stdout.write(columns.join(',') + '\n');
  for (const row of rows) {
    process.stdout.write(columns.map(column => csvCell(row[column])).join(',') + '\n');
  }
}

initializeDatabase();

switch (resource) {

// ── users ─────────────────────────────────────────────────────────────────────

case 'users': {
  switch (subcommand) {
  case 'list': {
    const users = userRepository.listUsers();
    if (jsonMode) {
      process.stdout.write(JSON.stringify(users, null, 2) + '\n');
    } else if (users.length === 0) {
      console.log('No users found.');
    } else {
      const col = (s: string | number, w: number) => String(s).padEnd(w);
      console.log(`\n${col('Email', 35)} ${col('Primary NS', 22)} ${col('All Namespaces', 35)} ${col('Role', 8)} ${col('Created', 22)} Last Login`);
      console.log('-'.repeat(140));
      for (const u of users) {
        const allNs = u.namespaces.map(n => n.name).join(', ') || u.namespace_name;
        console.log(`${col(u.email, 35)} ${col(u.namespace_name, 22)} ${col(allNs, 35)} ${col(u.role, 8)} ${col(u.created_at, 22)} ${u.lastLogin ?? 'never'}`);
      }
      console.log();
    }
    break;
  }
  case 'add': {
    const [email, namespaceName] = positional;
    if (!email) {
      fail('Usage: cli users add <email> [namespace-name]');
    }
    const existing = userRepository.getUserByEmail(email);
    if (existing) {
      console.error(`User already exists: ${email} (namespace: ${existing.namespace_id})`);
      process.exit(1);
    }
    let addResult: { userId: string; namespaceId: string };
    if (namespaceName) {
      const existingNs = namespaceRepository.getNamespaceByName(namespaceName);
      if (existingNs) {
        addResult = accountService.createUserInExistingNamespace(email, existingNs.id);
        console.log(`Created user: ${email} (added to existing namespace: ${existingNs.name})`);
      } else {
        addResult = accountService.createUser(email, namespaceName);
        console.log(`Created user: ${email} (created new namespace: ${namespaceName})`);
      }
    } else {
      addResult = accountService.createUser(email);
      console.log(`Created user: ${email}`);
    }
    console.log(`  userId:      ${addResult.userId}`);
    console.log(`  namespaceId: ${addResult.namespaceId}`);
    break;
  }
  case 'remove': {
    const [email] = positional;
    if (!email) {
      fail('Usage: cli users remove <email>');
    }
    // Realms the user owns alone go with the account. Their adventures (and images)
    // are only deleted with --with-adventures; shared realms need a new owner first.
    const plan = accountService.planAccountDeletion(email);
    if (!plan.ok) {
      fail(plan.reason);
    }
    const doomedSessions = plan.deleteNamespaceIds.flatMap(id => sessionRepository.listSessionsInNamespace(id));
    if (doomedSessions.length > 0) {
      if (!process.argv.includes('--with-adventures')) {
        fail(`Deleting ${email} also deletes their realm(s) ${plan.deleteNamespaceIds.join(', ')} with ${doomedSessions.length} adventure(s). Re-run with --with-adventures to confirm.`);
      }
      for (const session of doomedSessions) {
        await deleteAdventure(session.id);
      }
      console.log(`Deleted ${doomedSessions.length} adventure(s)`);
    }
    const deleted = accountService.deleteUser(email);
    if (!deleted.ok) {
      fail(deleted.reason);
    }
    console.log(`Deleted user: ${email}`);
    if (deleted.deletedNamespaceIds.length > 0) {
      console.log(`  Deleted realm(s): ${deleted.deletedNamespaceIds.join(', ')}`);
    }
    break;
  }
  case 'set-primary': {
    const [email, namespaceId] = positional;
    if (!email || !namespaceId) {
      fail('Usage: cli users set-primary <email> <namespaceId>');
    }
    const result = setPrimary(email, namespaceId);
    if (result.ok) {
      console.log(`Updated primary namespace for ${email} to ${namespaceId}`);
    } else {
      console.error(`Error: ${result.reason}`);
      process.exit(1);
    }
    break;
  }
  // MCP access override. 'default' leaves it to the realm tier (MCP_DEFAULT_TIERS).
  // Off blocks the user's tokens immediately; they stay listed on the Access tokens
  // page so the user can still revoke them.
  case 'mcp-access': {
    const [email, value] = positional;
    if (!email || (value !== undefined && value !== 'on' && value !== 'off' && value !== 'default')) {
      fail('Usage: cli users mcp-access <email> [on|off|default]');
    }
    const user = userRepository.getUserByEmail(email);
    if (!user) {
      fail(`User not found: ${email}`);
    }
    if (value !== undefined) {
      userRepository.setMcpAccess(user.id, value);
      // An on or off decision also answers any open "Request assistant access".
      if (value !== 'default' && mcpAccessRequestRepository.resolveOpenForUser(user.id, value === 'on' ? 'approved' : 'denied', Date.now())) {
        console.log(`Closed their open assistant access request as ${value === 'on' ? 'approved' : 'denied'}.`);
      }
    }
    console.log(`MCP access override for ${user.email}: ${userRepository.getMcpAccess(user.id)}`);
    for (const ns of realmAccess.realmsFor(user.id)) {
      const tier = getNamespaceTier(ns.id);
      console.log(`  ${ns.name.padEnd(30)} ${tier.padEnd(10)} ${isMcpEligible(user.id, ns.id) ? 'can use MCP' : 'no MCP'}`);
    }
    if (!getConfig().MCP_ENABLED) {
      console.log('Note: MCP_ENABLED is not true in this environment, so the endpoint stays closed.');
    } else {
      console.log(`Realm tiers with MCP by default: ${getConfig().MCP_DEFAULT_TIERS.join(', ') || 'none'}`);
    }
    break;
  }
  case 'mcp-list': {
    const now = Date.now();
    const users = userRepository.listMcpOverrides().map(u => ({
      ...u,
      activeTokens: accessTokenRepository.countActiveForUser(u.id, now),
    }));
    if (jsonMode) {
      process.stdout.write(JSON.stringify(users, null, 2) + '\n');
    } else if (users.length === 0) {
      console.log('No users have an MCP access override.');
    } else {
      for (const u of users) {
        console.log(`${u.email.padEnd(35)} ${u.access.padEnd(4)} active tokens: ${u.activeTokens}`);
      }
    }
    if (!jsonMode) {
      console.log(`Everyone else follows their realm tier: ${getConfig().MCP_DEFAULT_TIERS.join(', ') || 'none'}`);
    }
    break;
  }
  case 'mcp-revoke': {
    const [email] = positional;
    if (!email) {
      fail('Usage: cli users mcp-revoke <email>');
    }
    const user = userRepository.getUserByEmail(email);
    if (!user) {
      fail(`User not found: ${email}`);
    }
    const revoked = accessTokenRepository.revokeAllForUser(user.id, Date.now());
    const disconnected = oauthGrantRepository.revokeAllForUser(user.id, Date.now());
    console.log(`Revoked ${revoked} token(s) and ${disconnected} connected assistant(s) for ${user.email}`);
    break;
  }
  default:
    console.log(`
users <sub-command>
  list                    List all users with primary and all accessible namespaces
  add <email> [name]      Create a new user (and their namespace)
  remove <email> [--with-adventures]  Delete a user and the realms they own alone (refused while they own a shared realm)
  set-primary <e> <ns>    Change a user's primary namespace
  mcp-access <e> [on|off] Show or change MCP pilot access (assistant access tokens)
  mcp-list                List users with MCP access and their active token counts
  mcp-revoke <email>      Revoke all of a user's MCP access tokens

Options:
  --json   Output as JSON (list only)
`);
  }
  break;
}

// ── namespaces ────────────────────────────────────────────────────────────────

case 'namespaces': {
  switch (subcommand) {
  case 'list': {
    const ns = namespaceRepository.listNamespaces();
    if (jsonMode) {
      process.stdout.write(JSON.stringify(ns, null, 2) + '\n');
    } else if (ns.length === 0) {
      console.log('No namespaces found.');
    } else {
      const col = (s: string | number, w: number) => String(s).padEnd(w);
      console.log(`\n${col('ID', 12)} ${col('Name', 24)} ${col('Owner', 30)} ${col('Tier', 26)} ${col('Users', 7)} ${col('Sessions', 10)} ${col('Limits', 22)} Created`);
      console.log('-'.repeat(153));
      for (const n of ns) {
        const limits = [
          n.max_sessions != null ? `sess<=${n.max_sessions}` : null,
          n.max_turns != null ? `turns<=${n.max_turns}` : null,
        ].filter(Boolean).join(', ') || 'tier default';
        const tier = n.tier_expires_at != null
          ? `${n.tier}${n.tier_expires_at <= Date.now() ? ' (expired)' : ` until ${new Date(n.tier_expires_at).toISOString().slice(0, 10)}`}`
          : n.tier;
        const owner = n.owner_email ?? (n.id === 'local' ? '(system)' : '(none)');
        console.log(`${col(n.id, 12)} ${col(n.name, 24)} ${col(owner, 30)} ${col(tier, 26)} ${col(n.user_count, 7)} ${col(n.session_count, 10)} ${col(limits, 22)} ${n.created_at}`);
      }
      console.log();
    }
    break;
  }
  case 'create': {
    const [name] = positional;
    if (!name) {
      fail('Usage: cli namespaces create <name>');
    }
    const { namespaceId } = namespaceRepository.createNamespace(name);
    console.log(`Created namespace: "${name}"\n  namespaceId: ${namespaceId}`);
    console.log('  It has no owner yet: the first member you add (namespaces add-user) becomes its owner.');
    break;
  }
  // Read-only ownership report. --apply sets only the proposed owners (a sole member
  // who also has the namespace as primary); everything else needs set-owner.
  case 'owners': {
    const apply = process.argv.includes('--apply');
    if (apply) {
      const applied = applyProposedOwners();
      console.log(`Applied ${applied} proposed owner(s).`);
    }
    const report = buildOwnershipReport();
    if (jsonMode) {
      process.stdout.write(JSON.stringify(report, null, 2) + '\n');
      break;
    }
    const col = (s: string | number, w: number) => String(s).padEnd(w);
    console.log(`\n${col('ID', 12)} ${col('Name', 22)} ${col('Status', 14)} ${col('Owner / proposed', 32)} ${col('Members', 8)} ${col('Primary refs', 13)} Reason`);
    console.log('-'.repeat(130));
    for (const row of report) {
      const who = row.ownerEmail ?? row.proposedOwner?.email ?? '-';
      console.log(`${col(row.namespaceId, 12)} ${col(row.name, 22)} ${col(row.status, 14)} ${col(who, 32)} ${col(row.members.length, 8)} ${col(row.primaryReferences, 13)} ${row.reason ?? ''}`);
      if (row.status === 'unresolved' && row.members.length > 1) {
        for (const member of row.members) {
          console.log(`${' '.repeat(49)}- ${member.email}${member.isPrimary ? ' (primary)' : ''}`);
        }
      }
    }
    const open = report.filter(row => row.status !== 'ok').length;
    console.log(`\n${open === 0 ? 'All namespaces have a valid owner.' : `${open} namespace(s) need attention. Use --apply for proposed owners, set-owner for the rest.`}\n`);
    break;
  }
  // Operator mapping for unresolved namespaces, and ownership transfer. The new owner
  // must already be a member.
  case 'set-owner': {
    const [nsId, email] = positional;
    if (!nsId || !email) {
      fail('Usage: cli namespaces set-owner <namespaceId> <email>');
    }
    const result = setNamespaceOwner(nsId, email);
    if (!result.ok) {
      fail(result.reason);
    }
    console.log(result.previousOwnerUserId && result.previousOwnerUserId !== result.userId
      ? `Transferred ownership of ${nsId} to ${email}`
      : `Owner of ${nsId} is ${email}`);
    break;
  }
  case 'rename': {
    const [id, newName] = positional;
    if (!id || !newName) {
      fail('Usage: cli namespaces rename <id> <new-name>');
    }
    const ok = namespaceRepository.renameNamespace(id, newName);
    if (ok) {
      console.log(`Renamed namespace ${id} to "${newName}"`);
    } else {
      console.error(`Namespace not found: ${id}`);
      process.exit(1);
    }
    break;
  }
  case 'delete': {
    const [id] = positional;
    if (!id) {
      fail('Usage: cli namespaces delete <id>');
    }
    const result = deleteRealm(id);
    if (result.ok) {
      console.log(`Deleted namespace: ${id}`);
    } else {
      console.error(`Cannot delete: ${result.reason}`);
      process.exit(1);
    }
    break;
  }
  case 'sessions': {
    const [id] = positional;
    if (!id) {
      fail('Usage: cli namespaces sessions <namespace-id>');
    }
    const ns = namespaceRepository.getNamespaceById(id);
    if (!ns) {
      console.error(`Namespace not found: ${id}`);
      process.exit(1);
    }
    const sessions = sessionRepository.listSessionsInNamespace(id);
    if (jsonMode) {
      process.stdout.write(JSON.stringify(sessions, null, 2) + '\n');
    } else if (sessions.length === 0) {
      console.log(`No sessions in namespace "${ns.name}" (${id})`);
    } else {
      const col = (s: string | number, w: number) => String(s).padEnd(w);
      console.log(`\nSessions in "${ns.name}" (${id}):`);
      console.log(`${col('ID', 12)} ${col('Name', 28)} ${col('Turn', 6)} Created`);
      console.log('-'.repeat(65));
      for (const s of sessions) {
        console.log(`${col(s.id, 12)} ${col(s.displayName, 28)} ${col(s.turn, 6)} ${s.createdAt}`);
      }
      console.log();
    }
    break;
  }
  case 'assign-session': {
    const [sessionId, nsId] = positional;
    if (!sessionId || !nsId) {
      fail('Usage: cli namespaces assign-session <sessionId> <namespaceId>');
    }
    const ns = namespaceRepository.getNamespaceById(nsId);
    if (!ns) {
      console.error(`Namespace not found: ${nsId}`);
      process.exit(1);
    }
    const ok = sessionRepository.assignSessionToNamespace(sessionId, nsId);
    if (ok) {
      console.log(`Assigned session ${sessionId} to namespace "${ns.name}" (${nsId})`);
    } else {
      console.error(`Session not found: ${sessionId}`);
      process.exit(1);
    }
    break;
  }
  case 'add-user': {
    const [nsId, email] = positional;
    if (!nsId || !email) {
      fail('Usage: cli namespaces add-user <namespaceId> <email>');
    }
    const result = addMember(email, nsId);
    if (result.ok) {
      console.log(`Granted ${email} access to namespace ${nsId}`);
    } else {
      console.error(`Error: ${result.reason}`);
      process.exit(1);
    }
    break;
  }
  case 'remove-user': {
    const [nsId, email] = positional;
    if (!nsId || !email) {
      fail('Usage: cli namespaces remove-user <namespaceId> <email>');
    }
    const result = removeMember(email, nsId);
    if (result.ok) {
      console.log(`Removed ${email} access to namespace ${nsId}`);
      if (!result.hasMemberships) {
        console.log(`  ${email} is no longer a member of any realm.`);
      } else if (result.primaryNamespaceId !== nsId) {
        console.log(`  Primary realm: ${result.primaryNamespaceId}`);
      }
    } else {
      console.error(`Error: ${result.reason}`);
      process.exit(1);
    }
    break;
  }
  case 'set-limits': {
    const [id] = positional;
    if (!id) {
      fail('Usage: cli namespaces set-limits <id> [--max-sessions N] [--max-turns N]');
    }
    const ns = namespaceRepository.getNamespaceById(id);
    if (!ns) {
      console.error(`Namespace not found: ${id}`);
      process.exit(1);
    }
    const maxSessionsArg = allArgs.find(a => a.startsWith('--max-sessions'));
    const maxTurnsArg = allArgs.find(a => a.startsWith('--max-turns'));
    const parseLimit = (arg: string | undefined): number | null | undefined => {
      if (!arg) {
        return undefined;
      }
      const val = arg.includes('=') ? arg.split('=')[1] : allArgs[allArgs.indexOf(arg) + 1];
      if (val === 'null' || val === 'unlimited') {
        return null;
      }
      const n = parseInt(val, 10);
      return isNaN(n) ? undefined : n;
    };
    const maxSessions = parseLimit(maxSessionsArg);
    const maxTurns = parseLimit(maxTurnsArg);
    if (maxSessions === undefined && maxTurns === undefined) {
      const limits = namespaceRepository.getNamespaceLimits(id);
      console.log(`Namespace "${ns.name}" (${id}) limits:`);
      console.log(`  max-sessions: ${limits.maxSessions ?? 'tier default'}`);
      console.log(`  max-turns:    ${limits.maxTurns ?? 'tier default'}`);
      break;
    }
    const current = namespaceRepository.getNamespaceLimits(id);
    const newMaxSessions = maxSessions !== undefined ? maxSessions : current.maxSessions;
    const newMaxTurns = maxTurns !== undefined ? maxTurns : current.maxTurns;
    namespaceRepository.setNamespaceLimits(id, newMaxSessions, newMaxTurns);
    console.log(`Updated limits for "${ns.name}" (${id}):`);
    console.log(`  max-sessions: ${newMaxSessions ?? 'tier default'}`);
    console.log(`  max-turns:    ${newMaxTurns ?? 'tier default'}`);
    break;
  }
  case 'tier': {
    const [id, tier] = positional;
    if (!id) {
      fail(`Usage: cli namespaces tier <id> [${USAGE_TIERS.join('|')}]`);
    }
    const ns = namespaceRepository.getNamespaceById(id);
    if (!ns) {
      fail(`Namespace not found: ${id}`);
    }
    if (!tier) {
      const effective = getEffectiveLimits(id);
      const format = (value: number | null) => value ?? 'unlimited';
      console.log(`Namespace "${ns.name}" (${id}): ${effective.tier} (${tierLabel(effective.tier)})`);
      if (effective.tierExpiresAt !== null) {
        console.log(`  expires:          ${new Date(effective.tierExpiresAt).toISOString()} (then free)`);
      }
      console.log(`  text credits/day: ${format(effective.textCreditsPerDay)}`);
      console.log(`  pictures/day:     ${format(effective.picturesPerDay)}`);
      console.log(`  max-sessions:     ${format(effective.maxSessions)}`);
      console.log(`  max-turns:        ${format(effective.maxTurns)}`);
      break;
    }
    if (!isUsageTier(tier)) {
      fail(`Unknown tier "${tier}". Use one of: ${USAGE_TIERS.join(', ')}`);
    }
    namespaceRepository.setNamespaceTier(id, tier);
    console.log(`Namespace "${ns.name}" (${id}) is now ${tier} (${tierLabel(tier)}), with no expiry.`);
    break;
  }
  default:
    console.log(`
namespaces <sub-command> [args]
  list                                List all namespaces with user and session counts
  create <name>                       Create a standalone namespace
  rename <id> <new-name>              Rename a namespace
  delete <id>                         Delete a namespace with no members or sessions
  sessions <id>                       List sessions in a namespace
  assign-session <sessionId> <nsId>   Move a session to a namespace
  add-user <nsId> <email>             Grant user access to a namespace
  remove-user <nsId> <email>          Remove user access from a namespace (not the owner; moves their primary realm)
  owners [--apply]                    Ownership report; --apply sets only the proposed owners
  set-owner <nsId> <email>            Set or transfer the owner (must be a member)
  set-limits <id> [--max-sessions N] [--max-turns N]  Set or view per-namespace overrides (null = tier default)
  tier <id> [free|supporter|unlimited]  View effective limits or change the usage tier (clears any donation expiry)

Options:
  --json   Output as JSON (list, sessions and owners only)

Examples:
  cli namespaces list
  cli namespaces create "Family Night"
  cli namespaces add-user abc123 someone@gmail.com
  cli namespaces remove-user abc123 someone@gmail.com
  cli namespaces set-limits abc123 --max-sessions 5 --max-turns 50
  cli namespaces set-limits abc123 --max-sessions null
`);
  }
  break;
}

// ── sessions ──────────────────────────────────────────────────────────────────

case 'sessions': {
  switch (subcommand) {
  case 'list': {
    const dbPath = path.resolve(getConfig().SQLITE_DB_PATH);
    const db = new Database(dbPath, { readonly: true });
    const sessions = db.prepare('SELECT * FROM sessions').all() as { id: string }[];
    const characters = db.prepare('SELECT * FROM characters').all() as { id: string; sessionId: string }[];
    const inventory = db.prepare('SELECT * FROM inventory').all() as { characterId: string }[];
    const history = db.prepare('SELECT * FROM turn_history').all() as { sessionId: string }[];
    db.close();
    if (jsonMode) {
      const nested = sessions.map(s => ({
        ...s,
        characters: characters
          .filter(c => c.sessionId === s.id)
          .map(c => ({ ...c, inventory: inventory.filter(i => i.characterId === c.id) })),
        history: history.filter(h => h.sessionId === s.id),
      }));
      process.stdout.write(JSON.stringify(nested, null, 2) + '\n');
    } else {
      console.log(`\n=== SESSIONS ===`);
      console.table(sessions);
      console.log('\n=== CHARACTERS ===');
      console.table(characters);
      console.log('\n=== INVENTORY ===');
      console.table(inventory);
      console.log('\n=== TURN HISTORY ===');
      console.table(history);
    }
    break;
  }
  case 'nuke': {
    const dbPath = path.resolve(getConfig().SQLITE_DB_PATH);
    const db = new Database(dbPath);
    const tables = ['turn_choices', 'turn_history', 'inventory', 'characters', 'history', 'sessions'];
    const nuke = db.transaction(() => {
      for (const table of tables) {
        const { changes } = db.prepare(`DELETE FROM ${table}`).run();
        console.log(`- ${table}: ${changes} rows deleted`);
      }
    });
    console.log(`Nuking all sessions in ${dbPath}...`);
    nuke();
    db.close();
    console.log('Done.');
    break;
  }
  case 'seed': {
    // seed is a large standalone script - invoke it directly
    // Shift arguments so the script sees its own "cli" as arg[1]
    process.argv = [process.argv[0], process.argv[1], ...rest];
    await import('./seedSessions.js');
    break;
  }
  case 'export': {
    const sessionFilter = parseArgValue(allArgs.find(a => a === '--session' || a.startsWith('--session=')));
    const nsFilter = parseArgValue(allArgs.find(a => a === '--namespace' || a.startsWith('--namespace=')));
    const outputFile = parseArgValue(allArgs.find(a => a === '--output' || a.startsWith('--output=')));

    const archive = adventureArchive.export({ adventureId: sessionFilter, realmId: nsFilter });
    if (sessionFilter && archive.sessions.length === 0) {
      fail(`Session not found: ${sessionFilter}`);
    }
    const output = JSON.stringify(archive, null, 2);

    if (outputFile) {
      fs.writeFileSync(outputFile, output, 'utf-8');
      console.error(`Exported ${archive.sessions.length} session(s) to ${outputFile}`);
    } else {
      process.stdout.write(output + '\n');
    }
    break;
  }
  case 'import': {
    const [inputFile] = positional;
    if (!inputFile) {
      fail('Usage: cli sessions import <file.json> [--namespace-id <id>] [--allow-drop]');
    }
    const targetNsId = parseArgValue(allArgs.find(a => a === '--namespace-id' || a.startsWith('--namespace-id=')));

    let data: unknown;
    try {
      data = JSON.parse(fs.readFileSync(inputFile, 'utf-8'));
    } catch (err) {
      fail(`Failed to read ${inputFile}: ${err}`);
    }

    let report: ImportReport;
    try {
      report = adventureArchive.import(data, { targetRealm: targetNsId, allowDrop: allArgs.includes('--allow-drop') });
    } catch (err) {
      if (err instanceof ArchiveImportError) {
        fail(err.message);
      }
      throw err;
    }
    for (const adventure of report.adventures) {
      const idNote = adventure.oldId !== adventure.newId ? ` (old ID: ${adventure.oldId} -> new: ${adventure.newId})` : ` (ID: ${adventure.newId})`;
      console.log(`  Imported "${adventure.name}"${idNote} -> namespace: ${adventure.realmId}`);
    }
    for (const field of report.dropped) {
      console.log(`  Dropped unknown field ${field.table}.${field.column}`);
    }
    if (report.defaulted.length > 0) {
      console.log(`  Not in the export, database default used: ${report.defaulted.map(field => `${field.table}.${field.column}`).join(', ')}`);
    }
    console.log(`\nImported ${report.adventures.length} session(s). Images are references only: files are not part of an export.`);
    break;
  }
  case 'regenerate-dm-prep': {
    const [sessionId] = positional;
    if (!sessionId) {
      fail('Usage: cli sessions regenerate-dm-prep <sessionId>');
    }
    const session = await sessionRepository.getSession(sessionId);
    if (!session) {
      fail(`Session not found: ${sessionId}`);
    }
    console.log(`Regenerating DM prep for "${session.displayName}" (${sessionId})...`);
    const brief = await StorySummaryService.generateCampaignBrief(
      sessionId,
      session.worldDescription,
      session.displayName,
      session.difficulty,
      session.gameMode,
    );
    if (brief) {
      console.log('\nDone. New DM prep:\n');
      console.log(brief);
    } else {
      console.error('Failed to generate DM prep.');
      process.exit(1);
    }
    break;
  }
  default:
    console.log(`
sessions <sub-command>
  list [--json]                                         List all sessions, characters, inventory, and turn history
  nuke                                                  Delete all sessions and their data (dev only)
  seed                                                  Seed example sessions (dev only, idempotent)
  export [--session <id>] [--namespace <id>] [--output <file>]   Export sessions to JSON (stdout if no --output)
  import <file.json> [--namespace-id <id>] [--allow-drop]   Import sessions from a JSON export file (no image files)
  regenerate-dm-prep <sessionId>                        Regenerate the DM campaign brief and encounter seeds using AI
`);
  }
  break;
}

// ── metrics ───────────────────────────────────────────────────────────────────

case 'metrics': {
  if (subcommand === 'usage') {
    // Grouped by namespace by default. --by-owner (or --owner-user-id) groups by the
    // realm owner recorded when each attempt was dispatched; --namespace narrows either.
    interface UsageRow {
      day: string;
      group_id: string | null;
      group_name: string | null;
      attribution: string | null;
      text_calls: number;
      failed_calls: number;
      images: number;
      input_tokens: number;
      output_tokens: number;
      tts_characters: number;
      estimated_cost_usd: number;
    }
    const namespaceFilter = parseArgValue(allArgs.find(a => a === '--namespace' || a.startsWith('--namespace=')));
    const ownerFilter = parseArgValue(allArgs.find(a => a === '--owner-user-id' || a.startsWith('--owner-user-id=')));
    const byOwner = process.argv.includes('--by-owner') || ownerFilter !== undefined;
    const sinceArg = parseArgValue(allArgs.find(a => a === '--since' || a.startsWith('--since=')));
    const since = sinceArg ?? new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const conditions = ['datetime(pu.created_at) >= datetime(?)'];
    const params: string[] = [since];
    if (namespaceFilter) {
      conditions.push('pu.namespace_id = ?');
      params.push(namespaceFilter);
    }
    // Coverage note for owner reports: pre-cutover rows in the same range, any owner.
    const legacyConditions = [...conditions, "pu.attribution = 'legacy_unknown'"];
    const legacyParams = [...params];
    if (ownerFilter) {
      conditions.push('pu.owner_user_id = ?');
      params.push(ownerFilter);
    }
    const groupSelect = byOwner
      ? 'pu.owner_user_id AS group_id, u.email AS group_name, pu.attribution AS attribution'
      : 'pu.namespace_id AS group_id, n.name AS group_name, NULL AS attribution';
    const groupJoin = byOwner ? 'LEFT JOIN users u ON u.id = pu.owner_user_id' : 'LEFT JOIN namespaces n ON n.id = pu.namespace_id';
    const groupBy = byOwner ? 'day, pu.owner_user_id, pu.attribution' : 'day, pu.namespace_id';
    const db = new Database(path.resolve(getConfig().SQLITE_DB_PATH), { readonly: true });
    let rows: UsageRow[];
    let legacyRows = 0;
    let cutover: string | null = null;
    try {
      rows = db.prepare(`
        SELECT
          substr(pu.created_at, 1, 10) AS day,
          ${groupSelect},
          SUM(CASE WHEN pu.kind = 'text' THEN 1 ELSE 0 END) AS text_calls,
          SUM(CASE WHEN pu.success = 0 THEN 1 ELSE 0 END) AS failed_calls,
          SUM(CASE WHEN pu.kind = 'image' THEN COALESCE(pu.image_count, 1) ELSE 0 END) AS images,
          COALESCE(SUM(pu.input_tokens), 0) AS input_tokens,
          COALESCE(SUM(pu.output_tokens), 0) AS output_tokens,
          COALESCE(SUM(pu.tts_characters), 0) AS tts_characters,
          ROUND(COALESCE(SUM(pu.estimated_cost_usd), 0), 4) AS estimated_cost_usd
        FROM provider_usage pu
        ${groupJoin}
        WHERE ${conditions.join(' AND ')}
        GROUP BY ${groupBy}
        ORDER BY day DESC, estimated_cost_usd DESC
      `).all(...params) as UsageRow[];
      if (byOwner) {
        legacyRows = (db.prepare(`SELECT COUNT(*) AS count FROM provider_usage pu WHERE ${legacyConditions.join(' AND ')}`)
          .get(...legacyParams) as { count: number }).count;
        cutover = (db.prepare("SELECT applied_at FROM applied_migrations WHERE name = 'provider_usage_owner_attribution'").get() as { applied_at: string } | undefined)?.applied_at ?? null;
      }
    } catch (err) {
      db.close();
      fail(`Could not read provider usage (has the backend started since upgrading?): ${err instanceof Error ? err.message : String(err)}`);
    }
    db.close();
    const label = (row: UsageRow) => {
      if (!byOwner) {
        return row.group_name ?? row.group_id ?? '(system)';
      }
      if (row.attribution === 'legacy_unknown') {
        return '(before owner tracking)';
      }
      if (row.attribution === 'system' || !row.group_id) {
        return '(system)';
      }
      return row.group_name ?? `${row.group_id} (deleted account)`;
    };
    if (jsonMode) {
      process.stdout.write(JSON.stringify(rows, null, 2) + '\n');
    } else if (rows.length === 0) {
      console.log(`No provider usage recorded since ${since}.`);
    } else {
      console.table(rows.map(row => ({
        day: row.day,
        [byOwner ? 'owner' : 'namespace']: label(row),
        text: row.text_calls,
        images: row.images,
        failed: row.failed_calls,
        tts_chars: row.tts_characters,
        est_usd: row.estimated_cost_usd,
      })));
      const total = rows.reduce((sum, row) => sum + row.estimated_cost_usd, 0);
      console.log(`\nEstimated total since ${since}: $${total.toFixed(2)} (estimates; the provider dashboard is authoritative)`);
    }
    if (byOwner && legacyRows > 0) {
      console.log(`Note: ${legacyRows} provider call(s) in this range predate owner tracking (cutover ${cutover ?? 'unknown'} UTC) and have no owner.`);
    }
    break;
  }

  // Member invitation counts per UTC day: no emails or tokens.
  if (subcommand === 'invites') {
    const sinceArg = parseArgValue(allArgs.find(a => a === '--since' || a.startsWith('--since=')));
    const since = sinceArg ? Date.parse(sinceArg) : Date.now() - 30 * 24 * 60 * 60 * 1000;
    if (Number.isNaN(since)) {
      fail('Usage: cli metrics invites [--since <ISO date>] [--json]');
    }
    const rows = namespaceInviteRepository.dailyStats(since);
    if (jsonMode) {
      process.stdout.write(JSON.stringify(rows, null, 2) + '\n');
    } else if (rows.length === 0) {
      console.log('No invitations in this period.');
    } else {
      console.table(rows);
    }
    break;
  }

  // TV sign-in counts (device pairing): no emails, codes or user agents.
  if (subcommand === 'devices') {
    const sinceArg = parseArgValue(allArgs.find(a => a === '--since' || a.startsWith('--since=')));
    const since = sinceArg ? Date.parse(sinceArg) : Date.now() - 30 * 24 * 60 * 60 * 1000;
    if (Number.isNaN(since)) {
      fail('Usage: cli metrics devices [--since <ISO date>] [--json]');
    }
    const metrics = deviceMetrics(since);
    if (jsonMode) {
      process.stdout.write(JSON.stringify(metrics, null, 2) + '\n');
    } else {
      const { signOuts, ...counts } = metrics;
      console.table(counts);
      console.log(`Sign-outs by reason: ${Object.entries(signOuts).map(([reason, n]) => `${reason} ${n}`).join(', ') || 'none'}`);
    }
    break;
  }

  // How far users created since --since got in their primary realm: counts only, no emails.
  // shortcut: counts play in the user's primary realm by anyone, so an invitee joining a busy
  // realm looks active; use provider_usage.user_id per adventure if that starts to matter.
  if (subcommand === 'newcomers') {
    const sinceArg = parseArgValue(allArgs.find(a => a === '--since' || a.startsWith('--since=')));
    if (!sinceArg || Number.isNaN(Date.parse(sinceArg))) {
      fail('Usage: cli metrics newcomers --since <ISO date> [--json]');
    }
    const db = new Database(path.resolve(getConfig().SQLITE_DB_PATH), { readonly: true });
    const row = db.prepare(`
      WITH play AS (
        SELECT
          u.id,
          COUNT(DISTINCT s.id) AS adventures,
          COUNT(th.id) AS turns,
          COUNT(DISTINCT date(th.createdAt)) AS days,
          COUNT(DISTINCT CASE WHEN s.adventure_status = 'completed' THEN s.id END) AS finished
        FROM users u
        LEFT JOIN sessions s ON s.namespace_id = u.namespace_id AND datetime(s.createdAt) >= datetime(u.created_at)
          AND s.id != '${ONBOARDING_TEMPLATE_SESSION_ID}'
        LEFT JOIN turn_history th ON th.sessionId = s.id
        WHERE datetime(u.created_at) >= datetime(?)
        GROUP BY u.id
      )
      SELECT
        COUNT(*) AS signed_up,
        COALESCE(SUM(adventures > 0), 0) AS started,
        COALESCE(SUM(turns >= 5), 0) AS played_5_turns,
        COALESCE(SUM(finished > 0), 0) AS finished,
        COALESCE(SUM(days >= 2), 0) AS came_back
      FROM play
    `).get(sinceArg) as { signed_up: number; started: number; played_5_turns: number; finished: number; came_back: number };
    db.close();
    // Pick the fields: libsql rows carry a _metadata property.
    const { signed_up, started, played_5_turns, finished, came_back } = row;
    const funnel = { signed_up, started, played_5_turns, finished, came_back };
    if (jsonMode) {
      process.stdout.write(JSON.stringify(funnel, null, 2) + '\n');
    } else {
      console.table(funnel);
    }
    break;
  }

  if (subcommand === 'narration') {
    interface NarrationMetricsRow {
      turn_id: number;
      session_id: string;
      session_name: string;
      namespace_id: string;
      namespace_name: string;
      character_id: string | null;
      character_name: string | null;
      action_attempt: string | null;
      narration_retried: number | null;
      narration_failed: number | null;
      narration_validation_error: string | null;
      narration_retry_validation_error: string | null;
      narration: string;
      roll_narration: string | null;
      image_suggested: number;
      image_prompt: string | null;
    }

    const formatFlag = parseArgValue(allArgs.find(a => a === '--format' || a.startsWith('--format=')));
    const outputFormat = process.argv.includes('--csv') ? 'csv' : formatFlag ?? (jsonMode ? 'json' : 'table');
    if (!['table', 'json', 'csv'].includes(outputFormat)) {
      fail('Usage: cli metrics narration [--json|--format csv|--csv] [--failed-only] [--namespace <id>] [--session <id>] [--since <ISO date>]');
    }
    const namespaceFilter = parseArgValue(allArgs.find(a => a === '--namespace' || a.startsWith('--namespace=')));
    const sessionFilter = parseArgValue(allArgs.find(a => a === '--session' || a.startsWith('--session=')));
    const sinceFilter = parseArgValue(allArgs.find(a => a === '--since' || a.startsWith('--since=')));
    const failedOnly = process.argv.includes('--failed-only');

    const conditions = failedOnly
      ? ['COALESCE(th.narrationFailed, 0) = 1']
      : ['(COALESCE(th.narrationRetried, 0) = 1 OR COALESCE(th.narrationFailed, 0) = 1)'];
    const params: string[] = [];
    if (namespaceFilter) {
      conditions.push('s.namespace_id = ?');
      params.push(namespaceFilter);
    }
    if (sessionFilter) {
      conditions.push('th.sessionId = ?');
      params.push(sessionFilter);
    }
    if (sinceFilter) {
      conditions.push('datetime(th.createdAt) >= datetime(?)');
      params.push(sinceFilter);
    }

    const dbPath = path.resolve(getConfig().SQLITE_DB_PATH);
    const db = new Database(dbPath, { readonly: true });
    const rows = db.prepare(`
      SELECT
        th.id AS turn_id,
        th.sessionId AS session_id,
        s.displayName AS session_name,
        s.namespace_id AS namespace_id,
        n.name AS namespace_name,
        th.characterId AS character_id,
        c.name AS character_name,
        th.actionAttempt AS action_attempt,
        th.narrationRetried AS narration_retried,
        th.narrationFailed AS narration_failed,
        th.narrationValidationError AS narration_validation_error,
        th.narrationRetryValidationError AS narration_retry_validation_error,
        th.narration,
        th.rollNarration AS roll_narration,
        th.imageSuggested AS image_suggested,
        th.imagePrompt AS image_prompt
      FROM turn_history th
      JOIN sessions s ON s.id = th.sessionId
      LEFT JOIN namespaces n ON n.id = s.namespace_id
      LEFT JOIN characters c ON c.id = th.characterId
      WHERE ${conditions.join(' AND ')}
      ORDER BY th.id DESC
    `).all(...params) as NarrationMetricsRow[];
    db.close();

    const normalized = rows.map(row => ({
      ...row,
      narration_retried: Boolean(row.narration_retried),
      narration_failed: Boolean(row.narration_failed),
      image_suggested: Boolean(row.image_suggested),
    }));

    if (outputFormat === 'json') {
      process.stdout.write(JSON.stringify(normalized, null, 2) + '\n');
    } else if (outputFormat === 'csv') {
      writeCsv(normalized, [
        'turn_id',
        'session_id',
        'session_name',
        'namespace_id',
        'namespace_name',
        'character_id',
        'character_name',
        'action_attempt',
        'narration_retried',
        'narration_failed',
        'narration_validation_error',
        'narration_retry_validation_error',
        'narration',
        'roll_narration',
        'image_suggested',
        'image_prompt',
      ]);
    } else if (normalized.length === 0) {
      console.log('No narration retries or failures found.');
    } else {
      console.table(normalized.map(row => ({
        turn_id: row.turn_id,
        session: row.session_name,
        character: row.character_name,
        retried: row.narration_retried,
        failed: row.narration_failed,
        error: row.narration_retry_validation_error ?? row.narration_validation_error,
      })));
      console.log('\nUse --json or --format csv for analysis-friendly output.');
    }
    break;
  }

  interface NamespaceMetrics {
    namespace_id: string;
    namespace_name: string;
    session_count: number;
    total_turns: number;
    images_generated: number;
    avatars_generated: number;
    tts_requests: number;
    tts_characters: number;
    savings_mode_sessions: number;
    max_sessions: number | null;
    max_turns: number | null;
    encounters_seeded: number;
    encounters_dynamic: number;
    new_sessions_since?: number;
    turns_since?: number;
    active_users_since?: number;
    active_players_since?: number;
    adventures_played_since?: number;
    adventures_finished_since?: number;
  }
  const sinceFilter = parseArgValue(allArgs.find(a => a === '--since' || a.startsWith('--since=')));
  const dbPath = path.resolve(getConfig().SQLITE_DB_PATH);
  const db = new Database(dbPath, { readonly: true });
  // The onboarding template is re-seeded with fresh timestamps on every backend start, so
  // the windowed columns leave it out: nobody played it.
  const notTemplate = `!= '${ONBOARDING_TEMPLATE_SESSION_ID}'`;
  const sinceColumns = sinceFilter
    ? `,
      COALESCE((
        SELECT COUNT(DISTINCT s2.id) FROM sessions s2
        WHERE s2.namespace_id = n.id AND s2.id ${notTemplate} AND datetime(s2.createdAt) >= datetime(?)
      ), 0) AS new_sessions_since,
      COALESCE((
        SELECT COUNT(*) FROM turn_history th2
        JOIN sessions ts2 ON ts2.id = th2.sessionId
        WHERE ts2.namespace_id = n.id AND ts2.id ${notTemplate} AND datetime(th2.createdAt) >= datetime(?)
      ), 0) AS turns_since,
      COALESCE((
        SELECT COUNT(DISTINCT u.id) FROM users u
        WHERE u.namespace_id = n.id AND datetime(u.lastLogin) >= datetime(?)
      ), 0) AS active_users_since,
      COALESCE((
        SELECT COUNT(DISTINCT pu.user_id) FROM provider_usage pu
        WHERE pu.namespace_id = n.id AND pu.user_id IS NOT NULL AND pu.attribution != 'system'
          AND datetime(pu.created_at) >= datetime(?)
      ), 0) AS active_players_since,
      COALESCE((
        SELECT COUNT(DISTINCT th3.sessionId) FROM turn_history th3
        JOIN sessions ps ON ps.id = th3.sessionId
        WHERE ps.namespace_id = n.id AND ps.id ${notTemplate} AND datetime(th3.createdAt) >= datetime(?)
      ), 0) AS adventures_played_since,
      COALESCE((
        SELECT COUNT(*) FROM sessions fs
        WHERE fs.namespace_id = n.id AND fs.id ${notTemplate} AND fs.adventure_status = 'completed'
          AND EXISTS (
            SELECT 1 FROM turn_history th4
            WHERE th4.sessionId = fs.id AND datetime(th4.createdAt) >= datetime(?)
          )
      ), 0) AS adventures_finished_since`
    : '';
  // Active players: who made an AI request (each turn makes one), so a family that
  // plays without signing in again still counts. active_users_since only counts
  // fresh sign-ins. A finished adventure has no end time, so it counts when it is
  // completed and had a turn in the window.
  const sinceParams = sinceFilter ? Array<string>(6).fill(sinceFilter) : [];
  const rows = db.prepare(`
    SELECT
      n.id AS namespace_id,
      n.name AS namespace_name,
      n.max_sessions,
      n.max_turns,
      COUNT(DISTINCT s.id) AS session_count,
      COALESCE(SUM(s.turn - 1), 0) AS total_turns,
      COALESCE((
        SELECT COUNT(*) FROM turn_history th
        JOIN sessions ts ON ts.id = th.sessionId
        WHERE ts.namespace_id = n.id AND th.image_storage_key IS NOT NULL
      ), 0) AS images_generated,
      COALESCE((
        SELECT COUNT(*) FROM characters c
        JOIN sessions ts ON ts.id = c.sessionId
        WHERE ts.namespace_id = n.id AND c.avatar_storage_key IS NOT NULL
      ), 0) AS avatars_generated,
      COALESCE((
        SELECT COUNT(*) FROM tts_usage tu
        WHERE tu.namespace_id = n.id AND tu.provider = 'openai'
      ), 0) AS tts_requests,
      COALESCE((
        SELECT SUM(tu.character_count) FROM tts_usage tu
        WHERE tu.namespace_id = n.id AND tu.provider = 'openai'
      ), 0) AS tts_characters,
      COUNT(DISTINCT CASE WHEN s.savingsMode = 1 THEN s.id END) AS savings_mode_sessions${sinceColumns}
    FROM namespaces n
    LEFT JOIN sessions s ON s.namespace_id = n.id
    GROUP BY n.id
    ORDER BY n.created_at
  `).all(...sinceParams) as Omit<NamespaceMetrics, 'encounters_seeded' | 'encounters_dynamic'>[];

  // Count seeded vs. dynamic encounters by parsing JSON per session in Node.js
  const encounterRows = db.prepare(`
    SELECT s.namespace_id, s.past_encounters, s.dm_prep_encounters
    FROM sessions s
    WHERE s.past_encounters IS NOT NULL AND s.past_encounters != '[]'
  `).all() as { namespace_id: string; past_encounters: string; dm_prep_encounters: string | null }[];
  db.close();

  const encounterCountsByNamespace = new Map<string, { seeded: number; dynamic: number }>();
  for (const s of encounterRows) {
    const past = JSON.parse(s.past_encounters) as Array<{ name: string }>;
    const seeds: Array<{ name: string }> = s.dm_prep_encounters ? JSON.parse(s.dm_prep_encounters) : [];
    const seedNames = new Set(seeds.map(sd => sd.name.trim().toLowerCase()));
    const counts = encounterCountsByNamespace.get(s.namespace_id) ?? { seeded: 0, dynamic: 0 };
    for (const enc of past) {
      if (seedNames.has(enc.name.trim().toLowerCase())) {
        counts.seeded++;
      } else {
        counts.dynamic++;
      }
    }
    encounterCountsByNamespace.set(s.namespace_id, counts);
  }

  const metricsRows: NamespaceMetrics[] = rows.map(r => {
    const enc = encounterCountsByNamespace.get(r.namespace_id) ?? { seeded: 0, dynamic: 0 };
    return { ...r, encounters_seeded: enc.seeded, encounters_dynamic: enc.dynamic };
  });

  if (jsonMode) {
    process.stdout.write(JSON.stringify(metricsRows, null, 2) + '\n');
  } else {
    console.log('\nOpenAI usage metrics by namespace\n');
    const col = (s: string | number, w: number) => String(s).padEnd(w);
    console.log(
      col('Namespace', 20) + col('Sessions', 10) + col('Turns', 8) +
      col('Images', 8) + col('Avatars', 9) + col('TTS', 7) + col('TTS Chars', 11) +
      col('SavingsMode', 13) + col('Enc(prep)', 11) + col('Enc(dyn)', 10) + 'Limits'
    );
    console.log('-'.repeat(112));
    for (const r of metricsRows) {
      const limits = [
        r.max_sessions != null ? `sessions<=${r.max_sessions}` : null,
        r.max_turns != null ? `turns<=${r.max_turns}` : null,
      ].filter(Boolean).join(', ') || 'unlimited';
      console.log(
        col(r.namespace_name, 20) + col(r.session_count, 10) + col(r.total_turns, 8) +
        col(r.images_generated, 8) + col(r.avatars_generated, 9) + col(r.tts_requests, 7) + col(r.tts_characters, 11) +
        col(r.savings_mode_sessions, 13) + col(r.encounters_seeded, 11) + col(r.encounters_dynamic, 10) + limits
      );
    }
    console.log();
  }
  break;
}

// ── invite-requests ───────────────────────────────────────────────────────────

case 'invite-requests': {
  switch (subcommand) {
  case 'list': {
    const requests = inviteRequestRepository.listInviteRequests();
    if (jsonMode) {
      process.stdout.write(JSON.stringify(requests, null, 2) + '\n');
    } else if (requests.length === 0) {
      console.log('No pending invite requests.');
    } else {
      console.log(`\nPending invite requests (${requests.length}):\n`);
      for (const r of requests) {
        console.log(`  ${r.email} - ${r.created_at}`);
        if (r.message) {
          console.log(`    Message: ${r.message}`);
        }
      }
      console.log();
    }
    break;
  }
  case 'approve': {
    const [approveEmail] = positional;
    const approveNsName = parseArgValue(allArgs.find(a => a === '--namespace' || a.startsWith('--namespace=')));
    if (!approveEmail) {
      fail('Usage: cli invite-requests approve <email> [--namespace <name>]');
    }
    if (!inviteRequestRepository.hasInviteRequest(approveEmail)) {
      console.error(`No invite request found for: ${approveEmail}`);
      process.exit(1);
    }
    const existingApproveUser = userRepository.getUserByEmail(approveEmail);
    if (existingApproveUser) {
      console.error(`User already exists: ${approveEmail}`);
      process.exit(1);
    }
    let approveResult: { userId: string; namespaceId: string };
    if (approveNsName) {
      const approveNs = namespaceRepository.getNamespaceByName(approveNsName);
      if (!approveNs) {
        console.error(`Namespace not found: ${approveNsName}`);
        process.exit(1);
      }
      approveResult = accountService.createUserInExistingNamespace(approveEmail, approveNs.id);
      console.log(`Approved invite for: ${approveEmail} (namespace: ${approveNs.name})`);
    } else {
      approveResult = accountService.createUser(approveEmail);
      console.log(`Approved invite for: ${approveEmail}`);
    }
    inviteRequestRepository.removeInviteRequest(approveEmail);
    console.log(`  userId:      ${approveResult.userId}`);
    console.log(`  namespaceId: ${approveResult.namespaceId}`);
    break;
  }
  case 'clear': {
    const count = inviteRequestRepository.clearInviteRequests();
    console.log(`Cleared ${count} invite request(s).`);
    break;
  }
  default:
    console.log(`
invite-requests <sub-command>
  list [--json]                         Show all pending invite requests
  approve <email> [--namespace <name>]  Create user from invite request (removes request)
  clear                                 Delete all invite requests
`);
  }
  break;
}

// ── limit-requests ────────────────────────────────────────────────────────────

case 'limit-requests': {
  switch (subcommand) {
  case 'list': {
    const statusArg = parseArgValue(allArgs.find(a => a === '--status' || a.startsWith('--status=')));
    if (statusArg && !['pending', 'approved', 'denied'].includes(statusArg)) {
      fail('Usage: cli limit-requests list [--status pending|approved|denied] [--json]');
    }
    const rows = limitRequestRepository.list((statusArg ?? 'pending') as LimitRequestStatus);
    if (jsonMode) {
      process.stdout.write(JSON.stringify(rows, null, 2) + '\n');
    } else if (rows.length === 0) {
      console.log(`No ${statusArg ?? 'pending'} limit requests.`);
    } else {
      console.table(rows.map(row => ({
        id: row.id,
        namespace: row.namespace_name ?? row.namespace_id,
        tier: row.tier,
        email: row.email ?? '',
        note: row.note ?? '',
        status: row.status,
        created: row.created_at,
      })));
    }
    break;
  }
  case 'approve': {
    const id = Number(positional[0]);
    const tierArg = parseArgValue(allArgs.find(a => a === '--tier' || a.startsWith('--tier='))) ?? 'supporter';
    if (!Number.isInteger(id)) {
      fail(`Usage: cli limit-requests approve <id> [--tier ${USAGE_TIERS.join('|')}]`);
    }
    if (!isUsageTier(tierArg)) {
      fail(`Unknown tier "${tierArg}". Use one of: ${USAGE_TIERS.join(', ')}`);
    }
    const request = limitRequestRepository.get(id);
    if (!request || request.status !== 'pending') {
      fail(`No pending limit request with id ${id}.`);
    }
    namespaceRepository.setNamespaceTier(request.namespace_id, tierArg);
    limitRequestRepository.resolve(id, 'approved');
    console.log(`Approved request ${id}: namespace ${request.namespace_id} is now ${tierArg} (${tierLabel(tierArg)}).`);
    break;
  }
  case 'deny': {
    const id = Number(positional[0]);
    if (!Number.isInteger(id)) {
      fail('Usage: cli limit-requests deny <id>');
    }
    if (!limitRequestRepository.resolve(id, 'denied')) {
      fail(`No pending limit request with id ${id}.`);
    }
    console.log(`Denied request ${id}. The group can ask again later.`);
    break;
  }
  default:
    console.log(`
limit-requests <sub-command>
  list [--status pending|approved|denied] [--json]  Show "Ask for more" requests (default: pending)
  approve <id> [--tier supporter|unlimited|free]    Approve and set the group's tier (default: supporter)
  deny <id>                                         Close the request without changes
`);
  }
  break;
}

// ── mcp-requests ──────────────────────────────────────────────────────────────

case 'mcp-requests': {
  switch (subcommand) {
  case 'list': {
    const statusArg = parseArgValue(allArgs.find(a => a === '--status' || a.startsWith('--status=')));
    if (statusArg && !['pending', 'approved', 'denied'].includes(statusArg)) {
      fail('Usage: cli mcp-requests list [--status pending|approved|denied] [--json]');
    }
    const rows = mcpAccessRequestRepository.list((statusArg ?? 'pending') as McpAccessRequestStatus);
    if (jsonMode) {
      process.stdout.write(JSON.stringify(rows, null, 2) + '\n');
    } else if (rows.length === 0) {
      console.log(`No ${statusArg ?? 'pending'} assistant access requests.`);
    } else {
      console.table(rows.map(row => ({
        id: row.id,
        email: row.email,
        realm: row.namespace_name ?? row.namespace_id,
        tier: row.tier,
        note: row.note ?? '',
        status: row.status,
        created: new Date(row.created_at).toISOString(),
      })));
    }
    break;
  }
  case 'approve': {
    const id = Number(positional[0]);
    if (!Number.isInteger(id)) {
      fail('Usage: cli mcp-requests approve <id>');
    }
    const request = mcpAccessRequestService.approve(id);
    if (!request) {
      fail(`No pending assistant access request with id ${id}.`);
    }
    console.log(`Approved request ${id}: MCP access for ${request.email} is now on. They get an email if email is configured.`);
    break;
  }
  case 'deny': {
    const id = Number(positional[0]);
    if (!Number.isInteger(id)) {
      fail('Usage: cli mcp-requests deny <id>');
    }
    if (!mcpAccessRequestService.deny(id)) {
      fail(`No pending assistant access request with id ${id}.`);
    }
    console.log(`Denied request ${id}. The player can ask again later; use users mcp-access <email> off to stop that.`);
    break;
  }
  default:
    console.log(`
mcp-requests <sub-command>
  list [--status pending|approved|denied] [--json]  Show "Request assistant access" requests (default: pending)
  approve <id>                                      Turn MCP access on for the player and email them
  deny <id>                                         Close the request without changes
`);
  }
  break;
}

// ── mcp-grants ────────────────────────────────────────────────────────────────

case 'mcp-grants': {
  const now = Date.now();
  const grantState = (row: OAuthGrantListItem) => (row.revoked_at !== null ? 'revoked' : row.expires_at <= now ? 'expired' : 'active');
  const printGrants = (rows: OAuthGrantListItem[]) => {
    console.table(rows.map(row => ({
      id: row.id,
      email: row.email ?? row.user_id,
      realm: row.namespace_name ?? row.namespace_id,
      app: row.client_name ?? row.client_id,
      verified: row.client_kind === 'cimd' ? new URL(row.client_id).hostname : 'no',
      scopes: row.scopes,
      state: grantState(row),
      lastUsed: row.last_used_at ? new Date(row.last_used_at).toISOString() : '',
    })));
  };
  switch (subcommand) {
  case 'list': {
    const emailArg = parseArgValue(allArgs.find(a => a === '--email' || a.startsWith('--email=')));
    let rows = oauthGrantRepository.listAll();
    if (emailArg) {
      const user = userRepository.getUserByEmail(emailArg);
      if (!user) {
        fail(`User not found: ${emailArg}`);
      }
      rows = oauthGrantRepository.listForUser(user.id);
    }
    if (jsonMode) {
      process.stdout.write(JSON.stringify(rows.map(row => ({ ...row, state: grantState(row) })), null, 2) + '\n');
    } else if (rows.length === 0) {
      console.log('No connected assistants.');
    } else {
      printGrants(rows);
    }
    break;
  }
  case 'revoke': {
    const [id] = positional;
    if (!id) {
      fail('Usage: cli mcp-grants revoke <id>');
    }
    if (!oauthGrantRepository.revokeGrant(id, Date.now())) {
      fail(`No active connected assistant with id ${id}.`);
    }
    console.log(`Disconnected ${id}. Its tokens stop working on the next request.`);
    break;
  }
  case 'revoke-unused': {
    const daysFlag = allArgs.find(a => a === '--days' || a.startsWith('--days='));
    const days = daysFlag ? Number(parseArgValue(daysFlag)) : getConfig().MCP_OAUTH_IDLE_DAYS;
    if (!Number.isInteger(days) || days < 1) {
      fail('Usage: cli mcp-grants revoke-unused [--days <n>] [--dry-run] [--json]\n--days is a whole number, 1 or more, and is required when MCP_OAUTH_IDLE_DAYS is 0.');
    }
    const dryRun = allArgs.includes('--dry-run');
    const idleSince = unusedSince(days, now);
    const rows = oauthGrantRepository.listUnused(idleSince, now);
    if (!jsonMode && rows.length > 0) {
      printGrants(rows);
    }
    const revoked = dryRun ? 0 : oauthGrantRepository.revokeUnused(idleSince, now).length;
    if (jsonMode) {
      process.stdout.write(JSON.stringify({ days, dryRun, revoked, grants: rows }, null, 2) + '\n');
    } else if (dryRun) {
      console.log(`${rows.length} connected assistant(s) unused for ${days} days. Dry run: nothing was disconnected.`);
    } else {
      console.log(`Disconnected ${revoked} assistant(s) unused for ${days} days.`);
    }
    break;
  }
  default:
    console.log(`
mcp-grants <sub-command>
  list [--email <e>] [--json]  Assistants connected through OAuth sign-in (newest first)
  revoke <id>                  End one connection immediately
  revoke-unused [--days <n>] [--dry-run] [--json]
                               End every connection unused for n days (default MCP_OAUTH_IDLE_DAYS)
`);
  }
  break;
}

// ── email-outbox ──────────────────────────────────────────────────────────────

case 'email-outbox': {
  switch (subcommand) {
  case 'list': {
    const statusArg = parseArgValue(allArgs.find(a => a === '--status' || a.startsWith('--status=')));
    if (statusArg && !['pending', 'sent', 'failed', 'cancelled'].includes(statusArg)) {
      fail('Usage: cli email-outbox list [--status pending|sent|failed|cancelled] [--json]');
    }
    const rows = emailOutboxRepository.list(statusArg as EmailOutboxStatus | undefined)
      .map(({ text_body: _text, html_body: _html, ...row }) => row);
    if (jsonMode) {
      process.stdout.write(JSON.stringify(rows, null, 2) + '\n');
    } else if (rows.length === 0) {
      console.log('No notification emails found.');
    } else {
      console.table(rows.map(row => ({
        id: row.id,
        event: row.event_key,
        to: row.recipient,
        status: row.status,
        attempts: row.attempts,
        created: row.created_at,
        error: row.last_error ?? '',
      })));
    }
    break;
  }
  case 'send-test': {
    const [to] = positional;
    if (!to) {
      fail('Usage: cli email-outbox send-test <address>');
    }
    const provider = getEmailProvider();
    if (!provider) {
      fail('Email is not configured (EMAIL_PROVIDER / EMAIL_FROM / SES_REGION).');
    }
    try {
      const { messageId } = await provider.send({
        to,
        subject: 'Test email from dnd-fam-ftw',
        text: 'If you can read this, email delivery works. Check the headers for DKIM/SPF/DMARC pass and whether it landed in spam.',
        html: '<p>If you can read this, email delivery works. Check the headers for DKIM/SPF/DMARC pass and whether it landed in spam.</p>',
      });
      console.log(`Accepted by the provider (message id: ${messageId ?? 'n/a'}). Acceptance is not proof of inbox delivery.`);
    } catch (err) {
      fail(`Send failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    break;
  }
  case 'retry': {
    const id = Number(positional[0]);
    if (!Number.isInteger(id)) {
      fail('Usage: cli email-outbox retry <id>');
    }
    if (!emailOutboxRepository.requeue(id, Date.now())) {
      fail(`No failed notification with id ${id}.`);
    }
    console.log(`Requeued notification ${id}. The running backend sends it within a few minutes.`);
    break;
  }
  // Prints only the row id: the weekly workflow's log must not show the report or the mailbox.
  case 'owner-report': {
    const subject = parseArgValue(allArgs.find(a => a === '--subject' || a.startsWith('--subject=')))?.trim();
    const eventKey = parseArgValue(allArgs.find(a => a === '--key' || a.startsWith('--key=')))?.trim();
    if (!subject || !eventKey) {
      fail('Usage: cli email-outbox owner-report --subject <subject> --key <event key> < body.txt');
    }
    const body = await readText(process.stdin);
    if (!body.trim()) {
      fail('The report body on stdin is empty.');
    }
    const id = enqueueOwnerReport({ eventKey, subject, text: body });
    if (id === null) {
      fail('No owner mailbox (SIGNUP_NOTIFY_EMAIL / ADMIN_EMAIL) or email is not configured (EMAIL_PROVIDER / EMAIL_FROM / SES_REGION).');
    }
    console.log(`queued ${id}`);
    break;
  }
  default:
    console.log(`
email-outbox <sub-command>
  list [--status pending|sent|failed|cancelled] [--json]  Show operator notification emails (e.g. new signups)
  retry <id>                                               Requeue a failed notification
  send-test <address>                                      Send a test email now through the configured provider
  owner-report --subject <subject> --key <event key>       Queue the plain text on stdin as one email to the owner mailbox
`);
  }
  break;
}

// ── donations ─────────────────────────────────────────────────────────────────

case 'donations': {
  switch (subcommand) {
  case 'list': {
    const outcomes: KofiPaymentOutcome[] = ['upgraded', 'already_upgraded', 'no_account', 'needs_review'];
    const outcomeArg = parseArgValue(allArgs.find(a => a === '--outcome' || a.startsWith('--outcome=')));
    if (outcomeArg && !(outcomes as string[]).includes(outcomeArg)) {
      fail(`Usage: cli donations list [--outcome ${outcomes.join('|')}] [--since <ISO date>] [--json]`);
    }
    const sinceArg = parseArgValue(allArgs.find(a => a === '--since' || a.startsWith('--since=')));
    const sinceDate = sinceArg ? new Date(sinceArg) : null;
    if (sinceDate && isNaN(sinceDate.getTime())) {
      fail(`Invalid --since date: ${sinceArg}`);
    }
    const rows = kofiPaymentRepository.list({
      outcome: outcomeArg as KofiPaymentOutcome | undefined,
      since: sinceDate ? toSqliteTimestamp(sinceDate) : undefined,
    });
    if (jsonMode) {
      process.stdout.write(JSON.stringify(rows, null, 2) + '\n');
    } else if (rows.length === 0) {
      console.log('No Ko-fi payments recorded.');
    } else {
      console.table(rows.map(row => ({
        received: row.created_at,
        type: row.type,
        amount: [row.amount, row.currency].filter(Boolean).join(' '),
        from: row.from_name ?? '',
        email: row.email_canonical ?? '',
        outcome: row.outcome,
        namespace: row.namespace_name ?? row.namespace_id ?? '',
        until: row.supporter_until ? new Date(row.supporter_until).toISOString().slice(0, 10) : '',
      })));
    }
    break;
  }
  default:
    console.log(`
donations <sub-command>
  list [--outcome upgraded|already_upgraded|no_account|needs_review] [--since <ISO date>] [--json]
       Ko-fi payments received by /webhooks/kofi, newest first. no_account and needs_review payments
       need a manual "cli namespaces tier <id> supporter".
`);
  }
  break;
}

// ── default ───────────────────────────────────────────────────────────────────

default:
  console.log(`
dnd-fam-ftw management CLI

Usage: npm run cli -- <resource> [sub-command] [args...] [--json]

Resources:
  users           list | add <email> [name] | remove <email> [--with-adventures] | set-primary <e> <ns>
                  mcp-access <email> [on|off|default] | mcp-list | mcp-revoke <email>
  namespaces      list | create <name> | rename <id> <name> | delete <id>
                  sessions <id> | assign-session <sessionId> <nsId>
                  add-user <nsId> <email> | remove-user <nsId> <email> | set-limits <id> [--max-sessions N] [--max-turns N]
                  owners [--apply] [--json] | set-owner <nsId> <email>
  sessions        list [--json] | nuke | seed | export | import
  metrics         [--json] [--since <ISO date>] | narration [--json|--format csv] [--failed-only] [--namespace <id>] [--session <id>] [--since <ISO date>]
                  usage [--json] [--since <ISO date>] [--namespace <id>] [--by-owner] [--owner-user-id <id>]
                  invites [--json] [--since <ISO date>]
                  devices [--json] [--since <ISO date>]
                  newcomers --since <ISO date> [--json]
  invite-requests list [--json] | approve <email> [--namespace <name>] | clear
  limit-requests  list [--status <s>] [--json] | approve <id> [--tier <tier>] | deny <id>
  mcp-requests    list [--status <s>] [--json] | approve <id> | deny <id>
  mcp-grants      list [--email <e>] [--json] | revoke <id> | revoke-unused [--days <n>] [--dry-run] [--json]
  email-outbox    list [--status <s>] [--json] | retry <id> | send-test <address> | owner-report --subject <s> --key <k> < body
  donations       list [--outcome <o>] [--since <ISO date>] [--json]

Run cli <resource> for sub-command help.

Examples:
  npm run cli -- users list
  npm run cli -- namespaces list
  npm run cli -- namespaces add-user <nsId> someone@gmail.com
  npm -s run cli -- sessions list --json | jq '.sessions[].displayName'
  npm -s run cli -- metrics --json | jq '.[].total_turns'
  npm -s run cli -- metrics narration --format csv
  npm run cli -- sessions export --output backup.json
  npm run cli -- sessions export --session abc123 --output session.json
  npm run cli -- sessions import backup.json --namespace-id xyz789
`);

}
