---
name: add-mcp-tool
description: Add a new tool to the uz-job-tracker MCP server following the project's conventions (zod input and output schemas, safe() wrapper, store method, end-to-end test, README row). Use when asked to add, create or expose a new tool or capability in this server.
---

# Add an MCP tool

Follow these steps in order. Do not skip the test.

1. **Name and contract first.** Pick a `snake_case` verb_noun name. Write down in one line:
   input → output, and whether it writes data. Tell the user before coding if it needs the network
   (only `cbu.uz` is allowed; see CLAUDE.md).

2. **Storage (if needed).** Add a method to `VacancyStore` in `src/db.ts`. SQL stays there.
   Throw `UserError` with an actionable message for anything the model could fix (unknown id, bad range).

3. **Register the tool** in `src/server.ts`, next to similar tools:
   - `title`, and a `description` that tells the model *when* to use it.
   - `inputSchema`: zod with `.describe()` on non-obvious fields, and limits (`.max()`, `.int()`, `.positive()`).
   - `outputSchema`: reuse `vacancySchema` where possible.
   - `annotations`: `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`. Be honest.
   - Handler: `(args) => safe(() => ok(structured, text))`. The text should be one short human line.

4. **Test it through the protocol.** In `test/server.test.ts`, call it with `call("name", {...})`.
   Cover the happy path and at least one `isError` case. Update the tool-list test.

5. **Document it.** Add one row to the tools table in `README.md`.

6. **Verify.** Run `npm test` and `npm run build`. Report the test count. If anything fails, fix it
   and do not report success.
