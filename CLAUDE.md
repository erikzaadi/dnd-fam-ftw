# CLAUDE.md

@AGENTS.md

Claude Code reads this file and imports [AGENTS.md](AGENTS.md) above, which holds every rule for this repository and applies to every agent. Only what is specific to Claude lives here.

## Running checks

Run the long check scripts (`npm run install:all`, `npm run lint`, `npm run lint:fix`, `npm run tsc`, `npm test`, `npm run verify`, in [Partial YOLO](AGENTS.md#partial-yolo) and in [Taking an issue](AGENTS.md#taking-an-issue)) through a subagent on a cheaper model (e.g. Haiku) that returns each exit code and only the failing lines; do the fixes in the main session.

## Taking an issue

AGENTS.md is already loaded above, so don't read it again. If `main` changed since the session started, re-read only its [Taking an issue](AGENTS.md#taking-an-issue) section.
