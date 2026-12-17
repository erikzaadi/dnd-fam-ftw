/**
 * One-time script to generate static avatar images for special game events.
 * Run from backend/: npx tsx --env-file=../.env src/scripts/generateStaticAssets.ts
 *
 * Generates into frontend/public/images/:
 *   intervention_dragon.png         - dramatic dragon rescue
 *   sanctuary_light.png             - divine sanctuary light
 *   dm_thinking.png                 - DM thinking placeholder
 *   home_banner.png                 - home page banner
 *   first_run_wizard.png            - first-run settings wizard guide
 *   campaign_wizard/header.png      - campaign wizard (new adventure) header
 *   campaign_wizard/apprentice.png  - campaign wizard Apprentice choice card (crop to 1536x614, see below)
 *   campaign_wizard/advanced.png    - campaign wizard Grognard choice card (crop to 1536x614, see below)
 *   not_found.png                   - not found page (unknown address)
 *   onboarding/preview.png          - onboarding session preview (wide)
 *   onboarding/scene_inn.png        - onboarding turn 0: the Breadcrumbs Inn
 *   onboarding/scene_brom.png       - onboarding turn 1: Brom shakes the tree
 *   onboarding/scene_finn.png       - onboarding turn 2: Finn scouts the camp
 *   onboarding/scene_zara.png       - onboarding turn 3: Zara's Dazzle Burst
 *   onboarding/scene_mira.png       - onboarding turn 4: Mira and the crying goblin
 *   onboarding/avatar_brom.png      - Brom Ironbread portrait
 *   onboarding/avatar_finn.png      - Finn Quickcrust portrait
 *   onboarding/avatar_zara.png      - Zara Spellsworth portrait
 *   onboarding/avatar_mira.png      - Mira Warmheal portrait
 */

import { execFileSync } from 'node:child_process';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { createOpenAIClient, getOpenAIImageModel } from '../providers/ai/openAiClient.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '..', '..', '.env'), quiet: true });

const OUT_DIR = path.join(__dirname, '..', '..', '..', 'frontend', 'public', 'images');

const STATIC_ASSET_GUARDRAIL = 'Finished standalone fantasy artwork. No text or pseudo-text anywhere in the image. Single full-bleed edge-to-edge image. Continuous in-world scene only, not a poster, card, framed artwork, page, manuscript, or UI screenshot. All books, scrolls, maps, signs, banners, plaques, cards, dice faces, and carved surfaces are plain blank visual props with no visible marks. No lettering, numbers, logos, watermarks, signatures, captions, borders, frames, panels, menus, toolbars, editor controls, crop handles, rulers, guides, or software interface elements.';

// The campaign wizard's flow cards show a 5:2 picture (CreateSession.tsx). The image model makes
// at most 1536x1024 for wide pictures, so these prompts keep the subject in the middle band and
// the result is cropped to the center 1536x614 by hand before committing (on a Mac:
// `sips -c 614 1536 <file>`).
const CARD_BAND = 'Wide panoramic composition: keep every important subject, faces, hands and key props fully inside the middle 60 percent of the image height, with only plain sky, foliage, floor or background in the top and bottom fifths, which will be cropped away.';

type StaticAsset = {
  filename: string;
  prompt: string;
  size?: string;
  outputFormat?: 'png' | 'jpeg' | 'webp';
  outputCompression?: number;
};

const FORMAT_DETAILS = {
  png: { contentType: 'image/png', extension: 'png' },
  jpeg: { contentType: 'image/jpeg', extension: 'jpg' },
  webp: { contentType: 'image/webp', extension: 'webp' },
} as const;

