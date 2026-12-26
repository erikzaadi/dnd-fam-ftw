import type { Character, SessionState } from '../types.js';
import { HEALING_ACTION_RE } from './textUtils.js';

// Whether an action heals the party, decided by who the healing word is for and not by the
// word alone: "restore the bell", "soothe the duke" and "ask him to rest" heal no hero.
//
//   1. each healing word is read with what follows it, up to the next connecting word
//   2. a hero, the actor or the party there makes it a heal; a foe, another creature or a
//      thing there makes it an ordinary action
//   3. with nothing there, the rest of the clause is read the same way
//   4. no target anywhere ("cast a healing spell", "rest by the fire") is a party heal

export type HealingScene = Pick<SessionState, 'party' | 'activeCharacterId' | 'encounterState'>;

// The heroes the action names, or none when it is for the party or names no target.
export type PartyHeal = { heroes: Character[] };

type Reading = Character | 'party' | 'unnamed' | 'other';

const words = (list: string): Set<string> => new Set(list.split(' '));

const SELF = words('me myself himself herself themself themselves');
const PARTY = words('party everyone everybody group team teammate teammates friend friends ally allies companion companions comrade comrades hero heroes us ourselves');
const PRONOUNS = words('him her them you');
const ARTICLES = words('the a an this that these those his her their its');
// Says nothing about who is healed: how it is done, what is restored, or how hurt they are.
const FILLER = words([
  'the a an this that these those my our your his their its him her them you all each every any one of for some',
  'wounded hurt injured fallen downed dying weakened weary tired exhausted sick bleeding broken burned bruised poisoned unconscious minor deep lost remaining worst',
  'wound wounds injury injuries cut cuts scratch scratches bruise bruises burn burns bleeding poison fever sickness illness disease pain pains ache aches damage',
  'health hp hit points life lives vitality strength energy stamina spirit spirits morale body bodies flesh skin bones bone',
  'arm arms leg legs hand hands foot feet head eye eyes heart back shoulder shoulders chest knee ankle side',
  'spell spells magic magical light power powers energy touch song songs melody music tune lullaby hymn chant prayer ritual aura warmth glow words',
  'potion potions salve balm herb herbs tea brew draught elixir tonic medicine bandage bandages kit supplies',
  'gentle soft warm bright powerful quick strong small healing soothing',
].join(' '));
// Ends what a healing word is about.
const STOP = words('with using by while so before after as until from near beside in inside at under through because when where into onto on over around upon toward towards against to');
const AIMED = words('on onto over around upon at toward towards against into to for');
// Recovery needs no object, so whoever else is in the scene does not matter.
const REST_RE = /^(?:rest|resting|eat|eating|recovery|sanctuary)$/;
// "at the inn" after these is a place, not a target.
const PLACED_RE = /^(?:sleep|sleeping|meal|recover)$/;
const ITEM_RE = /^(?:potion|medicine|meal)$/;
const SOCIAL_RE = /(?<![\w-])(?:charm|persuad|convinc|talk|plead|beg|ask|request|negotiat|bargain|speak)\w*/i;

const NAME_CHAR = '[\\p{L}\\p{N}_-]';
const namesIn = (text: string, names: string[]): number => {
  const found = names
    .filter(name => name.length > 2)
    .map(name => text.search(new RegExp(`(?<!${NAME_CHAR})${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!${NAME_CHAR})`, 'iu')))
    .filter(index => index >= 0);
  return found.length > 0 ? Math.min(...found) : -1;
};
const heroNames = (hero: Character): string[] => [hero.name.trim(), hero.name.trim().split(/\s+/)[0]];

const tokensOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu) ?? [];

