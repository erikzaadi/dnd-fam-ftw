import { TEXT_LIMITS } from '@dnd-fam-ftw/shared';
import type { App } from '@modelcontextprotocol/ext-apps';
import { readFileSync } from 'node:fs';
import type { McpServer, RegisteredTool, ToolAnnotations } from '@modelcontextprotocol/server';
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

// The cheer the card plays (#564), inlined as a data: URI so the card loads no URLs. Copy of
// the website's sound for the same moments in backend/public/sounds, which every deploy ships.
const readSound = (file: string): string => {
  try {
    return 'data:audio/mpeg;base64,' + readFileSync(new URL(`../../public/sounds/${file}`, import.meta.url)).toString('base64');
  } catch {
    console.warn(`[MCP] Turn card sound missing: ${file}`);
    return '';
  }
};
const cheerSound = readSound('huzzah-1.mp3');

// Serialized into the page, so keep this function independent of server imports.
export function renderCard(view: AdventureView | GetOperationView, root: HTMLElement, app: App, adventureId: string, limit: number, cheerSound: string) {
  root.replaceChildren();
  const ui = {
    add<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', parent = root) {
      const node = document.createElement(tag);
      node.textContent = text;
      parent.append(node);
      return node;
    },
  };
  const op = 'done' in view ? view : null;
  const adventure = 'history' in view ? view : null;
  const key = 'turn-card:' + adventureId;
  const revision = view.revision ?? -1;
  // Same-origin frames can retire older cards without polling the server.
  let stale = op?.operation.resultRevision != null && op.operation.resultRevision < revision;
  try {
    const latest = Number(localStorage.getItem(key) ?? -1);
    stale ||= latest > revision;
    if (latest < revision) {
      localStorage.setItem(key, String(revision));
    }
  } catch {
    // Some hosts disable storage in sandboxed frames.
  }
  if ((op?.done === false && op.turns.length === 0) || adventure?.activeOperation) {
    ui.add('p', 'The DM is writing...');
    return;
  }
  const turns = op ? [...op.turns].reverse() : adventure!.history.slice(-1);
  const newest = turns[0];
  // New turns only: a level-up or a rolled natural 20 plays the cheer, like the website. Once
  // per result, so a re-render, an older card or an adventure's history plays nothing.
  let cheer = '';
  if (op && newest?.turnId != null) {
    const leveled = turns.some(turn => (turn.levelUps ?? []).length > 0);
    const natural20 = turns.some(turn => turn.action != null && turn.action.total != null && turn.action.roll === 20);
    cheer = leveled || natural20 ? cheerSound : '';
    try {
      const played = 'turn-card-sound:' + adventureId;
      if (cheer && Number(localStorage.getItem(played) ?? -1) >= newest.turnId) {
        cheer = '';
      } else if (cheer) {
        localStorage.setItem(played, String(newest.turnId));
      }
    } catch {
      // Without storage only get_operation results play.
    }
  }
  if (newest?.hasImage && newest.turnId != null && adventureId) {
    const slot = ui.add('div');
    void app.callServerTool({ name: 'get_scene_image', arguments: { adventureId, turnId: newest.turnId } })
      .then(result => {
        const image = result.content.find(block => block.type === 'image');
        if (!result.isError && image?.type === 'image') {
          const picture = ui.add('img', '', slot);
          picture.alt = 'Scene';
          picture.src = 'data:' + image.mimeType + ';base64,' + image.data;
        }
      }).catch(() => undefined);
  }
  for (const turn of turns) {
    const section = turn === newest ? root : ui.add('details');
    if (section !== root) {
      ui.add('summary', 'Earlier turn', section);
    }
    const a = turn.action;
    if (a) {
      const target = a.target == null ? '' : ' vs ' + a.target;
      // A host can show a result from before bonuses existed with this newer card.
      const parts = (a.bonuses ?? []).map(part => ` ${part.amount < 0 ? '-' : '+'} ${Math.abs(part.amount)} ${part.label}`).join('');
      const die = a.roll === 20 || a.roll === 1 ? `Natural ${a.roll}` : a.roll;
      const dice = a.roll > 0 ? ` · ${die}${parts}${parts ? ' = ' + a.total : ''}${target} · ${a.success ? 'Success' : 'Failure'}` : '';
      ui.add('strong', `${turn.heroName ?? 'Hero'} · ${a.text}${dice}`, section);
    }
    if (turn === newest && cheer) {
      // Hosts block sound until someone touches the frame: then offer a button instead.
      const slot = ui.add('span', '', section);
      const play = () => new Audio(cheer).play();
      play().catch(() => {
        const button = ui.add('button', 'Play the cheer', slot);
        button.onclick = () => {
          button.remove();
          void play().catch(() => undefined);
        };
      });
    }
    if (turn.rollNarration) {
      ui.add('em', turn.rollNarration, section);
    }
    ui.add('p', turn.narration, section);
    turn.changes.forEach(change => ui.add('small', change, section));
  }
  if (op?.done === false) {
    ui.add('p', 'The DM is writing...');
  }
  if (!newest) {
    ui.add('p', adventure?.resolution ?? op?.message ?? adventure?.title ?? '');
  }
  const party = op?.partyHealth ?? adventure?.party ?? [];
  const enemies = (op?.combat?.ended ? null : op?.combat?.encounter ?? adventure?.encounter)?.enemies ?? [];
  for (const member of [...party, ...enemies]) {
    const active = 'isActive' in member ? member.isActive : 'id' in member && member.id === adventure?.activeHeroId;
    const label = ui.add('label', (active ? '▶ ' : '') + member.name + (member.status === 'downed' ? ' (downed)' : ''));
    const bar = ui.add('progress', '', label);
    bar.max = member.maxHp;
    bar.value = member.hp;
    ui.add('span', member.hp + ' / ' + member.maxHp, label);
  }
  const hero = adventure?.status === 'active' && adventure.activeHeroName
    ? { name: adventure.activeHeroName, isAi: adventure.activeHeroIsAi } : op?.nextHero;
  if (!hero || op?.operation.status === 'failed') {
    return;
  }
  const controls = ui.add('fieldset');
  controls.disabled = stale;
  window.onstorage = event => {
    if (event.key === key && Number(event.newValue) > revision) {
      controls.disabled = true;
    }
  };
  const actions = {
    async send(text: string) {
      if (!text || controls.disabled) {
        return;
      }
      controls.disabled = true;
      try {
        const result = await app.sendMessage({ role: 'user', content: [{ type: 'text', text }] });
        if (!result.isError) {
          return;
        }
      } catch {
        // Hosts may decline messages.
      }
      ui.add('small', 'Please send your message in chat.');
    },
  };
  if (hero.isAi) {
    const line = 'Let ' + hero.name + ' act';
    ui.add('button', line, controls).onclick = () => actions.send(line);
  } else {
    const input = ui.add('input', '', controls);
    input.placeholder = 'What does ' + hero.name + ' do?';
    input.maxLength = limit;
    ui.add('button', 'Send', controls).onclick = () => actions.send(input.value.trim());
    ui.add('button', 'Give me ideas', controls).onclick = () => actions.send('Give me ideas');
  }
}

