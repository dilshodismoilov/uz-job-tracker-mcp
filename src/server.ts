import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { CURRENCIES, STATUSES, type Vacancy, type VacancyStore } from "./db.js";
import { UserError } from "./errors.js";
import type { RatesClient } from "./rates.js";
import { matchSkills, readResume } from "./resume.js";

export const SERVER_NAME = "uz-job-tracker";
export const SERVER_VERSION = "0.1.0";

export interface ServerDeps {
  store: VacancyStore;
  rates: RatesClient;
}

// ---------- shared schemas ----------

const vacancySchema = z.object({
  id: z.number().int(),
  title: z.string(),
  company: z.string(),
  description: z.string(),
  url: z.string().nullable(),
  location: z.string().nullable(),
  salaryMin: z.number().nullable(),
  salaryMax: z.number().nullable(),
  currency: z.enum(CURRENCIES).nullable(),
  source: z.string().nullable(),
  status: z.enum(STATUSES),
  coverLetter: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const idArg = z.number().int().positive().describe("Vacancy id from save_vacancy or list_vacancies");

// ---------- result helpers ----------

function ok(structured: Record<string, unknown>, text: string): CallToolResult {
  return { content: [{ type: "text", text }], structuredContent: structured };
}

/**
 * Every tool handler runs through this. Expected problems (UserError) go back to the model
 * as a readable isError result it can act on; anything else is logged to stderr and hidden,
 * so stack traces and file paths never leak into the conversation.
 */
async function safe(fn: () => Promise<CallToolResult> | CallToolResult): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof UserError) {
      return { isError: true, content: [{ type: "text", text: err.message }] };
    }
    console.error(`[${SERVER_NAME}] unexpected error:`, err);
    return { isError: true, content: [{ type: "text", text: "Unexpected server error. Details were logged by the server." }] };
  }
}

function salaryText(v: Vacancy): string {
  if (v.salaryMin == null && v.salaryMax == null) return "salary not stated";
  const fmt = (n: number) => n.toLocaleString("en-US");
  const range =
    v.salaryMin != null && v.salaryMax != null
      ? `${fmt(v.salaryMin)}–${fmt(v.salaryMax)}`
      : v.salaryMin != null
        ? `from ${fmt(v.salaryMin)}`
        : `up to ${fmt(v.salaryMax!)}`;
  return `${range} ${v.currency ?? ""}`.trim();
}

function oneLine(v: Vacancy): string {
  return `#${v.id} [${v.status}] ${v.title} — ${v.company}${v.location ? ` (${v.location})` : ""}, ${salaryText(v)}`;
}

function vacancyMarkdown(v: Vacancy): string {
  return [
    `# ${v.title} — ${v.company}`,
    `- id: ${v.id}`,
    `- status: ${v.status}`,
    `- location: ${v.location ?? "not stated"}`,
    `- salary: ${salaryText(v)}`,
    v.url ? `- url: ${v.url}` : null,
    "",
    "## Description",
    v.description,
    v.coverLetter ? `\n## Saved cover letter\n${v.coverLetter}` : null,
  ]
    .filter((l) => l !== null)
    .join("\n");
}

const LANGUAGE_NAMES = { en: "English", ru: "Russian", uz: "Uzbek (Latin script)" } as const;

function coverLetterBrief(v: Vacancy, resume: string, language: keyof typeof LANGUAGE_NAMES): string {
  const m = matchSkills(`${v.title}\n${v.description}`, resume);
  return [
    `Write a cover letter in ${LANGUAGE_NAMES[language]} for vacancy #${v.id}: "${v.title}" at ${v.company}.`,
    "",
    "Rules:",
    "- 180–250 words, three short paragraphs, no generic filler.",
    "- Only claim experience that appears in the resume below. Never invent employers, years or numbers.",
    `- Lead with the strongest overlap: ${m.matched.join(", ") || "none detected, so use the closest real experience"}.`,
    m.missing.length
      ? `- The vacancy also asks for: ${m.missing.join(", ")}. Do not pretend to have these; mention a willingness or a related skill only if the resume supports it.`
      : "- The resume covers every skill the vacancy mentions.",
    "- When done, call save_cover_letter with this vacancy id so the draft is stored.",
    "",
    "## Vacancy",
    vacancyMarkdown(v),
    "",
    "## Resume",
    resume,
  ].join("\n");
}

// ---------- server ----------

