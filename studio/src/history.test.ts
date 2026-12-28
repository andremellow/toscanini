import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import starter from "../data/default-flow.json";
import type { Visit } from "./api";
import { findAgent, type Flow } from "./model";

vi.stubGlobal("matchMedia", () => ({ matches: false }));
const { long, outcome, placeVisits, ranIn, stops } = await import("./History");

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
