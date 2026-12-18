import { readStorage, writeStorage } from '../lib/storage';
import { useState, useEffect, useRef, useCallback } from 'react';
import { TEXT_LIMITS } from '@dnd-fam-ftw/shared';
import { useLocation, useNavigate } from 'react-router-dom';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DmFooter } from '../components/DmFooter';
import { FirstRunWizard } from '../components/FirstRunWizard';
import { FullscreenImage } from '../components/FullscreenImage';
import { InstantStartLoader } from '../components/InstantStartLoader';
import { SetupTutorialOverlay } from '../components/SetupTutorialOverlay';
import { SaveTemplateButton } from '../components/SaveTemplateButton';
import { postTemplate } from '../lib/campaignTemplates';
import { SiteHeader } from '../components/SiteHeader';
import { Tooltip } from '../components/Tooltip';
import { CharacterPopup } from '../components/CharacterPopup';
import { apiFetch, imgSrc } from '../lib/api';
import { openEventStream } from '../lib/eventStream';
import { createInstantStartWaiter, isInstantStartViewable } from '../lib/instantStartWait';
import { useFirstRunWizard } from '../firstRun/useFirstRunWizard';
import { HOME_TUTORIAL_KEY, HOME_TUTORIAL_PENDING_KEY, INVITE_TIP_KEY, type SetupTutorialStep, useSetupTutorial } from '../hooks/useSetupTutorial';
import { useSessionNamespaces } from '../hooks/useSessionNamespaces';
import { useAuth } from '../contexts/AuthContext';
import { openInviteDialog } from '../lib/inviteDialog';
import { getSessionEntryPath, getCarModePath, getRecapPath } from '../lib/sessionRoute';
import { nextCardIndex } from '../lib/cardNavigation';
import { KeybindingsHelp } from '../components/KeybindingsHelp';
import { HOME_SHORTCUTS } from '../data/keyboardShortcuts';
import { isShortcutKey, shortcutKey } from '../lib/keyboard';
import { isAnyLayerOpen } from '../lib/layers';
import type { SessionPreview } from '../types';

const DIFFICULTY_INFO: Record<string, { color: string; label: string }> = {
  easy: { color: 'text-emerald-400', label: 'Easy' },
  normal: { color: 'text-amber-400', label: 'Normal' },
  hard: { color: 'text-rose-400', label: 'Hard' },
};

const PACING_LABELS: Record<string, { icon: string; label: string }> = {
  cinematic: { icon: '🎬', label: 'Cinematic' },
  balanced: { icon: '⚖️', label: 'Balanced' },
  fast: { icon: '⚡', label: 'Fast' },
  'zug-ma-geddon': { icon: '💀', label: 'ZUG-MA-GEDDON' },
};

const INVITE_STEP_BODY = 'Adventures are better together. Invite family or friends by email so they can join this realm. Everyone here shares its adventure energy.';

const INSTANT_START_FAILED_MESSAGE = "The DM couldn't start an adventure. Try again in a moment.";

const buildHomeTutorialSteps = (showGettingStarted: boolean, hasSessions: boolean, canInvite: boolean): SetupTutorialStep[] => [
  ...(showGettingStarted ? [{
    id: 'onboarding',
    selector: '[data-tutorial="home-onboarding"]',
    title: 'Guided start',
    body: 'Use this if you want a quick walkthrough before the first adventure.',
    placement: 'bottom' as const,
  }] : []),
  {
    id: 'quick-start',
    selector: '[data-tutorial="home-quick-start"]',
    title: 'Quick start',
    body: 'Roll straight into a ready-made adventure with heroes and a first scene prepared.',
    placement: 'top' as const,
  },
  {
    id: 'build-own',
    selector: '[data-tutorial="home-build-own"]',
    title: 'Build your own',
    body: 'Create a custom adventure, choose the pace, then assemble your heroes.',
    placement: 'top' as const,
  },
  ...(hasSessions ? [{
    id: 'active-realms',
    selector: '[data-tutorial="home-active-realms"]',
    title: 'Continue an adventure',
    body: 'Saved adventures live here. Open one to continue, assemble missing heroes, edit details, or view the chronicle.',
    placement: 'top' as const,
  }] : []),
  {
    id: 'how-to-play',
    selector: '[data-tutorial="home-how-to-play"]',
    title: 'How to play',
    body: 'New to the game? This explains stats, rolls, buffs, and how turns work.',
    placement: 'top' as const,
  },
  // Only when this player may invite; hidden with auth or invitations off.
  ...(canInvite ? [{
    id: 'invite',
    selector: '[data-tutorial="home-account"]',
    title: 'Invite your party',
    body: INVITE_STEP_BODY,
    placement: 'bottom' as const,
    action: { label: 'Invite now', onClick: openInviteDialog },
  }] : []),
  {
    id: 'settings',
    selector: '[data-tutorial="home-settings"]',
    title: 'Settings',
    body: 'Adjust voice input, speech speed, and other preferences here.',
    placement: 'top' as const,
  },
];

const HomeTutorial = ({
  showGettingStarted,
  hasSessions,
  canInvite,
  onFinish,
}: {
  showGettingStarted: boolean;
  hasSessions: boolean;
  canInvite: boolean;
  onFinish: () => void;
}) => {
  const tutorial = useSetupTutorial(
    HOME_TUTORIAL_KEY,
    buildHomeTutorialSteps(showGettingStarted, hasSessions, canInvite),
    onFinish,
  );

  return (
    <SetupTutorialOverlay
      step={tutorial.step}
      stepNumber={tutorial.stepNumber}
      totalSteps={tutorial.totalSteps}
      onAdvance={tutorial.advance}
      onDismiss={tutorial.dismiss}
    />
  );
};

