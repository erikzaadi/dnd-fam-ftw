import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import type { Character, Session } from '../types';
import { apiFetch, imgSrc } from '../lib/api';
import { RANDOM_NAMES, RANDOM_CLASSES, RANDOM_SPECIES, RANDOM_QUIRKS, pickRandom } from '@dnd-fam-ftw/shared';
import { CharacterPopup } from '../components/CharacterPopup';
import { CharacterForm } from '../components/CharacterForm';
import type { CharacterPresetId } from '../data/characterPresets';
import { CharacterImportModal } from '../components/CharacterImportModal';
import { SetupTutorialOverlay } from '../components/SetupTutorialOverlay';
import { FullscreenImage } from '../components/FullscreenImage';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DmFooter } from '../components/DmFooter';
import { SiteHeader } from '../components/SiteHeader';
import { useSessionEvents } from '../hooks/useSessionEvents';
import { CHARACTER_ASSEMBLY_TUTORIAL_KEY, type SetupTutorialStep, useSetupTutorial } from '../hooks/useSetupTutorial';
import { Tooltip } from '../components/Tooltip';
import { AiHeroBadge } from '../components/HeroPlayerPicker';
import { AI_ROLE_LABELS, changeHeroPlayer, heroPlayerValue, heroSaveError } from '../lib/heroPlayer';

const buildAssemblyTutorialSteps = (hasImportableCharacters: boolean): SetupTutorialStep[] => [
  {
    id: 'party-overview',
    selector: '[data-tutorial="party-overview"]',
    title: 'Build the party',
    body: 'This is where the heroes for this adventure come together. Add at least one hero, and bring more friends for a stronger party.',
    placement: 'bottom',
  },
  {
    id: 'create-hero',
    selector: '[data-tutorial="create-hero"]',
    title: 'Create a hero',
    body: 'Start a new hero here. The next panel will show quick fantasy roles and manual editing.',
    placement: 'top',
  },
  {
    id: 'preset-chooser',
    selector: '[data-tutorial="preset-chooser"]',
    title: 'Quick hero types',
    body: 'Pick a quick role to fill class, species, quirk, and stats. Manual keeps your custom fields alone.',
    placement: 'bottom',
  },
  {
    id: 'character-form',
    selector: '[data-tutorial="character-form"]',
    title: 'Editable details',
    body: 'The form lets you change name, species, class, quirk, and stats. Presets are only shortcuts.',
    placement: 'top',
  },
  ...(hasImportableCharacters ? [{
    id: 'import-existing',
    selector: '[data-tutorial="import-hero"]',
    title: 'Bring back a hero',
    body: 'Import from past adventures to carry a familiar hero forward with a short history summary.',
    placement: 'top' as const,
  }] : []),
  {
    id: 'image-toggle',
    selector: '[data-tutorial="image-toggle"]',
    title: 'Portrait mode',
    body: 'Images creates portraits and scene art. Saving mode is faster and skips generated images.',
    placement: 'left',
  },
  {
    id: 'start-adventure',
    selector: '[data-tutorial="start-adventure"]',
    title: 'Start the adventure',
    body: 'When your party is ready, begin the adventure and the DM will set the first scene.',
    placement: 'top',
  },
];

