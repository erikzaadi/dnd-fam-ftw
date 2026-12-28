import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';

// Optional convenience prompts. Play never depends on them: every rule they carry is
// also in the server instructions and tool descriptions.

// Heroes the server plays (#376): one rule for every prompt that plays turns.
const AI_HERO_RULE = 'When the hero who is up is an AI hero (get_adventure shows activeHeroIsAi), show me the scene, say in one line that the AI hero is up next, and stop. On my next message call let_ai_hero_act, unless I say what the AI hero does: then preview that as usual. That is turn by turn, the default: one AI turn per reply. If I ask for AI turns in a row, call it with untilFamilyHero right away (and stopBeforeHeroId for an AI hero I will play myself), wait until it is done, then give me one short recap. Either way tell me every turn\'s roll, result and changes.';

const text = (value: string) => ({ messages: [{ role: 'user' as const, content: { type: 'text' as const, text: value } }] });

export const registerPrompts = (server: McpServer): void => {
  server.registerPrompt('start_adventure', {
    title: 'Start a new adventure',
    description: 'Start a new one-evening, text-only adventure from an idea.',
    argsSchema: {
      idea: z.string().max(600).optional().describe('What the adventure should be about.'),
      heroes: z.string().max(600).optional().describe('Optional: the heroes to play, e.g. "a gnome bard named Pip and an elf wizard the AI plays as healer".'),
    },
  }, ({ idea, heroes }) => text([
    `Start a new D&D adventure with the dnd-fam-ftw server${idea ? ` about: ${idea}` : ''}.`,
    heroes ? `Heroes: ${heroes}. Pass them to create_adventure as hero descriptions; a hero I say the AI plays gets playedBy "ai" (and aiRole healer, tank or helper if I name one), and at least one hero stays mine.` : 'Let the DM make the party (heroes "auto") unless I describe heroes.',
    'Use create_adventure with a fresh requestId, wait with get_operation, then tell me the origin story, introduce each hero in one line, show me the opening scene, and ask what we do.',
    'The server is the DM: never invent rolls or outcomes, and preview each of my actions before confirming it with me.',
    AI_HERO_RULE,
  ].join(' ')));

  server.registerPrompt('quick_start', {
    title: 'Quick start a surprise adventure',
    description: 'Start a new text-only adventure with a surprise world and party, no questions asked.',
  }, () => text([
    'Start a surprise D&D adventure with the dnd-fam-ftw server.',
    'Use quick_start_adventure with a fresh requestId, wait with get_operation, then tell me the origin story, introduce each hero in one line, show me the opening scene, and ask what we do.',
    'The server is the DM: never invent rolls or outcomes, and preview each of my actions before confirming it with me.',
  ].join(' ')));

  server.registerPrompt('start_guided_intro', {
    title: 'Start the guided intro adventure',
    description: 'Start the guided intro campaign for new players.',
  }, () => text([
    'I am new to dnd-fam-ftw: start the guided intro adventure.',
    'Use start_onboarding_adventure with a fresh requestId, read it with get_adventure, introduce each hero in one line, show me the opening scene, then offer two or three things the heroes could try and ask what we do.',
    'The server is the DM: never invent rolls or outcomes, and preview each of my actions before confirming it with me.',
  ].join(' ')));

  server.registerPrompt('resume_adventure', {
    title: 'Resume an adventure',
    description: 'Pick up an adventure where it left off.',
    argsSchema: {
      title: z.string().max(200).optional().describe('Name of the adventure, if known.'),
    },
  }, ({ title }) => text([
    title ? `Resume the adventure "${title}".` : 'Show my adventures with list_adventures and ask which one to resume.',
    'Read it with get_adventure, summarize where we are from the latest turns in a few sentences, show any operation still in progress, and ask what we do next.',
    AI_HERO_RULE,
    'If a hero has a trait offer waiting, read me the options and send my choice with pick_trait.',
    'If I ask to make it easier or harder, faster or slower, or to switch between one evening and an ongoing campaign, use manage_adventure set_settings.',
    'If I ask for ideas, read me the ideas from get_ideas and play the one I pick with confirm_action and its ideaId; never pick for me.',
    'If a new player joins, ask for their hero and add it with add_hero. If I ask to remove a hero, confirm its name with me first, then use remove_hero.',
    'If I ask how much we can still play today, read get_usage (free) and tell me in plain words.',
    'If I ask to share a hero\'s card, tell me anyone with the link can see it, and only on my yes make the link with hero_share_link (confirmPublic true). Sharing the whole story works the same way with adventure_share_link.',
  ].join(' ')));

  server.registerPrompt('build_campaign', {
    title: 'Build a campaign',
    description: 'Build DM Prep for a new long-lived campaign with the player, one step at a time, then start it. The MCP version of the website\'s campaign wizard.',
    argsSchema: {
      idea: z.string().max(600).optional().describe('What the campaign should be about.'),
      mode: z.enum(['apprentice', 'advanced']).optional().describe('apprentice (default): a few questions, the server drafts the rest. advanced: one question per part of the brief.'),
    },
  }, ({ idea, mode }) => text([
    `Help me build a campaign for the dnd-fam-ftw server${idea ? ` about: ${idea}` : ''}. It will be a long-lived adventure: every adventure with DM Prep is.`,
    mode === 'advanced'
      ? 'Ask me one question per step, in this order, and wait for my answer each time: world and tone (PREMISE, TONE), villain (VILLAIN), people (RECURRING NPCS, FACTIONS), places (LOCATIONS), clues and payoffs (SETUP/PAYOFF), secrets (SECRETS), and encounters (ENCOUNTER_SEEDS, in the format from DM_PREP.md). '
        + 'Any step can be skipped, or I can say "fill this in for me": then call draft_dm_prep with my answers so far and only set to that part, and show me what it wrote. Ask for difficulty and pacing before the first draft.'
      : 'Ask me for the idea (if I gave none), the difficulty (easy, normal or hard) and the pacing (cinematic, balanced, fast or zug-ma-geddon), one question at a time. Then call draft_dm_prep with a fresh requestId to write the rest, and show me the draft.',
    'Before starting, call check_dm_prep on the full DM Prep and tell me its warnings in plain words, letting me change anything I want.',
    'Only once I say yes, call create_adventure with the dmPrep, difficulty and pacing and a fresh requestId, wait with get_operation, and show me the opening.',
    'DM Prep holds the campaign\'s secrets: show it only to me, the person building the campaign, and never read it aloud to the players at the table.',
  ].join(' ')));

  server.registerPrompt('edit_campaign', {
    title: 'Change a campaign\'s DM Prep',
    description: 'Tune the DM Prep of an existing adventure between game nights.',
    argsSchema: {
      title: z.string().max(200).optional().describe('Name of the adventure, if known.'),
    },
  }, ({ title }) => text([
    title ? `Open the DM Prep of the adventure "${title}" (find it with list_adventures).` : 'Show my adventures with list_adventures and ask which one\'s DM Prep to change.',
    'Read it with get_dm_prep, summarize it for me, and ask what to change.',
    'Show me the new version, check it with check_dm_prep and tell me its warnings in plain words.',
    'Only once I say yes, save it with update_dm_prep, passing the revision from get_dm_prep. The story so far, the goal the players see and their progress stay as they are.',
    'If I want to replay this campaign another time, save it with save_campaign_template (with includeParty if I want the same heroes).',
    'DM Prep holds the campaign\'s secrets: show it only to me and never read it aloud to the players at the table.',
  ].join(' ')));
};
