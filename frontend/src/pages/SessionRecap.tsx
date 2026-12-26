import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, useSearchParams, Link } from 'react-router-dom';
import type { TurnResult, Session, Character, EncounterState } from '../types';
import { apiFetch, imgSrc } from '../lib/api';
import { FullscreenImage } from '../components/FullscreenImage';
import { DmFooter } from '../components/DmFooter';
import { SiteHeader } from '../components/SiteHeader';
import { useTtsSettings } from '../tts/useTtsSettings';
import { narrationTtsService } from '../tts/narrationTtsService';
import { NarrationTtsButton } from '../components/NarrationTtsButton';
import { D20 } from '../components/game/D20';
import { StatImg } from '../components/game/StatIcon';
import { RollBreakdown } from '../components/game/RollBreakdown';
import { audioManager } from '../audio/audioManager';
import { SceneBackground } from '../components/game/SceneBackground';
import { STAT_COLORS } from '../lib/statColors';
import { PageLoader } from '../components/PageLoader';
import { KeybindingsHelp, type Keybinding, type KeybindingSection } from '../components/KeybindingsHelp';
import { isInteractiveTarget, isShortcutKey, shortcutKey } from '../lib/keyboard';
import { useCapabilities } from '../hooks/useCapabilities';
import { buildEncounterLookup } from '../lib/encounters';
import { OriginView } from '../components/OriginView';
import { ShareStoryPanel } from '../components/ShareStoryPanel';
import { isAdventureCompleted } from '../session/adventureActions';

type Mode = 'choose' | 'tldr' | 'movie' | 'origin';

const MOVIE_INTERVAL_MS = 5000;

// ── TLDR ────────────────────────────────────────────────────────────────────

