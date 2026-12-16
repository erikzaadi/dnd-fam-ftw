import { campaignTemplateRepository } from '../repositories/campaignTemplateRepository.js';
import { getImageStorageProvider } from '../providers/storage/storageProviderFactory.js';
import type { ImageStorageProvider } from '../providers/storage/ImageStorageProvider.js';
import { keyFromUrl, referencedElsewhere, urlsInJson } from './adventureDeletion.js';

// Deleting a campaign template: its row, then the pictures only it still used. A
// template saved from an adventure shares that adventure's seed pictures (enemy
// avatars, area pictures) and, with a party, its hero portraits, all stored as URLs.
// A picture still used by any adventure or another template is kept. Adventures
// already started from the template are never touched.

export type DeleteTemplateDeps = { storage?: ImageStorageProvider };

// False when the template is not in this realm.
export const deleteCampaignTemplate = async (namespaceId: string, templateId: string, deps: DeleteTemplateDeps = {}): Promise<boolean> => {
  const sources = campaignTemplateRepository.imageSources(namespaceId, templateId);
  if (!sources || !campaignTemplateRepository.delete(namespaceId, templateId)) {
    return false;
  }
  const storage = deps.storage ?? getImageStorageProvider();
  const urls = new Set([...urlsInJson(sources.dmPrepEncounters), ...urlsInJson(sources.party)]);
  for (const url of urls) {
    if (referencedElsewhere('', { url, key: null, provider: null, byUrl: true })) {
      continue;
    }
    const key = keyFromUrl(storage, url);
    if (!key) {
      continue;
    }
    try {
      await storage.deleteImage(key);
    } catch (err) {
      console.warn(`[TemplateDeletion] Failed to delete image key "${key}":`, err);
    }
  }
  return true;
};
