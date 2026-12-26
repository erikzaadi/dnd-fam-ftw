import os from 'os';
import path from 'path';
import fs from 'fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb, initializeDatabase } from '../persistence/database.js';
import { characterRepository } from './characterRepository.js';
import { inviteRequestRepository } from './inviteRequestRepository.js';
import { namespaceRepository } from './namespaceRepository.js';
import { sessionRepository } from './sessionRepository.js';
import { turnHistoryRepository } from './turnHistoryRepository.js';
import { usageRepository } from './usageRepository.js';
import { userRepository } from './userRepository.js';
import { seedOnboarding, ONBOARDING_TEMPLATE_SESSION_ID } from '../scripts/seedOnboarding.js';
import type { Character, SessionState } from '../types.js';
import { accountService } from '../services/accountService.js';
import { realmAccess } from '../realms/access.js';
import { deleteRealm } from '../services/realmAdmin.js';

const DB_PATH = path.join(os.tmpdir(), `dnd-repository-test-${Date.now()}.sqlite`);
const IMAGE_PATH = path.join(os.tmpdir(), `dnd-repository-images-${Date.now()}`);

beforeAll(() => {
  process.env.SQLITE_DB_PATH = DB_PATH;
  process.env.LOCAL_IMAGE_STORAGE_PATH = IMAGE_PATH;
  process.env.LOCAL_IMAGE_PUBLIC_BASE_URL = '/test-images';
  process.env.IMAGE_STORAGE_PROVIDER = 'local';
  process.env.OPENAI_BASE_URL = 'http://127.0.0.1:1';
  process.env.OPENAI_API_KEY = 'test-invalid-key';
  initializeDatabase();
});

