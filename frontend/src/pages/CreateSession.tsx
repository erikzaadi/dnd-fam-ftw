import { ConfirmDialog } from '../components/ConfirmDialog';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useInstantStart } from '../hooks/useInstantStart';
import { Link, useNavigate } from 'react-router-dom';
import {
  FLOW_STEPS,
  answersFromTemplate,
  briefIdea,
  clearWizardAnswers,
  createSessionBody,
  defaultWizardAnswers,
  generatedParty,
  loadWizardAnswers,
  saveWizardAnswers,
  templateBody,
  templateName,
  wizardBrief,
  wizardDmPrep,
} from '../campaignWizard/wizardAnswers';
import { STORY_STEPS, STORY_STEP_IDS, isStoryStep, storyStepAnswered } from '../campaignWizard/storySteps';
import { draftsToSeeds } from '../campaignWizard/encounterDrafts';
import type { WizardAnswers, WizardFlow, WizardHeroes } from '../campaignWizard/wizardAnswers';
import { difficultyLabel, lengthLabel, pacingLabel } from '../campaignWizard/wizardOptions';
import { DifficultyField, FieldLabel, IdeaField, LengthField, PacingField } from '../components/campaignWizard/BasicsFields';
import { DmPrepCheckPanel } from '../components/campaignWizard/DmPrepCheckPanel';
import { StoryStepFields, StoryStepIcon } from '../components/campaignWizard/StoryFields';
import { FillButton } from '../components/campaignWizard/FillButton';
import { HeroesStep } from '../components/campaignWizard/HeroesStep';
import { TemplatePartyPlayers } from '../components/campaignWizard/TemplatePartyPlayers';
import { heroPlayerValue, type HeroPlayerValue } from '../lib/heroPlayer';
import { TemplatePicker } from '../components/campaignWizard/TemplatePicker';
import { applyDraft } from '../campaignWizard/fillDraft';
import { wizardKeyAction } from '../campaignWizard/wizardKeys';
import { TEXT_LIMITS, type CampaignBriefPart, type CampaignTemplate, type CampaignTemplateListResponse, type CampaignTemplateSummary, type DraftCampaignBriefResult, type TemplateHero } from '@dnd-fam-ftw/shared';
import { DmFooter } from '../components/DmFooter';
import { InstantStartLoader } from '../components/InstantStartLoader';
import { SetupTutorialOverlay } from '../components/SetupTutorialOverlay';
import { SaveTemplateButton } from '../components/SaveTemplateButton';
import { postTemplate } from '../lib/campaignTemplates';
import { SiteHeader } from '../components/SiteHeader';
import { WizardPicture, WizardProgress } from '../components/wizard/WizardParts';
import { useAuth } from '../contexts/AuthContext';
import { loadFirstRunPreferences } from '../firstRun/firstRunPreferences';
import { NEW_SESSION_TUTORIAL_KEY, useSetupTutorial } from '../hooks/useSetupTutorial';
import { apiFetch } from '../lib/api';
import { isOverlayKey } from '../lib/keyboard';
import { Tooltip } from '../components/Tooltip';
import type { AdventureFormat, GameMode } from '../types';

// The campaign wizard (/create-session): pick Apprentice or Grognard (flow id 'advanced'), answer one question
// per screen, review, create. Answers stay in this browser (per realm) until the adventure
// is created. EditCampaign.tsx opens the Advanced steps on an existing adventure instead.

const DM_PREP_EXPLAINED = 'DM Prep is the secret campaign plan: villains, places, clues and surprises that only the AI Dungeon Master reads. Players discover it as they play.';

const FLOW_CARDS: Array<{ id: WizardFlow; title: string; description: string; picture: string }> = [
  {
    id: 'apprentice',
    title: 'Apprentice',
    description: 'Answer a few quick questions. The AI Dungeon Master plans the rest.',
    picture: '/images/campaign_wizard/apprentice.webp',
  },
  {
    id: 'advanced',
    title: 'Grognard',
    // The DM Prep explanation comes on the Basics step and on Review; the cards stay short and even.
    description: 'Plan villains, places and secrets yourself. Always a long-lived world.',
    picture: '/images/campaign_wizard/advanced.webp',
  },
  {
    // Shown only when the realm has templates (#159).
    id: 'template',
    title: 'From a template',
    description: 'Start from a campaign this realm saved. Use it as is, or change it first.',
    picture: '/images/campaign_wizard/header.webp',
  },
];

