import os from 'os';
import path from 'path';
import fs from 'fs';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { getDb, initializeDatabase } from '../persistence/database.js';
import { inviteRequestRepository } from './inviteRequestRepository.js';
import { namespaceRepository } from './namespaceRepository.js';
import { sessionRepository } from './sessionRepository.js';
import { turnHistoryRepository } from './turnHistoryRepository.js';
import { usageRepository } from './usageRepository.js';
import { userRepository } from './userRepository.js';
import { realmAccess } from '../realms/access.js';
import type { SessionState } from '../types.js';
import { accountService } from '../services/accountService.js';
import { addMember, deleteRealm, removeMember, setPrimary } from '../services/realmAdmin.js';
import { deleteAdventure } from '../archive/adventureDeletion.js';

const DB_PATH = path.join(os.tmpdir(), `dnd-test-${Date.now()}.sqlite`);
const IMAGE_STORAGE_PATH = path.join(os.tmpdir(), `dnd-test-imgs-state-${Date.now()}`);

beforeAll(() => {
  process.env.SQLITE_DB_PATH = DB_PATH;
  process.env.LOCAL_IMAGE_STORAGE_PATH = IMAGE_STORAGE_PATH;
  process.env.LOCAL_IMAGE_PUBLIC_BASE_URL = '/test-images';
  process.env.IMAGE_STORAGE_PROVIDER = 'local';
  process.env.OPENAI_BASE_URL = 'http://127.0.0.1:1';
  process.env.OPENAI_API_KEY = 'test-invalid-key';
  initializeDatabase();
});

afterAll(() => {
  try {
    fs.unlinkSync(DB_PATH);
  } catch {
    // ignore
  }
  try {
    fs.rmSync(IMAGE_STORAGE_PATH, { recursive: true, force: true });
  } catch {
    // ignore
  }
});

function getTestDb() {
  return getDb();
}

