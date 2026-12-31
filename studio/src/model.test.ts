import { describe, expect, it } from "vitest";
// One that has an agent on in every type of work, so each test can switch what it is about.
import starter from "../../tests/fixtures/default-flow-0.10.8.json";
import complete from "../data/default-flow.json";
import small from "../data/small-team-flow.json";
import community from "../data/community-flows.json";
import { labelsOf } from "./labels";
import { backWords, chooseFlow, letGo, turnOn, whatWaits, undone, follows, leftBehind, live, moveMain, oneFlow, placeHref, placeName, runs, theirFlows, usesOf, viewFor, views, whoUses, withPlace, insideOf, techName, validationRequest, everywhere, techChoices, techId, techNotes, NO_CHANGES, REST, addType, agentsOf, applyChanges, asMember, bare, beside, clashes, countChanges, createTouched, diff, findAgent, fixerOf, follow, intoNewStep, isBehind, joinSteps, joining, matches, merge, moveStep, newAgent, news, notes, nudge, patchAgent, patchStep, pickSkill, place, reason, rejectProblem, removeAgent, removeStep, removeType, renameType, repeated, setAround, setWhen, skillLink, skillWhen, skillsFor, skillsInUse, skillsOf, stepsBefore, switchType, techsOf, typesOf, usualReject, whenChoices, whole, withSkills, worksIn, flowHref, opened, takenAway, upToDate, usedBy, type Changes, type Flow, type Member, type Project, type SavedFlow, type SkillRef } from "./model";

const flow = starter as unknown as Flow;
const shape = (value: Flow) => value.steps.map((step) => step.agents.map((agent) => agent.id).join("+")).join(" > ");
const project = (base: Flow, now: Flow): Project => ({ id: "p", rev: 1, name: "p", path: "/p", areas: [], types: null, flow: "f", base, changes: diff(base, now) });
const journeys = flow.steps.at(-1)!;

describe("who joins", () => {
  it("asks only who the work needs in the ready-made flows, with nothing to point out", () => {
    const who = (value: unknown, type: string, file: string) => (value as Flow).steps.flatMap((step) => joining(step, { type, technologies: ["laravel"], files: [file] })).map(({ id }) => id).join(" ");
    const server = "app/a.php", screen = "resources/views/a.blade.php";
    for (const file of [server, screen]) {
      expect(who(small, "feature", file)).toBe("developer code-review qa");
      expect(who(complete, "small-fix", file)).toBe("developer code-review p1-hunter qa");
      for (const type of ["bug-fix", "production-bug"]) expect(who(complete, type, file)).toBe("developer code-review p1-hunter test-analyst qa");
    }
    expect(who(complete, "feature", server)).toBe("spec architect developer code-review p1-hunter test-analyst qa");
    expect(who(complete, "feature", screen)).toBe("spec architect designer developer code-review p1-hunter test-analyst design-review qa journey");
    for (const value of [complete, small, ...community.map((item) => item.flow)]) expect(notes(value as unknown as Flow)).toEqual([]);
  });
  it("matches file patterns", () => {
    expect(matches("**/views/**", "resources/views/a/b.php")).toBe(true);
    expect(matches("**/*.tsx", "App.tsx")).toBe(true);
    expect(matches("src/*.ts", "src/a/b.ts")).toBe(false);
    expect(matches("**/*View.swift", "ios/OrderView.swift")).toBe(true);
  });
  it("picks one agent, and falls back to the one without a condition", () => {
    const who = (technologies: string[]) => joining(journeys, { type: null, technologies, files: null }).map((agent) => agent.id);
    expect(who(["swift", "kotlin"])).toEqual(["app-journey"]);
    expect(who(["laravel"])).toEqual(["journey"]);
  });
  it("picks one agent for each folder of a project with more than one technology", () => {
    const task = { type: null, technologies: ["laravel", "swift"], files: null, places: everywhere([{ dir: "api/", technology: "laravel" }, { dir: "ios/", technology: "swift" }], null) };
    expect(joining(journeys, task).map((agent) => agent.id).toSorted()).toEqual(["app-journey", "journey"]);
    const kotlin = { ...findAgent(flow, "journey")!, id: "kotlin", name: "Kotlin", when: { technologies: ["swift"], globs: ["api/**"] } }, step = { ...journeys, agents: [...journeys.agents, kotlin] };
    const files = { ...task, files: ["api/a", "ios/a"], places: [{ technologies: ["laravel"], files: ["api/a"] }, { technologies: ["swift"], files: ["ios/a"] }] };
    expect(joining(step, files)).not.toContain(kotlin);
    expect(reason(flow, step, kotlin, files)).toBe("only if api/** changes in the folders it could be picked for");
  });
  it("leaves screen agents out of a task that touches no screen", () => {
    expect(joining(flow.steps[1], { type: null, technologies: null, files: ["app/a.php"] }).map((a) => a.id)).toEqual(["architect"]);
  });
  it("says why an agent joins or stays out", () => {
    const why = (id: string, task: Parameters<typeof reason>[3]) => reason(flow, flow.steps.find((step) => step.agents.some((agent) => agent.id === id))!, findAgent(flow, id)!, task);
    const fix = { type: "small-fix", technologies: ["laravel"], files: ["src/fix.txt"] };
    expect(why("developer", fix)).toBe("always");
    expect(why("designer", fix)).toBe("only if screens change");
    expect(why("designer", { ...fix, files: ["resources/views/a.blade.php"] })).toBe("because screens change");
    expect(why("app-journey", fix)).toBe("only for Swift or Kotlin or Flutter or React Native");
    expect(why("journey", fix)).toBe("nobody more specific fits in Journeys");
    expect(why("journey", { ...fix, technologies: ["swift"] })).toBe("only one runs in Journeys, and App Journey fits first");
  });
  it("switches agents on and off for a type of work, together with technology and files", () => {
    const designer = () => findAgent(now, "designer")!, plan = () => now.steps[1];
    let now = switchType(flow, findAgent(flow, "designer")!, "bug-fix", false);
    const screen = { type: "bug-fix", technologies: ["laravel"], files: ["resources/views/a.blade.php"] };
    expect(joining(plan(), screen).map((agent) => agent.id)).toEqual(["architect"]);
    expect(joining(plan(), { ...screen, type: "feature" }).map((agent) => agent.id)).toEqual(["architect", "designer"]);
    expect(reason(now, plan(), designer(), screen)).toBe("off for Bug fix");
    expect(typesOf(now, designer())).toBe("not Bug fix");
    now = setWhen(now, designer(), { technologies: ["swift"] });
    expect(reason(now, plan(), designer(), { ...screen, type: "feature" })).toBe("only for Swift");
    expect(reason(now, plan(), designer(), { ...screen, type: "feature", technologies: ["swift"] })).toBe("because it is for Swift and screens change");
    now = setWhen(now, designer(), { technologies: [] });
    expect(switchType(now, designer(), "bug-fix", true)).toEqual(flow);
  });
  it("keeps the technology first in a pick one step when another agent is off for some work", () => {
    const now = switchType(flow, findAgent(flow, "journey")!, "small-fix", false);
    expect(joining(now.steps.at(-1)!, { type: "feature", technologies: ["swift"], files: null }).map((agent) => agent.id)).toEqual(["app-journey"]);
    expect(joining(now.steps.at(-1)!, { type: "small-fix", technologies: ["laravel"], files: null })).toEqual([]);
  });
  it("points out the types of work that leave a step or the whole build without anyone", () => {
    const texts = (value: Flow) => notes(value).map((note) => note.text);
    const before = texts(flow);
    expect(texts(switchType(flow, findAgent(flow, "journey")!, "small-fix", false))).toEqual([...before, "In Small fix, Journeys is skipped if nobody fits"]);
    expect(texts(setWhen(flow, findAgent(flow, "journey")!, { technologies: ["laravel"] }))).toEqual([...before, "If nobody fits, Journeys is skipped"]);
    expect(texts(switchType(flow, findAgent(flow, "developer")!, "bug-fix", false))).toEqual([...before, "Nobody edits files in Bug fix"]);
  });
  it("adds, renames and removes types of work", () => {
    const off = switchType(flow, findAgent(flow, "qa")!, "small-fix", false);
    const more = addType(off, " Refactor ", "small-fix");
    expect(more.types.at(-1)).toEqual({ id: "refactor", name: "Refactor" });
    expect(findAgent(more, "qa")!.when.skips).toEqual(["small-fix", "refactor"]);
    expect(addType(off, "Refactor").steps).toEqual(off.steps);
    expect(renameType(off, "small-fix", "Tweak").types[1]).toEqual({ id: "small-fix", name: "Tweak" });
    expect(removeType(removeType(more, "refactor"), "small-fix").steps).toEqual(flow.steps);
    expect(isBehind(project(flow, flow), addType(flow, "Refactor"))).toBe(true);
    expect(news(flow, addType(flow, "Refactor"))).toEqual(["the types of work changed"]);
  });
  it("follows many skills at once, each always, for a technology or for the rest", () => {
    const skill = (id: string) => ({ id, title: id, source: "catalog" as const });
    const list = [{ skill: skill("solid"), for: "" }, { skill: skill("laravel"), for: "laravel" }, { skill: skill("forms"), for: "laravel" }, { skill: skill("any"), for: REST }, { skill: skill("clean"), for: "" }];
    const agent = newAgent(flow, "Architect", withSkills(list));
    const ids = (technologies: string[]) => skillsFor(agent, technologies).map((s) => s.id).toSorted();
    expect(ids(["laravel"])).toEqual(["clean", "forms", "laravel", "solid"]);
    expect(ids(["go"])).toEqual(["any", "clean", "solid"]);
    expect(ids(["laravel", "go"])).toEqual(["any", "clean", "forms", "laravel", "solid"]);
    expect(withSkills(skillsOf(agent))).toEqual(withSkills(list));
    const general = withSkills([{ skill: skill("a"), for: "" }, { skill: skill("b"), for: "" }]);
    expect([general.skill!.id, general.more!.map((s) => s.id)]).toEqual(["a", ["b"]]);
    // Adding one for a technology does not switch off the general ones.
    expect(skillsFor({ ...agent, ...withSkills([...skillsOf(general), { skill: skill("s"), for: "swift" }]) }, ["swift"]).map((s) => s.id)).toEqual(["s", "a", "b"]);
  });
  it("lets a project take away a skill the shared flow added", () => {
    const skill = (id: string) => ({ id, title: id, source: "catalog" as const });
    const base = patchAgent(flow, "developer", withSkills([{ skill: skill("a"), for: "" }, { skill: skill("b"), for: "" }]));
    const now = patchAgent(base, "developer", withSkills([{ skill: skill("a"), for: "" }])), changes = JSON.parse(JSON.stringify(diff(base, now)));
    expect(skillsOf(findAgent(applyChanges(base, changes), "developer")!)).toHaveLength(1);
    expect(diff(flow, patchAgent(flow, agentsOf(flow).find((agent) => !agent.more)!.id, { more: [] }))).toEqual(NO_CHANGES);
  });
  it("lets the same teammate work in two steps, with instructions of its own in each", () => {
    const member: Member = { id: "laravel", rev: 1, name: "Laravel Principal", color: "#000000", face: "plain", about: "", skill: { id: "l", title: "Laravel", source: "catalog" }, skills: {}, instructions: "Know Laravel.", rules: [] };
    let twice = flow;
    for (const [step, instructions] of [["build", "Write it."], ["review", "Judge it."]]) twice = place(twice, newAgent(twice, member.name, { ...asMember(member), instructions }), { step });
    const both = agentsOf(twice).filter((agent) => agent.member === "laravel").map((agent) => whole(agent, [member]));
    expect(new Set(both.map((agent) => agent.id)).size).toBe(2);
    expect(both.map((agent) => agent.instructions)).toEqual(["Know Laravel.\n\nWrite it.", "Know Laravel.\n\nJudge it."]);
    expect(both.map((agent) => agent.skill?.id)).toEqual(["l", "l"]);
  });
  it("uses one skill per technology, and the default for the rest", () => {
    const skill = (id: string) => ({ id, title: id, source: "catalog" as const });
    const agent = newAgent(flow, "Dev", { skill: skill("any"), skills: { swift: skill("s"), kotlin: skill("k") } });
    expect(skillsFor(agent, ["swift", "kotlin"]).map((s) => s.id)).toEqual(["s", "k"]);
    expect(skillsFor(agent, ["swift", "go"]).map((s) => s.id)).toEqual(["s", "any"]);
    expect(skillsFor(agent, []).map((s) => s.id)).toEqual(["any"]);
  });
});

