import { DEFAULT_AI_HERO_ROLE, isAiHero } from '@dnd-fam-ftw/shared';
import { partyHealOf } from '../lib/healingTarget.js';
import type { Character, Choice, SessionState, Stat } from '../types.js';

// Which idea an AI hero plays (#376), by a fixed rule per role. Pure: the same ideas and
// the same scene always give the same pick.
//   healer: heal or revive a downed or hurt ally (below half HP) first, then bless or aid, then the rest
//   helper: a combo with the next family hero, then aid, then the rest
//   tank:   in a fight an attack on an enemy, otherwise the hero's top stat, then the rest
// Never a riddle answer: those are for the family.

const AID_RE = /(?<![\w-])(bless|blessing|aid|aiding|help|helping|protect|protecting|shield|shielding|guard|guarding|boost|boosting|inspire|inspiring|encourage|encouraging|steady|steadying|support|supporting|cheer|cheering|cover|covering|distract|distracting)(?![\w-])/i;
const ATTACK_RE = /(?<![\w-])(attack|attacks|attacking|strike|strikes|striking|hit|hits|hitting|charge|charges|charging|slash|slashes|slashing|smash|smashes|smashing|bash|bashes|bashing|swing|swings|swinging|stab|stabs|stabbing|punch|punches|punching|tackle|tackles|tackling|fight|fights|fighting|block|blocks|blocking|shove|shoves|shoving)(?![\w-])/i;

type PickScene = Pick<SessionState, 'party' | 'encounterState'>;

const mentions = (label: string, name: string): boolean => {
  const first = name.trim().split(/\s+/)[0];
  const lower = label.toLowerCase();
  return lower.includes(name.toLowerCase()) || (first.length > 2 && lower.includes(first.toLowerCase()));
};

const isHurt = (hero: Character): boolean => hero.status === 'downed' || hero.hp < hero.max_hp / 2;

// The family hero who acts after this one: party order, skipping downed heroes and other AI heroes.
export const nextFamilyHero = (party: Character[], heroId: string): Character | undefined => {
  const start = party.findIndex(member => member.id === heroId);
  for (let step = 1; step <= party.length; step++) {
    const member = party[(start + step) % party.length];
    if (member.id !== heroId && member.status !== 'downed' && !isAiHero(member)) {
      return member;
    }
  }
  return undefined;
};

const topStat = (hero: Character): Stat => {
  const order: Stat[] = ['might', 'magic', 'mischief'];
  return order.reduce((best, stat) => (hero.stats[stat] > hero.stats[best] ? stat : best), order[0]);
};

// Tiers in order; the first tier with a playable idea wins, in the ideas' own order.
const tiersFor = (hero: Character, scene: PickScene): Array<(choice: Choice) => boolean> => {
  const role = hero.aiRole ?? DEFAULT_AI_HERO_ROLE;
  if (role === 'healer') {
    const hurt = scene.party.filter(member => member.id !== hero.id && isHurt(member));
    const heals = (choice: Choice) => !!partyHealOf(choice.label, { ...scene, activeCharacterId: hero.id });
    return [
      ...(hurt.length > 0 ? [
        (choice: Choice) => heals(choice) && hurt.some(member => mentions(choice.label, member.name)),
        heals,
      ] : []),
      choice => AID_RE.test(choice.label) || choice.flavor === 'combo',
    ];
  }
  if (role === 'helper') {
    const next = nextFamilyHero(scene.party, hero.id);
    return [
      ...(next ? [(choice: Choice) => choice.flavor === 'combo' && !!choice.helperCharacterName && mentions(choice.helperCharacterName, next.name)] : []),
      choice => choice.flavor === 'combo',
      choice => AID_RE.test(choice.label),
    ];
  }
  const encounter = scene.encounterState;
  const enemies = encounter?.status === 'active' ? encounter.enemies.filter(enemy => enemy.status === 'active') : [];
  return [
    ...(enemies.length > 0 ? [
      (choice: Choice) => enemies.some(enemy => mentions(choice.label, enemy.name)) && ATTACK_RE.test(choice.label),
      (choice: Choice) => ATTACK_RE.test(choice.label) || enemies.some(enemy => mentions(choice.label, enemy.name)),
    ] : []),
    choice => choice.stat === topStat(hero),
  ];
};

export const pickAiHeroIdea = (choices: Choice[], hero: Character, scene: PickScene): Choice | undefined => {
  const playable = choices.filter(choice => choice.id !== undefined && choice.kind !== 'riddle_answer' && choice.riddleAnswer === undefined);
  for (const fits of tiersFor(hero, scene)) {
    const match = playable.find(fits);
    if (match) {
      return match;
    }
  }
  return playable[0];
};
