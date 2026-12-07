# uz-job-tracker-mcp

TypeScript MCP server (official `@modelcontextprotocol/sdk`, stdio). Node >= 22.13, ESM, `node:sqlite`.

## Commands
- `npm test` runs vitest. Run it after every change to `src/`.
- `npm run typecheck`, then `npm run build` to write `dist/`.
- `npm run inspect` opens the MCP Inspector for manual checks.

## Rules
- **stdout is the protocol channel.** Never `console.log` in `src/`; use `console.error`.
- All SQL lives in `src/db.ts` (`VacancyStore`). Tools call store methods.
- Every tool: zod `inputSchema` + `outputSchema`, handler wrapped in `safe()`, returns `ok(structured, text)`.
- Errors the model should see are `UserError` with an actionable message. Everything else stays generic.
- No network calls except `cbu.uz` in `src/rates.ts`. Do not add job-site scraping (hh.uz terms forbid it).
- New tool = a test in `test/server.test.ts` that calls it through the MCP `Client`, plus a row in the README table.
- Imports use `.js` extensions (NodeNext).