describe("changing the flow", () => {
  it("adds in a gap and beside another agent", () => {
    const agent = newAgent(flow, "Permissões", {});
    expect(agent.id).toBe("permissoes");
    expect(shape(place(flow, agent, { gap: 0 }))).toMatch(/^permissoes > spec/);
    expect(place(flow, agent, { gap: 0 }).steps[0].name).toBe("New step");
    const both = place(flow, agent, { beside: "developer" }, "pick-one");
    expect(both.steps[2]).toMatchObject({ name: "Build", mode: "pick-one" });
    expect(shape(both)).toContain("developer+permissoes");
  });
  it("moves an agent to another step, or to a new one named by the person", () => {
    const hunter = findAgent(flow, "p1-hunter")!;
    const own = intoNewStep(flow, hunter, "Security");
    expect(own.steps.map((step) => step.name)).toEqual(["Spec", "Plan", "Build", "Review", "Security", "QA", "Journeys"]);
    expect(place(own, hunter, { step: own.steps[3].id }).steps.map((step) => step.agents.length)).toEqual([1, 2, 1, 4, 0, 1, 2]);
    expect(intoNewStep(flow, hunter, "plan").steps[1].agents.map((agent) => agent.id)).toContain("p1-hunter");
    expect(agentsOf(intoNewStep(flow, flow.bench[0], "Units"))).toHaveLength(agentsOf(flow).length);
  });
  it("moves an agent to the box beside it, and leaves the boxes and their names alone", () => {
    const names = flow.steps.map((step) => step.name);
    const into = nudge(flow, "spec", 1);
    expect(shape(into)).toMatch(/^ > architect\+designer\+spec > developer/);
    expect(shape(nudge(into, "spec", 1))).toMatch(/^ > architect\+designer > developer\+spec > /);
    expect(shape(nudge(nudge(into, "spec", 1), "spec", -1))).toBe(shape(into));
    expect(nudge(into, "spec", 1).steps.map((step) => step.name)).toEqual(names);
    expect(nudge(flow, "spec", -1)).toBe(flow);
    expect(repeated(place(flow, findAgent(flow, "p1-hunter")!, { gap: 3 }))).toEqual([]);
  });
  it("moves, removes and joins steps without losing an agent", () => {
    expect(moveStep(flow, "review", 0).steps[0].name).toBe("Review");
    expect(moveStep(flow, "spec", 2).steps.map((step) => step.name).slice(0, 3)).toEqual(["Plan", "Spec", "Build"]);
    expect(removeStep(flow, "plan").bench.map((agent) => agent.id)).toContain("architect");
    const twice = patchStep(flow, "spec", { name: "build " });
    expect(repeated(twice)).toHaveLength(1);
    expect(shape(joinSteps(twice, "Build"))).toMatch(/^spec\+developer > architect\+designer > code/);
  });
  it("keeps the empty steps of a project, not the ones the global flow dropped", () => {
    const own = nudge(flow, "spec", 1), changes = diff(flow, own);
    expect(applyChanges(flow, changes)).toEqual(own);
    const global = { ...flow, steps: flow.steps.filter((step) => step.id !== "qa") };
    expect(applyChanges(global, changes).steps.map((step) => step.id)).toEqual(["spec", "plan", "build", "review", "journeys"]);
  });
  it("sends rejected work only to a step before the agent, and says when that broke", () => {
    const journey = findAgent(flow, "journey")!, architect = findAgent(flow, "architect")!;
    expect(stepsBefore(flow, architect).map((step) => step.name)).toEqual(["Spec"]);
    expect(stepsBefore(flow, journey).map((step) => step.name)).toEqual(["Spec", "Plan", "Build", "Review", "QA"]);
    expect(stepsBefore(flow, flow.bench[0])).toEqual([]);
    const set = patchAgent(flow, "journey", { onReject: "step:review" }), of = (now: Flow) => rejectProblem(now, findAgent(now, "journey")!);
    expect(of(set)).toBe("");
    expect(of(moveStep(set, "review", 6))).toBe("goes back to Review, which comes later");
    expect(of(removeStep(set, "review"))).toBe("went back to a step that is gone");
    expect(of(place(set, findAgent(set, "journey")!, { step: "review" }))).toBe("goes back to Review, the step it is in");
    expect(notes(removeStep(set, "review")).map((note) => note.text)).toContain("If Journey rejects, it went back to a step that is gone");
    expect(findAgent(removeStep(set, "review"), "journey")!.onReject).toBe("step:review");
    expect(usualReject(flow, journey)).toBe("step:build");
    expect(usualReject(flow, architect)).toBe("ask");
    const twice = patchStep(set, "review", { name: "Build" });
    expect(findAgent(joinSteps(twice, "Build"), "journey")!.onReject).toBe("step:build");
  });
  it("only points things out", () => {
    expect(notes(flow)).toEqual([]);
    const empty = place(flow, newAgent(flow, "Bare", {}), { gap: 0 });
    expect(notes(empty)[0].text).toContain("no skill or instruction");
    const early = { ...flow, steps: [flow.steps[3], ...flow.steps.filter((_, at) => at !== 3)] };
    expect(notes(early)).toHaveLength(4);
  });
});

