import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import starter from "../data/default-flow.json";
import type { Visit } from "./api";
import { findAgent, type Flow } from "./model";

vi.stubGlobal("matchMedia", () => ({ matches: false }));
const { Empty, findTask, long, outcome, placeVisits, ranIn, short, stops, Texts, TextsNotice, Through, titleOf, whoRan } = await import("./History");

const { Canvas } = await import("./Canvas");

const flow = starter as unknown as Flow;
const visit = (step: string, state: Visit["state"], agents: [string, "approve" | "reject" | ""][], more: Partial<Visit> = {}): Visit => ({ step, state, worked: 0, waited: 0, out: [], answers: [], agents: agents.map(([id, verdict]) => ({ id, verdict, accepted: false, seen: true, text: "", took: 0 })), ...more });
const nothing = () => {};
const draw = (visits: Visit[], shown: number | null, finished = true) => renderToStaticMarkup(createElement(Canvas, { ran: ranIn(flow, visits, shown, finished), flow, project: null, task: { type: null, technologies: null, files: null }, running: -1, type: null, selected: null, onSwitch: nothing, onSelect: nothing, onAdd: nothing, onMove: nothing, onMode: nothing, onStep: nothing, onMoveStep: nothing }));
const touched = (html: string) => [...html.matchAll(/class="node[^"]*touched[^"]*".*?<strong>([^<]+)/g)].map((match) => match[1]);
const again: Visit[] = [
  visit("spec", "passed", [["spec", "approve"]]), visit("build", "passed", [["developer", "approve"]]),
  visit("review", "back", [["code-review", "approve"], ["p1-hunter", "reject"]], { to: "build" }),
  visit("build", "passed", [["developer", "approve"]]), visit("review", "passed", [["code-review", "approve"], ["p1-hunter", "approve"]]),
];

