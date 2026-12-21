import { readFileSync } from 'node:fs';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerAppResource, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import type { AdventureView, GetOperationView } from './schemas.js';

const uri = 'ui://dnd-fam-ftw/turn-card.html';
export const cardMeta = { ui: { resourceUri: uri } };
// The pinned ESM bundle exports App under a minified local name. Keep it
// in the same inline module so the sandbox needs no external script URLs.
const bundle = readFileSync(new URL(import.meta.resolve('@modelcontextprotocol/ext-apps/app-with-deps')), 'utf8');
const appName = bundle.match(/(\w+) as App[,}]/)?.[1];
if (!appName) {
  throw new Error('Missing App export in MCP Apps bundle');
}

// Serialized into the page, so keep this function independent of server imports.
export function renderCard(view: AdventureView | GetOperationView) {
  const root = document.querySelector('main')!;
  root.replaceChildren();
  const turn = ('history' in view ? view.history : view.turns).at(-1);
  if (!turn) {
    return;
  }
  const action = turn.action;
  if (action) {
    const line = document.createElement('strong');
    line.textContent = `${turn.heroName ?? 'Hero'} · ${action.text} · ${action.roll}${action.target == null ? '' : ' vs ' + action.target} · ${action.success ? 'Success' : 'Failure'}`;
    root.append(line);
  }
  const story = document.createElement('p');
  story.textContent = turn.narration;
  root.append(story);
}

const html = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font:1rem/1.5 system-ui;overflow-wrap:anywhere;color-scheme:light dark;color:CanvasText}p{white-space:pre-line}</style>
</head><body><main></main><script type="module">
${bundle}
{
  const app = new ${appName}({name:'Turn card',version:'1.0.0'}, {});
  const theme = ctx => { if (ctx?.theme) { document.body.style.colorScheme = ctx.theme; } };
  app.onhostcontextchanged = theme;
  app.ontoolresult = result => {
    if (result.structuredContent) { (${renderCard})(result.structuredContent); }
  };
  await app.connect();
  theme(app.getHostContext());
}
</script></body></html>`;

export function registerTurnCard(server: McpServer) {
  const _meta = { ui: { prefersBorder: true } };
  registerAppResource(server, 'Turn card', uri, { _meta }, async () => ({
    contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text: html, _meta }],
  }));

  const registerTool = server.registerTool.bind(server);
  server.registerTool = (name, config, callback) => {
    if (config.annotations?.readOnlyHint !== true) {
      return registerTool(name, { ...config, _meta: { ...config._meta, ui: { visibility: ['model'] } } }, callback);
    }
    return registerTool(name, config, callback);
  };
}