describe("a project keeps only what it changes", () => {
  const edited = patchAgent(flow, "qa", { onReject: "ask" });
  it("stores nothing for an untouched project", () => {
    expect(countChanges(diff(flow, flow))).toBe(0);
    expect(applyChanges(flow, NO_CHANGES)).toEqual(flow);
  });
  it("gives back exactly what was edited", () => {
    const now = place(nudge(removeAgent(edited, "journey"), "spec", 1), newAgent(flow, "Mine", {}), { beside: "qa" }, "pick-one");
    const benched = place(patchStep(now, "review", { name: "Check" }), findAgent(now, "code-review")!, { bench: true });
    for (const value of [edited, benched]) expect(applyChanges(flow, diff(flow, value))).toEqual(value);
    expect(diff(flow, edited)).toEqual({ agents: { qa: { onReject: "ask" } }, added: [] });
  });
  it("receives a new global agent even after reordering", () => {
    const mine = project(flow, nudge(flow, "designer", 1));
    const added = newAgent(flow, "Security", {});
    const global = place(flow, added, { beside: "code-review" });
    expect(isBehind(mine, global)).toBe(true);
    expect(news(flow, global)).toEqual(["Security is new"]);
    const next = follow(mine, global);
    expect(shape(applyChanges(next.base, next.changes))).toContain("developer+designer > code-review+p1-hunter+test-analyst+design-review+security");
    const alone = follow(mine, place(flow, added, { gap: 1 }));
    expect(shape(applyChanges(alone.base, alone.changes))).toMatch(/^spec > security > architect/);
  });
  it("keeps its own value when both sides changed the same thing", () => {
    const mine = project(flow, edited);
    const global = patchAgent(patchAgent(flow, "qa", { onReject: "warn" }), "spec", { about: "new" });
    expect(clashes(mine, global)).toEqual(["QA"]);
    const next = follow(mine, global);
    const now = applyChanges(next.base, next.changes);
    expect(findAgent(now, "qa")!.onReject).toBe("ask");
    expect(findAgent(now, "spec")!.about).toBe("new");
    expect(clashes(mine, patchAgent(flow, "qa", { about: "other" }))).toEqual([]);
  });
  it("keeps all the skills of the project when both sides changed them, and names the agent", () => {
    const skill = (id: string) => ({ id, title: id, source: "catalog" as const }), some = (...list: [string, string][]) => withSkills(list.map(([id, when]) => ({ skill: skill(id), for: when })));
    const ids = (value: Flow) => skillsOf(findAgent(value, "qa")!).map((item) => `${item.skill.id} ${item.for}`.trim()).toSorted();
    const base = patchAgent(flow, "qa", some(["a", ""]));
    const pairs = [
      [some(["a", ""], ["mine", ""]), some(["a", ""], ["theirs", ""])],
      [some(["a", ""], ["mine", ""]), some(["a", ""], ["theirs", "swift"])], // the first skill changes its place on disk
      [some(["mine", ""]), some(["a", ""], ["theirs", ""])],
    ];
    for (const [ours, theirs] of pairs) {
      const mine = project(base, patchAgent(base, "qa", ours)), global = patchAgent(base, "qa", theirs), next = follow(mine, global);
      expect(clashes(mine, global)).toEqual(["QA"]);
      expect(ids(applyChanges(next.base, next.changes))).toEqual(ids(patchAgent(base, "qa", ours)));
    }
    const untouched = follow(project(base, patchAgent(base, "qa", { onReject: "warn" })), patchAgent(base, "qa", pairs[1][1]));
    expect(ids(applyChanges(untouched.base, untouched.changes))).toEqual(["a", "theirs swift"]);
  });
  it("lets an agent with many skills become a teammate with one, only in this project", () => {
    const skill = (id: string) => ({ id, title: id, source: "catalog" as const }), base = patchAgent(flow, "qa", withSkills(["a", "b"].map((id) => ({ skill: skill(id), for: "" }))));
    const member: Member = { ...findAgent(flow, "qa")!, id: "ana", rev: 1, name: "Ana", ...withSkills([{ skill: skill("only"), for: "" }]), more: undefined };
    const changes = JSON.parse(JSON.stringify(diff(base, patchAgent(base, "qa", asMember(member)))));
    expect(skillsOf(findAgent(applyChanges(base, changes), "qa")!).map((item) => item.skill.id)).toEqual(["only"]);
  });
  it("is not behind a flow where a skill was added and taken away again", () => {
    const { more: _, ...agent } = findAgent(flow, "qa")!, base = patchAgent(flow, "qa", {}), plain = { ...base, steps: base.steps.map((step) => ({ ...step, agents: step.agents.map((other) => (other.id === "qa" ? agent : other)) })) };
    const back = patchAgent(plain, "qa", withSkills(skillsOf(agent)));
    expect(isBehind(project(plain, plain), back)).toBe(false);
    expect(diff(plain, back)).toEqual(NO_CHANGES);
  });
  it("keeps an adjusted agent that the global flow removed", () => {
    const next = follow(project(flow, patchAgent(flow, "p1-hunter", { onReject: "ask" })), removeAgent(flow, "p1-hunter"));
    expect(next.changes.added.map((agent) => agent.id)).toEqual(["p1-hunter"]);
    expect(shape(applyChanges(next.base, next.changes))).toContain("code-review+test-analyst+design-review+p1-hunter");
  });
});

describe("the team", () => {
  const ana: Member = { ...findAgent(flow, "developer")!, id: "ana", rev: 1, name: "Ana" };
  const joined = patchAgent(flow, "developer", asMember(ana));
  it("finds where someone works", () => {
    const saved = { ...joined, id: "f", rev: 1, project: "" };
    const { posts, projects } = worksIn("ana", [saved], [project(joined, joined), { ...project(joined, removeAgent(joined, "developer")), id: "q" }]);
    expect(posts.map(({ steps }) => steps)).toEqual([["Build"]]);
    expect(projects.map(({ id }) => id)).toEqual(["p"]);
  });
  it("points out someone who reviews their own work, and blocks nothing", () => {
    const reviewer = flow.steps.find((step) => step.kind === "review")!.agents[0].id;
    expect(notes(patchAgent(joined, reviewer, asMember(ana))).map(({ text }) => text)).toContain("Ana reviews work they did, and may miss their own mistakes");
  });
  it("keeps a project's own version of an agent that became someone of the team", () => {
    const mine = project(flow, patchAgent(flow, "developer", { name: "Local", instructions: "Mine" }));
    expect(clashes(mine, joined)).toEqual(["Ana"]);
    const next = follow(mine, joined), kept = findAgent(applyChanges(next.base, next.changes), "developer")!;
    expect([kept.name, kept.member, kept.instructions]).toEqual(["Local", "", "Mine"]);
    const untouched = follow(project(flow, flow), joined);
    expect(findAgent(applyChanges(untouched.base, untouched.changes), "developer")!.member).toBe("ana");
  });
});

