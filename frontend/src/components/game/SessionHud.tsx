import type { useActionPreferences } from '../../hooks/useActionPreferences';
import { useState, useRef, useEffect, useCallback } from 'react';
import type { Session, Character } from '../../types';
import type { AudioSettings } from '../../audio/audioTypes';
import { PartyBox } from '../PartyBox';
import { MenuItem } from '../MenuItem';
import { audioManager } from '../../audio/audioManager';
import { browserTtsService } from '../../tts/browserTtsService';
import { Z } from '../../lib/zIndex';
import { Tooltip } from '../Tooltip';
import { hasCommandModifier, isOverlayKey, isTypingTarget } from '../../lib/keyboard';

interface HeroesControl {
  onHeroes?: () => void;
  heroesDisabled?: string;
}

function HeroesButton({ onHeroes, heroesDisabled }: HeroesControl) {
  return (
    <Tooltip content={heroesDisabled ?? 'Manage heroes'} portal wrapperClassName="inline-flex">
      <button
        type="button"
        onClick={onHeroes}
        disabled={!!heroesDisabled}
        aria-description={heroesDisabled}
        className="min-h-11 rounded-xl border border-slate-600 bg-slate-900 px-3 text-sm font-bold text-amber-300 hover:bg-slate-800 disabled:opacity-50 disabled:pointer-events-none"
      >
        Heroes
      </button>
    </Tooltip>
  );
}

interface GearPopoverProps extends HeroesControl {
  preferences: ReturnType<typeof useActionPreferences>;
  savingsMode: boolean;
  onToggleSavingsMode: () => void;
  // Realm setting "Suggest ideas each turn".
  grand?: boolean;
  onToggleGrand?: () => void;
  autoIdeas?: boolean;
  onToggleAutoIdeas?: () => void;
  audioSettings: AudioSettings;
  onMuteToggle: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  // Opens the keyboard shortcuts overlay (the ? key). The menu entry shows only with a mouse or trackpad.
  onShowShortcuts?: () => void;
}

