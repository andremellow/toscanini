import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import type { State } from "./api";
import community from "../data/catalog.json";
import { careOf, dayOf, findSkills, starsOf, type CatalogSkill, type SkillFilter, type SkillRef } from "./model";

vi.stubGlobal("matchMedia", () => ({ matches: false }));
const { SkillReader } = await import("./SkillReader");

describe("the community list", () => {
  const skill = (title: string, more: Partial<CatalogSkill> = {}): CatalogSkill => ({ id: title, title, source: "catalog", about: "Does it.", by: "Ann", repo: "ann/repo", technologies: [], topics: ["build"], stars: 1, license: "MIT", scripts: 0, updated: "2026-01-01", files: 1, inRepo: 1, ...more });
  const list = [skill("Laravel", { technologies: ["laravel"], stars: 900 }), skill("Tests", { topics: ["testing"], updated: "2026-12-01", about: "For laravel too." }), skill("Unknown", { stars: null, technologies: ["swift"], topics: ["build", "testing"] })];
  const names = (filter: SkillFilter) => findSkills(list, filter).map(({ title }) => title);
  test("filters and order", () => {
    expect(names({})).toEqual(["Laravel", "Tests", "Unknown"]);
    expect(names({ order: "new" })).toEqual(["Tests", "Laravel", "Unknown"]);
    expect(names({ technology: "any" })).toEqual(["Tests"]);
    expect(names({ topic: "testing" })).toEqual(["Tests", "Unknown"]);
    expect(names({ topic: "testing", technology: "swift" })).toEqual(["Unknown"]);
    expect(names({ search: "LARAVEL", order: "new" })).toEqual(["Laravel", "Tests"]);
    expect(names({ search: "ann testing" })).toEqual(["Tests", "Unknown"]);
  });
  test("\"speckit\", in one word like its commands, finds Spec Kit", () => {
    expect(findSkills(community.skills as CatalogSkill[], { search: "speckit" }).map(({ title }) => title)).toEqual(["Spec Kit"]);
  });
  test("stars and days are short, and never more than there are", () => {
    expect([999, 1000, 10_290, 99_999, 358_609].map(starsOf)).toEqual(["999", "1k", "10.2k", "99.9k", "358k"]);
    expect([dayOf("2026-12-27"), dayOf("2026-12-01", false)]).toEqual(["Dec 27, 2026", "Dec 1"]);
  });
  test("only a skill of others says that Toscanini does not maintain it", () => {
    const ours = skill("Spec Kit", { repo: "andremellow/toscanini" });
    expect([careOf(ours, ours), careOf({ id: "toscanini:a", title: "A", source: "toscanini" })]).toEqual(["Toscanini maintains it.", "It comes with Toscanini."]);
    expect(careOf(list[0], list[0])).toMatch(/does not maintain it/);
    // The repository also keeps copies of skills of others, so being there is not enough.
    expect(careOf({ id: "g", title: "Node", source: "github", repo: "andremellow/toscanini", path: ".toscanini/skills/node" })).toMatch(/not in the community list/);
  });
  const read = (known: CatalogSkill, used: SkillRef = known) => renderToStaticMarkup(createElement(SkillReader, { state: { catalog: { checked: "2026-12-28", skills: [known] }, skills: [], members: [], flows: [], projects: [] } as unknown as State, skill: used }));
  test("the day a skill was checked is its own, or the one of the list", () => {
    expect(read(skill("Old"))).toContain("<dt>Checked</dt><dd>Dec 28, 2026</dd>");
    expect(read(skill("New", { checked: "2026-12-30" }))).toContain("<dt>Checked</dt><dd>Dec 30, 2026</dd>");
  });
  test("at another version, only a skill of others is said to be not read", () => {
    const ours = skill("Spec Kit", { repo: "andremellow/toscanini", sha: "a" }), theirs = skill("Other", { sha: "a" });
    expect(read(theirs, { ...theirs, sha: "b" })).toContain("This is not the version of the community list. We did not read this one.");
    expect(read(ours, { ...ours, sha: "b" })).toContain("This is not the version of the community list.</p>");
    expect(read(ours)).not.toContain("not the version");
  });
});