const EditSessionModal = ({
  sessionName,
  sessionId,
  initialDifficulty,
  initialGameMode,
  initialDmPrep,
  initialWorldDescription,
  readOnly,
  canSaveTemplate,
  partySize,
  onSave,
  onCancel,
}: {
  sessionName: string;
  sessionId: string;
  initialDifficulty: string;
  initialGameMode: string;
  initialDmPrep?: string;
  initialWorldDescription?: string;
  readOnly?: boolean;
  // Off on a TV sign-in, which plays only.
  canSaveTemplate?: boolean;
  // Heroes in the adventure, offered as the template's ready party.
  partySize?: number;
  onSave: (difficulty: string, gameMode: string, dmPrep: string, worldDescription: string) => void;
  onCancel: () => void;
}) => {
  const [difficulty, setDifficulty] = useState(initialDifficulty);
  const [gameMode, setGameMode] = useState(initialGameMode);
  const [dmPrep, setDmPrep] = useState(initialDmPrep ?? '');
  const [worldDescription, setWorldDescription] = useState(initialWorldDescription ?? '');
  const navigate = useNavigate();
  const [saving, setSaving] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const unsavedChanges = difficulty !== initialDifficulty || gameMode !== initialGameMode
    || dmPrep !== (initialDmPrep ?? '') || worldDescription !== (initialWorldDescription ?? '');

  const save = async () => {
    setSaving(true);
    await apiFetch(`/session/${sessionId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ difficulty, gameMode, dmPrep: dmPrep || undefined, worldDescription: worldDescription || undefined }),
    });
    setSaving(false);
    onSave(difficulty, gameMode, dmPrep, worldDescription);
  };

  const regenerateDmPrep = async () => {
    setRegenerating(true);
    try {
      const res = await apiFetch(`/session/${sessionId}/regenerate-dm-prep`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          difficulty,
          gameMode,
          worldDescription: worldDescription || undefined,
        }),
      });
      if (res.ok) {
        const data = await res.json() as { dmPrep: string };
        setDmPrep(data.dmPrep);
      }
    } finally {
      setRegenerating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/80 backdrop-blur-sm animate-in fade-in p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-[32px] p-6 max-w-md w-full max-h-[90vh] overflow-y-auto shadow-2xl space-y-5">
        <div className="flex items-center gap-2">
          <h3 className="text-lg font-black uppercase tracking-tighter text-amber-400 italic flex-1">
            {readOnly ? 'Adventure Info' : 'Edit Adventure'} - {sessionName}
          </h3>
          {readOnly && (
            <span className="text-[10px] font-black uppercase tracking-widest text-rose-500 border border-rose-700/50 bg-rose-900/20 px-1.5 py-0.5 rounded-full flex-shrink-0">
              FALLEN
            </span>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Difficulty</span>
          <div className="flex gap-2">
            {(['easy', 'normal', 'hard'] as const).map(d => (
              <button
                key={d}
                onClick={readOnly ? undefined : () => setDifficulty(d)}
                disabled={readOnly}
                className={`flex-1 py-2 rounded-xl text-xs font-black uppercase tracking-widest transition-all ${difficulty === d ? 'bg-amber-600 text-white' : 'bg-slate-800 text-slate-500'} ${readOnly ? 'cursor-default' : ''}`}
              >
                {d}
              </button>
            ))}
          </div>
          {DIFFICULTY_INFO[difficulty] && (
            <p className={`text-xs ${DIFFICULTY_INFO[difficulty].color}`}>{DIFFICULTY_INFO[difficulty].label}</p>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Game Pacing</span>
          <div className="flex flex-wrap gap-2">
            {Object.entries(PACING_LABELS).map(([id, { icon, label }]) => (
              <button
                key={id}
                onClick={readOnly ? undefined : () => setGameMode(id)}
                disabled={readOnly}
                className={`flex flex-col items-center px-3 py-2 rounded-xl text-xs font-semibold uppercase tracking-widest transition-all border ${gameMode === id ? (id === 'zug-ma-geddon' ? 'bg-rose-900/20 border-rose-500 text-rose-400' : 'bg-amber-600/10 border-amber-600 text-amber-500') : 'bg-slate-800/50 border-slate-700 text-slate-500'} ${readOnly ? 'cursor-default' : ''}`}
              >
                <span className="text-sm mb-0.5">{icon}</span>
                <span className="text-[10px]">{label}</span>
              </button>
            ))}
          </div>
        </div>

        {(worldDescription || !readOnly) && (
          <div className="flex flex-col gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">World Description</span>
            {readOnly ? (
              <p className="text-sm text-slate-300 leading-relaxed px-1">
                {worldDescription || <span className="text-slate-600 italic">No description set.</span>}
              </p>
            ) : (
              <textarea
                value={worldDescription}
                onChange={e => setWorldDescription(e.target.value)}
                maxLength={TEXT_LIMITS.worldDescription}
                rows={2}
                placeholder="Describe the world, setting, or tone..."
                className="w-full bg-slate-800 border border-slate-700 rounded-2xl px-4 py-3 text-sm text-slate-200 placeholder-slate-600 resize-none focus:outline-none focus:border-amber-600/60 transition-colors"
              />
            )}
          </div>
        )}

        {(dmPrep || !readOnly) && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">DM Prep Notes</span>
              {!readOnly && (
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => navigate(`/session/${sessionId}/edit-campaign`)}
                    className="text-xs font-semibold text-purple-300 hover:text-purple-200 transition-colors"
                  >
                    Edit in wizard
                  </button>
                  <button
                    onClick={regenerateDmPrep}
                    disabled={regenerating}
                    className="text-xs font-semibold text-amber-500 hover:text-amber-400 disabled:opacity-40 transition-colors"
                  >
                    {regenerating ? 'Generating...' : 'AI Generate'}
                  </button>
                </div>
              )}
            </div>
            {readOnly ? (
              <p className="text-sm text-slate-300 leading-relaxed px-1 whitespace-pre-wrap">
                {dmPrep || <span className="text-slate-600 italic">No DM prep notes.</span>}
              </p>
            ) : (
              <textarea
                value={dmPrep}
                onChange={e => setDmPrep(e.target.value)}
                maxLength={TEXT_LIMITS.dmPrep}
                rows={4}
                placeholder="Lore, villains, locations, plot hooks..."
                className="w-full bg-slate-800 border border-slate-700 rounded-2xl px-4 py-3 text-sm text-slate-200 placeholder-slate-600 resize-none focus:outline-none focus:border-amber-600/60 transition-colors"
              />
            )}
          </div>
        )}

        {canSaveTemplate && initialDmPrep?.trim() && (
          <div className="flex flex-col gap-2 border-t border-slate-800 pt-4">
            <p className="text-xs text-slate-500">
              Keep this campaign to play again: its DM Prep and settings, never how far the party got. You can keep the heroes too, as a ready party.
            </p>
            <SaveTemplateButton
              defaultName={sessionName.slice(0, TEXT_LIMITS.templateName)}
              save={(name, includeParty) => postTemplate(`/session/${sessionId}/save-template`, includeParty ? { name, includeParty } : { name })}
              partySize={partySize}
              disabled={unsavedChanges}
              disabledHint="Save your changes first, so the template has them."
            />
          </div>
        )}

        <div className="flex gap-3">
          {readOnly ? (
            <button
              onClick={onCancel}
              className="flex-1 py-3 bg-slate-800 hover:bg-slate-700 rounded-2xl text-xs font-black uppercase tracking-widest text-slate-400 transition-all"
            >
              Close
            </button>
          ) : (
            <>
              <button
                onClick={onCancel}
                className="flex-1 py-3 bg-slate-800 hover:bg-slate-700 rounded-2xl text-xs font-black uppercase tracking-widest text-slate-400 transition-all"
              >
                Cancel
              </button>
              <button
                onClick={save}
                disabled={saving}
                className="flex-1 py-3 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 rounded-2xl text-xs font-black uppercase tracking-widest text-white transition-all"
              >
                {saving ? 'Saving...' : 'Save'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

const WorldCard = ({
  session,
  onEnter,
  onCarMode,
  onRecap,
  onDelete,
  onEdit,
  onAssemble,
  onCharacterClick,
  enterRef,
}: {
  session: SessionPreview;
  onEnter: () => void;
  onCarMode: () => void;
  onRecap: () => void;
  // Absent on a TV sign-in: deleting an adventure is account-level.
  onDelete?: () => void;
  onEdit: () => void;
  onAssemble: () => void;
  onCharacterClick: (char: PartyMember) => void;
  enterRef?: (el: HTMLButtonElement | null) => void;
}) => {
  const [expanded, setExpanded] = useState(false);
  const [fullscreenPreview, setFullscreenPreview] = useState(false);
  const hasDetails = session.party.length > 0 || session.worldDescription || session.storySummary;
  const previewSrc = session.previewImageUrl ? imgSrc(session.previewImageUrl) : imgSrc('/images/default_scene.webp');

  return (
    <div className="bg-amber-950/20 rounded-[20px] border-2 border-slate-800 hover:border-slate-700 transition-colors flex flex-col relative">
      {fullscreenPreview && (
        <FullscreenImage url={previewSrc} onClose={() => setFullscreenPreview(false)} />
      )}
      {/* Always-visible row - click anywhere outside buttons to toggle */}
      <div
        className="flex items-center gap-2 px-3 py-3 flex-shrink-0 cursor-pointer"
        onClick={() => hasDetails && setExpanded(e => !e)}
      >
        {/* Preview image - click opens fullscreen */}
        <img
          loading="lazy"
          decoding="async"
          src={previewSrc}
          alt=""
          onClick={e => {
            e.stopPropagation(); setFullscreenPreview(true); 
          }}
          className="w-12 h-12 rounded-xl object-cover flex-shrink-0 border border-slate-700 cursor-zoom-in hover:border-amber-500/60 transition-colors"
        />
        <span className="flex-1 text-left text-amber-400 font-black text-base tracking-tight truncate flex items-center gap-2 min-w-0">
          {session.displayName}
          {session.gameOver && (
            <span className="text-[10px] font-black uppercase tracking-widest text-rose-500 border border-rose-700/50 bg-rose-900/20 px-1.5 py-0.5 rounded-full flex-shrink-0">
              FALLEN
            </span>
          )}
          {!session.gameOver && session.adventureStatus === 'completed' && (
            <span className="text-[10px] font-black uppercase tracking-widest text-amber-300 border border-amber-700/50 bg-amber-900/20 px-1.5 py-0.5 rounded-full flex-shrink-0">
              THE END
            </span>
          )}
        </span>
        {/* Info toggle */}
        {hasDetails && (
          <Tooltip content={expanded ? 'Collapse details' : 'Show details'} as="div" wrapperClassName="flex-shrink-0">
            <button
              onClick={e => {
                e.stopPropagation(); setExpanded(v => !v);
              }}
              className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-300 hover:bg-slate-800 text-xs transition-colors"
              aria-label={expanded ? 'Collapse' : 'Info'}
            >
              {expanded ? '▲' : '▼'}
            </button>
          </Tooltip>
        )}
        {/* Drive mode */}
        {!session.gameOver && (
          <Tooltip content="Drive mode" as="div" wrapperClassName="flex-shrink-0">
            <button
              onClick={e => {
                e.stopPropagation(); onCarMode();
              }}
              className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-500 hover:text-amber-400 hover:bg-amber-500/10 text-sm transition-colors"
              aria-label="Drive mode"
            >
              &#128663;
            </button>
          </Tooltip>
        )}
        {/* Recap: Enter opens a live adventure directly, so the recap gets its own button */}
        {!session.gameOver && session.party.length > 0 && (
          <Tooltip content="Adventure recap" as="div" wrapperClassName="flex-shrink-0">
            <button
              onClick={e => {
                e.stopPropagation(); onRecap();
              }}
              className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-500 hover:text-amber-400 hover:bg-amber-500/10 text-sm transition-colors"
              aria-label="Recap"
            >
              &#128220;
            </button>
          </Tooltip>
        )}
        {/* Enter */}
        {session.gameOver ? (
          <Tooltip content="View session recap" as="div" wrapperClassName="flex-shrink-0">
            <button
              ref={enterRef}
              onClick={e => {
                e.stopPropagation(); onEnter();
              }}
              className="px-3 py-1.5 bg-rose-900/20 hover:bg-rose-900/30 border border-rose-700/40 rounded-lg font-black uppercase tracking-widest text-rose-500 text-xs transition-all"
            >
              Chronicle
            </button>
          </Tooltip>
        ) : (
          <Tooltip content="Enter adventure" as="div" wrapperClassName="flex-shrink-0">
            <button
              ref={enterRef}
              onClick={e => {
                e.stopPropagation(); onEnter();
              }}
              className="px-3 py-1.5 bg-amber-600/20 hover:bg-amber-600/30 border border-amber-600/40 rounded-lg font-black uppercase tracking-widest text-amber-400 text-xs transition-all"
            >
              Enter →
            </button>
          </Tooltip>
        )}
        {/* Assemble Heroes - hidden for fallen adventures */}
        {!session.gameOver && (
          <Tooltip content="Manage heroes" as="div" wrapperClassName="flex-shrink-0">
            <button
              onClick={e => {
                e.stopPropagation(); onAssemble();
              }}
              className="flex items-center gap-1 px-2 py-1.5 lg:w-8 lg:h-8 lg:p-0 lg:justify-center rounded-lg text-slate-500 hover:text-indigo-400 hover:bg-indigo-500/10 text-sm transition-colors"
              aria-label="Manage Heroes"
            >
              <span>⚔</span>
              <span className="text-xs font-semibold uppercase tracking-widest lg:hidden">Heroes</span>
            </button>
          </Tooltip>
        )}
        <Tooltip content={session.gameOver ? 'View adventure info' : 'Edit adventure'} as="div" wrapperClassName="flex-shrink-0">
          <button
            onClick={e => {
              e.stopPropagation(); onEdit();
            }}
            className="flex items-center gap-1 px-2 py-1.5 lg:w-8 lg:h-8 lg:p-0 lg:justify-center rounded-lg text-slate-600 hover:text-amber-400 hover:bg-amber-500/10 text-sm transition-colors"
            aria-label={session.gameOver ? 'View adventure info' : 'Edit adventure'}
          >
            <span>{session.gameOver ? 'ℹ' : '✎'}</span>
            <span className="text-xs font-semibold uppercase tracking-widest lg:hidden">{session.gameOver ? 'Info' : 'Edit'}</span>
          </button>
        </Tooltip>
        {onDelete && <Tooltip content="Delete adventure" align="right" as="div" wrapperClassName="flex-shrink-0">
          <button
            onClick={e => {
              e.stopPropagation(); onDelete();
            }}
            className="flex items-center gap-1 px-2 py-1.5 lg:w-8 lg:h-8 lg:p-0 lg:justify-center rounded-lg text-slate-600 hover:text-rose-500 hover:bg-rose-500/10 text-sm font-black transition-colors"
            aria-label="Delete adventure"
          >
            <span>✕</span>
            <span className="text-xs font-semibold uppercase tracking-widest lg:hidden">Delete</span>
          </button>
        </Tooltip>}
      </div>

      {/* Collapsible details */}
      {expanded && hasDetails && (
        <div className="border-t border-slate-800 px-4 pt-3 pb-3">
          <div className="flex flex-col md:flex-row gap-4">
            <div className="min-w-0 flex-1 space-y-3">
              {session.party.length > 0 && (
                <div className="flex flex-wrap gap-2 flex-col">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Adventurers ({session.party.length})</p>
                  <div className="flex flex-wrap gap-2">
                    {session.party.map(c => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          onCharacterClick({ ...c, showProgress: session.adventureFormat === 'long_lived' });
                        }}
                        className="flex items-center gap-2 bg-slate-800/60 hover:bg-slate-700/60 rounded-xl px-2 py-1.5 border border-slate-700/50 hover:border-slate-600 transition-colors text-left"
                      >
                        {c.avatarUrl && (
                          <img loading="lazy" decoding="async" src={imgSrc(c.avatarUrl)} className="w-8 h-8 rounded-lg object-cover flex-shrink-0" alt={c.name} />
                        )}
                        <div className="min-w-0">
                          <div className="text-sm font-black text-slate-200 leading-tight truncate">{c.name}</div>
                          <div className="text-xs text-slate-500 leading-tight">{c.class}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {session.worldDescription && (
                <p className="text-sm text-slate-400 italic leading-relaxed">{session.worldDescription}</p>
              )}
              {session.storySummary && (
                <p className="text-sm text-slate-500 leading-relaxed italic pl-2">{session.storySummary}</p>
              )}
            </div>
            <button
              type="button"
              onClick={e => {
                e.stopPropagation(); setFullscreenPreview(true);
              }}
              className="relative md:w-60 lg:w-72 aspect-[16/10] overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 flex-shrink-0 cursor-zoom-in group"
              aria-label="Open adventure preview"
            >
              <img
                loading="lazy"
                decoding="async"
                src={previewSrc}
                alt=""
                className="absolute inset-0 w-full h-full object-cover animate-ken-burns"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950/60 via-transparent to-transparent" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

type PartyMember = SessionPreview['party'][number] & { showProgress: boolean };

export const Home = () => {
  const [activeSessions, setActiveSessions] = useState<SessionPreview[]>([]);
  const [sessionLimit, setSessionLimit] = useState<{ max: number; current: number } | null>(null);
  const [startError, setStartError] = useState<{ message: string; realmLink: boolean } | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{message: string, onConfirm: () => void} | null>(null);
  const [editSession, setEditSession] = useState<{ id: string; displayName: string; difficulty: string; gameMode: string; dmPrep?: string; worldDescription?: string; readOnly?: boolean; partySize: number } | null>(null);
  const [viewingChar, setViewingChar] = useState<(PartyMember & { sessionId: string }) | null>(null);
  const [fullscreenCharAvatar, setFullscreenCharAvatar] = useState<string | null>(null);
  const [instantStartLoading, setInstantStartLoading] = useState(false);
  const [instantStartWaiter] = useState(createInstantStartWaiter);
  const navigate = useNavigate();
  const location = useLocation();
  const cardRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const firstRunWizard = useFirstRunWizard();
  const [replayFirstRunWizard, setReplayFirstRunWizard] = useState(() =>
    Boolean((location.state as { showFirstRunWizard?: boolean } | null)?.showFirstRunWizard),
  );
  const [homeTutorialQueued, setHomeTutorialQueued] = useState(() =>
    readStorage(HOME_TUTORIAL_PENDING_KEY) === '1' &&
    !readStorage(HOME_TUTORIAL_KEY)
  );

  const queueHomeTutorial = useCallback((defer = false) => {
    writeStorage(HOME_TUTORIAL_KEY, null);
    writeStorage(HOME_TUTORIAL_PENDING_KEY, '1');
    setHomeTutorialQueued(!defer);
  }, []);

  const { enabled: authEnabled, user } = useAuth();
  const canInvite = useSessionNamespaces(authEnabled && !!user && !user.deviceSession)?.canInvite ?? false;
  const [inviteTipDone, setInviteTipDone] = useState(() => !!readStorage(INVITE_TIP_KEY));
  const dismissInviteTip = useCallback(() => {
    writeStorage(INVITE_TIP_KEY, '1');
    setInviteTipDone(true);
  }, []);

  const finishHomeTutorial = useCallback(() => {
    writeStorage(HOME_TUTORIAL_PENDING_KEY, null);
    setHomeTutorialQueued(false);
    // The tour already offered invitations; no separate tip afterwards.
    writeStorage(INVITE_TIP_KEY, '1');
    setInviteTipDone(true);
  }, []);

  const loadSessions = useCallback(() => {
    apiFetch('/sessions')
      .then(res => res.json())
      .then(data => setActiveSessions(data as SessionPreview[]));
  }, []);

  const loadLimits = useCallback(() => {
    apiFetch('/namespace/limits')
      .then(res => res.json())
      .then((data: { maxSessions: number | null; sessionCount: number }) => {
        if (data.maxSessions !== null) {
          setSessionLimit({ max: data.maxSessions, current: data.sessionCount });
        }
      })
      .catch(() => { /* limits unavailable, proceed without */ });
  }, []);

  const handleInstantStart = async () => {
    instantStartWaiter.cancel();
    setInstantStartLoading(true);
    setStartError(null);
    try {
      const res = await apiFetch('/session/instant-start', { method: 'POST' });
      if (res.status === 429 || res.status === 403) {
        const data = await res.json().catch(() => null) as { message?: string } | null;
        setStartError({ message: data?.message ?? 'The realm is resting right now. Try again later.', realmLink: true });
        return;
      }
      if (!res.ok) {
        console.error('[InstantStart] POST failed:', res.status, await res.text().catch(() => ''));
        setStartError({ message: INSTANT_START_FAILED_MESSAGE, realmLink: false });
        return;
      }
      const { id } = await res.json() as { id: string };

      // Open it once the origin story or the first turn is in; the realm stream's events
      // usually get here first.
      if (await instantStartWaiter.wait(id, () => isInstantStartViewable(id, apiFetch)) === 'cancelled') {
        return;
      }
      navigate(`/session/${id}`);
    } catch (err) {
      console.error('[InstantStart] Request failed:', err);
      setStartError({ message: INSTANT_START_FAILED_MESSAGE, realmLink: false });
    } finally {
      setInstantStartLoading(false);
    }
  };

  useEffect(() => {
    loadSessions();
    loadLimits();
  }, [loadLimits, loadSessions]);

  useEffect(() => {
    if ((location.state as { showFirstRunWizard?: boolean } | null)?.showFirstRunWizard) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the link's one-time request, cleared right after
      setReplayFirstRunWizard(true);
      navigate('.', { replace: true, state: null });
    }
  }, [location.state, navigate]);

  useEffect(() => openEventStream({
    path: '/sessions/events',
    onMessage: (raw) => {
      const data = JSON.parse(raw) as { type?: string; sessionId?: string };
      if (data.type === 'session_changed' || data.type === 'preview_image_available') {
        loadSessions();
        loadLimits();
      } else if ((data.type === 'instant_start_ready' || data.type === 'instant_start_origin_ready') && data.sessionId) {
        instantStartWaiter.markReady(data.sessionId);
      } else if (data.type === 'connected') {
        instantStartWaiter.reconcile();
      }
    },
  }), [instantStartWaiter, loadLimits, loadSessions]);

  // Leaving Home stops a pending instant-start wait.
  useEffect(() => () => instantStartWaiter.cancel(), [instantStartWaiter]);

  // Home's own overlays (first-run wizard, tutorial, edit modal, instant-start loader) pause card keys.
  const homeKeysPaused = Boolean(editSession) || firstRunWizard.shouldShow || replayFirstRunWizard || homeTutorialQueued || instantStartLoading;

  useEffect(() => {
    if (activeSessions.length === 0 || homeKeysPaused) {
      return;
    }
    const handler = (e: KeyboardEvent) => {
      if (!isShortcutKey(e) || isAnyLayerOpen()) {
        return;
      }
      const active = document.activeElement;
      const next = nextCardIndex({
        key: shortcutKey(e),
        current: cardRefs.current.findIndex(el => el !== null && el === active),
        count: activeSessions.length,
        focusOnPage: active === null || active === document.body,
      });
      const card = next === null ? null : cardRefs.current[next];
      if (!card) {
        return;
      }
      e.preventDefault();
      card.focus();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [activeSessions.length, homeKeysPaused]);

  // ? shows Home's shortcuts; n starts a new adventure (the same page as Build Your Own).
  const [showKeybindingsHelp, setShowKeybindingsHelp] = useState(false);
  useEffect(() => {
    if (homeKeysPaused) {
      return;
    }
    const handler = (e: KeyboardEvent) => {
      if (!isShortcutKey(e) || isAnyLayerOpen()) {
        return;
      }
      const key = shortcutKey(e);
      if (key === '?') {
        e.preventDefault();
        setShowKeybindingsHelp(true);
      } else if (key === 'n') {
        e.preventDefault();
        navigate('/create-session');
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [homeKeysPaused, navigate]);

  const deleteSession = (id: string, displayName: string) => {
    setConfirmDialog({
      message: `Delete adventure "${displayName}"?`,
      onConfirm: async () => {
        await apiFetch(`/session/${id}`, { method: 'DELETE' });
        loadSessions();
        loadLimits();
        setConfirmDialog(null);
      }
    });
  };

  const onboardingSessionId = readStorage('onboarding_session_id');
  const showGettingStarted = !onboardingSessionId || !activeSessions.some(s => s.id === onboardingSessionId);
  const wizardVisible = firstRunWizard.shouldShow || replayFirstRunWizard;
  const showHomeTutorial = homeTutorialQueued && !wizardVisible && !instantStartLoading && !editSession && !viewingChar && !fullscreenCharAvatar && !confirmDialog;

  return (
    <div className="h-[100dvh] bg-slate-950 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-slate-900 via-slate-950 to-slate-950 text-white flex flex-col overflow-hidden">
      {(firstRunWizard.shouldShow || replayFirstRunWizard) && (
        <FirstRunWizard
          onComplete={sessionId => {
            if (firstRunWizard.shouldShow) {
              queueHomeTutorial(Boolean(sessionId));
            }
            firstRunWizard.complete();
            if (sessionId) {
              navigate(`/session/${sessionId}`);
            }
            setReplayFirstRunWizard(false);
          }}
          onSkip={() => {
            if (firstRunWizard.shouldShow) {
              queueHomeTutorial();
            }
            firstRunWizard.skip();
            setReplayFirstRunWizard(false);
          }}
        />
      )}
      {showHomeTutorial && (
        <HomeTutorial
          showGettingStarted={showGettingStarted}
          hasSessions={activeSessions.length > 0}
          canInvite={canInvite}
          onFinish={finishHomeTutorial}
        />
      )}
      {instantStartLoading && <InstantStartLoader />}
      {viewingChar && (
        <CharacterPopup
          showProgress={viewingChar.showProgress}
          character={{
            ...viewingChar,
            quirk: viewingChar.quirk ?? '',
            status: 'active',
            stats: { might: 0, magic: 0, mischief: 0 },
            inventory: [],
          }}
          shareSessionId={viewingChar.sessionId}
          onClose={() => setViewingChar(null)}
          onAvatarClick={(url) => {
            setViewingChar(null);
            setFullscreenCharAvatar(url);
          }}
        />
      )}
      {showKeybindingsHelp && (
        <KeybindingsHelp sections={HOME_SHORTCUTS} onClose={() => setShowKeybindingsHelp(false)} />
      )}
      {fullscreenCharAvatar && (
        <FullscreenImage url={fullscreenCharAvatar} onClose={() => setFullscreenCharAvatar(null)} />
      )}
      {confirmDialog && (
        <ConfirmDialog
          message={confirmDialog.message}
          confirmLabel="Delete"
          onConfirm={confirmDialog.onConfirm}
          onCancel={() => setConfirmDialog(null)}
        />
      )}

      {editSession && (
        <EditSessionModal
          sessionName={editSession.displayName}
          sessionId={editSession.id}
          initialDifficulty={editSession.difficulty}
          initialGameMode={editSession.gameMode}
          initialDmPrep={editSession.dmPrep}
          initialWorldDescription={editSession.worldDescription}
          readOnly={editSession.readOnly}
          canSaveTemplate={!user?.deviceSession}
          partySize={editSession.partySize}
          onSave={(difficulty, gameMode, dmPrep, worldDescription) => {
            setActiveSessions(prev => prev.map(s =>
              s.id === editSession.id ? { ...s, difficulty, gameMode, dmPrep: dmPrep || undefined, worldDescription: worldDescription || undefined } : s
            ));
            setEditSession(null);
            loadSessions();
          }}
          onCancel={() => setEditSession(null)}
        />
      )}

      <SiteHeader />

      {/* Single scrollable content area - no nested scroll boxes */}
      <div className="flex-1 overflow-y-auto min-h-0">
        <div className="flex flex-col gap-4 px-4 md:px-8 pt-4 pb-6 relative z-[10] w-full max-w-6xl mx-auto min-h-full">
          {canInvite && !inviteTipDone && !homeTutorialQueued && readStorage(HOME_TUTORIAL_KEY) && (
            <div className="flex flex-wrap items-center gap-3 px-4 py-3 bg-slate-900/80 border border-amber-700/40 rounded-2xl">
              <span aria-hidden className="text-xl">✉️</span>
              <p className="flex-1 min-w-[12rem] text-sm text-slate-300">
                <span className="font-black text-amber-400">New: invite your party.</span> Adventures are better together. Invite family or friends by email to join this realm.
              </p>
              <button
                onClick={() => {
                  dismissInviteTip();
                  openInviteDialog();
                }}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-400 rounded-xl text-xs font-black uppercase tracking-widest text-slate-950"
              >
                Invite
              </button>
              <button onClick={dismissInviteTip} className="px-3 py-2 rounded-xl text-xs font-black uppercase tracking-widest text-slate-500 hover:text-slate-300">
                Not now
              </button>
            </div>
          )}

          {/* New world / limit button */}
          {(() => {
            if (sessionLimit && sessionLimit.current >= sessionLimit.max) {
              return (
                <div className="px-8 py-5 bg-slate-800 border-2 border-slate-700 rounded-[32px] text-center">
                  <p className="text-slate-400 font-black uppercase italic tracking-tighter text-xl md:text-2xl">ADVENTURE LIMIT REACHED</p>
                  <p className="text-slate-500 text-sm mt-1">{sessionLimit.current} / {sessionLimit.max} adventures - delete one to start another</p>
                  <button onClick={() => navigate('/settings')} className="mt-2 text-xs font-black uppercase tracking-wider text-amber-500 hover:text-amber-400 cursor-pointer">Your Realm</button>
                </div>
              );
            }
            return (
              <div className="flex flex-col gap-3">
                {showGettingStarted ? (
                  <>
                    <button
                      data-tutorial="home-onboarding"
                      onClick={() => navigate('/get-me-rollin')}
                      className="w-full px-6 py-5 bg-amber-600 hover:bg-amber-500 rounded-[32px] shadow-[0_8px_0_rgb(146,64,14)] transition-all flex items-center gap-4"
                    >
                      <img
                        src={imgSrc('/images/icon_dice.webp')}
                        className="w-12 h-12 rounded-full object-cover flex-shrink-0"
                        alt=""
                      />
                      <div className="text-left">
                        <p className="text-xl font-black uppercase italic tracking-tighter leading-tight">GET ME ROLLIN'</p>
                        <p className="text-sm font-medium text-amber-200 normal-case tracking-normal not-italic">A guided adventure - perfect for first-timers</p>
                      </div>
                    </button>
                    <p className="text-center text-xs font-black uppercase tracking-widest text-slate-600">or, jump in yourself:</p>
                    <div className="flex flex-col sm:flex-row gap-3">
                      <button
                        data-tutorial="home-quick-start"
                        onClick={handleInstantStart}
                        disabled={instantStartLoading}
                        className="flex-1 px-4 py-3 bg-violet-900 hover:bg-violet-800 disabled:opacity-50 disabled:cursor-not-allowed border-2 border-violet-700 rounded-[28px] text-sm font-black uppercase italic tracking-tighter transition-colors text-violet-200 flex items-center justify-center gap-2"
                      >
                        <img src={imgSrc('/images/icon_scroll.webp')} className="w-7 h-7 rounded-full object-cover flex-shrink-0" alt="" />
                        Quick Start
                      </button>
                      <button
                        data-tutorial="home-build-own"
                        onClick={() => navigate('/create-session')}
                        className="flex-1 px-4 py-3 bg-slate-800 hover:bg-slate-700 border-2 border-slate-700 rounded-[28px] text-sm font-black uppercase italic tracking-tighter transition-colors text-slate-300 flex items-center justify-center gap-2"
                      >
                        <img src={imgSrc('/images/icon_might.webp')} className="w-7 h-7 rounded-full object-cover flex-shrink-0" alt="" />
                        Build Your Own{sessionLimit ? ` (${sessionLimit.current}/${sessionLimit.max})` : ''}
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    data-tutorial="home-build-own"
                    onClick={() => navigate('/create-session')}
                    className="px-6 py-3 md:py-6 bg-amber-600 hover:bg-amber-500 rounded-[32px] text-lg md:text-4xl font-black shadow-[0_8px_0_rgb(146,64,14)] md:shadow-[0_12px_0_rgb(146,64,14)] transition-all uppercase italic tracking-tighter w-full flex items-center justify-center gap-3"
                  >
                    <img
                      src={imgSrc('/images/icon_dice.webp')}
                      className="w-8 h-8 md:w-14 md:h-14 rounded-full object-cover flex-shrink-0"
                      alt=""
                    />
                    START A NEW ADVENTURE{sessionLimit ? ` (${sessionLimit.current}/${sessionLimit.max})` : ''}
                  </button>
                )}
                {!showGettingStarted && (
                  <button
                    data-tutorial="home-quick-start"
                    onClick={handleInstantStart}
                    disabled={instantStartLoading}
                    className="px-6 py-3 bg-violet-900 hover:bg-violet-800 disabled:opacity-50 disabled:cursor-not-allowed border-2 border-violet-700 rounded-[32px] text-base font-black uppercase italic tracking-tighter w-full transition-colors text-violet-200 flex items-center justify-center gap-2"
                  >
                    <img src={imgSrc('/images/icon_scroll.webp')} className="w-7 h-7 rounded-full object-cover flex-shrink-0" alt="" />
                    Quick Start: Roll the Bones
                  </button>
                )}
                {startError && (
                  <p role="alert" className="text-center text-sm text-rose-300">
                    {startError.message}
                    {startError.realmLink && (
                      <>
                        {' '}
                        <button onClick={() => navigate('/settings')} className="underline text-amber-500 hover:text-amber-400 cursor-pointer">Your Realm</button>
                      </>
                    )}
                  </p>
                )}
              </div>
            );
          })()}

          {/* Sessions list */}
          {activeSessions.length > 0 && (
            <div data-tutorial="home-active-realms" className="flex flex-col gap-2">
              <h3 className="text-xl md:text-4xl font-black uppercase tracking-tighter text-white italic">Active Adventures</h3>
              {activeSessions.map((sess, i) => (
                <WorldCard
                  key={sess.id}
                  enterRef={el => {
                    cardRefs.current[i] = el;
                  }}
                  session={sess}
                  onEnter={() => navigate(getSessionEntryPath(sess))}
                  onDelete={user?.deviceSession ? undefined : () => deleteSession(sess.id, sess.displayName)}
                  onEdit={() => setEditSession({ id: sess.id, displayName: sess.displayName, difficulty: sess.difficulty, gameMode: sess.gameMode, dmPrep: sess.dmPrep, worldDescription: sess.worldDescription, readOnly: sess.gameOver, partySize: sess.party.length })}
                  onAssemble={() => navigate(`/session/${sess.id}/assembly`)}
                  onCarMode={() => navigate(getCarModePath(sess.id))}
                  onRecap={() => navigate(getRecapPath(sess.id))}
                  onCharacterClick={hero => setViewingChar({ ...hero, sessionId: sess.id })}
                />
              ))}
            </div>
          )}

          {/* Spacer pushes bottom buttons down on tall screens */}
          <div className="flex-1" />

          <button
            onClick={() => navigate('/templates')}
            className="w-full px-6 py-3 bg-slate-900 hover:bg-slate-800 rounded-[24px] text-sm font-black uppercase italic tracking-tighter text-slate-300 transition-colors border-2 border-slate-800"
          >
            📜 Campaign Templates
          </button>
          <div className="flex gap-4">
            <button
              data-tutorial="home-how-to-play"
              onClick={() => navigate('/how-to-play')}
              className="flex-1 px-8 py-4 bg-slate-800 hover:bg-slate-700 rounded-[24px] text-base font-black uppercase italic tracking-tighter transition-colors border-2 border-slate-700"
            >
              📖 How to Play
            </button>
            <button
              data-tutorial="home-settings"
              onClick={() => navigate('/settings')}
              className="flex-1 px-8 py-4 bg-slate-800 hover:bg-slate-700 rounded-[24px] text-base font-black uppercase italic tracking-tighter transition-colors border-2 border-slate-700"
            >
              ⚙ Settings
            </button>
          </div>
        </div>
      </div>

      <DmFooter />
    </div>
  );
};
