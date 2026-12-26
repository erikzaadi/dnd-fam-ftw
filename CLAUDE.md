# CLAUDE.md

AI-powered family D&D game. Stack: React 19 + Vite frontend, Node/Express backend, SQLite, OpenAI-compatible AI via the OpenAI SDK.

## Dev setup

```bash
npm run install:all   # install shared, backend, and frontend
npm run dev           # backend :3001 + frontend :5173
```

The repo does not use npm workspaces. The shared package is linked from backend/frontend with `file:../packages/shared`, and `install:all` installs each package explicitly. Dev, CLI, tests and Playwright servers read shared from `src` (tsx `--conditions=source`, Vite/Vitest alias); only `node dist/...` in production uses `packages/shared/dist`, so run `build:shared` before any backend build.

All env vars live in the root `.env`. Variables set on the command line win over it (dotenv never overrides).

## Running locally to check a change

| Goal | Command |
|---|---|
| No AI and no login (cheapest; use it for UI and flow checks) | `AUTH_MODE=disabled npm run dev:mock` |
| Real AI, no login | `npm run dev` with `OPENAI_API_KEY` in `.env` |
| Login, realms and MCP, no AI | `AUTH_MODE=enabled JWT_SECRET=<32+ chars> EMAIL_PROVIDER=capture ADMIN_EMAIL=you@example.com npm run dev:mock` |
| Example adventures in a throwaway database | `SQLITE_DB_PATH=/tmp/dnd-check.sqlite npm run cli -- sessions seed`, then the dev command with the same `SQLITE_DB_PATH` |