export function createServer({ store, rates }: ServerDeps): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "Tracks the user's job applications in a local SQLite file. Save a vacancy from text the user pastes, " +
        "move it through statuses (saved → applied → interview → offer/rejected), convert salaries with official " +
        "Central Bank of Uzbekistan rates, and prepare tailored cover letters from the user's resume file.",
    },
  );

  server.registerTool(
    "save_vacancy",
    {
      title: "Save vacancy",
      description:
        "Save a job vacancy the user found (for example pasted from a job site) to the local tracker. " +
        "If a vacancy with the same url already exists, it is returned instead of creating a duplicate.",
      inputSchema: {
        title: z.string().min(1).max(200).describe("Job title, e.g. 'Full-Stack Developer'"),
        company: z.string().min(1).max(200),
        description: z.string().min(1).max(20_000).describe("Full vacancy text: duties, requirements, conditions"),
        url: z.url().optional().describe("Link to the original posting"),
        location: z.string().max(100).optional().describe("City or 'remote', e.g. 'Tashkent'"),
        salary_min: z.number().nonnegative().optional(),
        salary_max: z.number().nonnegative().optional(),
        currency: z.enum(CURRENCIES).optional(),
        source: z.string().max(100).optional().describe("Where it was found, e.g. 'hh.uz', 'Telegram', 'LinkedIn'"),
      },
      outputSchema: { vacancy: vacancySchema, created: z.boolean() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (a) =>
      safe(() => {
        const { vacancy, created } = store.save({
          title: a.title,
          company: a.company,
          description: a.description,
          url: a.url,
          location: a.location,
          salaryMin: a.salary_min,
          salaryMax: a.salary_max,
          currency: a.currency,
          source: a.source,
        });
        return ok(
          { vacancy, created },
          `${created ? "Saved" : "Already saved"}: ${oneLine(vacancy)}`,
        );
      }),
  );

  server.registerTool(
    "list_vacancies",
    {
      title: "List vacancies",
      description: "List saved vacancies, newest activity first, with a count per status. Filter by status or a search phrase.",
      inputSchema: {
        status: z.enum(STATUSES).optional(),
        search: z.string().max(100).optional().describe("Matches title, company or description"),
        limit: z.number().int().min(1).max(200).default(50),
      },
      outputSchema: {
        vacancies: z.array(vacancySchema.omit({ description: true, coverLetter: true })),
        counts: z.record(z.string(), z.number()),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (a) =>
      safe(() => {
        const list = store.list({ status: a.status, search: a.search, limit: a.limit });
        const counts = store.countsByStatus();
        const vacancies = list.map(({ description: _d, coverLetter: _c, ...rest }) => rest);
        const summary = Object.entries(counts).map(([s, n]) => `${s}: ${n}`).join(", ") || "empty";
        const text = list.length
          ? `${list.map(oneLine).join("\n")}\n\nPipeline — ${summary}`
          : `No vacancies match. Pipeline — ${summary}`;
        return ok({ vacancies, counts }, text);
      }),
  );

  server.registerTool(
    "get_vacancy",
    {
      title: "Get vacancy",
      description: "Get one vacancy with its full description, saved cover letter and status history.",
      inputSchema: { id: idArg },
      outputSchema: {
        vacancy: vacancySchema,
        history: z.array(z.object({ status: z.enum(STATUSES), note: z.string().nullable(), changedAt: z.string() })),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ id }) =>
      safe(() => {
        const vacancy = store.get(id);
        const history = store.history(id);
        const hist = history.map((h) => `- ${h.changedAt} ${h.status}${h.note ? `: ${h.note}` : ""}`).join("\n");
        return ok({ vacancy, history }, `${vacancyMarkdown(vacancy)}\n\n## History\n${hist}`);
      }),
  );

  server.registerTool(
    "update_status",
    {
      title: "Update application status",
      description: "Move a vacancy to a new status and log it with an optional note (e.g. interview date).",
      inputSchema: {
        id: idArg,
        status: z.enum(STATUSES),
        note: z.string().max(1000).optional(),
      },
      outputSchema: { vacancy: vacancySchema },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ id, status, note }) =>
      safe(() => {
        const vacancy = store.updateStatus(id, status, note);
        return ok({ vacancy }, `Updated: ${oneLine(vacancy)}`);
      }),
  );

  server.registerTool(
    "delete_vacancy",
    {
      title: "Delete vacancy",
      description: "Permanently delete a vacancy and its history. Prefer update_status 'archived' unless the user asks to delete.",
      inputSchema: { id: idArg },
      outputSchema: { deleted: z.number().int() },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ id }) =>
      safe(() => {
        store.delete(id);
        return ok({ deleted: id }, `Deleted vacancy #${id}.`);
      }),
  );

  server.registerTool(
    "convert_salary",
    {
      title: "Convert salary",
      description:
        "Convert an amount between currencies using today's official Central Bank of Uzbekistan rates (cbu.uz). " +
        "Use it to compare offers quoted in UZS and USD.",
      inputSchema: {
        amount: z.number().nonnegative(),
        from: z.string().length(3).describe("ISO code, e.g. UZS, USD, EUR, RUB"),
        to: z.string().length(3).describe("ISO code, e.g. USD"),
      },
      outputSchema: {
        amount: z.number(),
        from: z.string(),
        to: z.string(),
        result: z.number(),
        rate: z.number(),
        ratesDate: z.string(),
        source: z.string(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ amount, from, to }) =>
      safe(async () => {
        const c = await rates.convert(amount, from, to);
        const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
        return ok(
          { ...c },
          `${fmt(c.amount)} ${c.from} = ${fmt(c.result)} ${c.to} (CBU rate of ${c.ratesDate}; 1 ${c.from} = ${c.rate.toPrecision(6)} ${c.to})`,
        );
      }),
  );

  server.registerTool(
    "prepare_cover_letter",
    {
      title: "Prepare cover letter",
      description:
        "Read the user's resume (.md or .txt) and a saved vacancy, compare their skills, and return a writing brief. " +
        "Then write the letter from the brief yourself and store it with save_cover_letter.",
      inputSchema: {
        vacancy_id: idArg,
        resume_path: z.string().min(1).describe("Absolute path to the resume, e.g. C:/Users/me/resume.md or ~/resume.md"),
        language: z.enum(["en", "ru", "uz"]).default("en"),
      },
      outputSchema: {
        vacancyId: z.number().int(),
        resumePath: z.string(),
        matched: z.array(z.string()),
        missing: z.array(z.string()),
        extra: z.array(z.string()),
        score: z.number(),
        brief: z.string(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ vacancy_id, resume_path, language }) =>
      safe(async () => {
        const vacancy = store.get(vacancy_id);
        const resume = await readResume(resume_path);
        const match = matchSkills(`${vacancy.title}\n${vacancy.description}`, resume.text);
        const brief = coverLetterBrief(vacancy, resume.text, language);
        const header =
          `Skill match ${match.score}% — matched: ${match.matched.join(", ") || "none"}; ` +
          `missing: ${match.missing.join(", ") || "none"}.\n\n`;
        return ok({ vacancyId: vacancy.id, resumePath: resume.path, ...match, brief }, header + brief);
      }),
  );

  server.registerTool(
    "save_cover_letter",
    {
      title: "Save cover letter",
      description: "Store a cover letter draft on a vacancy, replacing any earlier draft.",
      inputSchema: { id: idArg, text: z.string().min(50).max(10_000) },
      outputSchema: { vacancy: vacancySchema },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ id, text }) =>
      safe(() => {
        const vacancy = store.saveCoverLetter(id, text);
        return ok({ vacancy }, `Cover letter saved on #${id} (${text.split(/\s+/).length} words).`);
      }),
  );

  // Each vacancy is also readable as a resource, so a client can attach it to a chat directly.
  server.registerResource(
    "vacancy",
    new ResourceTemplate("vacancy://{id}", {
      list: () => ({
        resources: store.list({ limit: 200 }).map((v) => ({
          uri: `vacancy://${v.id}`,
          name: `${v.title} — ${v.company}`,
          mimeType: "text/markdown",
        })),
      }),
    }),
    { title: "Saved vacancy", description: "A saved vacancy as Markdown", mimeType: "text/markdown" },
    (uri, { id }) => {
      const v = store.get(Number(id));
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text: vacancyMarkdown(v) }] };
    },
  );

  // A prompt the user can pick from the client's menu (e.g. "/" in Claude Code) for the same flow.
  server.registerPrompt(
    "cover_letter",
    {
      title: "Write a cover letter",
      description: "Draft a cover letter for a saved vacancy from your resume file",
      argsSchema: {
        vacancy_id: z.string().describe("Vacancy id"),
        resume_path: z.string().describe("Path to your resume (.md or .txt)"),
        language: z.string().optional().describe("en, ru or uz (default en)"),
      },
    },
    async ({ vacancy_id, resume_path, language }) => {
      const lang = language === "ru" || language === "uz" ? language : "en";
      const vacancy = store.get(Number(vacancy_id));
      const resume = await readResume(resume_path);
      return {
        messages: [{ role: "user", content: { type: "text", text: coverLetterBrief(vacancy, resume.text, lang) } }],
      };
    },
  );

  return server;
}
