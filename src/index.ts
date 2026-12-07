#!/usr/bin/env node
import { homedir } from "node:os";
import { join } from "node:path";

// node:sqlite prints an ExperimentalWarning on load. It is harmless, but it clutters client logs,
// so drop that one warning and keep all others. This must run before the module is imported.
const emitWarning = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  if (String(warning).includes("SQLite")) return;
  return (emitWarning as (...a: unknown[]) => void)(warning, ...rest);
}) as typeof process.emitWarning;

const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
const { VacancyStore } = await import("./db.js");
const { RatesClient } = await import("./rates.js");
const { createServer, SERVER_NAME } = await import("./server.js");

const dbPath = process.env.UZ_JOBS_DB || join(homedir(), ".uz-job-tracker", "jobs.db");
const store = new VacancyStore(dbPath);
const server = createServer({ store, rates: new RatesClient() });

const shutdown = async () => {
  await server.close();
  store.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await server.connect(new StdioServerTransport());
// stdout is the protocol channel, so all logging goes to stderr.
console.error(`[${SERVER_NAME}] ready, database: ${dbPath}`);