describe("what arrives while the person works", () => {
  const item = (id: string, name: string) => ({ id, name });
  it("never takes back what was edited, made or deleted since it was asked", () => {
    const touched = createTouched();
    touched.touch("old");
    const start = touched.now();
    for (const id of ["edited", "made", "deleted"]) touched.touch(id);
    const next = merge([item("edited", "before"), item("deleted", "still there"), item("old", "from elsewhere"), item("new", "new")], [item("edited", "typed now"), item("old", "mine"), item("made", "made now"), item("gone", "deleted elsewhere")], (id) => touched.since(id, start));
    expect([touched.accept(start), touched.accept(start - 1)]).toEqual([true, false]);
    // Going back to what is saved keeps the time, or an answer still on its way would hide all the next ones.
    touched.clear();
    expect([touched.since("edited", start), touched.accept(touched.now())]).toEqual([false, true]);
    expect(next).toEqual([item("edited", "typed now"), item("old", "from elsewhere"), item("new", "new"), item("made", "made now")]);
  });
});

describe("the skills of someone", () => {
  const skill = (id: string, sha?: string): SkillRef => ({ id, title: id, source: "catalog", ...(sha ? { sha } : {}) }), [one, two] = ["a", "c"].map((letter) => letter.repeat(40));
  const saved = (value: Flow, id: string, own = ""): SavedFlow => ({ ...value, name: id, id, rev: 1, project: own });
  const empty = { ...flow, steps: [], bench: [] }, put = (value: Flow, name: string, ...skills: SkillRef[]) => place(value, newAgent(value, name, withSkills(skills.map((item) => ({ skill: item, for: "" })))), { gap: 0 });

  it("links to the exact version on GitHub", () => {
    expect(skillLink({ ...skill("x", one), repo: "a/b", path: "skills/my skill" })).toBe(`https://github.com/a/b/tree/${one}/skills/my%20skill`);
    expect(skillLink({ ...skill("x"), repo: "a/b", path: "x" })).toBe("https://github.com/a/b/tree/HEAD/x");
    expect(skillLink({ ...skill("x", one), repo: "a/b" })).toBe(`https://github.com/a/b/tree/${one}`);
    expect(skillLink({ ...skill("x"), repo: "a/b", path: "" })).toBe("https://github.com/a/b");
    expect(skillLink({ id: "toscanini:toscanini-verification", title: "V", source: "toscanini" })).toBe("https://github.com/andremellow/toscanini/tree/main/skills/toscanini-verification");
    for (const source of ["computer", "project"] as const) expect(skillLink({ id: `${source}:x`, title: "X", source })).toBe("");
  });
  it("says who follows each skill, once, wherever they are", () => {
    const ana: Member = { ...newAgent(empty, "Ana", withSkills([{ skill: skill("s"), for: "" }])), id: "ana", rev: 1 };
    const base = put(put(empty, "Dev", skill("s")), "Ana", skill("s")), shared = patchAgent(base, "ana", asMember(ana));
    const same = { ...project(shared, shared), id: "same", flow: "shared" };
    const mine = { ...project(shared, patchAgent(put(shared, "Extra", skill("t")), "dev", withSkills([{ skill: skill("u"), for: "" }]))), id: "mine", name: "Mine", flow: "shared" };
    const alone = { ...project(shared, shared), id: "alone", name: "Alone", flow: "only" };
    const used = skillsInUse([ana], [saved(shared, "shared"), saved(shared, "second"), saved(put(empty, "Solo", skill("v")), "only", "alone")], [same, mine, alone]);
    expect(used.map(({ skill: { id }, by }) => [id, by.map((use) => `${use.name}, ${use.where}, ${use.href}`)])).toEqual([
      ["s", ["Ana, Team, #/team/ana", "Dev, shared, #/flow/shared", "Dev, second, #/flow/second"]],
      ["t", ["Extra, Mine, #/project/mine"]],
      ["u", ["Dev, Mine, #/project/mine"]],
      ["v", ["Solo, Alone, #/project/alone"]],
    ]);
  });
  it("says who still follows a skill that the shared flow already left, in a project on the version before", () => {
    const before = put(put(empty, "Dev", skill("s", one)), "Gone", skill("g")), after = patchAgent(before, "dev", withSkills([{ skill: skill("s", two), for: "" }]));
    const shop: Project = { ...project(before, before), id: "shop", name: "Shop", flow: "f" };
    const seen = (now: Flow, base = shop) => skillsInUse([], [saved(now, "f")], [base]).map(({ skill: { id, sha = "" }, by }) => [id + sha.slice(0, 1), by.map((use) => `${use.name}, ${use.where}`).join()].join(": ")).sort();
    expect(seen(before)).toEqual(["g: Gone, f", "sa: Dev, f"]);
    expect(seen(removeAgent(after, "gone"))).toEqual(["g: Gone, Shop", "sa: Dev, Shop", "sc: Dev, f"]);
    expect(seen(after, { ...shop, base: after })).toEqual(["g: Gone, f", "sc: Dev, f"]);
  });
  it("shows two versions of a skill apart", () => {
    const both = put(put(empty, "Old", skill("s", one)), "New", skill("s", two));
    expect(skillsInUse([], [saved(both, "f")], []).map(({ skill: { sha }, by }) => [sha, by.map((use) => use.name)])).toEqual([[two, ["New"]], [one, ["Old"]]]);
    expect(skillsFor(newAgent(empty, "Both", withSkills([skill("s", one), skill("s", two), skill("s", one)].map((item) => ({ skill: item, for: "" })))), [])).toHaveLength(2);
  });
  it("takes an agent made for a technology as being there for it when the project is not known", () => {
    const dev = newAgent(empty, "Dev", { when: { technologies: ["laravel"] }, ...withSkills([{ skill: skill("php"), for: "laravel" }, { skill: skill("any"), for: REST }]) });
    expect(skillsFor(dev, []).map(({ id }) => id)).toEqual(["php"]);
    expect(skillsFor({ ...dev, when: {} }, []).map(({ id }) => id)).toEqual(["any"]);
  });
  it("adds a skill, changes one in its place, and never has the same one twice", () => {
    const list = [{ skill: skill("a"), for: "laravel" }, { skill: skill("b"), for: "" }];
    expect(pickSkill(list, skill("c"), null)).toEqual([...list, { skill: skill("c"), for: "" }]);
    expect(pickSkill(list, skill("c"), list[0])).toEqual([{ skill: skill("c"), for: "laravel" }, list[1]]);
    expect(pickSkill(list, skill("a"), null)).toHaveLength(3); // always, and not only for Laravel
    expect(pickSkill(list, skill("b"), null)).toBeNull();
    expect(pickSkill([...list, { skill: skill("a"), for: "" }], skill("b"), { skill: skill("a"), for: "" })).toBeNull();
    expect(pickSkill([list[1]], skill("c"), list[0])).toEqual([list[1], { skill: skill("c"), for: "" }]); // removed meanwhile
    const versions = [{ skill: skill("a", one), for: "" }, { skill: skill("a", two), for: "" }];
    expect(pickSkill(versions, skill("c"), versions[1])).toEqual([versions[0], { skill: skill("c"), for: "" }]);
    expect(pickSkill([versions[0]], skill("a", two), null)).toEqual(versions);
  });
  it("offers any other technology only beside a skill for one", () => {
    const list = [{ skill: skill("a"), for: "laravel" }, { skill: skill("b"), for: "" }];
    expect(whenChoices(list, list[1]).slice(0, 3)).toEqual(["", REST, "laravel"]);
    expect(whenChoices(list, list[0])).not.toContain(REST);
    expect(whenChoices([], { skill: skill("a"), for: "cobol" })[0]).toBe("cobol");
    expect(["", REST, "nextjs"].map(skillWhen)).toEqual(["Always", "Any other technology", "Only for Next.js"]);
  });
  it("counts the additional skills in what a flow is for, in the labels and in the notes", () => {
    const list = [{ skill: skill("a"), for: "swift" }, { skill: skill("b"), for: "swift" }, { skill: skill("c"), for: "go" }, { skill: skill("d"), for: "" }];
    const value = place(empty, newAgent(empty, "Dev", { ...withSkills(list), when: { technologies: ["swift"] } }), { gap: 0 }), [step] = value.steps;
    expect(techsOf(value)).toEqual(["swift", "go"]);
    const label = (technologies: string[] | null, given = value) => labelsOf({ flow: given, project: null, task: { type: null, technologies, files: null }, running: -1, type: null }, given.steps[0], given.steps[0].agents[0]);
    expect(label(["swift"]).sub).toBe("a, b, d");
    expect(label(["swift"]).tag).toBe("if Swift");
    expect(label(null, patchAgent(value, step.agents[0].id, { when: {} }))).toMatchObject({ sub: "d", tag: "Swift, Go" });
    const only = place(empty, newAgent(empty, "Dev", { more: [skill("z")] }), { gap: 0 });
    expect(notes(only)).toEqual([]);
    expect(notes(patchAgent(only, "dev", { more: [] })).map(({ text }) => text)).toEqual(["Dev has no skill or instruction yet"]);
  });
});

