import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import starter from "../data/default-flow.json";
import type { Visit } from "./api";
import { findAgent, type Flow } from "./model";

vi.stubGlobal("matchMedia", () => ({ matches: false }));
const { ByAgent, Card, Empty, Facts, findTask, heightOf, Listed, long, noProof, outcome, placeVisits, ranIn, short, stops, Texts, TextsNotice, Through, titleOf, Way, whatRan, Who, whoRan } = await import("./History");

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

describe("an agent that nobody saw run", () => {
  const hidden = (visit: Visit, ids: string[], why?: string): Visit => ({ ...visit, agents: visit.agents.map((agent) => (ids.includes(agent.id) ? { ...agent, seen: false, ...(why ? { why } : {}) } : agent)) });
  const row = (more: object) => renderToStaticMarkup(createElement(Way, { task: { status: "finished", marks: ["passed", "passed"], ...more } as never }));
  it("is in the list, and never beside a word that says all is well", () => {
    expect(row({})).toContain("straight through"); expect(row({ unseen: 0 })).not.toContain("proof");
    expect(row({ unseen: 3 })).toContain("no proof that 3 agents ran"); expect(row({ unseen: 3 })).not.toContain("straight through");
    expect(row({ unseen: 1, marks: ["passed", "back"] })).toMatch(/back once.*no proof that 1 agent ran/);
    expect(row({ unseen: 1, status: "waiting" })).toMatch(/Waiting for you.*no proof that 1 agent ran/);
  });
  it("comes first in the task, with the names, the reason and what to do", () => {
    expect(noProof(flow, again, false)).toBe("");
    const said = noProof(flow, [again[0], hidden(again[1], ["developer"]), hidden(again[2], ["p1-hunter"]), ...again.slice(3)], false);
    expect(said).toMatch(/^2 of 4 agents have no proof that they ran: Developer, P1 Hunter\..*project's folder.*\/hooks/);
    const mine = "written by the main agent, as the person decided";
    expect(noProof(flow, [again[0], hidden(again[1], ["developer"], mine)], false)).toBe("The main agent did the work of Developer, as you decided.");
    expect(noProof(flow, [hidden(again[0], ["spec"]), hidden(again[1], ["developer"], mine)], false)).toMatch(/^2 of 2 agents.*The main agent did the work of Developer, as you decided\.$/);
    // Where the texts did not go, nobody can tell the two apart.
    expect(noProof(flow, [again[0], hidden(again[1], ["developer"])], true)).toMatch(/^1 of 2 agents have no proof.*or when you let the main agent do the work/);
  });
  it("is told in who ran", () => {
    const of = (visits: Visit[], id = "developer") => whatRan(whoRan(flow, visits, "finished").find((agent) => agent.id === id)!);
    expect(of(again)).toBe("ran twice"); expect(of([hidden(again[1], ["developer"])])).toBe("ran once, not seen");
    expect(of([hidden(again[1], ["developer"]), again[3]])).toBe("ran twice, 1 not seen"); expect(of([hidden(again[2], ["p1-hunter"])], "p1-hunter")).toBe("ran once, not seen, rejected once");
    expect(of([hidden(again[1], ["developer"], "written by the main agent, as the person decided")])).toBe("did not run");
  });
  const mine = "written by the main agent, as the person decided", task = { id: "t", project: "p", title: "Totals", type: "Bug fix", status: "finished" as const, started: "2026-12-28T16:15:33.000Z", finished: "2026-12-28T17:15:33.000Z", marks: [] };
  it("is on the page: in the list, at the top of the task, in who ran and in Eval", () => {
    expect(renderToStaticMarkup(createElement(Listed, { task: { ...task, marks: ["passed"], unseen: 2 }, where: "Shop", misses: [], toDecide: 0 }))).toMatch(/Totals.*Shop.*no proof that 2 agents ran/);
    const top = (visits: Visit[]) => renderToStaticMarkup(createElement(Facts, { detail: { ...task, flow, visits, notes: [], reason: "" }, visits, where: "Shop", misses: [] }));
    expect(top([hidden(again[1], ["developer"])])).toMatch(/Totals.*Shop.*class="came-back unproven">1 of 1 agent has no proof that it ran: Developer\./); expect(top(again)).not.toContain("unproven");
    const away = (bare: boolean) => renderToStaticMarkup(createElement(Facts, { detail: { ...task, bare, flow, visits: [], notes: [], reason: "" }, visits: [hidden(again[1], ["developer"])], where: "Shop", misses: [] }));
    expect(away(true)).toContain("or when you let the main agent do the work"); expect(away(false)).not.toContain("or when you let the main agent do the work");
    const who = (visits: Visit[]) => renderToStaticMarkup(createElement(Who, { all: whoRan(flow, visits, "finished"), missed: [] })), count = flow.steps.flatMap(({ agents }) => agents).length;
    expect(who([again[0], hidden(again[1], ["developer"])])).toMatch(new RegExp(`2 of ${count} agents.*ran once, not seen`)); expect(who([again[0], hidden(again[1], ["developer"], mine)])).toMatch(new RegExp(`1 of ${count} agents.*did not run`));
    const over = (unseen?: number) => renderToStaticMarkup(createElement(ByAgent, { agents: [{ name: "Developer", face: "plain", color: "", ran: 5, unseen, rejected: 0, missed: 0, took: 0, tokens: 0, counted: 0 }] }));
    expect(over(3)).toContain("<td>5<small>3 not seen</small></td>"); for (const none of [0, undefined]) expect(over(none)).toContain("<td>5</td>");
  });
  it("shows on the card that it waits for the person, with the room for it", () => {
    const asks = visit("review", "waiting", [["code-review", ""]], { waited: 60_000 }), on = visit("review", "open", [["code-review", ""]]);
    const card = (visit: Visit) => renderToStaticMarkup(createElement(Card, { flow, visits: [visit], at: 0, finished: false, shown: 0, picked: 0, onOver: nothing, onPick: nothing }));
    expect(card(asks)).toContain("waits for you, 1 min"); expect(card(on)).not.toContain("waits for you"); expect(heightOf(asks) - heightOf(on)).toBe(24);
  });
  it("waits for the person, and no answer about it reads as an approval", () => {
    expect(outcome(flow, visit("review", "waiting", [["code-review", ""]]), undefined, false)).toBe("Review waits for you to say if it goes on without an agent");
    expect(outcome(flow, visit("review", "passed", [], { waited: 60_000 }), undefined, true)).toBe("Nobody worked in Review, and it was ready for the PR");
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
