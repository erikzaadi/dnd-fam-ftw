import { isAiHero } from '@dnd-fam-ftw/shared';
import { operationRepository } from '../repositories/operationRepository.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { turnHistoryRepository } from '../repositories/turnHistoryRepository.js';
import type { Choice, SessionState } from '../types.js';
import { pickAiHeroIdea } from './aiHeroIdeas.js';
import { hintedIdeas, requestIdeas } from './ideasService.js';
import { submitTurnCommand, type TurnCommand, type TurnCommandResult } from './turnCommand.js';
import type { TurnActionRejection } from './turnActionInput.js';

// The AI hero's turn (#376): when the hero who is up is played by the AI, pick one of
// the turn's ideas by the hero's role and play it as an ordinary suggested choice. The
// website and assistants call it; the server never starts it on its own.
//
//   1. replay    a known request id returns its first operation, before any check
//   2. admit     paid-work admission, before ideas can cost anything
//   3. check     the hero is an AI hero, the revision is current, nothing else runs,
//                the adventure is running, and an automatic call has a family hero up
//                and came after the table had time to read the scene
//   4. ideas     the stored ideas for this turn, or one generation through the ideas path;
//                with a family hint, one fresh set made for this turn only (#554)
//   5. pick      pickAiHeroIdea, a fixed rule per role
//   6. play      submitTurnCommand with the idea's choice id, marked as played by the AI

export type AiHeroTurnRequest<Refusal> = {
  session: SessionState;
  realmId: string;
  requestId?: string;
  expectedRevision: number;
  // Sent by a countdown: refused when no family hero can act, so the AI never plays on alone,
  // and until the table has had time to read the latest scene.
  auto?: boolean;
  // What the family suggests, in their own words. A nudge for the ideas, never the action.
  hint?: string;
  admit: () => { ok: true } | { ok: false; refusal: Refusal };
};

export type AiHeroTurnResult<Refusal> =
  | TurnCommandResult<never, Refusal>
  | { type: 'blocked'; rejection: TurnActionRejection };

type Prepare<Refusal> = TurnCommand<never, Refusal>['prepareNewWork'];

const block = (status: number, body: Record<string, unknown>): { type: 'blocked'; rejection: TurnActionRejection } =>
  ({ type: 'blocked', rejection: { ok: false, status, body } });

// Follow the frontend: the sentence reveal in lib/useTypedText.ts (a 300-letter scene takes
// about 4 seconds) and the countdown in hooks/useAiHeroCountdown.ts. Every screen counts for
// itself, so one that shows the scene at once must not cut short a TV that is still revealing it.
const READING_MS_PER_LETTER = 13;
const COUNTDOWN_SECONDS = 10;
const MAX_READING_SECONDS = 60;

// Seconds until an automatic turn may start, or 0 when the table has had its time.
const readingSecondsLeft = (sessionId: string): number => {
  const scene = turnHistoryRepository.getLatestSceneAge(sessionId);
  if (!scene) {
    return 0;
  }
  const needed = Math.min(MAX_READING_SECONDS, scene.narration.length * READING_MS_PER_LETTER / 1000 + COUNTDOWN_SECONDS);
  return Math.max(0, Math.ceil(needed - scene.ageSeconds));
};

const checkPlayable = (session: SessionState, expectedRevision: number, auto: boolean): ReturnType<typeof block> | null => {
  if (session.gameOver) {
    return block(409, { error: 'game_over', message: 'This campaign has ended. Its chronicle is still here to read.' });
  }
  if (session.adventure && session.adventure.status !== 'active') {
    return block(409, { error: 'adventure_completed', message: 'The story is reaching its ending.' });
  }
  const hero = session.party.find(member => member.id === session.activeCharacterId);
  if (!hero || !isAiHero(hero)) {
    return block(409, { error: 'not_ai_hero', message: 'A family hero is up. Pick their action instead.' });
  }
  if ((session.revision ?? 0) !== expectedRevision) {
    return block(409, { error: 'stale_revision', message: 'The story moved on since you chose this action. Check the latest scene and try again.', currentRevision: session.revision ?? 0 });
  }
  const active = operationRepository.getActive(session.id);
  if (active) {
    return block(409, { error: 'operation_in_progress', message: 'Another action is still being resolved. Wait for it to finish, then try again.' });
  }
  if (auto && !session.party.some(member => !isAiHero(member) && member.status !== 'downed')) {
    return block(409, { error: 'family_heroes_down', message: `Every family hero is down. Tap to let ${hero.name} act.` });
  }
  const retryAfterSeconds = auto ? readingSecondsLeft(session.id) : 0;
  if (retryAfterSeconds > 0) {
    return block(409, { error: 'ai_turn_too_soon', message: 'The table is still reading the scene.', retryAfterSeconds });
  }
  return null;
};

