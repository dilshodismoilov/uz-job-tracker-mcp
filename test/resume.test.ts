import { describe, expect, it } from "vitest";
import { extractSkills, matchSkills } from "../src/resume.js";

describe("extractSkills", () => {
  it("finds skills in English and Russian text", () => {
    expect(extractSkills("Опыт с React и TypeScript, знание английского языка")).toEqual(
      expect.arrayContaining(["React", "TypeScript", "English"]),
    );
  });

  it("does not match inside other words", () => {
    // "js" inside "jsonp", "java" inside "javascript", "go" as a verb
    expect(extractSkills("we use jsonp and want you to go home")).toEqual([]);
    expect(extractSkills("javascript")).toEqual(["JavaScript"]);
  });

  it("recognises Go only when it clearly means the language", () => {
    expect(extractSkills("Go developer")).toContain("Go");
    expect(extractSkills("golang")).toContain("Go");
  });
});

describe("matchSkills", () => {
  it("splits matched, missing and extra and scores the overlap", () => {
    const m = matchSkills("React, PostgreSQL", "React, Docker");
    expect(m).toEqual({ matched: ["React"], missing: ["PostgreSQL"], extra: ["Docker"], score: 50 });
  });

  it("scores 0 when the vacancy names no known skills", () => {
    expect(matchSkills("friendly team", "React").score).toBe(0);
  });
});