- `npm run dev:mock` sets `TEST_AI_MOCK=true`: narration and ideas are canned, no pictures are generated, and no request reaches an AI provider. Say `AUTH_MODE=disabled` explicitly, because a `JWT_SECRET` left in `.env` turns login on.
- With `EMAIL_PROVIDER=capture`, sign-in codes and every other mail print in the backend log. `ADMIN_EMAIL` is created on startup, so it can sign in under `SIGNUP_MODE=invite_only`.
- With auth on, MCP is on by default in local development: create a token under Settings > AI assistants and call `http://localhost:3001/mcp` (see [docs/mcp/SETUP.md](docs/mcp/SETUP.md#local-development)).
- `sessions seed` adds 10 example adventures (one paused mid-riddle). `SQLITE_DB_PATH` is relative to `backend/` unless absolute; the default is your own `backend/data/dnd-fam-ftw.sqlite`.
- Browser checks (`npm run test:e2e`, `npm run test:visual`, `npm run generate-readme-screenshots`) need Chromium (`npm run setup:playwright`) and free local ports. Where you cannot run them (a cloud agent that cannot download browsers or open localhost), say so in the pull request: CI's Test workflow runs the E2E tests on every pull request that touches `backend/` or `frontend/`.

When debugging a pasted local session URL, fetch the JSON history first. Convert `http://localhost:5173/session/<id>` to `/api/session/<id>/history` on the frontend dev server, or use `http://localhost:3001/session/<id>/history` against the backend directly when it is running.

## Issues and labels

When taking a GitHub issue, follow the steps in [AGENTS.md](AGENTS.md#taking-an-issue): check it, claim it (In progress and `runner:claude-code`, or your harness's `runner:<name>`), build, run the checks, open a PR with `Closes #N`. When filing one, follow [AGENTS.md](AGENTS.md#filing-an-issue): file `no-factory` on issues that touch `.github/`, `deploy/`, `scripts/deploy/`, `terraform/`, `package.json`, secrets or settings. Otherwise file issues with no labels.

## Before committing

Do not run token-heavy verification commands yourself unless explicitly asked. This includes `npm test`, `npm run test:*`, `npm run build`, `npm run lint`, `npm run lint:*`, `npx tsc`, and package-specific variants. Ask the user to run the relevant command manually instead.

Two working modes:

- **Default:** do not run npm/npx scripts, do not commit, never push. Suggest a commit grouping and the commands to run. Taking an issue through [AGENTS.md](AGENTS.md#taking-an-issue) is the explicit ask to run the checks, commit, push its branch and open the pull request.
- **Partial YOLO (only when the user explicitly turns it on for a named batch of work):** commit each commitable slice yourself once `npm run lint` and `npm run tsc` pass from the repo root for that slice. Fix and rerun on failure; if they cannot pass, stop without committing. Stage explicit paths only, no amend/force/rebase, **never push**. `npm run lint:fix` is allowed first (ESLint autofix for shared/backend/frontend only; the full `npm run lint` is still the gate). Run these scripts through a subagent on a cheaper model (e.g. Haiku) that returns the exit code and only the error lines; do the fixes in the main session. Tests and other scripts still stay with the user unless asked. The mode ends with that batch.

Manual verification checklist from repo root:

```bash
npm run lint          # all linters: shared → backend → frontend → workflows → bash → docs
npm test              # all tests
npm run tsc           # type-check all packages: shared → backend → frontend
npm run verify        # lint, tsc and test in one go
```

`npm run lint` also needs `actionlint` and `shellcheck` on your PATH and yamllint in a local venv (`npm run setup:lint`). If it fails only because one of those tools is missing, run `npm run lint:shared`, `npm run lint:backend`, `npm run lint:frontend` and `npm run lint:docs` instead and say so in the pull request. `npm run install:all` may rewrite lockfiles; restore them with `git checkout -- '*package-lock.json'` unless the change adds a dependency.

Targeted variants:

| Script | What it checks |
|---|---|
| `npm run lint:shared` | ESLint on `packages/shared/src` |
| `npm run lint:backend` | ESLint on `backend/src` |
| `npm run lint:frontend` | ESLint on `frontend/src` |
| `npm run lint:workflows` | actionlint + yamllint + shellcheck on CI workflows |
| `npm run lint:bash` | shellcheck on deploy scripts |
| `npm run lint:docs` | Markdown links/anchors, no local-plan links, no em/en dashes in Markdown and frontend source (`scripts/check-docs.mjs`) |
| `npm run tsc:shared` | TypeScript check on `packages/shared` |
| `npm run tsc:backend` | TypeScript check on `backend` |
| `npm run tsc:frontend` | TypeScript check on `frontend` |
| `npm run test:backend` | Backend unit tests |
| `npm run test:frontend` | Frontend unit tests |

Both `lint` and `tsc` follow the same package order: shared → backend → frontend (shared is a dependency of both others). After installing new deps in `packages/shared`, run `npm run install:all` from the root.

## Project layout

```
packages/shared/src/
  types.ts                         # Canonical types shared by backend and frontend - add shared types here

backend/src/
  index.ts                         # Startup: config checks, migrations, maintenance, listen
  app.ts                           # createApp(): middleware + routes (no side effects; tests build the real app)
  config/env.ts                    # All env var parsing - add new vars here
  services/
    authService.ts                 # Google OAuth + JWT
    aiDmService.ts                 # Narration entry point (calls dmTurnOrchestrator.ts)
    imageService.ts                # OpenAI-compatible image generation
    gameEngine.ts                  # Dice, damage, turn mechanics
    turnService.ts                 # Player turn: validate, prepare context, riddles, commit
    turnResolution.ts              # resolveTurn: both strategies, policies, repairs (step order table)
    turnCommand.ts                 # submitTurnCommand: replay, validate, admit, accept, run (website + MCP)
    paidWorkAdmission.ts           # admitPaidWork, adventure cap: may a realm start paid work
    storySummaryService.ts         # Rolling story compression
  archive/
    adventureArchive.ts            # Adventure export/import (CLI): every column, references remapped
    adventureDeletion.ts           # Deleting an adventure: shared images kept, rows in one transaction
  persistence/
    database.ts                    # initializeDatabase() + getDb(): SQLite via libsql, migrations on startup
    transaction.ts                 # withTransaction: synchronous, joins an outer transaction
  repositories/                    # All SQL lives here (see repositories/README.md)
  realms/
    access.ts                      # realmAccess: membership, ownership, primary realm (keyed by user id)
    composition.ts                 # Internal building blocks for services/accountService.ts only
    ownershipReport.ts             # cli namespaces owners report
  middleware/
    auth.ts                        # Attaches req.namespaceId + req.userEmail
    sessionParam.ts                # Loads namespace-scoped req.session for session id routes
  mcp/                             # /mcp endpoint for AI assistants (bearer personal access tokens or OAuth access tokens, docs/mcp/SETUP.md)
  oauth/                           # MCP OAuth authorization server (MCP_OAUTH_ENABLED): discovery, registration, authorize, token; consent page is frontend/src/pages/OAuthConsent.tsx
  providers/
    ai/                            # OpenAI-compatible narration + image helpers
    storage/                       # LocalImageStorageProvider + S3ImageStorageProvider
  scripts/
    cli.ts                         # Unified management CLI
    seedSessions.ts                # Seed data (invoked by cli sessions seed)
    seedOnboarding.ts              # Quick-start template, also re-seeded on every backend start

frontend/src/
  App.tsx                          # Routes + AuthProvider + AuthGuard
  contexts/AuthContext.tsx         # Auth state, enabled/user/logout
  pages/                           # Home, Session, CreateSession, CharacterAssembly, NamespacePicker, RequestInvite, etc.
  components/SiteHeader.tsx        # Banner + back button + logout button
  lib/api.ts                       # apiFetch() and imgSrc() URL helpers - use these everywhere
  stt/                             # Speech-to-text: Web Speech API wrapper, intent parsing, settings hook

terraform/                         # AWS infrastructure
```

## Keeping docs up to date

- **`README.md`** - short entry point: update only for a major feature or a change to the local quickstart
- **`MANAGE.md`** - update if adding/changing CLI commands
- **`docs/configuration.md`** (and `.env.example`) - update if adding/changing env vars
- **`docs/operations.md`** - update if changing deploy scripts, CI/CD, releases, backups
- **`docs/architecture.md`** - update if changing the turn flow, AI calls, or SSE events; pipeline internals go in `MULTI_AGENT_WORKFLOW.md`
- **`docs/ai-evaluation.md`** - update if adding/changing evaluation scripts
- **`docs/privacy-and-data.md`** - update if changing what is stored, what is sent to AI or email providers, or what players can delete
- **`CONTRIBUTING.md`** - update if the contributor workflow or checks change
- **`CREDITS.md`** - update when adding bundled images, music or sound effects
- **`GAME_ENGINE_RULES.md`** - update if changing `gameEngine.ts` logic, difficulty, or turn types
- **`DM_PREP.md`** - update if changing DM Prep processing, encounter seed schema, or how seeds trigger
- **`frontend/src/pages/HowToPlay.tsx`** - update when gameplay rules or player-visible flow changes

## Coding conventions

- **No em dashes** - use a hyphen or colon instead
- **Vocabulary** in player-visible text and docs: realm = shared group space (`namespace` in code), adventure = one playable story (`session` in code), chapter = continuation, hero = character. Keep code/API names as they are.
- **All `if` statements must have braces** on a new line (ESLint `curly` rule)
- **Tooltips**: always use `frontend/src/components/Tooltip.tsx`. Reference pattern: `frontend/src/components/game/ActionDock.tsx`. Use `portal` tooltips inside overflow/scroll containers. Never use the native `title` attribute.
- TypeScript strict mode on in all three packages (backend, frontend, packages/shared).
- **Shared types**: types that cross the API boundary belong in `packages/shared/src/types.ts`. Both `backend/src/types.ts` and `frontend/src/types/index.ts` re-export from there - existing imports in components and services need no changes.
- **Logging**: use `devLog` (`backend/src/lib/devLog.ts`, `frontend/src/lib/devLog.ts`) for debug/trace logs that should be silent in production. Use `console.log` only for operational events that are useful in production (e.g. campaign brief ready, session seeded, summary updated). Use `console.warn`/`console.error` for unexpected failures at any level.

## Auth

Optional - `AUTH_MODE=disabled|enabled` in `.env`. Unset, it is `enabled` when any of `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, or `JWT_SECRET` is set, else `disabled` (uses `local` namespace, no login page). Enabled with incomplete settings fails startup (`assertAuthConfig()` in `config/env.ts`); never fall back to anonymous access. `SIGNUP_MODE=invite_only|open` (default `invite_only`).

When enabled:
- Set `GOOGLE_CALLBACK_URL` (local dev: `http://localhost:5173/api/auth/google/callback`)
- Sign-in providers: Google OAuth and/or passwordless email codes (`EMAIL_PROVIDER=ses|capture`, see `services/emailAuthService.ts`). Emails are matched by `users.email_canonical` (trimmed, lowercased; `lib/email.ts`)
- `SIGNUP_MODE=invite_only`: only pre-registered emails (`npm run cli -- users add <email>`) can log in; others get the invite-request flow. `open`: a verified email gets a private `free` namespace (`services/signupService.ts`, one transaction with the challenge and the signup notice in `email_outbox`)
- `ADMIN_EMAIL` auto-creates that user on startup
- JWT stored as HttpOnly cookie; `req.namespaceId` + `req.userEmail` attached by `authMiddleware`
- JWT `type` field: `full` | `pending-namespace` | `pending-invite` | `invite-requested`. New full tokens carry `userId`; email-only full tokens are accepted only for accounts created before the token was issued. `authMiddleware` re-issues the 30-day full cookie when less than 7 days are left (sliding session)
- Google sign-in never creates accounts (`resolveGoogleSignIn`): new accounts come from an email code first
- Google OAuth uses a browser-bound `state` + PKCE cookie (`oauth_google`) and requires `email_verified`
- CORS allows only the `FRONTEND_URL` / `GOOGLE_CALLBACK_URL` origins (plus localhost and private network addresses outside production); state-changing `/auth/*` POSTs also check `Origin`. Endpoints that change which realm a cookie grants (`POST /auth/session/namespace`, `/auth/invitations/*`) use `requireBrowserJsonPost` (`routes/browserPost.ts`): Origin must be present and allowed, body must be JSON. `trust proxy` is `loopback` (nginx)
- Realm switching: `GET /auth/session/namespaces` and `POST /auth/session/namespace` use `requireFullIdentity` (valid full sign-in, membership not required) so a user removed from their active realm can pick another. `apiFetch` sends `X-Namespace-Id`; a mismatch with the cookie gets 409 `namespace_changed` and the page reloads
- TV sign-in (`services/devicePairingService.ts`, `routes/deviceAuthRoutes.ts`, frontend `/tv` and `/link`; `DEVICE_SIGN_IN_DISABLED=true` turns it off and rejects signed-in TVs): a signed-in user approves a TV's code; the TV's full cookie carries `deviceGrantId`, checked against `device_grants` on every request (`identityFromCookie` in `middleware/auth.ts`). TV sessions are gameplay only: guard new account-level routes with `denyDeviceSessions` and classify every new route in `routes/deviceSessionRoutes.test.ts`
- Member invitations (`services/namespaceInviteService.ts`, on whenever auth, email and `FRONTEND_URL` are set; `MEMBER_INVITES_DISABLED=true` turns them off): single-use emailed link (`/accept-invite#token=`), only the SHA-256 is stored, sent directly (never via `email_outbox`). Accepting adds an ordinary membership; invite-created users get the invited realm as primary and own nothing

## Namespace isolation

Every session belongs to a namespace. Users have a primary namespace (1:1) but can be granted access to additional namespaces via `namespaces add-user` or an invitation. Membership (`user_namespaces`) is the only source of access; the primary pointer is just the default at sign-in. All session queries scoped to `req.namespaceId`. Default: `local` when auth disabled.

Membership, ownership and the primary pointer live in `realms/access.ts` (`realmAccess`, keyed by user id; every write in one transaction that joins the caller's). Each real namespace has one owner (`namespaces.owner_user_id`, FK with `ON DELETE RESTRICT`), who must be a member; `realmAccess.ownerOf` returns only a valid owner, and `realms/ownershipReport.ts` reports drift (`cli namespaces owners`). Account creation and deletion live in `services/accountService.ts`, the only user of `realms/composition.ts` (ESLint-enforced); the CLI's email-keyed admin goes through `services/realmAdmin.ts`. Foreign keys are on (`PRAGMA foreign_keys = ON` in `database.ts`). User deletion (`accountService.deleteUser`) refuses owners of shared realms and deletes realms the user owns alone. One-time migrations go through `runOnce` (`applied_migrations` table) in `migrations.ts`.

Routes with a session id should use `registerSessionIdParam()` so missing sessions and sessions outside `req.namespaceId` return 404 before route handlers run, with the loaded session available as `req.session`.

`deleteAdventure()` (`archive/adventureDeletion.ts`) deletes the adventure's images (turns, heroes, origin story, encounter enemies and areas) that no other adventure references, then its rows in one transaction; it refuses (409 on `DELETE /session/:id`) while an operation is running. CLI export/import live in `archive/adventureArchive.ts` (see `MANAGE.md`).

Usage tiers (`free` | `supporter` | `unlimited`) and daily text/picture budgets live in `services/usageLimitService.ts`; per-namespace session/turn overrides (NULL = tier default): see `MANAGE.md`. Every AI provider request is recorded in `provider_usage` by the SDK fetch in `providers/ai/usageRecordingFetch.ts`, attributed via `lib/usageContext.ts`: `user_id` is the actor, `owner_user_id` the realm owner when the request began. Build usage contexts only with `createUsageContext` (`services/usageAttribution.ts`); a real realm without a valid owner is refused paid work. Whether a realm may start paid work is decided at entry by paid-work admission (`services/paidWorkAdmission.ts`: `admitPaidWork`, `checkAdventureCap`); HTTP routes that start AI work carry `requirePaidWork(kind)` (`middleware/usageAdmission.ts`, listed in `routes/paidRoutes.test.ts`; the action route admits inside the turn command, after replay), MCP tools go through `admitPaidCall` (`mcp/admission.ts`, which adds the per-grant daily counter). The provider-level backstop in `usageRecordingFetch.ts` stays separate, with looser thresholds.

## Management CLI

```bash
npm run cli -- <resource> [sub-command] [args...] [--json]
```

Resources: `users`, `namespaces`, `sessions`, `metrics`, `invite-requests`. Full reference: **MANAGE.md**.

When adding CLI subcommands or flags, also update `scripts/cli-completion.bash`.

## Other npm scripts

| Script | What it does |
|---|---|
| `npm run dev` | Backend :3001 + frontend :5173 concurrently |
| `npm run dev:mock` | Same, with `TEST_AI_MOCK=true`: no key, no AI requests, canned narration |
| `npm run build` | Frontend production build |
| `npm run build:backend` | Backend TypeScript compile |
| `npm run test:integration` | Backend service integration tests with temp SQLite and mocked narration |
| `npm run test:e2e` | Playwright E2E tests using isolated dev servers and mocked narration |
| `npm run test:visual` | Playwright visual snapshot tests against `http://localhost:5173` (dev server must be running). Baselines are local only (`frontend/tests/__snapshots__/` is gitignored), so run `test:visual:update` first; CI keeps its own baselines in S3 and runs only on `v*` tags |
| `npm run test:visual:update` | Regenerate local snapshot baselines |
| `npm run generate-readme-screenshots` | Regenerate `docs/*.png` README screenshots (self-contained: boots seeded backend + frontend with mocked AI) |
| `npm run setup:playwright` | One-time: install Playwright Chromium |

## Testing patterns

**Frontend** (`frontend/src/**/*.test.ts(x)`): vitest + @testing-library/react + jsdom. Setup: `frontend/src/test/setup.ts`. Pure lib utilities tested directly without rendering. E2E tests live in `frontend/tests/e2e` and use `frontend/playwright.e2e.config.ts`; visual snapshots are isolated to `frontend/tests/visual.spec.ts`.

**Backend** (`backend/src/**/*.test.ts`): vitest with `pool: 'forks'`. Set env vars in `beforeAll` before calling any service (config is lazily cached). Integration tests use a temp SQLite file per run, cleaned up in `afterAll`, and mock only the narration provider.

## DB migrations

`initializeDatabase()` (`persistence/database.ts`) runs `migrate()` (`persistence/migrations.ts`) on every startup. Add columns as `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` at the bottom of `migrate()`. Never drop columns or change column types. Update `seedSessions.ts` when adding migrations or changing game engine state shape.

## Image storage

Controlled by `IMAGE_STORAGE_PROVIDER` env var (`local` or `s3`). Never call `fs` directly for images - always use `imageService.ts`. Per-session `image_policy` (`off` | `on_demand` | `automatic`) is the one image setting; `savingsMode` is derived from it (true unless `automatic`) and skips automatic image generation. Change it only through `sessionRepository.setImagePolicy` (or `setSavingsMode`, which maps to it).

## Image prompt architecture

All image prompts are built via `buildImagePrompt()` in `imageService.ts`, which prepends `IMAGE_COMPOSITION_GUARDRAIL` (a long inline negative-instruction string) to every prompt. This is the source of truth for suppressing unwanted image content because GPT Image and many OpenAI-compatible image endpoints do not honor a separate negative prompt parameter. `DEFAULT_NEGATIVE_PROMPT` remains a compatibility hint on the provider input type, but new suppression rules belong in `IMAGE_COMPOSITION_GUARDRAIL`.

## Static image assets

`backend/src/scripts/generateStaticAssets.ts` is a one-time GPT Image generation script for bundled frontend images (intervention dragon, sanctuary light, home banner, UI icons, etc.). Output goes to `frontend/public/images/`. The script is idempotent - it skips files that already exist. It needs `OPENAI_API_KEY` and costs money. Run from the repository root:

```bash
npm run generate-static-assets
```

Add new entries to the `ASSETS` array in that file when new static images are needed (e.g. onboarding scene images). The generator runs `node scripts/optimize-static-images.mjs` automatically. For manually added or cropped PNGs, run that command from the repository root with root dev dependencies installed. It creates adjacent WebP files at up to 256px wide for icons, 512px for avatars and 1280px for other artwork. Review the output, remove the new source PNGs and commit the WebP files. Keep the dedicated app icons (`icon_192.png` and `icon_512.png`) and link preview JPEG in their original formats.

## Character history

Characters have a `history` field. When importing from a previous session (CharacterAssembly), an AI-generated one-sentence summary is stored and passed to the AI DM as context each turn.

## Base path

Dev and AWS production both use `/`. Local laptop builds (`scripts/re-deploy.sh`) use `/dnd-fam-ftw/` - set `APP_BASE_PATH=/dnd-fam-ftw/`.

## Terraform

Infrastructure in `terraform/`. `terraform/terraform.tfvars` is gitignored - copy from `terraform.tfvars.example`. Outputs feed app config: `frontend_url`, `api_url`, `image_bucket_url`, `cloudfront_distribution_id`.