export const cardCss = `body{font:1rem/1.5 system-ui;overflow-wrap:anywhere;color-scheme:light dark;color:CanvasText}p{white-space:pre-line}
img{width:100%;max-height:18rem;object-fit:contain;border-radius:12px}
small,em{display:block}label{display:grid;grid-template-columns:1fr 30% auto;align-items:center;gap:.6rem}
progress{width:100%;accent-color:#21966c}fieldset{display:flex;flex-wrap:wrap;gap:6px;border:0;padding:12px 0;margin:0;min-width:0}
input,button{font:inherit;padding:7px;border:1px solid #8888;border-radius:8px}
input{min-width:0;flex:1 1 12rem}button:enabled{cursor:pointer;background:#51429c;color:white}
`;

const html = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>${cardCss}</style>
</head><body><main></main><script type="module">
${bundle}
{
  const app = new ${appName}({name:'Turn card',version:'1.0.0'}, {});
  const theme = ctx => { if (ctx?.theme) { document.body.style.colorScheme = ctx.theme; } };
  app.onhostcontextchanged = theme;
  let id;
  app.ontoolinput = input => { id = input.arguments?.adventureId; };
  app.ontoolresult = result => {
    if (result.structuredContent) { (${renderCard})(result.structuredContent, document.querySelector('main'), app,
      result.structuredContent.id ?? result._meta?.adventureId ?? id, ${TEXT_LIMITS.playerAction}, ${JSON.stringify(cheerSound)}); }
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

  // registerTool is overloaded in SDK v2, so the wrapper names the one config field it reads
  // and passes everything else through untouched.
  type ToolConfig = { annotations?: ToolAnnotations; _meta?: Record<string, unknown> };
  type RegisterTool = (name: string, config: ToolConfig, callback: unknown) => RegisteredTool;
  const registerTool = server.registerTool.bind(server) as RegisterTool;
  const wrapped: RegisterTool = (name, config, callback) => {
    if (config.annotations?.readOnlyHint !== true) {
      return registerTool(name, { ...config, _meta: { ...config._meta, ui: { visibility: ['model'] } } }, callback);
    }
    return registerTool(name, config, callback);
  };
  server.registerTool = wrapped as McpServer['registerTool'];
}
