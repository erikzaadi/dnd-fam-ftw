# DM Prep Guide

DM Prep is an optional free-text field that acts as a creative brief for the AI Dungeon Master. It is set when you create an adventure and can be edited later from the home screen. When provided, the AI reads it on every narration call and weaves it into the story gradually rather than dumping everything at once.

## Quick start

Ordinary prose is enough. Write a few sentences about the premise, the tone (and anything to avoid), and a payoff you would love to see, then paste it into **DM Prep** when creating the adventure (the **Grognard** flow of the new adventure wizard):

```
A grumpy dragon has stolen every bell in the village of Tinkerdale, and the harvest festival is tomorrow.
Keep it silly and cozy: no scary deaths, lots of talking animals, and the dragon should turn out to be lonely rather than evil.
It would be lovely if the heroes win by throwing the dragon a party instead of fighting it.
```

That is all most families need. These notes are suggestions for the storyteller, not rules: the AI weaves them in when the story allows, but dice, HP and the players' choices still decide what happens. Skip DM Prep entirely and the AI writes its own brief.

The **Grognard** flow can also build the brief for you: one optional step each for the world and tone, the villain, people and factions, places (each with an optional level gate, see below), clues and payoffs, secrets, trait themes and encounters. The encounters step has an encounter builder that writes up to 4 [encounter seeds](#encounter-seeds) (enemies with roles, weaknesses and traits, areas with tags, an objective, loot, stage and level), next to a box for other challenges. The review step shows the brief built from your answers in the DM Prep box, with the check below it. You can edit it there; your edit is kept until you choose **Rebuild from my answers**. Skip every step and leave the box empty, and the AI writes the brief.

The rest of this document is for people who want precise control: the structured brief format, encounter seeds, and what the AI does with each part.

---

## How it works

When an adventure is created with a setting description, or when DM Prep is explicitly saved, the backend runs the text through a processing step that:

1. Condenses the prose into a structured campaign brief (stored back as `dmPrep`).
2. Extracts a machine-readable `ENCOUNTER_SEEDS` JSON block from the brief (stored as `dmPrepEncounters`).
3. Generates a short visual-only summary for the adventure preview image.

If you write DM Prep by hand (or edit it after the fact), your text is kept as you wrote it: it is not condensed. When you save, a trailing `ENCOUNTER_SEEDS:` block is split off and stored as `dmPrepEncounters` (the rest is stored as `dmPrep`), and the visual summary is regenerated. Enemies and areas in the seeds get pictures when the adventure has pictures on; one that keeps its name keeps the picture it already had. The edit box on the home page shows only the prose afterwards: saving it without a seed block keeps the stored seeds, saving it with one replaces them, and clearing DM Prep removes them. If the seed JSON can't be read, the whole text is kept as prose and the stored seeds stay as they were. You can also regenerate it from scratch from the adventure's edit screen on the home page.

**Edit in wizard** on the adventure's edit screen opens the DM Prep in the wizard's **Grognard** steps instead of one text box. The saved brief, encounter seeds included, is read back into the steps: each known section goes to its step, a `LOCATIONS` list becomes places (a `LOCATIONS` section that isn't a list stays as written), and anything no step has a place for (text before the first label, an unknown or repeated section, a seed block that can't be read) is kept as written in **Other notes** on the review step. Saving changes the difficulty, pace and setting, and the DM Prep only when the brief changed; the story so far and the heroes' progress stay. If the adventure changed elsewhere since the wizard opened it, saving is refused and nothing is overwritten. A finished adventure can't be edited.

---

## Campaign brief format

The AI generates and reads the brief in this section order. You can write directly in this format to get precise control:

```
PREMISE: The core quest, what is at stake, and why the party matters (1-2 sentences).

TONE: Family-friendly tone guidance - wonder level, danger feel, humor style, one thing to avoid.

VILLAIN: Name + motivation + a sympathetic detail + one recurring tell or behaviour.

RECURRING NPCS: 2 NPCs with names, roles, quirks, and whether they help or complicate things.

FACTIONS: 2 groups with simple goals - one potential ally and one source of trouble.

LOCATIONS: 3 key locations. Each gets a one-line description, an obstacle, and a notable NPC or clue.

SETUP/PAYOFF: 2 quest objects, clues, passwords, or tokens the party finds early and uses later.
              Name where each is found and what later challenge it unlocks.

SECRETS: 3 hidden truths or reveals to surface over time.

ENCOUNTERS: One combat, one exploration challenge, one social challenge, one magical/weird challenge.

TREASURE: 2-3 thematic items or rewards tied to the world.

TRAIT THEMES: (optional, long-lived adventures) 2-3 sources of hero talents in this world.

STAGES: Early - | Mid - | Climax -

DM NOTE: One pacing rule and one fail-forward rule for this campaign.
```

Everything in the prose sections is narrative guidance - it shapes what the AI says and invents, but does not override dice, HP, or any backend mechanic.

### What the AI does with each section

- **PREMISE / VILLAIN / SECRETS** - Surface gradually via clues, dreams, NPC dialogue, and environmental hints. Secrets are not revealed all at once.
- **RECURRING NPCS** - Named NPCs must appear in narration itself (speaking, reacting, looming) - not just in suggested ideas.
- **SETUP/PAYOFF** - When the party reaches the location described, the AI grants the quest object as a real inventory item. When the matching challenge appears later, the narration hints that the carried item could help, and ideas (when a player asks for them) tend to include using it. Nothing forces the players to use it.
- **RIDDLES** - Mention riddles, puzzles, or answer-based obstacles and the AI will occasionally pose a riddle. Players answer in their own words; the server checks the answer against the one recorded when the riddle was posed (see `GAME_ENGINE_RULES.md`, Riddles).
- **TONE / DM NOTE** - Inform pacing and narrative register throughout the session.
- **TRAIT THEMES** (optional) - Where heroes' level-up talents come from in this world, for example "the Bell Order teaches sound magic" or "forest spirits bless those who protect the grove". In long-lived adventures, the traits offered at levels 3, 6, 9 and 10 draw their names and flavor from these themes alongside the hero's class and species. Generated briefs for long-lived adventures include the section. It is read from the brief as written, up to the next section label, so it stays in effect when you edit DM Prep. Themes only shape flavor: the backend still decides how many traits are offered, at which levels, and that each set has a support trait. A brief without the section works as before.

### Location gates (long-lived adventures)

Mark a place with a level to keep it closed until the heroes are ready. Write the gate in brackets right after the place name, anywhere in the brief:

```
LOCATIONS: 1) Willow Market - a busy square; 2) The Mansion (level 3+) - a creaky house on the hill; 3) Ember Spire (level 7 and up) - the dragon's roost
```

`(level 3+)`, `(level 3 and up)`, `(level 3 or higher)` and `(lvl 3+)` all work, for levels 1 to 10. On every turn the backend reads the gates from the brief (`backend/src/lib/locationGates.ts`) and passes the places the party isn't ready for to narration as `lockedLocations`, compared with the party's average level, rounded down. The narrator keeps those places out of reach in a fun, fail-forward way: the door won't budge, or a guardian turns the party back with a hint to grow stronger. Once the party reaches the level, the place drops off the list and is open.

One-evening adventures ignore gates, and a brief without gates plays exactly as before. Gates are read from the brief you wrote, not from the compiled premise, so they still work when the AI uses a shorter version of the brief.

---

## Encounter seeds

The most mechanically significant part of DM Prep is the encounter seed block. Seeds let you define specific enemies, their stats, and the conditions that trigger them. The backend hydrates HP and IDs from the seed - the AI only needs to name the encounter.

### Format

Append this block at the end of your DM Prep (after all prose sections):

```
ENCOUNTER_SEEDS:
[
  {
    "name": "Thornwood Guardian",
    "triggerHint": "when the party enters the Thornwood or disturbs the root network",
    "enemies": [
      {
        "name": "Elder Thornwalker",
        "role": "boss",
        "weaknesses": [
          { "label": "thornwood sap", "school": "nature" }
        ],
        "traits": ["rooted in place", "regenerates in shadow"]
      },
      {
        "name": "Root Tendril",
        "role": "minion",
        "weaknesses": [
          { "label": "open flame", "school": "fire" }
        ],
        "traits": ["brittle when dry"]
      }
    ],
    "areas": [
      { "label": "Collapsed Root Bridge", "tags": ["unstable", "traversal"] },
      { "label": "Moonlit Clearing", "tags": ["open", "bright"] }
    ],
    "objective": "Drive back the guardian before the roots seal the only path forward",
    "lootHint": "Bark of Eternal Night - a gnarled shield fragment that hums in darkness"
  }
]
```

The JSON block must be a valid JSON array. Omit null values instead of writing `null`. Up to 4 seeds are parsed; extras are ignored. Each seed needs a `name` and at least one enemy with a `name` and a valid `role`; a seed that does not is skipped (the others still load). `areas` may be left out.

### Enemy roles and HP

HP is determined by role. The AI cannot override this.

| Role | HP range | Notes |
|------|----------|-------|
| `minion` | 1-3 | Disposable. Falls to a single strong hit. |
| `standard` | 4-8 | An ordinary named foe. |
| `elite` | 9-14 | Tougher than standard. Boss fight sub-threat. |
| `boss` | 15-24 | Climax-level threat. Multiple rounds expected. |
| `hazard` | 0-6 | Environmental threat. Not directly fought - affects areas, imposes conditions. |

The backend uses the midpoint of each range and clamps to the band. You cannot set exact HP; use role to control encounter weight.

### Weaknesses

Each weakness has a `label` (player-facing flavor text) and an optional `school` (the constrained mechanic category).

**label** - freeform, shown to players when revealed. Should feel thematic, not mechanical. Examples: `mirror flash`, `old oath`, `cracked moonstone`, `rusted hinge`, `thornwood sap`, `the name of its true master`.

**school** - controls which magic type exploits the weakness. Valid values:

| School | Meaning |
|--------|---------|
| `fire` | Heat, burning, combustion |
| `frost` | Cold, ice, freezing |
| `light` | Radiance, holy light, illumination |
| `shadow` | Darkness, void, necrotic |
| `nature` | Plants, animals, growth, decay |
| `storm` | Lightning, thunder, wind |
| `mind` | Psychic, charm, illusion, fear |
| `force` | Pure kinetic impact, telekinesis |
| `holy` | Divine blessing, sacred power |
| `mechanical` | Clockwork, constructs, traps |

Omit `school` for a purely narrative weakness with no backend modifier (e.g. a riddle-answer or a specific item).

Weaknesses start unrevealed. They appear in the encounter panel with a `?` until the AI or a player action reveals them through narration.

### Traits

A list of short flavor strings. No mechanical effect - they guide what the AI narrates and what choices it offers. Examples: `immune to fear`, `splits when cut`, `only moves in darkness`, `mimics party voices`.

### Areas

Areas are terrain features visible in the encounter panel. Each has a `label` and optional `tags`.

Tags are freeform strings that inform the AI what environment choices to suggest. Useful tag patterns: `unstable`, `traversal`, `bright`, `dark`, `water`, `elevated`, `cramped`, `open`, `magical`, `hazardous`.

### Objective

Optional. A short string shown in the encounter panel and passed to the AI. Use it to define a non-kill win condition: `escape before the tower collapses`, `protect the merchant until dawn`, `destroy the three seals`. When absent, defeating all enemies ends the encounter.

### lootHint

Optional. A thematic item tied to this encounter. When the encounter resolves, the hero who ended it receives this item (with +1 to their strongest stat) unless someone in the party already carries it, and the turn's narration mentions it. Seeds without a `lootHint` follow the normal difficulty-based loot rules (see `GAME_ENGINE_RULES.md`).

### stage and minLevel (long-lived adventures)

Both are optional and only matter in long-lived adventures, where heroes level up. One-evening adventures ignore them.

- **`stage`**: `early`, `mid` or `climax` (any capitalization). The backend prefers seeds whose stage fits the party's average level: early at levels 1-3, mid at 4-6, climax at 7-10. Matching seeds are offered to the AI first, then seeds with no stage, then the rest.
- **`minLevel`**: a whole number from 1 to 10. The backend never starts the seed while the party's average level (rounded down) is below it, even if the AI names it. Until then the AI does not see the seed at all.

A value that doesn't fit (an unknown stage, a level outside 1-10) is ignored and the rest of the seed still loads.

```
{
  "name": "Dragon of the Spire",
  "triggerHint": "when the party reaches the top of the Ember Spire",
  "stage": "climax",
  "minLevel": 7,
  "enemies": [{ "name": "Ember Wyrm", "role": "boss" }]
}
```

---

## How seeds trigger

The combat agent is instructed to start a seed encounter when the current scene, action result, or story momentum matches the seed's `triggerHint`. In the default resolved-first turn strategy, only that proposal can start a fight. The opt-out `AI_TURN_STRATEGY=parallel` strategy (which also serves opening, rescue, and chapter-start turns) additionally runs an inferred check against narration text: if the narration contains words from the trigger hint, it auto-starts the encounter even if the combat agent did not propose it.

A seed also becomes **due**: scene momentum then tells the narrator to start it this turn by exact name, which makes the combat agent run. A seed is due when the scene has been in combat or challenge pressure past the stale threshold, or when the party has gone a number of player actions with no encounter, whatever the scene reads like (fast 4, balanced 6, cinematic 8; zug-ma-geddon already fights every turn). The count starts again after each encounter ends. The due seed is the first open seed the party is ready for, preferring one whose `triggerHint` shares words with the current scene, the last two narrations or the action.

When an encounter starts from a seed:
1. The backend matches the encounter name against stored seeds.
2. HP and IDs are hydrated from the seed - the AI proposal is used only for extra detail merging.
3. Past encounters are tracked. A seed name that already appears in `pastEncounters` will not trigger again.

This means each named encounter fires exactly once per session. If you want a recurring enemy type, give each occurrence a distinct name (`Goblin Patrol - Forest Gate`, `Goblin Patrol - Ruined Bridge`).

---

## One-evening adventures

The adventure's **format** (one evening or long-lived) is an adventure setting, and it wins over anything the DM Prep says about campaign length. On the website, the new adventure wizard sets it: adventures from the **Grognard** flow (where you write DM Prep) are always long-lived, and the **Apprentice** flow has no DM Prep step and keeps the length the player picked, while the AI writes the brief in the background. For a one-evening adventure:

- Generated campaign briefs add `TONIGHT'S OBJECTIVE:` (player-facing) and `TONIGHT'S PAYOFF:` (private) lines.
- Hand-written DM Prep is compiled into a bounded objective and a private payoff for tonight's chapter. Long campaign notes become one chapter within that world; wider hooks can stay open, and hidden villains or secrets can stay hidden.
- The objective is stored once per chapter. If compilation fails, play is not blocked: the opening scene establishes a goal.
- Editing DM Prep mid-adventure recompiles only the private payoff. The public objective, progress counters and resolved facts are preserved.
- The ending (epilogue) never reads DM Prep, so it cannot reveal secrets.

## Checking a brief

`POST /dm-prep/check` with `{ "dmPrep": "...", "adventureFormat": "one_evening" | "long_lived" }` reads a brief the way the game does and answers what it found, without an AI call or an adventure (`backend/src/lib/dmPrepCheck.ts`):

- `sections`: the section labels above that are present.
- `seeds`: each usable seed's name, enemy count, roles, and `stage` / `minLevel` when set. `skippedSeeds` lists the ones left out and why: no name, no enemy with a name, a role that isn't one of the five, a field that doesn't fit, or more than 4 seeds.
- `gates`: places with a level gate.
- `warnings`: short sentences, for example a missing premise or villain section (only once the brief uses section labels; plain prose is fine), seed JSON that can't be read, or long-lived parts (stages, gates, trait themes) in a one-evening brief. A brief written like the examples in this document gets none.

## Drafting a brief around your own parts

`POST /dm-prep/draft` drafts a brief before an adventure exists, around the parts you already wrote. It is paid AI work like any other generation and stores nothing. Body:

- `worldDescription`, `displayName`, `difficulty`, `gameMode`, `adventureFormat`: the adventure's settings.
- `answers`: your text per section label above (`PREMISE`, `VILLAIN`, `LOCATIONS`, ...). Empty sections are filled.
- `seeds`: encounter seeds you wrote, checked like any seeds.
- `only`: optional list of sections (and `ENCOUNTER_SEEDS`) to draft, so a wizard step can ask for just its part.

The AI writes only the sections you left empty, built around yours; your text is then put back word for word, so it never depends on the AI copying it. The reply is `{ brief, seeds }`: the prose brief in the order above and your seeds first, then new ones (at most 4 in total). With `only`, the reply holds just those parts, and `seeds` is `null` unless `ENCOUNTER_SEEDS` is one of them.

In the website's **Grognard** flow, each story step has a **Fill this in for me** button and the review has **Fill in everything I skipped**. They call this endpoint for the empty parts only (always as a long-lived adventure) and fill just the fields that are still empty, so nothing you wrote is replaced. Drafted encounters join the encounter builder after yours, up to 4. Nothing is sent until you press one.

## Campaign templates

A realm can keep up to 50 saved campaigns to start new adventures from (`backend/src/routes/campaignTemplateRoutes.ts`). Every member can use them; TV sign-ins can only read them. A template holds a name, a one-line description, the world description, difficulty, pacing (`gameMode`) and the DM Prep, stored split like an adventure's: prose plus seeds.

- `GET /campaign-templates`: `{ templates, limit }`, each template as a summary (name, description, encounter count, whether it has a party, `revision`).
- `POST /campaign-templates` with `{ name, description?, worldDescription?, difficulty?, gameMode?, dmPrep }`. `dmPrep` is one text, prose plus an optional `ENCOUNTER_SEEDS:` block, as above; it can't be empty.
- `GET /campaign-templates/:id`: the summary plus the settings, `dmPrep` as one text (seeds without pictures) and `party` (empty without a ready party).
- `PATCH /campaign-templates/:id` with `expectedRevision` and any fields to change. A stale revision gets 409 `stale_revision`, so two people editing never overwrite each other. A `dmPrep` without a seed block leaves the template with no seeds; seeds that keep their names keep their pictures.
- `DELETE /campaign-templates/:id`. Pictures only that template used (seed enemies and areas, party) are deleted with it; pictures an adventure or another template still uses are kept.
- `POST /session/:id/save-template` with `{ name?, description?, includeParty? }`: copies an adventure's DM Prep, seeds (with their pictures), world description, difficulty and pacing. Never its turns, story summary or progress. With `includeParty: true` it also keeps a ready party (up to 6 heroes): each hero's name, class, species, quirk, stats, gender, history and portrait, never their level, XP, traits, HP or items. Edits never change a template's party. Works on finished adventures too; an adventure with no DM Prep yet gets 400 `dm_prep_required`. The name defaults to the adventure's name.

"Save as template" sits on the Grognard wizard's review step (it posts what the review shows, named after the villain or the idea) and in the adventure dialog on Home (it saves the adventure as stored, so unsaved changes must be saved first).

Starting from a template: `POST /session/create` with `templateId`. On its own it copies the template as saved (DM Prep, seeds with their pictures, world description, difficulty, pacing) into a new long-lived adventure; fields sent with it win, and a `dmPrep` sent with it (even empty) replaces the template's, keeping the pictures of seeds whose enemies and areas keep their names. The adventure gets its own copy, so neither it nor the template changes the other; seeds start fresh like any new adventure's. A template with a ready party creates those heroes as new heroes in the adventure: level 1, full HP, nothing carried, the saved portrait (or initials when it has none); players can still swap or add heroes before the first turn. A template id from another realm, or one that is gone, gets 404 `template_not_found`. On the website the wizard's first screen shows "From a template" when the realm has any: pick one, then **Create adventure** (as saved) or **Modify before creating** (the Grognard steps filled in from it; Back on its first step returns to the picker).

Managing templates on the website: **Campaign Templates** on Home opens `/templates`, which lists the realm's templates with **Rename** (name and description), **Edit** and **Delete** (after a confirmation). Edit opens `/templates/:id/edit`, the Grognard wizard steps filled in from the template; Save changes sends `PATCH /campaign-templates/:id` with its revision and returns to the list. Changes go only into the template. A TV sign-in sees the list without the buttons.

Over MCP, `list_campaign_templates` lists the realm's templates and `create_adventure` with `templateId` starts from one the same way, its ready party included unless heroes are described ([docs/mcp/TOOLS.md](docs/mcp/TOOLS.md#create_adventure)).

A template in another realm answers 404. Deleting a realm deletes its templates, and deleting an adventure keeps any picture a template still uses.

## Building DM Prep with an assistant

An AI assistant connected over MCP can build DM Prep with you through the `build_campaign` prompt: a few questions (or one per section in advanced mode), a draft from `draft_dm_prep`, a check with `check_dm_prep`, then a new long-lived adventure from it. `edit_campaign` changes an existing adventure's DM Prep between game nights. The tools and flow are in [docs/mcp/PLAY_GUIDE.md](docs/mcp/PLAY_GUIDE.md#building-a-campaign).

## What DM Prep does not control

- **Dice math** - base thresholds (8/12/16) and roll resolution are fixed.
- **HP values** - set by enemy role, not by prep text.
- **Turn order** - always round-robin through the party.
- **Difficulty** - set when the adventure is created (and editable), not in prep.
- **Rescue limits** - set by difficulty.
- **Image composition** - the image brief is auto-extracted; the inline text is not passed to image generation directly.

---

## Tips for a tighter campaign

- **Name your villain early and repeat them.** The AI will use that name in narration and ideas if it appears in the VILLAIN section.
- **Setup/Payoff items must be specific.** Vague quest objects like "a clue" are ignored. Write "the Warden's Iron Key, found in the guard tower, unlocks the vault in the final stage."
- **Keep encounter seeds to 3-4 max.** More seeds increase the chance of trigger collisions and thin the AI's attention on each one.
- **Use `triggerHint` as a scene keyword, not a player instruction.** Write `when the party reaches the obsidian bridge` not `after two combat encounters`.
- **Hazard enemies pair well with area tags.** A `hazard` enemy named "Lava Crack" with areas tagged `unstable` and `hot` gives the AI rich environment options without requiring a killable target.
- **Traits beat long descriptions.** `blindsight, ignores invisibility` is more useful than a paragraph of lore the AI may not faithfully reproduce.
