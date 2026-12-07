import { readFile, stat } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { homedir } from "node:os";
import { UserError } from "./errors.js";

/** Only plain-text formats, so the tool cannot be used to read arbitrary binary or secret files. */
const ALLOWED_EXT = new Set([".md", ".markdown", ".txt"]);
const MAX_BYTES = 200 * 1024;

export async function readResume(path: string): Promise<{ path: string; text: string }> {
  const full = resolve(path.startsWith("~") ? homedir() + path.slice(1) : path);
  const ext = extname(full).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) {
    throw new UserError(
      `Resume must be a .md or .txt file, got "${ext || "no extension"}". ` +
        "Export your resume as Markdown or plain text and pass that path.",
    );
  }
  let size: number;
  try {
    size = (await stat(full)).size;
  } catch {
    throw new UserError(`Resume file not found: ${full}`);
  }
  if (size > MAX_BYTES) throw new UserError(`Resume is ${Math.round(size / 1024)} KB; the limit is 200 KB.`);
  return { path: full, text: await readFile(full, "utf8") };
}

/**
 * Canonical skill name -> regex fragments that mean it.
 * Kept small and explicit on purpose: easy to read, easy to extend, no ML.
 */
const SKILLS: Record<string, string[]> = {
  JavaScript: ["javascript", "js", "es6"],
  TypeScript: ["typescript", "ts"],
  React: ["react", "react\\.js", "reactjs"],
  "Next.js": ["next\\.js", "nextjs"],
  Vue: ["vue", "vue\\.js", "nuxt"],
  Angular: ["angular"],
  "Node.js": ["node\\.js", "nodejs", "node"],
  NestJS: ["nest\\.js", "nestjs"],
  Express: ["express\\.js", "expressjs", "express(?=\\s*(?:js|framework|server))"],
  Python: ["python"],
  Django: ["django"],
  FastAPI: ["fastapi"],
  PHP: ["php"],
  Laravel: ["laravel"],
  Go: ["golang", "go(?=\\s*(?:developer|backend|engineer))"],
  Java: ["java"],
  "C#": ["c#", "\\.net", "asp\\.net"],
  PostgreSQL: ["postgresql", "postgres"],
  MySQL: ["mysql"],
  MongoDB: ["mongodb", "mongo"],
  Redis: ["redis"],
  GraphQL: ["graphql"],
  "REST API": ["restful", "rest api", "rest apis"],
  Docker: ["docker"],
  Kubernetes: ["kubernetes", "k8s"],
  AWS: ["aws", "amazon web services"],
  "CI/CD": ["ci/cd", "github actions", "gitlab ci"],
  Git: ["git"],
  "Tailwind CSS": ["tailwind", "tailwindcss"],
  HTML: ["html", "html5"],
  CSS: ["css", "css3", "scss", "sass"],
  Testing: ["jest", "vitest", "playwright", "cypress", "unit tests?"],
  "AI tools": ["llm", "openai", "claude", "anthropic", "chatgpt", "copilot", "cursor", "ai agents?", "agentic", "mcp", "rag"],
  English: ["english", "английск\\p{L}*", "ingliz"],
  Russian: ["russian", "русск\\p{L}*", "rus tili"],
  Uzbek: ["uzbek", "узбекск\\p{L}*", "o'zbek", "oʻzbek"],
};

const PATTERNS = Object.entries(SKILLS).map(([name, alts]) => ({
  name,
  // Unicode-aware "word" boundaries so "js" does not match inside "jsonp" and Cyrillic works.
  re: new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alts.join("|")})(?![\\p{L}\\p{N}_])`, "iu"),
}));

export function extractSkills(text: string): string[] {
  return PATTERNS.filter((p) => p.re.test(text)).map((p) => p.name);
}

export interface SkillMatch {
  matched: string[];
  missing: string[];
  extra: string[];
  /** Share of the vacancy's detected skills that the resume also mentions, 0–100. */
  score: number;
}

export function matchSkills(vacancyText: string, resumeText: string): SkillMatch {
  const wanted = extractSkills(vacancyText);
  const have = new Set(extractSkills(resumeText));
  const matched = wanted.filter((s) => have.has(s));
  const missing = wanted.filter((s) => !have.has(s));
  const extra = [...have].filter((s) => !wanted.includes(s));
  const score = wanted.length ? Math.round((matched.length / wanted.length) * 100) : 0;
  return { matched, missing, extra, score };
}