function insertTestSession(id: string, namespaceId: string = 'local', displayName: string = 'Test World') {
  getTestDb().prepare(
    'INSERT INTO sessions (id, scene, sceneId, worldDescription, turn, tone, displayName, difficulty, gameMode, useLocalAI, savingsMode, namespace_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(id, 'A Dark Cave', 'cave-1', 'A world of shadows', 1, 'thrilling adventure', displayName, 'normal', 'balanced', 0, 0, namespaceId);
}

function insertTestCharacter(charId: string, sessionId: string, name: string, hp: number = 10) {
  getTestDb().prepare(
    'INSERT INTO characters (id, sessionId, name, class, species, quirk, hp, max_hp, might, magic, mischief, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(charId, sessionId, name, 'Rogue', 'Halfling', 'Sneaky', hp, 10, 2, 1, 3, 'active');
}

describe('Session CRUD', () => {
  it('getSession returns undefined for unknown ID', async () => {
    expect(await sessionRepository.getSession('no-such-session')).toBeUndefined();
  });

  it('getSession returns session with correct fields', async () => {
    insertTestSession('sess-read', 'local', 'Shadow Realm');
    const session = await sessionRepository.getSession('sess-read');
    expect(session).toBeDefined();
    expect(session!.id).toBe('sess-read');
    expect(session!.displayName).toBe('Shadow Realm');
    expect(session!.scene).toBe('A Dark Cave');
    expect(session!.party).toHaveLength(0);
  });

  it('getSession includes characters with inventory', async () => {
    insertTestSession('sess-chars', 'local', 'Goblin Den');
    insertTestCharacter('char-a', 'sess-chars', 'Pip');
    getTestDb().prepare(
      'INSERT INTO inventory (characterId, itemId, name, description, healValue, consumable, transferable) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run('char-a', 'item-1', 'Healing Potion', 'Restores HP', 3, 1, 1);
    const session = await sessionRepository.getSession('sess-chars');
    expect(session!.party).toHaveLength(1);
    expect(session!.party[0].name).toBe('Pip');
    expect(session!.party[0].inventory).toHaveLength(1);
    expect(session!.party[0].inventory[0].name).toBe('Healing Potion');
    expect(session!.party[0].inventory[0].healValue).toBe(3);
  });

  it('updateSession persists scene, turn, HP, and inventory', async () => {
    insertTestSession('sess-update', 'local', 'Dragon Lair');
    let session = await sessionRepository.getSession('sess-update');
    session = {
      ...session!,
      scene: 'Updated Scene',
      turn: 5,
      party: [{
        id: 'char-upd', name: 'Zomgush', class: 'Barbarian', species: 'Orc', quirk: 'Loud',
        hp: 7, max_hp: 12, status: 'active' as const, stats: { might: 4, magic: 1, mischief: 2 },
        inventory: [{ id: 'axe-1', name: 'Battle Axe', description: 'Heavy', consumable: false, transferable: true }],
      }],
      activeCharacterId: 'char-upd',
    };
    await sessionRepository.updateSession('sess-update', session);
    const reloaded = await sessionRepository.getSession('sess-update');
    expect(reloaded!.scene).toBe('Updated Scene');
    expect(reloaded!.turn).toBe(5);
    expect(reloaded!.party[0].hp).toBe(7);
    expect(reloaded!.party[0].inventory[0].name).toBe('Battle Axe');
  });

  it('loads sessions that have useLocalAI=1 in the database column', async () => {
    getTestDb().prepare(
      'INSERT INTO sessions (id, scene, sceneId, worldDescription, turn, tone, displayName, difficulty, gameMode, useLocalAI, savingsMode, namespace_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run('sess-local-ai', 'Forest', 'forest-1', 'A world of trees', 1, 'mystery', 'Old World', 'normal', 'balanced', 1, 0, 'local');
    const session = await sessionRepository.getSession('sess-local-ai');
    expect(session).toBeDefined();
    expect(session!.id).toBe('sess-local-ai');
    expect(session!.displayName).toBe('Old World');
  });

  it('lists quirks and earned traits without effects, trait levels or pending offers', async () => {
    insertTestSession('preview', 'local', 'Tales');
    insertTestCharacter('pip-preview', 'preview', 'Pip');
    const trait = { name: 'Helper', description: 'Lends a hand', support: true };
    const earned = { ...trait, level: 2, effect: { kind: 'support', support: 'heal', target: 'ally', amount: 1 } };
    getTestDb().prepare('UPDATE characters SET quirk = ?, xp = ?, traits = ?, trait_offer = ? WHERE id = ?')
      .run('Hums', 42, JSON.stringify([earned]), JSON.stringify({ level: 3, options: [earned] }), 'pip-preview');
    const hero = (await sessionRepository.listSessions()).find(s => s.id === 'preview')?.party[0];
    expect(hero).toMatchObject({ quirk: 'Hums', xp: 42 });
    expect(hero?.traits).toEqual([trait]);
    expect(hero).not.toHaveProperty('traitOffer');
    expect(hero).not.toHaveProperty('trait_offer');
  });

  it('listSessions is scoped to namespace', async () => {
    insertTestSession('sess-ns-a', 'local', 'Local World');
    const { namespaceId: otherNs } = accountService.createUser('list-ns-test@test.com');
    insertTestSession('sess-ns-b', otherNs, 'Other Namespace World');
    const localSessions = await sessionRepository.listSessions('local');
    const ids = localSessions.map(s => s.id);
    expect(ids).toContain('sess-ns-a');
    expect(ids).not.toContain('sess-ns-b');
    const otherSessions = await sessionRepository.listSessions(otherNs);
    expect(otherSessions.some(s => s.id === 'sess-ns-b')).toBe(true);
  });

  it('addTurnResult and getTurnHistory round-trip', async () => {
    insertTestSession('sess-turns', 'local', 'Turn World');
    insertTestCharacter('char-t1', 'sess-turns', 'Archer');
    const turnId = await turnHistoryRepository.addTurnResult('sess-turns', {
      encounterId: 'enc-turns-1',
      narration: 'The hero attacks!',
      rollNarration: 'A solid blow.',
      imagePrompt: 'hero attacking goblin',
      imageSuggested: false,
      imageUrl: null,
      choices: [
        { label: 'Advance', difficulty: 'easy', stat: 'might' },
        { label: 'Retreat', difficulty: 'normal', stat: 'mischief', difficultyValue: 10 },
      ],
      lastAction: {
        actionAttempt: 'Strike the goblin',
        actionResult: { success: true, roll: 15, statUsed: 'might', statBonus: 2, impact: 'strong', difficultyTarget: 12 },
      },
      inventoryChanges: [{ characterName: 'Archer', itemName: 'Goblin Key', type: 'added' }],
      narrationRetried: true,
      narrationFailed: true,
      narrationValidationError: 'first guard failed',
      narrationRetryValidationError: 'retry guard failed',
      turnType: 'normal',
    }, 'char-t1');
    expect(turnId).toBeTruthy();
    const history = await turnHistoryRepository.getTurnHistory('sess-turns');
    expect(history).toHaveLength(1);
    expect(history[0].narration).toBe('The hero attacks!');
    expect(history[0].encounterId).toBe('enc-turns-1');
    expect(history[0].rollNarration).toBe('A solid blow.');
    expect(history[0].choices).toHaveLength(2);
    expect(history[0].choices.find(c => c.label === 'Retreat')?.difficultyValue).toBe(10);
    expect(history[0].lastAction?.actionResult.statBonus).toBe(2);
    expect(history[0].lastAction?.actionResult.impact).toBe('strong');
    expect(history[0].inventoryChanges).toEqual([{ characterName: 'Archer', itemName: 'Goblin Key', type: 'added' }]);
    expect(history[0].narrationRetried).toBe(true);
    expect(history[0].narrationFailed).toBe(true);
    expect(history[0].narrationValidationError).toBe('first guard failed');
    expect(history[0].narrationRetryValidationError).toBe('retry guard failed');
  });

  it('deleteSession cascades to turn history', async () => {
    insertTestSession('sess-del', 'local', 'Doomed World');
    await turnHistoryRepository.addTurnResult('sess-del', {
      narration: 'Final turn.', imagePrompt: null, imageSuggested: false, imageUrl: null,
      choices: [], lastAction: null, turnType: 'normal',
    }, null);
    await deleteAdventure('sess-del');
    expect(await sessionRepository.getSession('sess-del')).toBeUndefined();
    expect(await turnHistoryRepository.getTurnHistory('sess-del')).toHaveLength(0);
  });

  it('deleteSession deletes stored turn images and character avatars by storage key', async () => {
    fs.mkdirSync(IMAGE_STORAGE_PATH, { recursive: true });
    const turnImagePath = path.join(IMAGE_STORAGE_PATH, 'turn-key-delete.png');
    const avatarImagePath = path.join(IMAGE_STORAGE_PATH, 'avatar-key-delete.png');
    fs.writeFileSync(turnImagePath, 'turn image');
    fs.writeFileSync(avatarImagePath, 'avatar image');

    insertTestSession('sess-delete-assets-keyed', 'local', 'Asset World');
    getTestDb().prepare(
      'INSERT INTO turn_history (sessionId, narration, imageSuggested, imageUrl, image_storage_key, image_storage_provider) VALUES (?, ?, ?, ?, ?, ?)',
    ).run('sess-delete-assets-keyed', 'Image turn.', 1, '/test-images/turn-key-delete.png', 'turn-key-delete.png', 'local');
    getTestDb().prepare(
      'INSERT INTO characters (id, sessionId, name, class, species, quirk, hp, max_hp, might, magic, mischief, avatarUrl, avatar_storage_key, avatar_storage_provider, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('char-delete-assets-keyed', 'sess-delete-assets-keyed', 'Asset Hero', 'Fighter', 'Dwarf', 'Polishes shields', 10, 10, 3, 1, 1, '/test-images/avatar-key-delete.png', 'avatar-key-delete.png', 'local', 'active');

    await deleteAdventure('sess-delete-assets-keyed');

    expect(fs.existsSync(turnImagePath)).toBe(false);
    expect(fs.existsSync(avatarImagePath)).toBe(false);
    expect(getTestDb().prepare('SELECT id FROM turn_history WHERE sessionId = ?').all('sess-delete-assets-keyed')).toHaveLength(0);
    expect(getTestDb().prepare('SELECT id FROM characters WHERE sessionId = ?').all('sess-delete-assets-keyed')).toHaveLength(0);
  });

  it('deleteSession deletes legacy local image files by URL basename', async () => {
    fs.mkdirSync(IMAGE_STORAGE_PATH, { recursive: true });
    const legacyTurnPath = path.join(IMAGE_STORAGE_PATH, 'legacy-turn-delete.png');
    const legacyAvatarPath = path.join(IMAGE_STORAGE_PATH, 'legacy-avatar-delete.png');
    fs.writeFileSync(legacyTurnPath, 'legacy turn image');
    fs.writeFileSync(legacyAvatarPath, 'legacy avatar image');

    insertTestSession('sess-delete-assets-legacy', 'local', 'Legacy Asset World');
    getTestDb().prepare(
      'INSERT INTO turn_history (sessionId, narration, imageSuggested, imageUrl) VALUES (?, ?, ?, ?)',
    ).run('sess-delete-assets-legacy', 'Legacy image turn.', 1, '/test-images/legacy-turn-delete.png');
    getTestDb().prepare(
      'INSERT INTO characters (id, sessionId, name, class, species, quirk, hp, max_hp, might, magic, mischief, avatarUrl, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('char-delete-assets-legacy', 'sess-delete-assets-legacy', 'Legacy Hero', 'Ranger', 'Elf', 'Keeps receipts', 10, 10, 2, 2, 3, '/test-images/legacy-avatar-delete.png', 'active');

    await deleteAdventure('sess-delete-assets-legacy');

    expect(fs.existsSync(legacyTurnPath)).toBe(false);
    expect(fs.existsSync(legacyAvatarPath)).toBe(false);
  });

  it('updateTurnImage attaches the image to the exact turn, not the latest one', async () => {
    insertTestSession('sess-img-update', 'local', 'Image World');
    const firstId = await turnHistoryRepository.addTurnResult('sess-img-update', {
      narration: 'First turn.', imagePrompt: 'a forest', imageSuggested: true, imageUrl: null,
      choices: [], lastAction: null, turnType: 'normal',
    }, null);
    await turnHistoryRepository.addTurnResult('sess-img-update', {
      narration: 'Second turn.', imagePrompt: 'a cave', imageSuggested: true, imageUrl: null,
      choices: [], lastAction: null, turnType: 'normal',
    }, null);
    // A late image for the first turn must not land on the newer second turn.
    const attached = await turnHistoryRepository.updateTurnImage('sess-img-update', firstId, 'http://example.com/img.png', 'img-key-123', 'local');
    const history = await turnHistoryRepository.getTurnHistory('sess-img-update');
    expect(attached).toBe(true);
    expect(history[0].imageUrl).toBe('http://example.com/img.png');
    expect(history[1].imageUrl).toBeNull();
  });

  it('updateTurnImage keeps the brief, and the next turn finds the latest earlier one', async () => {
    insertTestSession('sess-img-brief', 'local', 'Image World');
    const turn = (narration: string) => turnHistoryRepository.addTurnResult('sess-img-brief', {
      narration, imagePrompt: null, imageSuggested: true, imageUrl: null, choices: [], lastAction: null, turnType: 'normal',
    }, null);
    const firstId = await turn('First.');
    const secondId = await turn('Second.');
    const thirdId = await turn('Third.');
    expect(turnHistoryRepository.getPreviousImageBrief('sess-img-brief', secondId)).toBeNull();
    await turnHistoryRepository.updateTurnImage('sess-img-brief', firstId, 'http://example.com/1.png', 'k1', 'local', 'a misty bridge at dawn');
    // A picture without a brief (the realm preview) leaves the turn's brief alone.
    await turnHistoryRepository.updateTurnImage('sess-img-brief', secondId, 'http://example.com/2.png', '', '');
    expect(turnHistoryRepository.getTurnImageRef('sess-img-brief', firstId)?.imagePrompt).toBe('a misty bridge at dawn');
    expect(turnHistoryRepository.getPreviousImageBrief('sess-img-brief', thirdId)).toBe('a misty bridge at dawn');
    expect(turnHistoryRepository.getPreviousImageBrief('sess-img-brief', firstId)).toBeNull();
  });

  it('keeps one fixed look per hero through saves, and imports it with the hero', async () => {
    const { characterRepository } = await import('./characterRepository.js');
    insertTestSession('sess-look', 'local', 'Look World');
    insertTestCharacter('char-look', 'sess-look', 'Pip');
    expect(characterRepository.setAppearanceIfMissing('char-look', 'small halfling in a mustard coat')).toBe('small halfling in a mustard coat');
    expect(characterRepository.setAppearanceIfMissing('char-look', 'another look')).toBe('small halfling in a mustard coat');
    const session = (await sessionRepository.getSession('sess-look'))!;
    expect(session.party[0].appearance).toBe('small halfling in a mustard coat');
    // A snapshot read before the look was written does not drop it.
    sessionRepository.updateSessionSync('sess-look', { ...session, party: [{ ...session.party[0], appearance: undefined }] });
    expect((await sessionRepository.getSession('sess-look'))!.party[0].appearance).toBe('small halfling in a mustard coat');
    expect(characterRepository.getHeroProgressInNamespace('char-look', 'local')?.look).toEqual({ appearance: 'small halfling in a mustard coat', species: 'Halfling', class: 'Rogue' });
    characterRepository.clearAppearance('char-look');
    expect((await sessionRepository.getSession('sess-look'))!.party[0].appearance).toBeUndefined();
  });

  it('updateTurnImage reports a missing turn instead of writing elsewhere', async () => {
    insertTestSession('sess-img-missing', 'local', 'Image World');
    const attached = await turnHistoryRepository.updateTurnImage('sess-img-missing', 999999, 'http://example.com/img.png', 'img-key-123', 'local');
    expect(attached).toBe(false);
  });

  it('updateStorySummary ignores a summary built from an older turn', async () => {
    insertTestSession('sess-summary-version', 'local', 'Summary World');
    expect(await sessionRepository.updateStorySummary('sess-summary-version', 'Summary from turn 10.', 10)).toBe(true);
    expect(await sessionRepository.updateStorySummary('sess-summary-version', 'Late summary from turn 5.', 5)).toBe(false);
    const session = await sessionRepository.getSession('sess-summary-version');
    expect(session?.storySummary).toBe('Summary from turn 10.');
  });

  it('listSessions orders by last played, falling back to creation time', async () => {
    const { namespaceId: ns } = accountService.createUser('list-order-test@test.com');
    const db = getTestDb();
    insertTestSession('sess-order-old', ns, 'Old But Played');
    insertTestSession('sess-order-new', ns, 'New Never Played');
    insertTestSession('sess-order-mid', ns, 'Mid Played Earlier');
    db.prepare('UPDATE sessions SET createdAt = ? WHERE id = ?').run('2026-01-01 10:00:00', 'sess-order-old');
    db.prepare('UPDATE sessions SET createdAt = ? WHERE id = ?').run('2026-03-01 10:00:00', 'sess-order-new');
    db.prepare('UPDATE sessions SET createdAt = ? WHERE id = ?').run('2026-02-01 10:00:00', 'sess-order-mid');
    const addTurn = (sessionId: string, createdAt: string) => {
      db.prepare("INSERT INTO turn_history (sessionId, narration, imageSuggested, createdAt) VALUES (?, 'A turn.', 0, ?)").run(sessionId, createdAt);
    };
    addTurn('sess-order-old', '2026-01-01 10:00:00');
    addTurn('sess-order-old', '2026-04-01 10:00:00');
    addTurn('sess-order-mid', '2026-02-15 10:00:00');

    insertTestCharacter('order-pip', 'sess-order-old', 'Pip');
    insertTestCharacter('order-zara', 'sess-order-old', 'Zara');
    db.prepare('UPDATE sessions SET activeCharacterId = ? WHERE id = ?').run('order-zara', 'sess-order-old');
    const listed = await sessionRepository.listSessions(ns);
    expect(listed[0]).toMatchObject({ lastPlayedAt: '2026-04-01T10:00:00Z', activeHeroName: 'Zara' });
    expect(listed[1].lastPlayedAt).toBe('2026-03-01T10:00:00Z');
    expect(listed[1].activeHeroName).toBeUndefined();
    expect(listed.map(s => s.id)).toEqual(['sess-order-old', 'sess-order-new', 'sess-order-mid']);

    addTurn('sess-order-mid', '2026-05-01 10:00:00');
    expect((await sessionRepository.listSessions(ns)).map(s => s.id)).toEqual(['sess-order-mid', 'sess-order-old', 'sess-order-new']);
  });

  it('persists preview image URLs for getSession and listSessions', async () => {
    insertTestSession('sess-preview', 'local', 'Preview World');
    sessionRepository.updateSessionPreviewImage('sess-preview', '/test-images/preview_sess-preview.png');

    const session = await sessionRepository.getSession('sess-preview');
    expect(session!.previewImageUrl).toBe('/test-images/preview_sess-preview.png');

    const listed = await sessionRepository.listSessions('local');
    expect(listed.find(s => s.id === 'sess-preview')?.previewImageUrl).toBe('/test-images/preview_sess-preview.png');
  });
});

describe('User / Namespace management', () => {
  it('createUser + getUserByEmail round-trip', () => {
    const { userId, namespaceId } = accountService.createUser('hero@example.com');
    expect(userId).toBeTruthy();
    expect(namespaceId).toBeTruthy();
    const user = userRepository.getUserByEmail('hero@example.com');
    expect(user).not.toBeNull();
    expect(user!.email).toBe('hero@example.com');
    expect(user!.namespace_id).toBe(namespaceId);
  });

  it('getUserByEmail returns null for unknown email', () => {
    expect(userRepository.getUserByEmail('nobody@nowhere.com')).toBeNull();
  });

  it('deleteUser removes user', () => {
    accountService.createUser('todelete@example.com');
    expect(accountService.deleteUser('todelete@example.com').ok).toBe(true);
    expect(userRepository.getUserByEmail('todelete@example.com')).toBeNull();
  });

  it('deleteUser returns false for unknown email', () => {
    expect(accountService.deleteUser('ghost@example.com')).toMatchObject({ ok: false, notFound: true });
  });

  it('ensureAdminUser creates admin with role=admin and is idempotent', () => {
    accountService.ensureAdminUser('admin@example.com');
    const admin = userRepository.getUserByEmail('admin@example.com');
    expect(admin).not.toBeNull();
    expect(admin!.role).toBe('admin');
    accountService.ensureAdminUser('admin@example.com');
    expect(userRepository.getUserByEmail('admin@example.com')!.id).toBe(admin!.id);
  });

  it('listUsers returns user with namespace info', () => {
    accountService.createUser('list-test@example.com');
    const users = userRepository.listUsers();
    const found = users.find(u => u.email === 'list-test@example.com');
    expect(found).toBeDefined();
    expect(found!.namespace_name).toBeTruthy();
    expect(found!.namespaces?.length).toBeGreaterThan(0);
    expect(found!.lastLogin).toBeNull();
  });

  it('recordLogin sets lastLogin for the user', () => {
    accountService.createUser('login-test@example.com');
    userRepository.recordLogin('login-test@example.com');
    const users = userRepository.listUsers();
    const found = users.find(u => u.email === 'login-test@example.com');
    expect(found!.lastLogin).toBeTruthy();
  });

  it('createNamespace + getNamespaceById', () => {
    const { namespaceId } = namespaceRepository.createNamespace('The Guild');
    const ns = namespaceRepository.getNamespaceById(namespaceId);
    expect(ns).not.toBeNull();
    expect(ns!.name).toBe('The Guild');
  });

  it('getNamespaceById returns null for unknown ID', () => {
    expect(namespaceRepository.getNamespaceById('no-such-ns')).toBeNull();
  });

  it('renameNamespace updates name', () => {
    const { namespaceId } = namespaceRepository.createNamespace('Old Name');
    expect(namespaceRepository.renameNamespace(namespaceId, 'New Name')).toBe(true);
    expect(namespaceRepository.getNamespaceById(namespaceId)!.name).toBe('New Name');
  });

  it('deleteNamespace rejects the local namespace', () => {
    expect(deleteRealm('local').ok).toBe(false);
  });

  it('deleteNamespace rejects namespace with members', () => {
    const { namespaceId } = accountService.createUser('has-users@example.com');
    const result = deleteRealm(namespaceId);
    expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/member/) });
  });

  it('addUserToNamespace + getUserNamespaces + removeUserFromNamespace', () => {
    const { namespaceId: primaryNs } = accountService.createUser('multi-ns@example.com');
    const { namespaceId: secondNs } = namespaceRepository.createNamespace('Second Realm');
    // The first member of an empty realm becomes its owner; add one before our user.
    accountService.createUser('second-realm-owner@example.com');
    expect(addMember('second-realm-owner@example.com', secondNs).ok).toBe(true);
    expect(addMember('multi-ns@example.com', secondNs).ok).toBe(true);
    const realmsOf = (email: string) => realmAccess.realmsFor(userRepository.getUserByEmail(email)!.id);
    const nsIds = realmsOf('multi-ns@example.com').map(n => n.id);
    expect(nsIds).toContain(primaryNs);
    expect(nsIds).toContain(secondNs);
    expect(removeMember('multi-ns@example.com', secondNs).ok).toBe(true);
    expect(realmsOf('multi-ns@example.com').some(n => n.id === secondNs)).toBe(false);
  });

  it('removeUserFromNamespace rejects the owner', () => {
    const { namespaceId } = accountService.createUser('primary-ns@example.com');
    const result = removeMember('primary-ns@example.com', namespaceId);
    expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/owns/) });
  });

  it('setPrimaryNamespace changes primary namespace', () => {
    const { namespaceId: primaryNs } = accountService.createUser('switch-ns@example.com');
    const { namespaceId: newPrimaryNs } = namespaceRepository.createNamespace('New Primary');
    addMember('switch-ns@example.com', newPrimaryNs);
    expect(setPrimary('switch-ns@example.com', newPrimaryNs).ok).toBe(true);
    expect(userRepository.getUserByEmail('switch-ns@example.com')!.namespace_id).toBe(newPrimaryNs);
    expect(realmAccess.realmsFor(userRepository.getUserByEmail('switch-ns@example.com')!.id).some(n => n.id === primaryNs)).toBe(true);
  });
});