const STEP_TITLES: Record<string, string> = {
  idea: 'What is the adventure about?',
  difficulty: 'How hard should it be?',
  pacing: 'How fast should danger come?',
  length: 'One evening or a long-lived world?',
  heroes: 'Who are the heroes?',
  basics: 'The basics',
  review: 'Ready to create',
  template: 'Pick a template',
};

// tabIndex -1: focus moves here after Next and Back, so keyboard and screen reader users land on the new step.
const Heading = ({ children }: { children: ReactNode }) => (
  <h2 tabIndex={-1} className="text-2xl font-black uppercase italic tracking-tighter text-white outline-none">{children}</h2>
);

// A key hint shown with a mouse-sized screen, like the action badges on the play page.
const KeyHint = ({ label }: { label: string }) => (
  <span aria-hidden="true" className="hidden md:flex h-5 min-w-5 items-center justify-center rounded-full border border-slate-700 bg-slate-900 px-1.5 text-xs font-semibold text-slate-400">
    {label}
  </span>
);

const SummaryTile = ({ label, value }: { label: string; value: string }) => (
  <div className="rounded-2xl border-2 border-slate-800 bg-slate-900/70 px-4 py-3">
    <p className="text-xs font-black uppercase tracking-widest text-amber-300">{label}</p>
    <p className="mt-1 text-sm font-semibold text-white">{value}</p>
  </div>
);

// The adventure or campaign template (#161) being edited, and the answers read from it.
export type CampaignEdit = ({ sessionId: string; templateId?: undefined } | { templateId: string; sessionId?: undefined }) & {
  revision: number;
  displayName: string;
  adventureFormat: AdventureFormat;
  // The DM Prep as stored: saved again only when the steps change it.
  dmPrep: string;
  answers: WizardAnswers;
  // A template's ready party, if it has one: its Review step chooses who plays each hero (#376).
  party?: TemplateHero[];
};

const samePlayer = (hero: TemplateHero, value: HeroPlayerValue): boolean =>
  (hero.playedBy === 'ai') === (value.playedBy === 'ai') && (value.playedBy !== 'ai' || hero.aiRole === value.aiRole);

const flowLabel = (answers: WizardAnswers): string => {
  if (answers.flow === 'template') {
    return 'From a template';
  }
  if (answers.flow === 'apprentice') {
    return 'Apprentice';
  }
  return answers.fromTemplate ? `Grognard, from ${answers.fromTemplate.name}` : 'Grognard';
};

const OTHER_NOTES_HINT = 'Anything else for the AI Dungeon Master that no step asks about. It is added to the DM Prep as written.';

