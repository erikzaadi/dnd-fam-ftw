import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useCarSessionRuntime } from '../session/car/useCarSessionRuntime';
import { askDm } from '../lib/askDm';
import { parseSpeechIntent, QUESTION_PASSTHROUGH_INTENTS } from '../stt/speechIntent';
import {
  buildRollResultSegment,
  buildNarrationSegment,
  buildEncounterBoundarySegment,
  buildGearSegment,
  buildStatusSegment,
  buildPartySegment,
  buildLocationSegment,
} from '../session/car/carSpeechSegment';
import { imgSrc } from '../lib/api';
import { computeChoiceOdds } from '../lib/game';
import { partyDifficultyOffset } from '@dnd-fam-ftw/shared';
import { isDropQuestionCommand } from '../lib/previewAction';
import { currentIdeas } from '../lib/ideas';
import type { Choice, FreeActionPreview, Session } from '../types';
import { aiHeroTurnState, aiPlayedLine, isLetAiActCommand, type AiHeroTurnState } from '../lib/aiHeroTurn';
import { AI_HERO_COUNTDOWN_SECONDS, useAiHeroCountdown } from '../hooks/useAiHeroCountdown';

// A clean preview is sent after a short Undo window; previews with warnings (claimed
// outcomes, missing items, riddle answers, a failed preview) or gear still wait for
// 'confirm'. 'confirm on' makes every action wait, per viewer.
const TERMINAL_ALWAYS_CONFIRM_KEY = 'dnd-fam-ftw:terminal:always-confirm';
const TERMINAL_AUTO_SEND_DELAY_MS = 3000;

const loadTerminalAlwaysConfirm = (): boolean => {
  try {
    return window.localStorage.getItem(TERMINAL_ALWAYS_CONFIRM_KEY) === 'true';
  } catch {
    return false;
  }
};

const saveTerminalAlwaysConfirm = (value: boolean): void => {
  try {
    window.localStorage.setItem(TERMINAL_ALWAYS_CONFIRM_KEY, String(value));
  } catch {
    // Preference just won't persist.
  }
};

const previewNeedsConfirm = (preview: FreeActionPreview, alwaysConfirm: boolean): boolean =>
  alwaysConfirm || (preview.warnings?.length ?? 0) > 0 || !!preview.itemAction;


interface TerminalEntry {
  id: string;
  type: 'narration' | 'system' | 'command' | 'result' | 'error';
  text: string;
  imageUrl?: string;
}

const turnAnnouncement = (session: Session) => {
  const hero = session.party.find(c => c.id === session.activeCharacterId);
  return hero ? `${hero.name}'s turn.` : '';
};

const OPEN_PROMPT_LINE = "What do you try? Type it in your own words, or type 'ideas' for suggestions.";

// An AI hero is up (#381): it acts after a countdown unless the family types its action.
const aiTurnLines = ({ hero, familyHeroesDown }: AiHeroTurnState): string[] => (familyHeroesDown
  ? [`Every family hero is down. Type 'go' to let ${hero.name} act.`]
  : [`${hero.name} (AI) acts in ${AI_HERO_COUNTDOWN_SECONDS}s. Type what ${hero.name} tries to play this turn yourself, or 'go' to act now.`]);

// The lines after a turn announcement: the AI hero's countdown, or the current ideas.
const nextTurnLines = (sess: Session, ideas: Choice[]): string[] => {
  const aiTurn = aiHeroTurnState(sess, []);
  return aiTurn ? aiTurnLines(aiTurn) : ideaLines(ideas, sess);
};

// Current ideas as numbered lines, or an open prompt when there are none.
const ideaLines = (ideas: Choice[], sess: Session | null | undefined): string[] =>
  ideas.length > 0 ? ideas.map((choice, idx) => formatChoiceLine(choice, idx, sess)) : [OPEN_PROMPT_LINE];

// Choice line with the same roll odds the ActionDock shows: stat, total vs target, risk, percentage
const formatChoiceLine = (choice: Choice, idx: number, sess: Session | null | undefined): string => {
  const activeChar = sess?.party.find(c => c.id === sess.activeCharacterId) ?? null;
  const odds = computeChoiceOdds(choice, activeChar, sess?.party ?? [], partyDifficultyOffset(sess?.adventure?.format, sess?.party ?? []));
  if (odds.isRiddleAnswer) {
    return `${idx + 1}. ${choice.label} [riddle answer - no roll]`;
  }
  return `${idx + 1}. ${choice.label} [${choice.stat} ${odds.statTotal} vs ${odds.target} - ${odds.riskLabel.toLowerCase()} ${odds.prob}%]`;
};