describe('Namespace limits', () => {
  it('setNamespaceLimits + getNamespaceLimits', () => {
    const { namespaceId } = namespaceRepository.createNamespace('Limited Realm');
    const before = namespaceRepository.getNamespaceLimits(namespaceId);
    expect(before.maxSessions).toBeNull();
    expect(before.maxTurns).toBeNull();
    expect(namespaceRepository.setNamespaceLimits(namespaceId, 5, 100)).toBe(true);
    const after = namespaceRepository.getNamespaceLimits(namespaceId);
    expect(after.maxSessions).toBe(5);
    expect(after.maxTurns).toBe(100);
    namespaceRepository.setNamespaceLimits(namespaceId, null, null);
    const removed = namespaceRepository.getNamespaceLimits(namespaceId);
    expect(removed.maxSessions).toBeNull();
    expect(removed.maxTurns).toBeNull();
  });

  it('countSessionsInNamespace', () => {
    const { namespaceId } = namespaceRepository.createNamespace('Count Realm');
    expect(sessionRepository.countSessionsInNamespace(namespaceId)).toBe(0);
    insertTestSession('sess-count-1', namespaceId);
    insertTestSession('sess-count-2', namespaceId);
    expect(sessionRepository.countSessionsInNamespace(namespaceId)).toBe(2);
  });
});