// The turn's ideas: stored ones when they are current, else one generation. Stored ideas
// from the fallback are asked for again once; if that fails they are used as they are.
const ideasFor = async (session: SessionState): Promise<Choice[] | ReturnType<typeof block>> => {
  const meta = turnHistoryRepository.getLatestIdeasMeta(session.id);
  if (!meta) {
    return block(409, { error: 'stale_ideas', message: 'The story moved on. Try again with the latest scene.' });
  }
  const request = { turnId: meta.turnId, revision: session.revision ?? 0 };
  const stored = session.lastChoices;
  const retryFallback = stored.length > 0 && meta.ideasDegraded;
  const result = await requestIdeas(session.id, retryFallback ? { ...request, retry: true } : request);
  if (result.ok) {
    return result.payload.choices;
  }
  if (retryFallback) {
    return stored;
  }
  return block(result.status, result.body);
};

export const playAiHeroTurn = async <Refusal>(request: AiHeroTurnRequest<Refusal>): Promise<AiHeroTurnResult<Refusal>> => {
  const { session, realmId, requestId, expectedRevision, auto = false, hint } = request;
  // What makes two calls the same request: never the revision or the picked idea.
  const idempotencyPayload = { aiHeroTurn: true, auto, ...(hint && { hint }) };
  const command = (current: SessionState, prepared: Prepare<Refusal>, hintedIdea?: Choice) => submitTurnCommand<never, Refusal>({
    adventureId: current.id,
    realmId,
    requestId,
    idempotencyPayload,
    expectedRevision,
    session: current,
    prepareNewWork: prepared,
    // Admitted before the ideas were asked for.
    admit: () => ({ ok: true }),
    playedByAi: true,
    hintedIdea,
  });

  if (requestId && operationRepository.getByRequestId(session.id, requestId)) {
    return command(session, () => {
      throw new Error('A replayed AI hero turn never prepares new work.');
    });
  }
  const admission = request.admit();
  if (!admission.ok) {
    return { type: 'refused', refusal: admission.refusal };
  }
  const blocked = checkPlayable(session, expectedRevision, auto);
  if (blocked) {
    return blocked;
  }
  const heroUp = session.party.find(member => member.id === session.activeCharacterId)!;
  const hintedIdea = hint ? pickAiHeroIdea(await hintedIdeas(session, hint), heroUp, session) : undefined;
  const ideas = hintedIdea ? [hintedIdea] : await ideasFor(session);
  if (!Array.isArray(ideas)) {
    return ideas;
  }
  // The ideas may have just been stored: validate against the adventure as it is now.
  const current = await sessionRepository.getSession(session.id);
  if (!current) {
    return block(404, { error: 'Session not found' });
  }
  const recheck = checkPlayable(current, expectedRevision, auto);
  if (recheck) {
    return recheck;
  }
  const hero = current.party.find(member => member.id === current.activeCharacterId)!;
  const pick = pickAiHeroIdea(ideas, hero, current);
  if (!pick || pick.id === undefined) {
    return block(409, { error: 'no_ai_hero_idea', message: `${hero.name} could not find a move. Play this turn yourself.` });
  }
  const choiceId = pick.id;
  return command(current, () => ({ ok: true, request: { action: pick.label, statUsed: pick.stat, choiceId, characterId: hero.id } }), hintedIdea);
};