describe("before and after", () => {
  const find = (now: Flow, id: string) => now.steps.find((step) => step.id === id)!;
  const flow = patchStep(starter as unknown as Flow, "build", { after: { tests: true } });
  it("runs the project's tests after Build in the flows that come with Toscanini", () => {
    for (const ready of [small, complete]) expect(find(ready as unknown as Flow, "build").after).toEqual({ tests: true });
  });
  it("keeps only what is used, and what the person is still typing", () => {
    expect(setAround(undefined, { text: "Read this. " })).toEqual({ text: "Read this. " });
    expect(setAround({ text: "a", tests: true }, { tests: false })).toEqual({ text: "a" });
    expect(setAround({ check: "npm test" }, { check: " " })).toBeUndefined();
    expect(beside({ text: "a", tests: true, check: "npm run lint" })).toBe("an instruction, the project's tests and npm run lint");
    expect(beside({})).toBe("");
  });
  it("sends a failure to who edits files", () => {
    expect(fixerOf(flow, find(flow, "qa"))?.id).toBe("build");
    expect(fixerOf(flow, find(flow, "plan"))).toBeUndefined();
  });
  it("is one more thing a project can have on its own, and take away", () => {
    const own = patchAgent(flow, "qa", { after: { check: "npm run e2e" } }), changes = JSON.parse(JSON.stringify(diff(flow, own)));
    expect(changes.agents).toEqual({ qa: { after: { check: "npm run e2e" } } });
    expect(findAgent(applyChanges(flow, changes), "qa")!.after).toEqual({ check: "npm run e2e" });
    const without = JSON.parse(JSON.stringify(diff(own, flow)));
    expect(beside(findAgent(applyChanges(own, without), "qa")!.after)).toBe("");
    const quiet = JSON.parse(JSON.stringify(diff(flow, patchStep(flow, "build", { after: undefined }))));
    expect(find(applyChanges(flow, quiet), "build").after).toBeUndefined();
  });
  it("reaches a project with its own steps, where it did not change them", () => {
    const old = structuredClone(flow); delete find(old, "build").after;
    const own = project(old, patchStep(patchStep(old, "plan", { name: "Think" }), "qa", { after: { check: "mine" } }));
    const next = structuredClone(flow); find(next, "qa").after = { check: "theirs" };
    const now = follow(own, next), runs = applyChanges(now.base, now.changes);
    expect([find(runs, "plan").name, find(runs, "build").after, find(runs, "qa").after]).toEqual(["Think", { tests: true }, { check: "mine" }]);
  });
  it("sends it to the closest one before, and keeps the mark that a flow has had some", () => {
    const two = patchAgent(flow, "qa", { edits: true });
    expect(fixerOf(two, find(two, "journeys"))?.id).toBe("qa");
    expect(bare({ ...flow, around: true }).around).toBe(true);
  });
  it("joins two steps with what both had", () => {
    const twice = patchStep(flow, "qa", { name: "Build", before: { text: "b" }, after: { tests: true, check: "x" } }), one = find(joinSteps(twice, "Build"), "build");
    expect([one.before, one.after]).toEqual([{ text: "b" }, { tests: true, check: "x" }]);
  });
});

describe("a flow only for one project", () => {
  const saved = (id: string, owner = ""): SavedFlow => ({ ...bare(flow), id, rev: 1, name: id, project: owner });
  const flows = [saved("all"), saved("used", "p"), saved("arrived", "p")], projects = [{ ...project(flow, flow), flow: "used" }];
  it("opens in its project when that uses it, and as itself when not", () => {
    expect(flows.map((item) => flowHref(item, projects))).toEqual(["#/flow/all", "#/project/p", "#/flow/arrived"]);
    const at = (page: string, id: string) => { const { project, flow } = opened({ page, id }, flows, projects); return [project?.id ?? "", flow.id]; };
    expect([at("flow", "arrived"), at("flow", "used"), at("project", "p"), at("flow", "all"), at("flow", "gone")]).toEqual([["", "arrived"], ["p", "used"], ["p", "used"], ["", "all"], ["", "all"]]);
  });
  it("says whose it is, and when nobody uses it", () => {
    expect(flows.map((item) => usedBy(item, projects))).toEqual(["No project uses it yet", "Only for p", "Only for p, not in use"]);
    expect(usedBy(flows[0], [{ ...projects[0], flow: "all" }])).toBe("Used by p");
  });
  it("has a link in Projects only when the page has it as it is now", () => {
    const now = (flow: string, flowRev: number) => upToDate({ flow, flowRev }, [{ ...saved("arrived", "p"), rev: 2 }]);
    expect([now("arrived", 2), now("arrived", 1), now("arrived", 3), now("new", 1)]).toEqual([true, true, false, false]);
  });
  it("goes with its project, and the person is told what else does", () => {
    const own = projects[0], follows = { ...own, flow: "all", changes: { agents: { x: { name: "X" } }, added: [] } };
    expect(takenAway(own, flows)).toBe("The 2 flows made only for it go with it.");
    expect(takenAway(own, flows.slice(0, 2))).toBe("The flow made only for it goes with it.");
    expect(takenAway(follows, flows.slice(0, 2))).toBe("The flow made only for it goes with it, and what you changed only there.");
    expect(takenAway(follows, flows.slice(0, 1))).toBe("What you changed in the flow only for it goes with it.");
  });
  it("counts its skills once, in its project or on its own", () => {
    const places = new Set(skillsInUse([], flows, projects).flatMap(({ by }) => by.map(({ href }) => href)));
    expect([...places].toSorted()).toEqual(["#/flow/all", "#/flow/arrived", "#/project/p"]);
  });
});

