import { createOpenAIClient, getModelForTier, getTierRequestSettings, warnIfEmptyTruncation } from '../openAiClient.js';
import { devLog } from '../../../lib/devLog.js';

export type HeroLookFields = { species: string; class: string; quirk?: string; gender?: string };

export const HERO_APPEARANCE_SYSTEM_PROMPT = `You write one fixed appearance line for a fantasy hero, so every picture draws them the same way.
Write 15-30 words covering: species, build, hair or fur, two or three clothing colors, one signature item, and how their quirk shows.
Do NOT include the hero's name, art style phrases, text, writing, letters, runes or symbols.
Output only the line. No preamble, no explanation.`;

export async function generateHeroAppearance(hero: HeroLookFields): Promise<string | null> {
  const model = getModelForTier('preview');
  const userContent = [
    `Species: ${hero.species}`,
    `Class: ${hero.class}`,
    hero.gender ? `Gender: ${hero.gender}` : null,
    hero.quirk ? `Quirk: ${hero.quirk}` : null,
  ].filter(Boolean).join('\n');
  try {
    const response = await createOpenAIClient().chat.completions.create({
      model,
      messages: [
        { role: 'system', content: HERO_APPEARANCE_SYSTEM_PROMPT },
        { role: 'user', content: userContent },
      ],
      max_completion_tokens: 80,
      ...getTierRequestSettings('preview'),
    }, { signal: AbortSignal.timeout(8000) });
    warnIfEmptyTruncation('HeroAppearance', model, response.choices[0]);
    return response.choices[0]?.message?.content?.trim() || null;
  } catch (err) {
    devLog.warn(`[HeroAppearance] failed model=${model}`, err);
    return null;
  }
}
