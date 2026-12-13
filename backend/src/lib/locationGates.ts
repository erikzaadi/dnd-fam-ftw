import { MAX_HERO_LEVEL, MIN_HERO_LEVEL, partyAverageLevel } from '@dnd-fam-ftw/shared';
import type { AdventureFormat } from '@dnd-fam-ftw/shared';

// A place in a DM Prep brief that opens once the party reaches a level, written in the
// brief as "The Mansion (level 3+)". Parsed from the brief text on every read, so it
// always matches the current DM Prep, hand-written or generated.
export interface LocationGate {
  name: string;
  minLevel: number;
}

// "(level 3+)", "(Level 3 and up)", "(lvl 3 or higher)", "(level 3 or above)".
const GATE_RE = /\(\s*(?:level|lvl|lv)\.?\s*(\d{1,2})\s*(?:\+|and up|or higher|or above)\s*\)/gi;

// What separates the place name from text before it on the same line: a section label,
// list markers and numbering, other sentences or list items.
const NAME_BOUNDARY_RE = /:|;|\||•|\(\d+\)|\b\d+[.)]\s|\s[-\u2013]\s|[.!?]\s|,\s/g;

const MAX_NAME_LENGTH = 60;

const placeNameBefore = (textBefore: string): string | null => {
  // Markdown bold and italics around a name are not part of it.
  const line = textBefore.slice(textBefore.lastIndexOf('\n') + 1).replace(/\*\*|__/g, '');
  let start = 0;
  for (const match of line.matchAll(NAME_BOUNDARY_RE)) {
    start = (match.index ?? 0) + match[0].length;
  }
  const name = line
    .slice(start)
    .replace(/^[\s\-*"'`]+/, '')
    .replace(/[\s"'`*]+$/, '');
  if (name.length < 2 || name.length > MAX_NAME_LENGTH) {
    return null;
  }
  return name;
};

// Every gated place in the brief, first mention wins. Gates outside levels 1-10 or with
// no readable place name are ignored.
export const parseLocationGates = (dmPrep: string | null | undefined): LocationGate[] => {
  if (!dmPrep) {
    return [];
  }
  const gates: LocationGate[] = [];
  const seen = new Set<string>();
  for (const match of dmPrep.matchAll(GATE_RE)) {
    const minLevel = Number(match[1]);
    if (minLevel < MIN_HERO_LEVEL || minLevel > MAX_HERO_LEVEL) {
      continue;
    }
    const name = placeNameBefore(dmPrep.slice(0, match.index));
    if (!name || seen.has(name.toLowerCase())) {
      continue;
    }
    seen.add(name.toLowerCase());
    gates.push({ name, minLevel });
  }
  return gates;
};

// The gated places the party isn't ready for yet: long-lived adventures only, compared
// with the party's average level (rounded down). One-evening adventures ignore gates.
export const lockedLocationGates = (
  dmPrep: string | null | undefined,
  format: AdventureFormat | undefined,
  party: readonly { level?: number }[],
): LocationGate[] => {
  if (format !== 'long_lived') {
    return [];
  }
  const level = partyAverageLevel(party.map(hero => hero.level));
  return parseLocationGates(dmPrep).filter(gate => level < gate.minLevel);
};
