import { describe, expect, it } from "vitest";
import starter from "../data/default-flow.json";
import { createTouched, merge, addType, agentsOf, applyChanges, asMember, clashes, countChanges, diff, findAgent, follow, intoNewStep, isBehind, joining, joinSteps, matches, newAgent, moveStep, news, NO_CHANGES, notes, nudge, patchAgent, patchStep, place, reason, rejectProblem, removeAgent, removeStep, removeType, repeated, renameType, setWhen, skillsFor, stepsBefore, switchType, typesOf, usualReject, worksIn, type Flow, type Member, type Project } from "./model";

const flow = starter as unknown as Flow;
const shape = (value: Flow) => value.steps.map((step) => step.agents.map((agent) => agent.id).join("+")).join(" > ");
const project = (base: Flow, now: Flow): Project => ({ id: "p", rev: 1, name: "p", path: "/p", areas: [], types: null, flow: "f", base, changes: diff(base, now) });
const journeys = flow.steps.at(-1)!;

describe("who joins", () => {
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
