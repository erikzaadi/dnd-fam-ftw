# CLAUDE.md

@AGENTS.md

Claude Code reads this file and imports [AGENTS.md](AGENTS.md) above, which holds every rule for this repository and applies to every agent. Only what is specific to Claude lives here.

## Partial YOLO

In the [Partial YOLO](AGENTS.md#partial-yolo) mode, run its scripts (`npm run lint:fix`, `npm run lint`, `npm run tsc`) through a subagent on a cheaper model (e.g. Haiku) that returns the exit code and only the error lines; do the fixes in the main session.