export const CampaignWizard = ({ realm, preferredPace, edit }: { realm: string; preferredPace: GameMode; edit?: CampaignEdit }) => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { handleInstantStart, instantStartLoading, startError } = useInstantStart();
  const [answers, setAnswers] = useState<WizardAnswers>(() => edit?.answers ?? loadWizardAnswers(realm, preferredPace));
  const [isLoading, setIsLoading] = useState(false);
  // A rolled party skips Assemble Heroes: the opening scene is written behind a loader.
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [partyPlayers, setPartyPlayers] = useState<HeroPlayerValue[]>(() => (edit?.party ?? []).map(heroPlayerValue));
  const tutorial = useSetupTutorial(NEW_SESSION_TUTORIAL_KEY, [
    {
      id: 'flows',
      selector: '[data-tutorial="campaign-wizard-flows"]',
      title: 'Two ways to start',
      body: 'Apprentice asks a few quick questions and lets the AI plan the rest. Grognard lets you write the secret campaign plan yourself.',
      placement: 'bottom',
    },
    {
      id: 'next-button',
      selector: '[data-tutorial="create-session-next"]',
      title: 'One step at a time',
      body: 'Walk through the steps, then create the adventure and assemble the heroes. Your answers are kept if you leave and come back.',
      placement: 'top',
    },
  ]);

  // Edits of an existing adventure are not kept in the browser: they load from the adventure.
  const editing = edit !== undefined;

  // The realm's templates (#159), null while loading. The template card shows only when
  // there are some.
  const [templates, setTemplates] = useState<CampaignTemplateSummary[] | null>(null);
  useEffect(() => {
    if (editing) {
      return;
    }
    let cancelled = false;
    const load = async (): Promise<CampaignTemplateSummary[]> => {
      const res = await apiFetch('/campaign-templates');
      const data = res.ok ? await res.json() as Partial<CampaignTemplateListResponse> : {};
      return Array.isArray(data.templates) ? data.templates : [];
    };
    load()
      .catch(() => [])
      .then(list => {
        if (!cancelled) {
          setTemplates(list);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [editing]);
  const hasTemplates = (templates?.length ?? 0) > 0;
  const flowCards = FLOW_CARDS.filter(card => card.id !== 'template' || hasTemplates);
  const templatePicked = !!answers.templateId && !!templates?.some(template => template.id === answers.templateId);
  useEffect(() => {
    if (!editing) {
      saveWizardAnswers(realm, answers);
    }
  }, [realm, answers, editing]);

  const steps = FLOW_STEPS[answers.flow];
  const onChoice = answers.step < 0;
  const stepId = onChoice ? null : steps[answers.step].id;
  const isReview = stepId === 'review';
  const onTemplateStep = stepId === 'template';
  const storyStep = stepId && isStoryStep(stepId) ? stepId : null;
  const dmPrep = wizardDmPrep(answers);
  const builtBrief = wizardBrief(answers);
  const encounters = draftsToSeeds(answers.story.encounterDrafts);
  const update = (patch: Partial<WizardAnswers>) => setAnswers(current => ({ ...current, ...patch }));
  const updateHeroes = (patch: Partial<WizardHeroes>) => setAnswers(current => ({ ...current, heroes: { ...current.heroes, ...patch } }));
  const party = generatedParty(answers);
  const startsRightAway = !edit && party.length > 0;
  // Generating heroes waits for a rolled party before moving on.
  const heroesPending = stepId === 'heroes' && answers.heroes.generate && answers.heroes.party.length === 0;
  // A draft fills the answers as they are when it arrives, so text typed meanwhile is kept.
  const fillFromDraft = (result: DraftCampaignBriefResult, only: CampaignBriefPart[]) =>
    setAnswers(current => ({ ...current, story: applyDraft(current.story, briefIdea(current), result, only) }));

  const startOver = () => {
    clearWizardAnswers(realm);
    setAnswers(defaultWizardAnswers(preferredPace));
    setError(null);
  };

  // startNow: with a rolled party, start the adventure and open the game, skipping
  // Assemble Heroes. Without one, or if adding the party or starting fails, the wizard
  // opens Assemble Heroes, where the party can be fixed and the adventure begun.
  const createAdventure = async (startNow: boolean) => {
    setIsLoading(true);
    setError(null);
    const res = await apiFetch('/session/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(createSessionBody(answers)),
    });
    const data = await res.json().catch(() => ({}));
    const fail = (message: string) => {
      setIsLoading(false);
      setError(message);
    };
    if (res.status === 429) {
      fail(data.message ?? 'The AI is busy, please try again.');
      return;
    }
    if (res.status === 403 && data.error === 'session_limit') {
      fail(data.message ?? 'Session limit reached for this group.');
      return;
    }
    if (!res.ok || !data.id) {
      fail(data.message ?? 'Something went wrong. Try again in a moment.');
      return;
    }
    // Stays loading until the page changes, so the adventure cannot be created twice.
    let partyAdded = false;
    if (party.length > 0) {
      // The adventure exists either way: Assemble Heroes opens with whatever party it has,
      // where heroes can still be made by hand if adding the rolled ones failed.
      partyAdded = await apiFetch('/character/create-party', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: data.id, heroes: party }),
      }).then(partyRes => partyRes.ok, () => false);
    }
    clearWizardAnswers(realm);
    if (startNow && partyAdded) {
      setIsStarting(true);
      const started = await apiFetch(`/session/${data.id}/start`, { method: 'POST' })
        .then(startRes => startRes.ok, () => false);
      navigate(started ? `/session/${data.id}` : `/session/${data.id}/assembly`);
      return;
    }
    navigate(`/session/${data.id}/assembly`);
  };

  // Where Cancel and a save go back to: the templates page for a template, else Home.
  const leaveEditor = () => {
    if (edit?.sessionId) {
      navigate('/', { state: { editAdventure: edit.sessionId } });
    } else {
      navigate('/templates');
    }
  };
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [generatedPrep, setGeneratedPrep] = useState<string>();
  const regenerate = async () => {
    setConfirmRegen(false);
    if (!edit?.sessionId || isLoading) {
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const response = await apiFetch(`/session/${edit.sessionId}/regenerate-dm-prep`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          difficulty: answers.difficulty,
          gameMode: answers.gameMode,
          worldDescription: answers.idea.trim() || undefined,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.dmPrep) {
        setError(data.message ?? 'Could not regenerate the plan. Try again later.');
        return;
      }
      // Regeneration already persisted this brief and its encounter seeds.
      setGeneratedPrep(data.dmPrep);
      update({ dmPrep: data.dmPrep, dmPrepEdited: true });
    } catch {
      setError('Could not regenerate the plan. Try again later.');
    } finally {
      setIsLoading(false);
    }
  };

  // Saves through the edit dialog's PATCH (or the template's), against the revision it was
  // opened at, so a change made elsewhere meanwhile is refused rather than overwritten.
  const saveChanges = async (target: CampaignEdit) => {
    setIsLoading(true);
    setError(null);
    const dmPrep = wizardDmPrep(answers).trim();
    const idea = answers.idea.trim();
    const path = target.templateId
      ? `/campaign-templates/${encodeURIComponent(target.templateId)}`
      : `/session/${target.sessionId}`;
    const res = await apiFetch(path, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        difficulty: answers.difficulty,
        gameMode: answers.gameMode,
        // A template keeps an emptied idea empty; an adventure keeps its world.
        ...(idea || target.templateId ? { worldDescription: idea } : {}),
        ...(dmPrep !== (generatedPrep ?? target.dmPrep).trim() ? { dmPrep } : {}),
        ...(target.party && target.party.some((hero, index) => !samePlayer(hero, partyPlayers[index]))
          ? { partyPlayers: partyPlayers.map(value => (value.playedBy === 'ai' ? value : { playedBy: 'family' })) }
          : {}),
        expectedRevision: target.revision,
      }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setIsLoading(false);
    if (!res?.ok) {
      setError(data.message ?? 'Something went wrong. Try again in a moment.');
      return;
    }
    leaveEditor();
  };

  // "Modify before creating": the Grognard steps filled in from the picked template.
  const modifyTemplate = async () => {
    if (!answers.templateId) {
      return;
    }
    setIsLoading(true);
    setError(null);
    const res = await apiFetch(`/campaign-templates/${encodeURIComponent(answers.templateId)}`).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setIsLoading(false);
    if (!res?.ok) {
      setError((data as { message?: string }).message ?? 'This template could not be opened. Try again in a moment.');
      return;
    }
    setAnswers(current => answersFromTemplate(data as CampaignTemplate, current));
  };

  // Grognard from a template: Back on its first step returns to the picker, the same template picked.
  const backToPicker = !edit && !!answers.fromTemplate && answers.flow === 'advanced' && answers.step === 0;
  const back = () => {
    if (onChoice) {
      navigate('/');
      return;
    }
    update(backToPicker ? { flow: 'template', step: 0, templateId: answers.fromTemplate?.id } : { step: answers.step - 1 });
  };

  const pickFlow = (flow: WizardFlow) => {
    if (flow === 'template' && !hasTemplates) {
      return;
    }
    update({ flow, fromTemplate: undefined });
  };

  const next = () => {
    if (onTemplateStep) {
      if (templatePicked) {
        void createAdventure(false);
      }
      return;
    }
    if (isReview) {
      void (edit ? saveChanges(edit) : createAdventure(startsRightAway));
      return;
    }
    update({ step: answers.step + 1 });
  };

  // Keyboard: Enter goes Next (Ctrl/Cmd+Enter from a text box), 1 and 2 pick a flow (wizardKeys.ts).
  const nextRef = useRef(next);
  const pickFlowRef = useRef(pickFlow);
  useEffect(() => {
    nextRef.current = next;
    pickFlowRef.current = pickFlow;
  });
  // The setup tutorial shows only when creating, and keeps the keys while it is up.
  const keysPaused = confirmRegen || instantStartLoading || isLoading || isStarting || heroesPending || (!editing && tutorial.step !== null);
  useEffect(() => {
    if (keysPaused) {
      return;
    }
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isOverlayKey(e)) {
        return;
      }
      const action = wizardKeyAction(e, onChoice);
      if (!action) {
        return;
      }
      e.preventDefault();
      if (action.type === 'next') {
        nextRef.current();
      } else {
        pickFlowRef.current(action.flow);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [keysPaused, onChoice]);

  // After Next, Back or a jump on the progress bar, focus moves to the new step's heading.
  const stepPanelRef = useRef<HTMLDivElement>(null);
  const shownStepRef = useRef(answers.step);
  useEffect(() => {
    if (shownStepRef.current === answers.step) {
      return;
    }
    shownStepRef.current = answers.step;
    stepPanelRef.current?.querySelector<HTMLElement>('h2')?.focus();
  }, [answers.step]);

  const nextLabel = (() => {
    if (onTemplateStep) {
      return isLoading ? 'Forging...' : 'Create adventure';
    }
    if (isReview) {
      return isLoading ? (edit ? 'Saving...' : 'Forging...') : (edit ? 'Save changes' : startsRightAway ? 'Create and start' : 'Create adventure');
    }
    return storyStep && !storyStepAnswered(answers.story, storyStep) ? 'Skip' : 'Next';
  })();

  const summary = (
    <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-1 lg:grid-cols-2">
      <SummaryTile label="Idea" value={answers.idea.trim() || 'The AI Dungeon Master picks a world'} />
      <SummaryTile label="Difficulty" value={difficultyLabel(answers.difficulty)} />
      <SummaryTile label="Pacing" value={pacingLabel(answers.gameMode)} />
      <SummaryTile label="Length" value={edit ? lengthLabel(edit.adventureFormat) : answers.flow === 'advanced' ? 'Long-lived world' : lengthLabel(answers.length)} />
      {answers.flow === 'apprentice' && !edit && (
        <SummaryTile label="Heroes" value={party.length > 0 ? party.map(hero => (hero.playedBy === 'ai' && hero.aiRole ? `${hero.name} (AI ${hero.aiRole})` : hero.name)).join(', ') : 'Made on Assemble Heroes'} />
      )}
    </div>
  );

  return (
    <div className="h-screen bg-slate-950 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-slate-900 via-slate-950 to-slate-950 text-white flex flex-col overflow-hidden">
      <SiteHeader />
      {confirmRegen && (
        <ConfirmDialog
          message="Regenerate with AI? This uses realm credits and immediately replaces the saved plan and your draft. Cancel in the editor will not undo it."
          onConfirm={regenerate}
          onCancel={() => setConfirmRegen(false)}
        />
      )}
      {(isStarting || instantStartLoading) && <InstantStartLoader />}
      {!editing && (
        <SetupTutorialOverlay
          step={tutorial.step}
          stepNumber={tutorial.stepNumber}
          totalSteps={tutorial.totalSteps}
          onAdvance={tutorial.advance}
          onDismiss={tutorial.dismiss}
        />
      )}
      <div className="flex-1 overflow-y-auto px-3 py-4 sm:px-5 sm:py-6 min-h-0">
        <div className="relative z-[10] mx-auto flex w-full max-w-6xl flex-col overflow-hidden rounded-[32px] border-2 border-slate-800 bg-slate-950 shadow-2xl md:grid md:min-h-[640px] md:grid-cols-[360px_minmax(0,1fr)] xl:grid-cols-[420px_minmax(0,1fr)]">
          <div className="relative h-44 overflow-hidden border-b border-slate-800 bg-slate-900 md:h-auto md:border-b-0 md:border-r">
            <WizardPicture src="/images/campaign_wizard/header.webp" className="absolute inset-0 h-full w-full object-cover animate-ken-burns" />
            <div className="absolute bottom-4 left-4 right-4 rounded-2xl bg-slate-950/50 p-3 shadow-2xl backdrop-blur-md md:bottom-7 md:left-7 md:right-7">
              <h1 className="text-3xl font-display font-black uppercase italic tracking-tighter text-amber-300 drop-shadow-[0_3px_8px_rgba(0,0,0,0.95)] md:text-5xl">{edit ? 'Edit the Plan' : onChoice ? 'New adventure' : 'New Journey'}</h1>
              <p className="mt-1 max-w-sm text-sm font-bold leading-snug text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] md:text-base">
                {onChoice ? 'Pick how much you want to plan.' : `${edit ? edit.displayName : flowLabel(answers)}: step ${answers.step + 1} of ${steps.length}`}
              </p>
            </div>
          </div>

          <div className="flex min-h-0 flex-col">
            <div className="flex min-h-[60px] items-center justify-between gap-3 border-b border-slate-800 px-5 py-4 md:px-7">
              {onChoice
                ? <span className="text-xs font-black uppercase tracking-widest text-slate-500">Choose a flow</span>
                : <WizardProgress labels={steps.map(step => step.label)} current={answers.step} onSelect={step => update({ step })} />}
              {/* Nothing to start over on the flow choice, so Start over shows once a flow is picked. */}
              {(edit || !onChoice) && (
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={edit ? leaveEditor : startOver}
                  className="rounded-xl px-3 py-2 text-xs font-black uppercase tracking-widest text-slate-500 transition-colors hover:bg-slate-900 hover:text-slate-300"
                >
                  {edit ? 'Cancel' : 'Start over'}
                </button>
              )}
            </div>

            <div ref={stepPanelRef} className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5 md:px-7 md:py-7">
              {onChoice && (
                <>
                  <Heading>How do you want to start?</Heading>
                  <div data-tutorial="campaign-wizard-flows" className="grid gap-3 sm:grid-cols-2 md:grid-cols-1 lg:grid-cols-2">
                    <button
                      type="button"
                      disabled={instantStartLoading}
                      onClick={handleInstantStart}
                      className="flex flex-col overflow-hidden rounded-2xl border-2 border-violet-700 bg-violet-950/40 text-left hover:border-amber-500"
                    >
                      <WizardPicture src="/images/default_scene.webp" className="aspect-[5/2] w-full object-cover" />
                      <span className="px-4 pt-3 text-sm font-black uppercase tracking-widest text-amber-300">Roll the Bones</span>
                      <span className="px-4 pb-4 pt-1 text-sm text-slate-300">The AI picks the world and the heroes. You're playing in a minute.</span>
                    </button>
                    {flowCards.map((card, index) => (
                      <button
                        key={card.id}
                        type="button"
                        onClick={() => pickFlow(card.id)}
                        aria-pressed={answers.flow === card.id}
                        className={`relative flex flex-col overflow-hidden rounded-2xl border-2 text-left transition-all ${answers.flow === card.id ? 'border-amber-500 bg-amber-600/15 text-white' : 'border-slate-700 bg-slate-900/70 text-slate-400 hover:border-slate-500'}`}
                      >
                        {/* A fixed 5:2 box (the pictures are made at 1536x614) so the whole scene shows at any width. */}
                        <WizardPicture src={card.picture} className="aspect-[5/2] w-full shrink-0 object-cover" />
                        <span className="absolute left-2 top-2"><KeyHint label={String(index + 1)} /></span>
                        <span className="block px-4 pt-3 text-sm font-black uppercase tracking-widest text-amber-300">{card.title}</span>
                        <span className="block px-4 pb-4 pt-1 text-sm leading-snug">{card.description}</span>
                      </button>
                    ))}
                  </div>
                  {!user?.deviceSession && <Link to="/templates" className="inline-block text-amber-300 underline">Manage templates</Link>}
                  {startError && (
                    <p role="alert" className="text-sm text-rose-300">
                      {startError.message}
                      {startError.realmLink && <Link to="/settings" className="ml-2 text-amber-300 underline">Your Realm</Link>}
                    </p>
                  )}
                </>
              )}

              {stepId && stepId !== 'review' && !storyStep && <Heading>{STEP_TITLES[stepId]}</Heading>}

              {storyStep && (
                <>
                  <div className="flex items-center gap-3">
                    <StoryStepIcon step={storyStep} />
                    <Heading>{STORY_STEPS[storyStep].title}</Heading>
                  </div>
                  <FillButton key={storyStep} answers={answers} steps={[storyStep]} label="Fill this in for me" onDrafted={fillFromDraft} />
                  <StoryStepFields
                    step={storyStep}
                    story={answers.story}
                    onChange={patch => setAnswers(current => ({ ...current, story: { ...current.story, ...patch } }))}
                  />
                </>
              )}

              {onTemplateStep && (
                <TemplatePicker
                  templates={templates}
                  selectedId={answers.templateId}
                  onSelect={templateId => update({ templateId })}
                  onModify={() => void modifyTemplate()}
                  busy={isLoading}
                />
              )}

              {stepId === 'idea' && <IdeaField value={answers.idea} onChange={idea => update({ idea })} />}
              {stepId === 'difficulty' && <DifficultyField value={answers.difficulty} onChange={difficulty => update({ difficulty })} />}
              {stepId === 'pacing' && <PacingField value={answers.gameMode} preferred={preferredPace} onChange={gameMode => update({ gameMode })} />}
              {stepId === 'length' && <LengthField value={answers.length} onChange={length => update({ length })} />}
              {stepId === 'heroes' && <HeroesStep value={answers.heroes} onChange={updateHeroes} />}

              {stepId === 'basics' && (
                <>
                  <p className="rounded-2xl border border-purple-900/40 bg-purple-950/20 px-4 py-3 text-sm text-purple-100/80">
                    {DM_PREP_EXPLAINED} {edit?.templateId
                      ? 'Changes go only into this template, never into adventures already started from it.'
                      : edit
                        ? 'Changes shape what comes next: the story so far and the heroes\' progress stay.'
                        : 'Grognard adventures are long-lived worlds that keep going across game nights.'}
                  </p>
                  <IdeaField value={answers.idea} onChange={idea => update({ idea })} />
                  <DifficultyField value={answers.difficulty} onChange={difficulty => update({ difficulty })} />
                  <PacingField value={answers.gameMode} preferred={preferredPace} onChange={gameMode => update({ gameMode })} />
                </>
              )}

              {isReview && (
                <>
                  <Heading>{STEP_TITLES.review}</Heading>
                  {summary}
                  {edit?.templateId && edit.party && edit.party.length > 0 && (
                    <TemplatePartyPlayers
                      party={edit.party}
                      players={partyPlayers}
                      disabled={isLoading}
                      onChange={(index, value) => setPartyPlayers(current => current.map((player, at) => (at === index ? value : player)))}
                    />
                  )}
                  {answers.flow === 'apprentice' ? (
                    <>
                      <p className="text-sm text-slate-400">
                        The AI Dungeon Master plans the story in the background once the adventure is created. {party.length > 0
                          ? 'Create and start opens the game with these heroes. To change them first, choose Edit heroes first.'
                          : 'Next you assemble the heroes.'}
                      </p>
                      {startsRightAway && (
                        <button
                          type="button"
                          onClick={() => void createAdventure(false)}
                          disabled={isLoading}
                          className="text-sm font-bold text-amber-300 underline underline-offset-4 transition-colors hover:text-amber-200 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          Edit heroes first
                        </button>
                      )}
                    </>
                  ) : (
                    <div className="space-y-3 rounded-2xl border border-purple-900/40 bg-purple-950/10 p-4">
                      {encounters.length > 0 && (
                        <div className="grid gap-2 sm:grid-cols-2" data-testid="wizard-encounters">
                          {encounters.map((seed, index) => (
                            <div key={index} className="rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2">
                              <p className="text-sm font-black text-white">{seed.name || 'Unnamed encounter'}</p>
                              <p className="text-xs text-slate-400">{seed.enemies.map(enemy => `${enemy.name} (${enemy.role})`).join(', ') || 'No enemies yet'}</p>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="space-y-2">
                        <FieldLabel label="Other notes" hint={OTHER_NOTES_HINT} />
                        <textarea
                          aria-label="Other notes"
                          value={answers.story.otherNotes}
                          onChange={event => setAnswers(current => ({ ...current, story: { ...current.story, otherNotes: event.target.value } }))}
                          maxLength={TEXT_LIMITS.campaignAnswer}
                          className="h-24 w-full resize-y rounded-[20px] border-2 border-slate-800 bg-black/40 p-4 text-sm outline-none focus:border-amber-500/50"
                        />
                      </div>
                      <p className="text-xs font-black uppercase tracking-[0.2em] text-purple-300">DM Prep</p>
                      <p className="text-sm text-purple-100/80">{DM_PREP_EXPLAINED} It is built from your story answers. Edit it as you like, or leave it empty and the AI writes it.</p>
                      {!answers.dmPrepEdited && (
                        <FillButton answers={answers} steps={STORY_STEP_IDS} label="Fill in everything I skipped" onDrafted={fillFromDraft} />
                      )}
                      {edit?.sessionId && (
                        <button type="button" disabled={isLoading} onClick={() => setConfirmRegen(true)} className="rounded-xl bg-purple-900 px-4 py-3 font-bold hover:bg-purple-800 disabled:opacity-50">
                          Regenerate
                        </button>
                      )}
                      <textarea
                        disabled={isLoading}
                        aria-label="DM Prep"
                        placeholder="Example: PREMISE: the moon key is missing. VILLAIN: the Lantern Witch wants it. SECRETS: Mira knows the gate password..."
                        value={dmPrep}
                        onChange={event => update({ dmPrep: event.target.value, dmPrepEdited: true })}
                        maxLength={TEXT_LIMITS.dmPrep}
                        className="h-56 w-full resize-y rounded-[20px] border-2 border-purple-900/40 bg-black/40 p-4 font-mono text-sm text-slate-200 outline-none placeholder-slate-600 focus:border-purple-500/50"
                      />
                      {answers.dmPrepEdited && dmPrep !== builtBrief && (
                        <button
                          type="button"
                          onClick={() => update({ dmPrep: '', dmPrepEdited: false })}
                          className="rounded-xl border-2 border-purple-900/60 px-4 py-2 text-xs font-black uppercase tracking-widest text-purple-200 transition-colors hover:border-purple-500/60"
                        >
                          Rebuild from my answers
                        </button>
                      )}
                      <DmPrepCheckPanel dmPrep={dmPrep} />
                      {!edit && (
                        <SaveTemplateButton
                          defaultName={templateName(answers)}
                          save={name => postTemplate('/campaign-templates', templateBody(answers, name))}
                          disabled={dmPrep.trim() === ''}
                          disabledHint="Add some DM Prep to save this campaign as a template."
                        />
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            {error && (
              <div className="flex items-center justify-between gap-4 border-t border-rose-900/50 bg-rose-950/40 px-5 py-3 text-sm text-rose-300 md:px-7">
                <span>{error}</span>
                <button type="button" onClick={() => setError(null)} aria-label="Dismiss error" className="font-black text-rose-500 hover:text-rose-200">✕</button>
              </div>
            )}
            <div className="flex items-center gap-3 border-t border-slate-800 px-5 py-4 md:px-7">
              <button
                type="button"
                // On the flow choice, Back leaves the wizard the same way as the header arrow.
                onClick={back}
                disabled={isLoading || (editing && answers.step === 0)}
                className="rounded-2xl border-2 border-slate-700 bg-slate-900 px-5 py-3 text-sm font-black uppercase tracking-widest text-slate-300 transition-colors disabled:cursor-not-allowed disabled:opacity-40"
              >
                Back
              </button>
              <div className="relative min-w-0 flex-1">
                <button
                  type="button"
                  data-tutorial="create-session-next"
                  onClick={next}
                  disabled={isLoading || heroesPending || (onTemplateStep && !templatePicked)}
                  className="min-h-12 w-full rounded-2xl bg-amber-600 px-5 py-3 text-sm font-black uppercase italic tracking-widest text-white shadow-[0_5px_0_rgb(146,64,14)] transition-colors hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {nextLabel}
                </button>
                <span className="absolute -left-2.5 -top-2.5">
                  <Tooltip content="Next [Enter, or Ctrl/Cmd+Enter in a text box]" position="top" portal wrapperClassName="inline-flex">
                    <KeyHint label="↵" />
                  </Tooltip>
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
      <DmFooter />
    </div>
  );
};

export const CreateSession = () => {
  const { user } = useAuth();
  const realm = user?.namespaceId ?? 'local';
  const preferredPace = useMemo(() => loadFirstRunPreferences().preferredGameMode, []);
  // Keyed by realm: switching realms loads that realm's stored answers.
  return <CampaignWizard key={realm} realm={realm} preferredPace={preferredPace} />;
};