describe("one flow for each type of work", () => {
  const saved = (id: string, value = flow, owner = ""): SavedFlow => ({ ...bare(value), id, rev: 1, name: id, project: owner });
  const main = saved("Main"), hunt = saved("Bug hunt", patchAgent(flow, "developer", { instructions: "Hunt it." })), solo = saved("Solo", patchAgent(flow, "developer", { name: "Solo" }), "shop"), flows = [main, hunt, solo];
  const shop: Project = { ...project(main, main), id: "shop", name: "shop", flow: "Main", base: bare(main) };
  const others = (given: Project) => given.others?.map((place) => [place.flow, ...place.types]), changes = (many: number): Changes => ({ agents: Object.fromEntries(agentsOf(flow).slice(0, many).map(({ id }) => [id, { about: "Only here" }])), added: [] });
  const changed = (given: Project, id: string, many: number) => withPlace(given, id, { base: views(given).find((view) => view.flow === id)!.base, changes: changes(many) });
  const both = chooseFlow(chooseFlow(shop, "production-bug", hunt), "bug-fix", hunt), seen = (given: Project) => views(given).map((view) => [view.flow, view.main, view.work, view.types]);

  it("situation 2: a project with one flow is one view, for all its types, with the ones that are off as they were", () => {
    const off = { ...shop, types: ["feature", "bug-fix", "production-bug"] };
    expect(seen(shop)).toEqual([["Main", true, null, null]]);
    expect(seen(off)).toEqual([["Main", true, null, off.types]]);
    expect([usedBy(main, [off]), placeName(views(off)[0]), placeHref(views(off)[0])]).toEqual(["Used by shop", "shop", "#/project/shop"]);
  });
  it("situation 4: two types that choose the same flow share it, in the order of the main flow, and the first use is what makes others", () => {
    expect(others(both)).toEqual([["Bug hunt", "bug-fix", "production-bug"]]);
    expect(seen(both)).toEqual([["Main", true, ["New feature", "Small fix"], ["feature", "small-fix"]], ["Bug hunt", false, ["Bug fix", "Production bug"], ["bug-fix", "production-bug"]]]);
    expect("others" in chooseFlow(shop, "bug-fix", main)).toBe(false);
    expect("others" in chooseFlow(shop, "bug-fix", null)).toBe(false);
    const joined = chooseFlow(changed(chooseFlow(shop, "bug-fix", hunt), "Bug hunt", 2), "production-bug", hunt);
    expect([others(joined), countChanges(joined.others![0].changes)]).toEqual([[["Bug hunt", "bug-fix", "production-bug"]], 2]);
    expect(findAgent(runs(viewFor(joined, "production-bug"), flows), "developer")!.instructions).toBe("Hunt it.");
    expect([viewFor(joined, "feature").flow, viewFor(joined).flow]).toEqual(["Main", "Main"]);
  });
  it("turns a type off and on again, and says that others is empty after it had some", () => {
    const off = chooseFlow(both, "bug-fix", null), back = chooseFlow(off, "bug-fix", solo);
    expect([off.types, others(off)]).toEqual([["feature", "small-fix", "production-bug"], [["Bug hunt", "production-bug"]]]);
    expect([back.types, others(back)]).toEqual([null, [["Solo", "bug-fix"], ["Bug hunt", "production-bug"]]]);
    expect([oneFlow(off).types, oneFlow(off).others]).toEqual([null, []]);
    const none = chooseFlow(chooseFlow(both, "bug-fix", main), "production-bug", main);
    expect([none.types, none.others]).toEqual([null, []]);
    expect(others(moveMain(both, hunt))).toEqual([]);
  });
  it("keeps what waits for a type, whatever is chosen for the others meanwhile, and has it again when the type is back", () => {
    const less = saved("Less", removeType(main, "bug-fix")), only = chooseFlow(shop, "bug-fix", hunt), off = (given: Project, type: string) => chooseFlow(given, type, null), on = (given: Project, type: string) => chooseFlow(given, type, main);
    const ways: [string, (given: Project) => Project][] = [
      ["nothing", (now) => now], ["one more is turned off", (now) => off(now, "small-fix")], ["one is turned off and on", (now) => on(off(now, "small-fix"), "small-fix")],
      ["another gets another flow", (now) => chooseFlow(now, "production-bug", solo)], ["one is off and another gets another flow", (now) => chooseFlow(off(now, "small-fix"), "production-bug", solo)],
      ["the main flow moves once more", (now) => moveMain(off(now, "small-fix"), { ...less, id: "Third" })],
    ];
    for (const types of [null, ["feature", "bug-fix", "production-bug"], ["feature", "bug-fix"]]) for (const [way, change] of ways) {
      const mine = changed({ ...only, types }, "Bug hunt", 2), left = moveMain(mine, less), meanwhile = change(left), back = moveMain(meanwhile, main), which = `${way}, ${types}`;
      expect([whatWaits(left, flows)?.names, whatWaits(meanwhile, flows)?.names, views(meanwhile).some((view) => view.flow === "Bug hunt")], which).toEqual(["Bug hunt", "Bug hunt", false]);
      expect([leftBehind(left, meanwhile, flows), leftBehind(meanwhile, back, flows), whatWaits(back, flows)], which).toEqual([[], [], null]);
      expect([viewFor(back, "bug-fix").flow, viewFor(back, "bug-fix").changes, viewFor(back, "bug-fix").work], which).toEqual(["Bug hunt", changes(2), ["Bug fix"]]);
    }
    // Only the type that waits is held: one that the person turned off meanwhile is still off when the first one is back.
    const mine = changed(only, "Bug hunt", 2), back = moveMain(off(moveMain(mine, less), "small-fix"), main);
    expect(main.types.map(({ id }) => id).filter((id) => back.types!.includes(id))).toEqual(["feature", "bug-fix", "production-bug"]);
  });
  it("discards only what waits: another flow in use stays, with its changes", () => {
    const mine = changed(changed(chooseFlow(chooseFlow(shop, "bug-fix", hunt), "production-bug", solo), "Bug hunt", 2), "Solo", 1), left = moveMain(mine, saved("Less", removeType(main, "bug-fix")));
    expect([others(left), whatWaits(left, flows)?.names]).toEqual([[["Solo", "production-bug"], ["Bug hunt", "bug-fix"]], "Bug hunt"]);
    const next = letGo(left);
    expect(next).toEqual({ ...left, others: [mine.others!.find((place) => place.flow === "Solo")] });
    expect([whatWaits(next, flows), countChanges(viewFor(next, "production-bug").changes), viewFor(moveMain(next, main), "bug-fix").flow]).toEqual([null, 1, "Main"]);
    expect(letGo(mine)).toBe(mine);
  });
  it("turns on a type just made in a project that has a list, and changes nothing where all are on", () => {
    expect(turnOn(both, "refactor")).toBe(both);
    const listed = { ...both, types: ["feature", "bug-fix"] };
    expect(turnOn(listed, "refactor")).toEqual({ ...both, types: ["feature", "bug-fix", "refactor"] });
    // One made again with the name of a type that something waits for has its id, which is in the list already.
    expect(turnOn(listed, "bug-fix")).toBe(listed);
  });
  it("situation 6: asks only when a flow that was changed there leaves the project", () => {
    const mine = changed(both, "Bug hunt", 2), left = (from: Project, to: Project) => leftBehind(from, to, flows), one = chooseFlow(mine, "bug-fix", main);
    expect(left(mine, one)).toEqual([]);
    expect(left(one, chooseFlow(one, "production-bug", main))).toEqual(["Bug hunt"]);
    expect(left(one, chooseFlow(one, "production-bug", null))).toEqual(["Bug hunt"]);
    expect([left(mine, oneFlow(mine)), left(both, oneFlow(both))]).toEqual([["Bug hunt"], []]);
    const two = chooseFlow(changed(changed(both, "Bug hunt", 1), "Main", 1), "small-fix", solo);
    expect(left(two, moveMain({ ...two, others: [] }, solo))).toEqual(["Main", "Bug hunt"]);
    // A new flow that starts as a copy of what the project runs loses nothing.
    const copy = { ...saved("Copy", runs(viewFor(mine, "bug-fix"), flows), "shop") };
    expect(left(mine, chooseFlow(chooseFlow(mine, "bug-fix", copy), "production-bug", copy))).toEqual([]);
  });
  it("situation 38: the cards say who uses each flow, for which types, and link to what changed only there", () => {
    const blog = changed({ ...shop, id: "blog", name: "blog" }, "Main", 3), web = { ...shop, id: "web", name: "web", base: patchAgent(flow, "developer", { about: "Before" }) }, all = [both, blog, web];
    expect(whoUses(main, all)).toEqual({ note: "Used by web, and by shop for New feature and Small fix", changed: [{ name: "blog", href: "#/project/blog", text: ", with 3 changes only there" }] });
    expect(whoUses(hunt, all)).toEqual({ note: "Used by shop for Bug fix and Production bug", changed: [] });
    expect(whoUses(hunt, [chooseFlow(changed(both, "Bug hunt", 1), "production-bug", main)])).toEqual({ note: "", changed: [{ name: "shop", href: "#/project/shop/Bug hunt", text: " for Bug fix, with 1 change only there" }] });
    expect([whoUses(solo, all).note, whoUses(solo, [chooseFlow(both, "bug-fix", solo)]).note]).toEqual(["Only for shop, not in use", "Only for shop, for Bug fix"]);
    expect(whoUses(saved("New"), all)).toEqual({ note: "No project uses it yet", changed: [] });
    const every = ["feature", "small-fix", "bug-fix", "production-bug"].reduce((now, type) => chooseFlow(now, type, hunt), shop);
    expect([usedBy(main, [every]), usedBy(hunt, [every]), placeName(views(every)[0])]).toEqual(["Main flow of shop, for no type now", "Used by shop", "shop, main flow"]);
    expect(usedBy(hunt, all)).toBe("Used by shop for Bug fix and Production bug");
    // The link opens that flow of the project, and one that the project left opens the main one.
    const at = (page: string, id: string, place = "") => { const found = opened({ page, id, place }, flows, all); return [found.project?.id, found.flow.id, found.project?.work]; };
    expect([at("project", "shop", "Bug hunt"), at("project", "shop"), at("project", "blog", "Bug hunt")]).toEqual([["shop", "Bug hunt", ["Bug fix", "Production bug"]], ["shop", "Main", ["New feature", "Small fix"]], ["blog", "Main", null]]);
    expect(flowHref(solo, [chooseFlow(both, "bug-fix", solo)])).toBe("#/project/shop/Solo");
  });
  it("situation 39: names the project of a flow that serves only one type", () => {
    expect(usesOf(hunt, [chooseFlow(shop, "bug-fix", hunt)]).map(({ name }) => name)).toEqual(["shop"]);
  });
  it("situation 40: what changes in the flow of some types goes back to that flow and to nothing else", () => {
    const [, view] = views(both), edited = { ...view, changes: changes(1) }, next = withPlace(both, view.flow, edited);
    expect({ ...next, others: both.others }).toEqual(both);
    expect(next.others).toEqual([{ ...both.others![0], changes: changes(1) }]);
    expect(withPlace(next, view.flow, view)).toEqual(both);
    const newer = saved("Bug hunt", patchAgent(hunt, "qa", { about: "New" })), late = views(next)[1], updated = withPlace(next, view.flow, { ...late, ...follow(late, newer) });
    expect([isBehind(late, newer), isBehind(views(updated)[1], newer), isBehind(views(updated)[0], main)]).toEqual([true, false, false]);
    expect([updated.types, updated.flow, others(updated), countChanges(updated.others![0].changes)]).toEqual([null, "Main", [["Bug hunt", "bug-fix", "production-bug"]], 1]);
  });
  it("situation 10: a type that the main flow lost has no row, and taking the update back brings it and its flow back", () => {
    const less = saved("Main", removeType(main, "bug-fix")), [view] = views(both), next = withPlace(both, "Main", { ...view, ...follow(view, less) });
    expect(seen(next).map(([id, , work]) => [id, work])).toEqual([["Main", ["New feature", "Small fix"]], ["Bug hunt", ["Production bug"]]]);
    expect(withPlace(next, "Main", view)).toEqual(both);
  });
  it("follows each edit of a flow made only for the project, also in its types", () => {
    const own = { ...moveMain(shop, solo) }, more = { ...solo, ...addType(solo, "Refactor") };
    expect(views(live(own, [more]))[0].base.types.map(({ id }) => id)).toContain("refactor");
    expect(live(both, flows)).toBe(both);
    const type = chooseFlow(both, "bug-fix", solo), edited = { ...solo, ...patchAgent(solo, "qa", { about: "Now" }) };
    expect(findAgent(viewFor(live(type, [main, hunt, edited]), "bug-fix").base, "qa")!.about).toBe("Now");
  });
  it("situation 41: counts a teammate and a skill that only the flow of some types has, and links to it", () => {
    const skill: SkillRef = { id: "trace", title: "Trace", source: "catalog" }, ana: Member = { ...findAgent(flow, "developer")!, id: "ana", rev: 1, name: "Ana", ...withSkills([{ skill, for: "" }]) };
    const team = saved("Bug hunt", patchAgent(flow, "developer", asMember(ana))), mine = chooseFlow(shop, "bug-fix", team), all = [main, team];
    expect(worksIn("ana", all, [mine, { ...shop, id: "blog" }]).projects.map(placeHref)).toEqual(["#/project/shop/Bug hunt"]);
    const every = ["feature", "small-fix", "bug-fix", "production-bug"].reduce((now, type) => chooseFlow(now, type, main), { ...moveMain(shop, team) });
    expect(worksIn("ana", all, [every]).projects).toEqual([]);
    const other: SkillRef = { id: "dig", title: "Dig", source: "catalog" }, view = viewFor(mine, "bug-fix"), dug = withPlace(mine, view.flow, { base: view.base, changes: { agents: { qa: { ...withSkills([{ skill: other, for: "" }]) } }, added: [] } });
    expect(skillsInUse([ana], all, [dug]).find((item) => item.skill.id === "dig")?.by.map(({ href }) => href)).toEqual(["#/project/shop/Bug hunt"]);
    expect(takenAway(dug, all)).toBe("What you changed in the flow only for it goes with it.");
    expect(follows(dug, "Bug hunt")).toBe(true);
  });
  it("situation 42: the request to validate names the types and the files of that flow, and with one flow it is the same as before", () => {
    const [first, second] = views(both), one = views(shop)[0], text = validationRequest(flow, second);
    expect(text).toContain("for the project shop, where it runs for Bug fix and Production bug, and other types of work have another flow.");
    expect(text).toContain("with `.toscanini/flows/types.json`, in the flow of `bug-fix` and `production-bug`.");
    expect(text).toContain("`.toscanini/flows/skills`");
    expect(text).not.toMatch(/`\.toscanini\/(flow\.json|skills)`/);
    expect(validationRequest(flow, first)).toContain("where it runs for New feature and Small fix");
    expect(validationRequest(flow, first)).toContain("with `.toscanini/flow.json`.");
    expect(validationRequest(flow, one)).toBe(validationRequest(flow, { name: shop.name, path: shop.path, areas: shop.areas }));
  });
  it("says every flow that a repository runs", () => {
    const type = (id: string, name: string) => ({ id, name }), none = { flow: "", flowRev: 0 }, said = (flows: Parameters<typeof theirFlows>[0]["flows"]) => theirFlows({ name: "Toscanini Flow", ...none, flows }).map((one) => one.before + one.name + one.after).join("");
    expect([said([]), said([{ name: "Bug hunt", ...none, types: [type("bug-fix", "Bug fix")] }])]).toEqual(["Toscanini Flow", "Toscanini Flow, and Bug hunt for Bug fix"]);
    expect(said([{ name: "Tiny", ...none, types: [type("small-fix", "Small fix")] }, { name: "Bug hunt", ...none, types: [type("bug-fix", "Bug fix"), type("production-bug", "Production bug")] }])).toBe("Toscanini Flow, Tiny for Small fix, and Bug hunt for Bug fix and Production bug");
  });
});