describe('TTS usage', () => {
  it('records TTS request count and character usage by namespace', () => {
    const { namespaceId } = namespaceRepository.createNamespace('Audio Realm');
    usageRepository.recordTtsUsage(namespaceId, 'fable', 120);
    usageRepository.recordTtsUsage(namespaceId, 'sage', 80);
    usageRepository.recordTtsUsage('local', 'fable', 50);

    expect(usageRepository.getTtsUsage(namespaceId)).toEqual({
      requestCount: 2,
      characterCount: 200,
    });
    expect(usageRepository.getTtsUsage('local').requestCount).toBeGreaterThanOrEqual(1);
  });
});

describe('Invite requests', () => {
  it('addInviteRequest + hasInviteRequest, duplicate ignored', () => {
    expect(inviteRequestRepository.hasInviteRequest('newbie@example.com')).toBe(false);
    inviteRequestRepository.addInviteRequest('newbie@example.com', 'Please let me in!');
    expect(inviteRequestRepository.hasInviteRequest('newbie@example.com')).toBe(true);
    inviteRequestRepository.addInviteRequest('newbie@example.com', 'Again!');
    const all = inviteRequestRepository.listInviteRequests().filter(r => r.email === 'newbie@example.com');
    expect(all).toHaveLength(1);
    expect(all[0].message).toBe('Please let me in!');
  });

  it('clearInviteRequests removes all', () => {
    inviteRequestRepository.addInviteRequest('a@example.com');
    inviteRequestRepository.addInviteRequest('b@example.com');
    const count = inviteRequestRepository.clearInviteRequests();
    expect(count).toBeGreaterThan(0);
    expect(inviteRequestRepository.listInviteRequests()).toHaveLength(0);
  });
});