const TldrView = ({ sessionId, onEnter, hasTts }: { sessionId: string; onEnter: () => void; hasTts: boolean }) => {
  const [summary, setSummary] = useState<string | null>(null);
  const { settings: ttsSettings } = useTtsSettings();

  useEffect(() => {
    apiFetch(`/session/${sessionId}/summary`)
      .then(r => r.json())
      .then(d => setSummary(d.summary));
  }, [sessionId]);

  // Enter does what the Enter Adventure button does, once the summary (and so the button) is shown.
  useEffect(() => {
    if (!summary) {
      return;
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && isShortcutKey(e) && !isInteractiveTarget(e.target)) {
        e.preventDefault();
        onEnter();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [summary, onEnter]);

  useEffect(() => {
    if (!summary || !narrationTtsService.isNarrationAvailable(ttsSettings, hasTts, true)) {
      return;
    }
    narrationTtsService.speakNarration({
      text: summary,
      settings: ttsSettings,
      hasTts,
      turnId: `summary:${sessionId}`,
      mainNarration: true,
    });
    return () => {
      narrationTtsService.stopNarration();
    };
  }, [summary, ttsSettings, hasTts, sessionId]);

  return (
    <div className="flex-1 flex flex-col items-center gap-8 w-full max-w-4xl mx-auto px-4 md:px-8 pt-6 pb-24 animate-in fade-in duration-500 relative z-[10]">
      <h2 className="text-3xl font-display font-black text-amber-500 uppercase tracking-widest">The Story So Far</h2>
      {summary ? (
        <>
          <p className="font-narrative text-2xl text-slate-200 leading-relaxed italic text-center">{summary}</p>
          <NarrationTtsButton text={summary} ttsSettings={ttsSettings} hasTts={hasTts} turnId={`summary:${sessionId}`} className="justify-center" />
          <button onClick={onEnter} className="px-12 py-5 bg-amber-600 hover:bg-amber-500 rounded-[28px] font-black uppercase italic tracking-tighter text-2xl shadow-[0_8px_0_rgb(146,64,14)] transition-all animate-in fade-in duration-500">
            Enter Adventure
          </button>
        </>
      ) : (
        <p className="text-amber-500 animate-pulse font-black uppercase tracking-widest">Consulting the chronicles...</p>
      )}
    </div>
  );
};

// ── MOVIE ───────────────────────────────────────────────────────────────────

type MovieSlide =
  | { kind: 'turn'; turn: TurnResult; turnIndex: number; encounter: EncounterState | null }
  | { kind: 'encounter'; enc: EncounterState; afterTurnIndex: number | null };

const ENCOUNTER_OUTCOME: Record<string, { label: string; color: string }> = {
  defeated:    { label: 'Victory',    color: 'text-amber-400' },
  fled:        { label: 'Fled',       color: 'text-sky-400'   },
  surrendered: { label: 'Surrender',  color: 'text-violet-400'},
  resolved:    { label: 'Resolved',   color: 'text-emerald-400'},
};

const EncounterSlidePanel = ({ enc }: { enc: EncounterState }) => {
  const outcome = ENCOUNTER_OUTCOME[enc.status] ?? ENCOUNTER_OUTCOME.resolved;
  return (
    <div className="flex flex-col gap-4">
      <div className="p-4 bg-slate-900/60 rounded-2xl border border-slate-800 flex flex-col gap-3">
        <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Battle</div>
        <div className="text-xl font-black text-slate-100">{enc.name}</div>
        {enc.objective && (
          <p className="text-sm text-slate-400 italic">{enc.objective}</p>
        )}
        <div className={`text-lg font-black uppercase tracking-widest ${outcome.color}`}>{outcome.label}</div>
      </div>
      {enc.enemies.length > 0 && (
        <div className="p-4 bg-slate-900/60 rounded-2xl border border-slate-800 flex flex-col gap-2">
          <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Enemies</div>
          {enc.enemies.map(enemy => (
            <div key={enemy.id} className={`flex items-center gap-2 text-sm font-black ${enemy.status === 'defeated' ? 'text-slate-600 line-through' : 'text-slate-300'}`}>
              <span className="w-1.5 h-1.5 rounded-full bg-current flex-shrink-0" />
              {enemy.name}
              <span className="text-[10px] font-normal normal-case text-slate-600">{enemy.role}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

const buildMovieSlides = (history: TurnResult[], encounters: EncounterState[]): MovieSlide[] => {
  const lookup = buildEncounterLookup(null, encounters);
  const lastTurnByEncounter = new Map<string, number>();
  history.forEach((turn, index) => {
    if (turn.encounterId && lookup.has(turn.encounterId)) {
      lastTurnByEncounter.set(turn.encounterId, index);
    }
  });

  const emittedEncounters = new Set<string>();
  const slides: MovieSlide[] = [];
  history.forEach((turn, index) => {
    const encounter = turn.encounterId ? lookup.get(turn.encounterId) ?? null : null;
    slides.push({ kind: 'turn', turn, turnIndex: index, encounter });
    if (encounter && lastTurnByEncounter.get(encounter.id) === index) {
      slides.push({ kind: 'encounter', enc: encounter, afterTurnIndex: index });
      emittedEncounters.add(encounter.id);
    }
  });

  for (const encounter of encounters) {
    if (!emittedEncounters.has(encounter.id)) {
      slides.push({ kind: 'encounter', enc: encounter, afterTurnIndex: null });
    }
  }

  return slides;
};

const MovieView = ({ history, encounters, party, previewImageUrl, onEnter, hasTts }: { history: TurnResult[]; encounters: EncounterState[]; party: Character[]; previewImageUrl: string | null; onEnter: () => void; hasTts: boolean }) => {
  const slides = buildMovieSlides(history, encounters);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [fullscreenUrl, setFullscreenUrl] = useState<string | null>(null);
  const { settings: ttsSettings } = useTtsSettings();
  const slide = slides[idx];
  const isLast = idx === slides.length - 1;
  const turn = slide.kind === 'turn' ? slide.turn : null;
  const enc = slide.kind === 'encounter' ? slide.enc : null;
  const turnEncounter = slide.kind === 'turn' ? slide.encounter : null;
  const actor = turn?.characterId ? party.find(c => c.id === turn.characterId) : null;
  const roll = turn?.lastAction?.actionResult;
  const hasRoll = roll && roll.statUsed !== 'none';

  // Keyboard nav: space = play/pause, arrows = prev/next
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (!isShortcutKey(e)) {
        return;
      }
      const key = shortcutKey(e);
      if (key === ' ') {
        e.preventDefault();
        setPlaying(p => !p);
      } else if (key === 'ArrowLeft' || key === 'h') {
        e.preventDefault();
        setIdx(i => Math.max(0, i - 1));
        setPlaying(false);
      } else if (key === 'ArrowRight' || key === 'l') {
        e.preventDefault();
        setIdx(i => Math.min(slides.length - 1, i + 1));
        setPlaying(false);
      } else if (key === 'Enter' && isLast && !isInteractiveTarget(e.target)) {
        // The last scene shows Enter Adventure; Enter does the same.
        e.preventDefault();
        onEnter();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [slides.length, isLast, onEnter]);

  // Speak narration on slide change, then advance after speech + pause gap
  useEffect(() => {
    if (!turn) {
      return;
    }
    let cancelled = false;
    let advanceTimer: ReturnType<typeof setTimeout> | null = null;

    const run = async () => {
      if (playing && narrationTtsService.isNarrationAvailable(ttsSettings, hasTts, true)) {
        await narrationTtsService.speakNarration({
          text: turn.narration,
          settings: ttsSettings,
          hasTts,
          turnId: turn.id,
          mainNarration: true,
        });
      }
      if (cancelled || !playing || isLast) {
        return;
      }
      await new Promise<void>(resolve => {
        advanceTimer = setTimeout(resolve, MOVIE_INTERVAL_MS);
      });
      if (!cancelled) {
        setIdx(i => i + 1);
      }
    };

    run();

    return () => {
      cancelled = true;
      if (advanceTimer !== null) {
        clearTimeout(advanceTimer);
      }
      narrationTtsService.stopNarration();
    };
  }, [idx, playing, isLast, ttsSettings, turn?.id, turn?.narration, hasTts, turn]);

  useEffect(() => {
    if (!enc || !playing || isLast) {
      return;
    }
    const timer = setTimeout(() => {
      setIdx(i => i + 1);
    }, MOVIE_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [enc, playing, isLast]);

  const imageUrl = turn?.imageUrl ? imgSrc(turn.imageUrl) : null;
  const defaultImageUrl = previewImageUrl ?? imgSrc('/images/default_scene.webp');

  return (
    <div className="flex-1 flex flex-col md:flex-row min-h-0 w-full animate-in fade-in duration-500 relative z-[10]">
      {fullscreenUrl && <FullscreenImage url={fullscreenUrl} onClose={() => setFullscreenUrl(null)} />}

      {/* Left: full-bleed cinematic scene */}
      <div
        key={idx}
        className="relative flex-1 min-h-[38dvh] md:min-h-0 min-w-0 animate-in fade-in zoom-in-95 duration-700 overflow-hidden cursor-zoom-in"
        onClick={() => {
          setFullscreenUrl(imageUrl ?? defaultImageUrl); setPlaying(false);
        }}
      >
        <SceneBackground imageUrl={imageUrl} defaultImageUrl={defaultImageUrl} />

        {/* Narration card (turn slides) - centered vertically on desktop */}
        {turn && (
          <div
            className="absolute inset-0 hidden md:flex items-center justify-center p-6 z-10"
            onClick={e => e.stopPropagation()}
          >
            <div
              key={`n-${idx}`}
              className="backdrop-blur-md bg-slate-950/70 rounded-[24px] p-6 md:p-8 w-full max-w-2xl animate-in fade-in slide-in-from-bottom-4 duration-700 delay-300"
            >
              <p className="font-narrative text-slate-100 italic leading-relaxed text-xl md:text-2xl lg:text-3xl">
                {turn.narration}
              </p>
              <div className="mt-4">
                <NarrationTtsButton text={turn.narration} ttsSettings={ttsSettings} hasTts={hasTts} turnId={turn.id} />
              </div>
            </div>
          </div>
        )}

        {/* Encounter overlay - centered on desktop */}
        {enc && (
          <div
            className="absolute inset-0 hidden md:flex items-center justify-center p-6 z-10"
            onClick={e => e.stopPropagation()}
          >
            <div
              key={`enc-${idx}`}
              className="backdrop-blur-md bg-slate-950/80 rounded-[24px] p-6 md:p-8 w-full max-w-2xl animate-in fade-in slide-in-from-bottom-4 duration-700 delay-300"
            >
              <div className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-2">Battle Debrief</div>
              <p className="font-display font-black text-2xl md:text-3xl text-amber-400 mb-3">{enc.name}</p>
              <div className={`text-xl font-black uppercase tracking-widest ${(ENCOUNTER_OUTCOME[enc.status] ?? ENCOUNTER_OUTCOME.resolved).color}`}>
                {(ENCOUNTER_OUTCOME[enc.status] ?? ENCOUNTER_OUTCOME.resolved).label}
              </div>
            </div>
          </div>
        )}

        {/* Progress bar overlay - centered at bottom of scene */}
        <div
          className="absolute bottom-0 left-0 right-0 pb-4 z-20 flex justify-center"
          onClick={e => e.stopPropagation()}
        >
          <div className="flex gap-1 flex-wrap justify-center px-6 max-w-xl">
            {slides.map((s, i) => (
              <button
                key={i}
                onClick={() => {
                  setIdx(i); setPlaying(false);
                }}
                className={`h-1.5 rounded-full transition-all ${i === idx ? 'bg-amber-500 w-6' : i < idx ? 'bg-slate-500/70 w-1.5' : 'bg-slate-700/70 w-1.5'} ${s.kind === 'encounter' ? 'bg-rose-900/70' : ''}`}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Details panel */}
      <div
        key={`info-${idx}`}
        className="w-full md:w-[28rem] xl:w-[32rem] md:flex-shrink-0 flex flex-col gap-3 p-4 md:p-5 bg-slate-950/90 md:bg-slate-950/80 border-t md:border-t-0 md:border-l border-slate-800 overflow-y-auto max-h-[52dvh] md:max-h-none animate-in fade-in md:slide-in-from-right-4 duration-500"
        onClick={e => e.stopPropagation()}
      >
        {turn && (
          <>
            <div className="md:hidden rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <p className="font-narrative text-slate-100 italic leading-relaxed text-lg">
                {turn.narration}
              </p>
              <div className="mt-3">
                <NarrationTtsButton text={turn.narration} ttsSettings={ttsSettings} hasTts={hasTts} turnId={turn.id} />
              </div>
            </div>

            {actor && (
              <div className="flex items-center gap-3 p-4 bg-slate-900/60 rounded-2xl border border-slate-800">
                <img src={imgSrc(actor.avatarUrl)} className="w-16 h-16 rounded-full object-cover border-2 border-slate-600 flex-shrink-0" alt={actor.name} />
                <div className="min-w-0">
                  <div className="font-black text-base uppercase tracking-wide text-slate-200 truncate">{actor.name}</div>
                  <div className="text-xs text-slate-500 uppercase tracking-wide">{actor.class}</div>
                </div>
              </div>
            )}

            {turnEncounter && (
              <div className="p-3 bg-rose-950/20 rounded-2xl border border-rose-900/40">
                <div className="text-[10px] font-black uppercase tracking-widest text-rose-400">Battle Thread</div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <span className="text-sm font-black text-slate-200 truncate">{turnEncounter.name}</span>
                  <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">Round {turnEncounter.round}</span>
                </div>
              </div>
            )}

            {turn.lastAction && (() => {
              const statUsed = turn.lastAction.actionResult.statUsed;
              const statColors = STAT_COLORS[statUsed] ?? STAT_COLORS.none;
              return (
                <div className={`p-4 rounded-2xl border-2 ${statColors}`}>
                  <div className="text-base font-black uppercase tracking-widest text-amber-400 mb-2">Chosen Action</div>
                  {statUsed !== 'none' && (
                    <div className="flex items-center gap-3 mb-3">
                      <StatImg stat={statUsed} size="16" rounded />
                      <span className="text-xl font-black uppercase tracking-widest">
                        {statUsed}
                      </span>
                    </div>
                  )}
                  <p className="font-narrative italic text-slate-100 text-xl leading-snug">
                    "{turn.lastAction.actionAttempt}"
                  </p>
                </div>
              );
            })()}

            {hasRoll && roll && (
              <div className="p-4 bg-slate-900/60 rounded-2xl border border-slate-800 flex flex-col items-center gap-3">
                <D20 roll={roll.roll} success={roll.success} size={72} />
                <span className={`text-sm font-black uppercase tracking-widest ${roll.success ? 'text-amber-500' : 'text-rose-400'}`}>
                  {roll.success ? 'Success' : 'Failed'}
                </span>
                <RollBreakdown
                  roll={roll.roll}
                  statBonus={roll.statBonus}
                  itemBonus={roll.itemBonus}
                  helperBonus={roll.helperBonus}
                  helperCharacterName={roll.helperCharacterName}
                  choiceItemBonus={roll.choiceItemBonus}
                  choiceItemName={roll.choiceItemName}
                  characterBonus={roll.characterBonus}
                  characterBonusLabel={roll.characterBonusLabel}
                  buffBonus={roll.buffBonus}
                  buffBonusLabel={roll.buffBonusLabel}
                  success={roll.success}
                  difficultyTarget={roll.difficultyTarget}
                  className="text-xl"
                  iconSize="10"
                />
              </div>
            )}
          </>
        )}

        {enc && <EncounterSlidePanel enc={enc} />}

        {/* Nav controls pinned at bottom */}
        <div className="mt-auto flex flex-col gap-3 pt-2">
          <div className="text-center text-[9px] font-black uppercase tracking-widest text-slate-700">
            {slide.kind === 'encounter'
              ? (slide.afterTurnIndex == null ? `Battle debrief / ${slides.length}` : `Battle after turn ${slide.afterTurnIndex + 1} / ${slides.length}`)
              : `Turn ${slide.turnIndex + 1} / ${slides.length}`}
          </div>
          <div className="flex items-center gap-2 justify-center">
            <button
              onClick={() => {
                setIdx(i => Math.max(0, i - 1));
                setPlaying(false);
              }}
              disabled={idx === 0}
              className="px-5 py-3 bg-slate-800 hover:bg-slate-700 rounded-xl font-black text-base disabled:opacity-30 transition-colors flex flex-col items-center leading-none gap-0.5"
            >
              <span>←</span>
              <span className="text-[8px] text-slate-500 font-normal normal-case tracking-normal">arrow</span>
            </button>
            <button
              onClick={() => setPlaying(p => !p)}
              className="px-6 py-3 bg-slate-800 hover:bg-slate-700 rounded-xl font-black text-base flex flex-col items-center leading-none gap-0.5 transition-colors"
            >
              <span>{playing ? 'Pause' : 'Play'}</span>
              <span className="text-[8px] text-slate-500 font-normal normal-case tracking-normal">space</span>
            </button>
            <button
              onClick={() => {
                setIdx(i => Math.min(slides.length - 1, i + 1));
                setPlaying(false);
              }}
              disabled={isLast}
              className="px-5 py-3 bg-slate-800 hover:bg-slate-700 rounded-xl font-black text-base disabled:opacity-30 transition-colors flex flex-col items-center leading-none gap-0.5"
            >
              <span>→</span>
              <span className="text-[8px] text-slate-500 font-normal normal-case tracking-normal">arrow</span>
            </button>
          </div>
          {isLast && (
            <button onClick={onEnter} className="w-full py-3 bg-amber-600 hover:bg-amber-500 rounded-xl font-black uppercase italic tracking-tighter text-base shadow-[0_4px_0_rgb(146,64,14)] transition-all">
              Enter Adventure →
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

// The keys each recap view handles, for the ? overlay. Keep in step with the handlers above and in SessionRecap.
// canGoBack: the recap choices exist (an adventure with no turns opens straight on its origin story).
const recapShortcuts = (mode: Mode, session: Session, canGoBack: boolean): KeybindingSection[] => {
  const bindings: Keybinding[] = [];
  if (mode === 'movie') {
    bindings.push(
      { key: 'Space', action: 'Play / Pause' },
      { key: '← → / h l', action: 'Previous / Next scene' },
      { key: 'Enter', action: 'Enter the adventure (last scene)' },
    );
  } else if (mode === 'tldr') {
    bindings.push({ key: 'Enter', action: 'Enter the adventure' });
  } else if (mode === 'origin') {
    bindings.push({ key: 'Enter', action: session.gameOver ? 'View the Chronicle' : 'Begin the adventure' });
  } else if (mode === 'choose') {
    bindings.push(
      { key: '1', action: 'TLDR summary' },
      { key: '2', action: 'Movie mode' },
    );
    if (!session.gameOver) {
      bindings.push({ key: '3', action: 'Skip the recap and enter the adventure' });
    } else if (session.originStory) {
      bindings.push({ key: '3', action: 'Origin story' });
    }
  }
  if (mode !== 'choose' && canGoBack) {
    bindings.push({ key: 'Esc', action: 'Back to the recap choices' });
  }
  bindings.push({ key: '?', action: 'Show / hide this help' });
  return [{ bindings }];
};

// ── PAGE ─────────────────────────────────────────────────────────────────────

export const SessionRecap = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const view = params.get('view');
  const direct = view === 'movie' || view === 'tldr';
  const [mode, setMode] = useState<Mode>(direct ? view : 'choose');
  const [session, setSession] = useState<Session | null>(null);
  const [history, setHistory] = useState<TurnResult[]>([]);
  const [fullscreenUrl, setFullscreenUrl] = useState<string | null>(null);
  const [showKeybindingsHelp, setShowKeybindingsHelp] = useState(false);
  const { capabilities } = useCapabilities();

  const enter = useCallback(() => {
    if (direct) {
      navigate(`/session/${id}`, { state: { caughtUp: true } });
    } else {
      navigate(`/session/${id}`);
    }
  }, [direct, id, navigate]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!isShortcutKey(e)) {
        return;
      }
      if (e.key === '?') {
        setShowKeybindingsHelp(h => !h);
        return;
      }
      if (mode !== 'choose') {
        if (e.key === 'Escape' && history.length > 0) {
          e.preventDefault();
          setMode('choose');
        } else if (e.key === 'Enter' && mode === 'origin' && !isInteractiveTarget(e.target)) {
          // Every origin screen on the recap has a button that enters: Begin Adventure, Skip or View Chronicle.
          e.preventDefault();
          enter();
        }
        return;
      }
      if (e.key === '1') {
        setMode('tldr');
      } else if (e.key === '2') {
        setMode('movie');
      } else if (e.key === '3' && !session?.gameOver) {
        enter();
      } else if (e.key === '3' && session?.gameOver && session.originStory) {
        setMode('origin');
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [mode, enter, session, history.length]);

  const toggleSavingsMode = async () => {
    if (!session) {
      return;
    }
    const enabled = !session.savingsMode;
    await apiFetch(`/session/${session.id}/savings-mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    });
    setSession({ ...session, savingsMode: enabled });
  };

  useEffect(() => {
    if (!id) {
      return;
    }
    Promise.all([
      apiFetch(`/session/${id}`).then(r => r.json()),
      apiFetch(`/session/${id}/history`).then(r => r.json()),
    ]).then(([s, h]) => {
      setSession(s);
      setHistory(h);
      if (!h.length) {
        setMode('origin');
      }
    });
  }, [id, enter]);

  useEffect(() => {
    if (session && history.length > 0) {
      audioManager.startAmbientMusic();
    }
  }, [session, history.length]);

  if (!session) {
    return <PageLoader />;
  }

  const previewImageUrl = session.previewImageUrl ? imgSrc(session.previewImageUrl) : null;
  const chooserPreviewUrl = previewImageUrl ?? imgSrc('/images/default_scene.webp');

  return (
    <div className="h-screen bg-slate-950 text-white flex flex-col overflow-hidden">
      {fullscreenUrl && <FullscreenImage url={fullscreenUrl} onClose={() => setFullscreenUrl(null)} />}
      <SiteHeader />

      {/* Persistent top bar with session name + controls */}
      <div className="flex items-center justify-between px-4 md:px-8 py-3 border-b border-slate-800 flex-shrink-0 relative z-[10]">
        <h1 className="text-lg md:text-2xl font-display font-black text-amber-500 italic tracking-tight truncate">{session.displayName}</h1>
        <div className="flex items-center gap-2 flex-shrink-0">
          <button
            onClick={toggleSavingsMode}
            className={`px-3 py-1.5 rounded-xl border font-black text-xs tracking-widest uppercase transition-all cursor-pointer ${session.savingsMode ? 'border-amber-500 text-amber-400 bg-amber-500/10' : 'border-slate-700 text-slate-500 hover:border-slate-500 hover:text-slate-400'}`}
          >
            {session.savingsMode ? '🪙 Saving' : '🖼 Images'}
          </button>
          {!session.gameOver && (
            <button
              onClick={enter}
              className="px-4 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 font-black uppercase text-xs tracking-widest transition-all shadow-[0_3px_0_rgb(146,64,14)]"
            >
              Enter Adventure →
            </button>
          )}
          <Link
            to="/"
            onClick={() => audioManager.stopMusic()}
            className="px-3 py-1.5 rounded-xl border border-slate-700 text-slate-400 hover:text-white hover:border-slate-500 uppercase font-black text-xs tracking-widest transition-all"
          >
            Exit
          </Link>
        </div>
      </div>

      {/* Mode chooser or content */}
      <div className="flex-1 flex flex-col min-h-0 relative">
        {mode === 'choose' && (
          <div className="flex-1 flex items-center justify-center animate-in fade-in zoom-in duration-500 relative z-[10] px-4 py-8">
            <div
              className="relative w-full max-w-5xl min-h-[26rem] flex flex-col items-center justify-center gap-6 overflow-hidden rounded-[32px] border border-slate-800 bg-slate-950/80 px-4 py-10 cursor-zoom-in"
              onClick={() => setFullscreenUrl(chooserPreviewUrl)}
            >
              <img
                src={chooserPreviewUrl}
                alt=""
                className="absolute inset-0 w-full h-full object-cover animate-ken-burns opacity-45"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/65 to-slate-950/20" />
              <p className="relative text-lg md:text-2xl font-black uppercase tracking-widest text-amber-400 text-center">How would you like to catch up?</p>
              <div className="relative flex gap-4 md:gap-6 flex-wrap justify-center">
                <button onClick={e => {
                  e.stopPropagation(); setMode('tldr');
                }} className="relative flex flex-col items-center gap-3 p-6 md:p-8 bg-slate-900/90 hover:bg-slate-800 rounded-[32px] border border-slate-700 hover:border-amber-500/50 transition-all w-36 md:w-44">
                  <span className="absolute top-2 right-3 text-[9px] font-black text-slate-600 tracking-widest">[1]</span>
                  <img src={imgSrc('/images/icon_scroll.webp')} alt="scroll" className="w-12 h-12 object-contain mix-blend-screen" />
                  <span className="font-black uppercase tracking-widest text-sm">TLDR</span>
                  <span className="text-xs text-slate-500 text-center">AI summary of the adventure</span>
                </button>
                <button onClick={e => {
                  e.stopPropagation(); setMode('movie');
                }} className="relative flex flex-col items-center gap-3 p-6 md:p-8 bg-slate-900/90 hover:bg-slate-800 rounded-[32px] border border-slate-700 hover:border-amber-500/50 transition-all w-36 md:w-44">
                  <span className="absolute top-2 right-3 text-[9px] font-black text-slate-600 tracking-widest">[2]</span>
                  <span className="text-4xl">🎬</span>
                  <span className="font-black uppercase tracking-widest text-sm">Movie</span>
                  <span className="text-xs text-slate-500 text-center">Relive each turn with scenes</span>
                </button>
                {session.gameOver && session.originStory && (
                  <button onClick={e => {
                    e.stopPropagation(); setMode('origin');
                  }} className="relative flex flex-col items-center gap-3 p-6 md:p-8 bg-slate-900/90 hover:bg-slate-800 rounded-[32px] border border-slate-700 hover:border-amber-500/50 transition-all w-36 md:w-44">
                    <span className="absolute top-2 right-3 text-[9px] font-black text-slate-600 tracking-widest">[3]</span>
                    <span className="text-4xl">📖</span>
                    <span className="font-black uppercase tracking-widest text-sm">Origin</span>
                    <span className="text-xs text-slate-500 text-center">How the legend began</span>
                  </button>
                )}
              </div>
              {!session.gameOver && (
                <button onClick={e => {
                  e.stopPropagation(); enter();
                }} className="relative text-slate-500 hover:text-slate-300 font-black uppercase text-xs tracking-widest transition-colors">
                  <span className="absolute -top-1 -right-5 text-[9px] font-black text-slate-700 tracking-widest">[3]</span>
                  Skip - Jump straight in
                </button>
              )}
              <ShareStoryPanel sessionId={session.id} live={!isAdventureCompleted(session)} className="relative" />
            </div>
          </div>
        )}

        {mode === 'origin' && <OriginView sessionId={id!} session={session} onEnter={enter} hasTts={capabilities.hasTts} />}
        {mode === 'tldr' && <TldrView sessionId={id!} onEnter={enter} hasTts={capabilities.hasTts} />}
        {mode === 'movie' && history.length > 0 && <MovieView history={history} encounters={[...(session.pastEncounters ?? []), ...(session.encounterState ? [session.encounterState] : [])]} party={session.party} previewImageUrl={previewImageUrl} onEnter={enter} hasTts={capabilities.hasTts} />}
      </div>

      <DmFooter />
      {showKeybindingsHelp && (
        <KeybindingsHelp
          onClose={() => setShowKeybindingsHelp(false)}
          sections={recapShortcuts(mode, session, history.length > 0)}
        />
      )}
    </div>
  );
};
