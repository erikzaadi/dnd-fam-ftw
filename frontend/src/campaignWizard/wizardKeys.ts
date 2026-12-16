import { hasCommandModifier, isInteractiveTarget, isTypingTarget } from '../lib/keyboard';
import type { WizardFlow } from './wizardAnswers';

interface WizardKeyEvent {
  key: string;
  target: EventTarget | null;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  getModifierState?: (key: 'AltGraph') => boolean;
}

export type WizardKeyAction = { type: 'next' } | { type: 'flow'; flow: WizardFlow } | null;

const FLOW_KEYS: Record<string, WizardFlow> = { '1': 'apprentice', '2': 'advanced', '3': 'template' };

// What a key press does in the campaign wizard:
// - Enter goes Next, except in a text box (where it adds a line) or on a button or link (which
//   acts on Enter itself). Ctrl/Cmd+Enter goes Next from anywhere, text boxes included.
// - On "How do you want to start?", 1 picks Apprentice, 2 Grognard and 3 a template (when shown).
// There is no Back key: Alt+Left is the browser's own Back, and Backspace is too easy to hit.
export const wizardKeyAction = (e: WizardKeyEvent, onChoice: boolean): WizardKeyAction => {
  if (e.key === 'Enter') {
    if (e.shiftKey || e.altKey) {
      return null;
    }
    if (e.ctrlKey || e.metaKey) {
      return { type: 'next' };
    }
    return isInteractiveTarget(e.target) ? null : { type: 'next' };
  }
  const flow = FLOW_KEYS[e.key];
  if (flow && onChoice && !hasCommandModifier(e) && !isTypingTarget(e.target)) {
    return { type: 'flow', flow };
  }
  return null;
};