const ASSETS: StaticAsset[] = [
  {
    filename: 'intervention_dragon.png',
    prompt: 'Fantasy style: a massive ancient dragon with glowing amber eyes swooping down from stormy skies, wings spread wide, saving tiny adventurers below, dramatic rescue scene, golden light breaking through dark clouds, fantasy illustration, cinematic lighting, vibrant colors, storybook art',
  },
  {
    filename: 'sanctuary_light.png',
    prompt: 'Fantasy style: a serene sanctuary bathed in soft divine golden light streaming through a stone archway, peaceful mossy clearing with abstract magical glow, adventurers resting safely, ethereal healing light, fantasy illustration, cinematic lighting, soft blue and gold tones, storybook art',
  },
  {
    filename: 'dm_thinking.png',
    prompt: 'Fantasy style: a mysterious hooded dungeon master figure at a candlelit table with a closed plain arcane tome and smooth glowing dice with blank faces, candlelight flickering in a shadowy tavern, dramatic moody lighting, mystical atmosphere, fantasy illustration, dark and atmospheric storybook art',
  },
  {
    filename: 'home_banner.png',
    size: '1792x1024',
    prompt: 'Wide cinematic fantasy banner: a colossal ancient dragon with glowing amber eyes soaring above a vast magical landscape at dusk, party of tiny adventurers silhouetted far below on a mountain ridge looking up in awe, sweeping panoramic vista, dramatic orange and gold sky, volumetric light rays, epic scale, fantasy illustration, storybook art, deep atmospheric perspective',
  },
  {
    filename: 'first_run_wizard.png',
    size: '1024x1024',
    prompt: 'Fantasy storybook illustration: a warm expressive magical guide character welcoming young adventurers into a cozy lantern-lit game room, friendly confident smile, subtle glowing spell motes, colorful cloak, blank smooth scrolls and blank dice as plain props with no markings, playful family-friendly mood, rich amber and teal lighting, centered composition, works as a first-run setup panel image',
  },
  {
    filename: 'campaign_wizard/header.png',
    size: '1024x1024',
    prompt: 'Fantasy storybook illustration: a friendly magical guide character unrolling a large blank map across a sturdy wooden table in a cozy lantern-lit tower study, small carved adventurer figurines and blank dice waiting on the table, an open window showing distant mountains and a castle at dusk, warm inviting mood, subtle glowing spell motes, rich amber and teal lighting, centered composition, works as a tall side panel image for planning a new adventure',
  },
  {
    filename: 'campaign_wizard/apprentice.png',
    size: '1536x1024',
    prompt: `Fantasy storybook illustration: a cheerful young apprentice wizard with an oversized hat holding a single glowing lantern at the start of a winding sunny forest path, a wise friendly owl on a signpost with blank boards pointing the way, gentle welcoming mood, soft golden light, simple uncluttered composition, family-friendly, works as a wide choice card image for a quick and easy start. ${CARD_BAND}`,
  },
  {
    filename: 'campaign_wizard/advanced.png',
    size: '1536x1024',
    prompt: `Fantasy storybook illustration: a seasoned, slightly smug veteran game master figure in a rich cloak leaning over a detailed tabletop model of a fantasy realm with castles, forests, a dragon lair and winding roads, blank scrolls and blank cards spread around, small figurines placed on the model, candlelight and deep purple and amber tones, sense of careful planning and secrets, family-friendly, works as a wide choice card image for an expert campaign planner. ${CARD_BAND}`,
  },
  {
    filename: 'campaign_over.png',
    size: '1024x1024',
    prompt: 'Cinematic dark fantasy scene, mysterious empty landscape at twilight, a single ancient sword standing in the ground at the center, worn and aged, surrounded by faint glowing embers and scattered relics, a dim magical artifact nearby with a soft fading glow, extinguished torches with gentle smoke trails, soft fog drifting through the scene, darkness gradually closing in from the edges, cold desaturated colors, distant silhouettes of ruins barely visible, subtle sense of stillness and finality, no characters present, environment feels silent and untouched, strong depth of field, centered composition, moody and cinematic, highly detailed',
  },
  {
    filename: 'icon_dice.png',
    size: '1024x1024',
    prompt: 'Fantasy adventure icon: a glowing twenty-sided die with smooth blank facets and shimmering gold edges, centered on a dark background, magical golden light radiating from within, painterly fantasy style, high detail, dramatic lighting, icon composition',
  },
  {
    filename: 'icon_inventory.png',
    size: '1024x1024',
    prompt: 'Fantasy adventure icon: a worn leather adventurer backpack stuffed with plain parchment rolls, a canteen, and a bedroll, centered on a dark background, warm amber candlelight glow, painterly fantasy style, high detail, icon composition',
  },
  {
    filename: 'icon_magic.png',
    size: '1024x1024',
    prompt: 'Fantasy adventure icon: an ornate wooden magic wand with a glowing crystal tip crackling with sparks of purple and blue arcane energy, centered on a dark background, magical light emanating outward, painterly fantasy style, high detail, icon composition',
  },
  {
    filename: 'icon_might.png',
    size: '1024x1024',
    prompt: 'Fantasy adventure icon: a gleaming broad sword with a golden cross-guard embedded upright in stone, radiant white and gold light shining along the blade, centered on a dark background, painterly fantasy style, high detail, heroic and powerful, icon composition',
  },
  {
    filename: 'icon_mischief.png',
    size: '1024x1024',
    prompt: 'Fantasy adventure icon: a slender rogue dagger with a curved blade balanced against a smiling theatrical drama mask, a smooth blank token and coin glinting nearby, centered on a dark background, green and gold tones, painterly fantasy style, high detail, icon composition',
  },
  {
    filename: 'icon_potion.png',
    size: '1024x1024',
    prompt: 'Fantasy adventure icon: a round glass potion bottle filled with glowing crimson liquid, bubbles rising inside, cork stopper, magical red and pink light radiating outward, centered on a dark background, painterly fantasy style, high detail, icon composition',
  },
  {
    filename: 'icon_scroll.png',
    size: '1024x1024',
    prompt: 'Fantasy adventure icon: an ancient plain parchment partially unrolled, aged yellow-brown with worn wooden handles, soft golden magical glow above the empty surface, centered on a dark background, warm candlelight, painterly fantasy style, high detail, icon composition',
  },
  // ── Onboarding session: A Crumby Situation ────────────────────────────────
  {
    filename: 'not_found.png',
    size: '1536x1024',
    prompt: 'Warm cozy cartoon fantasy illustration: a bewildered little goblin adventurer at a forest crossroads, holding a huge map upside down, tongue poking out in concentration, one boot on the wrong foot, a wooden signpost with every arm pointing a different way (one straight up, one into the ground) with blank boards, a puzzled owl on top of the signpost with its head tilted, a snail slowly overtaking the goblin, soft golden afternoon light, funny not scary, family-friendly, wide composition',
  },
  {
    filename: 'onboarding/preview.png',
    size: '1792x1024',
    prompt: 'Wide cinematic fantasy scene: a warm forest clearing at golden hour, a colourful bakery cart loaded with fresh bread and pastries stands recovered in the center, four cheerful adventurers celebrating nearby - a stocky human fighter, a tiny halfling rogue, a graceful elf mage, and a warm human cleric - a cosy lantern-lit inn visible through the trees behind them, whimsical lighthearted fantasy style, storybook illustration, warm amber and green tones',
  },
  {
    filename: 'onboarding/scene_inn.png',
    size: '1024x1024',
    prompt: 'Fantasy illustration: a cosy warm forest inn at dusk, a worried baker woman in flour-dusted apron wringing her hands outside the front door, a trail of white flour disappearing into a dark mysterious forest path, amber light glowing from the inn windows, an unmarked wooden emblem above the door, whimsical lighthearted storybook art style',
  },
  {
    filename: 'onboarding/scene_brom.png',
    size: '1024x1024',
    prompt: 'Fantasy illustration: a stocky cheerful human fighter with a big grin bear-hugging a large oak tree trunk, leaves and acorns tumbling down around him, a tiny green forest trickster safely peeking from behind a nearby bush with a surprised expression, forest clearing with golden sunlight, playful slapstick comedy moment, whimsical lighthearted storybook art style',
  },
  {
    filename: 'onboarding/scene_finn.png',
    size: '1024x1024',
    prompt: 'Fantasy illustration: a tiny nimble halfling rogue in dark leather armour crouched silently in dense forest undergrowth, peering toward a ring of tiny green forest trickster tents in a lit clearing ahead, a satisfied expression on his face with two golden croissants tucked under his arm, warm campfire glow in the distance, whimsical lighthearted storybook art style',
  },
  {
    filename: 'onboarding/scene_zara.png',
    size: '1024x1024',
    prompt: 'Fantasy illustration: a tall elegant female elf mage casting a brilliant burst of dazzling sparkling multicoloured light above a forest trickster camp, tiny green tricksters stumbling around harmlessly with bewildered dazzled expressions, a bakery cart visible in the center of the camp, the female mage standing tall and satisfied, magical sparkling light effects, whimsical lighthearted storybook art style',
  },
  {
    filename: 'onboarding/scene_mira.png',
    size: '1024x1024',
    prompt: 'Fantasy illustration: a warm kind human female cleric in white and gold robes kneeling gently to eye level with a tiny green forest trickster wearing a croissant as a hat, the trickster shyly offering a glass jar with a sheepish expression, soft warm light in a forest clearing, a gentle and funny moment, whimsical lighthearted storybook art style',
  },
  {
    filename: 'onboarding/avatar_brom.png',
    size: '1024x1024',
    prompt: 'Close-up bust view of one stocky cheerful muscular human fighter adventurer, broad shoulders, short beard, kind enthusiastic eyes, practical battered plate armour, casually resting a battle axe on his shoulder, face and shoulders fill the square frame, warm amber tones, painterly fantasy storybook style, simple dark background',
  },
  {
    filename: 'onboarding/avatar_finn.png',
    size: '1024x1024',
    prompt: 'Close-up bust view of one small nimble halfling rogue adventurer with large bright eyes and a mischievous grin, curly brown hair, light leather armour with many pockets, crumbs visible on his shirt, looking slightly guilty but charming, face and shoulders fill the square frame, warm earthy tones, painterly fantasy storybook style, simple dark background',
  },
  {
    filename: 'onboarding/avatar_zara.png',
    size: '1024x1024',
    prompt: 'Close-up bust view of one female elf mage adventurer, tall and elegant with sharp precise features, silver-white long hair, cool blue and silver mage robes, holding a glowing arcane wand, expression of calm focused intensity, face and shoulders fill the square frame against a plain dark background, warm painterly storybook illustration style',
  },
  {
    filename: 'onboarding/avatar_mira.png',
    size: '1024x1024',
    prompt: 'Close-up bust view of one warm-faced human female cleric adventurer with kind eyes and a gentle reassuring smile, brown hair in a practical braid, simple white and gold clerical robes with an abstract glowing pendant, holding a small healing potion, face and shoulders fill the square frame, warm golden and white tones, painterly fantasy storybook style, simple dark background',
  },
];