describe('Character history', () => {
  it('getCharacterTurnHistory returns turns scoped to character', async () => {
    insertTestSession('sess-char-hist', 'local', 'History World');
    insertTestCharacter('char-hist-1', 'sess-char-hist', 'Bard');
    insertTestCharacter('char-hist-2', 'sess-char-hist', 'Wizard');
    await turnHistoryRepository.addTurnResult('sess-char-hist', {
      narration: 'Bard plays a tune.', imagePrompt: null, imageSuggested: false, imageUrl: null,
      choices: [], lastAction: { actionAttempt: 'Play lute', actionResult: { success: true, roll: 14, statUsed: 'magic' } },
      turnType: 'normal',
    }, 'char-hist-1');
    await turnHistoryRepository.addTurnResult('sess-char-hist', {
      narration: 'Wizard casts fireball.', imagePrompt: null, imageSuggested: false, imageUrl: null,
      choices: [], lastAction: { actionAttempt: 'Cast fireball', actionResult: { success: true, roll: 18, statUsed: 'magic' } },
      turnType: 'normal',
    }, 'char-hist-2');
    const bardHistory = turnHistoryRepository.getCharacterTurnHistory('char-hist-1');
    expect(bardHistory).toHaveLength(1);
    expect(bardHistory[0].narration).toBe('Bard plays a tune.');
    expect(bardHistory[0].actionAttempt).toBe('Play lute');
    expect(turnHistoryRepository.getCharacterTurnHistory('char-hist-2')).toHaveLength(1);
  });

  it('updateStorySummary persists summary', async () => {
    insertTestSession('sess-summary', 'local', 'Summary World');
    await sessionRepository.updateStorySummary('sess-summary', 'The party defeated the goblin king.');
    const session = await sessionRepository.getSession('sess-summary');
    expect(session!.storySummary).toBe('The party defeated the goblin king.');
  });
});

