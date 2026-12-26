# Architecture

A short map of how the app fits together. Details live in [MULTI_AGENT_WORKFLOW.md](../MULTI_AGENT_WORKFLOW.md) (how a turn is generated) and [GAME_ENGINE_RULES.md](../GAME_ENGINE_RULES.md) (mechanics and persistence rules).

## Tech stack

| Layer | Tech |
|---|---|
| Frontend | React 19 + Vite + Tailwind CSS 4 + TypeScript |
| Backend | Node.js 24 + Express 5 + TypeScript |
| Shared | `packages/shared`: API types and constants used by both sides |
| Database | SQLite via `libsql`, migrated on startup |
| AI | Any OpenAI-compatible API through the OpenAI SDK (narration, helpers, images, TTS) |
| Real-time | Server-Sent Events |

## Principles

- **The backend owns the game.** The AI only returns structured JSON proposals; dice, HP, items, turn order and encounters are decided and validated by the backend (`gameEngine.ts` and the turn services).
- **One source of truth per adventure.** Every gameplay write is an operation with an idempotency key and revision check, committed atomically; views reconcile from a snapshot on every SSE (re)connect. Views load the latest 30 turns; the Chronicle asks for older ones page by page (`GET /session/:id/history?limit=&before=`). Without a query that route returns every turn.
- **Realms isolate data.** Every adventure (a `session` in code) belongs to a realm (a `namespace` in code); all queries are scoped to the signed-in realm.

## Code map

| Path | Role |
|---|---|
| `backend/src/index.ts`, `backend/src/app.ts`, `backend/src/routes/` | Startup, the Express app (`createApp`) and routes |
| `backend/src/services/turnService.ts`, `turnResolution.ts`, `turnFinalizer.ts` | Player turns from request to commit |
| `backend/src/services/dmTurnOrchestrator.ts` | AI agents per turn, and ideas |
| `backend/src/services/gameEngine.ts` | Dice, damage, items, rotation, party wipes |
| `backend/src/persistence/`, `backend/src/repositories/` | SQLite: startup and migrations, then all SQL ([repository rules](../backend/src/repositories/README.md)) |
| `backend/src/services/imageService.ts`, `backend/src/providers/` | Image prompts and storage, AI provider clients |
| `backend/src/realtime/` | SSE broadcasting |
| `backend/src/mcp/`, `backend/src/oauth/` | AI assistant endpoint, MCP Apps turn card and OAuth server ([docs/mcp](mcp/SETUP.md)) |
| `backend/src/scripts/cli.ts` | Management CLI ([MANAGE.md](../MANAGE.md)) |
| `frontend/src/` | React app ([frontend/README.md](../frontend/README.md)) |
| `terraform/`, `scripts/` | Infrastructure and deploy scripts ([operations.md](operations.md)) |

## How a turn works

```
Player types an action (or picks one of the ideas they asked for)
       |
Action preview: the game suggests the stat and target, flags gear and questions
       |
Typed actions send after a short Undo window; others wait for a confirm
       |
Backend rolls d20 + stat vs target (item actions and riddle answers skip the roll)
       |
Mechanics agents propose damage, items, healing, fights (only when relevant);
backend validates and applies them, then commits the turn
       |
Narration agent writes the already-resolved outcome, streamed to every view
       |
SSE turn_complete -> all views update; scene image generated in the background
```

This is the default `resolved_first` strategy. The opt-out `parallel` strategy, still used for opening, rescue and chapter-start turns, runs narration beside the mechanics agents. Both are described in [MULTI_AGENT_WORKFLOW.md](../MULTI_AGENT_WORKFLOW.md); in code, both sit behind `resolveTurn` (`backend/src/services/turnResolution.ts`).

Submitting the action is the turn command (`submitTurnCommand`, `backend/src/services/turnCommand.ts`), shared by the website (`POST /session/:id/action`) and assistants (`confirm_action`). A known request id replays its original operation first, before anything else runs. New work is then prepared by the caller (assistants: the stored preview and the revision), validated, held for the assistant Undo window if asked, admitted (paid-work admission), and accepted atomically (one operation at a time, expected revision checked). Only a newly accepted operation starts the background run (`runAcceptedTurnAction`); the request returns without waiting for narration.

