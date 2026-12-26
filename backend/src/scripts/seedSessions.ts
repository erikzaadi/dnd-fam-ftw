/**
 * Seed orchestrator: runs all session seed modules in order.
 * Idempotent - each module drops and recreates its session.
 * Run from backend/: npx tsx src/scripts/seedSessions.ts
 *
 * Adventure lifecycle: seed modules 1-8 and 10 insert rows without adventure_format, so they get
 * the column default 'long_lived' on purpose. Session 9 is an explicit completed
 * one-evening adventure. Session 11 sets 'long_lived' explicitly, because levels and XP
 * only exist there. They represent adventures already in
 * progress, which (like migrated saves) must never gain one-evening finale pressure.
 * Revision starts at 0 and no operations are seeded.
 */

import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import Database from 'libsql';
import { getConfig } from '../config/env.js';
import { initializeDatabase } from '../persistence/database.js';
import { seed as seedS1, SESSION_ID as S1 } from './seedSession1.js';
import { seed as seedS2, SESSION_ID as S2 } from './seedSession2.js';
import { seed as seedS3, SESSION_ID as S3 } from './seedSession3.js';
import { seed as seedS4, SESSION_ID as S4 } from './seedSession4.js';
import { seed as seedS5, SESSION_ID as S5 } from './seedSession5.js';
import { seed as seedS6, SESSION_ID as S6 } from './seedSession6.js';
import { seed as seedMechanics, MECHANICS_SHOWCASE_SESSION_ID as S7 } from './seedMechanicsShowcase.js';
import { seed as seedOnboard, ONBOARDING_TEMPLATE_SESSION_ID as S8 } from './seedOnboarding.js';
import { seed as seedEnded, SESSION_ID as S9 } from './seedEndedAdventure.js';
import { seed as seedRiddle, SESSION_ID as S10 } from './seedRiddle.js';
import { seed as seedLevelUp, SESSION_ID as S11 } from './seedLevelUp.js';

dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '.env'), quiet: true });

initializeDatabase();

const db = new Database(path.resolve(getConfig().SQLITE_DB_PATH));

const seeds = [seedS1, seedS2, seedS3, seedS4, seedS5, seedS6, seedMechanics, seedOnboard, seedEnded, seedRiddle, seedLevelUp];
for (const seedFn of seeds) {
  seedFn(db);
}

console.log('Seed complete:');
console.log(`  Session 1 (${S1}): The Goblin King's Lair - 4 chars, 7 turns (active encounter + encounterEnemyChanges on final 2 turns)`);
console.log(`  Session 2 (${S2}): Dragon's Peak - 4 chars, 10 turns (intervention + sanctuary)`);
console.log(`  Session 3 (${S3}): The Merchant's Mystery - 4 chars, 6 turns`);
console.log(`  Session 4 (${S4}): ZUG-MA-GEDDON - The Endless Arena - 3 chars, 5 turns`);
console.log(`  Session 5 (${S5}): The Shattered Crown - 4 chars, 4 turns (DM prep + intrigue)`);
console.log(`  Session 6 (${S6}): The Tomb of Endless Dark - 4 chars, 13 turns (GAME OVER - hard, 1 rescue used)`);
console.log(`  Session 7 (${S7}): Mechanics Showcase - 4 chars, 4 turns`);
console.log(`  Session 8 (${S8}): A Crumby Situation - 4 chars, 5 pre-played turns (onboarding template)`);
console.log(`  Session 9 (${S9}): The Lantern Thief - 2 chars, 7 turns (completed one-evening adventure with ending)`);
console.log(`  Session 10 (${S10}): The Singing Door - 3 chars, 3 turns (paused mid-riddle: correct, wrong, and non-answer choices)`);
console.log(`  Session 11 (${S11}): The Level-Up Proving Grounds - 4 heroes at levels 2, 5, 8 and 9, one hit from a win that levels all four`);
