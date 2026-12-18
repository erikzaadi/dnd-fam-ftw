import { normalizeEncounterSeeds } from '../lib/encounterSeeds.js';
import { createId } from '../lib/ids.js';
import { getDb } from '../persistence/database.js';
import { withTransaction } from '../persistence/transaction.js';
import { readTemplateParty } from '../lib/templateParty.js';
import type { Difficulty, EncounterSeed, GameMode, TemplateHero } from '../types.js';

// Campaign templates (#156): saved campaigns a realm starts new adventures from. Every
// read and write is scoped to a realm, so a template in another realm reads as missing.

// How many templates one realm may keep.
export const MAX_TEMPLATES_PER_REALM = 50;

type CampaignTemplateRow = {
  id: string;
  namespace_id: string;
  name: string;
  description: string;
  world_description: string | null;
  difficulty: string;
  game_mode: string;
  dm_prep: string | null;
  dm_prep_encounters: string | null;
  party: string | null;
  revision: number;
  created_by_user_id: string | null;
  created_at: number;
  updated_at: number;
};

export type CampaignTemplateRecord = {
  id: string;
  namespaceId: string;
  name: string;
  description: string;
  worldDescription: string | null;
  difficulty: Difficulty;
  gameMode: GameMode;
  dmPrep: string;
  // Seeds as stored, pictures included.
  dmPrepEncounters: EncounterSeed[];
  // The ready party (#160), empty without one.
  party: TemplateHero[];
  hasParty: boolean;
  revision: number;
  createdByUserId: string | null;
  createdAt: number;
  updatedAt: number;
};

export type CampaignTemplateFields = {
  name: string;
  description: string;
  worldDescription: string | null;
  difficulty: Difficulty;
  gameMode: GameMode;
  dmPrep: string;
  dmPrepEncounters: EncounterSeed[] | null;
};

export type CreateTemplateResult =
  | { ok: true; template: CampaignTemplateRecord }
  | { ok: false; reason: 'limit_reached' };

export type UpdateTemplateResult =
  | { ok: true; template: CampaignTemplateRecord }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'stale_revision'; currentRevision: number };

const parseSeeds = (value: string | null): EncounterSeed[] => {
  if (!value) {
    return [];
  }
  try {
    return normalizeEncounterSeeds(JSON.parse(value)) ?? [];
  } catch {
    return [];
  }
};

const parseParty = (value: string | null): TemplateHero[] => {
  if (!value) {
    return [];
  }
  try {
    return readTemplateParty(JSON.parse(value));
  } catch {
    return [];
  }
};

const toRecord = (row: CampaignTemplateRow): CampaignTemplateRecord => {
  const party = parseParty(row.party);
  return {
    id: row.id,
    namespaceId: row.namespace_id,
    name: row.name,
    description: row.description,
    worldDescription: row.world_description,
    difficulty: row.difficulty as Difficulty,
    gameMode: row.game_mode as GameMode,
    dmPrep: row.dm_prep ?? '',
    dmPrepEncounters: parseSeeds(row.dm_prep_encounters),
    party,
    hasParty: party.length > 0,
    revision: row.revision,
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const seedsJson = (seeds: EncounterSeed[] | null): string | null => seeds?.length ? JSON.stringify(seeds) : null;

const getRow = (namespaceId: string, id: string): CampaignTemplateRow | undefined =>
  getDb().prepare('SELECT * FROM campaign_templates WHERE id = ? AND namespace_id = ?').get(id, namespaceId) as CampaignTemplateRow | undefined;

export const campaignTemplateRepository = {
  // Newest change first.
  list(namespaceId: string): CampaignTemplateRecord[] {
    const rows = getDb().prepare('SELECT * FROM campaign_templates WHERE namespace_id = ? ORDER BY updated_at DESC, created_at DESC').all(namespaceId) as CampaignTemplateRow[];
    return rows.map(toRecord);
  },

  get(namespaceId: string, id: string): CampaignTemplateRecord | null {
    const row = getRow(namespaceId, id);
    return row ? toRecord(row) : null;
  },

  count(namespaceId: string): number {
    return (getDb().prepare('SELECT COUNT(*) AS count FROM campaign_templates WHERE namespace_id = ?').get(namespaceId) as { count: number }).count;
  },

  // Counts and inserts in one transaction, so two saves cannot pass the limit together.
  // A party is stored only when a save asks for it (#160); edits change only who plays it.
  create(namespaceId: string, fields: CampaignTemplateFields & { party?: TemplateHero[] }, createdByUserId: string | null, now = Date.now()): CreateTemplateResult {
    return withTransaction(() => {
      if (campaignTemplateRepository.count(namespaceId) >= MAX_TEMPLATES_PER_REALM) {
        return { ok: false, reason: 'limit_reached' };
      }
      const id = createId();
      getDb().prepare(`
        INSERT INTO campaign_templates (id, namespace_id, name, description, world_description, difficulty, game_mode, dm_prep, dm_prep_encounters, party, revision, created_by_user_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
      `).run(id, namespaceId, fields.name, fields.description, fields.worldDescription, fields.difficulty, fields.gameMode, fields.dmPrep || null, seedsJson(fields.dmPrepEncounters), fields.party?.length ? JSON.stringify(fields.party) : null, createdByUserId, now, now);
      return { ok: true, template: toRecord(getRow(namespaceId, id)!) };
    });
  },

  // Writes only when the stored revision is still expectedRevision, so two editors
  // cannot overwrite each other. A party, when given, replaces the stored one: edits
  // change only who plays each hero (#376), never who the heroes are.
  update(namespaceId: string, id: string, expectedRevision: number, fields: CampaignTemplateFields & { party?: TemplateHero[] }, now = Date.now()): UpdateTemplateResult {
    return withTransaction(() => {
      const current = getRow(namespaceId, id);
      if (!current) {
        return { ok: false, reason: 'not_found' };
      }
      if (current.revision !== expectedRevision) {
        return { ok: false, reason: 'stale_revision', currentRevision: current.revision };
      }
      getDb().prepare(`
        UPDATE campaign_templates
        SET name = ?, description = ?, world_description = ?, difficulty = ?, game_mode = ?, dm_prep = ?, dm_prep_encounters = ?, party = ?, revision = revision + 1, updated_at = ?
        WHERE id = ? AND namespace_id = ?
      `).run(fields.name, fields.description, fields.worldDescription, fields.difficulty, fields.gameMode, fields.dmPrep || null, seedsJson(fields.dmPrepEncounters), fields.party ? (fields.party.length ? JSON.stringify(fields.party) : null) : current.party, now, id, namespaceId);
      return { ok: true, template: toRecord(getRow(namespaceId, id)!) };
    });
  },

  // The stored JSON that can hold picture URLs (seeds and party), or null when the
  // template is not in this realm.
  imageSources(namespaceId: string, id: string): { dmPrepEncounters: string | null; party: string | null } | null {
    const row = getRow(namespaceId, id);
    return row ? { dmPrepEncounters: row.dm_prep_encounters, party: row.party } : null;
  },

  delete(namespaceId: string, id: string): boolean {
    return getDb().prepare('DELETE FROM campaign_templates WHERE id = ? AND namespace_id = ?').run(id, namespaceId).changes > 0;
  },
};