function getAssetFormat(asset: StaticAsset): 'png' | 'jpeg' | 'webp' {
  if (asset.outputFormat) {
    return asset.outputFormat;
  }
  if (asset.filename.endsWith('.jpg') || asset.filename.endsWith('.jpeg')) {
    return 'jpeg';
  }
  if (asset.filename.endsWith('.webp')) {
    return 'webp';
  }
  return 'png';
}

async function generate(asset: StaticAsset) {
  const outPath = path.join(OUT_DIR, asset.filename);
  const model = getOpenAIImageModel();
  const outputFormat = getAssetFormat(asset);
  const expectedExtension = FORMAT_DETAILS[outputFormat].extension;
  const actualExtension = path.extname(asset.filename).slice(1).replace('jpeg', 'jpg');
  if (actualExtension !== expectedExtension) {
    throw new Error(`${asset.filename} uses outputFormat=${outputFormat}, but the filename extension should be .${expectedExtension}`);
  }

  const extensionlessPath = outPath.slice(0, -path.extname(outPath).length);
  const existingPath = ['jpg', 'jpeg', 'webp', 'png']
    .map(extension => `${extensionlessPath}.${extension}`)
    .find(candidate => fs.existsSync(candidate));
  if (existingPath) {
    console.log(`[skip] ${path.relative(OUT_DIR, existingPath)} already exists`);
    return;
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  console.log(`[gen]  ${asset.filename} ...`);

  const response = await createOpenAIClient().images.generate({
    model,
    prompt: `${STATIC_ASSET_GUARDRAIL} ${asset.prompt}`,
    n: 1,
    size: (asset.size ?? '1024x1024') as '1024x1024',
    quality: 'low',
    output_format: outputFormat,
    ...(outputFormat !== 'png' && typeof asset.outputCompression === 'number'
      ? { output_compression: asset.outputCompression }
      : {}),
  });

  const b64 = response.data?.[0]?.b64_json;
  if (!b64) {
    throw new Error(`No b64_json returned for ${asset.filename}`);
  }

  fs.writeFileSync(outPath, Buffer.from(b64, 'base64'));
  console.log(`[done] ${asset.filename}`);
}

for (const asset of ASSETS) {
  await generate(asset);
}

const optimizer = path.resolve(__dirname, '../../../scripts/optimize-static-images.mjs');
execFileSync(process.execPath, [optimizer], { stdio: 'inherit' });
console.log('Review the WebP files, then remove the new source PNGs before committing.');
