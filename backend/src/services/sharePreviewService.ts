import { getConfig } from '../config/env.js';

// Link previews for shared pages (#223). Chat apps read Open Graph tags from the HTML
// without running JavaScript, so a shared page is served as the built index.html with
// its own tags filled in. The template is fetched from FRONTEND_URL (configuration,
// never the request) and kept for a minute, so a new frontend deploy shows up quickly.
// Every value placed in the HTML is escaped.

export interface PreviewMeta {
  title: string;
  description: string;
  // Absolute http(s) URL, or null for the site's generic picture.
  imageUrl: string | null;
}

const TEMPLATE_TTL_MS = 60_000;
const TEMPLATE_TIMEOUT_MS = 3_000;
const DESCRIPTION_MAX = 200;

let cached: { html: string; at: number } | null = null;

export const resetPreviewTemplateCacheForTests = (): void => {
  cached = null;
};

const escapeHtml = (value: string): string => value
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const decodeHtml = (value: string): string => value
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

// The public URL of a page of the website, e.g. sitePageUrl('story/abc').
export const sitePageUrl = (path: string): string | null => {
  const { FRONTEND_URL, APP_BASE_PATH } = getConfig();
  if (!FRONTEND_URL) {
    return null;
  }
  const base = `${FRONTEND_URL.replace(/\/$/, '')}${APP_BASE_PATH.startsWith('/') ? APP_BASE_PATH : `/${APP_BASE_PATH}`}`;
  return `${base.endsWith('/') ? base : `${base}/`}${path.replace(/^\//, '')}`;
};

// Only absolute http(s) image URLs work in a preview; relative ones (local image
// storage with a relative LOCAL_IMAGE_PUBLIC_BASE_URL) fall back to the generic picture.
export const absoluteImageUrl = (url: string | null | undefined): string | null => {
  if (!url) {
    return null;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
};

// First line of a text, cut at a word boundary to fit a preview card.
export const previewDescription = (text: string): string => {
  const firstLine = text.split(/\r?\n/).map(line => line.trim()).find(line => line.length > 0) ?? '';
  const plain = firstLine.replace(/^[#>\s]+/, '').replace(/[*_`]+/g, '').replace(/\s+/g, ' ').trim();
  if (plain.length <= DESCRIPTION_MAX) {
    return plain;
  }
  const cut = plain.slice(0, DESCRIPTION_MAX - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > DESCRIPTION_MAX / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
};

// The built index.html, or null when FRONTEND_URL is unset or the frontend can't be
// reached and nothing was fetched before.
export const loadIndexTemplate = async (now: number = Date.now()): Promise<string | null> => {
  if (cached && now - cached.at < TEMPLATE_TTL_MS) {
    return cached.html;
  }
  const url = sitePageUrl('index.html');
  if (!url) {
    return null;
  }
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TEMPLATE_TIMEOUT_MS), redirect: 'error' });
    const html = res.ok ? await res.text() : '';
    if (!html.includes('</head>')) {
      throw new Error(`unexpected response ${res.status}`);
    }
    cached = { html, at: now };
    return html;
  } catch (error) {
    console.warn(`[SharePreview] Could not fetch ${url}: ${String(error)}`);
    // A stale template still has the right script tags more often than not.
    return cached?.html ?? null;
  }
};

const readMeta = (html: string, attr: 'name' | 'property', key: string): string | null => {
  const tag = html.match(new RegExp(`<meta\\s+${attr}="${key}"\\s+content="([^"]*)"\\s*/?>`, 'i'));
  return tag ? decodeHtml(tag[1]) : null;
};

// Tags this module owns. They are removed from the template and written again.
// og:site_name and anything else stay as built.
const MANAGED_TAGS = [
  /<title>[\s\S]*?<\/title>\s*/gi,
  /<meta\s+name="(?:description|robots|twitter:[a-z:]+)"[^>]*>\s*/gi,
  /<meta\s+property="og:(?:title|description|type|url|image(?::[a-z_]+)?)"[^>]*>\s*/gi,
];

// The template with the page's own tags, or the template's generic tags when meta is
// null (unknown or revoked link). Story pages are never indexed either way.
export const renderPreviewPage = (template: string, meta: PreviewMeta | null, pageUrl: string | null): string => {
  const genericTitle = decodeHtml(template.match(/<title>([\s\S]*?)<\/title>/i)?.[1]?.trim() ?? '');
  const genericDescription = readMeta(template, 'property', 'og:description') ?? readMeta(template, 'name', 'description') ?? '';
  const genericUrl = readMeta(template, 'property', 'og:url');
  const genericImagePath = readMeta(template, 'property', 'og:image');
  const genericImage = genericImagePath
    ? absoluteImageUrl(genericImagePath) ?? sitePageUrl(genericImagePath)
    : null;

  const title = meta?.title || genericTitle;
  const description = meta?.description || genericDescription;
  const image = meta?.imageUrl ?? genericImage;
  const url = meta ? pageUrl : genericUrl;
  // The built banner's size tags describe only that picture.
  const imageSize = image && image === genericImage
    ? (['width', 'height'] as const).flatMap(side => {
      const value = readMeta(template, 'property', `og:image:${side}`);
      return value ? [`<meta property="og:image:${side}" content="${escapeHtml(value)}" />`] : [];
    })
    : [];

  const tags = [
    `<title>${escapeHtml(title)}</title>`,
    '<meta name="robots" content="noindex" />',
    `<meta name="description" content="${escapeHtml(description)}" />`,
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    `<meta property="og:description" content="${escapeHtml(description)}" />`,
    `<meta property="og:type" content="${meta ? 'article' : 'website'}" />`,
    ...(url ? [`<meta property="og:url" content="${escapeHtml(url)}" />`] : []),
    ...(image ? [`<meta property="og:image" content="${escapeHtml(image)}" />`, ...imageSize] : []),
    `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}" />`,
    `<meta name="twitter:title" content="${escapeHtml(title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(description)}" />`,
    ...(image ? [`<meta name="twitter:image" content="${escapeHtml(image)}" />`] : []),
  ];

  const stripped = MANAGED_TAGS.reduce((html, pattern) => html.replace(pattern, ''), template);
  const headEnd = stripped.search(/<\/head>/i);
  return `${stripped.slice(0, headEnd)}${tags.map(tag => `    ${tag}\n`).join('')}${stripped.slice(headEnd)}`;
};
