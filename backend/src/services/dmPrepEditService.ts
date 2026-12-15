import { runBackground } from '../middleware/runBackground.js';
import { broadcastSessionChanged, broadcastSessionUpdated } from '../realtime/sessionEvents.js';
import { sessionRepository, type SessionPatch } from '../repositories/sessionRepository.js';
import type { SessionState } from '../types.js';
import { refreshChapterPayoff } from './adventureObjectiveService.js';
import { carryOverSeedPictures, generateHandWrittenSeedPictures, splitHandWrittenDmPrep } from './handWrittenDmPrep.js';
import { refreshDmPrepImageBriefAndPreview } from './sessionPreviewService.js';
import { applyGuardedSessionMutation } from './sessionMutationService.js';

// Changing an existing adventure's DM Prep: the website's PATCH /session/:id and MCP
// update_dm_prep. Both write the same patch and start the same background work, so a
// mid-adventure edit keeps the public objective and progress wherever it comes from.

export type DmPrepPatch = Pick<SessionPatch, 'dmPrep' | 'dmPrepEncounters'>;

// What new DM Prep text changes: the prose, and the seeds when the text has a seed block.
// A seed block replaces the stored seeds; prose alone keeps them (the edit box shows
// only the prose); clearing DM Prep clears them.
export const dmPrepPatch = (session: SessionState, text: string): DmPrepPatch => {
  const handWritten = text ? splitHandWrittenDmPrep(text) : null;
  const dmPrep = handWritten?.dmPrep ?? '';
  const patch: DmPrepPatch = { dmPrep: dmPrep || null };
  if (handWritten?.seeds) {
    patch.dmPrepEncounters = carryOverSeedPictures(handWritten.seeds, session.dmPrepEncounters);
  } else if (!dmPrep) {
    patch.dmPrepEncounters = null;
  }
  return patch;
};

// Background work once a DM Prep change is written: pictures for new seeds, the image
// brief and preview, and the chapter payoff. Mid-adventure edits recompile only future
// intent, never progress.
export const afterDmPrepChange = (sessionId: string, patch: DmPrepPatch, namespaceId: string): void => {
  if (patch.dmPrepEncounters) {
    generateHandWrittenSeedPictures(sessionId, patch.dmPrepEncounters);
  }
  refreshDmPrepImageBriefAndPreview(sessionId, patch.dmPrep ?? null, namespaceId);
  runBackground(`chapter-payoff session=${sessionId}`, () => refreshChapterPayoff(sessionId));
};

export type UpdateDmPrepResult =
  | { ok: true; revision: number; patch: DmPrepPatch }
  | { ok: false; status: number; body: Record<string, unknown> };

// A DM Prep change on its own (MCP update_dm_prep). Finished adventures are read-only,
// like the website's edit dialog.
export const updateDmPrep = (session: SessionState, text: string, expectedRevision: number, namespaceId: string): UpdateDmPrepResult => {
  if (session.gameOver) {
    return { ok: false, status: 409, body: { error: 'adventure_completed', message: 'This adventure has ended, so its DM Prep can no longer change.' } };
  }
  const patch = dmPrepPatch(session, text);
  const mutation = applyGuardedSessionMutation(session.id, expectedRevision, () => {
    sessionRepository.patchSessionSync(session.id, patch);
  });
  if (!mutation.ok) {
    return { ok: false, status: mutation.status, body: mutation.body };
  }
  broadcastSessionChanged(namespaceId, session.id, 'updated');
  broadcastSessionUpdated(session.id, mutation.revision, {});
  afterDmPrepChange(session.id, patch, namespaceId);
  return { ok: true, revision: mutation.revision, patch };
};
