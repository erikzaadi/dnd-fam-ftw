// Session 11: The Level-Up Proving Grounds - a long-lived adventure one hit from a win,
// for trying the level-up experience in a single turn.
// Showcases: four heroes at levels 2, 5, 8 and 9, each 20 XP short of the next level
// (which is a trait level: 3, 6, 9 and 10). Winning the fight pays every hero 25 XP, so
// one successful attack on the last enemy (1 HP, no resistances) levels all four: four
// celebration cards, a trait offer each, and the level 10 title and share card. 20 short,
// not 10, so a support award (+10) during the fight levels nobody early.
// Each hero already holds the traits of the trait levels they passed, and no offer is
// pending, so the win asks only for the new trait. Max HP matches the level.
// The engine deals its own damage on a hit when the narrator gives none, so this also
// works under `npm run dev:mock`. The party's average level is 6, so rolls get the +1
// difficulty offset. Pictures are off, so the test generates no images.
// Can be run standalone: npx tsx src/scripts/seedLevelUp.ts
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import Database, { type Database as DB } from 'libsql';
import { clampTraitEffect, maxHpForLevel, traitEffectCap, type HeroTrait } from '@dnd-fam-ftw/shared';
import { getConfig } from '../config/env.js';
import { initializeDatabase } from '../persistence/database.js';
import { createInitialArc, serializeArc } from '../services/adventureLifecycleService.js';
import { deleteSession, seedChar, seedItem, seedTurn, CHOICES_COMBAT, type SeedChoice } from './seedHelpers.js';

dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '.env'), quiet: true });

export const SESSION_ID = 'seed-session-11';

// The id this seed had at first (#590). Removed on every run, so seeding again leaves one copy.
const OLD_SESSION_ID = 'seed-level-up';

const ENCOUNTER_ID = 'enc-s11-golem';

// Max HP at level 1; maxHpForLevel adds 2 for every level after it.
const STARTING_MAX_HP = 10;

const support = (name: string, description: string, level: number, kind: 'heal' | 'buff' | 'combo', target: 'ally' | 'team'): HeroTrait => ({
  name,
  description,
  support: true,
  level,
  effect: clampTraitEffect({ kind: 'support', support: kind, target, amount: traitEffectCap(level, target) }, level),
});

const perk = (name: string, description: string, level: number): HeroTrait => ({ name, description, level, effect: { kind: 'story_perk' } });

type LevelUpHero = {
  id: string;
  name: string;
  cls: string;
  species: string;
  quirk: string;
  stats: [might: number, magic: number, mischief: number];
  level: number;
  xp: number;
  traits: HeroTrait[];
};

// XP is 20 short of the next level's threshold (350, 1550, 3650, 4550).
export const HEROES: readonly LevelUpHero[] = [
  {
    id: 'seed-s11-c1', name: 'Tumble Brightwhistle', cls: 'Bard', species: 'Gnome', quirk: 'Narrates their own heroics in the third person',
    stats: [1, 2, 4], level: 2, xp: 330, traits: [],
  },
  {
    id: 'seed-s11-c2', name: 'Orla Ironroot', cls: 'Fighter', species: 'Dwarf', quirk: 'Names every dent in her shield',
    stats: [5, 1, 1], level: 5, xp: 1530,
    traits: [perk('Unshakeable Stance', 'Plants her boots and does not budge for anyone.', 3)],
  },
  {
    id: 'seed-s11-c3', name: 'Quill Moonbramble', cls: 'Wizard', species: 'Elf', quirk: 'Takes notes on everything, even mid-fight',
    stats: [1, 5, 1], level: 8, xp: 3630,
    traits: [
      perk('Bookworm', 'Has read about almost every monster, at least once.', 3),
      support('Shared Spark', 'Lends a little spell power to a friend who is trying something hard.', 6, 'combo', 'ally'),
    ],
  },
  {
    id: 'seed-s11-c4', name: 'Sir Waffleton the Unbudging', cls: 'Paladin', species: 'Goblin', quirk: 'Polishes his armor with syrup for luck',
    stats: [4, 3, 1], level: 9, xp: 4530,
    traits: [
      perk('Breakfast Knight', 'Always has a snack ready to cheer someone up.', 3),
      support('Shield Wall', 'Steps in front of friends when the hits come.', 6, 'buff', 'team'),
      support('Lay on Hands', 'A warm glow that patches up a hurt friend.', 9, 'heal', 'ally'),
    ],
  },
];

const ENCOUNTER_STATE = JSON.stringify({
  id: ENCOUNTER_ID,
  name: 'The Proving Grounds Gauntlet',
  status: 'active',
  round: 4,
  objective: 'Topple Rustbucket the Practice Golem',
  enemies: [
    { id: 'e1', name: 'Clockwork Training Dummy', role: 'minion', hp: 0, maxHp: 6, status: 'defeated', traits: ['wobbly'] },
    { id: 'e2', name: 'Clockwork Training Dummy', role: 'minion', hp: 0, maxHp: 6, status: 'defeated', traits: ['wobbly'] },
    { id: 'e3', name: 'Rustbucket the Practice Golem', role: 'boss', hp: 1, maxHp: 24, status: 'active', traits: ['creaky', 'one bolt from falling apart'] },
  ],
  areas: [
    {
      id: 'a1',
      label: 'Proving Grounds Arena',
      description: 'A sandy training ring ringed with cheering stone statues. Scrap from broken dummies litters the floor.',
      tags: ['arena', 'scrap', 'open'],
      imageUrl: '/images/default_scene.webp',
    },
  ],
});

