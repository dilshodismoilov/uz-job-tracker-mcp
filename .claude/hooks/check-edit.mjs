#!/usr/bin/env node
// PostToolUse hook: runs after Claude edits or writes a file.
// For TypeScript files in src/ it
//   1. blocks console.log (stdout is the MCP protocol channel; one stray log breaks the client),
//   2. typechecks the project.
// Exit code 2 sends stderr back to Claude as feedback, so it fixes the problem in its next step.
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { relative } from "node:path";

const input = JSON.parse(readFileSync(0, "utf8"));
const file = input.tool_input?.file_path ?? "";
const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
const rel = relative(root, file).replaceAll("\\", "/");

if (!/^src\/.*\.ts$/.test(rel)) process.exit(0);

const problems = [];

readFileSync(file, "utf8")
  .split("\n")
  .forEach((line, i) => {
    if (/\bconsole\.log\(/.test(line)) {
      problems.push(`${rel}:${i + 1} uses console.log. stdout is the MCP channel; use console.error.`);
    }
  });

try {
  execSync("npx tsc --noEmit", { cwd: root, stdio: "pipe" });
} catch (err) {
  problems.push(`Typecheck failed after editing ${rel}:\n${String(err.stdout).trim()}`);
}

if (problems.length) {
  process.stderr.write(problems.join("\n\n") + "\n");
  process.exit(2);
}