describe("the way a task took", () => {
  it("starts a new row under the step it went back to", () => {
    expect(placeVisits(flow, again).map(({ row, column }) => [row, column])).toEqual([[0, 0], [0, 2], [0, 3], [1, 2], [1, 3]]);
  });
  it("passes by a step where nobody ran, and keeps the one where the task is", () => {
    expect(stops([visit("plan", "passed", []), visit("build", "open", [])]).map(({ step }) => step)).toEqual(["build"]);
    expect(stops([visit("plan", "cancelled", [])])).toHaveLength(1);
  });
  it("lights the way back only from who rejected", () => {
    expect(ranIn(flow, again, 2, true).lit).toEqual({ from: "review", to: "build", back: true, agents: ["p1-hunter", "developer"] });
    expect(ranIn(flow, again, 0, true).lit).toEqual({ from: "spec", to: "build", back: false, agents: ["spec", "developer"] });
    expect(ranIn(flow, again, 4, true).lit?.to).toBeNull();
    expect(ranIn(flow, again, 4, false).lit?.to).toBe("review");
  });
  it("shows the last word of each agent and what is still ahead", () => {
    const { agents, ahead, returns } = ranIn(flow, again, null, false);
    expect(agents["p1-hunter"]).toEqual({ text: "✗ ✓ approved", tone: "good" });
    expect(agents["code-review"]).toEqual({ text: "approved ×2", tone: "good" });
    expect(agents.qa).toBeUndefined();
    expect([ahead, returns]).toEqual([["qa", "journeys"], [{ from: "review", to: "build" }]]);
  });
  it("marks who missed a problem, also over an approval", () => {
    const { agents } = ranIn(flow, again, null, true, ["p1-hunter", "qa"]);
    expect([agents["p1-hunter"], agents.qa, agents["code-review"].tone]).toEqual([{ text: "missed it", tone: "bad" }, { text: "did not run", tone: "bad" }, "good"]);
  });
  it("tells for every agent how often it ran, its time and tokens, or why it did not run", () => {
    const visits = again.map((visit) => ({ ...visit, agents: visit.agents.map((agent) => ({ ...agent, took: 60_000, ...(agent.id === "p1-hunter" ? { tokens: 1500 } : {}) })) }));
    visits[1].out = [{ id: "designer", why: "no screen changes" }];
    const all = whoRan(flow, visits, "finished"), of = (id: string) => all.find((agent) => agent.id === id);
    expect(all).toHaveLength(flow.steps.flatMap((step) => step.agents).length);
    expect(of("p1-hunter")).toMatchObject({ ran: 2, rejected: 1, took: 120_000, tokens: 3000, why: "" });
    expect([of("developer")?.tokens, of("designer")?.why, of("qa")?.why]).toEqual([0, "no screen changes", "did not run"]);
    const because = whoRan(flow, again.map((visit) => ({ ...visit, agents: visit.agents.map((agent) => (agent.id === "p1-hunter" ? { ...agent, why: "for php: a.php" } : agent)) })), "finished");
    expect([because.find(({ id }) => id === "p1-hunter")?.joined, because.find(({ id }) => id === "developer")?.joined, of("p1-hunter")?.joined]).toEqual(["for php: a.php", "", ""]);
    // A step where everybody stayed out still tells why.
    expect(whoRan(flow, [...visits, visit("qa", "passed", [], { out: [{ id: "qa", why: "no file of its patterns" }] })], "finished").find(({ id }) => id === "qa")?.why).toBe("no file of its patterns");
    expect((["open", "waiting", "cancelled"] as const).map((status) => whoRan(flow, visits, status).find(({ id }) => id === "qa")?.why)).toEqual(["not yet", "not yet", "did not run"]);
    expect([950, 1500, 999_600, 2_340_000].map(short)).toEqual(["950", "2k", "1.0M", "2.3M"]);
  });
  it("says who decided", () => {
    const you = (go: string, to: string) => visit("plan", "back", [["architect", "approve"]], { to, answers: [{ words: "no", go }] });
    expect(outcome(flow, again[2], again[3], true)).toBe("P1 Hunter sent it back to Build");
    expect(outcome(flow, you("again", "plan"), undefined, false)).toBe("You asked for Plan again");
    expect(outcome(flow, you("spec", "spec"), undefined, false)).toBe("You sent it back to Spec");
    expect(outcome(flow, again[4], undefined, true)).toBe("Review approved it, and it was ready for the PR");
    expect(outcome(flow, visit("review", "passed", [["p1-hunter", "reject"]]), again[0], false)).toBe("P1 Hunter rejected it without stopping it, and it went on to Spec");
  });
  it("draws that connection over the flow, and only the returns that happened", () => {
    const back = draw(again, 2), on = draw(again, 0), end = draw(again, 4);
    expect(back).toMatch(/class="way back-way"/);
    expect(touched(back)).toEqual(["Developer", "P1 Hunter"]);
    expect(on).toMatch(/class="way" d="M/);
    expect(touched(on)).toEqual(["Spec Kit", "Developer"]);
    expect(end).toMatch(/class="way" d="M/);
    expect(back.match(/back to /g)).toHaveLength(1);
    const straight = draw([again[0], again[1]], null);
    expect(straight).not.toMatch(/back to |class="way/);
    expect(straight).toContain("did not run");
    expect(draw([visit("review", "back", [["p1-hunter", "approve"]], { to: "review", answers: [{ words: "x", go: "again" }] })], 0, false)).toContain("Review again");
    const named = structuredClone(flow);
    named.steps[0].agents[0].id = "constructor";
    expect(Object.entries(ranIn(named, [visit("spec", "passed", [["constructor", "approve"]])], 0, false).agents)).toEqual([["constructor", { text: "approved", tone: "good" }]]);
  });
  it("says what waits, what was stopped and what the person accepted", () => {
    const accepted = visit("review", "passed", [["p1-hunter", "reject"]], { answers: [{ words: "fine", go: "on" }] });
    accepted.agents[0].accepted = true;
    expect(outcome(flow, accepted, again[0], false)).toBe("You said it could go on, and it went on to Spec");
    expect(outcome(flow, visit("plan", "waiting", [["architect", "approve"]], { question: "approval" }), undefined, false)).toBe("Plan is done and waits for your OK");
    expect(outcome(flow, visit("review", "waiting", [["p1-hunter", "reject"]], { question: "rejected" }), undefined, false)).toBe("P1 Hunter rejected it, and it waits for you");
    expect(outcome(flow, visit("plan", "cancelled", []), undefined, false)).toBe("It was stopped in Plan");
    expect(outcome(flow, visit("build", "back", [["developer", "approve"]], { to: "build", checked: true }), undefined, false)).toBe("The check after Build failed and sent it back to Build");
    expect(outcome(flow, visit("build", "waiting", [], { question: "rejected", checked: true }), undefined, false)).toBe("A check in Build waits for you");
    // Nobody rejected it: the person sent it back, so it is from the whole step.
    expect(ranIn(flow, [visit("review", "back", [["code-review", "approve"], ["p1-hunter", "approve"]], { to: "build" })], 0, false).lit?.agents).toEqual(["code-review", "p1-hunter"]);
  });
  it("does not blame who only warns for a return", () => {
    const warned = structuredClone(flow);
    findAgent(warned, "code-review")!.onReject = "warn";
    const back = visit("review", "back", [["code-review", "reject"], ["p1-hunter", "reject"]], { to: "build" });
    expect(outcome(warned, back, undefined, false)).toBe("P1 Hunter sent it back to Build");
    expect(ranIn(warned, [back], 0, false).lit?.agents).toEqual(["p1-hunter"]);
    expect(outcome(warned, visit("review", "passed", [["code-review", "reject"]]), undefined, true)).toBe("Code review rejected it without stopping it, and it was ready for the PR");
  });
  it("writes a time in few words", () => {
    expect([4_000, 59_900, 60_000, 3_600_000, 5_400_000, 200_000_000].map(long)).toEqual(["4 s", "1 min", "1 min", "1 h", "1 h 30 min", "2 days"]);
  });
});

describe("whether the texts go", () => {
  const sync = { on: true, email: "me@example.com", changed: 0, problem: "", retry: false, texts: false, told: false }, here = { web: false, sync }, web = { web: true, sync: { on: true, email: "me@example.com", changed: 0, problem: "", retry: false } };
  const notice = (state: typeof here | typeof web) => renderToStaticMarkup(createElement(TextsNotice, { state, choose: nothing })), texts = (state: typeof here | typeof web, shared = 0) => renderToStaticMarkup(createElement(Texts, { state, shared, done: async () => {} }));
  it("asks once, only on a computer that is connected", () => {
    expect(notice(here)).toContain("Keep the texts here"); expect(notice(here)).toContain("a name cannot be recognized");
    for (const state of [web, { ...here, sync: { ...sync, told: true } }, { ...here, sync: { ...sync, on: false } }]) expect(notice(state)).toBe("");
  });
  it("is turned on or off where the tasks run, and on the web can only be taken out", () => {
    expect(texts(here)).toMatch(/type="checkbox"(?!.*checked)/); expect(texts({ ...here, sync: { ...sync, texts: true } })).toContain("checked");
    expect(texts({ ...here, sync: { ...sync, on: false } })).not.toContain("checkbox");
    expect(texts(web, 2)).toContain("Take the texts out of my account"); expect(texts(web)).not.toContain("button"); expect(texts(web, 2)).not.toContain("checkbox"); expect(texts(here, 2)).not.toContain("Take the texts");
  });
  it("says with which account an empty history was opened", () => {
    const empty = (state: typeof here | typeof web) => renderToStaticMarkup(createElement(Empty, { state }));
    expect(empty(web)).toContain("signed in as <strong>me@example.com</strong>"); expect(empty(here)).toContain("connected as <strong>me@example.com</strong>"); expect(empty({ ...here, sync: { ...sync, on: false } })).toContain("not connected");
  });
});

describe("a task whose texts stayed where it ran", () => {
  const started = "2026-12-28T16:15:33.000Z", when = new Date(started).toLocaleString("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  it("is told by its type and when it started", () => {
    expect(titleOf({ title: "Task", type: "Bug fix", started, bare: true })).toBe(`Bug fix, ${when}`);
    expect(titleOf({ title: "Task", type: "", started, bare: true })).toBe(`Task, ${when}`);
    expect(titleOf({ title: "Login", type: "Bug fix", started })).toBe("Login");
  });
  it("opens from an address with or without its title, and never in the place of another one", () => {
    const [a, b, c] = ["20261228-161533-r-a5f3", "20261228-161533-login", "20261228-170000-r-a5f4"].map((id) => ({ project: "shop", id }));
    expect(findTask([a, c], "shop.20261228-161533-login")).toBe(a);
    expect(findTask([b, c], "shop.20261228-161533-r-a5f3")).toBe(b);
    expect(findTask([a, b], "shop.20261228-161533-login")).toBe(b);
    expect(findTask([a, b], "shop.20261228-161533-other")).toBeUndefined();
    expect(findTask([a], "bank.20261228-161533-login")).toBeUndefined();
    expect(findTask([{ project: "shop", id: "task-r-12345678" }], "shop.task-one")).toBeUndefined();
  });
  it("shows of a problem only its level, who did not see it and how many lessons it left", () => {
    const miss = { id: "1", run: "r", project: "shop", task: "Task", title: "Problem", level: "P2", by: "", link: "", at: started, why: "", agents: [{ id: "dev", name: "Developer", why: "" }], learned: [{ text: "", done: true }, { text: "", done: false }], bare: true } as const;
    const html = renderToStaticMarkup(createElement(Through, { miss: { ...miss, agents: [...miss.agents], learned: [...miss.learned] }, look: () => undefined, task: "#/x" }));
    expect(html).toContain("A problem got through"); expect(html).toContain("Developer"); expect(html).toContain("2 lessons"); expect(html).not.toContain("Why it got through"); expect(html).not.toContain("<li></li>");
  });
});
