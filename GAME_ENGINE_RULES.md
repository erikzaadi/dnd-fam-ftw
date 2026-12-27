# Game Engine Rules

This document describes the complete mechanical rules for the AI DM game engine. The AI is purely a narrator : all game state mutations are deterministic and happen in the backend before the AI ever sees the result.

---

## Contents

- **Player mechanics:** [Stats](#stats) · [Rolling](#rolling) · [Damage](#damage) · [HP & Downed State](#hp--downed-state) · [Turn Rotation](#turn-rotation) · [AI Heroes](#ai-heroes) · [Action Types](#action-types) · [Item Properties](#item-properties) · [Party Wipe & Recovery](#party-wipe--recovery) · [Game Mode](#game-mode) · [Difficulty Settings](#difficulty-settings)
- **Story and AI:** [Adventure Lifecycle (one evening vs long-lived)](#adventure-lifecycle-one-evening-vs-long-lived) · [Hero Levels and XP](#hero-levels-and-xp) · [AI Role & Constraints](#ai-role--constraints) · [Rolling Story Summary](#rolling-story-summary) · [DM Prep](#dm-prep) · [Image Generation](#image-generation) · [Character History](#character-history)
- **Persistence and turn plumbing:** [Turn Paths](#turn-paths) · [Operations and Revisions](#operations-and-revisions) · [Downed Character UI Rules](#downed-character-ui-rules)

Player-facing wording of these rules lives in `frontend/src/pages/HowToPlay.tsx`; how the AI agents produce a turn is in [MULTI_AGENT_WORKFLOW.md](MULTI_AGENT_WORKFLOW.md).

---

## Stats

Every hero has three stats. Stats range from 1 (bad) to 5 (exceptional), set at character creation.

| Stat | Used for |
|------|----------|
| **Might** | Physical attacks, feats of strength, breaking things |
| **Magic** | Spells, arcane effects, healing abilities |
| **Mischief** | Stealth, deception, trickery, persuasion |

### Stat bonuses from inventory

Items can carry `statBonuses` (e.g. `{ might: +1 }`). These stack onto the stat value during roll resolution. The AI caps new item bonuses at +3 per stat. A character's effective stat for a roll is:

```
effective stat = base stat + sum of all inventory statBonuses for that stat
```

---

## Rolling

When a `perform` action is taken, the backend rolls:

```
roll (d20) + effective stat  ≥  difficulty target  →  success
```

Combo/help choices can add a small backend-owned helper bonus:

```
roll (d20) + effective stat + helper bonus  ≥  difficulty target  →  success
```

The helper bonus is currently `+2` and applies when the submitted action exactly matches a current `combo` choice with an active ally in `helperCharacterName`. Free-text actions can also earn it when they clearly name an active ally.

Inventory-aware choices can add a small backend-owned marked gear bonus:

```
roll (d20) + effective stat + marked gear bonus  ≥  difficulty target  →  success
```

The marked gear bonus is currently `+2` and applies when the submitted action exactly matches a current `item` choice whose `itemOwnerName` is active and whose `itemName` exists in that character's inventory. Free-text actions can also earn it when they clearly name a real item carried by an active party member.

Social and spotlight choices can add a small backend-owned character edge bonus:

```
roll (d20) + effective stat + character edge bonus  ≥  difficulty target  →  success
```

The character edge bonus is currently `+2` and applies when the submitted action exactly matches a current `social` or `spotlight` choice. Free-text actions can also earn it when they clearly describe a social play or spotlight the acting hero's class, species, quirk, history, or specialty. Previews and turn results over MCP say why it was given.

Free-text inferred bonuses are conservative and capped at two inferred bonus categories per action.

### Action preview

Typing (or saying) what the hero tries is the main way to play, and it is a single step for the player. Every typed action gets one preview call (stat, target, bonuses, warnings) before the turn is spent, but a clean preview is only shown briefly. The 3-second Undo window starts when the player presses Enter and runs while the DM reads the action; the action is sent once the window is over and a clean preview is in, whichever comes last (`ActionDock.tsx`, `needsConfirmation`; the terminal and MCP use the same rule). Undo while the DM is still reading drops the preview when it arrives. A confirm step appears only when the preview is worth a second look: warnings (a claimed outcome, a missing item, a riddle answer, a failed preview), an item action, dictated text (it can be misheard), or the player's **Ask before sending** setting. An idea picked from **Give me ideas** skips the preview and uses its stored choice descriptor.

The preview API accepts only the action text. The backend infers the active character, class, quirk, stats, current scene, story summary, recent turns, warnings, and possible free-text bonuses from the saved session.

This keeps preview, narrating state, and final turn resolution aligned with the current active hero. The client should not send character class, quirk, or previous-turn context in the preview body.

A player describes an attempt, never a result: "I persuade the guard" is previewed as trying to persuade. When a missing or ambiguous target, item, or intent would clearly change what happens ("I throw it at them" with two possible targets), the preview can return a short question instead of a preview (`{ kind: 'clarification', question }`). Nothing is stored or spent. The client sends the reply back with the original draft, and the preview reads them together. Questions are offered only to clients that declare `supports: ['clarification']`, and for at most 2 rounds; after that the preview interprets as best it can. A failed preview call is never turned into a question. Riddle questions follow the same contract (see Riddles).

The backend also assigns an `impact` to rolled actions:

| Impact | Meaning |
| --- | --- |
| `normal` | Ordinary success or failure. |
| `strong` | The result beat or missed the target by a wide margin. The story should add a meaningful extra advantage or consequence. |
| `extreme` | Natural 1, natural 20, or a massive margin. The story should make the result memorable and drastic without breaking game state. |

Natural 1 and natural 20 are derived from the raw d20 `roll`; no separate critical flag is required for new results.

### Base thresholds

| Difficulty | Base target |
|------------|-------------|
| easy | 8 |
| normal | 12 |
| hard | 16 |

### Dynamic difficulty targets (per-action)

Each choice can carry a `difficultyValue` : a specific numerical target the AI considers appropriate for that exact action in the current situation. This is sometimes called **DRAMA LLAMA** internally. If present, `difficultyValue` overrides the base threshold for that roll.

This allows the AI to say "picking this lock in the dark is a 14, not a standard 12" without changing the difficulty label. The acting character's exact target is shown in the die result popup as `>= N`.

The resolved `actionDifficultyTarget` is stored in turn history so it can be displayed in the history panel.

**Typed actions** (`getFreeActionDifficulty` in `freeActionPolicyService.ts`): the base target follows the adventure's difficulty (easy 8, normal 12, hard 16). The preview model proposes a target for this action in the current situation, and the backend clamps it to the base plus or minus 4; the label becomes the nearest of easy, normal and hard. Simple path actions (7), healing the party (8) and the support intents bless, aid and rally (8) keep their fixed easy targets. The preview stores the target, so the confirm dialog and the roll use the same number; the party-level offset still adds on top.

A natural 1 on the d20 is a **Critical Failure** and always fails, even if stat, item, helper, marked gear, and character edge bonuses would otherwise meet the target (see damage below).

A natural 20 on the d20 is a **Critical Success** and always succeeds, even if the total would otherwise miss the difficulty target. The backend marks this result as `impact: "extreme"`.

### DRAMA LLAMA roll flavor

The AI receives the resolved roll and must flavor unusually low and high rolls accordingly:

| Natural roll | Narrative treatment |
|--------------|---------------------|
| 1 | Catastrophic critical failure : memorable disaster beyond ordinary failure |
| 2 | Extra dramatic disaster : vivid complication or close call |
| 18-19 | Extra dramatic triumph : succeeds with flair and glory |
| 20 | EXTREME legendary triumph : spectacular, decisive, unforgettable critical success |

These narrative tiers affect the story, `rollNarration`, and the resolved `impact`; only natural 1 and natural 20 have deterministic backend mechanics.

### Fail forward

Failed rolls should still move the story. The AI should avoid "nothing happens" outcomes and instead narrate a consequence such as lost time, a worse position, attention drawn, a new obstacle, a clue with a complication, minor damage, or a stolen/lost item. When the scene goal has a clock, a failed roll also moves it (see [scene clock](#adventure-lifecycle-one-evening-vs-long-lived)).

Essential campaign progress should not be locked behind one failed roll. If the party misses a clue, the AI should reveal a different clue or reveal the original clue at a cost.

### Roll narration

After resolving the roll, the AI returns a short `rollNarration` : a one-line flavour comment tied to the die result (e.g. *"🎲 A focused eye! You spot the mechanism."*). This is displayed inside the D20 result popup and stored in turn history. It is separate from the main narration paragraph.

### Narration validation

Narration uses OpenAI Structured Outputs. The backend accepts only parsed structured output from the SDK for main turn narration.

After schema parsing, lightweight gameplay guards normalize and check the response: item choice metadata must refer to real inventory, heal suggestions must match healing actions, helper choices must use active allies, repeated generic choices are rejected, stale hidden-path loops are rejected, and victory exits are retried when they do not clearly move the party into a new beat.

If a response fails a gameplay guard, the backend retries once with the validation error included in the prompt. If the retry is valid structured output but still fails a gameplay guard, the game uses that retry output and records the validation error on the turn instead of replacing it with a generic fallback. A fallback is used only when the model response cannot be parsed into the required structured schema or the provider call fails.

Narration fields are sanitized before persistence. Em dashes are replaced with hyphens in main narration, roll narration, image prompts, and choice text.

---

## Damage

Damage only applies on a **failed** `perform` roll (not on `use_item` or `give_item`).

**Outside a fight, a failed roll costs no HP** (no `active` encounter before the turn). Two things still cost 1 HP, never more: a real hazard, meaning one named in the action (`HAZARD_ACTION_RE`: trap, spikes, lava, flames and similar) or damage the combat agent proposed; and a `hard` roll that failed with `strong` or `extreme` impact. If the combat agent ran and proposed 0, nothing is lost.

**In a fight** the combat agent chooses the damage. When it gives no amount, the difficulty decides:

| Difficulty | Damage on failure |
|------------|-------------------|
| easy | 1 HP |
| normal | 2 HP |
| hard | 3 HP |

**Impact damage bonus:** If a failed roll has `impact: "strong"`, add +1 damage on top of the difficulty damage. If it has `impact: "extreme"` (including natural 1), add +2 damage. This applies only to the table above.

**Intent checks read the confirmed preview's interpretation:** whether an action is a heal, a support action, an attack, a craft or a hazard, whom it helps and which enemy it targets is read from the preview's `interpretedAction` (the English action the player confirmed), not from the player's own words (`intentTextOf` in `lib/textUtils.ts`). A heal typed in any language is resolved as a heal. The turn still shows and stores the player's words. Without a preview the checks read the action text.

**A heal is for the party (#543):** a healing word (heal, restore, soothe, rest, potion...) counts as a heal only by who it is for (`partyHealOf` in `lib/healingTarget.ts`): a named hero, the actor, the party, or nobody named ("cast a healing spell", "rest by the fire"). For a thing ("restore the bell"), a foe or another creature ("heal the duke", "care for the stray dog"), or inside what someone is asked to do, it is a normal action: the preview's target, no warning, no added heal, no free pass on failure damage, and an AI healer does not prefer it. Healing a foe is allowed, and the story resolves what happens. A successful heal the narrator left out goes to the heroes it names, else to the most hurt one (all hurt heroes when it is party-wide).

**No damage for failed support or healing:** Failed support actions (bless, aid, party boost, improve item) and failed healing actions never damage the acting character - the attempt simply falls short. This is enforced deterministically, even on a natural 1.

Damage is dealt to the **acting character** (the one whose turn it is). HP cannot drop below 0.

---

## HP & Downed State

- Each hero has a **current HP** and a **max HP** set at character creation.
- When a character reaches **0 HP** they become `downed` : they cannot act.
- A downed character's **turn is skipped** in the rotation.
- A downed character can be revived (status → `active`, HP at least 1, active effects cleared) in any of these ways:
  - **A healing item** used on them (`use_item`); items can target downed heroes.
  - **Another hero's successful healing or revive action** ("I pour my healing magic into Zara", "I wake Brom up"). The recovery agent proposes the revive; if it omits one on a successful healing action, the backend adds it (3 HP, 4 on a strong result, 5 on an extreme one). A successful action that names a downed hero with revive wording (revive, resurrect, bring back, wake up) revives them at a quarter of their max HP even without a proposal. A failed attempt revives no one and does not hurt the healer.
  - **Story recovery**: a rest, healer or sanctuary scene can return a downed hero through the recovery agent's `suggestedRevive` (see Rest and recovery).
  - **A party-wipe rescue** brings everyone back at 1 HP (see Party Wipe & Recovery).

### Backward compatibility

Sessions created before the downed system was introduced are safe: any character with `hp === 0` loaded from the database is automatically treated as `downed` at read time.

---

## Turn Rotation

Turns rotate **round-robin** through the party in order of party index.

- After each turn, the next `active` character becomes the acting character.
- Downed characters are **skipped** in the rotation.
- If every character is downed, the active character pointer is not advanced (the party wipe checks take over : see below).

---

## AI Heroes

Any hero can be played by the family (the default) or by the AI (#376). Who plays a hero is stored per hero (`playedBy`, column `played_by`); a hero with no value is a family hero, so heroes from before AI heroes stay as they were.

- **Roles:** an AI hero always has a role (`aiRole`): `healer` (heals, revives, blesses), `tank` (fights the biggest threat, shields others in the story) or `helper` (aids the next family hero). A family hero has no role; an AI hero saved without one is a `helper`.
- **One family hero:** a party always keeps at least one family hero. Creating an AI hero into a party with no family hero, switching the last family hero to the AI, or removing the last family hero while AI heroes stay is refused (`409 needs_family_hero`).
- **Choosing:** hero create (`POST /character/create`, `/character/create-party`) and hero edit (`PUT /character/:id`) take `playedBy` and `aiRole`; an unknown value is refused, and a family hero's role is dropped. An edit without them keeps who plays the hero. Like other hero edits, switching is refused while an action is being resolved, and a switch alone keeps the hero's portrait.
- **Carried along:** a hero imported from another adventure keeps who plays it; adventure export/import keeps both columns. Quick Start and onboarding heroes are family heroes.
- **Templates:** a template saved with its party keeps who plays each hero, and an adventure started from it keeps them too. Editing a template can change who plays each hero of its ready party (`PATCH /campaign-templates/:id` with `partyPlayers`, one entry per hero in order; a different count is refused with `400 party_changed`), never who the heroes are. A stored party with no family hero loads as all family heroes.
- **Campaign wizard:** with "Generate heroes for me", the Apprentice can add one AI hero beside the rolled family heroes: `GET /characters/generated-party?size=N&aiRole=healer|tank|helper` adds it (a healer is a healing class, a tank a sturdy one, a helper a damage dealer), and `POST /character/create-party` takes at most four family heroes and one AI hero.
- Turns still rotate round-robin through every hero, AI heroes included. The family can still play an AI hero's turn like any other.
- **AI hero's turn:** `POST /session/:id/ai-hero-turn` (`aiHeroTurnService.ts`) with `expectedRevision` and a `requestId`. The server never starts it on its own; the website and assistants call it. It replays a known `requestId` first, admits paid work, then checks that the hero who is up is an AI hero (`409 not_ai_hero`), the revision is current (`409 stale_revision`) and nothing else runs (`409 operation_in_progress`). It takes this turn's stored ideas, or generates them once through the ideas path, and plays one as an ordinary suggested choice (`choiceId`), so two screens calling at once play one turn. The history row is marked `playedByAi` (column `played_by_ai`).
- **Which idea:** a fixed rule per role (`aiHeroIdeas.ts`): a healer heals a downed or hurt ally (below half HP) by name first, then any heal, then aid; a helper plays a combo with the next family hero, then any combo, then aid; a tank attacks a named enemy in a fight, otherwise plays its top stat. Riddle answers are never picked. With no matching idea it plays the first one.
- **A family hint (#554):** the call may carry `hint` (at most 200 characters), what the family suggests for this hero. It is a nudge, not an action: the server makes one fresh set of ideas that lean toward it (one extra text call), and the same role rule picks one. Those ideas are never stored or shown. An idea that repeats the hint or answers an open riddle is dropped, and the out-of-the-spotlight rules below still apply. If the hinted ideas fail or none can be played, the turn's own ideas are used. On the website, **Give a hint** in the panel (**Hint** on the phone strip) holds the count while it is focused or has text, and the main button reads **Act with this hint**.
- **On the website (#443):** when an AI hero is up, the action dock gives way to a panel: "Bramble is up, acting in 10" with **Act now** (`y`) and **I'll play Bramble this turn** (`t`, the normal dock for that one turn). When the count reaches zero the page calls the route with `auto: true`; a 409 (another screen played first, or the revision moved) is silent. The count (`useAiHeroCountdown.ts`, 10 seconds) starts once that screen has shown the whole scene and finished reading it aloud; until then the panel says "Bramble acts once you've read this" and both buttons work (#515). It holds while a dialog, the Chronicle, the inventory or a level-up celebration is open, and never moves on a hidden tab. When every family hero is down there is no count, only **Let Bramble act**, which calls the route without `auto`. On a phone with the actions closed, a strip above the bottom bar shows the same wait, count and buttons; **I'll play Bramble this turn** opens the actions with the hero's dock (#518).
- **In car mode and terminal mode (#444):** the same countdown runs there (5 seconds in car mode, 10 in terminal mode). Car mode reads "Bramble is up, and acts in a few seconds" in place of the options, and counts only while the car is quiet and listening, so the time spent speaking never counts. Terminal mode prints "Bramble (AI) acts in 10s" and a live count line, which holds while anyone types, reads a preview or answers the DM. Saying or typing `go`, `act now` or `let Bramble act` calls the route without `auto`; any other spoken or typed action plays that one turn for the AI hero. These words are only read while an AI hero is up, so `go` stays an ordinary action otherwise. A 409 after the count ran out is silent. When every family hero is down there is no count, only `go`.
- **Out of the spotlight (#379):** the family's heroes win the big moments. On an AI hero's turn (`playedByAi`), the turn resolution ignores narration's `sceneGoalAchieved` and `objectiveOutcome` (stored as false and null), so it never achieves the scene goal or ends the chapter, and a failed roll in the finale does not count as a decisive try; the finale directive tells narration to set the moment up for a family hero (`decisiveMoment: false`). It is never judged as a riddle answer. Fights, damage, items, XP and support XP work as on any turn. Narration keeps the beat short and in role and hands the scene to the next family hero by name.
- **Never alone:** a call with `auto: true` (a countdown) is refused when every family hero is down (`409 family_heroes_down`); a tap without `auto` still plays it.
- **Time to read (#516):** every screen counts for itself, so a call with `auto: true` is also refused until the table has had time to read the latest scene (`409 ai_turn_too_soon` with `retryAfterSeconds`): 13 ms per letter of its narration plus 10 seconds, at most 60 seconds, from the moment the turn was stored. The screen stays quiet, counts the seconds it was given and asks again, unless another screen played the turn or the family took over. **Act now**, `go` and MCP `let_ai_hero_act` send no `auto` and are never held.
- **In the chronicle:** a turn marked `playedByAi` carries an "AI played" badge in the Chronicle drawer, and terminal mode prints `[AI played Bramble's turn]` before it.
- **Assistants (MCP):** `get_adventure` shows each hero's `playedBy` and `aiRole` and whether the hero who is up is an AI hero (`activeHeroIsAi`); `get_operation` names the next hero (`nextHero`). The `let_ai_hero_act` tool plays the same AI hero's turn (never `auto`), counted as one paid call; with `untilFamilyHero` it plays the AI heroes in a row in one operation, one paid call per turn, until a family hero (or `stopBeforeHeroId`) is up or something needs the player (#647); `create_adventure` takes `playedBy` and `aiRole` on described heroes with the same one-family-hero rule. See [docs/mcp/TOOLS.md](docs/mcp/TOOLS.md#let_ai_hero_act).

---

## Action Types

### `perform`

A narrative action typed (or spoken) by the player, or picked from ideas the player asked for. Always involves a stat roll. Item use/give and riddle answers are the actions that do not roll (see below).

Flow:
1. Player submits action text + chosen stat + difficulty label.
2. Backend resolves the effective target: `difficultyValue` (per-choice AI override) if present, otherwise the base difficulty threshold.
3. Backend rolls `d20 + effective stat` vs. the resolved target.
4. Outcome (success/fail, roll, damage, resolved target) is sent to AI as structured input.
5. AI narrates what happened. No suggestions are generated with the turn: ideas (three choices, each with a suggested `difficultyValue`) come only when a player asks, see `MULTI_AGENT_WORKFLOW.md` (Ideas on request).
6. If failed, acting character may take damage (failed support/healing actions do not hurt the actor); if 0 HP, marked as downed.
7. AI may suggest a new inventory item to grant via `suggestedInventoryAdd`; backend assigns it a random ID and adds it to the acting character's inventory unless any party member already carries the same item.
8. AI may suggest evolving an existing item via `suggestedInventoryUpdate`; backend only applies bounded changes to a real carried item.
9. AI may suggest removing an item via `suggestedInventoryRemove` (used for trades - see Trading below).

### Choice flavors

Ideas (AI-suggested choices, generated on request) may include a `flavor` field so the UI and future mechanics can recognize the shape of the opportunity.

| Flavor | Meaning |
|--------|---------|
| `standard` | Ordinary action |
| `spotlight` | Tailored to the active hero's class, species, quirk, history, or role, and can earn the character edge bonus |
| `combo` | The active hero works with another active ally; includes `helperCharacterName` and can earn the helper bonus |
| `social` | Conversation, deception, charm, intimidation, appeal, or negotiation, and can earn the character edge bonus |
| `item` | Uses a carried item; includes `itemOwnerName` and `itemName`, and can earn the marked gear bonus |
| `environment` | Uses terrain, hazards, mechanisms, obstacles, or scene details; includes `environmentFeature` |

`environment` choices should name the concrete feature they use, such as a collapsing bridge, flooded tunnel, unstable rune circle, living vines, sliding walls, falling stones, magical fog, or brittle ice.

No more than two choices in one set of ideas may use bonus-bearing flavors: `combo`, `item`, `social`, or `spotlight`. Each turn should leave room for at least one non-bonus, environmental, or standard option.

### `use_item`

Use a healing item from a character's inventory. This action **bypasses the stat roll** : it always succeeds mechanically.

Rules:
- The acting character must own the item.
- The target can be any party member (including the acting character).
- Heal is applied: `target.hp = min(max_hp, target.hp + item.healValue)`.
- If the target was downed and HP rises above 0, their status becomes `active`.
- If the item is `consumable: true`, it is removed from inventory after use.
- A non-consumable item can be used repeatedly.
- AI narrates the use as a normal turn action (the action text describes what happened).

### `give_item`

Transfer a transferable item to another party member. Also bypasses the stat roll.

Rules:
- The giver is the hero who is up, and must own the item. The same goes for `use_item`: gear of a hero who is not up is refused with `409 not_your_turn`, at preview and at confirm.
- The item must not have `transferable: false` (a missing `transferable` field defaults to giveable).
- The item is moved from the giver's inventory to the receiver's inventory.
- The item retains all its properties (`statBonuses`, `healValue`, etc.).
- AI narrates the transfer.

### Trading

When a merchant, vendor, or trader appears in the story, players can offer a trade in their own words, and ideas may include a trade action.

On a successful trade action:
- The AI returns both `suggestedInventoryAdd` (the new item received) and `suggestedInventoryRemove` (the item name traded away).
- Backend removes the named item from the acting character's inventory, then grants the new item.
- The AI must not suggest acquiring items the party already carries, including the item being granted in the same turn.

### Riddles

Riddle answers resolve against authoritative server state (`session_riddles`, `riddleService.ts`), not against the choices on screen.

- **Recording.** The narration that poses a riddle also returns its answer (`posesRiddle`, `riddle.canonicalAnswer`, `riddle.aliases`). The riddle is recorded in the same commit as that turn. Players only see the narration, so when it only alludes to the riddle ("reads the riddle aloud") without its text, the recorded riddle text is appended to the narration (`withRiddlePrompt`). If narration poses a riddle without a usable answer, one bounded extraction call runs before the commit; if that fails too, the riddle is recorded as "answer unknown". Legacy turns from before this (no recorded riddle) fall back to the stored answer choice flagged correct by the choices agent; unflagged choices never establish an answer.
- **Answer choices follow the riddle.** Turns carry no choices; when a player asks for ideas while a riddle is open, the choices agent's answer choices are rebuilt against the recorded riddle (`syncRiddleChoices`): the recorded answer becomes the correct choice (in random position), another guess stays as the wrong one, and answer choices for a riddle nobody posed become ordinary actions.
- **Privacy.** Answers and correctness never leave the server. Clients see `kind: 'riddle_answer'` on answer choices, meaning "no dice roll", nothing more.
- **Judging.** Only the answer the player asserts counts, in their own words (for a confirmed preview, the original text, not the model's rewrite). "not a jailer" rules an answer out; it does not answer. Matching is whole-word after normalization ("The piano!", "a grand piano" match "a piano").
- **Outcomes.** A correct or definite wrong answer resolves without a roll. A correct answer marks the riddle solved in the same commit as the turn; a wrong one leaves it open.
- **No roll fallback.** While a riddle is open, an answer the server cannot judge (ambiguous, two answers at once, a known answer inside a longer action, an unknown answer) is sent back as a retryable 409 (`riddle_unclear` with a question, or `riddle_answer_unknown`). No turn is spent and the draft is kept. Clearly unrelated actions always proceed normally.
- **Unknown answers recover.** The first answer attempt against a riddle recorded as "answer unknown" starts recovery (`riddleRecoveryService.ts`), once per riddle: one more extraction from the posing narration. If it finds the answer, it is stored and the next attempt is judged normally. If not, a short DM beat closes the riddle: a narration-only turn committed under the session guard (operation kind `riddle_recovery`, waiting for any turn still resolving), with the riddle marked `abandoned` in the same commit. The active hero keeps their turn and nothing else changes. Until one of those commits, answer attempts keep getting the retryable error.
- **Expiry.** An unanswered riddle expires 4 turns after it was posed, or when a new riddle replaces it. After that, answer-like text is an ordinary action.

### Rest and recovery

Rest is represented as normal `perform` actions or special party-wipe recovery events, not as a separate action type.

When a rest, meal, sleep, healer visit, sanctuary, or camp scene narratively restores the party:
- The AI returns `suggestedHeal` for active characters who recover HP.
- The AI returns `suggestedRevive` if a downed character wakes or returns to action.
- The AI may add a gentle complication, such as a clue, a dream, an NPC visit, tracks outside camp, or a missing non-essential item.
- If the narration says an item was stolen, lost, sacrificed, broken beyond use, or taken by an NPC, the AI must return `suggestedInventoryRemove`.

Quest-critical or non-transferable items should not be removed as random rest complications.

---

## Item Properties

| Field | Type | Meaning |
|-------|------|---------|
| `id` | string | Unique ID assigned by backend (random) |
| `name` | string | Display name |
| `description` | string | Flavor text |
| `statBonuses` | `{ might?, magic?, mischief? }` | Passive stat bonuses while in inventory |
| `healValue` | number | HP restored when used (0 = no healing) |
| `consumable` | boolean | Removed from inventory after use. Default: `false`. Set `true` only for single-use items (potions, scrolls, food). |
| `transferable` | boolean | Can be given to another character. Default: `true`. Set `false` only for quest items or soul-bound gear. |
| `tags` | string[] | Short labels such as Blessed, Cursed, Revealed, or Charged |
| `effect` | string | Bounded story/mechanical note, e.g. glows near lies or +1 magic against shadows |
| `charges` | number | Limited-use count, capped by backend |
| `condition` | string | Current item state such as Blessed, Damaged, or Drained |
| `boundToCharacterId` | string | Character ID this item is bonded to, when applicable |

Items with `statBonuses` provide a **passive** benefit : they are always active while in the character's inventory, no action required. There is no equip/unequip mechanic.

### Item evolution

Story moments can change an existing item instead of adding a new one. The AI returns `suggestedInventoryUpdate` with the exact owner and item name, and the backend applies only bounded updates to an item already in inventory.

Allowed evolutions include blessed, enchanted, cursed, revealed, damaged, repaired, charged, drained, or bonded items. Stat bonuses are capped at +3 per stat, charges are capped at 9, and effects should stay narrow and readable.

---

## Party Wipe & Recovery

### Rescue limits by difficulty

When **all party members are downed at the end of a turn**, the backend checks `interventionState.rescuesUsed` against the difficulty's rescue limit:

| Difficulty | Rescue limit |
|------------|-------------|
| easy | unlimited |
| normal | 2 |
| hard | 1 |
| zug-ma-geddon | 0 (game over immediately) |

### Intervention (first wipe, `rescuesUsed === 0`)

1. All downed characters are restored to `1 HP` and set `active`.
2. `interventionState.rescuesUsed` is incremented to 1.
3. The AI is called with a special `[INTERVENTION]` prefix, instructed to narrate a dramatic magical rescue (dragon, time rewind, divine blessing, absurd coincidence) that pulls the party a short step back from any fight.
4. An active fight is **paused**, not ended (`encounterState.pausedTurns = 2`): it stays active with every enemy's HP, effects, weaknesses and the round frozen through the rescue turn and the party's next action (the rest step). During the rest step the combat agent does not run, nothing ticks, and a failed roll costs no HP; the narrator gets a `[REST STEP]` prefix. Attacking during the rest step resumes the fight at once under normal rules. After the rest step the fight continues from the frozen state.
5. The rescue narration is added to the story summary async (the summary says the same foes are still nearby).
6. An `intervention` SSE event is broadcast to all clients : the frontend shows an amber banner.

### Sanctuary Recovery (subsequent wipes within limit)

If the party wipes again and `rescuesUsed` is still below the difficulty limit:
1. All downed characters are restored to `1 HP` and set `active`.
2. `interventionState.rescuesUsed` is incremented.
3. An active fight ends: it moves to `pastEncounters` with status `resolved`, granting no loot and no chapter success.
4. The AI is called with a special `[SANCTUARY]` prefix, instructed to narrate the party waking up somewhere safe and quiet.
5. A `sanctuary_recovery` SSE event is broadcast : the frontend shows a grey banner.

### Game Over (wipe with no rescues remaining)

If `rescuesUsed >= rescueLimit` when the party wipes:
1. `gameOver: true` is written to the session state.
2. A `game_over` SSE event is broadcast : the frontend shows the campaign-over screen.
3. No further actions can be taken in the session.

On **zug-ma-geddon** the rescue limit is 0, so the very first wipe triggers game over with no intervention.

A party wipe never resolves the adventure's finale in the same turn: rescue and game-over rules take precedence. Rescue, sanctuary and game over now run inside the operation of the turn that caused the wipe, so views stay busy until the follow-up turn is committed.

---

## Adventure Lifecycle (one evening vs long-lived)

Sessions have an `adventureFormat` independent of difficulty, `gameMode` pacing and interaction mode:

- `one_evening` (default for new sessions, including quick/instant start): a bounded chapter with an opening, a finale and an ending.
- `long_lived` (the **Long-lived world** length in the new adventure wizard, and every adventure from its Grognard flow; also every session that existed before this feature): no automatic ending pressure. Players can still wrap up a chapter explicitly.

State lives in `adventure_format`, `adventure_status` (`active` | `concluding` | `completed`, separate from `gameOver`), `adventure_arc` (JSON progress), `adventure_objective` (public) and `adventure_plan` (private DM payoff, never sent to clients). Logic: `backend/src/services/adventureLifecycleService.ts` (deterministic). Lifecycle is never inferred from narration text or story summaries.

**Counting.** Only committed player actions count (normal, free-text and item turns). Initial, rescue, sanctuary, conclusion and chapter-start turns do not.

**Pacing (initial tuning, P = starting party size).** `development` after `max(3, P)` actions, `finale` after `max(8, 2P)`, target resolution by `max(12, 3P)`. These are signals, not victory conditions.

**Finale.** The first finale turn sets up the decisive moment. Later actions are decisive attempts. Narration proposes `objectiveOutcome`; the server accepts:
- `resolved_success` only if the action succeeded (or needed no roll), or the finale encounter was defeated/fled/surrendered this turn;
- `resolved_setback` only on a failed attempt after at least one earlier failed attempt (fail forward first);
- with no proposal because narration failed (fallback narration), a finale encounter resolved this turn counts as success. A working narrator that proposes nothing means the chapter goes on, even if a fight ended.
After `resolveBy + 2` actions without resolution, `continueOffered` is set and views offer **Keep playing** (switch to long-lived) or **End here with an epilogue**. No outcome is forced.

**Scene goals.** One short sentence the party is working on right now (`sceneGoal` in `adventure_arc`), in both formats; in a one-evening chapter it is a step toward the objective. Narration proposes a goal, and the server stores it only when none is open (the opening turn and a new chapter's opening can set the first one). Narration reports `sceneGoalAchieved`; the server accepts it only when the action succeeded or needed no roll, and the party was not wiped. That turn pays the goal off: a new goal proposed with it is ignored, and the next turn may set one. A goal the party walks away from is dropped after 6 player actions in a row that do not work on it (`SCENE_GOAL_IDLE_LIMIT`). An action that deliberately works on it (`sceneGoalAttempted`, success or failure) starts that count again; so do turns in a fight and turns where narration failed. Going back to it later can set it again. Rescue turns never change a goal, except that sanctuary clears it because the party left the scene. Players never see the goal: it steers narration and ideas, and `toPublicAdventure` strips it from everything sent to clients.

**Scene clock.** A scene goal can carry a clock: 4 segments and a `consequence`, which narration proposes together with the goal (`sceneClockConsequence`). `tickSceneClock` moves it deterministically, in and out of fights: a failed roll fills 1 segment, a strong or extreme failure fills 2; successes and turns without a roll (items, riddle answers) fill none. The tick is a resolved fact the narration must show. When the last segment fills, the consequence happens on that turn, once. The goal stays open in a worse situation, and the adventure goes on. The combat agent also runs on that turn, so a consequence that brings attackers can start the fight. The clock changes no HP rule. A goal that is dropped takes its clock with it. Players see only the filled and empty segments, as dots under the chapter objective: `toPublicAdventure` sends the two counts, never the goal or the consequence.

**Ending.** A resolved finale sets status `concluding` atomically with that turn; the same operation then writes a `conclusion` turn (no choices, no roll, no actor rotation) and sets status `completed`. The epilogue uses only committed facts (objective, heroes' actual actions, battles, last scenes) and never DM Prep. If generation fails, a deterministic epilogue is used; if persistence fails, status stays `concluding` and **Finish the story** retries without duplicating it.

**Player controls.** `POST /session/:id/adventure/wrap-up` requests a near-term finale (no AI call, no outcome). `POST /session/:id/adventure/end` ends now with an `ended_early` epilogue; it is allowed at the namespace turn limit. `POST /session/:id/adventure/continue` starts chapter N+1 (new arc and objective, same heroes and history, ending preserved) as one-evening or long-lived. `PATCH /session/:id { adventureFormat }` toggles long-lived; switching to long-lived pays XP for encounters already won this chapter (see [Hero Levels and XP](#hero-levels-and-xp)), and switching back to one evening starts a fresh budget from the current action count. Gameplay actions are rejected with `adventure_completed` once the chapter is ending or ended.


---

## Hero Levels and XP

Every hero has a `level` (1 to 10) and a total `xp`, stored on the `characters` row (`level` defaults to 1, `xp` to 0, so heroes from before this feature start at level 1). Only `long_lived` adventures award XP; one-evening adventures award none and show no level.

**Config.** Award amounts and the level curve live in one module, `packages/shared/src/heroProgression.ts`:

| Award | XP per hero |
|---|---|
| Encounter ends (defeated, fled or surrendered) | 25 |
| Finale resolved | 75 |
| Chapter completed | 100 |
| Riddle solved | 15 |
| NPC deal struck | 15 |
| Support (one hero only, see below) | 10 |

| Level | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
|---|---|---|---|---|---|---|---|---|---|---|
| Total XP | 0 | 50 | 350 | 650 | 1050 | 1550 | 2150 | 2850 | 3650 | 4550 |

Level 2 comes early, at 50 XP, so a fresh party reaches it in its first game night: two encounter wins, a finale on its own, or one encounter plus a riddle and an NPC deal. A chapter with a few encounters and a finale is worth about 250 XP, so level 10 takes around 18 chapters. Heroes stored between 50 and 149 XP when level 2 moved from 150 were raised to level 2 once, with the usual +2 max HP (`level_2_at_50_xp` migration). XP keeps counting past 4550, but the level stays at 10.

**Level follows XP.** The level is always computed from XP (`levelForXp`); the repository writes the computed level with the XP, so the two never drift apart. `levelProgress` gives the XP into the current level and the XP still needed for the next one (none at level 10).

**New and imported heroes.** Level and XP never come from the client: `POST /character/create` ignores any sent in `characterData`. A new hero starts at level 1 with 0 XP. An imported hero (Character Assembly) passes `sourceCharacterId`, and the server copies the source hero's level and XP; a source hero outside the current realm, or one that does not exist, gets 404 and nothing is created.

**When XP is awarded** (`backend/src/services/heroXpService.ts`, deterministic, never read from narration). Every hero in the party, downed heroes included, gets each award:

- **Encounter ends:** a player turn takes the active encounter to `defeated`, `fled` or `surrendered`. A sanctuary escape (`resolved`) earns nothing.
- **Finale resolved:** a player turn resolves the chapter with `success` or `setback`. Ending early (`ended_early`) earns nothing. One decisive turn that also ends the finale fight earns both awards.
- **Riddle solved:** a player turn answers the open riddle and the server checks the answer as correct (`assessRiddleAction`). Each riddle pays once (keyed by its id), and a chapter pays at most 3 riddle or NPC deal awards (`MAX_STORY_XP_AWARDS_PER_CHAPTER`). A wrong answer, or a riddle the server cannot check, pays nothing. Riddles come from the DM's narration or choices, never from the party. The win is recorded on the chapter (`storyXpAwards`, with a `paid` flag) in every format and committed with the turn (`recordStoryXp`), so a replay cannot pay twice; only long-lived pays at once.
- **NPC deal struck:** the turn's inventory step really moved items both ways with a named NPC: the hero lost the item the narration gave away (`suggestedInventoryRemove`, with `toNpcName`) and gained a different item from that NPC (`suggestedInventoryAdd`, with `fromNpcName`). Both sides must name the same NPC, who is not a hero, and any roll for it must have succeeded (`npcDealEvent`, checked against the party before and after the turn). Narration claiming a deal, a one-sided gift, loot, or a hand-over between heroes pays nothing. Each NPC pays one deal per chapter (keyed by the NPC's name), inside the same 3-per-chapter limit and record as riddles. The NPC names are a signal only and never stored on the item.
- **Chapter completed:** `POST /session/:id/adventure/continue` starts the next chapter. The award follows the format of the chapter that just ended, so continuing from a one-evening chapter earns nothing.
- **Encounters won before switching to long-lived:** `PATCH /session/:id { adventureFormat: 'long_lived' }` on an active one-evening chapter pays the encounter award once for each encounter already won in the current chapter (a win with a turn after the latest `chapter_start` turn). Settled encounter ids are kept in the chapter progress (`xpPaidEncounterIds`): switching to long-lived adds the ones it pays, and switching back to one evening adds every win so far (turns paid those), so unticking and ticking again never pays a win twice. Riddles solved and NPC deals struck this chapter while one evening are paid the same way: each recorded award that is not paid yet pays once and is marked paid. The check reads the stored format and list inside the guarded settings write, and the XP is written in the same transaction (`backend/src/services/encounterXpBackPay.ts`). The new party goes out with `session_updated`, so the usual level-up celebration plays. Any trait offer it unlocks is made after the next turn.

**Support XP.** A hero who helps another hero earns the support award (10 XP) for themselves only, not the party (`turnSupportXpHeroIds`, `awardSupportXp`). Today healing counts: on the acting hero's turn, another hero ends with more HP than before (a heal, a healing item used on them, or a revive). Healing yourself never counts, and neither does healing a hero at full health, since no HP is restored. **Aid** counts too: the helper of a combo choice (`helperBonus` with `helperCharacterName`) earns the award when the combined roll succeeds; a failed roll pays nothing (`successfulAidHelperId`). Typed actions never pay for aid: they give the helper bonus to any ally they name, also the one being healed or blessed. A helper's combo support trait adds its healing or damage as part of that same helper action, so it earns nothing more. **Boons** count too: a buff the acting hero gives another hero during an encounter records its giver and that encounter (`givenByCharacterId`, `givenInEncounterId` on the buff), and the giver earns the award on the turn the buffed hero uses it, meaning a roll of the stat the buff raises, success or not (`boonGiverIds`). A buff that expires unused pays nothing; curses, self-buffs and buffs given between fights or during a rescue's rest step never count, and neither does a buff used in a later encounter. A hero earns at most one support award per turn even when one action counts twice. The rules that guard it against farming:

- **Only in a real scene:** the encounter must have been `active` before the turn and not paused by a rescue (`pausedTurns`), so healing between fights or at rest earns nothing.
- **Capped:** at most one support award per hero per encounter. Paid heroes are recorded on the encounter (`supportXpPaidHeroIds`), committed with the turn, so the cap survives a reload and an encounter that ends that turn keeps the record.
- **Same rules as other XP:** long-lived adventures only, applied in `turnFinalizer.ts` to the committed state, and shown the same way (XP display, level-up celebration, the level 10 narration line).

**Support XP for items.** Improving a teammate's item earns the same award, under the same rules, once they use it. When a successful roll raises the stat bonus of an item another hero holds, the item remembers who improved it (`makerCharacterId`). The first time another hero uses that item in a fight, the hero who improved it earns the award (`backend/src/services/itemMakers.ts`). An item is used when its stat bonus counts in the roll, when the action is marked with it, or when it is used as an item action. That first use settles the item, also when the cap means nothing is paid; using it outside a fight pays nothing and settles nothing. Improving your own item never counts.

Crafting works the same way. When a successful roll on a crafting action (`CRAFT_ACTION_RE`: craft, forge, brew, carve, cook, build and similar) adds an item, the item remembers the acting hero as its maker, whoever receives it, and pays them when another hero first uses it in a fight. The maker using it themselves pays nothing and settles nothing. The record stays with the item when it is given away, also when the story hands it over (removed from one hero and added to another in one turn). An item remembers only the last hero who crafted or improved it.

What counts is the format the adventure had during the turn. Turn awards are applied in `turnFinalizer.ts` to the state committed with the turn; chapter awards are committed with the new chapter's opening turn. A replayed request returns the committed result, so no award is applied twice.

**Max HP grows with each level.** Every level gained raises the hero's `max_hp` by 2 (`MAX_HP_PER_LEVEL`), once per level, so an award that crosses two levels adds 4. A hero still standing gains the same current HP; a downed hero's max HP grows, but they stay downed. Stats never change on a level-up and stay capped at 5. One-evening adventures award no XP, so their heroes' HP never grows. An imported hero joining a long-lived adventure starts at their class's starting max HP plus 2 for each level above 1 (`maxHpForLevel`); joining a one-evening adventure, they start at the class's starting max HP.

**Level 10: Ten-acious.** A hero at level 10 carries the title "Ten-acious" (`MAX_LEVEL_TITLE`; `levelLabel` gives "Level 10, Ten-acious"). The character popup shows it in place of the XP count. When an award takes a hero to level 10, one line is added to the end of that turn's narration, for example "Pip has reached level 10 and is now Ten-acious!" (`withMaxLevelNarration`). For a chapter award the line ends the new chapter's opening narration. The line comes from the committed levels, never from the AI.

**Level-up celebration (frontend).** Each open adventure screen compares every new session state with the last one it saw (`useLevelUpCelebrations`, `lib/levelUps.ts`) and celebrates each hero whose level rose, one at a time; level 10 gets a bigger card with the title. The first state a screen loads is only the baseline, so a reload never replays a level-up. The card shows the hero's pending trait offer, read from the current party so an offer made after the turn appears in place, and the pick uses the same route as the hero popup; at level 10 it names the granted signature trait. Anyone can tap a celebration away, which leaves an offer in the hero popup. It moves on by itself after a few seconds, unless a trait is still to be picked or on its way, or the level 10 card offers to share the hero. One huzzah plays when a batch of celebrations starts, after the sounds of the roll and of the turn's big moment. One-evening adventures show none.

**Traits.** A hero can carry `traits` (name, description, an optional `support` flag for traits that help the party, and the level that earned it) and one pending `traitOffer` (the level it is for and the choices). Both are stored as JSON on the `characters` row (`traits`, `trait_offer`; `repositories/heroTraitColumns.ts`), so a reload shows the same offer instead of a new one. Heroes from before this feature, and any unreadable stored value, load with no traits and no offer. Traits never come from the client; an imported hero keeps its source hero's traits and pending offer, and adventure export/import keeps both. The character popup lists a hero's traits in long-lived adventures only.

**Trait offers** (`backend/src/services/heroTraitOfferService.ts`). In long-lived adventures a hero earns traits at levels 3, 6, 9 and 10 (`TRAIT_LEVELS`), once per level: a level counts as claimed once the hero holds a trait from it. Levels 3, 6 and 9 offer three traits that fit the hero's class, species and quirk, and at least one is a support trait (it helps an ally or the whole team); a set with none is asked for once more, then its last trait is replaced by a built-in support trait. Level 10 has no pick: one bigger signature trait is made the same way and added straight to the hero's traits (`grantSignatureTrait`), unless an action is resolving, in which case the next run grants it. A level 10 offer still pending from before this rule is granted on the next run too. When the DM Prep brief has a `TRAIT THEMES:` section (`parseTraitThemes` in `backend/src/lib/traitThemes.ts`), the offer prompt includes it so trait names and flavor come from that world; sizes, levels and the support-trait rule are unchanged. A hero holds one offer at a time, for the lowest level reached and not yet claimed (`nextTraitOfferLevel`), so a hero who jumps several levels or is imported at a high level gets the next offer once the first is settled. Offers are made in the background after a turn or a new chapter commits (`ensureTraitOffers`), with built-in traits if the AI gives nothing usable, and stored once (`setTraitOfferIfMissing`). Full-state writes never drop a stored offer, so a turn computed before the offer was made cannot erase it and a reload shows the same choices.

**Trait effects** (`packages/shared/src/heroTraitEffects.ts`). Every offered trait has one bounded effect: extra damage of a school (`school_damage`, "+2 fire damage"), less damage taken from a school (`school_protection`, "frost protection 2"), a narrow story perk with no numbers (`story_perk`), or a support effect for one ally or the whole team (`support`: heal, buff, combo help or item boost). Schools are the ones enemy weak points and resistances use. Every number is capped by the level the trait was offered at (`traitEffectCap`): 2 at level 3, 3 at level 6, 4 at level 9 and 5 at level 10, and team-wide support effects one lower than single-ally ones. The backend caps AI offers when they are made and again whenever traits are read (`clampTraitEffect`); an unreadable effect becomes a story perk in an offer and is dropped from a stored trait. A trait counts as support only with a support effect, and an AI trait that claims to support without one gets a single-ally heal. Effects never change a roll. The narrator receives each hero's level and traits, with each effect in plain words, and weaves them into the story and choices.

**School traits in combat.** An action's school (fire, frost, ...) comes from its confirmed preview and is stored on the roll result (`actionResult.school`); suggested choices carry no school, so school traits apply only to actions the player wrote. On a successful attack in an active fight, the hero's best matching `school_damage` trait adds its bonus to the damage after the roll (traits of one school don't stack). For automatic damage the bonus joins the impact damage before enemy weak points and resistances, so it goes through them like the rest of the hit; when the combat agent chose the damage, the bonus is added once to the targeted enemy's entry, scaled by a matching resistance. Weak points and resistances now match the action's school as well as its stat (`computeEnemyDamage`). The combat agent may name the school of the damage a hero takes (`suggestedDamageSchool`); the hero's best matching `school_protection` trait reduces that damage, never below 1. Outside fights hero damage has no school, so protection does not apply. Neither effect changes the d20 roll or the roll total.

**Support traits** (`backend/src/services/supportTraits.ts`). A support effect adds to what the hero's own successful rolled action already does for the party; it never starts an effect by itself and never changes the roll. A single-ally effect reaches the first teammate the action helps (never the hero themselves); a team effect reaches everyone the action helps, capped one lower. Traits of one kind don't stack: the best applies, and every amount is re-capped by the trait's level. After that the engine's usual caps still apply.
- **Heal**: more HP on each heal the action gives (`suggestedHeal`).
- **Buff**: a buff the hero gives a teammate gets a bigger biggest stat bonus (still at most +2), or lasts longer when it has none (still at most 3 turns or uses). Curses are never strengthened.
- **Combo**: when this hero is the helper on a successful combo, the combo heals more, or, in a fight, hits harder: the amount joins the damage like a school damage bonus, through weak points and resistances. The helper's usual +2 to the roll is unchanged; the trait never adds to it.
- **Item**: improving an item a teammate carries (`suggestedInventoryUpdate`) adds the amount to its healing if it heals, else to its charges, else to its biggest stat bonus (still at most 10 healing, 9 charges, +3).

**Picking a trait.** `POST /session/:sessionId/character/:charId/trait` with `{ traitName }` (`pickTrait`) accepts only a name from the hero's stored offer, and only in a long-lived adventure. The pick joins the hero's traits with the offer's level, and the offer is cleared (`saveTraitPickSync`, the only writer that clears one), in one guarded write that bumps the revision and is rejected while an action is resolving. Everyone at the table gets the new party (`party_update`). A hero who already reached a further trait level gets that offer after the next turn, so the pick itself starts no AI work. A hero edit (`PUT /character/:charId`) changes only name, class, species, quirk, gender, history and stats: it ignores level, XP, HP, max HP, traits, trait offers, inventory and status, which change only through play. Importing a hero into a new adventure still copies its saved level, XP and traits. The party bar marks a hero with a pending offer, and the character popup lists the choices with a Pick button.

---

## Turn Paths

Every gameplay write goes through `commitTurn` (atomic state + history + revision + operation result). Player turns also share one finalizer (`backend/src/services/turnFinalizer.ts`); the paths differ only in how the turn is resolved:

| Path | Entry | Roll | Advances turn / rotates actor | Counts toward one-evening pacing | Ideas after | Enrichment (image, summary) |
|---|---|---|---|---|---|---|
| Idea (suggested choice) | `POST /action` with `choiceId` (text equal to a label is free text, never a choice) | Yes, from the stored choice descriptor (stat, difficulty, bonuses) | Yes / yes | Yes | On request | Yes |
| Free text | `POST /action` (optionally with a `previewId`) | Yes, from the stored preview when confirmed (kind, actor, target, intent, stat, difficulty), else the submitted stat/difficulty | Yes / yes | Yes | On request | Yes |
| AI hero's turn | `POST /ai-hero-turn` (picks a stored or generated idea by role, then plays it as `choiceId`) | Yes, like an idea | Yes / yes | Yes | On request | Yes |
| Item use / give | `POST /action` with `actionType` + `itemId`, or a `previewId` whose stored kind is an item action | No (deterministic effect) | Yes / yes | Yes | On request | Yes |
| Opening turn | `POST /start`, instant start | No | Turn set to 2 / no | No | On request (onboarding asks once automatically) | Scene image |
| Rescue / sanctuary | Follow-up inside the operation that wiped the party | No | Yes / resets to first hero | No | On request | Summary refresh |
| Conclusion | Follow-up after a resolved finale, or `POST /adventure/end` | No | No / no | No | None | None |
| Chapter start | `POST /adventure/continue` | No | Yes / no | No (new chapter counters) | On request | None |

Rules shared by all player turns (`turnActionInput.ts`): the session must not be game over or ending; item turns obey the namespace turn limit like any other turn; downed heroes cannot take rolled actions but items can be used on or by them; a stale `choiceId` or `previewId` is rejected with 409 instead of being guessed.

A `previewId` takes precedence over everything else in the request: the confirmed preview is the action. Request fields that repeat the preview are ignored; fields that contradict it (different text, kind, item, actor, target, intent, or an added `choiceId`) get `409 preview_mismatch`. A previewed item action whose item or target is gone at confirmation gets `409 item_unavailable`. The player keeps the draft and previews again in every case.

---

## Operations and Revisions

Every gameplay mutation is an operation (`session_operations` table): `action`, `start`, `end_here`, `continue_world`. The client sends a `requestId` (idempotency key) and `expectedRevision`. At most one operation per session is `accepted`/`running`; a second one gets `409 operation_in_progress`, a stale revision `409 stale_revision`, and replaying a request ID returns the stored operation without re-rolling. Turns commit atomically (`commitTurn`: state, history, choices, revision and operation result in one transaction). Operations still pending at startup are marked `failed` (`interrupted`). Settings, character edits and wrap-up are rejected while an operation is pending and bump the revision. Views reconcile from `GET /session/:id/snapshot` on every SSE (re)connect.

---

## Rolling Story Summary

To keep AI context lean across long sessions, the backend maintains a compressed `storySummary`.

- `StorySummaryService.shouldUpdate(turn)` returns `true` when `turn > 1 && turn % 5 === 0` : i.e. every 5 turns starting at turn 5.
- When triggered, the AI is called asynchronously (fire-and-forget) to produce a compact campaign state summary: story so far, current arc, up to 3 open threats (named threats or NPCs with an unresolved stake), one promised next beat, and one recently resolved scene that should not be repeated.
- An open threat stays on the list until the story resolves it. Narration is told to bring one back before it introduces a new threat.
- A `FROZEN CONFRONTATION` line is added for a villain the party went after without getting a fight: a boss or elite from DM Prep targeted in 2 of the last 5 actions, or an open threat attacked in one of them. Until that villain has been fought, the combat agent runs on each turn and can start the fight.
- The summary is saved to the database and included in subsequent AI narration calls.
- After an intervention or sanctuary recovery, the rescue narration is appended to the summary immediately, so the AI always knows about miraculous saves.
- `recentHistory` (the last 3 turn narrations) is passed alongside the summary : the summary provides long-range continuity, recent history provides short-range context.
- Phrases of 2 to 4 words that show up in at least two of those recent narrations (names of heroes, NPCs and places excepted) go to the narrator as `overusedPhrases`, and it is told to use none of them that turn. It is also told to end each narration differently from the last two, instead of always closing on the same question.

---

## AI Role & Constraints

The AI is a narrator, not an authority. It:

- **Can**: narrate outcomes, suggest ideas when asked, propose inventory adds/removes/updates, describe scenes, generate image prompts, return a roll flavour comment (`rollNarration`), and declare the current tension level (`currentTensionLevel`).
- **Cannot**: directly change HP, directly move or mutate items, change who is downed, set difficulty, alter turn order.

All of the above are backend-owned. The AI receives a snapshot of the current state (including outcomes already resolved by the backend) and returns structured JSON. The backend validates and applies only the fields it trusts.

AI-suggested inventory items are granted or updated by the backend when the narrative earns it. The backend assigns the `id`; the AI should never invent IDs.

**Scene momentum**: Each resolved turn also receives deterministic backend momentum context. This tells the AI whether to press the current scene, close combat, exit a victory, advance the campaign, or push toward a climax. After a completed combat or difficult challenge, the AI should move the party into the next concrete beat by default instead of spending another turn asking whether they leave. The backend can reject stale outputs that repeat vague atmosphere, repeat generic choice labels, or keep offering the same defeated fight.

**Attacks with no fight**: Close combat and a won fight (`victory_exit` after combat) only apply while an encounter is tracked (`encounterState.status === 'active'`). An attack with no tracked encounter is a request to start one: momentum stays on `press_current_scene` and its beat asks for `suggestedEncounterStart` (using a matching prepared encounter when one fits), so the combat agent runs and the target is never narrated as already beaten.

**Advancing the story**: `advance_campaign` (a scene that stayed the same kind past the stale threshold, or stale choices) first asks the narrator to pay off what is already open: arrive where the party is heading, let the waiting NPC or threat act, or show what a found object does. Only when nothing is open does it add something new. After one `advance_campaign`, the next two turns do not get it, so the payoff has room to land instead of one new passage opening after another. The LOCATION STALL hint works the same way: move the party to where they are heading before opening a new door.

**Scene pressure**: Momentum reads the last four turns since the most recent encounter ended (turns of a finished fight no longer count). A turn counts as combat or challenge only from what happened in it (fight, trap, puzzle and similar words); high tension on its own does not make a turn a challenge, so the narrator's own tension level cannot keep pressure high. Common words like shadow, guard and escape do not count as pressure. `climax_pressure` needs three high-tension turns plus a real signal: the chapter finale, or a prepared encounter that is due. The narrator is also told not to repeat a ticking-clock line every turn.

**Prepared encounters come due**: Exploration scenes rarely read as pressure, so a prepared encounter also becomes due after a number of player actions with no encounter (fast 4, balanced 6, cinematic 8; zug-ma-geddon already fights every turn), counted since the last encounter ended. A seed whose trigger hint matches the scene is preferred. See [How seeds trigger](DM_PREP.md#how-seeds-trigger).

**Combat loot**: Combat victories may produce loot thematically tied to the defeated enemy. Loot always goes to `actingCharacterName` (the character who struck the finishing blow) - `targetCharacterName` is omitted on combat loot grants. Drop frequency depends on difficulty:

| Difficulty | Combat loot expectation |
|------------|-------------------------|
| easy | Always drop useful loot. |
| normal | Usually drop loot; trivial mobs can drop nothing. |
| hard | Often drop loot for meaningful victories, named foes, bosses, story-weight threats, or enemies guarding important places; disposable minions can drop nothing. |
| zug-ma-geddon | Rare drops only; common kills yield nothing. |

Seeded encounters with a `lootHint` grant that item once when the encounter resolves, even if the AI omits `suggestedInventoryAdd`. If the AI narration did not already mention that item, the backend appends a short loot sentence to the same turn narration so the story and inventory stay aligned.

Organic encounters without a seed `lootHint` can still grant deterministic fallback trophy loot when the victory is non-trivial. On easy and normal difficulty, defeating a standard-or-stronger organic enemy grants a simple trophy item to the character who landed the finishing blow if the AI did not already grant loot. Trivial minions can still drop nothing.

**Morale and surrender**: Enemies can flee, bargain, surrender, reveal clues, or hand over loot instead of fighting to the last breath. Surrender and retreat can still yield rewards. If the party receives an item, key, badge, map, coin purse, clue-object, weapon, or reward through surrender, the AI must return `suggestedInventoryAdd`.

**Cute conditions**: The AI may use short-lived narrative conditions such as Brave, Scared, Slowed, Hidden, Sparkling with Magic, Covered in Goo, Dizzy, Inspired, or Jinxed. These are flavor only unless expressed through existing mechanical fields like HP, inventory, choices, `difficultyValue`, `suggestedDamage`, `suggestedHeal`, or `suggestedRevive`.

**Support buffs** (`freeActionPolicyService.ts`): a typed action earns a buff only when it reads as support (bless, aid, rally, song, shield...) and names who it helps: an active ally, or the party ("everyone", "the group", "allies"; a rally always means the party). A support word alone helps no one, so "summon a demon to aid with the coffer" or "channel the ember into the stair" grants nothing (`inferActionIntent`, `dropUnearnedBuffAdds`). Support intents chosen in the app are unchanged. A **party rally** (the `party_boost` intent, or buffs for two or more other heroes) grants buffs at most once per scene, or once per fight while one is on (`limitPartyRally`, kept as `partyRallyScope` in the chapter progress). A second rally there still rolls and can succeed, but grants nothing new; a single-hero blessing is not limited.

### Character context

The AI receives two distinct character references per turn:

- `actingCharacterName` : the character who performed the action that produced this turn (the one whose roll just resolved).
- `nextCharacterName` : the character who will act next (the current `activeCharacterId` after turn rotation).

This separation ensures the AI can accurately narrate what *just happened* to the acting character while addressing the next hero correctly.

---

## Downed Character UI Rules

- Downed characters are shown **greyscale + skull overlay** in the party bar.
- If the **active character** is downed (e.g. they were downed on their own turn by a critical fail), the action controls are replaced with a downed panel : no actions can be submitted until the turn advances.
- The backend also enforces this: a `perform` action from a `downed` character returns HTTP 400.
- Downed characters can still be selected as **targets** for `use_item` (healing/revive).

---

## Game Mode

Game mode is set at realm creation alongside difficulty. It controls the **pacing and narrative style** the AI DM uses throughout the session.

| Mode | Pacing |
|------|--------|
| **Fast** | Narration under 3 sentences. Immediate action, frequent conflict, skip slow descriptions. Tension escalates quickly. Prioritises combat, traps, and danger. |
| **Balanced** | Mix of exploration and action. Moderate pacing. Tension escalates at a natural rate. |
| **Cinematic** | Rich descriptions, character moments, slower pacing. Tension builds deliberately. |
| **ZUG-MA-GEDDON** | Straight to battle. Every turn is chaos. Maximum tension always. The AI is instructed to generate non-stop combat encounters and escalate without mercy. Not for the faint of heart. |

Game mode is passed to the AI on every narration call. It does not change the dice math : it shapes tone and what kind of choices the AI tends to suggest.

### Tension level

Each turn the AI returns a `currentTensionLevel` of `low`, `medium`, or `high`. The frontend uses this to switch the background music:

- `low` or `medium` : ambient music
- `high` : danger/battle music

The AI is expected to escalate tension more aggressively in **fast** mode and more gradually in **cinematic** mode. The AI's `currentTensionLevel` is only a proposal: a deterministic policy (`backend/src/services/tensionPolicy.ts`) decides the saved level from it, the previous saved level and the encounter state, on every turn path and on the opening turn:

- **ZUG-MA-GEDDON:** always `high`.
- **Active encounter:** `high`, including the turn an encounter starts. The rest step of a paused encounter follows the rules outside encounters and counts as calm.
- **Opening turn:** `low` or `medium` (a proposed `high` becomes `medium`), unless an encounter is already active.
- **Encounter end:** any ending (defeated, fled, surrendered) sets `medium` on that turn.
- **Outside encounters:** the level rises at most one step from the last saved level. After a calm turn it drops one step instead. A calm turn is a heal, a rest step, a success where the AI did not raise the level, or a turn with no damage where the AI did not raise the level. A success that reveals a new danger (the AI raising the level) may rise one step like any other turn, so tension can build outside fights even though most rolls succeed. A proposal lower than these limits is kept.
- **High cap:** outside an encounter, `high` is saved at most 2 turns in a row; a third becomes `medium`.

The level is still a mood signal, not a mechanical modifier: it drives the music, the scene image mood and scene pressure.

---

## Difficulty Settings

Difficulty is set at realm creation and affects AI tone and the default `difficultyValue` suggestions the AI proposes per choice. The base thresholds (8 / 12 / 16) are fixed, but the AI can tune each action's specific target within the spirit of the chosen difficulty.

### Scaling with party level (long-lived adventures)

In a long-lived adventure the backend adds a small offset to every roll's target, based on the party's average hero level (rounded down). Heroes without a level count as level 1.

| Party average level | Offset |
|---|---|
| 1 to 3 | +0 |
| 4 to 6 | +1 |
| 7 to 9 | +2 |
| 10 | +3 |

- The offset is added in `GameEngine.resolveAction` (`GameEngine.difficultyTarget`) to the action's own target, whether that came from `difficultyValue` or the easy/normal/hard label. It never changes the roll total, so bonuses keep their full value.
- New encounter enemies get more HP: `round(hp * (1 + 0.15 * offset))`, so +45% at level 10. Hazards with 0 HP stay at 0. Enemies already in a fight keep their HP.
- The table sees the raised target before the roll: choice odds, the custom action dialog and the roll panel all add the same offset.
- One-evening adventures never get an offset. A level 1 to 3 party sees exactly today's numbers.
- DM Prep encounter seeds can carry a `stage` and a `minLevel` (`availableEncounterSeeds` in `backend/src/lib/encounterSeeds.ts`): a seed above the party's average level never starts, and seeds whose stage fits the level are offered first. See `DM_PREP.md`.
- DM Prep places can carry a level gate, like "The Mansion (level 3+)". Until the party's average level reaches it, the narrator keeps the place out of reach (`lockedLocations`, see `DM_PREP.md`).
- The curve lives in `packages/shared/src/heroProgression.ts` (`partyDifficultyOffset`, `scaleEnemyHp`).

---

## DM Prep

An optional free-text field set at realm creation (or edited later via the home screen).

When provided, the DM Prep is included in every narration call as campaign context. The AI is instructed to:

- Honour the lore, factions, villains, and locations described in the prep.
- Weave them naturally into the story rather than forcing them in all at once.
- Reference the DM Prep alongside the rolling story summary and recent history.

DM Prep is the DM's creative brief. It does not change dice mechanics, turn structure, or any other rules. It is purely a narrative guide.

---

## Image Generation

Scene images, realm preview images, and character avatars are generated asynchronously and are optional.

### Global vs. per-session toggle

- **Global setting** (`imagesEnabled` in app settings): the default. New sessions inherit this as their initial `savingsMode` state (`savingsMode = !imagesEnabled`).
- **Per-session toggle** (`savingsMode` on the session): set via the 🖼/🪙 toggle in the recap screen or the assemble heroes screen. When explicitly set, it overrides the global setting for that session.

This means: turning images on in a session works even if the global setting has images disabled, and vice versa.

When `savingsMode` is `true`, no scene images, realm preview images, or new character avatars are generated; existing cached images remain visible.

Realm preview images are generated on realm creation and regenerated when editable realm details or party composition change. When DM Prep is created or explicitly saved, the backend first stores a short visual-only brief for image prompting (bosses, NPCs, artifacts, locations, factions, motifs) and preview generation reuses that brief instead of raw long-form prep. The home screen and recap screen use the saved preview image as a visual anchor, and movie recap uses it as the fallback when a turn has no scene image.

---

## Character History

Characters have an optional `history` field: a one-sentence AI-generated summary of their past adventures.

It is populated automatically when a character is **imported** from a previous session in the Character Assembly screen. The summary is generated from the character's turn history in that session (what they did, what happened to them).

The `history` field is passed to the AI DM as context alongside the character's `quirk`. This lets the DM acknowledge a returning hero's past deeds: *"Thorin, who once accidentally set a tavern on fire trying to impress a bard..."*

Characters created fresh (not imported) have no `history`. An imported hero also keeps its level and XP (see [Hero Levels and XP](#hero-levels-and-xp)).

---

*For feature requests or bug reports: [github.com/erikzaadi/dnd-fam-ftw](https://github.com/erikzaadi/dnd-fam-ftw/issues)*
