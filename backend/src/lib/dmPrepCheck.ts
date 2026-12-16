import { TEXT_LIMITS, type AdventureFormat, type DmPrepCheckResult, type SkippedSeed } from '@dnd-fam-ftw/shared';
import { MAX_SEEDS, inspectEncounterSeeds } from './encounterSeeds.js';
import { parseLocationGates } from './locationGates.js';
import { parseTraitThemes } from './traitThemes.js';

// Reads a DM Prep brief the way the game will and says what it found: section labels,
// encounter seeds (and the ones left out), location gates, and short warnings. Free and
// deterministic: no AI call, no adventure needed. Used by the wizard and the MCP tools.

const SEEDS_MARKER = 'ENCOUNTER_SEEDS:';

// DM_PREP.md order. TONIGHT'S lines belong to one-evening briefs.
const SECTIONS: Array<{ label: string; pattern: string }> = [
  { label: 'PREMISE', pattern: 'PREMISE' },
  { label: 'TONE', pattern: 'TONE' },
  { label: 'VILLAIN', pattern: 'VILLAIN' },
  { label: 'RECURRING NPCS', pattern: 'RECURRING NPCS?' },
  { label: 'FACTIONS', pattern: 'FACTIONS' },
  { label: 'LOCATIONS', pattern: 'LOCATIONS' },
  { label: 'SETUP/PAYOFF', pattern: 'SETUP\\s*/\\s*PAYOFF' },
  { label: 'SECRETS', pattern: 'SECRETS' },
  { label: 'ENCOUNTERS', pattern: 'ENCOUNTERS' },
  { label: 'TREASURE', pattern: 'TREASURE' },
  { label: 'TRAIT THEMES', pattern: 'TRAIT THEMES' },
  { label: 'STAGES', pattern: 'STAGES' },
  { label: 'DM NOTE', pattern: 'DM NOTES?' },
  { label: "TONIGHT'S OBJECTIVE", pattern: "TONIGHT'?S OBJECTIVE" },
  { label: "TONIGHT'S PAYOFF", pattern: "TONIGHT'?S PAYOFF" },
];

const sectionRe = (pattern: string) => new RegExp(`^[\\s*_#>-]*${pattern}[\\s*_]*:`, 'im');

const REASON_TEXT: Record<SkippedSeed['reason'], string> = {
  no_name: 'it has no name',
  no_enemy: 'it needs at least one enemy with a name',
  bad_role: 'an enemy role is not minion, standard, elite, boss or hazard',
  over_limit: `only the first ${MAX_SEEDS} seeds are used`,
  invalid: 'a field does not fit the seed format',
};

const describeSkipped = (seed: SkippedSeed): string => {
  const which = seed.name ? `Seed "${seed.name}"` : `Seed ${seed.index + 1}`;
  const field = seed.field ? ` (${seed.field})` : '';
  return `${which} is skipped: ${REASON_TEXT[seed.reason]}${field}.`;
};

const readSeedJson = (text: string): unknown => {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  try {
    return JSON.parse(fence ? fence[1].trim() : text.trim());
  } catch {
    return undefined;
  }
};

// Longest DM Prep a client may send (check route and MCP tools).
export const MAX_DM_PREP_CHARS = TEXT_LIMITS.dmPrep;

export const checkDmPrep = (dmPrep: string, adventureFormat?: AdventureFormat): DmPrepCheckResult => {
  const markerIndex = dmPrep.indexOf(SEEDS_MARKER);
  const hasSeedBlock = markerIndex !== -1;
  const prose = hasSeedBlock ? dmPrep.slice(0, markerIndex) : dmPrep;
  const warnings: string[] = [];

  const sections = SECTIONS.filter(section => sectionRe(section.pattern).test(prose)).map(section => section.label);
  // Plain prose is fine; once a brief uses section labels, the two the story leans on most
  // are worth a nudge.
  if (sections.length > 0) {
    for (const label of ['PREMISE', 'VILLAIN']) {
      if (!sections.includes(label)) {
        warnings.push(`No ${label.toLowerCase()} section.`);
      }
    }
  }

  let seeds: DmPrepCheckResult['seeds'] = [];
  let skippedSeeds: SkippedSeed[] = [];
  if (hasSeedBlock) {
    const raw = readSeedJson(dmPrep.slice(markerIndex + SEEDS_MARKER.length));
    if (!Array.isArray(raw)) {
      warnings.push('Seed JSON could not be read: it must be one JSON array after ENCOUNTER_SEEDS:.');
    } else {
      const inspected = inspectEncounterSeeds(raw);
      seeds = inspected.seeds.map(seed => ({
        name: seed.name,
        enemyCount: seed.enemies.length,
        roles: seed.enemies.map(enemy => enemy.role),
        ...(seed.stage && { stage: seed.stage }),
        ...(seed.minLevel !== undefined && { minLevel: seed.minLevel }),
      }));
      skippedSeeds = inspected.skipped;
      const usable = inspected.seeds.length + skippedSeeds.filter(seed => seed.reason === 'over_limit').length;
      if (usable > MAX_SEEDS) {
        warnings.push(`${usable} seeds, only the first ${MAX_SEEDS} are used.`);
      }
      warnings.push(...skippedSeeds.filter(seed => seed.reason !== 'over_limit').map(describeSkipped));
      if (raw.length === 0) {
        warnings.push('The seed list is empty.');
      }
    }
  }

  const gates = parseLocationGates(prose);
  if (adventureFormat === 'one_evening') {
    if (seeds.some(seed => seed.stage || seed.minLevel !== undefined)) {
      warnings.push('Stage and minLevel only matter in long-lived adventures.');
    }
    if (gates.length > 0) {
      warnings.push('Location gates only matter in long-lived adventures.');
    }
    if (parseTraitThemes(prose)) {
      warnings.push('Trait themes only matter in long-lived adventures.');
    }
  }

  return { sections, hasSeedBlock, seeds, skippedSeeds, gates, warnings };
};
