import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VacancyStore } from "../src/db.js";
import { RatesClient } from "../src/rates.js";
import { createServer } from "../src/server.js";

const CBU_SAMPLE = [
  { Ccy: "USD", Rate: "12084.47", Nominal: "1", Date: "05.12.2026" },
  { Ccy: "EUR", Rate: "13100.00", Nominal: "1", Date: "05.12.2026" },
  { Ccy: "RUB", Rate: "150.00", Nominal: "1", Date: "05.12.2026" },
];

const fakeFetch = (async () => new Response(JSON.stringify(CBU_SAMPLE))) as unknown as typeof fetch;

const VACANCY = {
  title: "Full-Stack Developer",
  company: "Acme Tashkent",
  description: "We need React, TypeScript, Node.js and PostgreSQL. Docker is a plus. Upper-intermediate English.",
  url: "https://example.com/vacancy/1",
  location: "Tashkent",
  salary_min: 1000,
  salary_max: 1800,
  currency: "USD",
  source: "Telegram",
};

type ToolResult = {
  isError?: boolean;
  content: { type: string; text: string }[];
  structuredContent?: Record<string, any>;
};

let client: Client;
let store: VacancyStore;

async function call(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  return (await client.callTool({ name, arguments: args })) as ToolResult;
}

beforeEach(async () => {
  store = new VacancyStore(":memory:");
  const server = createServer({ store, rates: new RatesClient(fakeFetch) });
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test", version: "0.0.0" });
  await Promise.all([server.connect(serverT), client.connect(clientT)]);
});

afterEach(async () => {
  await client.close();
  store.close();
});

describe("tool registry", () => {
  it("exposes every tool with an input and output schema", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "convert_salary",
      "delete_vacancy",
      "get_vacancy",
      "list_vacancies",
      "prepare_cover_letter",
      "save_cover_letter",
      "save_vacancy",
      "update_status",
    ]);
    for (const t of tools) {
      expect(t.inputSchema.type).toBe("object");
      expect(t.outputSchema?.type).toBe("object");
      expect(t.description?.length).toBeGreaterThan(20);
    }
  });
});

describe("vacancy lifecycle", () => {
  it("saves, deduplicates by url, lists, updates status and deletes", async () => {
    const first = await call("save_vacancy", VACANCY);
    expect(first.isError).toBeFalsy();
    expect(first.structuredContent?.created).toBe(true);
    const id = first.structuredContent?.vacancy.id;

    const dup = await call("save_vacancy", VACANCY);
    expect(dup.structuredContent?.created).toBe(false);
    expect(dup.structuredContent?.vacancy.id).toBe(id);

    const updated = await call("update_status", { id, status: "applied", note: "sent via email" });
    expect(updated.structuredContent?.vacancy.status).toBe("applied");

    const list = await call("list_vacancies", { status: "applied" });
    expect(list.structuredContent?.vacancies).toHaveLength(1);
    expect(list.structuredContent?.counts).toEqual({ applied: 1 });
    expect(list.content[0]?.text).toContain("1,000–1,800 USD");

    const got = await call("get_vacancy", { id });
    expect(got.structuredContent?.history.map((h: { status: string }) => h.status)).toEqual(["saved", "applied"]);

    const del = await call("delete_vacancy", { id });
    expect(del.isError).toBeFalsy();
    expect((await call("list_vacancies", {})).structuredContent?.vacancies).toHaveLength(0);
  });

  it("searches across title, company and description", async () => {
    await call("save_vacancy", VACANCY);
    await call("save_vacancy", { ...VACANCY, url: undefined, title: "Data Analyst", description: "SQL and Excel" });
    const res = await call("list_vacancies", { search: "excel" });
    expect(res.structuredContent?.vacancies.map((v: { title: string }) => v.title)).toEqual(["Data Analyst"]);
  });
});

