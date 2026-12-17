import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { audioCatalogPlugin } from './plugins/audioCatalogPlugin'

// https://vite.dev/config/
// VITE_BASE_PATH: '/' for dev and AWS (default), '/dnd-fam-ftw/' for local laptop builds (scripts/re-deploy.sh)
const DEPLOY_BASE = process.env.VITE_BASE_PATH ?? '/';
const __dirname = dirname(fileURLToPath(import.meta.url));

type FaviconDragon = 'green' | 'red' | 'blue';

const dragonFromEnv = (command: 'build' | 'serve', base: string): FaviconDragon => {
  const requested = process.env.VITE_FAVICON_DRAGON;
  if (requested === 'green' || requested === 'red' || requested === 'blue') {
    return requested;
  }

  if (command === 'serve') {
    return 'red';
  }

  return base === '/dnd-fam-ftw/' ? 'blue' : 'green';
};

const dragonFilters: Record<FaviconDragon, string> = {
  green: '',
  red: 'filter: hue-rotate(-120deg) saturate(2);',
  blue: 'filter: hue-rotate(120deg) saturate(1.8);',
};

const faviconHref = (dragon: FaviconDragon) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y=".9em" font-size="90" style="${dragonFilters[dragon]}">🐉</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
};

const faviconPlugin = (dragon: FaviconDragon): Plugin => ({
  name: 'dragon-favicon',
  transformIndexHtml(html) {
    return html.replace('%DRAGON_FAVICON_HREF%', faviconHref(dragon));
  },
});

// Preview scrapers need absolute URLs. Without FRONTEND_URL (local builds) the image
// stays relative and there is no og:url.
const linkPreviewPlugin = (base: string): Plugin => ({
  name: 'link-preview',
  transformIndexHtml() {
    const siteUrl = process.env.FRONTEND_URL ? new URL(base, process.env.FRONTEND_URL).href : null;
    // The size has to come right after the image it describes.
    const tags = [
      { property: 'og:image', content: `${siteUrl ?? base}images/link_preview.jpg` },
      { property: 'og:image:width', content: '1200' },
      { property: 'og:image:height', content: '685' },
    ];
    if (siteUrl) {
      tags.push({ property: 'og:url', content: siteUrl });
    }
    return tags.map(attrs => ({ tag: 'meta', attrs, injectTo: 'head' as const }));
  },
});

export default defineConfig(({ command }) => {
  const base = command === 'serve' ? '/' : DEPLOY_BASE;
  const faviconDragon = dragonFromEnv(command, base);
  const apiProxyTarget = process.env.VITE_API_PROXY_TARGET ?? 'http://localhost:3001';

  return {
    base,
    plugins: [
      react(),
      tailwindcss(),
      audioCatalogPlugin(join(__dirname, 'public'), base),
      faviconPlugin(faviconDragon),
      linkPreviewPlugin(base),
    ],
    resolve: {
      // Bundle shared from source so a stale packages/shared/dist is never used.
      alias: { '@dnd-fam-ftw/shared': join(__dirname, '../packages/shared/src/index.ts') },
    },
    server: {
      // Same as the CloudFront response headers policy: the app is never framed.
      headers: {
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "frame-ancestors 'none'",
      },
      proxy: {
        [`${base}api`]: {
          target: apiProxyTarget,
          changeOrigin: true,
          rewrite: (path) => path.slice(`${base}api`.length),
        },
      },
    },
  };
})
