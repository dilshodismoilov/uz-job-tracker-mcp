---
description: Check the package is ready to publish to npm (does not publish)
allowed-tools: Bash(npm run typecheck), Bash(npm test), Bash(npm run build), Bash(npm pack --dry-run), Bash(git status), Bash(npm view:*)
---

Run each step and stop at the first failure, showing its output:

1. `git status`: the working tree must be clean.
2. `npm run typecheck`
3. `npm test`
4. `npm run build`
5. `npm pack --dry-run`: the tarball must contain only `dist/`, `README.md`, `LICENSE`, `package.json`.
6. `npm view uz-job-tracker-mcp version`: the version in package.json must be higher than the published one (a 404 is fine before the first release).

Finish with a table: step, result. If everything passed, print the exact command for me to run
myself: `npm publish --access public`. Never run it yourself; publishing is mine to do.