export const partyHealOf = (action: string, scene: HealingScene): PartyHeal | null => {
  const encounter = scene.encounterState;
  const foeNames = encounter?.status === 'active'
    ? encounter.enemies.filter(enemy => enemy.status === 'active').flatMap(enemy => [enemy.name.replace(/^(?:the|an?)\s+/i, ''), ...(enemy.aliases ?? [])])
    : [];
  const actor = scene.party.find(hero => hero.id === scene.activeCharacterId);

  // The first hero or foe named in the text, or undefined.
  const namedIn = (text: string, heroes: Character[]): Character | 'other' | undefined => {
    const foe = namesIn(text, foeNames);
    const named = heroes
      .map(hero => ({ hero, index: namesIn(text, heroNames(hero)) }))
      .filter(entry => entry.index >= 0)
      .sort((a, b) => a.index - b.index)[0];
    if (named && (foe < 0 || named.index < foe)) {
      return named.hero;
    }
    return foe >= 0 ? 'other' : undefined;
  };

  // Who or what a phrase is about: "Mia's wounds", "the wounded wolf", "the old bell".
  const readPhrase = (phrase: string, bareNounIsThing: boolean): Reading => {
    const tokens = tokensOf(phrase);
    const named = namedIn(phrase, scene.party);
    if (named === 'other') {
      return named;
    }
    if (named) {
      // "Mia's sword" is a thing, "Mia's wounds" is Mia.
      const owned = tokens.findIndex(token => /['’]s?$|['’]s$/.test(token));
      const thing = owned >= 0 && tokens[owned + 1] !== undefined && !FILLER.has(tokens[owned + 1]);
      return thing ? 'other' : named;
    }
    if (actor && tokens.some(token => SELF.has(token))) {
      return actor;
    }
    if (tokens.some(token => PARTY.has(token))) {
      return 'party';
    }
    const content = tokens.filter(token => !FILLER.has(token) && token !== 'and');
    if (content.length === 0) {
      return 'unnamed';
    }
    // "the wounded warrior" is the party's warrior when it has one.
    const byKind = scene.party.find(hero => content.some(token => tokensOf(`${hero.class} ${hero.species}`).includes(token)));
    if (byKind) {
      return byKind;
    }
    return bareNounIsThing || ARTICLES.has(tokens[0]) ? 'other' : 'unnamed';
  };

  // The phrase right after a word, up to the next connecting word.
  const phraseAfter = (text: string): { phrase: string; rest: string } => {
    const stop = [...text.matchAll(/[\p{L}'’-]+|,/gu)].find(match => match[0] === ',' || STOP.has(match[0].toLowerCase()));
    return stop ? { phrase: text.slice(0, stop.index), rest: text.slice(stop.index) } : { phrase: text, rest: '' };
  };

  // Every healing word of the sentence, read on its own.
  const readSentence = (sentence: string): Reading[] => {
    const readings: Reading[] = [];
    for (const match of sentence.matchAll(new RegExp(HEALING_ACTION_RE.source, 'giu'))) {
      const start = match.index;
      const tail = sentence.slice(start).replace(/^[\p{L}\p{N}_-]+/u, '');
      const word = match[0].toLowerCase();
      if (word === 'rest' && /^\s+of\b/i.test(tail)) {
        continue;
      }
      const isRest = REST_RE.test(word);
      if (!isRest && !ITEM_RE.test(word)) {
        const { phrase } = phraseAfter(tail);
        // "restore the bell and heal Mia": a later healing word speaks for itself.
        const parts = phrase.split(/\band\b/i).map(part => readPhrase(part, !/^(?:heal|healing|soothing|sleep)\b/.test(word)));
        const heroes = parts.filter(part => part !== 'other' && part !== 'unnamed');
        if (parts[0] !== 'unnamed' || heroes.length > 0) {
          readings.push(...(parts[0] === 'other' && namesIn(phrase, foeNames) < 0 ? ['other' as const] : heroes.length > 0 ? heroes : ['other' as const]));
          continue;
        }
      }
      const clauseStart = sentence.lastIndexOf(',', start) + 1;
      const before = sentence.slice(clauseStart, start);
      const lead = before.split(/\band\b/i).at(-1)!;
      if (SOCIAL_RE.test(lead)) {
        readings.push('other');
        continue;
      }
      if (isRest) {
        readings.push('unnamed');
        continue;
      }
      // "throw a healing potion at the duke", "cast a healing spell on Mia".
      let aimed: Reading = 'unnamed';
      let left = tail;
      while (aimed === 'unnamed' && left && !PLACED_RE.test(word)) {
        const next = phraseAfter(left);
        const prep = next.rest.match(/^[\p{L}]+/u)?.[0].toLowerCase();
        if (!prep) {
          break;
        }
        left = next.rest.slice(prep.length);
        aimed = AIMED.has(prep) ? readPhrase(phraseAfter(left).phrase, false) : 'unnamed';
      }
      if (aimed !== 'unnamed') {
        readings.push(aimed);
        continue;
      }
      // "give Mia a potion", "lull the duke to sleep". "healing him" may point back past a comma.
      const pointsBack = tokensOf(phraseAfter(tail).phrase).some(token => PRONOUNS.has(token));
      const clause = (pointsBack ? sentence.slice(0, start) : before) + phraseAfter(tail).phrase;
      readings.push(namedIn(clause, scene.party.filter(hero => hero !== actor)) ?? 'unnamed');
    }
    return readings;
  };

  const readings = action.split(/[.;!?]+|\bthen\b/i).flatMap(readSentence).filter(reading => reading !== 'other');
  if (readings.length === 0) {
    return null;
  }
  return { heroes: readings.includes('party') ? [] : [...new Set(readings.filter(reading => typeof reading !== 'string'))] };
};
