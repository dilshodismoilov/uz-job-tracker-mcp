# uz-job-tracker-mcp

An [MCP](https://modelcontextprotocol.io) server that lets Claude (or any MCP client) run your job search in Uzbekistan:

- **Track vacancies** in a local SQLite file and move them through `saved → applied → interview → offer / rejected`.
- **Compare salaries** quoted in UZS, USD, EUR or RUB using today's official rates from the Central Bank of Uzbekistan.
- **Draft tailored cover letters** from your own resume, with a skill-match check that stops the model from claiming experience you don't have.

<!-- demo GIF coming: ![demo](docs/demo.gif) -->

> **Why no job-site scraping?** The first idea was to search hh.uz directly. Its terms of use (revised 04.11.2026) forbid automated collection of site content, and its API needs a registered app even for vacancy search. So this server works on vacancies *you* paste from any source (hh.uz, Telegram channels, LinkedIn), and the only network call goes to the Central Bank's public rates endpoint.

## Install

Requires **Node.js 22.13 or newer**. It uses the built-in `node:sqlite`, so there are no native modules to compile.

### Claude Code

```bash
claude mcp add uz-job-tracker -- npx -y uz-job-tracker-mcp
```

### Claude Desktop

Open *Settings → Developer → Edit Config* and add the server to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "uz-job-tracker": {
      "command": "npx",
      "args": ["-y", "uz-job-tracker-mcp"]
    }
  }
}
```

On Windows, if Claude Desktop cannot find `npx`, use `"command": "cmd"` and `"args": ["/c", "npx", "-y", "uz-job-tracker-mcp"]`. Then restart Claude Desktop.

### Configuration

| Env var      | Default                     | Meaning                          |
| ------------ | --------------------------- | -------------------------------- |
| `UZ_JOBS_DB` | `~/.uz-job-tracker/jobs.db` | Where the SQLite file is stored. |

## What Claude can do with it

| Tool                   | What it does                                                                                       | Writes? |
| ---------------------- | -------------------------------------------------------------------------------------------------- | ------- |
| `save_vacancy`         | Save a pasted vacancy. A repeated URL returns the existing record instead of creating a duplicate. | yes     |
| `list_vacancies`       | List by status or search phrase, plus a count per status.                                          | no      |
| `get_vacancy`          | Full text, saved cover letter and status history.                                                  | no      |
| `update_status`        | Move to a new status and log a note, e.g. an interview date.                                       | yes     |
| `delete_vacancy`       | Permanent delete, marked `destructiveHint` so clients ask first.                                   | yes     |
| `convert_salary`       | Convert between currencies with CBU rates, cached for an hour.                                     | no      |
| `prepare_cover_letter` | Read your `.md`/`.txt` resume, compare skills with the vacancy, and return a writing brief.        | no      |
| `save_cover_letter`    | Store the finished draft on the vacancy.                                                           | yes     |

It also exposes:

- **Resources:** every vacancy is readable as `vacancy://{id}`, so you can attach it to a chat.
- **Prompt:** `cover_letter` (vacancy id, resume path, language `en`/`ru`/`uz`) runs the same brief from the client's prompt menu.

### Example

> **You:** Save this vacancy: *(paste from a Telegram channel)*. Then compare 15 million so'm with the $1,200 the other offer pays.
>
> **Claude:** *calls `save_vacancy`, then `convert_salary`.* Saved as #3. 15,000,000 UZS is about $1,241 at today's CBU rate, roughly the same as the other offer.
>
> **You:** Write a cover letter for #3 from `~/cv/resume.md`, in Russian.
>
> **Claude:** *calls `prepare_cover_letter`.* Skill match 80%. React, TypeScript and Node.js match; PostgreSQL is missing, so I won't claim it. *(writes the letter, calls `save_cover_letter`.)*

## How it is built

```
src/
  index.ts    entry point: stdio transport, DB path, clean shutdown
  server.ts   tools, resource and prompt, with zod input AND output schemas
  db.ts       VacancyStore, the only place that writes SQL (node:sqlite)
  rates.ts    Central Bank client: timeout, cache, injectable fetch for tests
  resume.ts   resume reading (allow-listed extensions) and skill matching
  errors.ts   UserError, an error the model is allowed to see
test/         vitest, driving a real MCP Client over an in-memory transport
```

Design choices worth knowing:

- **Errors are split in two.** A `UserError` (unknown id, bad currency, wrong file type) goes back to the model as an `isError` result with a message that says what to do next. Any other error is logged to stderr, and the model sees only a generic message, so stack traces and paths stay out of the chat.
- **Structured output.** Every tool declares an `outputSchema` and returns `structuredContent`, plus a short human-readable text.
- **The server never calls an LLM.** `prepare_cover_letter` does the deterministic part (reading the resume, skill overlap, writing rules) and the client's own model writes the letter. That keeps the server free of API keys and works in any client.
- **Least privilege.** The resume reader accepts only `.md`/`.txt` under 200 KB, so a prompt-injected request can't make it read `.env` or SSH keys. Write tools carry MCP annotations (`destructiveHint`, `idempotentHint`) so clients can ask for confirmation.

## Development

```bash
npm install
npm test           # 18 tests: tools end-to-end through an MCP client, plus unit tests
npm run build
npm run inspect    # opens the MCP Inspector against dist/index.js
```

## License

MIT
