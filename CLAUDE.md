# CLAUDE.md

@AGENTS.md

Claude Code reads this file and imports [AGENTS.md](AGENTS.md) above, which holds every rule for this repository and applies to every agent. Only what is specific to Claude lives here.

## Partial YOLO

An opt-in variant of the default working mode in [Before committing](AGENTS.md#before-committing).

Only when the user explicitly turns it on for a named batch of work: commit each commitable slice yourself once `npm run lint` and `npm run tsc` pass from the repo root for that slice. Fix and rerun on failure; if they cannot pass, stop without committing. Stage explicit paths only, no amend/force/rebase, **never push**. `npm run lint:fix` is allowed first (ESLint autofix for shared/backend/frontend only; the full `npm run lint` is still the gate). Run these scripts through a subagent on a cheaper model (e.g. Haiku) that returns the exit code and only the error lines; do the fixes in the main session. Tests and other scripts still stay with the user unless asked. The mode ends with that batch.