describe("technologies by any name", () => {
  it("keeps what somebody types, and knows the ready ones by name", () => {
    expect(["Go", " next.js ", ".NET", "Gleam", "C#", "C++", "F#", "COBOL 85", "Ação", "--", "react-native", "React Native"].map(techId)).toEqual(["go", "nextjs", "dotnet", "gleam", "c-sharp", "c-plus-plus", "f-sharp", "cobol-85", "acao", "", "react-native", "react-native"]);
    expect(["Node.js", "NodeJS", "Vue.js", "React.js", "reactnative", "Next JS", "next", "Golang", "Angular.js", "constructor", "REST"].map(techId)).toEqual(["node", "node", "vue", "react", "react-native", "nextjs", "nextjs", "go", "angular", "constructor", "rest-api"]);
    expect(techName("constructor")).toBe("constructor");
    expect(["/a/shop/api/", "/a/shop", "/a/shopping", "api/", " "].map((dir) => insideOf("/a/shop/", dir))).toEqual(["api/", "/", "/a/shopping", "api/", "/"]);
    expect(techChoices([{ areas: [{ dir: "/", technology: "gleam" }, { dir: "a/", technology: "other" }, { dir: "b/", technology: "go" }] }]).slice(0, 3)).toEqual(["gleam", "go", "laravel"]);
    expect(techChoices([])).not.toContain("other");
    expect(whenChoices([], { skill: { id: "a", title: "A", source: "github" }, for: "" }, ["gleam"])).toEqual(["", "gleam"]);
  });
  it("says when a skill is for one technology and the agent joins for any, and when nobody is for one the project has", () => {
    const skill = (id: string) => ({ id, title: id, source: "catalog" as const }), catalog = [{ id: "swift", technologies: ["swift"] }, { id: "any", technologies: [] }];
    const flow = (agent: Partial<ReturnType<typeof newAgent>>) => ({ ...starter as unknown as Flow, bench: [], steps: [{ id: "review", name: "Review", kind: "review" as const, mode: "together" as const, agents: [{ ...newAgent(starter as unknown as Flow, "Ana", {}), ...agent }] }] });
    const texts = (agent: Partial<ReturnType<typeof newAgent>>, technologies: string[] | null) => techNotes(flow(agent), technologies, catalog).map(({ text }) => text);
    expect(texts({ skill: skill("swift") }, null)).toEqual(["Ana follows only skills for Swift, and joins for any technology"]);
    expect(texts({ skill: skill("swift") }, ["swift", "gleam"])).toEqual(["Ana follows only skills for Swift, and joins for any technology"]);
    expect(texts({ skill: skill("swift") }, ["swift"])).toEqual([]);
    expect(texts({ skill: skill("swift"), when: { technologies: ["swift"] } }, ["swift", "gleam", "other"])).toEqual(["Nobody in this flow is for gleam, which this project has"]);
    // A skill for one it was set to, away from the project, and one that never counts because its agent stays out.
    expect(texts({ skills: { vue: skill("any") } }, ["react"])).toEqual(["Ana follows only skills for Vue, and joins for any technology", "Nobody in this flow is for React, which this project has"]);
    expect(texts({ when: { technologies: ["react"] }, skills: { gleam: skill("any") } }, ["gleam"])).toEqual(["Nobody in this flow is for gleam, which this project has"]);
    // What the catalog says of a skill counts, so one for Swift covers Swift.
    expect(techNotes({ ...flow({ skill: skill("swift") }), steps: [...flow({ skill: skill("swift") }).steps, ...flow({ when: { technologies: ["go"] } }).steps] }, ["swift", "go"], catalog).map(({ text }) => text)).toEqual(["Ana follows only skills for Swift, and joins for any technology"]);
    for (const fine of [{ skill: skill("any") }, { skill: skill("unknown") }, {}, { skill: skill("any"), skills: { gleam: skill("swift") } }]) expect(texts(fine, ["gleam"])).toEqual([]);
  });
});

