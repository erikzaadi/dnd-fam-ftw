# Contributing

Thanks for wanting to help. This is a small family project: an AI-narrated story game with simplified, D&D-inspired rules (three stats, a d20, HP and rescues). It is not a full tabletop rules implementation, and it is not trying to become one.

Bug reports, small fixes, documentation corrections and ideas are all welcome. For anything bigger (a new mode, a new mechanic, a new provider), open an issue first so we can talk about whether it fits before you spend an evening on it.

Everyone taking part is expected to follow the [code of conduct](CODE_OF_CONDUCT.md).

## Reporting a bug

Open a [GitHub issue](https://github.com/erikzaadi/dnd-fam-ftw/issues) with:

- What you did, what you expected, and what happened instead.
- Where: the hosted site ([dnd-fam-ftw.erikzaadi.com](https://dnd-fam-ftw.erikzaadi.com)) or your own setup, browser and device, and the commit you are running if self-hosted.
- Steps to reproduce, if you have them. A session history JSON (`/api/session/<id>/history`) helps a lot for story or turn bugs.

Please redact before posting: API keys, access tokens, email addresses, and any story text you would not want public (family names, private jokes).

## Security issues

General hardening ideas are fine as a normal issue labeled `security`. Anything exploitable (reaching another realm's data, bypassing sign-in, leaking tokens) please report privately with **Report a vulnerability** on the repository's [Security tab](https://github.com/erikzaadi/dnd-fam-ftw/security) instead of a public issue. [SECURITY.md](SECURITY.md) says what to include and what is in scope. Only the latest `main` is supported; there are no release branches.

## First local run

Follow [Run it locally in the README](README.md#run-it-locally). In short: Node 24, `npm run install:all`, then open `http://localhost:5173/`.

- Try it with `npm run dev:mock`: no key, no cost, canned narration, no generated pictures.
- For real play, add a root `.env` with at least `OPENAI_API_KEY` and run `npm run dev`.

Normal gameplay calls your configured AI provider and can cost money. Tests and Playwright runs use mocked narration and make no paid calls.

## Where things live

| Path | What |
| --- | --- |
| `packages/shared/` | Types and constants shared by backend and frontend |
| `backend/` | Express API, game engine, AI orchestration, SQLite persistence, CLI |
| `frontend/` | React app ([frontend/README.md](frontend/README.md)) |
| `terraform/`, `scripts/` | AWS infrastructure and deploy scripts |
| `docs/` | Screenshots and the MCP (AI assistant) guides |

Reference docs: [GAME_ENGINE_RULES.md](GAME_ENGINE_RULES.md) (mechanics), [MULTI_AGENT_WORKFLOW.md](MULTI_AGENT_WORKFLOW.md) (how a turn is generated), [DM_PREP.md](DM_PREP.md), [docs/architecture.md](docs/architecture.md), [docs/configuration.md](docs/configuration.md), [docs/operations.md](docs/operations.md), [MANAGE.md](MANAGE.md) (CLI), [PRODUCT.md](PRODUCT.md) (design intent). [AGENTS.md](AGENTS.md) holds the coding conventions, checks and issue rules; its conventions apply to everyone, people and AI agents alike. [CLAUDE.md](CLAUDE.md) imports it for Claude Code and adds only what is specific to Claude.

## Taking an issue

1. Look for issues labeled [`good first issue`](https://github.com/erikzaadi/dnd-fam-ftw/labels/good%20first%20issue) (or any open issue that interests you).
2. Comment on it that you would like to take it.
3. Wait until Erik assigns it to you, so nobody (person or AI agent) builds the same thing at the same time. Skip issues already assigned to someone else.
4. Branch from `main`, make the change and run the [checks](#checks).
5. Open a pull request with `Closes #N` (the issue number) in its description.

AI agents follow their own steps in [AGENTS.md](AGENTS.md#taking-an-issue).

Every pull request gets a [risk level](AGENTS.md#risk-levels) (low, medium or high), worked out from what it changes. Low ones from this repository's own branches merge by themselves once their checks are green. Everything else waits for the maintainer, and pull requests from outside contributors are always reviewed by the maintainer before they merge, whatever their level.

## Making a change

1. Branch from `main` and keep each pull request to one topic.
2. Follow the conventions: no em dashes (use a hyphen or colon), braces on every `if`, `Tooltip.tsx` instead of `title`, `devLog` for debug logging, shared API types in `packages/shared/src/types.ts`.
3. Add or update tests for behavior changes. Copy-only changes do not need snapshot tests that freeze the wording.
4. Update the docs the change affects: player-visible rules in `frontend/src/pages/HowToPlay.tsx`, mechanics in `GAME_ENGINE_RULES.md`, CLI in `MANAGE.md`, env vars in `docs/configuration.md` and `.env.example`. If controls moved, regenerate screenshots (below).
5. In the pull request, say what you checked and how. "Ran lint and unit tests" and "clicked through one turn locally" are both useful; please do not claim checks you did not run.

## Checks

Run from the repo root:

| Command | What it checks |
| --- | --- |
| `npm run verify` | Shorthand for `lint`, `tsc` and `test` in one go: the usual check before opening a pull request |
| `npm run lint` | ESLint (shared, backend, frontend), actionlint, yamllint and shellcheck on workflows and scripts, and the docs check below |
| `npm run lint:docs` | Markdown links, images and anchors resolve; no links into local planning folders; no em or en dashes in Markdown or frontend source |
| `npm run tsc` | TypeScript for shared, backend, frontend |
| `npm test` | Backend and frontend unit tests |
| `npm run test:integration` | Backend integration tests (temp SQLite, mocked narration) |
| `npm run test:e2e` | Playwright end-to-end tests (mocked narration) |
| `npm run lint:fix` | ESLint autofix |

Targeted variants (`lint:frontend`, `tsc:backend`, `test:backend`, ...) are listed in [AGENTS.md](AGENTS.md#before-committing). Pick the checks that fit your change; a docs-only change does not need the full suite.

Tools outside npm: `npm run lint` needs `actionlint` and `shellcheck` on your PATH, and yamllint in a local venv (`npm run setup:lint` creates it). Playwright needs Chromium once: `npm run setup:playwright`.

## Screenshots

README screenshots come from `npm run generate-readme-screenshots` (self-contained, mocked AI, no paid calls). Visual snapshot baselines are refreshed with `npm run test:visual:update` while the dev server runs. Look at the generated images before committing them. `docs/CodexMCP.png` is a manual capture; check manual captures for personal content before committing.

To see the screens a frontend change touches, take pictures of them, phone and wide, into `/tmp/dnd-screens` (or `SCREENS_OUT`). Self-contained too: seeded adventures in a throwaway database, mocked AI.

```bash
git diff --name-only origin/main... | node frontend/tests/screens/pick-screens.mjs   # which screens
SCREENS=home,play npm exec --prefix frontend -- playwright test --config frontend/playwright.screens.config.ts
```

Without `SCREENS` it takes all of them. The screens and the files that affect each one are in [`frontend/tests/screens/screens.ts`](frontend/tests/screens/screens.ts): add an entry when you add a page.

CI does the same for every pull request that touches the UI, and comments before and after pictures of the screens that look different. A line `Screens: home, car` in the description adds screens, and `Screens: none` skips them, from the next push.

To see only what your branch changed, take them on main first, then compare:

```bash
git switch --detach origin/main
SCREENS_OUT=/tmp/dnd-screens-main npm exec --prefix frontend -- playwright test --config frontend/playwright.screens.config.ts
git switch -
SCREENS_BASELINE=/tmp/dnd-screens-main npm exec --prefix frontend -- playwright test --config frontend/playwright.screens.config.ts
node frontend/tests/screens/summarize.mjs /tmp/dnd-screens /tmp/dnd-screens-main
```

The compare run fails when a screen changed; that is only its way of telling you. The before, after and diff pictures and `changes.json` are in `/tmp/dnd-screens/changes`.

## Sound files

Music and sound effects live in `frontend/public/sound/`. After adding or replacing one, run `node scripts/normalize-audio.mjs` from the repository root (it needs `ffmpeg`), listen to what it changed and commit it with the new file:

- Music goes to -20 LUFS and 128 kbps, effects to -16 LUFS, with a true peak of at most -1 dB.
- Files already within 1 LU of their target are left alone, so a second run only checks them.
- Add the source and license of a new file to [CREDITS.md](CREDITS.md).

## License

By contributing you agree that your contribution is licensed under the project's [AGPL-3.0-or-later](LICENSE) license.
