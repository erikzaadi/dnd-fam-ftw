// Renders the small markdown subset used by the weekly owner report into mail-safe HTML.
// Every line is HTML-escaped before any markdown is applied, so report text cannot inject markup.

export const escapeHtml = (value: string): string => value
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

// Undo escapeHtml so a link URL can be checked, then escape it again for the href.
const unescapeHtml = (value: string): string => value
  .replace(/&#39;/g, "'")
  .replace(/&quot;/g, '"')
  .replace(/&gt;/g, '>')
  .replace(/&lt;/g, '<')
  .replace(/&amp;/g, '&');

const safeHref = (escapedUrl: string): string | null => {
  const raw = unescapeHtml(escapedUrl);
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? escapeHtml(raw) : null;
  } catch {
    return null;
  }
};

const applyEmphasis = (text: string): string => text
  .replace(/\*\*(?=\S)(.+?)\*\*/g, '<strong>$1</strong>')
  .replace(/(^|[^*\w])\*(?=[^\s*])([^*]+?)\*(?![*\w])/g, '$1<em>$2</em>')
  .replace(/(^|[^\w])_(?=\S)([^_]+?)_(?!\w)/g, '$1<em>$2</em>');

// Input is already escaped. Code spans and links are set aside first so their contents
// (code text, link URLs) are never touched by the emphasis rules.
function renderInline(escaped: string): string {
  const held: string[] = [];
  const hold = (html: string): string => {
    held.push(html);
    return `${held.length - 1}`;
  };
  let text = escaped.replace(/`([^`]+)`/g, (_m, code: string) => hold(`<code>${code}</code>`));
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label: string, url: string) => {
    const href = safeHref(url);
    return href ? hold(`<a href="${href}">${applyEmphasis(label)}</a>`) : match;
  });
  text = applyEmphasis(text);
  // Two passes: a link label can hold a code span.
  for (let pass = 0; pass < 2; pass++) {
    text = text.replace(/(\d+)/g, (m: string, index: string) => held[Number(index)] ?? m);
  }
  return text;
}

type ListKind = 'ul' | 'ol';

export function renderReportMarkdown(markdown: string): string {
  const blocks: string[] = [];
  let list: { kind: ListKind; items: string[] } | null = null;
  const closeList = () => {
    if (list) {
      blocks.push(`<${list.kind} style="margin:0 0 12px;padding-left:24px">${list.items.map(item => `<li>${item}</li>`).join('')}</${list.kind}>`);
      list = null;
    }
  };
  const addItem = (kind: ListKind, content: string) => {
    let current = list;
    if (current?.kind !== kind) {
      closeList();
      current = { kind, items: [] };
      list = current;
    }
    current.items.push(renderInline(content));
  };

  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = escapeHtml(rawLine.trim());
    if (!line) {
      closeList();
      continue;
    }
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    const bullet = /^[-*]\s+(.+)$/.exec(line);
    const numbered = /^\d+\.\s+(.+)$/.exec(line);
    if (heading) {
      closeList();
      const level = heading[1].length;
      const size = level === 1 ? 22 : level === 2 ? 18 : 16;
      blocks.push(`<h${level} style="font-size:${size}px;margin:16px 0 8px">${renderInline(heading[2])}</h${level}>`);
    } else if (bullet) {
      addItem('ul', bullet[1]);
    } else if (numbered) {
      addItem('ol', numbered[1]);
    } else {
      closeList();
      blocks.push(`<p style="margin:0 0 12px">${renderInline(line)}</p>`);
    }
  }
  closeList();

  return `<!doctype html><html><body style="margin:0;padding:16px"><div style="font-family:sans-serif;font-size:15px;line-height:1.5;color:#0f172a;max-width:640px">${blocks.join('')}</div></body></html>`;
}