describe('Encounter state persistence', () => {
  it('persists a full encounter through updateSession + getSession', async () => {
    insertTestSession('sess-enc-full', 'local', 'Encounter World');
    const base = await sessionRepository.getSession('sess-enc-full');
    const withEncounter: SessionState = {
      ...base!,
      encounterState: {
        id: 'enc-1',
        name: 'Goblin Brawl',
        status: 'active',
        round: 3,
        objective: 'Defeat the chief',
        enemies: [{
          id: 'e1',
          name: 'Goblin Chief',
          role: 'boss',
          hp: 12,
          maxHp: 20,
          status: 'active',
          weaknesses: [{ id: 'w1', label: 'smoky cooking oil', school: 'fire', revealed: true }],
          effects: [{ id: 'ef1', name: 'Burning', description: 'Taking fire damage', kind: 'damage_over_time', remainingTurns: 2 }],
        }],
        areas: [{ id: 'a1', label: 'Broken Crates', description: 'Splintered wood covering the floor', tags: ['cover'] }],
      },
    };
    await sessionRepository.updateSession('sess-enc-full', withEncounter);
    const loaded = await sessionRepository.getSession('sess-enc-full');
    expect(loaded!.encounterState?.id).toBe('enc-1');
    expect(loaded!.encounterState?.name).toBe('Goblin Brawl');
    expect(loaded!.encounterState?.round).toBe(3);
    expect(loaded!.encounterState?.objective).toBe('Defeat the chief');
    expect(loaded!.encounterState?.enemies[0].hp).toBe(12);
    expect(loaded!.encounterState?.enemies[0].weaknesses?.[0].label).toBe('smoky cooking oil');
    expect(loaded!.encounterState?.enemies[0].weaknesses?.[0].school).toBe('fire');
    expect(loaded!.encounterState?.enemies[0].effects?.[0].name).toBe('Burning');
    expect(loaded!.encounterState?.enemies[0].effects?.[0].remainingTurns).toBe(2);
    expect(loaded!.encounterState?.areas[0].label).toBe('Broken Crates');
  });

  it('persists enemy HP changes across sequential updateSession calls', async () => {
    insertTestSession('sess-enc-seq', 'local', 'Turn Tracking World');
    const base = await sessionRepository.getSession('sess-enc-seq');
    const initial: SessionState = {
      ...base!,
      encounterState: {
        id: 'enc-seq', name: 'Cave Fight', status: 'active', round: 1,
        enemies: [{ id: 'troll', name: 'Troll', role: 'elite', hp: 10, maxHp: 10, status: 'active' }],
        areas: [],
      },
    };
    await sessionRepository.updateSession('sess-enc-seq', initial);

    const after1 = await sessionRepository.getSession('sess-enc-seq');
    await sessionRepository.updateSession('sess-enc-seq', {
      ...after1!,
      encounterState: { ...after1!.encounterState!, round: 2, enemies: [{ ...after1!.encounterState!.enemies[0], hp: 6 }] },
    });

    const after2 = await sessionRepository.getSession('sess-enc-seq');
    await sessionRepository.updateSession('sess-enc-seq', {
      ...after2!,
      encounterState: { ...after2!.encounterState!, round: 3, enemies: [{ ...after2!.encounterState!.enemies[0], hp: 2 }] },
    });

    const final = await sessionRepository.getSession('sess-enc-seq');
    expect(final!.encounterState?.round).toBe(3);
    expect(final!.encounterState?.enemies[0].hp).toBe(2);
  });

  it('clears encounter state when removed from session via updateSession', async () => {
    insertTestSession('sess-enc-clr', 'local', 'Clear World');
    const base = await sessionRepository.getSession('sess-enc-clr');
    const withEnc: SessionState = {
      ...base!,
      encounterState: { id: 'enc-tmp', name: 'Temp Encounter', status: 'active', round: 1, enemies: [], areas: [] },
    };
    await sessionRepository.updateSession('sess-enc-clr', withEnc);
    const mid = await sessionRepository.getSession('sess-enc-clr');
    expect(mid!.encounterState?.id).toBe('enc-tmp');

    const withoutEnc: SessionState = { ...mid! };
    delete withoutEnc.encounterState;
    await sessionRepository.updateSession('sess-enc-clr', withoutEnc);
    const cleared = await sessionRepository.getSession('sess-enc-clr');
    expect(cleared!.encounterState).toBeUndefined();
  });
});