const CHOICES_FINISH: SeedChoice[] = [
  { label: 'Land the final blow on Rustbucket', difficulty: 'normal', stat: 'might', difficultyValue: 10 },
  { label: 'Zap the golem\'s flickering core', difficulty: 'normal', stat: 'magic', difficultyValue: 10 },
  { label: 'Trip the golem into the scrap pile', difficulty: 'easy', stat: 'mischief', difficultyValue: 8 },
];

export function seed(db: DB): void {
  deleteSession(db, OLD_SESSION_ID);
  deleteSession(db, SESSION_ID);
  db.prepare(`INSERT INTO sessions (id, scene, sceneId, displayName, turn, activeCharacterId, tone, difficulty, gameMode, savingsMode, image_policy, useLocalAI, interventionUsed, rescues_used, game_over, storySummary, dm_prep, encounter_state, adventure_format, adventure_status, adventure_objective, adventure_arc)
    VALUES (?, 'The Proving Grounds', 'proving-grounds-1', 'The Level-Up Proving Grounds', 5, 'seed-s11-c1', 'cheerful and triumphant', 'normal', 'balanced', 1, 'off', 0, 0, 0, 0, ?, NULL, ?, 'long_lived', 'active', ?, ?)`)
    .run(
      SESSION_ID,
      'The party entered the Proving Grounds to earn their next ranks. They smashed two clockwork training dummies and battered Rustbucket the Practice Golem down to its very last bolt.',
      ENCOUNTER_STATE,
      'Earn your next ranks at the Proving Grounds',
      serializeArc({ ...createInitialArc(), phase: 'development' }),
    );

  for (const hero of HEROES) {
    const maxHp = maxHpForLevel(STARTING_MAX_HP, hero.level);
    seedChar(db, SESSION_ID, hero.id, hero.name, hero.cls, hero.species, hero.quirk, ...hero.stats, maxHp, maxHp);
    db.prepare('UPDATE characters SET level = ?, xp = ?, traits = ?, trait_offer = NULL WHERE id = ?')
      .run(hero.level, hero.xp, hero.traits.length > 0 ? JSON.stringify(hero.traits) : null, hero.id);
  }

  seedItem(db, 'seed-s11-c2', 's11-i1', '🧪 Healing Potion', 'Restores 4 HP to the target', 4, null, 1, 1);

  seedTurn(db, SESSION_ID, null, 'The gates of the Proving Grounds swing open. Two clockwork training dummies wobble forward, and behind them Rustbucket the Practice Golem creaks to life with a puff of orange dust.', CHOICES_COMBAT, null, null, null, null, null);
  seedTurn(db, SESSION_ID, 'seed-s11-c2', 'Orla charges the first dummy shield-first. It spins three times and clatters into a heap of springs.', CHOICES_COMBAT, 'Strike with your weapon', 'might', 1, 16, 5, 'normal', null, 12, null, 'medium', null, null, null, {},
    ENCOUNTER_ID, JSON.stringify([{ enemyId: 'e1', enemyName: 'Clockwork Training Dummy', hpChange: -6, newStatus: 'defeated' }]));
  seedTurn(db, SESSION_ID, 'seed-s11-c3', 'Quill flips a page mid-spell and fires a crackling bolt. The second dummy pops its head clean off and topples over.', CHOICES_COMBAT, 'Cast a spell', 'magic', 1, 15, 5, 'normal', null, 11, null, 'medium', null, null, null, {},
    ENCOUNTER_ID, JSON.stringify([{ enemyId: 'e2', enemyName: 'Clockwork Training Dummy', hpChange: -6, newStatus: 'defeated' }]));
  seedTurn(db, SESSION_ID, 'seed-s11-c4', 'Sir Waffleton bellows a breakfast battle cry and slams his mace into Rustbucket again and again. Bolts fly everywhere. The golem sways, held together by a single rusty bolt.', CHOICES_FINISH, 'Strike with your weapon', 'might', 1, 19, 4, 'normal', null, 12, '🎲 A mighty swing! Only one bolt is left.', 'high', null, null, null, {},
    ENCOUNTER_ID, JSON.stringify([{ enemyId: 'e3', enemyName: 'Rustbucket the Practice Golem', hpChange: -23 }]));
}

if (process.argv[1]?.endsWith('seedLevelUp.ts')) {
  initializeDatabase();
  const db = new Database(path.resolve(getConfig().SQLITE_DB_PATH));
  seed(db);
  db.close();
  console.log(`Seed complete: ${SESSION_ID}`);
}