export const CharacterAssembly = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [session, setSession] = useState<Session | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  useSessionEvents({
    sessionId: id ?? '',
    onPartyUpdate: (updatedSession) => {
      if (updatedSession) {
        setSession(updatedSession);
      }
    },
    onNarrating: () => {},
    onTurnComplete: () => {},
    onTurnError: () => {},
    onImageReady: (event) => {
      if (event.target === 'character_avatar') {
        setSession(prev => prev ? {
          ...prev,
          party: prev.party.map(c => c.id === event.characterId ? { ...c, avatarUrl: event.imageUrl } : c),
        } : prev);
      }
    },
    onIntervention: () => {},
    onSanctuaryRecovery: () => {},
    onGameOver: () => {},
  });

  useEffect(() => {
    apiFetch(`/session/${id}`).then(res => res.json()).then(setSession);
  }, [id]);

  const startJourney = async (triggerPreviewRegen: () => void, setError: (message: string | null) => void) => {
    setIsStarting(true);
    setError(null);
    triggerPreviewRegen();
    const res = await apiFetch(`/session/${id}/start`, { method: 'POST' });
    setIsStarting(false);
    if (res.status === 429) {
      const data = await res.json();
      setError(data.message ?? 'The AI is busy, please try again.');
      return;
    }
    navigate(`/session/${id}`);
  };

  // Starting commits the opening turn and moves the turn counter past 1. An origin story
  // alone can exist before that (start still running or failed), so it does not count.
  const hasStarted = (session?.turn ?? 1) > 1;
  let mainButtonLabel = isStarting ? 'SUMMONING THE DM...' : 'BEGIN ADVENTURE';
  if (hasStarted) {
    mainButtonLabel = 'Back to the adventure';
  }
  const backToAdventure = (triggerPreviewRegen: () => void) => {
    triggerPreviewRegen();
    navigate(`/session/${id}`);
  };

  return (
    <div className="h-screen bg-slate-950 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-slate-900 via-slate-950 to-slate-950 text-white flex flex-col overflow-hidden">
      <SiteHeader />
      <PartyEditor
        id={id!}
        session={session}
        onChange={setSession}
        tutorial
        footer={({ loading, triggerPreviewRegen, setError }) => (
          session && session.party.length > 0 && (
            <button data-tutorial="start-adventure" onClick={() => hasStarted ? backToAdventure(triggerPreviewRegen) : startJourney(triggerPreviewRegen, setError)} disabled={isStarting || loading} className="w-full py-6 md:py-8 bg-amber-600 hover:bg-amber-500 rounded-[32px] text-2xl md:text-4xl font-black shadow-[0_12px_0_rgb(146,64,14)] transition-all uppercase italic tracking-tighter disabled:opacity-50 disabled:shadow-none">
              {mainButtonLabel}
            </button>
          )
        )}
      />
      <DmFooter />
    </div>
  );
};

interface PartyEditorProps {
  id: string;
  session: Session | null;
  onChange: (session: Session) => void;
  tutorial?: boolean;
  footer?: React.ComponentType<{
    loading: boolean;
    triggerPreviewRegen: () => void;
    setError: (message: string | null) => void;
  }>;
}