export const TerminalMode: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const [log, setLog] = useState<TerminalEntry[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [commandHistory, setCommandHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [actionPreviewText, setActionPreviewText] = useState<string | null>(null);
  const [activeImageUrl, setActiveImageUrl] = useState<string | null>(null);
  const [isFullscreenMode, setIsFullscreenMode] = useState(false);

  const [alwaysConfirm, setAlwaysConfirm] = useState(loadTerminalAlwaysConfirm);
  const alwaysConfirmRef = useRef(alwaysConfirm);
  // The Undo window of an auto-sent action, and the send function the timer calls. The
  // window starts when the player presses Enter and runs while the DM reads the action:
  // the action goes once the window is over and a clean preview is in, whichever is last.
  const autoSendTimerRef = useRef<number | null>(null);
  const undoWindowRef = useRef<{ preview: FreeActionPreview | null; windowOver: boolean } | null>(null);
  const sendPreviewRef = useRef<(preview: FreeActionPreview) => Promise<void>>(async () => {});
  // A preview still being read, and whether the player took it back: a preview that
  // arrives after an undo is dropped.
  const previewInFlightRef = useRef(false);
  const dropPreviewRef = useRef(false);

  const cancelAutoSend = useCallback(() => {
    undoWindowRef.current = null;
    if (autoSendTimerRef.current !== null) {
      window.clearTimeout(autoSendTimerRef.current);
      autoSendTimerRef.current = null;
    }
  }, []);

  const startUndoWindow = useCallback((preview: FreeActionPreview | null = null) => {
    cancelAutoSend();
    undoWindowRef.current = { preview, windowOver: false };
    autoSendTimerRef.current = window.setTimeout(() => {
      autoSendTimerRef.current = null;
      const current = undoWindowRef.current;
      if (!current) {
        return;
      }
      if (current.preview) {
        undoWindowRef.current = null;
        void sendPreviewRef.current(current.preview);
      } else {
        undoWindowRef.current = { ...current, windowOver: true };
      }
    }, TERMINAL_AUTO_SEND_DELAY_MS);
  }, [cancelAutoSend]);

  // Ends the Undo window and drops a preview the DM is still reading.
  const takeBackAction = useCallback(() => {
    cancelAutoSend();
    if (previewInFlightRef.current) {
      dropPreviewRef.current = true;
    }
  }, [cancelAutoSend]);

  // True when the callback's preview was taken back and should be ignored.
  const previewSettled = useCallback(() => {
    previewInFlightRef.current = false;
    if (dropPreviewRef.current) {
      dropPreviewRef.current = false;
      return true;
    }
    return false;
  }, []);

  useEffect(() => cancelAutoSend, [cancelAutoSend]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const shouldScrollRef = useRef(false);
  const hasInitializedRef = useRef(false);
  const prevEncounterStatusRef = useRef<string>('none');

  const addLogEntry = useCallback((type: TerminalEntry['type'], text: string, imageUrl?: string) => {
    setLog(prev => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random()}`,
        type,
        text,
        imageUrl,
      },
    ]);
  }, []);

  const toggleFullscreenMode = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch((err) => {
        console.warn('Failed to enter fullscreen:', err);
      });
    } else {
      document.exitFullscreen?.().catch((err) => {
        console.warn('Failed to exit fullscreen:', err);
      });
    }
  }, []);

  const {
    session,
    history,
    olderTurnCount,
    loading,
    actionError: _actionError,
    connectionState,
    prevEncounterStatus,
    confirmPreview,
    submitChoice,
    previewAction,
    actionPreview,
    clearPreview,
    previewThinking,
    wrapUpAdventure,
    endAdventure,
    clarification,
    clearClarification,
    ideas,
    requestIdeas,
    playAiHeroTurn,
  } = useCarSessionRuntime({
    sessionId: id || '',
    onTurnComplete: (updatedSession, turn) => {
      cancelAutoSend();
      setActionPreviewText(null);
      clearPreview();

      const aiSeg = aiPlayedLine(turn, updatedSession.party);
      if (aiSeg) {
        addLogEntry('system', aiSeg);
      }

      const rollSeg = buildRollResultSegment(turn);
      if (rollSeg) {
        addLogEntry('result', rollSeg);
      }

      const currentEncounterStatus = updatedSession?.encounterState?.status || 'none';
      const boundarySeg = buildEncounterBoundarySegment(
        prevEncounterStatusRef.current,
        currentEncounterStatus,
        updatedSession?.encounterState?.name,
        updatedSession?.encounterState?.status !== 'active' ? turn.narration : undefined
      );
      if (boundarySeg) {
        addLogEntry('system', boundarySeg);
      }

      const narrSeg = buildNarrationSegment(turn);
      if (narrSeg) {
        addLogEntry('narration', narrSeg);
      }

      const activeCharSeg = turnAnnouncement(updatedSession);
      if (activeCharSeg) {
        addLogEntry('system', activeCharSeg);
      }

      nextTurnLines(updatedSession, currentIdeas(turn, { revision: updatedSession.revision, activeCharacterId: updatedSession.activeCharacterId }))
        .forEach(line => addLogEntry('system', line));

      prevEncounterStatusRef.current = currentEncounterStatus;
      shouldScrollRef.current = true;
    },
    onTurnError: (_error, message) => {
      addLogEntry('error', `Action failed: ${message}`);
      shouldScrollRef.current = true;
    },
    onConnected: () => {
      addLogEntry('system', 'Connected to game feed.');
      shouldScrollRef.current = true;
    },
    onNarrating: () => {
      addLogEntry('system', 'DM is thinking...');
      shouldScrollRef.current = true;
    },
    onImageReady: (imageUrl) => {
      addLogEntry('system', '[Turn image ready - click to view]', imageUrl);
      shouldScrollRef.current = true;
    },
    onPreviewReady: (preview) => {
      if (previewSettled()) {
        clearPreview();
        return;
      }
      addLogEntry('system', `Interpreted: ${preview.interpretedAction}`);
      addLogEntry('system', `Roll: ${preview.stat} (difficulty: ${preview.difficulty})`);
      if (preview.warnings && preview.warnings.length > 0) {
        preview.warnings.forEach(w => {
          addLogEntry('system', `Warning: ${w}`);
        });
      }
      const undoWindow = undoWindowRef.current;
      if (previewNeedsConfirm(preview, alwaysConfirmRef.current)) {
        cancelAutoSend();
        addLogEntry('system', `Type 'confirm' to execute, 'cancel' to abort, or 'retry [action]' to change.`);
      } else if (undoWindow?.windowOver) {
        void sendPreviewRef.current(preview);
      } else if (undoWindow) {
        undoWindowRef.current = { ...undoWindow, preview };
      } else {
        addLogEntry('system', `Sending in ${TERMINAL_AUTO_SEND_DELAY_MS / 1000}s... type 'cancel' or press [Esc] to undo.`);
        startUndoWindow(preview);
      }
      shouldScrollRef.current = true;
    },
    onClarification: (question) => {
      if (previewSettled()) {
        clearClarification();
        return;
      }
      cancelAutoSend();
      setActionPreviewText(null);
      addLogEntry('system', `The DM asks: ${question}`);
      addLogEntry('system', `Type your answer, or 'cancel' to start over.`);
      shouldScrollRef.current = true;
    },
    onPreviewNotice: (message) => {
      if (previewSettled()) {
        return;
      }
      cancelAutoSend();
      setActionPreviewText(null);
      addLogEntry('system', message);
      shouldScrollRef.current = true;
    },
  });

  const sendPreview = useCallback(async (preview: FreeActionPreview) => {
    cancelAutoSend();
    addLogEntry('system', 'Sending action to backend...');
    setActionPreviewText(null);
    clearPreview();
    try {
      await confirmPreview(preview);
    } catch {
      addLogEntry('error', 'Action execution failed.');
    }
    shouldScrollRef.current = true;
  }, [addLogEntry, cancelAutoSend, clearPreview, confirmPreview]);

  useEffect(() => {
    sendPreviewRef.current = sendPreview;
  }, [sendPreview]);

  // Previews typed text. Unless confirm mode is on, the Undo window starts now, while the
  // DM reads the action, instead of after the preview.
  const previewTokenRef = useRef(0);
  const previewTyped = useCallback(async (text: string) => {
    const token = previewTokenRef.current + 1;
    previewTokenRef.current = token;
    previewInFlightRef.current = true;
    if (!alwaysConfirmRef.current) {
      addLogEntry('system', `Sending in ${TERMINAL_AUTO_SEND_DELAY_MS / 1000}s... type 'cancel' or press [Esc] to undo.`);
      startUndoWindow();
    }
    await previewAction(text);
    if (previewTokenRef.current === token) {
      previewInFlightRef.current = false;
      dropPreviewRef.current = false;
    }
  }, [addLogEntry, previewAction, startUndoWindow]);

  // The AI hero who is up, unless the family typed its action this turn (#381).
  const [takenOverKey, setTakenOverKey] = useState<string | null>(null);
  const aiActingRef = useRef(false);
  const aiState = aiHeroTurnState(session, history);
  const aiTurn = aiState && aiState.key !== takenOverKey ? aiState : null;

  // Resolves to the seconds to wait when the table is still reading the scene.
  const playAiHero = useCallback(async (auto: boolean): Promise<number | undefined> => {
    if (!aiTurn || aiActingRef.current) {
      return undefined;
    }
    aiActingRef.current = true;
    const announce = () => {
      addLogEntry('system', `${aiTurn.hero.name} acts...`);
      shouldScrollRef.current = true;
    };
    // A countdown may be told to wait or lose a race, so it is announced once accepted.
    if (!auto) {
      announce();
    }
    try {
      const result = await playAiHeroTurn(auto);
      if (result.ok) {
        if (auto) {
          announce();
        }
        return undefined;
      }
      if (!result.quiet) {
        addLogEntry('error', `Action failed: ${result.message}`);
        shouldScrollRef.current = true;
      }
      return result.retryAfterSeconds;
    } finally {
      aiActingRef.current = false;
    }
  }, [addLogEntry, aiTurn, playAiHeroTurn]);

  // Holds while the family types, reads a preview or answers the DM; never on a hidden tab.
  const aiSecondsLeft = useAiHeroCountdown({
    enabled: !!aiTurn && !aiTurn.familyHeroesDown,
    paused: loading || previewThinking || !!actionPreviewText || !!clarification || inputValue.trim() !== '' || connectionState !== 'connected',
    resetKey: aiState?.key ?? 'none',
    onExpire: () => playAiHero(true),
  });

  useEffect(() => {
    if (prevEncounterStatus) {
      prevEncounterStatusRef.current = prevEncounterStatus;
    }
  }, [prevEncounterStatus]);

  // Restore focus to input after a turn finishes processing or initial load completes
  useEffect(() => {
    if (!loading && connectionState === 'connected') {
      const timer = setTimeout(() => {
        inputRef.current?.focus();
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [loading, connectionState]);

  // Listen for audio-unlocked custom event to refocus input
  useEffect(() => {
    const handleAudioUnlocked = () => {
      if (!loading && connectionState === 'connected') {
        setTimeout(() => {
          inputRef.current?.focus();
        }, 50);
      }
    };
    document.addEventListener('audio-unlocked', handleAudioUnlocked);
    return () => document.removeEventListener('audio-unlocked', handleAudioUnlocked);
  }, [loading, connectionState]);

  // Load past history on initial session load
  useEffect(() => {
    if (!loading && session && !hasInitializedRef.current) {
      hasInitializedRef.current = true;

      const newEntries: TerminalEntry[] = [];
      newEntries.push({
        id: 'init-sys',
        type: 'system',
        text: `Adventure Shell Ready. Session: ${session.displayName}. Type 'help' for options.`,
      });

      if (olderTurnCount > 0) {
        newEntries.push({
          id: 'init-older',
          type: 'system',
          text: `Earlier turns not shown here: ${olderTurnCount}. Read them in the Chronicle on the adventure page.`,
        });
      }

      history.forEach((turn, idx) => {
        const aiSeg = aiPlayedLine(turn, session.party);
        if (aiSeg) {
          newEntries.push({
            id: `hist-ai-${idx}`,
            type: 'system',
            text: aiSeg,
          });
        }

        const rollSeg = buildRollResultSegment(turn);
        if (rollSeg) {
          newEntries.push({
            id: `hist-roll-${idx}`,
            type: 'result',
            text: rollSeg,
          });
        }

        const narrSeg = buildNarrationSegment(turn);
        if (narrSeg) {
          newEntries.push({
            id: `hist-narr-${idx}`,
            type: 'narration',
            text: narrSeg,
          });
        }

        if (turn.imageUrl) {
          newEntries.push({
            id: `hist-img-${idx}`,
            type: 'system',
            text: '[Turn image ready - click to view]',
            imageUrl: turn.imageUrl,
          });
        }
      });

      const latestTurn = history[history.length - 1];
      if (latestTurn) {
        const activeCharSeg = turnAnnouncement(session);
        if (activeCharSeg) {
          newEntries.push({
            id: 'init-active-char',
            type: 'system',
            text: activeCharSeg,
          });
        }

        nextTurnLines(session, currentIdeas(latestTurn, { revision: session.revision, activeCharacterId: session.activeCharacterId }))
          .forEach((line, idx) => {
            newEntries.push({
              id: `init-choice-${idx}`,
              type: 'system',
              text: line,
            });
          });
      }

      setLog(newEntries);
      shouldScrollRef.current = true;
    }
  }, [loading, session, history, olderTurnCount]);

  // Handle auto-scroll with anchoring
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) {
      return;
    }

    const isNearBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 40;
    if (isNearBottom || shouldScrollRef.current) {
      el.scrollTop = el.scrollHeight;
    }
    shouldScrollRef.current = false;
  }, [log]);

  const handleCarMode = useCallback(() => {
    if (id) {
      navigate(`/session/${id}/car`);
    }
  }, [id, navigate]);

  const handleClear = useCallback(() => {
    setLog([]);
  }, []);

  const executeCommand = useCallback(async (command: string) => {
    const trimmedCommand = command.trim();
    if (!trimmedCommand) {
      return;
    }

    addLogEntry('command', trimmedCommand);
    shouldScrollRef.current = true;

    if (trimmedCommand.toLowerCase() === 'clear') {
      setLog([]);
      return;
    }

    const confirmToggle = trimmedCommand.toLowerCase().match(/^confirm (on|off)$/);
    if (confirmToggle) {
      const value = confirmToggle[1] === 'on';
      setAlwaysConfirm(value);
      alwaysConfirmRef.current = value;
      saveTerminalAlwaysConfirm(value);
      addLogEntry('system', value
        ? "Confirm mode on: every action waits for 'confirm'."
        : 'Confirm mode off: actions are sent after a short undo window.');
      return;
    }

    const intent = parseSpeechIntent(trimmedCommand);

    // An AI hero is up: 'go' lets it act now; a typed action or idea plays this turn for it.
    if (aiTurn && !actionPreviewText && !clarification) {
      if (isLetAiActCommand(trimmedCommand, aiTurn.hero)) {
        await playAiHero(false);
        return;
      }
      if (intent.type === 'custom' || intent.type === 'choice') {
        setTakenOverKey(aiTurn.key);
      }
    }

    // An open DM question: the next line answers it ("yes" and "no" included), unless it
    // drops the question or is an information command.
    if (clarification && !QUESTION_PASSTHROUGH_INTENTS.has(intent.type)) {
      if (isDropQuestionCommand(trimmedCommand)) {
        clearClarification();
        addLogEntry('system', 'Question dropped. Enter your next action.');
      } else if (intent.type === 'repeat' || intent.type === 'options') {
        addLogEntry('system', `The DM asks: ${clarification.question}`);
      } else {
        setActionPreviewText(trimmedCommand);
        addLogEntry('system', `Answering: "${trimmedCommand}"...`);
        await previewTyped(trimmedCommand);
      }
      return;
    }

    // "ask dm ..." never changes anything, so it works at any point.
    if (intent.type === 'ask') {
      const latestTurnId = history[history.length - 1]?.id;
      if (!session || latestTurnId === undefined) {
        addLogEntry('system', 'The story has not started yet.');
        return;
      }
      addLogEntry('system', 'Asking the DM...');
      const result = await askDm(session.id, { question: intent.question, turnId: latestTurnId, revision: session.revision ?? 0 });
      if (result.kind === 'answer') {
        addLogEntry('narration', `The DM says: ${result.payload.answer}`);
      } else {
        addLogEntry('system', result.message);
      }
      shouldScrollRef.current = true;
      return;
    }

    if (actionPreviewText) {
      if (intent.type === 'confirm') {
        if (actionPreview) {
          await sendPreview(actionPreview);
        } else {
          addLogEntry('system', 'Interpretation still in progress, please wait.');
        }
      } else if (intent.type === 'cancel') {
        takeBackAction();
        addLogEntry('system', 'Action cancelled.');
        setActionPreviewText(null);
        clearPreview();
        ideaLines(ideas, session).forEach(line => addLogEntry('system', line));
      } else if (intent.type === 'retry' || (intent.type === 'custom' && trimmedCommand.toLowerCase().startsWith('retry '))) {
        const newText = trimmedCommand.toLowerCase().startsWith('retry ')
          ? trimmedCommand.substring(6).trim()
          : intent.type === 'custom'
            ? intent.text
            : '';

        takeBackAction();
        if (newText) {
          addLogEntry('system', `Retrying action: "${newText}"...`);
          setActionPreviewText(newText);
          clearPreview();
          await previewTyped(newText);
        } else {
          addLogEntry('system', 'Action cancelled. Enter your next action.');
          setActionPreviewText(null);
          clearPreview();
        }
      } else {
        addLogEntry('system', undoWindowRef.current !== null
          ? "Sending in a moment. Type 'cancel' to undo, or 'confirm' to send now."
          : "Waiting for confirmation. Type 'confirm', 'cancel', or 'retry [new action]'.");
      }
      return;
    }

    if (intent.type === 'choice') {
      const choice = ideas[intent.index];
      if (choice) {
        addLogEntry('system', `Selected choice: ${choice.label}`);
        try {
          await submitChoice(choice);
        } catch {
          addLogEntry('error', 'Failed to submit choice.');
        }
      } else {
        addLogEntry('system', ideas.length > 0
          ? `Choice ${intent.index + 1} is invalid. Type 'ideas' to see them again.`
          : "There are no ideas yet. Type 'ideas' to get some, or type what you try.");
      }
    } else if (intent.type === 'help') {
      addLogEntry('system', 'Available Commands:');
      addLogEntry('system', '  [what you try]    - Describe what your character tries (runs preview)');
      addLogEntry('system', '  ideas / options   - Ask the DM for ideas (or list the current ones)');
      addLogEntry('system', '  [1-4]             - Pick a numbered idea, once ideas are shown');
      addLogEntry('system', '  ask dm [question] - Ask the DM about the scene without taking a turn');
      addLogEntry('system', "  go                - Let an AI hero act now when it's up (or type its action)");
      addLogEntry('system', `  confirm on / off  - Always wait for 'confirm' before sending (now ${alwaysConfirm ? 'on' : 'off'})`);
      addLogEntry('system', '  gear / inventory  - Inspect party and character inventory items');
      addLogEntry('system', '  status / info     - Show active character details and current scene state');
      addLogEntry('system', '  party / members   - View HP and state of all characters');
      addLogEntry('system', '  where are we      - Recaps location and situations');
      addLogEntry('system', '  repeat story      - Output latest DM description');
      addLogEntry('system', '  wrap up           - Ask the DM to head for the finale');
      addLogEntry('system', '  end here          - End the adventure now with an epilogue');
      addLogEntry('system', '  clear             - Clear this terminal screen');
    } else if (intent.type === 'status') {
      if (session) {
        addLogEntry('system', buildStatusSegment(session, 'action selection'));
      }
    } else if (intent.type === 'party') {
      if (session) {
        addLogEntry('system', buildPartySegment(session));
      }
    } else if (intent.type === 'gear') {
      if (session) {
        addLogEntry('system', buildGearSegment(session));
      }
    } else if (intent.type === 'where-are-we') {
      if (session) {
        const latestTurn = history[history.length - 1];
        addLogEntry('system', buildLocationSegment(session, latestTurn));
      }
    } else if (intent.type === 'repeat') {
      ideaLines(ideas, session).forEach(line => addLogEntry('system', line));
    } else if (intent.type === 'options') {
      if (ideas.length > 0) {
        ideaLines(ideas, session).forEach(line => addLogEntry('system', line));
      } else {
        addLogEntry('system', 'Asking the DM for ideas...');
        const result = await requestIdeas();
        if (result.kind === 'ideas') {
          ideaLines(result.payload.choices, session).forEach(line => addLogEntry('system', line));
        } else {
          addLogEntry('system', `${result.message} Or type what you try.`);
        }
      }
    } else if (intent.type === 'story-repeat') {
      const latestTurn = history[history.length - 1];
      if (latestTurn?.narration) {
        addLogEntry('narration', latestTurn.narration);
      } else {
        addLogEntry('system', 'No story narration to repeat.');
      }
    } else if (intent.type === 'wrap-up') {
      const error = await wrapUpAdventure();
      addLogEntry('system', error ?? 'Finale requested. The story will head for its ending soon.');
    } else if (intent.type === 'end-here') {
      const error = await endAdventure();
      addLogEntry('system', error ?? 'Ending the adventure here. The DM is writing the epilogue...');
    } else if (intent.type === 'custom') {
      setActionPreviewText(intent.text);
      addLogEntry('system', `Interpreting custom action: "${intent.text}"...`);
      await previewTyped(intent.text);
    } else {
      addLogEntry('system', 'Unknown command. Type "help" for a list of valid commands.');
    }
  }, [addLogEntry, actionPreviewText, actionPreview, alwaysConfirm, clearPreview, sendPreview, submitChoice, history, previewTyped, session, takeBackAction, wrapUpAdventure, endAdventure, clarification, clearClarification, ideas, requestIdeas, aiTurn, playAiHero]);

  const handleHelp = useCallback(() => {
    void executeCommand('help');
  }, [executeCommand]);

  // Listen for global keyboard shortcuts (Ctrl+L, Escape, F1, F2, F3, F4)
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      // Clear screen with Ctrl+L
      if (e.ctrlKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        handleClear();
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        if (activeImageUrl) {
          setActiveImageUrl(null);
        } else if (actionPreviewText) {
          takeBackAction();
          addLogEntry('system', 'Action cancelled.');
          setActionPreviewText(null);
          clearPreview();
          ideaLines(ideas, session).forEach(line => addLogEntry('system', line));
        } else if (inputValue) {
          setInputValue('');
        } else if (id) {
          navigate(`/session/${id}`);
        }
      } else if (e.key === 'F1') {
        e.preventDefault();
        handleHelp();
      } else if (e.key === 'F2') {
        e.preventDefault();
        handleCarMode();
      } else if (e.key === 'F3') {
        e.preventDefault();
        handleClear();
      } else if (e.key === 'F4') {
        e.preventDefault();
        toggleFullscreenMode();
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [id, navigate, inputValue, actionPreviewText, activeImageUrl, ideas, session, takeBackAction, clearPreview, addLogEntry, toggleFullscreenMode, handleCarMode, handleHelp, handleClear]);

  // Sync fullscreen change events with local state and output log notices
  useEffect(() => {
    const handleFullscreenChange = () => {
      const isFull = !!document.fullscreenElement;
      setIsFullscreenMode(isFull);
      addLogEntry('system', isFull ? 'Fullscreen mode enabled. Press F4 or Esc to exit.' : 'Fullscreen mode disabled.');
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, [addLogEntry]);

  const handleFormSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!inputValue.trim()) {
      return;
    }
    const cmd = inputValue;
    setInputValue('');
    setCommandHistory(prev => [cmd, ...prev]);
    setHistoryIndex(-1);
    void executeCommand(cmd);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (commandHistory.length > 0) {
        const nextIdx = historyIndex + 1;
        if (nextIdx < commandHistory.length) {
          setHistoryIndex(nextIdx);
          setInputValue(commandHistory[nextIdx]);
        }
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const nextIdx = historyIndex - 1;
      if (nextIdx >= 0) {
        setHistoryIndex(nextIdx);
        setInputValue(commandHistory[nextIdx]);
      } else {
        setHistoryIndex(-1);
        setInputValue('');
      }
    }
  };

  const getPrefix = (type: TerminalEntry['type']) => {
    switch (type) {
    case 'narration':
      return 'DM> ';
    case 'result':
      return 'ROLL> ';
    case 'command':
      return 'YOU> ';
    case 'error':
      return 'ERR> ';
    default:
      return 'SYS> ';
    }
  };

  const getColorClass = (type: TerminalEntry['type']) => {
    switch (type) {
    case 'narration':
      return 'text-emerald-400 font-narrative';
    case 'result':
      return 'text-yellow-400 font-mono';
    case 'command':
      return 'text-white font-mono font-bold';
    case 'error':
      return 'text-rose-500 font-mono';
    default:
      return 'text-slate-400 font-mono';
    }
  };

  const getAriaLabel = () => {
    if (connectionState === 'reconnecting') {
      return 'Terminal reconnecting';
    }
    if (loading) {
      return 'Terminal loading';
    }
    return 'D&D Terminal Log';
  };

  const handleExit = () => {
    if (id) {
      navigate(`/session/${id}`);
    }
  };

  const handleTerminalClick = () => {
    const selection = window.getSelection();
    if (!selection || selection.toString() === '') {
      inputRef.current?.focus();
    }
  };

  return (
    <div className="h-screen bg-slate-950 text-slate-100 flex flex-col overflow-hidden">
      <style>{`
        .crt-screen {
          position: relative;
          background-color: #030712;
          overflow: hidden;
          box-shadow: inset 0 0 80px rgba(0, 0, 0, 0.9);
        }
        .crt-screen::before {
          content: " ";
          display: block;
          position: absolute;
          top: 0; left: 0; bottom: 0; right: 0;
          background: linear-gradient(rgba(18, 16, 16, 0) 50%, rgba(0, 0, 0, 0.2) 50%), linear-gradient(90deg, rgba(255, 0, 0, 0.04), rgba(0, 255, 0, 0.01), rgba(0, 0, 255, 0.04));
          z-index: 10;
          background-size: 100% 3px, 3px 100%;
          pointer-events: none;
        }
        .crt-screen::after {
          content: " ";
          display: block;
          position: absolute;
          top: 0; left: 0; bottom: 0; right: 0;
          background: rgba(18, 16, 16, 0.1);
          opacity: 0;
          z-index: 10;
          pointer-events: none;
          animation: crt-flicker 0.15s infinite;
        }
        @keyframes crt-flicker {
          0% { opacity: 0.12; }
          50% { opacity: 0.08; }
          100% { opacity: 0.15; }
        }
        .terminal-glow {
          text-shadow: 0 0 3px currentColor;
        }
        .crt-input {
          caret-color: #34d399;
          caret-shape: block;
        }
        @media (prefers-reduced-motion: reduce) {
          .crt-screen::after {
            animation: none;
          }
        }
      `}</style>

      {/* Main Panel Viewport */}
      <div className="flex-1 flex flex-col p-4 md:p-6 overflow-hidden">
        {/* Terminal Case Shell */}
        <div
          onClick={handleTerminalClick}
          className="flex-1 crt-screen rounded-3xl border border-emerald-950 flex flex-col overflow-hidden bg-slate-950 p-4 md:p-6 relative"
        >
          
          {/* Header Status Bar */}
          <div className="border-b border-emerald-950/60 pb-3 mb-3 flex items-center justify-between text-xs text-emerald-600 font-mono tracking-wider">
            <div className="flex flex-wrap gap-x-4">
              <span>[SESSION: {session?.displayName?.toUpperCase() || 'LOADING...'}]</span>
              {session && (
                <>
                  <span>[TURN: {session.turn}]</span>
                  <span>
                    [MODE: {session.encounterState?.status === 'active'
                      ? `ENCOUNTER (${session.encounterState.name?.toUpperCase()})`
                      : 'EXPLORATION'}]
                  </span>
                </>
              )}
            </div>
            <div className="flex items-center space-x-2">
              <span className={`inline-block w-2.5 h-2.5 rounded-full ${
                connectionState === 'connected' ? 'bg-emerald-500 animate-pulse' :
                  connectionState === 'reconnecting' ? 'bg-amber-500 animate-pulse' : 'bg-rose-500'
              }`} />
              <span className="uppercase">
                {connectionState}
              </span>
            </div>
          </div>

          {/* Scrollback Log Pane */}
          <div
            ref={scrollRef}
            role="log"
            aria-label={getAriaLabel()}
            aria-live="polite"
            className="flex-1 overflow-y-auto space-y-2 pr-2 scrollbar-hide text-base md:text-lg pb-32"
          >
            {loading && log.length === 0 ? (
              <div className="text-emerald-500 font-mono terminal-glow animate-pulse">
                Initializing adventure secure link...
              </div>
            ) : (
              <>
                {log.map(entry => (
                  <div key={entry.id} className={`${getColorClass(entry.type)} leading-relaxed`}>
                    <span className="opacity-50 select-none">{getPrefix(entry.type)}</span>
                    <span className="terminal-glow select-text">
                      {entry.text}
                      {entry.imageUrl && (
                        <button
                          onClick={() => setActiveImageUrl(entry.imageUrl || null)}
                          className="ml-2 px-2 py-0.5 bg-emerald-950 border border-emerald-800 text-emerald-400 text-xs font-mono font-bold uppercase rounded cursor-pointer hover:bg-emerald-900 transition-colors"
                        >
                          View Image
                        </button>
                      )}
                    </span>
                  </div>
                ))}

                {previewThinking && (
                  <div className="text-amber-500 font-mono terminal-glow animate-pulse">
                    SYS&gt; DM is interpreting your custom action...
                  </div>
                )}

                {loading && (
                  <div className="text-emerald-500 font-mono terminal-glow animate-pulse">
                    SYS&gt; Processing next turn scene...
                  </div>
                )}

                {aiTurn && !loading && (
                  <div className="text-sky-400 font-mono terminal-glow" data-testid="terminal-ai-countdown">
                    {aiSecondsLeft === null
                      ? `SYS> ${aiTurn.hero.name} waits. Type 'go' to let ${aiTurn.hero.name} act.`
                      : `SYS> ${aiTurn.hero.name} acts in ${aiSecondsLeft}... type an action to play this turn, or 'go'.`}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Prompt Row */}
          <form onSubmit={handleFormSubmit} className="mt-4 border-t border-emerald-950/60 pt-4 flex items-center">
            <span className="text-emerald-500 font-mono font-bold mr-2 text-base md:text-lg select-none terminal-glow">
              &gt;
            </span>
            <input
              ref={inputRef}
              type="text"
              value={inputValue}
              onChange={e => setInputValue(e.target.value)}
              onKeyDown={handleInputKeyDown}
              disabled={loading || connectionState !== 'connected'}
              placeholder={actionPreviewText ? "Type cancel to undo, or confirm..." : clarification ? "Type your answer, or cancel..." : aiTurn ? `Type 'go', or what ${aiTurn.hero.name} tries...` : "What do you try? (or type 'ideas')"}
              aria-label="Terminal command"
              className="flex-1 bg-transparent text-emerald-400 font-mono border-none outline-none focus:ring-0 text-base md:text-lg crt-input"
              autoFocus
            />
          </form>
        </div>

        {/* Function Keys / Retro Action Buttons */}
        <div className={`mt-4 flex flex-wrap gap-2 justify-center font-mono text-xs ${isFullscreenMode ? 'hidden' : ''}`}>
          <button
            onClick={handleExit}
            className="px-4 py-2 border border-slate-800 bg-slate-900/60 hover:bg-slate-800 rounded-lg text-slate-300 font-bold transition-all cursor-pointer"
          >
            [Esc] Back to Map
          </button>
          <button
            onClick={handleHelp}
            className="px-4 py-2 border border-emerald-900 bg-emerald-950/30 hover:bg-emerald-950/60 rounded-lg text-emerald-400 font-bold transition-all cursor-pointer"
          >
            [F1] Help Menu
          </button>
          <button
            onClick={handleCarMode}
            className="px-4 py-2 border border-slate-800 bg-slate-900/60 hover:bg-slate-800 rounded-lg text-slate-300 font-bold transition-all cursor-pointer"
          >
            [F2] Voice Mode
          </button>
          <button
            onClick={handleClear}
            className="px-4 py-2 border border-slate-800 bg-slate-900/60 hover:bg-slate-800 rounded-lg text-slate-300 font-bold transition-all cursor-pointer"
          >
            [F3] Clear Screen
          </button>
          <button
            onClick={toggleFullscreenMode}
            className="px-4 py-2 border border-slate-800 bg-slate-900/60 hover:bg-slate-800 rounded-lg text-slate-300 font-bold transition-all cursor-pointer"
          >
            [F4] Fullscreen
          </button>
        </div>
      </div>

      {/* Lightbox Modal */}
      {activeImageUrl && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4"
          onClick={() => setActiveImageUrl(null)}
        >
          <div
            className="relative max-w-4xl max-h-[85vh] bg-slate-900 border border-slate-800 rounded-3xl p-2 flex flex-col overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            <img
              src={imgSrc(activeImageUrl)}
              alt="Adventure Scene"
              className="max-w-full max-h-[75vh] object-contain rounded-2xl"
            />
            <div className="mt-4 flex justify-between items-center px-4 pb-2">
              <span className="text-slate-400 font-mono text-xs">Adventure Scene Preview</span>
              <button
                onClick={() => setActiveImageUrl(null)}
                className="px-4 py-2 bg-rose-950 border border-rose-800 text-rose-300 text-sm font-mono font-bold rounded-xl cursor-pointer hover:bg-rose-900 transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}


    </div>
  );
};
