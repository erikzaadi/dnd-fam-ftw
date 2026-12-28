# MCP tools

Endpoint: `POST /mcp` (stateless Streamable HTTP, JSON responses), bearer personal access token. Every tool returns a readable text result plus a schema-validated `structuredContent`. Errors come back as `isError: true` with a message ending in `(code)`. Source: `backend/src/mcp/` (schemas in `schemas.ts`, projections in `projection.ts`).

Scopes: `adventures:read` (always granted), `adventures:play`, `adventures:create`, `images:generate`. All tools act only inside the token's realm; adventures elsewhere look missing.

"Paid" tools spend AI budget: they count against the realm's daily usage budget and the per-token (or per connected assistant) `MCP_DAILY_PAID_CALLS_PER_TOKEN` ceiling (default 200 per UTC day; `0` pauses paid tools while reads keep working).

| Tool | Scope | Paid | Purpose |
| --- | --- | --- | --- |
| `list_adventures` | read | no | Adventures in the realm, most recently played first |
| `get_adventure` | read | no | Current state and latest turns; never advances play |
| `preview_action` | play | yes | Server interpretation and mechanics of the player's action, or a clarification question |
| `confirm_action` | play | yes | Commit a previewed action, or an idea from `get_ideas`, as a turn; returns an operation |
| `get_ideas` | play | when new | The game's three ready actions for the hero who is up, like the website's "Give me ideas" |
| `let_ai_hero_act` | play | yes | Play one turn for the AI hero who is up; returns an operation |
| `get_operation` | read | no | Wait for an operation and get the turns it committed |
| `ask_dm` | play | yes | Out-of-character question about the scene |
| `create_adventure` | create | yes | New text-only adventure plus its opening; returns an operation |
| `quick_start_adventure` | create | yes | Surprise world and party, like the website's "Quick Start"; returns an operation |
| `start_onboarding_adventure` | create | yes | Copy of the guided intro campaign, like "Get Me Rollin'"; opening already written, no operation |
| `edit_hero` | play | automatic portraits only | Change a hero between turns |
| `manage_adventure` | play | varies | `wrap_up` (free), `end_here` (never budget-refused), `continue_world` (paid), `retry_opening` (paid), `set_images` (free), `set_settings` (free; paid only when switching to one evening needs a new objective) |
| `get_scene_image` | read | no | Existing picture of one scene as an MCP image block (max 1 MiB), or a text fallback |
| `generate_scene_image` | images:generate | yes | Paint a picture for one scene on request (image policy `on_demand` or `automatic`) |
| `check_dm_prep` | read | no | Check a DM Prep brief before starting an adventure with it: sections found, encounter seeds, location gates, warnings |
| `draft_dm_prep` | create | yes | Draft the DM Prep sections the player left empty from their answers; stores nothing |
| `get_dm_prep` | read | no | An adventure's DM Prep with its encounter seeds and the `check_dm_prep` result |
| `update_dm_prep` | play | yes | Replace an adventure's DM Prep between game nights; progress stays |
| `list_campaign_templates` | read | no | The realm's saved campaigns, to start one with `create_adventure` and `templateId` |
| `save_campaign_template` | create | no | Save an adventure's campaign as a template, like the website's "Save as template" |
| `add_hero` | play | pictures only | Add a hero to a running adventure, like the website's Assemble Heroes |
| `remove_hero` | play | no | Remove a hero from an adventure for good, like the website's remove |
| `pick_trait` | play | no | Pick the player's chosen trait from a hero's trait offer (long-lived adventures) |
| `get_usage` | read | no | Today's budget: the realm's text and picture use, adventures kept, reset time, and this connection's assistant actions |

| `hero_share_link` | read (`status`), play (`create`, `stop`) | no | Check, make or stop a hero card's public link, like the website's Share hero |
| `adventure_share_link` | read (`status`), play (`create`, `stop`) | no | Check, make or stop a public link to an adventure's story, like the website's Share story |