describe("error handling", () => {
  it("returns a readable isError result for an unknown id", async () => {
    const res = await call("get_vacancy", { id: 999 });
    expect(res.isError).toBe(true);
    expect(res.content[0]?.text).toMatch(/No vacancy with id 999/);
  });

  it("rejects input that breaks the schema before the handler runs", async () => {
    const res = await call("save_vacancy", { ...VACANCY, currency: "BTC" });
    expect(res.isError).toBe(true);
  });

  it("rejects a salary range that is upside down", async () => {
    const res = await call("save_vacancy", { ...VACANCY, salary_min: 2000, salary_max: 1000 });
    expect(res.isError).toBe(true);
    expect(res.content[0]?.text).toMatch(/greater than salary_max/);
  });

  it("refuses to read a resume that is not .md or .txt", async () => {
    const { structuredContent } = await call("save_vacancy", VACANCY);
    const res = await call("prepare_cover_letter", { vacancy_id: structuredContent?.vacancy.id, resume_path: "C:/secrets/.env" });
    expect(res.isError).toBe(true);
    expect(res.content[0]?.text).toMatch(/\.md or \.txt/);
  });
});

describe("convert_salary", () => {
  it("converts USD to UZS with CBU rates", async () => {
    const res = await call("convert_salary", { amount: 1000, from: "usd", to: "UZS" });
    expect(res.structuredContent?.result).toBe(12_084_470);
    expect(res.structuredContent?.ratesDate).toBe("05.12.2026");
  });

  it("converts between two foreign currencies through UZS", async () => {
    const res = await call("convert_salary", { amount: 100, from: "EUR", to: "USD" });
    expect(res.structuredContent?.result).toBeCloseTo((100 * 13100) / 12084.47, 2);
  });

  it("reports an unknown currency", async () => {
    const res = await call("convert_salary", { amount: 1, from: "XYZ", to: "USD" });
    expect(res.isError).toBe(true);
    expect(res.content[0]?.text).toMatch(/Unknown currency "XYZ"/);
  });
});

describe("cover letter flow", () => {
  it("builds a brief with skill overlap, then stores the letter", async () => {
    const dir = mkdtempSync(join(tmpdir(), "uzjobs-"));
    const resume = join(dir, "resume.md");
    writeFileSync(resume, "# Bilol\nBuilt apps with React, TypeScript and Node.js. Used Docker and Git daily. English B2.");

    const { structuredContent } = await call("save_vacancy", VACANCY);
    const id = structuredContent?.vacancy.id;

    const brief = await call("prepare_cover_letter", { vacancy_id: id, resume_path: resume, language: "en" });
    expect(brief.isError).toBeFalsy();
    expect(brief.structuredContent?.matched).toEqual(expect.arrayContaining(["React", "TypeScript", "Node.js", "Docker", "English"]));
    expect(brief.structuredContent?.missing).toEqual(["PostgreSQL"]);
    expect(brief.structuredContent?.brief).toContain("Never invent");

    const letter = "Dear Acme team, ".repeat(10);
    const saved = await call("save_cover_letter", { id, text: letter });
    expect(saved.structuredContent?.vacancy.coverLetter).toBe(letter);
  });

  it("serves the same brief as an MCP prompt", async () => {
    const dir = mkdtempSync(join(tmpdir(), "uzjobs-"));
    const resume = join(dir, "cv.txt");
    writeFileSync(resume, "Vue and PHP developer");
    const { structuredContent } = await call("save_vacancy", VACANCY);
    const prompt = await client.getPrompt({
      name: "cover_letter",
      arguments: { vacancy_id: String(structuredContent?.vacancy.id), resume_path: resume, language: "ru" },
    });
    const msg = prompt.messages[0]?.content;
    expect(msg?.type === "text" && msg.text).toContain("in Russian");
  });
});

describe("resources", () => {
  it("lists and reads vacancies as vacancy:// resources", async () => {
    const { structuredContent } = await call("save_vacancy", VACANCY);
    const id = structuredContent?.vacancy.id;
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri)).toEqual([`vacancy://${id}`]);
    const read = await client.readResource({ uri: `vacancy://${id}` });
    expect((read.contents[0] as { text: string }).text).toContain("# Full-Stack Developer — Acme Tashkent");
  });
});