export const PartyEditor = ({ id, session, onChange, tutorial: showTutorial, footer: Footer }: PartyEditorProps) => {
  const [availableCharacters, setAvailableCharacters] = useState<Character[]>([]);
  const [loading, setLoading] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  // Set when the new hero form opens from Add an AI healer.
  const [newAiHeroPreset, setNewAiHeroPreset] = useState<CharacterPresetId | undefined>(undefined);
  const [showImportModal, setShowImportModal] = useState(false);
  const [viewingChar, setViewingChar] = useState<Character | null>(null);
  const [fullscreenImage, setFullscreenImage] = useState<string | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{message: string, onConfirm: () => void} | null>(null);
  const [editingChar, setEditingChar] = useState<Character | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<{ name: string; class: string; species: string; quirk: string } | null>(null);
  const partyChangedRef = useRef(false);

  const generateSuggestions = useCallback(() => {
    const usedNames = session?.party.map(c => c.name) ?? [];
    const usedQuirks = session?.party.map(c => c.quirk) ?? [];
    try {
      setSuggestions({
        name: pickRandom(RANDOM_NAMES, usedNames),
        class: pickRandom(RANDOM_CLASSES),
        species: pickRandom(RANDOM_SPECIES),
        quirk: pickRandom(RANDOM_QUIRKS, usedQuirks),
      });
    } catch {
      setSuggestions(null);
    }
  }, [session]);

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
    onChange({ ...session, savingsMode: enabled });
  };

  const loadSession = useCallback(async () => {
    const res = await apiFetch(`/session/${id}`);
    const data = await res.json();
    onChange(data);
  }, [id, onChange]);

  const loadAllCharacters = useCallback(async () => {
    const res = await apiFetch('/characters/all');
    const data = await res.json();
    setAvailableCharacters(data);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- set after the requests answer
    loadAllCharacters();
  }, [loadAllCharacters]);

  const importCharacter = async (char: Character) => {
    if (!session) {
      return;
    }
    setLoading(true);
    const { id: originalCharId, avatarUrl: _avatarUrl, sessionName: _sessionName, status: _status, hp: _hp, buffs: _buffs, level: _level, xp: _xp, ...rest } = char as Character & { sessionName?: string };

    let stats = rest.stats;
    try {
      const statsRes = await apiFetch('/character/suggest-stats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: rest.name, class: rest.class, species: rest.species, quirk: rest.quirk })
      });
      if (statsRes.ok) {
        stats = await statsRes.json();
      }
    } catch { /* keep original stats */ }

    // Fetch history summary for the original character before importing
    let history: string | undefined;
    try {
      const histRes = await apiFetch(`/character/${originalCharId}/history-summary`);
      if (histRes.ok) {
        const histData = await histRes.json() as { summary: string | null };
        history = histData.summary ?? undefined;
      }
    } catch { /* no history */ }

    const characterData = { ...rest, stats, hp: rest.max_hp, status: 'active', history };
    await apiFetch('/character/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // The server copies level and XP from the original hero.
      body: JSON.stringify({ sessionId: session.id, characterData, sourceCharacterId: originalCharId })
    });
    setLoading(false);
    setShowImportModal(false);
    loadSession();
  };

  const removeCharacter = async (charId: string) => {
    setConfirmDialog({
      message: 'Are you sure you want to remove this hero?',
      onConfirm: async () => {
        if (!session) {
          return;
        }
        setLoading(true);
        try {
          const res = await apiFetch(`/session/${session.id}/character/${charId}`, { method: 'DELETE' });
          if (!res.ok) {
            setError(await heroSaveError(res));
            return;
          }
          partyChangedRef.current = true;
          await Promise.all([loadSession(), loadAllCharacters()]);
        } catch (err) {
          console.error("Failed to delete character:", err);
        } finally {
          setLoading(false);
          setConfirmDialog(null);
        }
      }
    });
  };

  // Flips who plays a hero straight from its card; the role stays as it was (helper for a new AI hero).
  const switchHeroPlayer = async (hero: Character) => {
    if (!session) {
      return;
    }
    const current = heroPlayerValue(hero);
    setLoading(true);
    setError(null);
    const message = await changeHeroPlayer(session.id, hero, { ...current, playedBy: current.playedBy === 'ai' ? 'family' : 'ai' });
    setLoading(false);
    if (message) {
      setError(message);
      return;
    }
    loadSession();
  };

  const saveCharacter = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!session) {
      return;
    }
    setLoading(true);
    const formData = new FormData(e.currentTarget);
    const name = formData.get('name') as string;
    const charClass = formData.get('class') as string;
    const species = formData.get('species') as string;
    const gender = (formData.get('gender') as string) || undefined;
    // Sent even when empty, so clearing the field clears the hint.
    const pronunciation = formData.get('pronunciation') as string;
    const quirk = formData.get('quirk') as string;
    let stats = { might: 2, magic: 2, mischief: 3 };
    const presetMight = formData.get('might');
    const presetMagic = formData.get('magic');
    const presetMischief = formData.get('mischief');
    if (presetMight !== null && presetMagic !== null && presetMischief !== null) {
      stats = {
        might: Number(presetMight),
        magic: Number(presetMagic),
        mischief: Number(presetMischief),
      };
    } else {
      try {
        const statsRes = await apiFetch('/character/suggest-stats', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, class: charClass, species, quirk })
        });
        if (statsRes.ok) {
          stats = await statsRes.json();
        }
      } catch {
        // fallback to defaults
      }
    }

    const playedBy = formData.get('playedBy') === 'ai' ? 'ai' : 'family';
    const aiRole = formData.get('aiRole');
    const charData = {
      name,
      class: charClass,
      species,
      gender,
      pronunciation,
      quirk,
      stats,
      playedBy,
      ...(playedBy === 'ai' && typeof aiRole === 'string' ? { aiRole } : {}),
    };

    const res = editingChar
      ? await apiFetch(`/character/${editingChar.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: session.id, characterData: charData })
      })
      : await apiFetch('/character/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: session.id, characterData: charData })
      });
    setLoading(false);
    if (!res.ok) {
      setFormError(await heroSaveError(res));
      return;
    }
    setFormError(null);
    setIsCreating(false);
    setEditingChar(null);
    setNewAiHeroPreset(undefined);
    partyChangedRef.current = true;
    loadSession();
  };

  const triggerPreviewRegen = useCallback(() => {
    if (!id || !partyChangedRef.current) {
      return;
    }
    partyChangedRef.current = false;
    apiFetch(`/session/${id}/preview-image`, { method: 'POST' }).catch(() => {});
  }, [id]);

  useEffect(() => {
    return () => {
      triggerPreviewRegen();
    };
  }, [triggerPreviewRegen]);

  const importableCharacters = Object.values(
    availableCharacters
      .filter(char => !session?.party.find(p => p.name === char.name))
      .reduce<Record<string, Character>>((acc, char) => ({ ...acc, [char.name]: char }), {})
  );
  const tutorial = useSetupTutorial(
    CHARACTER_ASSEMBLY_TUTORIAL_KEY,
    buildAssemblyTutorialSteps(importableCharacters.length > 0)
  );
  const openCreateHero = useCallback(() => {
    setEditingChar(null);
    setNewAiHeroPreset(undefined);
    generateSuggestions();
    setIsCreating(true);
  }, [generateSuggestions]);
  const openCreateAiHealer = useCallback(() => {
    setEditingChar(null);
    setNewAiHeroPreset('healer');
    generateSuggestions();
    setIsCreating(true);
  }, [generateSuggestions]);
  const advanceTutorial = useCallback(() => {
    if (tutorial.step?.id === 'create-hero' && !isCreating) {
      openCreateHero();
    }
    tutorial.advance();
  }, [isCreating, openCreateHero, tutorial]);
  const visibleTutorialStep = isCreating &&
    tutorial.step?.id !== 'preset-chooser' &&
    tutorial.step?.id !== 'character-form'
    ? null
    : tutorial.step;

  return (
    <>
      {fullscreenImage && <FullscreenImage url={fullscreenImage} onClose={() => setFullscreenImage(null)} />}
      {isCreating && <CharacterForm onSave={saveCharacter} onCancel={() => {
        setIsCreating(false); setEditingChar(null); setNewAiHeroPreset(undefined); setSuggestions(null); setFormError(null);
      }} isLoading={loading} initialValues={editingChar} suggestions={suggestions ?? undefined} onRandomize={generateSuggestions} errorMessage={formError} newAiHeroPreset={newAiHeroPreset} />}
      {showImportModal && <CharacterImportModal characters={importableCharacters} onImport={importCharacter} onClose={() => setShowImportModal(false)} loading={loading} />}
      {viewingChar && <CharacterPopup character={viewingChar} onClose={() => setViewingChar(null)} onAvatarClick={(url) => {
        setViewingChar(null); setFullscreenImage(url);
      }} />}
      {confirmDialog && <ConfirmDialog message={confirmDialog.message} onConfirm={() => {
        confirmDialog.onConfirm(); setConfirmDialog(null);
      }} onCancel={() => setConfirmDialog(null)} />}
      {showTutorial && <SetupTutorialOverlay
        step={visibleTutorialStep}
        stepNumber={tutorial.stepNumber}
        totalSteps={tutorial.totalSteps}
        onAdvance={advanceTutorial}
        onDismiss={tutorial.dismiss}
      />}

      <div className="flex-1 overflow-y-auto px-4 md:px-6 py-6 min-h-0">
        <div className="max-w-4xl mx-auto space-y-8 md:space-y-12 relative z-[10]">
          <div data-tutorial="party-overview" className="flex items-center justify-between gap-4">
            <h1 className="text-3xl md:text-6xl font-display font-black text-amber-500 italic tracking-tighter drop-shadow-[0_6px_6px_rgba(0,0,0,0.5)]">{showTutorial ? 'Assemble Your Party' : 'Heroes'}</h1>
            {session && (
              <Tooltip content={session.savingsMode ? 'Images off - tap to enable' : 'Images on - tap to disable'} position="bottom" portal>
                <button
                  data-tutorial="image-toggle"
                  onClick={toggleSavingsMode}
                  className={`px-3 py-2 rounded-xl border font-black text-xs tracking-widest uppercase transition-all cursor-pointer flex-shrink-0 ${session.savingsMode ? 'border-amber-500 text-amber-400 bg-amber-500/10' : 'border-slate-700 text-slate-500 hover:border-slate-500 hover:text-slate-400'}`}
                >
                  {session.savingsMode ? '🪙 Saving' : '🖼 Images'}
                </button>
              </Tooltip>
            )}
          </div>

          {session && session.party.length > 0 && (
            <div className="bg-slate-900 rounded-[32px] border border-slate-800 p-8 space-y-4">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-amber-500 mb-6">Current Heroes</h2>
              <div className="flex flex-wrap gap-4">
                {session.party.map(c => (
                  <div key={c.id} className="flex items-center gap-4 p-4 bg-slate-800/60 rounded-2xl border border-slate-700/50">
                    {c.avatarUrl ? (
                      <img
                        loading="lazy"
                        decoding="async"
                        src={imgSrc(c.avatarUrl)}
                        className="w-12 h-12 rounded-xl object-cover border border-slate-600 cursor-pointer"
                        onClick={() => setViewingChar(c)}
                        alt={c.name}
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-xl border border-slate-600 bg-slate-700 animate-pulse" />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-black text-sm text-slate-100 cursor-pointer hover:text-amber-400 transition-colors" onClick={() => setViewingChar(c)}>{c.name}</span>
                        {c.playedBy === 'ai' && <AiHeroBadge role={c.aiRole} />}
                      </div>
                      <div className="text-xs text-slate-500">{c.class} · {c.species}{c.playedBy === 'ai' && c.aiRole ? ` · AI ${AI_ROLE_LABELS[c.aiRole].label}` : ''}</div>
                    </div>
                    <div className="flex gap-1 ml-2">
                      <Tooltip content={c.playedBy === 'ai' ? 'Let the family play this hero' : 'Let the AI play this hero'} position="bottom" portal>
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() => switchHeroPlayer(c)}
                          aria-label={c.playedBy === 'ai' ? `Let the family play ${c.name}` : `Let the AI play ${c.name}`}
                          className="h-10 px-2 flex items-center justify-center rounded-lg bg-slate-700 text-sky-300 hover:bg-sky-500/20 text-[10px] font-black uppercase tracking-wider transition-colors disabled:opacity-50"
                        >
                          {c.playedBy === 'ai' ? 'AI' : 'Family'}
                        </button>
                      </Tooltip>
                      <button onClick={() => {
                        setEditingChar(c); setNewAiHeroPreset(undefined); setSuggestions(null); setIsCreating(true);
                      }} className="w-10 h-10 flex items-center justify-center rounded-lg bg-slate-700 text-amber-500 hover:bg-amber-500/20 text-xs transition-colors">✎</button>
                      <button onClick={() => removeCharacter(c.id)} className="w-10 h-10 flex items-center justify-center rounded-lg bg-slate-700 text-rose-500 hover:bg-rose-500/20 text-xs transition-colors">✕</button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {session && session.party.length === 0 ? (
            <div className="flex flex-col gap-3">
              <button data-tutorial="create-hero" onClick={openCreateHero} className="w-full py-6 bg-amber-600 hover:bg-amber-500 rounded-[28px] font-black uppercase tracking-widest text-sm shadow-[0_6px_0_rgb(146,64,14)] transition-all">+ Create New Hero</button>
              {importableCharacters.length > 0 && (
                <button data-tutorial="import-hero" onClick={() => setShowImportModal(true)} className="w-full py-4 bg-slate-800 hover:bg-slate-700 rounded-[28px] border border-slate-700 font-black uppercase tracking-widest text-sm text-slate-400 transition-all">+ Import from Past</button>
              )}
            </div>
          ) : (
            <div className="flex gap-4">
              <button data-tutorial="create-hero" onClick={openCreateHero} className="flex-1 py-6 bg-slate-800 hover:bg-slate-700 rounded-[28px] border border-slate-700 font-black uppercase tracking-widest text-sm transition-all">+ Add Another Hero</button>
              {importableCharacters.length > 0 && (
                <button data-tutorial="import-hero" onClick={() => setShowImportModal(true)} className="flex-1 py-6 bg-slate-800 hover:bg-slate-700 rounded-[28px] border border-slate-700 font-black uppercase tracking-widest text-sm transition-all">+ Import from Past</button>
              )}
            </div>
          )}
          {session && session.party.length === 0 && (
            <p className="text-sm text-slate-500 italic text-center">Add 1-4 heroes to your party to begin. Each adventurer gets an AI-generated portrait.</p>
          )}
          {session && session.party.length === 1 && (
            <p className="text-sm text-amber-500/70 italic text-center">A lone hero is brave - but every epic adventure needs at least 2!</p>
          )}
          {session && session.party.length === 1 && !session.party.some(c => c.playedBy === 'ai') && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={openCreateAiHealer}
                className="px-5 py-3 rounded-2xl border border-sky-400/60 bg-sky-950/60 text-sky-200 hover:bg-sky-500/20 font-black uppercase tracking-widest text-xs transition-colors"
              >
                Add an AI healer
              </button>
            </div>
          )}

          {error && (
            <div className="flex items-center justify-between gap-4 px-6 py-3 bg-rose-950/60 border border-rose-700 rounded-2xl text-rose-300 text-sm">
              <span>{error}</span>
              <button onClick={() => setError(null)} className="text-rose-500 hover:text-rose-200 font-black">✕</button>
            </div>
          )}

          {Footer && <Footer loading={loading} triggerPreviewRegen={triggerPreviewRegen} setError={setError} />}
        </div>
      </div>
    </>
  );
};