describe("the request to validate a flow", () => {
  it("says every step and agent as it is, asks to change nothing, and points to the project only when there is one", () => {
    const home = { name: "Shop", path: "/Users/ana/shop", areas: [{ dir: "api/", technology: "gleam" }, { dir: "/", technology: "other" }] }, text = validationRequest(flow, home);
    for (const step of flow.steps) for (const agent of step.agents) expect(text).toContain(`   - ${agent.name}`);
    expect(text).toMatch(/Designer\. Joins: if screens change/);
    expect(text).toMatch(/Developer, changes code\. Joins: always/);
    const one = flow.steps[0].agents[0], picking = validationRequest({ ...flow, steps: [{ ...flow.steps[0], mode: "pick-one", agents: [{ ...one, name: "Any", when: {} }, { ...one, name: "Swifty", when: { technologies: ["swift"] } }] }] }, { ...home, areas: [{ dir: "/Users/ana/shop/api", technology: "go" }] });
    expect(picking).toMatch(/Any.*Joins: where nobody more specific fits/);
    expect(picking).toMatch(/Swifty.*Joins: if Swift\./);
    expect(picking).toContain("by folder: api Go.");
    expect(text).toContain("do not change files, flows or settings");
    expect(text).toContain("Technologies, by folder: api/ gleam.");
    expect(text).toContain(".toscanini/runtime/tasks/*/report.md");
    // The files of the project can be older than the flow in Studio, so the agent checks before it reads them.
    expect(text.indexOf("toscanini update --dry-run")).toBeGreaterThan(0);
    expect(text.indexOf("toscanini update --dry-run")).toBeLessThan(text.indexOf("Then look at"));
    expect(text).toContain("do not judge those texts");
    // It can be pasted anywhere, so it has no folder of this computer.
    expect(text).not.toContain("/Users/ana");
    const checked = validationRequest({ ...flow, steps: flow.steps.map((step, at) => (at ? step : { ...step, after: { tests: true, check: "KEY=abc run" } })) }, home);
    expect(checked).toContain("after it, the project's tests and a command");
    expect(checked).not.toContain("KEY=abc");
    const alone = validationRequest({ ...flow, name: "One\nTwo" }, null);
    expect(alone).toContain('flow "One Two".');
    expect(alone).not.toContain("runtime/tasks");
    expect(alone).not.toContain("toscanini update");
    expect(alone).toContain("The instructions of the agents are not here");
  });
});

describe("what sends a task back, and how often", () => {
  const { blocks: _, rounds: __, ...rest } = complete as unknown as Flow, old: Flow = rest, chosen: Flow = { ...old, blocks: "P2", rounds: 3 };
  it("situation 14: says the choice in the same words everywhere, and an old flow as it works until something is picked", () => {
    expect([backWords(old).button, backWords(chosen).button, backWords({ ...old, blocks: "P1", rounds: 1 }).button, backWords({ ...old, blocks: "P3", rounds: 0 }).button])
      .toEqual(["Sends back everything, asks after 3 in a step", "Sends back P1 and P2, up to 3 times", "Sends back only P1, up to 1 time", "Sends back everything, asks me each time"]);
    expect([backWords(old).full, backWords(chosen).full]).toEqual(["A task goes back for any problem. After 3 rejections in the same step it asks you.", "A task goes back for P1 and P2 problems, and what is less serious goes to the report. After it went back 3 times it asks you."]);
    expect(validationRequest(chosen, null)).toContain(backWords(chosen, "me").full);
    expect(validationRequest(chosen, null)).toContain("P2 is a real error");
    expect(validationRequest(old, null)).not.toContain("P2 is a real error");
  });
  it("keeps the choice in what is saved, and in a flow made from another", () => {
    expect(bare({ ...chosen, id: "x", rev: 4 } as Flow)).toMatchObject({ blocks: "P2", rounds: 3 });
    expect(Object.keys(bare(old)).filter((key) => key === "blocks" || key === "rounds")).toEqual([]);
  });
  it("situation 11: a project shows as behind until it takes the choice, also with changes of its own and in the flow of one type", () => {
    const saved: SavedFlow = { ...chosen, blocks: "P1", id: "f", rev: 2, project: "" }, mine = { ...chosen, bench: [...chosen.bench, { ...agentsOf(chosen)[0], id: "own", name: "Own" }] };
    for (const before of [project(chosen, chosen), project(chosen, mine), project(old, old)]) {
      expect([isBehind(before, saved), news(before.base, saved)]).toEqual([true, ["what sends a task back changed"]]);
      const after = { ...before, ...follow(before, saved) };
      expect([isBehind(after, saved), runs(after, [saved]).blocks, runs(after, [saved]).rounds]).toEqual([false, "P1", 3]);
      expect(countChanges(after.changes)).toBe(countChanges(before.changes));
    }
    expect(isBehind(project(chosen, chosen), { ...saved, blocks: "P2", rounds: 4 })).toBe(true);
    const typed = withPlace({ ...project(old, old), flow: "main", others: [{ types: [old.types[0].id], flow: "f", base: bare(chosen), changes: NO_CHANGES }] }, "f", follow(project(chosen, chosen), saved));
    expect([typed.others![0].base.blocks, typed.base.blocks, isBehind(views(typed)[1], saved)]).toEqual(["P1", undefined, false]);
  });
  it("situation 14: undo takes back the edit of an agent and not the first choice, in a flow and in a project", () => {
    expect(undone({ ...chosen, name: "Edited" }, old)).toEqual({ ...old, blocks: "P2", rounds: 3 });
    expect(undone({ ...chosen, blocks: "P1" }, chosen)).toBe(chosen);
    const [now] = views(project(chosen, chosen)), [last] = views(project(old, old));
    expect(undone(now, last).base).toMatchObject({ blocks: "P2", rounds: 3 });
  });
});
