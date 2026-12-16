import os from 'os';
import path from 'path';
import fs from 'fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getDb, initializeDatabase } from '../persistence/database.js';
import type { ImageStorageProvider } from '../providers/storage/ImageStorageProvider.js';
import { campaignTemplateRepository } from '../repositories/campaignTemplateRepository.js';
import { deleteCampaignTemplate } from './campaignTemplateDeletion.js';

const DB_PATH = path.join(os.tmpdir(), `dnd-template-deletion-test-${Date.now()}.sqlite`);

const fakeStorage = () => {
  const storage = {
    putImage: vi.fn(),
    getPublicUrl: (key: string) => `/img/${key}`,
    exists: vi.fn(),
    getImage: vi.fn(),
    deleteImage: vi.fn(async (_key: string) => undefined),
  };
  return storage as typeof storage & ImageStorageProvider;
};

const seeds = (enemyUrl: string, areaUrl: string) => [{
  name: 'Belfry Ambush',
  triggerHint: 'in the tower',
  enemies: [{ name: 'Clangor', role: 'boss' as const, avatarUrl: enemyUrl }],
  areas: [{ label: 'Bell loft', tags: [], imageUrl: areaUrl }],
}];

const saveTemplate = (name: string, enemyUrl: string, areaUrl: string) => {
  const result = campaignTemplateRepository.create('local', {
    name, description: '', worldDescription: null, difficulty: 'normal', gameMode: 'balanced',
    dmPrep: 'VILLAIN: Clangor', dmPrepEncounters: seeds(enemyUrl, areaUrl),
  }, null);
  if (!result.ok) {
    throw new Error('create failed');
  }
  return result.template.id;
};

beforeAll(() => {
  process.env.SQLITE_DB_PATH = DB_PATH;
  initializeDatabase();
});

afterAll(() => {
  fs.rmSync(DB_PATH, { force: true });
});

describe('deleteCampaignTemplate', () => {
  it('deletes the template and the pictures only it used', async () => {
    const id = saveTemplate('Alone', '/img/enemy-alone.png', '/img/area-alone.png');
    const storage = fakeStorage();
    expect(await deleteCampaignTemplate('local', id, { storage })).toBe(true);
    expect(campaignTemplateRepository.get('local', id)).toBeNull();
    expect(storage.deleteImage.mock.calls.map(call => call[0]).sort()).toEqual(['area-alone.png', 'enemy-alone.png']);
  });

  it('keeps pictures an adventure or another template still uses', async () => {
    getDb().prepare("INSERT INTO sessions (id, scene, sceneId, displayName, namespace_id, dm_prep_encounters) VALUES ('tpl-source', 'A tower', 't-1', 'Tower', 'local', ?)")
      .run(JSON.stringify(seeds('/img/enemy-shared.png', '/img/area-own.png').map(seed => ({ ...seed, areas: [] }))));
    const first = saveTemplate('First', '/img/enemy-shared.png', '/img/area-twice.png');
    saveTemplate('Second', '/img/enemy-other.png', '/img/area-twice.png');
    const storage = fakeStorage();
    expect(await deleteCampaignTemplate('local', first, { storage })).toBe(true);
    expect(storage.deleteImage).not.toHaveBeenCalled();
  });

  it('answers false for a template outside the realm, deleting nothing', async () => {
    const id = saveTemplate('Kept', '/img/enemy-kept.png', '/img/area-kept.png');
    const storage = fakeStorage();
    expect(await deleteCampaignTemplate('another-realm', id, { storage })).toBe(false);
    expect(campaignTemplateRepository.get('local', id)).not.toBeNull();
    expect(storage.deleteImage).not.toHaveBeenCalled();
  });
});