Prompts (optional): `start_adventure(idea?, heroes?)`, `quick_start()`, `start_guided_intro()`, `resume_adventure(title?)`, `build_campaign(idea?, mode?)` (`apprentice` default or `advanced`: draft, check, then create with `dmPrep`), `edit_campaign(title?)` (read, check, then update DM Prep). The flow is in [PLAY_GUIDE.md](PLAY_GUIDE.md#building-a-campaign).

## list_adventures

Input: `cursor?`, `limit?` (1-25, default 10).
Output: `adventures[]` (`id`, `title`, `status` `active|concluding|completed|party_defeated`, `format`, `turn`, `lastPlayedAt`, `party[]` name/class/species), `nextCursor`.

## get_adventure

Input: `adventureId`, `historyLimit?` (1-10, default 3), `beforeTurnId?`.
Output: `id`, `title`, `revision`, `turn`, `status`, `format`, `chapter`, `phase`, `objective`, `resolution`, `wrapUpRequested`, `originStory`, `autoConfirmSafe`, `imagePolicy`, `difficulty`, `pacing`, `narrationStyle`, `ideasEveryTurn`, `activeHeroId`, `activeHeroName`, `activeHeroIsAi` (null, null and false once the adventure has ended), `party[]` (hero `id`, name, `pronunciation` (how to say the name, or null), class, species, gender, quirk, `playedBy` `family|ai`, `aiRole` `healer|tank|helper` or null, `history` for heroes from an earlier adventure, stats, HP, inventory with item `id`s, descriptions and `bonuses`, effects; in long-lived adventures `level`, `xp`, `traits[]` and `traitOffer`, null in one-evening ones), `encounter` (enemies with traits and discovered weaknesses only), `activeOperation`, `latestOperation`, `history[]`, `historyCursor`.

A trait is `name`, `description`, `support` (helps an ally or the team) and `whenItWorks`, the plain line the website shows too ("Adds +2 healing when Pip heals a teammate. Works on a successful roll."), null for a trait from before effects existed; the raw effect stays on the server. The text result lists each hero's traits with that line ("Traits: Patch Up (adds +2 healing when Pip heals a teammate)"). `traitOffer` (`level`, `options[]`) is set while a hero who reached level 3, 6 or 9 has a trait to pick (the level 10 signature trait is granted and shows up in `traits`), and the text result then says "Pip reached level 3 and can pick a trait", with each option's description and line, so they can be read aloud.

A turn: `turnId`, `createdAt` (when it was committed, or null), `turnType`, `heroName`, `playedByAi`, `action` (`text`, `success`, `roll`, `bonuses[]` (`label`, `amount`: the stat, items, help, gear, edge, buffs or curses that were not zero; `reason`: why a social edge or spotlight was given, null for the rest), `total` (die plus bonuses, null without a roll), `target`, `stat`), `rollNarration`, `narration`, `changes[]` (a level-up reads "Pip reached level 4 (+2 max HP)"), `levelUps[]` (`heroName`, `level`; long-lived adventures only), `hasImage`. When a new turn in `get_operation` has a level-up or a rolled natural 20, its text adds one `Celebrate:` line asking for a short cheer; `get_adventure` history never does.

## preview_action

Input: `adventureId`, `expectedRevision`, `action` (player's words, max 600), `clarifications?` (max 2 `{ question, answer }`), `item?` (`use` `use_item|give_item`, `itemId`, `ownerHeroId` (the hero who is up, `activeHeroId`), `targetHeroId?`), `requestId?` (dedups retries for 10 minutes).
Output: `outcome` `preview|clarification`, `previewId`, `revision`, `heroName`, `question`, `originalAction`, `interpretedAction`, `stat`, `difficulty`, `target`, `bonuses[]` (text lines: the hero's stat, item stat bonuses by item, active buffs or curses, help, gear, edge, weak point), `warnings[]`, `itemAction`, `autoConfirmEligible`.

Errors: `stale_revision`, `not_your_turn` (gear of a hero who is not up), `item_unavailable`, `riddle_unclear`, `riddle_answer_unknown`, `clarification_limit`, `request_id_conflict`, budget codes.

## confirm_action

Input: `adventureId`, `previewId`, `expectedRevision`, `requestId` (8-100 chars), `undoWindow?`.
Output: `operation` (`id`, `requestId`, `kind`, `status`, `resultRevision`, `turnId`, `errorCode`, `createdAt`, `updatedAt`, and `completedAt` once it completed or failed), `replayed`, `retryAfterSeconds`. Every time is UTC ISO 8601 ending in `Z`.

With `undoWindow: true` (only for `autoConfirmEligible` previews, else `needs_player_ok`) the server waits 5 seconds before accepting; if the client drops or cancels the call in that time (for example Esc in a text chat), nothing is sent and the call returns `undone`. A cancel after the wait may arrive after the server accepted the action: check `get_operation` with the `requestId` before treating it as stopped. The preview must come from the same token and the current revision. The same `requestId` always returns the original operation, even after the preview expired. Errors: `stale_preview`, `stale_revision`, `operation_in_progress`, `request_id_conflict`, `adventure_completed`, `game_over`, budget codes.


Instead of `previewId`, send `ideaId` from `get_ideas` to play the idea the player picked as a suggested choice, as a tap on the website does. Send exactly one of the two (`invalid_request` otherwise). The same request id, revision and undo window rules apply; an idea needs no `autoConfirmEligible` check, since the player picked it. An idea from an earlier turn is refused with `stale_choice`.

## get_ideas

Input: `adventureId`, `expectedRevision`. Needs `adventures:play`.
Output: `heroId`, `heroName` (the hero who is up), `ideas` (`ideaId`, `text`, `stat`, `difficulty`, `target` (the roll needed, or null), `riddleAnswer`, `trait` (the hero's trait the idea uses, or null; the text says "(uses Patch Up)")), `revision`.

Uses the website's ideas code (`requestIdeas` in `ideasService.ts`): ideas fit the scene, the hero, the fight, items and combos, and every viewer sees the same ones. Free when this turn already has ideas (for example with ideas every turn on); otherwise one paid call is admitted first. Refused with `stale_revision`, `operation_in_progress`, `stale_ideas`, `adventure_completed`, `game_over`, `ideas_rate_limited`, `ideas_unavailable` and budget codes. Read the ideas aloud and let the player pick; never pick for them.
## let_ai_hero_act

Input: `adventureId`, `expectedRevision`, `requestId` (8-100 chars), `hint?` (max 200: the player's own words when they suggest, without deciding, what the AI hero might do), `untilFamilyHero?`, `stopBeforeHeroId?`, `maxTurns?`.
Output: same as `confirm_action`.

Plays one turn for an AI hero (a hero with `playedBy: "ai"`) when that hero is up (`activeHeroIsAi`), the same turn the website's AI hero countdown plays: the server picks one of the turn's ideas by the hero's role and resolves it as an ordinary suggested choice, marked `playedByAi`. An AI hero never wins the finale, a riddle or the scene goal. The assistant presents the scene first and calls it on the player's next message, one AI turn per reply (turn by turn, the default), unless the player asked for AI turns in a row (`untilFamilyHero`), told in one recap once the run is done; the server does not hold the call. With a `hint` the server makes fresh ideas that lean toward it, for this turn only, and still picks by role; the hint is never the action, a riddle answer or a scene win. Counts as one paid call; a hint costs one extra ideas (text) request within it. The same `requestId` with another hint is a `request_id_conflict`. The same `requestId` returns the original operation. Errors: `not_ai_hero` (a family hero is up: preview the player's action instead), `stale_revision`, `operation_in_progress`, `no_ai_hero_idea`, `stale_ideas`, `request_id_conflict`, `adventure_completed`, `game_over`, budget codes.

With `untilFamilyHero: true` it plays the AI heroes in a row inside the one operation and stops when a family hero or `stopBeforeHeroId` (an AI hero the player will play) is up, a trait waits for a pick, the party is rescued, the story ends, or `maxTurns` turns are played (default and cap: the AI heroes in the party). Every turn is its own paid call; a `hint` is for the first one. When a later turn fails or the budget refuses it, the operation is `failed` with that code, and `get_operation` still returns the turns already saved: carry on with a new call. Extra errors: `unknown_hero`, `stop_before_hero` (that hero is already up), `invalid_request` (`stopBeforeHeroId` or `maxTurns` without `untilFamilyHero`).

## get_operation

Input: `adventureId`, `operationId?` or `requestId?`, `waitSeconds?` (0-25, default 20), `afterTurnId?`.
Output: `operation`, `done`, `revision`, `turns[]` (every turn the operation committed so far, oldest first, also while it is still running; with `afterTurnId` only newer ones), `retryAfterSeconds`, `message`, `nextHero` (`name`, `isAi`: the hero who is up once it is done; null while running or after the story ended), `partyHealth` (null while pending, then each hero’s `name`, `hp`, `maxHp`, `status`, `isAi` and `isActive`), `combat`, `opening`, `traitOffers[]` (`heroId`, `heroName`, `level`, `options[]`: heroes with a trait to pick), `grantedTraits[]` (`heroId`, `heroName`, `name`, `description`, `whenItWorks`: level 10 signature traits earned in this operation).

With `afterTurnId` (0 for the first call) the wait ends as soon as there is a newer turn, for a client that can show progress while the assistant is still working on its reply; it calls again with the last `turnId` for the rest. Chat apps show a reply only once it ends, so assistants leave it out: the wait then lasts until the operation is done or `waitSeconds` is over, and the last call returns every turn.

`combat` is set when the operation's turns were part of a fight: `started` (its first turn is in this operation), `ended`, `outcome` (`active|defeated|fled|surrendered|resolved`), `encounter`, and `summary[]`, ready-to-show text: the foes (role, HP, traits, discovered weaknesses) when it starts, each foe's remaining HP while it goes on, the outcome when it ends.

`opening` is set only for a completed `start` operation (a new adventure's opening scene): `title`, `originStory` (how the party came together, as on the website's origin page; null if it could not be written in time) and `party[]` (`name`, `class`, `species`, `quirk`, `history`). The origin story is written when the adventure starts; `get_operation` waits up to 10 more seconds for it.

In a long-lived adventure new traits are written just after the turn commits, so when a hero leveled up `get_operation` waits up to 10 more seconds for theirs. The text result then has one line per hero right after the cheer: the options to read aloud for a pick, or the signature trait the hero earned at level 10. A trait still missing after the wait gets an "in a moment" line: call `get_adventure` before the next `preview_action`. While an offer waits, `preview_action` also names it once per connection.

`unknown_operation` for a `requestId` means the write never reached the server and can be sent again with the same `requestId`.

## ask_dm

Input: `adventureId`, `question` (max 300).
Output: `answer`, `turnId`, `revision`. Errors: `operation_in_progress`, `stale_question`, `ask_rate_limited`, `no_scene`.

## create_adventure

Input: `premise?` (3-600; needed unless `templateId` is given), `heroes?` (`"auto"` or 1-5 `{ name, class, species, quirk?, playedBy?, aiRole? }`), `partySize?` (auto only, default 3), `format?` (`one_evening` default), `images?` (`off` default, or `on_demand`), `difficulty?` (`easy|normal|hard`, default `normal`), `pacing?` (`cinematic|balanced|fast|zug-ma-geddon`, default `balanced`), `dmPrep?` (up to 50,000 characters, the format in [DM_PREP.md](../../DM_PREP.md)), `templateId?` (from `list_campaign_templates`), `requestId`.
Output: `adventureId`, `operation` (the opening), `replayed`, `retryAfterSeconds`.

With `dmPrep`, the adventure is always `long_lived` (a `format` of `one_evening` is ignored and the result text says so). The DM Prep is stored as written, with an `ENCOUNTER_SEEDS` block stored as the adventure's encounter seeds, and the opening starts from it: no other brief is written. Writing DM Prep at creation needs only `adventures:create`. `difficulty`, `pacing` and `dmPrep` are part of the request: the same `requestId` with different values is refused as `request_id_conflict`.

With `templateId`, the adventure starts from that campaign template of this realm, as the website's "Create adventure" on a template does: its DM Prep, encounter seeds (with their pictures), world, difficulty and pacing, always `long_lived`, named after the template. A `premise`, `difficulty` or `pacing` sent with it wins over the template's. A template with a ready party gives its heroes (level 1, full HP, no items) unless `heroes` describes others. `templateId` together with `dmPrep` is refused as `invalid_request`; a template from another realm, or one that is gone, as `template_not_found`. The adventure gets its own copy: changing it never changes the template.

A described hero with `playedBy: "ai"` is an AI hero, with `aiRole` `healer`, `tank` or `helper` (default `helper`); `aiRole` without `playedBy: "ai"` is refused as `invalid_request`, and a party with no family hero as `needs_family_hero`. A template's ready party keeps its AI heroes.

Never paints pictures by itself (`off` or `on_demand`). Stats and HP come from the class. The same `requestId` resumes the same adventure after a timeout, a concurrent duplicate, or a restart; an opening interrupted by a restart is reported as failed, never re-run automatically. Errors: `session_limit`, `request_id_conflict`, `adventure_deleted`, budget codes.

## quick_start_adventure

Input: `images?` (`off` default, or `on_demand`), `requestId`.
Output: same as `create_adventure`.

The website's "Quick Start: Roll the Bones" (`POST /session/instant-start`): a random world seed, pace, and ready party, then the opening as an operation. For a player who just wants to start or be surprised. Same `requestId` behaviour and errors as `create_adventure`.

## start_onboarding_adventure

Input: `requestId`.
Output: same as `create_adventure`, with `operation` always `null`.

The website's "Get Me Rollin'" (`POST /session/onboarding-start`): a copy of the onboarding campaign with its party and opening scene already written, so read it with `get_adventure`. For a new player who wants the guided intro. The website suggests first moves after the opening by itself; the assistant offers two or three instead. The same `requestId` returns the same copy. Errors: `session_limit`, `request_id_conflict`, `adventure_deleted`, budget codes.

## edit_hero

Only when the player asks (or says yes to keeping an AI hero they just played), send `adventureId`, `heroId` and `expectedRevision` from `get_adventure` with at least one of `name`, `class`, `species`, `gender`, `pronunciation`, `quirk`, `history`, `playedBy`, `aiRole` or `stats`. `pronunciation` is a plain respelling ("THRUM-bo", max 40 characters); send an empty string to clear it. Set `playedBy` to `family` or `ai`, keeping at least one family hero; `family` lets the family play an AI hero from now on. Only AI heroes can have an `aiRole` (`helper`, `tank` or `healer`). For stats send all three integers from 1 to 5 (`might`, `magic`, `mischief`). Other fields stay as they are. Level, XP, HP, traits, items and status change through play.

Returns the hero, revision and `repainting`. A running turn or stale revision blocks the edit. An unchanged hero costs nothing and keeps the revision. Changing only the player, AI role or pronunciation keeps the portrait. Other changes require one picture call when pictures are automatic. A picture limit refuses the whole edit. Off and on-demand use initials.

## manage_adventure

Input: `adventureId`, `action` (`wrap_up|end_here|continue_world|retry_opening|set_images`), `expectedRevision`, `requestId`, `format?` (continue only), `images?` (`off|on_demand|automatic`, set_images only).
Output: `action`, `operation` (null for `wrap_up` and `set_images`), `replayed`, `revision`, `retryAfterSeconds`.

`set_images` changes the adventure's single image policy for everyone playing it (the website's savings switch is the same setting: savings on = `off`, off = `automatic`). Switching to `automatic` also paints a portrait in the background for each hero still showing an initials avatar (picture budget permitting); the tool call itself stays free.


`set_settings` changes any of `difficulty` (`easy`, `normal`, `hard`), `pacing` (`cinematic`, `balanced`, `fast`, `zug-ma-geddon`), `format` (`one_evening` or `long_lived`), `narrationStyle` (`plain` or `grand`) and `ideasEveryTurn`, with `expectedRevision`. It uses the website's settings code (`changeAdventureSettings` in `adventureLifecycleCommands.ts`): switching to long-lived pays the XP of encounters, riddles and deals already won this chapter, once; switching to one evening writes a new objective in the background when the adventure has none, which admits one paid call first. A finished adventure's format can't change (`adventure_completed`; pick it with `continue_world`). Settings affect everyone playing the adventure, so change them only when the player asks. `get_adventure` shows the current `difficulty`, `pacing`, `narrationStyle` and `ideasEveryTurn`.
## get_scene_image

Input: `adventureId`, `turnId`. Returns an MCP `image` content block plus a caption, or text explaining why not (no picture, too large, or a picture reused from the realm preview) with a link to the adventure on the website. Never paints.

## generate_scene_image

Input: `adventureId`, `turnId`, `requestId`. Needs `images:generate`, an image policy other than `off`, and picture budget. One picture per turn: an existing one is returned for free. Waits up to 25 seconds, then asks the host to call `get_scene_image` later. A failed request id is reported, never re-run; a new request id tries again. Errors: `images_off`, `picture_limit`, `image_failed`, `turn_not_found`, budget codes.

## check_dm_prep

Input: `dmPrep` (1-50000). Read-only and free; needs no adventure. Checks the brief as a long-lived adventure (DM Prep adventures always are, see `DM_PREP.md`).
Output: `sections` (brief sections found), `hasSeedBlock`, `seeds` (`name`, `enemyCount`, `roles`, `stage`, `minLevel`), `skippedSeeds` (`index`, `name`, `reason`, `field`), `gates` (`name`, `minLevel`), `warnings`.

## draft_dm_prep

Input: `worldDescription?` (max 2000), `difficulty?`, `pacing?`, `answers` (brief section to the player's text, max 4000 each), `seeds?` (max 20, kept as given), `only?` (sections to draft), `requestId`. Needs `adventures:create`. Always drafts for a long-lived adventure and stores nothing: the result is meant to be shown to the player, edited, and passed to `create_adventure` as `dmPrep`.
Output: `brief`, `seeds` (null when none), `dmPrep` (brief and seed block joined, ready to pass on), `replayed`.

The same `requestId` with the same input returns the same draft for 10 minutes. Errors: `request_id_conflict`, `rate_limit`, `draft_failed`, budget codes.

## get_dm_prep

Input: `adventureId`. Read-only and free.
Output: `adventureId`, `dmPrep` (prose and seed block joined, null when there is none), `seeds` (stored seeds, without pictures), `check` (as `check_dm_prep`, for the adventure's format), `finished`, `revision`.

## update_dm_prep

Input: `adventureId`, `expectedRevision`, `dmPrep` (1-50000, the whole new text). Needs `adventures:play`; paid, since saving recompiles the hidden plan and image brief in the background. Uses the same code as the website's edit dialog: a trailing `ENCOUNTER_SEEDS:` block replaces the stored seeds (enemies and areas that keep their name keep their pictures), prose alone keeps them. Mid-adventure only the hidden payoff is recompiled: the story so far, the public objective and progress stay.
Output: `adventureId`, `revision`, `seedCount`, `check`. Errors: `stale_revision`, `operation_in_progress`, `adventure_completed` (finished adventures are read-only), budget codes.

DM Prep holds the adventure's secrets. These four campaign tools return DM notes, so their results are for the person building the campaign, not to be read aloud at the table.

## list_campaign_templates

Input: none. Read-only and free.
Output: `templates` (`id`, `name`, `description` (a one-line premise), `encounterCount`, `hasParty`, `partySize`), `limit` (how many a realm may keep). Only this realm's templates, most recently changed first. The DM Prep is not listed: read it with `get_dm_prep` once an adventure exists. Save one from an adventure with `save_campaign_template`; templates are changed and deleted on the website.

## save_campaign_template

Input: `adventureId`, optional `name` (defaults to the adventure's name), `description` (a one-line premise) and `includeParty`. Needs `adventures:create`; free.
Output: `templateId`, `name`, `hasParty`. Start it later with `create_adventure` and `templateId`.

Uses the website's "Save as template" code (`services/campaignTemplateSave.ts`): saves the DM Prep, encounter seeds, world description, difficulty and pacing, and with `includeParty` the heroes as they were made. Never the story so far, levels, XP, traits or items. Refused with `dm_prep_required` (the adventure has no DM Prep) and `template_limit_reached` (the realm keeps at most 50 templates).

## add_hero

Input: `adventureId`, `expectedRevision`, `name`, `class`, `species`, optional `quirk`, `gender`, `pronunciation`, `playedBy` (`family` or `ai`) and `aiRole` (AI heroes only). Needs `adventures:play`.
Output: `hero` (as in `get_adventure`), `revision`, `painting` (a portrait is being painted in the background).

Uses the website's add hero code (`addHero` in `heroEditService.ts`): the hero starts at level 1, with stats from its class (as in `create_adventure`) and starting hit points for its class, and becomes the active hero when nobody is. A party has at most 5 heroes and keeps one family hero. With pictures `automatic`, one assistant picture call is admitted before anything is written; otherwise it's free and the hero gets an initials avatar. Errors: `party_full`, `needs_family_hero`, `invalid_request`, `operation_in_progress`, `stale_revision`, picture budget codes.

## remove_hero

Input: `adventureId`, `heroId`, `expectedRevision`. Needs `adventures:play`; free. Annotated `destructiveHint: true`.
Output: `removedHeroId`, `activeHeroId` (the hero who is up now), `revision`.

Uses the website's remove code (`removeHero` in `heroEditService.ts`): the hero, its items and its progress are gone for good, and when the removed hero was up the turn passes to the next one. Only when the player asks, and confirm the hero's name with them first. Errors: `last_hero` (the only hero in the party), `needs_family_hero` (the last family hero), `not_found` (unknown hero), `operation_in_progress`, `stale_revision`.

## pick_trait

Input: `adventureId`, `heroId`, `traitName` (exactly as in the hero's `traitOffer`), `expectedRevision`.
Output: `heroId`, `trait` (`name`, `description`, `support`, `whenItWorks`), `revision`.

Free. Only the player picks: read the offered traits aloud and send their choice. The trait joins the hero's traits and the offer is cleared, as on the website. Refused with `not_long_lived`, `no_trait_offer`, `trait_not_offered`, `not_found` (unknown hero), `operation_in_progress` and `stale_revision`.

## get_usage

Input: none. Read-only and free: reading it uses up nothing.
Output: `tier` (the tier name the website shows), `text` and `pictures` (`used` today and the daily `limit`), `picturesPaused`, `adventures` (`used` and `limit`), `resetsAt` (midnight UTC), `connection` (this connection's paid assistant actions `used` today and its daily `limit`). A null `limit` means no limit. The realm numbers are the same as the website's usage page; donation and upgrade links are left out.

## hero_share_link

Input: `adventureId`, `heroId`, `action` (`status`, `create` or `stop`), `confirmPublic` (needed as `true` for `create`).
Output: `heroId`, `shared`, `since` (when the current link was made, ISO, or null), `link` (only right after `create`, else null).

Free. Uses the website's hero share links (`heroShareService.ts`): the public page `/hero/<token>` shows the portrait, name, class, level, quirk, traits and the adventure's title, and stays out of search engines.

- `status` needs only `adventures:read`. Only the link's hash is stored, so an existing link can't be shown again; making a new one turns the old one off.
- `create` needs `adventures:play` and `confirmPublic: true`; without it nothing is written and the call is refused with `confirm_public_required`, saying the card becomes public to anyone with the link. Returns the full link once, built from `FRONTEND_URL` like the website's (the path alone when it isn't set). Only when the player asks, and ask them first.
- `stop` needs `adventures:play` and turns the link off.

Errors: `hero_not_found`; another realm's adventure is not found.

## adventure_share_link

Input: `adventureId`, `action` (`status`, `create` or `stop`), `confirmPublic` (needed as `true` for `create`).
Output: `adventureId`, `shared`, `since`, `link` (only right after `create`, else null).

The same shape, scopes and rules as `hero_share_link`, for the whole story: it uses the website's story share links (`storyShareService.ts`). The public page `/story/<token>` shows the recap, the heroes and every scene so far, with the adventure's status (`in_progress`, `ended` or `fallen`), so a story can be shared while it is still being played. Without `confirmPublic: true`, `create` writes nothing and is refused with `confirm_public_required`, saying the whole story so far becomes public to anyone with the link. Another realm's adventure is not found.

## Turn card (MCP Apps)

Chat hosts that support MCP Apps can show the latest narration and dice result under `get_operation` and `get_adventure`. Other clients get the same text as before. The page bundles its scripts and styles. Hosts restrict all write tools to the model.

The card shows the newest turn first, with earlier turns from the same operation folded away. It includes rolls, narration, changes, party HP, the active hero and enemy health in combat. It requests an existing scene through `get_scene_image` when available. It never generates a picture.

When a `get_operation` result has a level-up or a rolled natural 20, the card plays the huzzah the website plays for both, once per result: it remembers the newest turn in storage, so a re-render, an older card or `get_adventure` history plays nothing. The sound is inlined as `data:` audio, which the default MCP Apps CSP allows, so the card still loads no URLs. Most hosts block sound until someone has touched the card; then it shows a "Play the cheer" button instead. Voice modes don't show the card and get the spoken cheer instead.

While the DM writes or after the ending there are no buttons. Otherwise the player can send an action, ask for ideas or let an AI hero act. Buttons send a player message to chat once. The assistant follows the usual preview and confirmation rules. Hosts that share storage between frames also disable older revisions as new cards appear.

To look at the card without a chat app, run `cd backend && npm exec -- tsx --conditions=source src/scripts/turnCardPreview.ts /tmp/turn-card` and open the files in a browser. Each page shows one state from `backend/src/mcp/turnCardFixtures.ts`, light above dark, without the borders and theme a chat app adds.