export const GearPopover = ({ onHeroes, heroesDisabled, preferences, savingsMode, onToggleSavingsMode, grand, onToggleGrand, autoIdeas = false, onToggleAutoIdeas, audioSettings, onMuteToggle, open: openProp, onOpenChange, onShowShortcuts }: GearPopoverProps) => {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = openProp ?? internalOpen;
  const setOpen = useCallback((v: boolean) => {
    if (onOpenChange) {
      onOpenChange(v);
    } else {
      setInternalOpen(v);
    }
  }, [onOpenChange]);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [open, setOpen]);

  useEffect(() => {
    if (open) {
      const first = menuRef.current?.querySelector<HTMLElement>('button, a');
      first?.focus();
    }
  }, [open]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || isOverlayKey(e)) {
        return;
      }
      if (e.key === 'Escape' && open) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, setOpen]);

  const handleMenuKeyDown = (e: React.KeyboardEvent) => {
    if (hasCommandModifier(e)) {
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'j') {
      e.preventDefault();
      const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a') ?? []);
      const currentIdx = items.findIndex(el => el === document.activeElement);
      items[Math.min(items.length - 1, currentIdx + 1)]?.focus();
    } else if (e.key === 'ArrowUp' || e.key === 'k') {
      e.preventDefault();
      const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a') ?? []);
      const currentIdx = items.findIndex(el => el === document.activeElement);
      items[Math.max(0, currentIdx - 1)]?.focus();
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  const showMute = audioSettings.enabled;
  const showSkip = audioSettings.enabled && audioSettings.musicEnabled;

  return (
    <div ref={ref} className="relative">
      <Tooltip content={!open ? 'Settings [s]' : undefined} position="bottom" align="right" portal wrapperClassName="inline-flex">
        <button
          onClick={() => setOpen(!open)}
          className={`w-11 h-11 flex items-center justify-center rounded-xl border text-base transition-all ${open ? 'border-amber-500/60 bg-amber-500/10 text-amber-400' : 'border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200'}`}
        >
          ⚙
        </button>
      </Tooltip>
      {open && (
        <div ref={menuRef} onKeyDown={handleMenuKeyDown} className={`fixed top-[60px] right-4 w-60 max-h-[calc(100dvh-5rem)] overflow-y-auto bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl p-3 flex flex-col gap-1 ${Z.popover} animate-in fade-in zoom-in-95 duration-150`}>
          <MenuItem
            icon={savingsMode ? '🪙' : '🖼'}
            label={savingsMode ? 'Images off' : 'Images on'}
            active={savingsMode}
            onClick={() => {
              onToggleSavingsMode();
              setOpen(false);
            }}
          />
          {onHeroes && (
            <HeroesButton
              heroesDisabled={heroesDisabled}
              onHeroes={() => {
                setOpen(false);
                onHeroes();
              }}
            />
          )}
          {onToggleGrand && (
            <MenuItem
              icon="📖"
              label={grand ? 'Grand narration' : 'Plain narration'}
              active={!!grand}
              onClick={() => {
                onToggleGrand();
                setOpen(false);
              }}
            />
          )}
          {onToggleAutoIdeas && (
            <MenuItem
              icon="💡"
              label={autoIdeas ? 'Ideas every turn' : 'Ideas on request'}
              active={autoIdeas}
              onClick={() => {
                onToggleAutoIdeas();
                setOpen(false);
              }}
            />
          )}
          <MenuItem
            icon="✓"
            label="Ask before sending"
            active={preferences.alwaysConfirm}
            onClick={() => preferences.toggle('alwaysConfirm')}
          />
          <MenuItem
            icon="%"
            label="Show the numbers"
            active={preferences.showNumbers}
            onClick={() => preferences.toggle('showNumbers')}
          />
          {showMute && (
            <MenuItem
              icon={audioSettings.masterMuted ? '🔇' : '🔊'}
              label={audioSettings.masterMuted ? 'Unmute' : 'Mute all'}
              active={audioSettings.masterMuted}
              onClick={() => {
                onMuteToggle();
                if (!audioSettings.masterMuted) {
                  browserTtsService.stop();
                }
                setOpen(false);
              }}
            />
          )}
          {showSkip && (
            <MenuItem
              icon="⏭"
              label="Skip track"
              onClick={() => {
                audioManager.skipTrack();
                setOpen(false);
              }}
            />
          )}
          {onShowShortcuts && (
            <div className="hidden [@media(hover:hover)_and_(pointer:fine)]:block" data-testid="gear-shortcuts-item">
              <MenuItem
                icon="⌨"
                label="Keyboard shortcuts [?]"
                onClick={() => {
                  setOpen(false);
                  onShowShortcuts();
                }}
              />
            </div>
          )}
          <div className="border-t border-slate-800 mt-1 pt-1">
            <MenuItem icon="⚙" label="All settings" to="/settings" dimmed onClick={() => setOpen(false)} />
          </div>
        </div>
      )}
    </div>
  );
};

interface SessionHudProps extends HeroesControl {
  session: Session;
  onCharacterClick: (c: Character) => void;
  onBlessCharacter?: (targetCharacterId: string) => void;
  onAidCharacter?: (targetCharacterId: string) => void;
  onPartyBoost?: () => void;
  previewThinking?: boolean;
}

export const SessionHud = ({ onHeroes, heroesDisabled, session, onCharacterClick, onBlessCharacter, onAidCharacter, onPartyBoost, previewThinking }: SessionHudProps) => (
  <header data-testid="session-hud" className={`fixed top-0 left-0 right-0 ${Z.hud} flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 px-4 py-3 pointer-events-none`}>
    {/* One line + ellipsis keeps the fixed banner's height deterministic, so the
        session layout's static top padding below it always clears it */}
    <h1 className="text-amber-500 text-lg md:text-2xl xl:text-3xl font-display font-black italic tracking-tight shrink-0 max-w-full truncate bg-slate-950/60 backdrop-blur-md ml-4 px-4 py-2 rounded-2xl pointer-events-auto self-start">
      {session.displayName}
    </h1>
    <div className="pointer-events-auto flex max-w-full items-center gap-2 overflow-x-auto" data-tutorial="party-box">
      <PartyBox
        party={session.party}
        activeCharacterId={session.activeCharacterId}
        onCharacterClick={onCharacterClick}
        onBlessCharacter={onBlessCharacter}
        onAidCharacter={onAidCharacter}
        onPartyBoost={onPartyBoost}
        previewThinking={previewThinking}
        showTraitOffers={session.adventure?.format === 'long_lived'}
      />
      {onHeroes && <HeroesButton onHeroes={onHeroes} heroesDisabled={heroesDisabled} />}
    </div>
  </header>
);
