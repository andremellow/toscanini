import { describe, expect, test } from "vitest";
import { dayOf, findSkills, starsOf, type CatalogSkill, type SkillFilter } from "./model";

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
  test("stars and days are short, and never more than there are", () => {
    expect([999, 1000, 10_290, 99_999, 358_609].map(starsOf)).toEqual(["999", "1k", "10.2k", "99.9k", "358k"]);
    expect([dayOf("2026-12-27"), dayOf("2026-12-01", false)]).toEqual(["Dec 27, 2026", "Dec 1"]);
  });
});
