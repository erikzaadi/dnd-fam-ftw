// The optional TRAIT THEMES section of a DM Prep brief ("the Bell Order teaches sound
// magic"). Trait offers in long-lived adventures draw on it for names and flavor; the
// backend still decides sizes, levels and the support-trait rule. Parsed from the brief
// text on every read, so it always matches the current DM Prep, hand-written or generated.

const HEADING_RE = /^[\s*_#>-]*TRAIT THEMES[\s*_]*:/im;

// The next section label ("DM NOTE:", "ENCOUNTER_SEEDS:") or a Markdown heading ends it.
const NEXT_SECTION_RE = /^[\s*_#>-]*[A-Z][A-Z0-9 /'_-]{2,}[\s*_]*:|^#{1,6}\s/m;

export const MAX_TRAIT_THEMES_CHARS = 600;

export const parseTraitThemes = (dmPrep: string | null | undefined): string | null => {
  if (!dmPrep) {
    return null;
  }
  const heading = HEADING_RE.exec(dmPrep);
  if (!heading) {
    return null;
  }
  const rest = dmPrep.slice(heading.index + heading[0].length);
  // Text on the heading's own line belongs to the section, so the search starts below it.
  const firstLineEnd = rest.indexOf('\n');
  const end = firstLineEnd === -1 ? null : NEXT_SECTION_RE.exec(rest.slice(firstLineEnd));
  const endIndex = end ? firstLineEnd + end.index : rest.length;
  const themes = rest.slice(0, endIndex)
    .replace(/\*\*|__/g, '')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  if (!themes) {
    return null;
  }
  return themes.length > MAX_TRAIT_THEMES_CHARS ? `${themes.slice(0, MAX_TRAIT_THEMES_CHARS - 3).trimEnd()}...` : themes;
};