## Ideas and Ask the DM

Turns never pre-generate suggested choices, in either turn pipeline (or the opening, rescue, and chapter-start turns): no choices agent, retry, rerun, or deterministic fallback runs per turn, and narration ends on the scene without announcing the next hero. Players type what they try, or press **Give me ideas**, which calls `POST /session/:id/ideas` (same choices path, run on request, shared by every viewer, never advancing the story; 6 generations per session per minute).

An AI hero's turn (`POST /session/:id/ai-hero-turn`, see [GAME_ENGINE_RULES.md](../GAME_ENGINE_RULES.md#ai-heroes)) uses the same ideas: the stored ones for the turn, or one generation, then plays the idea its role picks as an ordinary turn. With a family `hint` it makes one extra ideas call instead: a fresh set that leans toward the hint, used for this turn only and never stored (`hintedIdeas`); if that fails, the turn's own ideas are used.

Per adventure, the ⚙ menu setting **Ideas every turn** (`sessions.auto_ideas`) makes open views ask for ideas once after each turn; turns themselves stay fast. Turns saved before ideas moved on demand still show their stored choices.

**Ask the DM** (`POST /session/:id/ask`, Session button, terminal `ask dm ...`, car "ask the DM ...") answers a question about the current scene in a sentence or two, from public facts only (never DM Prep, the chapter plan, or a riddle's answer). It is transient: nothing is stored, the story and revision do not move. 6 questions per session per minute; rejected while an action resolves or when the question targets an older turn or revision. (The `CHOICES_ON_DEMAND` opt-out was removed on 2026-09-25.)

## AI calls

| Call | Where | Model variable | Default | When |
|---|---|---|---|---|
| **Turn narration** (1-4 agents) | `dmTurnOrchestrator.ts` | `OPENAI_MODEL_NARRATION` | `gpt-6-luna` (Fast mode) | Every action: narration always; combat/inventory/recovery agents only when relevant |
| **Ideas** | `ideasService.ts` | `OPENAI_MODEL_PREVIEW` (retry on narration model) | `gpt-5.6-luna` | Only when a player asks, or for an AI hero's turn without stored ideas or with a family hint |
| **Ask the DM** | `askDmService.ts` | `OPENAI_MODEL_PREVIEW` | `gpt-5.6-luna` | Only when a player asks |
| **Action preview** | `actionPreviewService.ts`, `statSuggestionService.ts` | `OPENAI_MODEL_PREVIEW` | `gpt-5.6-luna` | Before an action is sent |
| **Stat suggestion** | `statSuggestionService.ts` | `OPENAI_MODEL_PREVIEW` | `gpt-5.6-luna` | Character creation and action routing |
| **Adventure naming** | `sessionNameService.ts` | `OPENAI_MODEL_PREVIEW` | `gpt-5.6-luna` | Once at creation |
| **TLDR summary** | `turnRoutes.ts` | `OPENAI_MODEL_NARRATION` | `gpt-6-luna` (Fast mode) | On demand in the recap screen |
| **Character history** | `characterRoutes.ts` | `OPENAI_MODEL_NARRATION` | `gpt-6-luna` (Fast mode) | When importing a hero from another adventure |
| **Campaign brief / DM Prep** | `storySummaryService.ts` | `OPENAI_MODEL_ASYNC` | `gpt-6-luna` | At creation |
| **Opening brief** | `storySummaryService.ts` | `OPENAI_MODEL_ASYNC` | `gpt-6-luna` | Instant start and assistant-created adventures, before the full brief: turn 1 plays from it while the full brief is written alongside |
| **DM Prep compilation** | `dmPrepCompilationService.ts` | `OPENAI_MODEL_PREVIEW` | `gpt-5.6-luna` | After the campaign brief |
| **Story summary** | `storySummaryService.ts` | `OPENAI_MODEL_ASYNC` | `gpt-6-luna` | Every 5 turns, background |
| **Trait offers** | `heroTraitOfferService.ts` | `OPENAI_MODEL_ASYNC` | `gpt-6-luna` | Background, once per hero at levels 3, 6, 9 and 10 (long-lived adventures) |
| **TTS narration** | `ttsService.ts` | `OPENAI_MODEL_TTS` | `gpt-realtime-2.1-mini` | When AI narration voice is on. Realtime session by default, `/audio/speech` for operator-named models and custom endpoints ([configuration](configuration.md#narration-voice)) |
| **Scene image brief** | `imageBriefProvider.ts` | `OPENAI_MODEL_PREVIEW` | `gpt-5.6-luna` | Before each scene image; kept on the turn (`imagePrompt`) and passed to the next brief so place and light carry over |
| **Hero look** | `heroAppearanceProvider.ts` | `OPENAI_MODEL_PREVIEW` | `gpt-5.6-luna` | Once per hero, the first time it is drawn: one fixed appearance line (`characters.appearance`) used in its portrait and every scene picture |
| **Scene image** | `imageService.ts` | `OPENAI_IMAGE_MODEL` | `gpt-image-2.6-flare` | Per turn when images are on, async, cached by prompt hash |
| **Adventure preview image** | `imageService.ts` | `OPENAI_IMAGE_MODEL` | `gpt-image-2.6-flare` | At creation when images are on |
| **Hero portrait** | `imageService.ts` | `OPENAI_IMAGE_MODEL` | `gpt-image-2.6-flare` | Once per hero, cached |
| **Metrics summary** | `.github/workflows/metrics.yml` | hardcoded | `gpt-6-luna` | Weekly CI job |

Only the turn agents block the player's response. Images arrive later over SSE. Every provider request is recorded in `provider_usage` for usage limits and metrics (`npm run cli -- metrics`).

## Real-time events (SSE)

Other API responses are gzipped (`app.ts`); event streams are not, because compression would hold events back.

Both streams (`/session/:id/events` and the realm's `/sessions/events`) check access when they connect and again on every 25-second heartbeat: a removed member or a revoked TV loses an open stream within one heartbeat.

Every open view of an adventure receives the same events:

| Event | When |
|---|---|
| `dm_narrating`, `narration_chunk`, `narration_roll_ready`, `narration_streaming_done`, `narration_chunk_abort` | While a turn's narration streams |
| `turn_complete` / `turn_error` | A turn committed or failed |
| `session_updated` | Settings or state changed outside a turn (revision bump) |
| `image_ready` | A scene, preview or portrait image finished |
| `party_update` | Party HP or inventory changed outside a full turn |
| `ideas_updated` | Ideas were generated for the current turn |
| `intervention` / `sanctuary_recovery` | The party was rescued after a wipe |
| `game_over` | A wipe with no rescues left |
| `adventure_concluding` / `adventure_concluded` | The finale resolved and the epilogue is being written / is done |

The UI's "Quick Start" is instant start in the code (`POST /session/instant-start`). "Get Me Rollin'" starts onboarding (`POST /session/onboarding-start`). The deprecated `POST /session/quick-start` alias still starts onboarding for cached clients.

The realm stream (`/sessions/events`) tells the home page when the adventure list changes (`session_changed`, `preview_image_available`) and how a quick start is going: `instant_start_origin_ready` when the origin story is stored, so the player can read it while the opening scene is written, and `instant_start_ready` when the first turn is in or failed.

## TV sign-in

A TV signs in without typing: it shows a code and a QR code (`/tv`), and a signed-in phone or computer approves it on `/link` (the OAuth device flow shape, inside the app's own cookie sign-in).

1. The TV calls `POST /auth/device/start` and gets an HttpOnly `device_pairing` cookie (only its hash is stored) and a short code (stored as a keyed HMAC, valid 10 minutes). It polls `GET /auth/device/poll`.
2. The approver looks the code up, compares it with the TV, picks a realm and approves. Approval creates a device grant, signs out the approver's oldest TV past 5, and queues a notice email, in one transaction.
3. The next poll sets a sign-in cookie for that grant, with a `deviceGrantId` claim. Polls stay repeatable until the code expires, always for the same grant, so a lost response recovers.

Every request with a TV cookie checks its grant (`checkDeviceGrant` via `middleware/auth.ts`): revoked, 30 days unused, 60 days old, or `DEVICE_SIGN_IN_DISABLED` all count as signed out. TV sign-ins are gameplay only: `denyDeviceSessions` returns 403 on account-level routes, and `routes/deviceSessionRoutes.test.ts` classifies every route of the app. Code in `services/devicePairingService.ts` and `routes/deviceAuthRoutes.ts`.


## Shared stories

A realm member can share any adventure, including one in progress or a party wipe, as a read-only public page.

| Route | Who | What |
|---|---|---|
| `GET /session/:id/story-share` | Realm members and TVs | Whether a link is on, and when it was made |
| `POST /session/:id/story-share` | Realm members (not TVs) | Creates a link at any stage of play and returns its token once. Any earlier link stops working |
| `DELETE /session/:id/story-share` | Realm members (not TVs) | Turns sharing off |
| `GET /story/:token` | Anyone, signed out | The shared story, or 404 `story_not_shared` for an unknown or revoked link |
| `GET /preview/story/:token` | Anyone, signed out | The website's `index.html` with the story's link preview tags (title, recap for unfinished or fallen stories when available, otherwise first line, first scene picture) and `noindex`; generic tags for an unknown or revoked link. The CDN or nginx sends `/story/*` here ([operations](operations.md#shared-story-link-previews)) |

Only the SHA-256 of the link token is stored (`story_shares`). `GET /story/:token` is mounted before the auth middleware, answers with `Cache-Control: no-store` and `X-Robots-Tag: noindex`, and is built field by field in `services/storyShareService.ts` (`projectSharedStory`): the adventure title, each hero's name, class and portrait, every narrated turn with its scene picture, and the final epilogue. It also returns `status` (`fallen` for a party wipe, then `ended` for completed adventures, otherwise `in_progress`) and `recap` (only the STORY SO FAR section or null). Each read includes new turns without starting AI work.

## Shared heroes

A realm member can share one hero as a read-only public card (#243). Built like shared stories: only the SHA-256 of the link token is stored (`hero_shares`, with the hero's `character_id` and no FK to `characters`, which are saved with `INSERT OR REPLACE`), sharing again replaces the link, and deleting the adventure removes its links.

| Route | Who | What |
|---|---|---|
| `GET /session/:id/heroes/:heroId/share` | Realm members and TVs | Whether the hero's link is on, and when it was made |
| `POST /session/:id/heroes/:heroId/share` | Realm members (not TVs) | Makes a new link and returns its token once; an earlier link stops working. 404 `hero_not_found` for a hero outside the adventure |
| `DELETE /session/:id/heroes/:heroId/share` | Realm members (not TVs) | Turns sharing off |
| `GET /hero/:token` | Anyone, signed out | The hero card (name, class, portrait, `levelLabel()`, adventure title), or 404 `hero_not_shared` |
| `GET /preview/hero/:token` | Anyone, signed out | The website's `index.html` with the hero's link preview tags ("Putwick, Level 10, Ten-acious" and the portrait) and `noindex`; generic tags for an unknown or revoked link ([operations](operations.md#shared-story-link-previews)) |

The card is built field by field in `services/heroShareService.ts` (`projectSharedHero`).

On the website the **Share this hero** switch (`components/ShareHeroPanel.tsx`, on the shared `ShareLinkPanel`) sits in the hero popup and on the level 10 celebration, which then waits for a tap instead of moving on by itself. TVs never show it. The public card is `pages/SharedHero.tsx` at `/hero/:token`.