afterAll(() => {
  for (const filePath of [DB_PATH, IMAGE_PATH]) {
    try {
      fs.rmSync(filePath, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

const insertSession = (id: string, namespaceId = 'local') => {
  getDb().prepare(
    'INSERT INTO sessions (id, scene, sceneId, worldDescription, turn, tone, displayName, difficulty, gameMode, useLocalAI, savingsMode, namespace_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, 'Repository Scene', 'repo-1', 'A focused repository test world', 1, 'measured adventure', 'Repository Test', 'normal', 'balanced', 0, 0, namespaceId);
};

describe('sessionRepository', () => {
  it('persists and loads inventory item flags', async () => {
    insertSession('repo-session-inventory');
    const state: SessionState = {
      id: 'repo-session-inventory',
      scene: 'Repository Scene',
      sceneId: 'repo-2',
      worldDescription: 'A focused repository test world',
      turn: 2,
      party: [{
        id: 'repo-char-inventory',
        name: 'Archivist',
        class: 'Cleric',
        species: 'Human',
        quirk: 'Catalogs everything',
        hp: 8,
        max_hp: 10,
        status: 'active',
        stats: { might: 1, magic: 3, mischief: 2 },
        inventory: [{
          id: 'repo-item-tonic',
          name: 'Field Tonic',
          description: 'Restores resolve',
          statBonuses: { magic: 1, mischief: 2 },
          healValue: 4,
          transferable: true,
          consumable: true,
        }],
      }],
      activeCharacterId: 'repo-char-inventory',
      npcs: [],
      quests: [],
      lastChoices: [],
      tone: 'measured adventure',
      recentHistory: [],
      displayName: 'Repository Test',
      difficulty: 'normal',
      gameMode: 'balanced',
      savingsMode: false,
      interventionState: { rescuesUsed: 0 },
      storySummary: '',
      gameOver: false,
    };

    await sessionRepository.updateSession('repo-session-inventory', state);

    const loaded = await sessionRepository.getSession('repo-session-inventory');
    expect(loaded?.party[0].inventory[0]).toMatchObject({
      id: 'repo-item-tonic',
      healValue: 4,
      transferable: true,
      consumable: true,
      statBonuses: { magic: 1, mischief: 2 },
    });
  });
});

describe('hero level and XP', () => {
  it('defaults existing heroes to level 1 with 0 XP', async () => {
    insertSession('repo-hero-default');
    getDb().prepare(
      'INSERT INTO characters (id, sessionId, name, class, species, quirk, hp, max_hp, might, magic, mischief, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('repo-hero-default-char', 'repo-hero-default', 'Old Hero', 'Fighter', 'Dwarf', 'Grumbles', 10, 10, 3, 1, 1, 'active');

    const loaded = await sessionRepository.getSession('repo-hero-default');
    expect(loaded?.party[0]).toMatchObject({ level: 1, xp: 0 });
  });

  it('round-trips XP and keeps the stored level in step with it', async () => {
    insertSession('repo-hero-progress');
    const loaded = await sessionRepository.getSession('repo-hero-progress');
    const state: SessionState = {
      ...loaded!,
      party: [{
        id: 'repo-hero-progress-char',
        name: 'Veteran',
        class: 'Ranger',
        species: 'Elf',
        quirk: 'Counts arrows',
        hp: 10,
        max_hp: 10,
        status: 'active',
        stats: { might: 2, magic: 1, mischief: 3 },
        inventory: [],
        level: 1,
        xp: 700,
      }],
    };

    sessionRepository.updateSessionSync('repo-hero-progress', state);
    expect((await sessionRepository.getSession('repo-hero-progress'))?.party[0]).toMatchObject({ level: 4, xp: 700 });

    state.party[0].xp = 99_999;
    sessionRepository.writeGameplayStateSync('repo-hero-progress', state);
    expect((await sessionRepository.getSession('repo-hero-progress'))?.party[0]).toMatchObject({ level: 10, xp: 99_999 });

    const listed = await characterRepository.listAllCharacters('local');
    expect(listed.find(char => char.id === 'repo-hero-progress-char')).toMatchObject({ level: 10, xp: 99_999 });
  });

  it('saves and reloads traits and a pending trait offer unchanged, and loads none for existing heroes', async () => {
    insertSession('repo-hero-traits');
    const loaded = await sessionRepository.getSession('repo-hero-traits');
    const hero: Character = {
      id: 'repo-hero-traits-char',
      name: 'Bramble',
      class: 'Druid',
      species: 'Gnome',
      quirk: 'Talks to moss',
      hp: 10,
      max_hp: 10,
      status: 'active',
      stats: { might: 1, magic: 3, mischief: 2 },
      inventory: [],
    };
    const state: SessionState = { ...loaded!, party: [hero] };

    sessionRepository.updateSessionSync('repo-hero-traits', state);
    const fresh = (await sessionRepository.getSession('repo-hero-traits'))!.party[0];
    expect(fresh.traits).toBeUndefined();
    expect(fresh.traitOffer).toBeUndefined();

    const traits = [{ name: 'Moss Friend', description: 'Plants help when asked kindly.', support: true, level: 3 }];
    const traitOffer = {
      level: 6,
      options: [
        { name: 'Thorn Ward', description: 'Brambles guard the party.', support: true },
        { name: 'Root Grip', description: 'Roots hold a foe in place.' },
        { name: 'Bark Skin', description: 'Shrugs off small hits.' },
      ],
    };
    state.party[0] = { ...hero, traits, traitOffer };
    sessionRepository.updateSessionSync('repo-hero-traits', state);
    expect((await sessionRepository.getSession('repo-hero-traits'))!.party[0]).toMatchObject({ traits, traitOffer });

    // A snapshot without the offer (computed before it was stored) keeps the stored offer.
    state.party[0] = { ...hero, traits };
    sessionRepository.writeGameplayStateSync('repo-hero-traits', state);
    expect((await sessionRepository.getSession('repo-hero-traits'))!.party[0]).toMatchObject({ traits, traitOffer });
    sessionRepository.updateSessionSync('repo-hero-traits', state);
    expect((await sessionRepository.getSession('repo-hero-traits'))!.party[0]).toMatchObject({ traits, traitOffer });

    const listed = await characterRepository.listAllCharacters('local');
    expect(listed.find(char => char.id === 'repo-hero-traits-char')?.traits).toEqual(traits);
  });

  it('stores a trait offer only once and only for a hero in that adventure', async () => {
    insertSession('repo-hero-offer');
    const loaded = await sessionRepository.getSession('repo-hero-offer');
    sessionRepository.updateSessionSync('repo-hero-offer', {
      ...loaded!,
      party: [{
        id: 'repo-hero-offer-char', name: 'Fern', class: 'Ranger', species: 'Elf', quirk: 'Whistles',
        hp: 10, max_hp: 10, status: 'active', stats: { might: 2, magic: 2, mischief: 2 }, inventory: [],
      }],
    });
    const first = { level: 3, options: [{ name: 'Keen Eyes', description: 'Spots things first.', level: 3 }] };
    const second = { level: 3, options: [{ name: 'Other', description: 'Should not replace the first.', level: 3 }] };

    expect(sessionRepository.setTraitOfferIfMissing('repo-hero-offer', 'repo-hero-offer-char', first)).toBe(true);
    expect(sessionRepository.setTraitOfferIfMissing('repo-hero-offer', 'repo-hero-offer-char', second)).toBe(false);
    expect(sessionRepository.setTraitOfferIfMissing('repo-hero-progress', 'repo-hero-offer-char', second)).toBe(false);
    expect((await sessionRepository.getSession('repo-hero-offer'))!.party[0].traitOffer).toEqual(first);
  });

  it('loads unreadable stored traits as none', async () => {
    insertSession('repo-hero-bad-traits');
    const loaded = await sessionRepository.getSession('repo-hero-bad-traits');
    sessionRepository.updateSessionSync('repo-hero-bad-traits', {
      ...loaded!,
      party: [{
        id: 'repo-hero-bad-traits-char', name: 'Odd', class: 'Bard', species: 'Human', quirk: 'Sings',
        hp: 10, max_hp: 10, status: 'active', stats: { might: 1, magic: 2, mischief: 3 }, inventory: [],
      }],
    });
    getDb().prepare("UPDATE characters SET traits = ?, trait_offer = ? WHERE id = 'repo-hero-bad-traits-char'")
      .run('not json', JSON.stringify({ level: 3, options: [] }));
    const hero = (await sessionRepository.getSession('repo-hero-bad-traits'))!.party[0];
    expect(hero.traits).toBeUndefined();
    expect(hero.traitOffer).toBeUndefined();
  });
});

describe('turnHistoryRepository', () => {
  it('round-trips action, choices, HP changes, and inventory changes', async () => {
    insertSession('repo-turn-history');
    getDb().prepare(
      'INSERT INTO characters (id, sessionId, name, class, species, quirk, hp, max_hp, might, magic, mischief, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('repo-turn-char', 'repo-turn-history', 'Ranger', 'Ranger', 'Elf', 'Always prepared', 7, 10, 2, 2, 3, 'active');

    await turnHistoryRepository.addTurnResult('repo-turn-history', {
      encounterId: 'repo-encounter-1',
      narration: 'The ranger steadies the group.',
      rollNarration: 'The result lands cleanly.',
      imagePrompt: 'a ranger in a moonlit ruin',
      imageSuggested: true,
      imageUrl: null,
      choices: [{ label: 'Scout ahead', difficulty: 'normal', stat: 'mischief', difficultyValue: 11, narration: 'Move quietly.', riddleAnswer: 'a river', riddleCorrect: true, traitName: 'Quick Feet' }],
      lastAction: {
        actionAttempt: 'Steady the group',
        actionResult: { success: true, roll: 18, statUsed: 'magic', statBonus: 2, itemBonus: 1, isCritical: true, difficultyTarget: 14 },
      },
      hpChanges: [{ characterId: 'repo-turn-char', characterName: 'Ranger', change: -1, newHp: 7, maxHp: 10 }],
      inventoryChanges: [{ characterName: 'Ranger', itemName: 'Signal Whistle', type: 'added' }],
      turnType: 'normal',
      currentTensionLevel: 'medium',
    }, 'repo-turn-char');

    const history = await turnHistoryRepository.getTurnHistory('repo-turn-history');
    expect(history).toHaveLength(1);
    expect(history[0].encounterId).toBe('repo-encounter-1');
    expect(history[0].choices[0]).toMatchObject({ label: 'Scout ahead', difficultyValue: 11, narration: 'Move quietly.', riddleAnswer: 'a river', riddleCorrect: true, traitName: 'Quick Feet' });
    expect(history[0].lastAction?.actionResult).toMatchObject({
      success: true,
      roll: 18,
      statUsed: 'magic',
      statBonus: 2,
      itemBonus: 1,
      isCritical: true,
      difficultyTarget: 14,
    });
    expect(history[0].hpChanges).toEqual([{ characterId: 'repo-turn-char', characterName: 'Ranger', change: -1, newHp: 7, maxHp: 10 }]);
    expect(history[0].inventoryChanges).toEqual([{ characterName: 'Ranger', itemName: 'Signal Whistle', type: 'added' }]);
    expect(turnHistoryRepository.getCharacterTurnHistory('repo-turn-char')).toEqual([
      { narration: 'The ranger steadies the group.', actionAttempt: 'Steady the group' },
    ]);
  });
});

describe('characterRepository', () => {
  it('finds a character session and deletes character inventory', async () => {
    insertSession('repo-character-session');
    getDb().prepare(
      'INSERT INTO characters (id, sessionId, name, class, species, quirk, hp, max_hp, might, magic, mischief, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('repo-character-delete', 'repo-character-session', 'Scribe', 'Wizard', 'Gnome', 'Footnotes danger', 6, 8, 1, 4, 2, 'active');
    getDb().prepare('INSERT INTO inventory (characterId, itemId, name, description) VALUES (?, ?, ?, ?)')
      .run('repo-character-delete', 'repo-note', 'Annotated Map', 'Marked with routes');

    expect(await characterRepository.getSessionIdForCharacter('repo-character-delete')).toBe('repo-character-session');
    characterRepository.deleteCharacter('repo-character-delete');
    expect(await characterRepository.getSessionIdForCharacter('repo-character-delete')).toBeNull();
    const inventory = getDb().prepare('SELECT id FROM inventory WHERE characterId = ?').all('repo-character-delete');
    expect(inventory).toHaveLength(0);
  });
});

describe('userRepository and namespaceRepository', () => {
  it('preserves namespace membership when changing primary namespace', () => {
    const { namespaceId: primaryNamespaceId } = accountService.createUser('repo-member@example.com');
    const { namespaceId: secondaryNamespaceId } = namespaceRepository.createNamespace('Repository Secondary');
    const user = userRepository.getUserByEmail('repo-member@example.com');
    expect(user).not.toBeNull();

    realmAccess.addMember(user!.id, secondaryNamespaceId);
    realmAccess.setPrimary(user!.id, secondaryNamespaceId);

    expect(userRepository.getUserByEmail('repo-member@example.com')?.namespace_id).toBe(secondaryNamespaceId);
    const namespaces = realmAccess.realmsFor(userRepository.getUserByEmail('repo-member@example.com')!.id).map(ns => ns.id);
    expect(namespaces).toContain(primaryNamespaceId);
    expect(namespaces).toContain(secondaryNamespaceId);
  });

  it('refuses to delete namespaces with users or sessions', () => {
    const { namespaceId: userNamespaceId } = accountService.createUser('repo-namespace-user@example.com');
    expect(deleteRealm(userNamespaceId)).toMatchObject({ ok: false });

    const { namespaceId: sessionNamespaceId } = namespaceRepository.createNamespace('Repository Session Namespace');
    insertSession('repo-session-namespace-delete', sessionNamespaceId);
    const result = deleteRealm(sessionNamespaceId);
    expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/session/) });
  });
});

describe('inviteRequestRepository', () => {
  it('ignores duplicate invite requests', () => {
    expect(inviteRequestRepository.hasInviteRequest('repo-invite@example.com')).toBe(false);
    inviteRequestRepository.addInviteRequest('repo-invite@example.com', 'First request');
    inviteRequestRepository.addInviteRequest('repo-invite@example.com', 'Second request');

    const requests = inviteRequestRepository.listInviteRequests().filter(request => request.email === 'repo-invite@example.com');
    expect(requests).toHaveLength(1);
    expect(requests[0].message).toBe('First request');
  });
});

describe('usageRepository', () => {
  it('aggregates TTS request and character counts by namespace', () => {
    const { namespaceId } = namespaceRepository.createNamespace('Repository Usage Namespace');
    usageRepository.recordTtsUsage(namespaceId, 'voice-a', 20);
    usageRepository.recordTtsUsage(namespaceId, 'voice-b', 30);
    usageRepository.recordTtsUsage('local', 'voice-a', 99);

    expect(usageRepository.getTtsUsage(namespaceId)).toEqual({ requestCount: 2, characterCount: 50 });
  });
});

describe('sessionRepository.cloneOnboardingSession', () => {
  beforeAll(() => {
    seedOnboarding(getDb());
  });

  it('throws when template is missing', () => {
    getDb().prepare('DELETE FROM turn_choices WHERE turnId IN (SELECT id FROM turn_history WHERE sessionId = ?)').run(ONBOARDING_TEMPLATE_SESSION_ID);
    getDb().prepare('DELETE FROM turn_history WHERE sessionId = ?').run(ONBOARDING_TEMPLATE_SESSION_ID);
    getDb().prepare('DELETE FROM inventory WHERE characterId IN (SELECT id FROM characters WHERE sessionId = ?)').run(ONBOARDING_TEMPLATE_SESSION_ID);
    getDb().prepare('DELETE FROM characters WHERE sessionId = ?').run(ONBOARDING_TEMPLATE_SESSION_ID);
    getDb().prepare('DELETE FROM sessions WHERE id = ?').run(ONBOARDING_TEMPLATE_SESSION_ID);

    expect(() => sessionRepository.cloneOnboardingSession('local')).toThrow('Onboarding template not found');

    seedOnboarding(getDb());
  });

  it('produces a new session with a fresh ID in the target namespace', () => {
    const newId = sessionRepository.cloneOnboardingSession('local');
    expect(newId).toBeTruthy();
    expect(newId).not.toBe(ONBOARDING_TEMPLATE_SESSION_ID);

    const row = getDb().prepare('SELECT namespace_id, displayName, difficulty, preview_image_url FROM sessions WHERE id = ?').get(newId) as { namespace_id: string; displayName: string; difficulty: string; preview_image_url: string | null };
    expect(row.namespace_id).toBe('local');
    expect(row.displayName).toBe('A Crumby Situation');
    expect(row.difficulty).toBe('easy');
    expect(row.preview_image_url).toBe('/images/onboarding/preview.webp');
  });

  it('copies all 4 characters with correct stats and avatar URLs', () => {
    const newId = sessionRepository.cloneOnboardingSession('local');
    const chars = getDb().prepare('SELECT name, class, might, magic, mischief, avatarUrl FROM characters WHERE sessionId = ? ORDER BY rowid ASC').all(newId) as { name: string; class: string; might: number; magic: number; mischief: number; avatarUrl: string | null }[];
    expect(chars).toHaveLength(4);
    expect(chars[0]).toMatchObject({ name: 'Brom Ironbread', class: 'Fighter', might: 5, magic: 1, mischief: 1 });
    expect(chars[1]).toMatchObject({ name: 'Finn Quickcrust', class: 'Rogue', mischief: 5 });
    expect(chars[2]).toMatchObject({ name: 'Zara Spellsworth', class: 'Mage', magic: 5, avatarUrl: '/images/onboarding/avatar_zara.webp' });
    expect(chars[3]).toMatchObject({ name: 'Mira Warmheal', class: 'Cleric' });
  });

  it('copies inventory items per character', () => {
    const newId = sessionRepository.cloneOnboardingSession('local');
    const chars = getDb().prepare('SELECT id FROM characters WHERE sessionId = ? ORDER BY rowid ASC').all(newId) as { id: string }[];
    const miraItems = getDb().prepare('SELECT name FROM inventory WHERE characterId = ?').all(chars[3].id) as { name: string }[];
    const zaraItems = getDb().prepare('SELECT name FROM inventory WHERE characterId = ?').all(chars[2].id) as { name: string }[];
    expect(miraItems.some(i => i.name.includes('Healing Potion'))).toBe(true);
    expect(zaraItems.some(i => i.name.includes('Arcane Crouton'))).toBe(true);
  });

  it('copies all 5 turns with choices and scene image URLs', () => {
    const newId = sessionRepository.cloneOnboardingSession('local');
    const turns = getDb().prepare('SELECT id, imageUrl FROM turn_history WHERE sessionId = ? ORDER BY id ASC').all(newId) as { id: number; imageUrl: string | null }[];
    expect(turns).toHaveLength(5);
    expect(turns[0].imageUrl).toBe('/images/onboarding/scene_inn.webp');
    expect(turns[1].imageUrl).toBe('/images/onboarding/scene_brom.webp');

    const choices = getDb().prepare('SELECT label FROM turn_choices WHERE turnId = ?').all(turns[0].id) as { label: string }[];
    expect(choices).toHaveLength(3);
  });

  it('maps activeCharacterId to the cloned character ID', () => {
    const newId = sessionRepository.cloneOnboardingSession('local');
    const session = getDb().prepare('SELECT activeCharacterId FROM sessions WHERE id = ?').get(newId) as { activeCharacterId: string };
    const char = getDb().prepare('SELECT id FROM characters WHERE id = ?').get(session.activeCharacterId) as { id: string } | undefined;
    expect(char).toBeDefined();
  });

  it('produces independent sessions when cloned twice', () => {
    const id1 = sessionRepository.cloneOnboardingSession('local');
    const id2 = sessionRepository.cloneOnboardingSession('local');
    expect(id1).not.toBe(id2);

    const chars1 = getDb().prepare('SELECT id FROM characters WHERE sessionId = ?').all(id1) as { id: string }[];
    const chars2 = getDb().prepare('SELECT id FROM characters WHERE sessionId = ?').all(id2) as { id: string }[];
    const ids1 = new Set(chars1.map(c => c.id));
    for (const c of chars2) {
      expect(ids1.has(c.id)).toBe(false);
    }
  });
});

describe('sessionRepository encounter state persistence', () => {
  it('saves and loads encounter state via updateSession', async () => {
    insertSession('repo-encounter-update');
    const state: SessionState = {
      id: 'repo-encounter-update',
      scene: 'Forest Glade',
      sceneId: 'forest-1',
      turn: 2,
      party: [],
      activeCharacterId: '',
      npcs: [],
      quests: [],
      lastChoices: [],
      tone: 'tense',
      recentHistory: [],
      displayName: 'Encounter Test',
      difficulty: 'normal',
      gameMode: 'balanced',
      savingsMode: false,
      interventionState: { rescuesUsed: 0 },
      storySummary: '',
      gameOver: false,
      encounterState: {
        id: 'enc-001',
        name: 'Thornwood Guardian',
        status: 'active',
        round: 1,
        enemies: [{
          id: 'enemy-001',
          name: 'Vine Beast',
          role: 'standard',
          hp: 6,
          maxHp: 8,
          status: 'active',
          weaknesses: [{ id: 'wk-001', label: 'dry thornwood sap', school: 'fire', revealed: true }],
        }],
        areas: [{ id: 'area-001', label: 'Writhing Roots', description: 'Tangled roots cover the ground', tags: ['hazard'] }],
        objective: 'Defeat the guardian',
      },
    };

    await sessionRepository.updateSession('repo-encounter-update', state);
    const loaded = await sessionRepository.getSession('repo-encounter-update');

    expect(loaded?.encounterState).toMatchObject({
      id: 'enc-001',
      name: 'Thornwood Guardian',
      status: 'active',
      round: 1,
    });
    expect(loaded?.encounterState?.enemies[0]).toMatchObject({ id: 'enemy-001', hp: 6, maxHp: 8 });
    expect(loaded?.encounterState?.areas[0].label).toBe('Writhing Roots');
  });

  it('saves and loads dm_prep_encounters via patchSession', async () => {
    insertSession('repo-encounter-patch');
    const seeds = [
      {
        name: 'Shadow Ambush',
        triggerHint: 'when party enters the dark alley',
        enemies: [{ name: 'Shadow Wraith', role: 'elite' as const, weaknesses: [{ label: 'old oath', school: 'holy' as const }] }],
        areas: [{ label: 'Dark Alley', tags: ['hazard', 'shadow'] }],
        objective: 'Survive the ambush',
        lootHint: 'a shadow-touched amulet',
      },
    ];

    await sessionRepository.patchSession('repo-encounter-patch', { dmPrepEncounters: seeds });
    const loaded = await sessionRepository.getSession('repo-encounter-patch');

    expect(loaded?.dmPrepEncounters).toHaveLength(1);
    expect(loaded?.dmPrepEncounters?.[0]).toMatchObject({ name: 'Shadow Ambush', lootHint: 'a shadow-touched amulet' });
  });

  it('normalizes stored seeds on read: missing areas defaulted, malformed seeds dropped', async () => {
    insertSession('repo-encounter-legacy');
    const stored = [
      { name: 'No Areas', triggerHint: 'alley', enemies: [{ name: 'Wraith', role: 'elite' }] },
      { name: 'No Enemies', triggerHint: 'gate' },
    ];
    getDb().prepare('UPDATE sessions SET dm_prep_encounters = ? WHERE id = ?').run(JSON.stringify(stored), 'repo-encounter-legacy');
    const loaded = await sessionRepository.getSession('repo-encounter-legacy');

    expect(loaded?.dmPrepEncounters).toEqual([
      { name: 'No Areas', triggerHint: 'alley', enemies: [{ name: 'Wraith', role: 'elite' }], areas: [] },
    ]);
  });

  it('clears encounter state when set to null', async () => {
    insertSession('repo-encounter-clear');
    const state: SessionState = {
      id: 'repo-encounter-clear',
      scene: 'Test',
      sceneId: 'test-1',
      turn: 1,
      party: [],
      activeCharacterId: '',
      npcs: [],
      quests: [],
      lastChoices: [],
      tone: 'calm',
      recentHistory: [],
      displayName: 'Clear Test',
      difficulty: 'easy',
      gameMode: 'balanced',
      savingsMode: false,
      interventionState: { rescuesUsed: 0 },
      storySummary: '',
      gameOver: false,
      encounterState: { id: 'enc-tmp', name: 'Temp', status: 'active', enemies: [], areas: [], round: 1 },
    };
    await sessionRepository.updateSession('repo-encounter-clear', state);

    await sessionRepository.patchSession('repo-encounter-clear', { encounterState: null });
    const loaded = await sessionRepository.getSession('repo-encounter-clear');
    expect(loaded?.encounterState).toBeUndefined();
  });
});

describe('sessionRepository.patchEncounterEnemyAvatar', () => {
  const ENEMY = { id: 'enemy-img', name: 'Cave Troll', role: 'elite' as const, hp: 10, maxHp: 10, status: 'active' as const };
  const AREA = { id: 'area-img', label: 'Dark Cave', description: 'Cold and damp', tags: [] };
  const ACTIVE_ENC = { id: 'enc-active', name: 'Cave Fight', status: 'active' as const, round: 1, enemies: [ENEMY], areas: [AREA] };
  const PAST_ENC = { id: 'enc-past', name: 'Old Fight', status: 'defeated' as const, round: 3, enemies: [ENEMY], areas: [AREA] };

  const seedSession = async (sessionId: string, activeEnc: typeof ACTIVE_ENC | null, pastEncs: typeof PAST_ENC[]) => {
    insertSession(sessionId);
    const state: SessionState = {
      id: sessionId, scene: 'Cave', sceneId: 'cave-1', turn: 2, party: [], activeCharacterId: '',
      npcs: [], quests: [], lastChoices: [], tone: 'tense', recentHistory: [], displayName: 'Test',
      difficulty: 'normal', gameMode: 'balanced', savingsMode: false,
      interventionState: { rescuesUsed: 0 }, storySummary: '', gameOver: false,
      encounterState: activeEnc ?? undefined, pastEncounters: pastEncs.length > 0 ? pastEncs : undefined,
    };
    await sessionRepository.updateSession(sessionId, state);
  };

  it('patches avatarUrl on an enemy in the active encounter', async () => {
    await seedSession('patch-avatar-active', ACTIVE_ENC, []);
    await sessionRepository.patchEncounterEnemyAvatar('patch-avatar-active', 'enc-active', 'enemy-img', '/img/troll.png');
    const loaded = await sessionRepository.getSession('patch-avatar-active');
    expect(loaded?.encounterState?.enemies[0].avatarUrl).toBe('/img/troll.png');
  });

  it('patches avatarUrl on an enemy in a past encounter', async () => {
    await seedSession('patch-avatar-past', null, [PAST_ENC]);
    await sessionRepository.patchEncounterEnemyAvatar('patch-avatar-past', 'enc-past', 'enemy-img', '/img/past-troll.png');
    const loaded = await sessionRepository.getSession('patch-avatar-past');
    expect(loaded?.pastEncounters?.[0].enemies[0].avatarUrl).toBe('/img/past-troll.png');
  });

  it('patches imageUrl on an area in the active encounter', async () => {
    await seedSession('patch-area-active', ACTIVE_ENC, []);
    await sessionRepository.patchEncounterAreaImage('patch-area-active', 'enc-active', 'area-img', '/img/cave.png');
    const loaded = await sessionRepository.getSession('patch-area-active');
    expect(loaded?.encounterState?.areas[0].imageUrl).toBe('/img/cave.png');
  });

  it('is a no-op for an unknown session id', async () => {
    await expect(sessionRepository.patchEncounterEnemyAvatar('no-such-session', 'enc-active', 'enemy-img', '/x.png')).resolves.toBeUndefined();
  });
});
