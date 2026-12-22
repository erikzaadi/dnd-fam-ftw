import { getDb } from '../persistence/database.js';
import type { Character } from '../types.js';
import { readHeroProgress, writeHeroProgress } from './heroProgressColumns.js';
import { readHeroTraits, writeHeroTraits } from './heroTraitColumns.js';
import { readHeroPlayer } from './heroPlayerColumns.js';

export type ImportedHeroProgress = { level: number; xp: number } & Pick<Character, 'traits' | 'traitOffer'> & {
  // The source hero's fixed look, with what it was written for: kept only when the import still matches.
  look?: { appearance: string; species: string; class: string };
};

export const characterRepository = {
  async getSessionIdForCharacter(characterId: string): Promise<string | null> {
    const db = getDb();
    const row = db.prepare('SELECT sessionId FROM characters WHERE id = ?').get(characterId) as { sessionId: string } | undefined;
    return row ? row.sessionId : null;
  },

  async listAllCharacters(namespaceId: string): Promise<Character[]> {
    const db = getDb();
    const rows = db.prepare('SELECT c.* FROM characters c JOIN sessions s ON c.sessionId = s.id WHERE s.namespace_id = ?').all(namespaceId) as {
      id: string;
      name: string;
      class: string;
      species: string;
      quirk: string;
      hp: number;
      max_hp: number;
      might: number;
      magic: number;
      mischief: number;
      avatarUrl: string | null;
      status: string | null;
      history: string | null;
      gender: string | null;
      pronunciation: string | null;
      buffs: string | null;
      level: number | null;
      xp: number | null;
      traits: string | null;
      trait_offer: string | null;
      played_by: string | null;
      ai_role: string | null;
    }[];
    return rows.map(char => ({
      id: char.id,
      name: char.name,
      class: char.class,
      species: char.species,
      quirk: char.quirk,
      hp: char.hp,
      max_hp: char.max_hp,
      status: (char.status as 'active' | 'downed') ?? 'active',
      avatarUrl: char.avatarUrl || undefined,
      history: char.history || undefined,
      gender: char.gender || undefined,
      pronunciation: char.pronunciation || undefined,
      buffs: char.buffs ? JSON.parse(char.buffs) : [],
      stats: { might: char.might, magic: char.magic, mischief: char.mischief },
      inventory: [],
      ...readHeroProgress(char),
      ...readHeroTraits(char),
      ...readHeroPlayer(char),
    }));
  },

  // Level, XP and traits of a hero in the given realm, or null when the hero is not there.
  getHeroProgressInNamespace(characterId: string, namespaceId: string): ImportedHeroProgress | null {
    const row = getDb().prepare('SELECT c.level, c.xp, c.traits, c.trait_offer, c.appearance, c.species, c.class FROM characters c JOIN sessions s ON c.sessionId = s.id WHERE c.id = ? AND s.namespace_id = ?')
      .get(characterId, namespaceId) as { level: number | null; xp: number | null; traits: string | null; trait_offer: string | null; appearance: string | null; species: string; class: string } | undefined;
    if (!row) {
      return null;
    }
    return { ...readHeroProgress(row), ...readHeroTraits(row), ...(row.appearance ? { look: { appearance: row.appearance, species: row.species, class: row.class } } : {}) };
  },

  // A hero's traits and pending offer as stored now, or null when the hero is not in this adventure.
  getTraitStateSync(sessionId: string, characterId: string): Pick<Character, 'traits' | 'traitOffer'> | null {
    const row = getDb().prepare('SELECT traits, trait_offer FROM characters WHERE id = ? AND sessionId = ?')
      .get(characterId, sessionId) as { traits: string | null; trait_offer: string | null } | undefined;
    return row ? readHeroTraits(row) : null;
  },

  // A picked trait: the hero's traits are replaced and the pending offer is cleared.
  // This is the only writer that clears an offer.
  saveTraitPickSync(sessionId: string, characterId: string, traits: Character['traits']): void {
    getDb().prepare('UPDATE characters SET traits = ?, trait_offer = NULL WHERE id = ? AND sessionId = ?')
      .run(writeHeroTraits({ traits }).traits, characterId, sessionId);
  },

  // XP, level and HP after an XP award made outside a turn commit.
  writeProgressSync(sessionId: string, party: Character[]): void {
    const statement = getDb().prepare('UPDATE characters SET xp = ?, level = ?, hp = ?, max_hp = ? WHERE id = ? AND sessionId = ?');
    for (const hero of party) {
      const progress = writeHeroProgress(hero);
      statement.run(progress.xp, progress.level, hero.hp, hero.max_hp, hero.id, sessionId);
    }
  },

  updateAvatar(characterId: string, avatarUrl: string, avatarPrompt: string, avatarStorageKey: string, avatarStorageProvider: string): void {
    const db = getDb();
    db.prepare('UPDATE characters SET avatarUrl = ?, avatarPrompt = ?, avatar_storage_key = ?, avatar_storage_provider = ? WHERE id = ?')
      .run(avatarUrl, avatarPrompt, avatarStorageKey, avatarStorageProvider, characterId);
  },

  // Stores a hero's look only when it has none, and returns the stored one: two pictures
  // racing for the same hero end up with one look. Null when the hero row is gone.
  setAppearanceIfMissing(characterId: string, appearance: string): string | null {
    const db = getDb();
    db.prepare("UPDATE characters SET appearance = ? WHERE id = ? AND (appearance IS NULL OR appearance = '')").run(appearance, characterId);
    const row = db.prepare('SELECT appearance FROM characters WHERE id = ?').get(characterId) as { appearance: string | null } | undefined;
    return row?.appearance ?? null;
  },

  clearAppearance(characterId: string): void {
    getDb().prepare('UPDATE characters SET appearance = NULL WHERE id = ?').run(characterId);
  },

  deleteCharacter(characterId: string): void {
    const db = getDb();
    db.prepare('DELETE FROM inventory WHERE characterId = ?').run(characterId);
    db.prepare('DELETE FROM characters WHERE id = ?').run(characterId);
  },
};
