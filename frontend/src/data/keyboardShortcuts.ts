import type { KeybindingSection } from '../components/KeybindingsHelp';

// Every key the play page handles, for the ? overlay. Keep in step with the handlers in
// Session.tsx, ActionDock.tsx, AiHeroTurnPanel.tsx, PartyBox.tsx, ChronicleDrawer.tsx, SessionHud.tsx and
// LevelUpCelebration.tsx.
export const PLAY_SHORTCUTS: KeybindingSection[] = [
  {
    title: 'Actions',
    bindings: [
      { key: '1 / 2 / 3 / ...', action: 'Focus an action choice (Enter picks it)' },
      { key: 'next number', action: 'Focus the action box' },
      { key: 'Enter', action: 'Send the typed action (in the action box)' },
      { key: 'Shift + Enter', action: 'New line (in the action box)' },
      { key: 'u', action: 'Unleash the typed action' },
      { key: 'd', action: 'Ask the DM the typed question, without taking a turn' },
      { key: 'g', action: 'Give me ideas (when no choices are shown)' },
      { key: 'v', action: 'Start / stop a voice action' },
      { key: 'Esc / z', action: 'Undo an action that is about to be sent' },
      { key: 'Esc', action: 'Start over (answering a question from the DM)' },
      { key: 'y', action: 'Let the AI hero act now' },
      { key: 't', action: "I'll play the AI hero this turn" },
    ],
  },
  {
    title: 'Party',
    bindings: [
      { key: 'p', action: 'Focus the party box (shows the banner)' },
      { key: '← →', action: 'Move between heroes (party box focused)' },
      { key: 'e / a', action: 'Bless / Aid the hovered or focused hero' },
      { key: 'o', action: 'Help someone (open / close)' },
      { key: 'r', action: 'Party rally (boon)' },
      { key: 'i', action: 'Show the party gear' },
    ],
  },
  {
    title: 'View',
    bindings: [
      { key: 'n', action: 'Fullscreen narration (on / off)' },
      { key: 'f', action: 'Fullscreen image (on / off)' },
      { key: 'b', action: 'Show / hide the banner' },
      { key: 'Enter / Esc', action: 'Close the level-up celebration' },
    ],
  },
  {
    title: 'Chronicle',
    bindings: [
      { key: 'c', action: 'Open / close the Chronicle' },
      { key: '← ↓ / h j', action: 'Older turn' },
      { key: '→ ↑ / l k', action: 'Newer turn' },
      { key: 'Enter', action: 'Show / hide the turn details' },
    ],
  },
  {
    title: 'Menus',
    bindings: [
      { key: 's', action: 'Open / close the settings menu' },
      { key: '↑ ↓ / k j', action: 'Move in the settings menu' },
      { key: 'q', action: 'Exit the adventure (asks first)' },
      { key: 'Esc', action: 'Close the top overlay / leave the action box' },
      { key: '?', action: 'Show / hide this help' },
    ],
  },
];

// The keys Home handles (Home.tsx), for its ? overlay.
export const HOME_SHORTCUTS: KeybindingSection[] = [
  {
    bindings: [
      { key: '← → / h l', action: 'Move between adventures' },
      { key: '↑ ↓ / k j', action: 'Move between adventures (scroll until one has focus)' },
      { key: 'Enter', action: 'Open the focused adventure' },
      { key: 'n', action: 'Start a new adventure' },
      { key: '?', action: 'Show / hide this help' },
    ],
  },
];
