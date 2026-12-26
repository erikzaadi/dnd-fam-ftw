/**
 * Writes one HTML page per turn card fixture, light above dark, to look at the card without
 * a chat app. Run from backend/:
 * npm exec -- tsx --conditions=source src/scripts/turnCardPreview.ts /tmp/turn-card
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { TEXT_LIMITS } from '@dnd-fam-ftw/shared';
import { cardCss, renderCard } from '../mcp/turnCard.js';
import { turnCardFixtures } from '../mcp/turnCardFixtures.js';

const outDir = process.argv[2];
if (!outDir) {
  console.error('Usage: turnCardPreview.ts <folder>');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

for (const [name, fixture] of Object.entries(turnCardFixtures)) {
  // The host is missing here: messages go nowhere and no picture comes back.
  writeFileSync(path.join(outDir, `${name}.html`), `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Turn card: ${name}</title>
<style>${cardCss}
body{margin:0}main{padding:8px;background:Canvas;color:CanvasText}</style>
</head><body><main style="color-scheme:light"></main><main style="color-scheme:dark"></main><script type="module">
const app = { sendMessage: async () => ({}), callServerTool: async () => ({ isError: true, content: [] }) };
for (const root of document.querySelectorAll('main')) {
  (${renderCard})(${JSON.stringify(fixture).replaceAll('<', '\\u003c')}, root, app, 'preview', ${TEXT_LIMITS.playerAction}, { levelUp: '', natural20: '' });
}
</script></body></html>
`);
}
console.log(`Wrote ${Object.keys(turnCardFixtures).length} pages to ${path.resolve(outDir)}`);
