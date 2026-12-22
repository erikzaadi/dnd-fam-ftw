import type { ActionAttempt } from '../types.js';

// Hyphen-aware boundaries: plain \b matches "sleep" inside "sleep-stealing" and
// "rest" inside "no-rest", turning enemy names and campaign nouns into healing
// intents. A keyword joined to another word by a hyphen does not count, except heal and
// healing in front ("healing-spell", "heal-bolt").
export const HEALING_ACTION_RE = /(?<![\w-])(?:heal(?:ing)?-\w|(heal|healing|restore|restoring|revive|reviving|mend|mending|soothe|soothing|recover|recovery|rest|resting|sleep|sleeping|eat|eating|meal|care|treat|treating|medicine|potion|bandage|sanctuary)(?![\w-]))/i;

// The text the intent checks read: the confirmed preview's English interpretation, which
// the player saw and agreed to, or the action text when there was no preview.
export const intentTextOf = (attempt: ActionAttempt): string => attempt.intentText ?? attempt.actionAttempt;

// A combat verb in a player's action (hyphen-aware like HEALING_ACTION_RE, so names such
// as "Hit-Me-Not" do not count). Used to tell attacks apart from support actions that
// mention a shield, protecting or helping. Nouns that double as verbs ("fire") are left out.
export const COMBAT_ACTION_RE = /(?<![\w-])(strike|strikes|attack|attacks|hit|hits|slash|slashes|stab|stabs|smash|smashes|bash|bashes|charge|charges|blow|blows|thrust|thrusts|swing|swings|lunge|lunges|punch|punches|cleave|cleaves|shoot|shoots|throw|throws|hurl|hurls|kick|kicks|bite|bites|blast|blasts|zap|zaps)(?![\w-])/i;

// A making verb in a player's action: an item this action adds was crafted by the acting
// hero. "make" is left out ("make a run for the chest"), and so is "forge ahead".
export const CRAFT_ACTION_RE = /(?<![\w-])(craft|crafts|crafting|forge(?! ahead| on)|forges|forging|brew|brews|brewing|carve|carves|carving|whittle|whittles|whittling|sew|sews|sewing|knit|knits|knitting|cook|cooks|cooking|bake|bakes|baking|tinker|tinkers|tinkering|build|builds|building|assemble|assembles|assembling)(?![\w-])/i;

// A physical danger named in a player's action ("disarm the trap", "leap over the lava").
// Outside a fight only these, or a hard roll failed badly, can cost HP.
export const HAZARD_ACTION_RE = /(?<![\w-])(traps?|tripwires?|spikes?|pitfalls?|lava|acid|quicksand|avalanche|rockslide|cave-in|flames?|burning|collapsing|explosions?|explosives?)(?![\w-])/i;

export const searchable = (text: string | undefined): string => (text ?? '')
  .toLowerCase()
  .normalize('NFKD')
  .replace(/[^\p{Letter}\p{Number}]+/gu, ' ')
  .replace(/\s+/g, ' ')
  .trim();

export const containsSearchable = (haystack: string, needle: string | undefined): boolean => {
  const normalizedNeedle = searchable(needle);
  return normalizedNeedle.length > 1 && haystack.includes(normalizedNeedle);
};
