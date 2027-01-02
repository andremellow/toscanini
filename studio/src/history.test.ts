import { createElement, isValidElement, useState, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import starter from "../data/default-flow.json";
import type { Miss, PastTask, PastTaskDetail, State, Visit } from "./api";
import { findAgent, type Flow, type Project } from "./model";
import styles from "./styles.css?raw";

vi.stubGlobal("matchMedia", () => ({ matches: false }));
const kept = new Map<string, string>(), storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } };
vi.stubGlobal("localStorage", storage); vi.stubGlobal("history", { state: null });
// Without a browser there is no screen to measure.
const screen = vi.hoisted(() => ({ phone: false, narrow: false }));
vi.mock("./ui", async (real) => ({ ...(await real<typeof import("./ui")>()), usePhone: () => screen.phone, useNarrow: () => screen.narrow }));
const { apart, byMainAgent, ByAgent, Card, Elsewhere, Empty, Facts, findTask, FlowName, heightOf, History, long, Nameless, Opened, outcome, placeVisits, placeName, proofOf, ranIn, Row, Said, sameWords, short, standing, stops, Texts, TextsNotice, Through, titleOf, whatRan, Who, whoRan } = await import("./History");

const { Canvas } = await import("./Canvas"), { Icon, Side } = await import("./ui"), { Mark, Tip } = await import("./Mark");

const flow = starter as unknown as Flow;
const visit = (step: string, state: Visit["state"], agents: [string, "approve" | "reject" | ""][], more: Partial<Visit> = {}): Visit => ({ step, state, worked: 0, waited: 0, out: [], answers: [], agents: agents.map(([id, verdict]) => ({ id, verdict, accepted: false, seen: true, text: "", took: 0 })), ...more });
const nothing = () => {};
/** What a component gave to the page, also the parts that the text of the page does not have: what a click calls, and the keys. */
function partsOf(component: () => ReactNode) {
  let given: ReactNode; const found: ReactElement<Record<string, any>>[] = [];
  renderToStaticMarkup(createElement(() => (given = component())));
  const walk = (node: ReactNode) => { if (Array.isArray(node)) node.forEach(walk); else if (isValidElement<Record<string, any>>(node)) { found.push(node); walk(node.props.children); } };
  walk(given); return found;
}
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
    expect(agents["p1-hunter"]).toMatchObject({ text: "✗ ✓ approved", tone: "good" });
    expect(agents["code-review"]).toMatchObject({ text: "approved ×2", tone: "good" });
    expect(agents.qa).toBeUndefined();
    expect([ahead, returns]).toEqual([["qa", "journeys"], [{ from: "review", to: "build" }]]);
  });
  it("marks who missed a problem, also over an approval", () => {
    const { agents } = ranIn(flow, again, null, true, ["p1-hunter", "qa"]);
    expect([agents["p1-hunter"], agents.qa, agents["code-review"].tone]).toMatchObject([{ text: "missed it", tone: "bad" }, { text: "did not run", tone: "bad" }, "good"]);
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
    const you = (go: string, to: string) => visit("plan", "back", [["architect", "approve"]], { to, answers: [{ words: "no", go, heard: true }] });
    expect(outcome(flow, again[2], again[3], true)).toBe("P1 Hunter sent it back to Build");
    expect(outcome(flow, you("again", "plan"), undefined, false)).toBe("You asked for Plan again");
    expect(outcome(flow, you("spec", "spec"), undefined, false)).toBe("You sent it back to Spec");
    expect(outcome(flow, again[4], undefined, true)).toBe("Review approved it, and the task finished");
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
    expect(Object.entries(ranIn(named, [visit("spec", "passed", [["constructor", "approve"]])], 0, false).agents)).toMatchObject([["constructor", { text: "approved", tone: "good" }]]);
  });
  it("says what waits, what was stopped and what the person accepted", () => {
    const accepted = visit("review", "passed", [["p1-hunter", "reject"]], { answers: [{ words: "fine", go: "on", heard: true }] });
    accepted.agents[0].accepted = true;
    expect(outcome(flow, accepted, again[0], false)).toBe("You said it could go on, and it went on to Spec");
    expect(outcome(flow, visit("plan", "waiting", [["architect", "approve"]], { question: "approval" }), undefined, false)).toBe("Plan is done and waits for your OK");
    expect(outcome(flow, visit("review", "waiting", [["p1-hunter", "reject"]], { question: "rejected" }), undefined, false)).toBe("P1 Hunter rejected it, and it waits for you");
    expect(outcome(flow, visit("plan", "cancelled", []), undefined, false)).toBe("It was stopped in Plan");
    expect(outcome(flow, visit("build", "back", [["developer", "approve"]], { to: "build", checked: true }), undefined, false)).toBe("The check after Build failed and sent it back to Build");
    expect(outcome(flow, visit("build", "waiting", [], { question: "rejected", checked: true }), undefined, false)).toBe("A check in Build waits for you");
    // Asked in the middle of the step: nobody rejected it, and it is not done.
    expect(outcome(flow, visit("build", "waiting", [["developer", ""]], { asking: true }), undefined, false)).toBe("It is in Build and waits for your answer");
    // Nobody rejected it: the person sent it back, so it is from the whole step.
    expect(ranIn(flow, [visit("review", "back", [["code-review", "approve"], ["p1-hunter", "approve"]], { to: "build" })], 0, false).lit?.agents).toEqual(["code-review", "p1-hunter"]);
  });
  it("situation 3: does not blame a rejection for less than what sends it back", () => {
    const mixed = visit("review", "back", [["code-review", "reject"], ["p1-hunter", "reject"]], { to: "build" });
    Object.assign(mixed.agents[0], { below: true, text: "P3: a name" }); mixed.agents[1].text = "P1: it breaks";
    expect(outcome(flow, mixed, undefined, false)).toBe("P1 Hunter sent it back to Build");
    expect(ranIn(flow, [mixed], 0, false).lit?.agents).toEqual(["p1-hunter"]);
    const said = renderToStaticMarkup(createElement(Said, { flow, visit: mixed, title: "Review" }));
    expect(said.match(/did not send it back/g)).toHaveLength(1);
    expect(said).toMatch(/Code review<\/strong><span[^>]*>rejected, did not send it back/);
    // The main agent rejected it, and nobody says that it was the one that did not send it back.
    const byMain = { ...mixed, agents: [{ ...mixed.agents[0], why: "written by the main agent, as the person decided" }] };
    expect(renderToStaticMarkup(createElement(Said, { flow, visit: byMain, title: "" }))).toContain(">rejected by the main agent, did not send it back<");
    const alone: Visit = { ...mixed, state: "passed", to: undefined, agents: [mixed.agents[0]] };
    expect(outcome(flow, alone, undefined, true)).toBe("Code review rejected it without stopping it, and the task finished");
    // Neither the drawing nor the card shows it in red, as they do one that sent it back.
    expect(ranIn(flow, [alone], null, true).agents["code-review"]).toMatchObject({ text: "rejected, went on", tone: "" });
    expect(ranIn(flow, [mixed], null, false).agents["p1-hunter"]).toMatchObject({ text: "rejected", tone: "bad" });
    // After several answers only the last one went on, and the text is short enough for the drawing.
    const both = structuredClone(alone); delete both.agents[0].below;
    expect(ranIn(flow, [both, alone], null, true).agents["code-review"]).toMatchObject({ text: "✗ ✗ went on", tone: "" });
    both.agents[0].verdict = "approve";
    expect(ranIn(flow, [both, alone], null, true).agents["code-review"].text).toBe("✓ ✗ went on");
    const card = renderToStaticMarkup(createElement(Card, { flow, visits: [mixed], at: 0, finished: false, shown: 0, picked: 0, onOver: nothing, onPick: nothing }));
    expect(card.match(/went on<\/span><span class="tip"><button type="button" aria-label="Rejected, went on\. Toscanini saw Code review run\. What it found does not send the task back\."><span class="verdict low"/g)).toHaveLength(1);
    expect(card.match(/class="verdict bad"/g)).toHaveLength(1);
  });
  it("does not blame who only warns for a return", () => {
    const warned = structuredClone(flow);
    findAgent(warned, "code-review")!.onReject = "warn";
    const back = visit("review", "back", [["code-review", "reject"], ["p1-hunter", "reject"]], { to: "build" });
    expect(outcome(warned, back, undefined, false)).toBe("P1 Hunter sent it back to Build");
    expect(ranIn(warned, [back], 0, false).lit?.agents).toEqual(["p1-hunter"]);
    expect(outcome(warned, visit("review", "passed", [["code-review", "reject"]]), undefined, true)).toBe("Code review rejected it without stopping it, and the task finished");
  });
  it("says you only when Toscanini saw the answer, on the card, in the title and beside the words", () => {
    const seen = [true, false, undefined], of = (go: string, heard?: boolean) => visit("plan", go === "on" ? "passed" : "back", [["architect", "approve"]], { ...(go === "on" ? {} : { to: go === "again" ? "plan" : "build" }), waited: 900_000, answers: [{ words: "Words of it", go, ...(heard === undefined ? {} : { heard }) }] });
    const card = (go: string, heard?: boolean) => renderToStaticMarkup(createElement(Card, { flow, visits: [of(go, heard)], at: 0, finished: true, shown: 0, picked: 0, onOver: nothing, onPick: nothing })), said = (go: string, heard?: boolean) => renderToStaticMarkup(createElement(Said, { flow, visit: of(go, heard), title: "" }));
    const pill = (html: string) => html.match(/class="you" title="([^"]+)">\1</)?.[1];
    expect(["build", "on", "again"].map((go) => seen.map((heard) => pill(card(go, heard))))).toEqual([
      ["you sent it back, 15 min", "main agent sent it back, 15 min", "sent back, 15 min"], ["you said OK, 15 min", "main agent said OK, 15 min", "accepted, 15 min"], ["you asked again, 15 min", "main agent asked again, 15 min", "asked again, 15 min"]]);
    expect(["build", "again", "on"].map((go) => seen.map((heard) => outcome(flow, of(go, heard), undefined, true)))).toEqual([
      ["You sent it back to Build", "The main agent sent it back to Build", "It was sent back to Build"], ["You asked for Plan again", "The main agent asked for Plan again", "Plan was asked for again"],
      ["You said it could go on, and the task finished", "The main agent said it could go on, and the task finished", "It was accepted, and the task finished"]]);
    expect(seen.map((heard) => said("on", heard).match(/<strong>(You|The main agent|Answer)<\/strong> Words of it/)?.[1])).toEqual(["You", "The main agent", "Answer"]);
    expect(seen.map((heard) => said("on", heard).includes("Toscanini did not see an answer from you."))).toEqual([false, true, false]);
    // Without its words, as on the web, and with one of two that was seen.
    const two = of("on", false); two.answers[0].words = ""; expect(renderToStaticMarkup(createElement(Said, { flow, visit: two, title: "" }))).toContain("did not see an answer from you");
    two.answers.push({ words: "", go: "on", heard: true }); expect(renderToStaticMarkup(createElement(Said, { flow, visit: two, title: "" }))).toContain("did not see all of these answers from you");
    expect(pill(renderToStaticMarkup(createElement(Card, { flow, visits: [visit("plan", "waiting", [], { question: "approval", waited: 60_000 })], at: 0, finished: false, shown: 0, picked: 0, onOver: nothing, onPick: nothing })))).toBe("waits for you, 1 min");
  });
  it("shows a question in the middle of a step on its card, also after an answer and where nobody works", () => {
    const card = (more: Partial<Visit>) => renderToStaticMarkup(createElement(Card, { flow, visits: [visit("build", "waiting", [], more)], at: 0, finished: false, shown: 0, picked: 0, onOver: nothing, onPick: nothing }));
    for (const more of [{}, { answers: [{ words: "x", go: "on", heard: true }] }]) expect(card(more)).toContain('<span class="you" title="waits for you">waits for you</span>');
    expect(stops([visit("build", "waiting", [])])).toHaveLength(1);
  });
  it("shows once what several agents recorded in the same words", () => {
    const one = (id: string, verdict: "approve" | "reject", text: string) => ({ ...visit("review", "back", [[id, verdict]]).agents[0], text, took: 60_000 });
    const groups = (...agents: ReturnType<typeof one>[]) => sameWords(agents).map((group) => group.map(({ id }) => id)), said = (...agents: ReturnType<typeof one>[]) => renderToStaticMarkup(createElement(Said, { flow, visit: { ...visit("review", "back", [], { to: "build" }), agents }, title: "" }));
    expect(groups(one("code-review", "approve", "Fine"), one("p1-hunter", "reject", "Bad"), one("qa", "approve", "Fine"))).toEqual([["code-review", "qa"], ["p1-hunter"]]);
    expect(groups(one("code-review", "approve", "Same"), one("qa", "reject", "Same"))).toEqual([["code-review"], ["qa"]]);
    // One of them sent the task back and the other did not.
    expect(groups({ ...one("code-review", "reject", "Same"), below: true }, one("qa", "reject", "Same"))).toEqual([["code-review"], ["qa"]]);
    // A text that was cut may have been another one.
    expect(groups(one("code-review", "reject", "…"), one("qa", "reject", "…"))).toEqual([["code-review"], ["qa"]]);
    const html = said(one("code-review", "reject", "The limit"), one("p1-hunter", "reject", "The limit"), one("qa", "reject", "The limit"));
    expect([html.match(/<details/g)?.length, html.match(/The limit/g)?.length, html.match(/1 min/g)?.length, html.includes("They recorded the same words.")]).toEqual([1, 1, 3, true]);
    for (const id of ["code-review", "p1-hunter", "qa"]) expect(html).toContain(`<strong>${findAgent(flow, id)!.name}</strong>`);
    expect(html).toContain("<details open"); expect(said(one("qa", "approve", "Fine"))).toMatch(/<details open(?!.*same words)/);
    expect(said(one("qa", "approve", "Fine"), one("code-review", "reject", "No")).match(/<details open/g)).toHaveLength(1);
  });
  it("brings the words of what was clicked into sight, also on a wide screen, and never on a hover", () => {
    const detail = { id: "a", project: "shop", title: "Task", type: "Bug fix", status: "finished", started: "2026-12-28T16:15:33.000Z", finished: "2026-12-28T17:15:33.000Z", reason: "", notes: [], links: [], flow, visits: again } as unknown as PastTaskDetail;
    const click = (height: number, less = false, act = (path: Record<string, any>) => path.onPick(2)) => {
      vi.useFakeTimers(); vi.stubGlobal("innerHeight", 1000); vi.stubGlobal("matchMedia", (query: string) => ({ matches: less && query.includes("reduced-motion") }));
      try {
        const parts = partsOf(() => Opened({ detail, state: { projects: [], flows: [] }, misses: [], live: false })), scrolled: unknown[] = [];
        parts.find(({ props }) => props.className === "chosen-words")!.props.ref.current = { getBoundingClientRect: () => ({ height }), scrollIntoView: (how: unknown) => scrolled.push(how) };
        act(parts.find(({ props }) => props.onPick)!.props); vi.runAllTimers(); return scrolled;
      } finally { vi.useRealTimers(); vi.unstubAllGlobals(); vi.stubGlobal("matchMedia", () => ({ matches: false })); vi.stubGlobal("localStorage", storage); vi.stubGlobal("history", { state: null }); }
    };
    expect(click(300)).toEqual([{ behavior: "smooth", block: "nearest" }]); expect(click(300, true)).toEqual([{ behavior: "auto", block: "nearest" }]);
    // Longer than the window: its title is what is seen first.
    expect(click(1400)).toEqual([{ behavior: "smooth", block: "start" }]);
    expect(click(300, false, ({ onOver }) => { onOver(2); onOver(null); })).toEqual([]);
    // The page moves under a still mouse, and the step that stops there must not light in place of the clicked one.
    const card = partsOf(() => Card({ flow, visits: again, at: 0, finished: true, shown: 2, picked: 2, onOver: nothing, onPick: nothing })).find(({ props }) => /^visit/.test(props.className))!.props;
    expect([card.onMouseEnter, typeof card.onMouseMove]).toEqual([undefined, "function"]);
  });
  it("keeps the drawing of the flow closed under the words, and remembers what was chosen", () => {
    kept.clear(); vi.stubGlobal("innerHeight", 1000);
    const detail = { id: "a", project: "shop", title: "Task", type: "Bug fix", status: "finished", started: "2026-12-28T16:15:33.000Z", finished: "2026-12-28T17:15:33.000Z", reason: "", notes: [], links: [], flow, visits: again } as unknown as PastTaskDetail, given = { detail, state: { projects: [], flows: [] }, misses: [], live: false };
    const page = () => renderToStaticMarkup(createElement(Opened, given)), fold = () => partsOf(() => Opened(given)).find(({ props }) => props.className === "whole-flow")!.props;
    expect(page()).toMatch(/class="chosen-words".*<details class="whole-flow"><summary><strong>The whole flow<\/strong>.*<\/summary><\/details><div class="who-ran"/); expect(page()).not.toContain('class="drawing over"');
    const scrolled: unknown[] = [], box = (open: boolean) => ({ currentTarget: { open, getBoundingClientRect: () => ({ height: 400 }), scrollIntoView: (how: unknown) => scrolled.push(how) } });
    vi.useFakeTimers();
    try {
      fold().onToggle(box(true)); vi.runAllTimers(); expect(scrolled).toEqual([{ behavior: "smooth", block: "nearest" }]);
      expect(page()).toMatch(/<details class="whole-flow" open="">.*class="drawing over"/);
      // The browser tells of one that arrives open too, and the page stays where it is.
      fold().onToggle(box(true)); vi.runAllTimers(); expect(scrolled).toHaveLength(1);
      fold().onToggle(box(false)); vi.runAllTimers(); expect(scrolled).toHaveLength(1); expect(page()).not.toContain('class="drawing over"');
    } finally { vi.useRealTimers(); kept.clear(); }
    expect(renderToStaticMarkup(createElement(Opened, { ...given, detail: { ...detail, visits: [] } }))).not.toContain("whole-flow");
  });
  it("shows the Markdown of what agents wrote, also of an approval, and leaves the words of the person as they are", () => {
    const text = "**[P2] Title**\n- one", back = again[2], html = renderToStaticMarkup(createElement(Said, { flow, visit: { ...back, agents: back.agents.map((agent, at) => ({ ...agent, text: `${text} ${at}` })), answers: [{ go: "on", words: text, heard: true }] as Visit["answers"] }, title: "" }));
    expect(html.match(/<div class="wrote"><p><b class="level">P2<\/b> <strong>Title<\/strong><\/p><ul><li><p>one \d<\/p><\/li><\/ul><\/div>/g)).toHaveLength(2);
    expect(html).toContain(`<blockquote><strong>You</strong> ${text}</blockquote>`);
    const miss = { id: "1", run: "r", project: "shop", task: "Totals", title: "Problem", level: "P2", by: "", link: "", at: "2026-12-28T16:15:33.000Z", why: "**Nobody** looked", agents: [{ id: "x", name: "QA", why: "saw `a.ts` only" }], learned: [] } as Miss;
    expect(renderToStaticMarkup(createElement(Through, { miss, look: () => undefined }))).toMatch(/<p><strong>Nobody<\/strong> looked<\/p>.*<strong>QA<\/strong> saw <code>a\.ts<\/code> only/);
    const asks = visit("plan", "waiting", [["designer", ""]]); asks.agents[0].why = "asked to go on without it: **No** `opus` here";
    expect(renderToStaticMarkup(createElement(Said, { flow, visit: asks, title: "" }))).toContain("<p>The reason given: <strong>No</strong> <code>opus</code> here</p>");
  });
  it("keeps a text in sight when it is closed from its name, stuck at the top, and moves nothing in other cases", () => {
    const moved: unknown[] = [], name = partsOf(() => Said({ flow, visit: { ...again[2], agents: again[2].agents.map((agent) => ({ ...agent, text: "Words" })) }, title: "" })).find(({ type }) => type === "summary")!;
    const click = (open: boolean, top: number, nameTop: number) => name.props.onClick({ currentTarget: { getBoundingClientRect: () => ({ top: nameTop }), parentElement: { open, getBoundingClientRect: () => ({ top }), scrollIntoView: (how: unknown) => moved.push(how) } } });
    click(true, 300, 301); click(true, 57, 58); click(false, 300, 301); click(false, -40, -39); expect(moved).toEqual([]);
    // Under the bar, far above, and on a phone, where the bar goes away.
    click(true, 30, 57); click(true, -900, 57); click(true, -5, 0); expect(moved).toEqual(Array(3).fill({ block: "start" }));
  });
  it("writes a time in few words", () => {
    expect([4_000, 59_900, 60_000, 3_600_000, 5_400_000, 200_000_000].map(long)).toEqual(["4 s", "1 min", "1 min", "1 h", "1 h 30 min", "2 days"]);
  });
});

describe("an agent that nobody saw run", () => {
  const hidden = (visit: Visit, ids: string[], why?: string): Visit => ({ ...visit, agents: visit.agents.map((agent) => (ids.includes(agent.id) ? { ...agent, seen: false, ...(why ? { why } : {}) } : agent)) });
  const inList = (item: object, top = false) => renderToStaticMarkup(createElement(Row, { item: { id: "t", project: "p", title: "Totals", type: "", status: "finished", started: "2026-12-28T16:15:33.000Z", finished: null, marks: ["passed", "passed"], ...item } as PastTask, home: "Shop", web: false, top, at: Date.now(), chosen: false, misses: [], toDecide: 0, onOpen: nothing })), row = (more: object) => inList(more);
  it("takes from the list the word that says all is well, and adds none", () => {
    expect(row({})).toContain("straight through"); expect(row({ unseen: 0 })).toContain("straight through"); expect(row({ unseen: 3 })).not.toMatch(/straight through|proof|not seen/);
  });
  it("is in the list of what runs now too, with what the person let the main agent do", () => {
    const runs = (more: object) => inList({ status: "open", now: { step: "Build", number: 3, of: 6, who: ["the main agent in place of Developer"], news: new Date().toISOString(), place: "here" }, ...more }, true);
    expect(runs({ unseen: 2 })).toMatch(/Working.*<b>Build<\/b>, with the main agent in place of Developer<.*last news now/); expect(runs({ unseen: 2 })).not.toContain("proof");
    expect(runs({ without: true })).toContain("an agent was left out"); expect(runs({ mixed: true })).toContain("the main agent may have done a part");
    expect(runs({ byMain: 1 })).toContain("the main agent did the work of an agent<"); expect(runs({ byMain: 2 })).toContain("the main agent did the work of 2 agents<"); expect(row({ byMain: 1 })).not.toContain("straight through");
    // The question about an agent names only that one.
    const asks = (about: string) => runs({ status: "waiting", now: { step: "Plan", number: 2, of: 6, who: [], about, news: new Date().toISOString(), place: "here" } });
    expect(asks("Designer")).toContain("<b>Plan</b>. Go on without Designer?<"); expect(asks("")).toContain("<b>Plan</b>. Go on without an agent?<"); expect(runs({})).not.toContain("Go on without");
    expect(runs({})).not.toMatch(/proof|left out|the main agent (did|may)/);
  });
  it("has an icon with a reason that is true of it, and of the whole task", () => {
    const of = (visits: Visit[], id: string, bare = false) => { const all = visits.flatMap(({ agents }) => agents.filter((agent) => agent.id === id && agent.verdict)); const { kind, verdict, why } = proofOf(flow, visits, all, bare); return [kind, verdict, why]; };
    const end = "Only the main agent says how it ended.";
    expect(of(again, "p1-hunter")).toEqual(["seen", "approve", "Toscanini saw P1 Hunter run twice."]);
    const none = [hidden(again[1], ["developer"]), hidden(again[2], ["code-review", "p1-hunter"])];
    expect(of(none, "developer")).toEqual(["told", "approve", "Only the main agent says so. Toscanini's hooks did not reach Developer."]); expect(of(none, "p1-hunter").slice(0, 2)).toEqual(["told", "reject"]);
    // One that runs now has no verdict, so Toscanini did not see it either.
    expect(of([...none, visit("qa", "open", [["qa", ""]])], "developer")[0]).toBe("told");
    expect(of([again[0], hidden(again[1], ["developer"])], "developer")).toEqual(["missed", "approve", `Toscanini saw other agents of this task run, but not Developer. ${end}`]);
    // The same agent was seen another time: one icon of its own card, and one for all its times.
    const mixed = [again[1], hidden(again[3], ["developer"])];
    expect(proofOf(flow, mixed, mixed[1].agents).why).toBe(`Toscanini saw Developer run once in this task, but not this time. ${end}`); expect(proofOf(flow, mixed, mixed[0].agents)).toMatchObject({ kind: "seen", why: "Toscanini saw Developer run." });
    expect(of(mixed, "developer")).toEqual(["missed", "approve", "Toscanini saw Developer run once in this task, but not every time. Only the main agent says how it ended the other times."]);
    // What the main agent did is not one that was missed. Without the texts nobody can tell the two apart.
    expect(of([again[0], hidden(again[1], ["developer"], "written by the main agent, as the person decided")], "developer")).toEqual(["told", "approve", "The main agent did the work of Developer, so only the main agent says how it ended."]);
    expect(of([hidden(again[1], ["developer"])], "developer", true)[2]).toMatch(/Developer\. It can also be work that you let the main agent do\.$/);
  });
  it("is a button on the card beside the one of its step, and its click is not of the step", () => {
    const visits = [again[0], hidden(again[2], ["p1-hunter"])], html = renderToStaticMarkup(createElement(Card, { flow, visits, at: 1, finished: false, shown: 1, picked: 1, onOver: nothing, onPick: nothing }));
    const reason = "Toscanini saw other agents of this task run, but not P1 Hunter. Only the main agent says how it ended.";
    expect(html).toContain(`aria-label="Rejected. ${reason}"`); expect(html).toMatch(/popover="auto" aria-hidden="true"><strong>Rejected\.<\/strong> Toscanini saw/); expect(html.match(/class="verdict good"/g)).toHaveLength(1);
    expect(html).not.toMatch(/<button(?:(?!<\/button>).)*<button/);
    const stopped: string[] = [], tip = partsOf(() => Tip({ label: "a", tip: "b", children: "c" }))[0].props; tip.onClick({ stopPropagation: () => stopped.push("click") }); tip.onMouseMove({ stopPropagation: () => stopped.push("move") }); expect(stopped).toEqual(["click", "move"]);
    // The drawing has the same icon, and never the color of what was seen.
    expect(ranIn(flow, [again[0], hidden(again[1], ["developer"])], null, true).agents.developer).toMatchObject({ text: "approved", tone: "", proof: { kind: "missed" } });
    expect(draw([again[0], hidden(again[1], ["developer"])], null).match(/class="told"/g)).toHaveLength(1); expect(draw(again, null)).not.toContain('class="told'); expect(draw(again, null)).toContain('aria-label="Approved. Toscanini saw P1 Hunter run twice."');
    // The Tab key stops at the icons of the chosen step only.
    const stops = (picked: number) => renderToStaticMarkup(createElement(Card, { flow, visits, at: 1, finished: false, shown: 1, picked, onOver: nothing, onPick: nothing })).match(/tabindex="-1"/g)?.length; expect([stops(1), stops(0)]).toEqual([undefined, 2]);
  });
  it("has a shape, a sign and a color for each way a verdict is known", () => {
    const drawn = (kind: "seen" | "told" | "missed", verdict: "approve" | "reject", below?: boolean) => {
      const html = renderToStaticMarkup(createElement(Mark, { proof: { kind, verdict, below, why: "Because." } })), has = (name: "check" | "close") => html.includes(renderToStaticMarkup(createElement(Icon, { name })).match(/<path[^>]*>/)![0]), label = html.match(/aria-label="([^"]*)"/)![1];
      // Who sees the box reads the same as who hears the button.
      expect(html.match(/popover="auto"[^>]*>(.*?)<\/span>/)![1].replace(/<\/?strong>/g, ""), `the box of ${kind} ${verdict}`).toBe(label);
      return [html.match(/class="(verdict \w+|told[^"]*)"/)![1], html.includes('class="ring"') ? "ring" : html.includes('fill="#f2b705"') ? "triangle" : "", [has("check") && "check", has("close") && "cross"].filter(Boolean).join(), label];
    };
    expect([drawn("seen", "approve"), drawn("seen", "reject"), drawn("seen", "reject", true)]).toEqual([["verdict good", "", "check", "Approved. Because."], ["verdict bad", "", "cross", "Rejected. Because."], ["verdict low", "", "cross", "Rejected, went on. Because."]]);
    for (const [kind, shape] of [["told", "ring"], ["missed", "triangle"]] as const) expect([drawn(kind, "approve"), drawn(kind, "reject"), drawn(kind, "reject", true)]).toEqual([["told", shape, "check", "Approved. Because."], ["told no", shape, "cross", "Rejected. Because."], ["told", shape, "cross", "Rejected, went on. Because."]]);
    const rule = (name: string) => styles.split("}").find((one) => one.trim().split("\n").at(-1)!.trim().startsWith(`${name} {`));
    expect(rule(".ring")).toMatch(/dashed #a87400.*background: #ffdf6b/); expect(rule(".no .ring")).toContain("border-color: #b0330a"); expect([rule(".tip > .told"), rule(".tip > .told.no")].map((one) => one?.match(/ color: (#\w+)/)?.[1])).toEqual(["#6b4700", "#b0330a"]);
  });
  it("opens its reason with the mouse, the keyboard and a tap, where there is room, and closes it", () => {
    const parts = partsOf(() => Tip({ label: "a", tip: "b", children: "c" })), [around, button, box] = parts.map(({ props }) => props), now: { open?: boolean; style: Record<string, string> } = { style: {} };
    vi.stubGlobal("document", { body: { getBoundingClientRect: () => ({ width: 1000 }), offsetWidth: 1000 }, documentElement: { clientWidth: 1000, clientHeight: 800 } }); vi.stubGlobal("scrollX", 0); vi.stubGlobal("scrollY", 1000);
    const follow = new Set<() => void>(); vi.stubGlobal("addEventListener", (_: string, run: () => void) => follow.add(run)); vi.stubGlobal("removeEventListener", (_: string, run: () => void) => follow.delete(run));
    box.ref.current = { togglePopover: (open: boolean) => { now.open = open; }, offsetWidth: 250, offsetHeight: 80, style: now.style };
    const at = (left: number, top: number) => ({ currentTarget: { getBoundingClientRect: () => ({ left, right: left + 16, top, bottom: top + 16 }) } });
    for (const show of ["onMouseEnter", "onFocus", "onClick"]) for (const hide of [button.onBlur, around.onMouseLeave, box.onClick]) { button[show](at(100, 400)); expect([show, now.open]).toEqual([show, true]); hide(); expect(now.open).toBe(false); }
    const placed = (left: number, top: number, wide = 1000) => { (document.documentElement as { clientWidth: number }).clientWidth = wide; button.onFocus(at(left, top)); return [now.style.left, now.style.top]; };
    // On the right, on the left, and never out of the window. Then under it and over it, where no side has the room.
    expect([placed(100, 400), placed(900, 400), placed(100, 0), placed(100, 790)]).toEqual([["124px", "1368px"], ["642px", "1368px"], ["124px", "1012px"], ["124px", "1708px"]]);
    expect([placed(180, 400, 390), placed(180, 750, 390), placed(20, 400, 270)]).toEqual([["63px", "1424px"], ["63px", "1662px"], ["12px", "1424px"]]);
    // A panel that scrolls takes the icon away, and the box goes with it. A page that scrolls takes both, and one that closed hears no more.
    follow.clear(); let top = 400; now.open = true; Object.assign(box.ref.current, { matches: () => now.open }); button.onFocus({ currentTarget: { getBoundingClientRect: () => ({ left: 100, right: 116, top, bottom: top + 16 }) } });
    const scroll = () => { for (const run of [...follow]) run(); return now.style.translate; }; top = 340; expect(scroll()).toBe("0px -60px"); top = 300; vi.stubGlobal("scrollY", 1040); expect(scroll()).toBe("0px -60px");
    now.open = false; scroll(); expect(follow.size).toBe(0);
    vi.unstubAllGlobals(); vi.stubGlobal("matchMedia", () => ({ matches: false })); vi.stubGlobal("localStorage", storage); vi.stubGlobal("history", { state: null });
  });
  it("lights the step of the line that has the keyboard, and not of an icon in its card", () => {
    const lit: unknown[] = [], parts = partsOf(() => Card({ flow, visits: again, at: 1, finished: true, shown: 0, picked: 0, onOver: (at) => lit.push(at), onPick: nothing })), line = parts.find(({ type }) => type === "button")!.props;
    line.onFocus(); line.onBlur(); expect(lit).toEqual([1, null]); expect(parts[0].props.onFocus).toBeUndefined();
  });
  it("is not hidden by what was seen: in the drawing, in the words, and beside a problem it missed", () => {
    const agents = ranIn(flow, [hidden(again[1], ["developer"]), again[3]], null, true, ["developer"]).agents; expect(agents.developer).toMatchObject({ text: "missed it", proof: { kind: "missed" } });
    expect(ranIn(flow, [hidden(again[1], ["developer"]), again[3]], null, true).agents.developer).toMatchObject({ text: "approved ×2", tone: "", proof: { kind: "missed" } });
    const said = (seen: boolean) => renderToStaticMarkup(createElement(Said, { flow, visit: { ...again[1], agents: [{ ...again[1].agents[0], seen, text: "Done" }] }, title: "" })).match(/class="([^"]*)">approved</)![1];
    expect([said(true), said(false)]).toEqual(["sub good", "quiet"]);
  });
  it("says everywhere that it can be work of the main agent, where the texts did not go", () => {
    kept.set("toscanini.history.flow", "open");
    const page = (phone: boolean, bare = true) => { screen.phone = phone; try { return renderToStaticMarkup(createElement(Opened, { detail: { ...task, bare, flow, visits: [hidden(again[1], ["developer"])], notes: [], reason: "", links: [] } as unknown as PastTaskDetail, state: { projects: [], flows: [] }, misses: [], live: false })); } finally { screen.phone = false; } };
    const icons = (html: string) => [html.match(/aria-label="Approved\. /g)?.length, html.match(/aria-label="[^"]*It can also be work that you let the main agent do\."/g)?.length];
    // On the card, in the drawing, which a phone does not have, and in who ran.
    expect([icons(page(false)), icons(page(true)), icons(page(false, false))]).toEqual([[3, 3], [2, 2], [3, undefined]]);
    expect(page(false)).toMatch(/class="drawing over" role="group"/); kept.clear();
  });
  it("answers on the corner of its agent in the drawing, where nothing else does", () => {
    const html = draw([hidden(again[1], ["developer"])], null), px = (text: string, name: string) => Number(text.match(new RegExp(`(?:^|;)${name}:(-?[\\d.]+)px`))?.[1]);
    const [stage, doubts] = [...html.matchAll(/<div class="stage[^>]*>/g)].map(([tag]) => tag), mark = html.match(/class="stage proofs".*?<span style="([^"]*)"/)![1], spot = [...html.matchAll(/class="spot" style="([^"]*)">.*?<strong>([^<]*)/g)].find(([, , name]) => name === "Developer")![1];
    expect([stage, doubts].map((tag) => tag.includes("inert"))).toEqual([true, false]);
    expect([px(stage.match(/style="([^"]*)/)![1], "width") - px(mark, "right"), px(mark, "top")]).toEqual([px(spot, "left") + px(spot, "width") + 6, px(spot, "top") - 8]);
    expect(styles).toMatch(/\.proofs \{ position: absolute; inset: 0; pointer-events: none; \}/); expect(styles).toMatch(/\.proofs > span \{[^}]*pointer-events: auto/);
  });
  it("says at the top what the main agent did in its place, and nothing of who was not seen", () => {
    const mine = "written by the main agent, as the person decided";
    expect(byMainAgent(flow, again)).toBe(""); expect(byMainAgent(flow, [hidden(again[1], ["developer"])])).toBe("");
    expect(byMainAgent(flow, [hidden(again[0], ["spec"]), hidden(again[1], ["developer"], mine)])).toBe("The main agent did the work of Developer, as you decided.");
  });
  it("is told in who ran", () => {
    const of = (visits: Visit[], id = "developer") => whatRan(whoRan(flow, visits, "finished").find((agent) => agent.id === id)!);
    expect(of(again)).toBe("ran twice"); expect(of([hidden(again[1], ["developer"])])).toBe("ran once");
    expect(of([hidden(again[1], ["developer"]), again[3]])).toBe("ran twice"); expect(of([hidden(again[2], ["p1-hunter"])], "p1-hunter")).toBe("ran once, rejected once");
    const mine = "written by the main agent, as the person decided";
    expect(of([hidden(again[1], ["developer"], mine)])).toBe("did not run"); expect(of([hidden(again[1], ["developer"], mine), again[3]])).toBe("ran once, and the main agent did its work once");
    expect(of([hidden(again[1], ["developer"], mine), hidden(again[3], ["developer"])])).toBe("ran once, and the main agent did its work once");
    // Its work was rejected by the main agent, and not by the agent.
    expect(of([hidden(visit("build", "waiting", [["developer", "reject"]], { question: "rejected" }), ["developer"], mine)])).toBe("did not run");
  });
  const mine = "written by the main agent, as the person decided", task = { id: "t", project: "p", title: "Totals", type: "Bug fix", status: "finished" as const, started: "2026-12-28T16:15:33.000Z", finished: "2026-12-28T17:15:33.000Z", marks: [] };
  it("is on the page: in the list, at the top of the task, in who ran and in Eval", () => {
    expect(inList({ marks: ["passed"], unseen: 2 })).toMatch(/Totals.*Shop/);
    const top = (visits: Visit[]) => renderToStaticMarkup(createElement(Facts, { detail: { ...task, flow, visits, notes: [], reason: "", links: [] }, visits, where: "Shop", misses: [], flows: [] }));
    expect(top([hidden(again[1], ["developer"])])).not.toMatch(/by-main|proof/); expect(top([hidden(again[1], ["developer"], mine)])).toMatch(/Totals.*Shop.*class="came-back by-main">The main agent did the work of Developer, as you decided\.</);
    const who = (visits: Visit[]) => renderToStaticMarkup(createElement(Who, { all: whoRan(flow, visits, "finished"), missed: [] })), count = flow.steps.flatMap(({ agents }) => agents).length;
    expect(who([again[0], hidden(again[1], ["developer"])])).toMatch(new RegExp(`2 of ${count} agents.*aria-label="Approved\\. Toscanini saw other agents.*ran once<`)); expect(who([again[0], hidden(again[1], ["developer"], mine)])).toMatch(new RegExp(`1 of ${count} agents.*did not run`));
    // The ones that Toscanini saw have their icon there too: green, red, and grey for a rejection that went on.
    const went = structuredClone(again[2]); went.agents[1].below = true;
    const icons = (visits: Visit[]) => [...who(visits).matchAll(/aria-label="([^"]*)"[^>]*><span class="verdict (\w+)"/g)].map(([, label, tone]) => [tone, label]);
    expect([icons(again.slice(1, 3)), icons([went])]).toEqual([[["good", "Approved. Toscanini saw Developer run."], ["good", "Approved. Toscanini saw Code review run."], ["bad", "Rejected. Toscanini saw P1 Hunter run."]], [["good", "Approved. Toscanini saw Code review run."], ["low", "Rejected, went on. Toscanini saw P1 Hunter run. What it found does not send the task back."]]]);
    const over = (unseen?: number) => renderToStaticMarkup(createElement(ByAgent, { agents: [{ name: "Developer", face: "plain", color: "", ran: 5, unseen, rejected: 0, missed: 0, took: 0, tokens: 0, counted: 0 }] }));
    expect(over(3)).toMatch(/<td>5<small>.*aria-label="3 not seen\. Toscanini did not see 3 runs of Developer\. Only the main agent says how they ended\.".*>3 not seen<\/button>/); expect(over(1)).toContain("did not see 1 run of Developer. Only the main agent says how it ended."); for (const none of [0, undefined]) expect(over(none)).toContain("<td>5</td>");
  });
  it("says that a verdict no hook saw is only what the main agent says", () => {
    const passed = hidden(again[4], ["code-review"]);
    expect(outcome(flow, passed, undefined, true)).toBe("The main agent says that Review approved it, and the task finished");
    expect(outcome(flow, hidden(again[2], ["p1-hunter"]), again[3], true)).toBe("The main agent says that P1 Hunter sent it back to Build");
    expect(outcome(flow, hidden(again[2], ["code-review"]), again[3], true), "who rejected was seen").toBe("P1 Hunter sent it back to Build");
    expect(outcome(flow, hidden(visit("review", "waiting", [["p1-hunter", "reject"]], { question: "rejected" }), ["p1-hunter"]), undefined, false)).toBe("The main agent says that P1 Hunter rejected it, and it waits for you");
    expect(outcome(flow, hidden(visit("review", "passed", [["code-review", "reject"]]), ["code-review"]), again[0], false)).toBe("The main agent says that Code review rejected it without stopping it, and it went on to Spec");
    expect(outcome(flow, hidden(again[1], ["developer"], mine), again[2], true)).toBe("The main agent did the work of Developer, and it went on to Review");
    const apple = structuredClone(flow); findAgent(apple, "code-review")!.name = "iOS review"; expect(outcome(apple, visit("review", "back", [["code-review", "reject"]], { to: "build" }), undefined, true)).toBe("iOS review sent it back to Build");
  });
  it("tells in the title only what is true of all, or of who it names", () => {
    const two = visit("build", "passed", [["developer", "approve"], ["code-review", "approve"]]);
    expect(outcome(flow, hidden(two, ["developer"], mine), undefined, true), "the main agent did one of two").toBe("Build approved it, and the task finished");
    expect(outcome(flow, visit("review", "passed", [], { waited: 1, out: [{ id: "code-review", why: "left out by the person" }, { id: "p1-hunter", why: "off for Bug fix" }] }), undefined, true)).toBe("You left out Code review, and the task finished");
    expect(outcome(flow, hidden(visit("review", "passed", [["code-review", "reject"], ["p1-hunter", "approve"]]), ["p1-hunter"]), undefined, true), "who rejected was seen").toBe("Code review rejected it without stopping it, and the task finished");
    expect(outcome(flow, hidden(visit("build", "back", [["developer", "approve"]], { to: "build", checked: true }), ["developer"]), again[1], true)).toBe("The check after Build failed and sent it back to Build");
  });
  it("says beside an agent that runs that it is working", () => {
    const now = visit("review", "open", [["code-review", ""], ["p1-hunter", ""]]); now.agents[0].verdict = "working";
    const html = renderToStaticMarkup(createElement(Card, { flow, visits: [now], at: 0, finished: false, shown: 0, picked: 0, onOver: nothing, onPick: nothing }));
    expect(html).toMatch(/>Code review<\/span><span class="quiet">working</); expect(html.match(/>working</g)).toHaveLength(1);
  });
  it("is told where the person left it out: in the title, on the card and in who ran, all as said to the person", () => {
    const by = "left out by the person", says = "as the main agent says that the person decided", of = (...why: string[]) => visit("review", "passed", [], { waited: 1, out: ["code-review", "p1-hunter"].slice(0, why.length).map((id, at) => ({ id, why: why[at] })) });
    expect(outcome(flow, of(by, by), undefined, true)).toBe("You left out Code review and P1 Hunter, and the task finished");
    expect(outcome(flow, of(by, says), again[0], true)).toBe("The main agent says that you left out Code review and P1 Hunter, and it went on to Spec");
    const card = (visit: Visit) => renderToStaticMarkup(createElement(Card, { flow, visits: [visit], at: 0, finished: true, shown: 0, picked: 0, onOver: nothing, onPick: nothing }));
    expect(card(of(by, says)).match(/>left out</g)).toHaveLength(2); expect(card(of(by))).toMatch(/title="Code review">Code review<.*>left out</); expect(card(of(by))).not.toContain("nobody worked");
    expect(card(of(""))).toMatch(/>nobody worked</); expect(card(visit("review", "passed", [["code-review", "approve"]], { out: [{ id: "p1-hunter", why: "off for Bug fix" }] }))).not.toMatch(/left out|nobody worked/); expect(card(visit("review", "waiting", [], { question: "approval" }))).not.toContain("nobody worked");
    expect([of(), of(by), of(by, by), of("")].map(heightOf)).toEqual([38, 62, 86, 62]);
    const who = (why: string) => whoRan(flow, [of(why)], "finished").find(({ id }) => id === "code-review")!.why, said = (visit: Visit) => renderToStaticMarkup(createElement(Said, { flow, visit, title: "" }));
    expect([who(by), who(says), who("off for Bug fix")]).toEqual(["left out, as you decided", "left out, as the main agent says that you decided", "off for Bug fix"]); expect(said(of(by))).toContain("Stayed out: Code review (left out, as you decided).");
    // Without the texts nobody knows why it stayed out, and it is not to come either.
    expect(whoRan(flow, [visit("review", "waiting", [], { question: "approval", out: [{ id: "code-review", why: "" }] })], "waiting").filter(({ id }) => ["code-review", "qa"].includes(id)).map(({ why }) => why)).toEqual(["stayed out", "not yet"]); expect(whoRan(flow, [{ ...of(by), state: "waiting" }], "waiting").find(({ id }) => id === "code-review")!.why).toBe("left out, as you decided"); expect(who("")).toBe("did not run");
    const joined = (why: string) => { const one = hidden(again[1], ["developer"], why); expect(said(one)).toContain(`Joined: Developer (${whoRan(flow, [one], "finished").find(({ id }) => id === "developer")!.joined}).`); return said(one).match(/Joined: Developer \((.*)\)\./)?.[1]; };
    expect([mine, "written by the main agent, which says that the person decided it", "the person let the main agent do its work too, for php: a.php", "the main agent says that the person let it do this work too", "Spec Kit said yes: the person let the main agent do its work too"].map(joined)).toEqual(
      ["written by the main agent, as you decided", "written by the main agent, which says that you decided it", "you let the main agent do its work too, for php: a.php", "the main agent says that you let it do this work too", "Spec Kit said yes: the person let the main agent do its work too"]);
  });
  it("is told as the work of the main agent while that one does it, in the drawing, on the card and in who ran", () => {
    const doing = (why: string, state: Visit["state"] = "open") => { const one = visit("build", state, [["developer", ""]]); one.agents[0].why = why; return one; }, now = doing("the main agent does its work, as the person decided");
    const who = (visit: Visit, status: PastTask["status"] = "open") => whoRan(flow, [visit], status).find(({ id }) => id === "developer")!.why;
    const card = (visit: Visit) => renderToStaticMarkup(createElement(Card, { flow, visits: [visit], at: 0, finished: false, shown: 0, picked: 0, onOver: nothing, onPick: nothing }));
    expect(ranIn(flow, [now], 0, false).agents.developer).toMatchObject({ text: "main agent", tone: "" }); expect(card(now)).toMatch(/Developer<\/span><span class="quiet">main agent</);
    expect(who(now)).toBe("the main agent does its work, as you decided"); expect(who(doing("the main agent does its work, as the main agent says that the person decided"))).toBe("the main agent does its work, as the main agent says that you decided");
    expect(who(doing("always"))).toBe("not yet"); expect(who(now, "cancelled")).toBe("did not run"); expect(who(visit("build", "cancelled", [["developer", ""]]), "cancelled")).toBe("did not run");
    expect(card(hidden(again[1], ["developer"], mine))).toMatch(/Developer<\/span><span class="quiet">main agent<\/span>.*aria-label="Approved\. The main agent did the work of Developer, so/); expect(card(hidden(again[1], ["developer"], mine))).not.toContain("verdict good"); expect(card(again[1])).not.toContain("main agent");
    const works = structuredClone(doing("always")); works.agents[0].verdict = "working"; expect(who(works)).toBe("working");
  });
  it("is named in the question about it, with the reason, in the title, the drawing and who ran", () => {
    const asks = visit("plan", "waiting", [["architect", ""], ["designer", ""]]); asks.agents[0].verdict = "working"; asks.agents[0].why = "always"; asks.agents[1].why = "asked to go on without it: Its model is not available";
    const title = outcome(flow, asks, undefined, false), said = renderToStaticMarkup(createElement(Said, { flow, visit: asks, title }));
    expect(title).toBe("Plan waits for you to say if it goes on without Designer"); expect(said).toContain("<p>The reason given: Its model is not available</p>"); expect(said).toContain("Joined: Architect (always)."); expect(said).not.toContain("asked to go on");
    expect(ranIn(flow, [asks], 0, false).agents.designer.text).toBe("waits for you"); expect(whoRan(flow, [asks], "waiting").filter(({ id }) => ["architect", "designer"].includes(id)).map(({ why }) => why)).toEqual(["working", "waits for you"]);
  });
  it("shows on the card that it waits for the person, with the room for it", () => {
    const asks = visit("review", "waiting", [["code-review", ""]], { waited: 60_000 }), on = visit("review", "open", [["code-review", ""]]);
    const card = (visit: Visit) => renderToStaticMarkup(createElement(Card, { flow, visits: [visit], at: 0, finished: false, shown: 0, picked: 0, onOver: nothing, onPick: nothing }));
    expect(card(asks)).toContain("waits for you, 1 min"); expect(card(on)).not.toContain("waits for you"); expect(card({ ...asks, answers: [{ words: "Fine", go: "on", heard: true }] }), "also after another answer in the same step").toContain("waits for you, 1 min"); expect(heightOf(asks) - heightOf(on)).toBe(24);
  });
  it("is never blamed for what the main agent said in its place", () => {
    const rejects = (state: Visit["state"], more: object, who = "written by the main agent, as the person decided") => hidden(visit("build", state, [["developer", "reject"]], more), ["developer"], who), ME = "The main agent, who did the work of Developer,";
    expect(outcome(flow, rejects("waiting", { question: "rejected" }), undefined, false)).toBe(`${ME} rejected it, and it waits for you`);
    expect(outcome(flow, rejects("back", { to: "plan" }), undefined, false)).toBe(`${ME} sent it back to Plan`);
    expect(outcome(flow, rejects("passed", {}, "written by the main agent, which says that the person decided it"), undefined, true)).toBe(`${ME} rejected it without stopping it, and the task finished`);
    const said = (visit: Visit) => renderToStaticMarkup(createElement(Said, { flow, visit, title: "" })), words = (visit: Visit) => ({ ...visit, agents: visit.agents.map((agent) => ({ ...agent, text: "Stuck" })) });
    expect(said(words(rejects("back", {})))).toContain("rejected by the main agent<"); expect(said(words(visit("build", "back", [["developer", "reject"]])))).toContain(">rejected<");
    const drawn = (...visits: Visit[]) => ranIn(flow, visits, null, true).agents.developer.text;
    expect([drawn(rejects("back", {})), drawn(rejects("back", {}), again[3]), drawn(again[3])]).toEqual(["main agent ✗", "approved", "approved"]);
    expect(renderToStaticMarkup(createElement(Card, { flow, visits: [rejects("back", { to: "plan" })], at: 0, finished: false, shown: 0, picked: 0, onOver: nothing, onPick: nothing }))).toContain('title="The main agent did the work of Developer"');
    // What Toscanini did not hear from the person is told as what it is.
    expect(byMainAgent(flow, [again[0], rejects("passed", {}, "written by the main agent, which says that the person decided it")])).toBe("The main agent did the work of Developer. It says that you decided this, and Toscanini did not see your answer.");
  });
  it("draws only what the agent itself said as its own, and keeps its rejection in sight", () => {
    const own = (verdict: "approve" | "reject") => visit("build", "passed", [["developer", verdict]]), main = (verdict: "approve" | "reject") => hidden(own(verdict), ["developer"], mine), drawn = (...visits: Visit[]) => ranIn(flow, visits, null, true).agents.developer;
    expect(drawn(main("approve"), again[2], own("approve"))).toMatchObject({ text: "approved", tone: "good" });
    expect(drawn(own("reject"), main("approve"))).toMatchObject({ text: "✗ main agent ✓", tone: "", proof: { kind: "told" } });
    expect(drawn(own("reject"), main("approve"), own("approve")).text).toBe("✗ ✓ approved"); expect(drawn(own("approve"), own("approve"), main("reject"))).toMatchObject({ text: "✓ ✓ main agent ✗", tone: "bad" });
    expect(drawn(main("approve"), main("approve")).text).toBe("main agent ✓"); expect(drawn(main("reject"), visit("build", "open", [["developer", ""]])).text).toBe("not started");
  });
  it("says that part can be of the main agent, where the agent itself ran too", () => {
    const too = "the person let the main agent do its work too", mixed = (why: string) => ({ ...again[1], agents: again[1].agents.map((agent) => ({ ...agent, why })) }), PART = "so part of it can be its own.";
    expect(row({ mixed: true })).toContain("the main agent may have done a part"); expect(row({ mixed: true })).not.toContain("straight through");
    const top = (visits: Visit[]) => renderToStaticMarkup(createElement(Facts, { detail: { ...task, flow, visits, notes: [], reason: "", links: [] }, visits, where: "Shop", misses: [], flows: [] }));
    expect(top([again[0], mixed(`${too}, for php: a.php`)])).toContain(`class="came-back by-main">You let the main agent do the work of Developer too, ${PART}<`);
    expect(byMainAgent(flow, [again[0], mixed("the main agent says that the person let it do this work too")])).toBe(`The main agent says that you let it do the work of Developer too, ${PART}`);
    expect(byMainAgent(flow, [hidden(again[0], ["spec"]), mixed(too)])).toBe(`You let the main agent do the work of Developer too, ${PART}`);
    // It did the work in one round, so that is already said.
    expect(byMainAgent(flow, [hidden(again[1], ["developer"], mine), mixed(too)])).toBe("The main agent did the work of Developer, as you decided.");
  });
  it("is told in the list also when the person left it out", () => {
    expect(row({ without: true })).toContain("an agent was left out"); expect(row({ without: true })).not.toContain("straight through"); expect(row({ without: false })).toContain("straight through");
  });
  it("waits for the person, and no answer about it reads as an approval", () => {
    expect(outcome(flow, visit("review", "waiting", [["code-review", ""]]), undefined, false)).toBe("Review waits for you to say if it goes on without an agent");
    expect(outcome(flow, visit("review", "passed", [], { waited: 60_000 }), undefined, true)).toBe("Nobody worked in Review, and the task finished");
  });
});

describe("whether the texts go", () => {
  const sync = { on: true, email: "me@example.com", changed: 0, problem: "", retry: false, texts: false, told: false }, here = { web: false, sync }, web = { web: true, sync: { on: true, email: "me@example.com", changed: 0, problem: "", retry: false } };
  const projects = [{ id: "shop", name: "Shop" }, { id: "bank", name: "Bank" }, { id: "farm", name: "Farm" }] as Project[], choice = (more: object, project = "", at: typeof here | typeof web = here, shared = 0) => { const html = renderToStaticMarkup(createElement(Texts, { state: { ...at, sync: { ...at.sync, ...more }, projects }, project, shared, done: async () => {} })); return { html, says: html.match(/<summary>([^<]*)/)?.[1], on: html.match(/<input[^>]*>/)?.[0].includes("checked"), label: html.match(/<input[^>]*>([^<]*)/)?.[1] }; };
  const notice = (state: typeof here | typeof web) => renderToStaticMarkup(createElement(TextsNotice, { state, choose: nothing })), texts = (state: typeof here | typeof web, shared = 0) => renderToStaticMarkup(createElement(Texts, { state: { ...state, projects }, project: "", shared, done: async () => {} }));
  it("asks once, only on a computer that is connected", () => {
    expect(notice(here)).toContain("Keep the texts here"); expect(notice(here)).toContain("a name cannot be recognized"); expect(notice(here)).toContain("Titles, links and what you");
    for (const state of [web, { ...here, sync: { ...sync, told: true } }, { ...here, sync: { ...sync, on: false } }]) expect(notice(state)).toBe("");
  });
  it("is turned on or off where the tasks run, and on the web can only be taken out", () => {
    expect(texts(here)).toMatch(/type="checkbox"(?!.*checked)/); expect(texts({ ...here, sync: { ...sync, texts: true } })).toContain("checked");
    expect(texts({ ...here, sync: { ...sync, on: false } })).not.toContain("checkbox");
    // What stays without the yes, in the words of each side.
    expect(texts({ ...here, sync: { ...sync, on: false } })).toContain("Titles, links and texts stay here until you say so."); expect(texts(web)).toContain("Titles, links and texts stay there until you turn them on");
    expect(texts(web, 2)).toContain("Take the texts out of my account"); expect(texts(web)).not.toContain("button"); expect(texts(web, 2)).not.toContain("checkbox"); expect(texts(here, 2)).not.toContain("Take the texts");
  });
  it("leaves the place to the box about names, on the web when no text is there", () => {
    const at = (state: typeof here | typeof web, shared: number, nameless: number) => renderToStaticMarkup(createElement(Texts, { state: { ...state, projects }, project: "", shared, nameless, done: async () => {} }));
    expect(at(web, 0, 3)).toBe(""); expect(at(web, 0, 0)).toContain("Texts are not in your account"); expect(at(web, 2, 3)).toContain("Take the texts out of my account"); expect(at(here, 0, 3)).toContain("checkbox");
  });
  it("is for the project chosen above it, or for all", () => {
    const all = "Send titles, links and texts of all projects too", of = (more: object, project?: string) => { const { says, on, label } = choice(more, project); return [says, on, label]; };
    expect(of({ texts: true })).toEqual(["Texts go to your account", true, all]);
    expect(of({ textsOf: ["shop"] })).toEqual(["Texts of Shop go to your account", false, all]);
    expect(of({ textsOf: ["shop", "bank"] })).toEqual(["Texts of Shop and Bank go to your account", false, all]);
    expect(of({ textsOf: ["shop", "bank", "farm"] })).toEqual(["Texts of 3 projects go to your account", false, all]);
    expect(of({})).toEqual(["Texts of what runs here stay on this computer", false, all]);
    expect(of({ textsOf: ["shop"] }, "shop")).toEqual(["Texts of Shop go to your account", true, "Send titles, links and texts of Shop too"]);
    expect(of({ textsOf: ["shop"] }, "bank")).toEqual(["Texts of what runs here in Bank stay on this computer", false, "Send titles, links and texts of Bank too"]);
    expect(of({ texts: true }, "shop")).toEqual(["Texts of all projects go to your account", undefined, undefined]);
    expect(choice({ texts: true }, "shop").html).toContain("To choose one by one, turn this off in All projects first.");
    // A project that is gone has no switch, and does not get the one for all.
    for (const texts of [true, false]) expect(choice({ texts }, "gone").html).toBe("");
    expect(choice({}, "shop", web, 2).html).toMatch(/every project.*Take the texts out of my account/); expect(choice({}, "shop", web).html).toContain("for one project or for all");
    expect(notice(here)).toContain("In History you can choose only one project.");
  });
  it("sends the choice for the project it was made for, and for all only without one", async () => {
    const asked: unknown[] = []; vi.stubGlobal("fetch", async (path: string, { method, body }: { method: string; body: string }) => { asked.push([method, path, JSON.parse(body)]); return { ok: true, status: 200, headers: new Headers(), json: async () => ({}) }; });
    const click = async (project: string, on: boolean, at: typeof here | typeof web = here, more: object = {}) => {
      asked.length = 0; let done = 0; const parts = partsOf(() => Texts({ state: { ...at, sync: { ...at.sync, ...more }, projects }, project, shared: 2, done: async () => { done += 1; } }));
      if (at.web) parts.find(({ type }) => type === "button")!.props.onClick(); else parts.find(({ type }) => type === "input")!.props.onChange({ target: { checked: on } });
      await vi.waitFor(() => expect(done).toBe(1)); return asked;
    };
    try {
      expect(await click("shop", true)).toEqual([["PUT", "/api/texts", { on: true, project: "shop" }]]); expect(await click("shop", false, here, { textsOf: ["shop"] })).toEqual([["PUT", "/api/texts", { on: false, project: "shop" }]]);
      expect(await click("", true)).toEqual([["PUT", "/api/texts", { on: true }]]); expect(await click("", false, here, { texts: true })).toEqual([["PUT", "/api/texts", { on: false }]]);
      expect(await click("shop", false, web)).toEqual([["PUT", "/api/texts", { on: false }]]);
    } finally { vi.unstubAllGlobals(); vi.stubGlobal("matchMedia", () => ({ matches: false })); vi.stubGlobal("localStorage", storage); vi.stubGlobal("history", { state: null }); }
  });
  it("belongs to the project chosen in History, and starts anew with another one", () => {
    const state = { ...here, sync: { ...sync, textsOf: ["shop"] }, projects, flows: [] } as unknown as State, at = (project: string) => partsOf(() => History({ state, project, task: "", go: nothing, reload: async () => {}, decide: async () => {} })).find(({ type }) => type === Texts)!;
    expect(["shop", "bank", "all", ""].map((project) => [at(project).key, at(project).props.project])).toEqual([["shop", "shop"], ["bank", "bank"], ["all", ""], ["all", ""]]);
    // The box about names is above it, and knows the project too.
    const names = (project: string) => partsOf(() => History({ state, project, task: "", go: nothing, reload: async () => {}, decide: async () => {} })).filter(({ type }) => type === Nameless || type === Texts); expect([names("shop").map(({ type }) => type), names("shop")[0].props.where, names("all")[0].props.where]).toEqual([[Nameless, Texts], "Shop", ""]);
    expect(renderToStaticMarkup(createElement(History, { state, project: "shop", task: "", go: nothing, reload: async () => {}, decide: async () => {} }))).toContain("Send titles, links and texts of Shop too");
  });
  it("says with which account an empty history was opened", () => {
    const empty = (state: typeof here | typeof web) => renderToStaticMarkup(createElement(Empty, { state }));
    expect(empty(web)).toContain("signed in as <strong>me@example.com</strong>"); expect(empty(here)).toContain("connected as <strong>me@example.com</strong>"); expect(empty({ ...here, sync: { ...sync, on: false } })).toContain("not connected");
  });
});

describe("the list and what is chosen in it", () => {
  const state = { web: false, sync: { on: false }, projects: [], flows: [] } as unknown as State, page = (narrow: boolean, task: string) => { screen.narrow = narrow; try { return renderToStaticMarkup(createElement(History, { state, project: "", task, go: nothing, reload: async () => {}, decide: async () => {} })); } finally { screen.narrow = false; } };
  it("opens in a panel over the list where there is no room for both, and beside it where there is", () => {
    expect(page(true, "")).toMatch(/<\/aside><dialog class="side" aria-label="Task"><header>.*<\/header><div><section><\/section><\/div><\/dialog>/);
    expect(page(true, "eval")).toMatch(/<\/aside><dialog class="side" aria-label="Eval"><header>.*aria-label="Close".*<\/header><div><section><h2>Eval/);
    // Before the list arrived there is something to read, and the button to close it.
    expect(page(true, "shop.1")).toMatch(/<dialog class="side" aria-label="Task">.*aria-label="Close".*Opening…/);
    // The same place in the page, which is not a dialog there.
    for (const task of ["", "eval", "shop.1"]) expect(page(false, task)).toMatch(/<\/aside><dialog class="in-place" role="none"><header>.*<\/header><div tabindex="-1"><section>/);
    expect(styles).toMatch(/\.in-place \{ display: block; position: static;[^}]*\} \.in-place > header \{ display: none/);
  });
  const sideOf = (more: object) => partsOf(() => Side({ open: "a", beside: false, title: "a", from: "History", onClose: nothing, onUse: nothing, children: null, ...more })).map(({ props }) => props);
  it("closes by its button and by the strip beside it, and not by a press that began inside", () => {
    let closed = 0; const [dialog, , , button] = sideOf({}); dialog.ref.current = { close: () => { closed += 1; } };
    const box = { getBoundingClientRect: () => ({ left: 28 }) }, at = (target: object, clientX: number) => ({ target, currentTarget: box, clientX }), press = (from: object, to: object) => { dialog.onPointerDown(from); dialog.onClick(to); };
    press(at({}, 300), at(box, 10)); press(at(box, 300), at(box, 10)); press(at(box, 10), at(box, 300)); press(at({}, 0), at({}, 0)); expect(closed).toBe(0);
    press(at(box, 10), at(box, 10)); expect(closed).toBe(1); button.onClick(); expect(closed).toBe(2);
  });
  it("tells that it closed only when the person closed it", () => {
    let told = 0; const close = (more: object, now: object = {}) => { told = 0; sideOf({ onClose: () => { told += 1; }, ...more })[0].onClose({ currentTarget: { open: false, isConnected: true, ...now } }); return told; };
    // Back emptied it, the window turned, the next task opened in it, and another page took its place.
    expect([close({}), close({ open: "" }), close({ beside: true }), close({}, { open: true }), close({}, { isConnected: false })]).toEqual([1, 0, 0, 0, 0]);
  });
  it("gives the list its own scroll beside a task, and holds it behind the panel", () => {
    expect(styles).toMatch(/@media not all and \(max-width: 900px\) \{[^@]*\.history aside \{ position: sticky;[^}]*overflow-y: auto; overscroll-behavior: contain;[^@]*\.history aside > select \{ position: sticky/);
    expect(styles).toMatch(/\.side \{[^}]*overscroll-behavior: contain/); expect(styles).toContain("html:has(.side[open]) { overflow: hidden; }");
    // The room for the scrollbar is there before the panel opens, or the list would get narrower behind it.
    expect(styles).toContain("html:has(.side) { scrollbar-gutter: stable; }"); expect(styles).toMatch(/\.history aside \{[^}]*padding: 32px 12px calc\(60px \+ var\(--above, 0px\)\) 6px/); expect(styles).toMatch(/\(prefers-reduced-motion: no-preference\) \{ \.side \{ animation/);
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
  it("says where the reason is and how to bring it", () => {
    const back = visit("review", "back", [["p1-hunter", "reject"]], { to: "build" }), said = (bare: boolean, one = back) => renderToStaticMarkup(createElement(Said, { flow, visit: one, title: "", bare }));
    const why = "Why it was rejected is on the computer that sent this task.";
    expect(said(true)).toContain(why); expect(said(false)).not.toContain(why); expect(said(true, visit("plan", "passed", [["architect", "approve"]]))).not.toContain(why);
    const box = (where: string, rejected: boolean) => renderToStaticMarkup(createElement(Elsewhere, { where, rejected })).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/ \./g, ".").trim();
    expect(box("Shop", true)).toBe("Only numbers came here The name and the reasons are on the computer that sent this task. To see them here, on that computer: Open Studio, then History. Choose Shop. Open “Texts … stay on this computer” and turn on the switch. It ran in the cloud? First add its record on a computer: toscanini history add <folder>".replace("<folder>", "&lt;folder&gt;"));
    expect(box("", false)).toMatch(/The name and the texts are on .* Choose its project\./);
    // The keyboard can be sent to its title, and the Tab key does not stop there.
    expect(renderToStaticMarkup(createElement(Elsewhere, { where: "", rejected: true }))).toContain('<h3 tabindex="-1">Only numbers came here</h3>');
  });
  it("leads from a step that was rejected to the box that says how, with the keyboard", () => {
    const back = visit("review", "back", [["p1-hunter", "reject"]], { to: "build" }), done: unknown[] = [];
    vi.stubGlobal("innerHeight", 1000);
    const parts = partsOf(() => Opened({ detail: { id: "a", project: "shop", title: "Task", type: "", status: "finished", started, finished: started, reason: "", notes: [], links: [], flow, visits: [back], bare: true } as unknown as PastTaskDetail, state: { projects: [], flows: [] }, misses: [], live: false }));
    const facts = parts.find(({ type }) => type === Facts)!.props, said = parts.find(({ type }) => type === Said)!.props;
    facts.away.current = { getBoundingClientRect: () => ({ height: 200 }), scrollIntoView: (how: unknown) => done.push(how), querySelector: (what: string) => ({ focus: (how: unknown) => done.push([what, how]) }) };
    const button = partsOf(() => Said(said as Parameters<typeof Said>[0])).find(({ type }) => type === "button")!;
    expect(button.props.children).toBe("How to see it here"); button.props.onClick();
    expect(done).toEqual([["h3", { preventScroll: true }], { behavior: "smooth", block: "nearest" }]);
  });
  it("says once above the list how many came without a name, and how to see them", () => {
    const one = (bare: boolean, marks = ["back", "passed"]) => ({ bare, marks }) as PastTask, box = (tasks: PastTask[], where = "") => renderToStaticMarkup(createElement(Nameless, { tasks, where }));
    expect(box([])).toBe(""); expect(box([one(false)])).toBe("");
    expect(box([one(true), one(false)])).toMatch(/1 task came without its name.*The name and the reasons are on the computer that sent it\./);
    const two = box([one(true), one(false), one(true)], "Shop");
    expect(two).toMatch(/2 tasks came without their name.*on the computer that sent them\..*<details><summary>How to see them here<.*Choose <strong>Shop<\/strong>\./); expect(box([one(true)])).toContain("Choose the project.");
    // Without a rejection there is no reason to speak of, and one of a task that has its name does not count.
    expect(box([one(true, ["passed"]), one(false)])).toContain("The name and the texts are on the computer that sent it."); expect(box([one(true, ["passed"]), one(true, [])])).toContain("The names and the texts are on the computer that sent them.");
  });
  it("gives the date no weight of a name in the list, also of what runs now, and a known name always has it", () => {
    const item = { id: "t", project: "p", title: "Totals", type: "Bug fix", status: "open", started, finished: null, marks: ["open"], now: { step: "Build", number: 1, of: 2, who: [], news: new Date().toISOString(), place: "here" } } as unknown as PastTask;
    const row = (bare: boolean, top: boolean) => renderToStaticMarkup(createElement(Row, { item: { ...item, bare }, home: "Shop", web: true, top, at: Date.now(), chosen: false, misses: [], toDecide: 0, onOpen: nothing }));
    for (const top of [true, false]) { expect(row(true, top)).toContain(`<span class="no-name">Bug fix, ${when}</span>`); expect(row(true, top)).not.toContain("<strong>"); expect(row(false, top)).toContain("<strong>Totals</strong>"); }
    // Eval names the task of what got through.
    const miss = { id: "1", run: "r", project: "shop", task: "Totals", title: "Problem", level: "P2", by: "", link: "", at: started, why: "", agents: [], learned: [] } as Miss;
    expect(renderToStaticMarkup(createElement(Through, { miss, look: () => undefined, task: "#/x" }))).toContain('<a href="#/x">Totals</a>');
  });
  it("says all of it on its page: its flow, where the texts are and where the reason is", () => {
    const detail = { id: "20261228-161533-r-a5f3", project: "shop", title: "Task", type: "Bug fix", status: "finished", started, finished: started, reason: "", notes: [], links: [], flow, visits: [visit("review", "back", [["p1-hunter", "reject"]], { to: "build" })], bare: true } as unknown as PastTaskDetail;
    const page = (more: object, flows: string[]) => renderToStaticMarkup(createElement(Opened, { detail: { ...detail, ...more }, state: { projects: [{ id: "bank", name: "Bank" }, { id: "shop", name: "Shop" }], flows: flows.map((name) => ({ name })) } as unknown as State, misses: [], live: false }));
    const bare = page({}, ["Other"]), whole = page({ bare: undefined, title: "Login" }, [flow.name]);
    for (const words of [`Flow: ${flow.name}, not in your Studio`, "Choose <strong>Shop</strong>.", "Why it was rejected is on the computer that sent this task."]) { expect(bare).toContain(words); expect(whole).not.toContain(words); }
    // Where the words are comes before what the main agent did.
    const hidden = { ...detail.visits[0], agents: detail.visits[0].agents.map((agent) => ({ ...agent, seen: false, why: "written by the main agent, as the person decided" })) }; expect(page({ visits: [hidden] }, [])).toMatch(/class="facts".*Only numbers came here.*by-main/);
    expect(whole).toContain(`<span>Flow: ${flow.name}</span>`); expect(whole).toContain("Login");
    expect(bare).toContain("The name and the reasons are on the computer"); expect(page({ visits: [visit("review", "passed", [["p1-hunter", "approve"]])] }, [])).toContain("The name and the texts are on the computer");
  });
  it("names its flow, and says when Studio has none with that name", () => {
    const name = (flows: string[]) => renderToStaticMarkup(createElement(FlowName, { name: "Mine", flows: flows.map((name) => ({ name })) }));
    expect(name(["Other", "Mine"])).toBe("<span>Flow: Mine</span>"); expect(name(["Other"])).toBe('<span title="The project used this flow when the task ran">Flow: Mine, not in your Studio</span>');
  });
  it("shows of a problem only its level, who did not see it and how many lessons it left", () => {
    const miss = { id: "1", run: "r", project: "shop", task: "Task", title: "Problem", level: "P2", by: "", link: "", at: started, why: "", agents: [{ id: "dev", name: "Developer", why: "" }], learned: [{ text: "", done: true }, { text: "", done: false }], bare: true } as const;
    const html = renderToStaticMarkup(createElement(Through, { miss: { ...miss, agents: [...miss.agents], learned: [...miss.learned] }, look: () => undefined, task: "#/x" }));
    expect(html).toContain("A problem got through"); expect(html).toContain("Developer"); expect(html).toContain("2 lessons. The words are on the computer that sent this."); expect(html).not.toContain("Why it got through"); expect(html).not.toContain("<li></li>");
  });
});

describe("what runs now", () => {
  const at = Date.parse("2026-12-29T20:00:00.000Z"), MINUTE = 60_000, HOUR = 60 * MINUTE, ago = (ms: number) => new Date(at - ms).toISOString();
  const task = (id: string, status: PastTask["status"], news: number, more: Partial<PastTask> = {}, now: Partial<NonNullable<PastTask["now"]>> = {}): PastTask => ({ id, project: "shop", title: `Task ${id}`, type: "Bug fix", status, started: ago(news + 2 * HOUR), finished: null, marks: ["passed", "open"], ...(status === "open" || status === "waiting" ? { now: { step: "Plan", number: 1, of: 6, who: ["Planner"], news: ago(news), place: "here", ...now } } : {}), ...more });
  const row = (item: PastTask, web = false, top = true) => renderToStaticMarkup(createElement(Row, { item, home: "Shop", web, top, at, chosen: false, misses: [], toDecide: 0, onOpen: nothing }));
  const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/ ([,.])/g, "$1").trim();
  beforeEach(() => { vi.useFakeTimers({ now: at }); });
  afterEach(() => { vi.useRealTimers(); });
  it("comes first, the newest news on top, and leaves after 24 hours without news", () => {
    const all = [task("done", "finished", 0), task("new", "open", 4 * MINUTE), task("late", "open", 24 * HOUR + MINUTE), task("off", "cancelled", 0), task("asks", "waiting", MINUTE), task("almost", "waiting", 24 * HOUR - MINUTE), task("added", "open", MINUTE, {}, { place: "" })];
    const { running, earlier } = apart(all, at);
    expect(running.map(({ id }) => id)).toEqual(["asks", "new", "almost"]);
    expect(earlier.map(({ id }) => id)).toEqual(["done", "late", "off", "added"]);
    expect(apart([], at)).toEqual({ running: [], earlier: [] });
    expect(apart([all[0], all[2]], at).running).toEqual([]);
  });
  it("says in few words how each one is", () => {
    const word = (...one: [PastTask["status"], number, Partial<PastTask>?]) => { const { word, tone } = standing(task("a", ...one), at); return [word, tone]; };
    expect(word("open", 4 * MINUTE)).toEqual(["Working", "open"]); expect(word("open", HOUR)).toEqual(["Working", "open"]); expect(word("open", 61 * MINUTE)).toEqual(["No recent news", "still"]);
    expect(word("waiting", MINUTE)).toEqual(["Waiting for you", "waiting"]); expect(word("waiting", 5 * HOUR)).toEqual(["Waiting for you", "waiting"]);
    expect(word("open", 25 * HOUR)).toEqual(["Not finished", "still"]); expect(word("waiting", 25 * HOUR)).toEqual(["Waiting for you", "still"]);
    expect(word("open", 0, { now: undefined })).toEqual(["Not finished", "still"]);
    expect([word("finished", 0), word("cancelled", 0)]).toEqual([["Finished", "finished"], ["Cancelled", "cancelled"]]);
  });
  it("tells the step, who is in it, the place and since when", () => {
    expect(words(row(task("a", "open", 4 * MINUTE)))).toBe("Task a Working Step 1 of 6, Plan, with Planner Shop, on this computer started 2 h ago, last news 4 min ago");
    expect(words(row(task("a", "waiting", 4 * MINUTE, { bare: true }, { who: [] })))).toMatch(/^Bug fix, .* Waiting for you Step 1 of 6, Plan Shop/);
    expect(words(row(task("a", "open", 0, {}, { step: "", number: 0, who: [] })))).not.toMatch(/Step|with/);
    expect(words(row(task("a", "open", 0, {}, { who: ["One", "Two", "Three"] })))).toContain("with One, Two and Three");
    // The clock of the other computer is ahead.
    const ahead = words(row(task("a", "open", -10 * MINUTE, { started: ago(-10 * MINUTE) })));
    expect(ahead).toContain("started now, last news now"); expect(ahead).toContain("Working"); expect(ahead).not.toMatch(/-\d/);
  });
  it("names the place as each side sees it", () => {
    expect((["here", "elsewhere", "cloud", "unknown", ""] as const).map((place) => [placeName(place, false), placeName(place, true)])).toEqual([
      ["on this computer", "on this computer"], ["on another computer", "on a computer"], ["in the cloud", "in the cloud"], ["on another computer or in the cloud", "on a computer or in the cloud"], ["", ""]]);
  });
  it("keeps an old one that is not over under the others, in grey, with its last news", () => {
    const old = row(task("a", "waiting", 49 * HOUR, { marks: ["back", "waiting"] }), false, false);
    expect(words(old)).toBe("Task a Shop, 2 d ago Waiting for you, last news 2 d ago"); expect(old).not.toContain("came-back");
    expect(words(row(task("a", "open", 49 * HOUR), false, false))).toContain("Not finished, last news 2 d ago");
    expect(words(row(task("a", "finished", 0, { marks: ["back", "passed"] }), false, false))).toMatch(/back once$/);
    expect(words(row(task("a", "cancelled", 0), false, false))).toMatch(/Cancelled$/);
  });
  const page = (status: PastTask["status"], more: Partial<PastTaskDetail> = {}) => ({ detail: { ...task("a", status, MINUTE), notes: [], reason: "", links: [], flow, visits: again, ...more } as PastTaskDetail, state: { projects: [], flows: [] }, misses: [], live: status === "open" || status === "waiting" });
  it("opens on the step it is in, and one that is over on its first return", () => {
    const picked = (status: PastTask["status"]) => partsOf(() => Opened(page(status))).find(({ props }) => props.onPick)!.props.picked;
    expect([picked("open"), picked("waiting"), picked("finished"), picked("cancelled")]).toEqual([4, 4, 2, 2]);
  });
  it("says on its page how it is, in the same words and color as in the list", () => {
    const pill = (status: PastTask["status"], news = MINUTE) => renderToStaticMarkup(createElement(Opened, page(status, { now: task("a", status, news).now }))).match(/<p class="facts"><span class="status ([^"]+)">([^<]+)</)?.slice(1);
    expect([pill("open"), pill("open", 2 * HOUR), pill("open", 25 * HOUR), pill("waiting"), pill("waiting", 25 * HOUR), pill("finished"), pill("cancelled")]).toEqual([
      ["open", "Working"], ["still", "No recent news"], ["still", "Not finished"], ["waiting", "Waiting for you"], ["still", "Waiting for you"], ["finished", "Finished"], ["cancelled", "Cancelled"]]);
  });
  it("says at the top of its page what was stopped, and what got through", () => {
    const facts = (more: Partial<PastTaskDetail>, misses: object[] = []) => words(renderToStaticMarkup(createElement(Opened, { ...page("finished", more), misses: misses as Miss[] })).match(/<p class="facts">.*?<\/p>/)![0]);
    expect(facts({})).toMatch(/Finished Bug fix .*came back once 1 rejection before the PR$/);
    expect(facts({ failedChecks: 1 })).toMatch(/1 rejection and 1 failed check before the PR$/); expect(facts({ failedChecks: 2 })).toContain("and 2 failed checks before");
    const miss = { id: "m", run: "a", project: "shop", task: "Task a", title: "Two windows", level: "P2", by: "Codex", link: "", at: ago(0), why: "", agents: [], learned: [] };
    expect(facts({}, [miss, { ...miss, id: "n" }])).toMatch(/before the PR 2 got through$/);
  });
  it("stays on the step on screen when the task ends meanwhile", () => {
    // The first drawing is the one of a task that runs. The second one comes after the server said that it is over.
    let given: ReactNode;
    renderToStaticMarkup(createElement(() => { const [over, end] = useState(false); if (!over) end(true); return (given = Opened(page(over ? "finished" : "open"))); }));
    const found: Record<string, any>[] = [], walk = (node: ReactNode) => { if (Array.isArray(node)) node.forEach(walk); else if (isValidElement<Record<string, any>>(node)) { found.push(node.props); walk(node.props.children); } };
    walk(given); expect(found.find(({ onPick }) => onPick)!.picked).toBe(4);
  });
  it("shows the links of a task under its title, each in a new tab with its whole address", () => {
    const draw = (more: Partial<PastTaskDetail>) => renderToStaticMarkup(createElement(Opened, page("finished", more)));
    const html = draw({ links: [{ what: "pr", name: "Pull request 47", address: "https://github.com/a/b/pull/47" }, { what: "conversation", name: "Conversation", address: "https://claude.ai/code/session_01" }] });
    expect(html).toMatch(/<\/h2><p class="links"><a [^>]*href="https:\/\/github.com\/a\/b\/pull\/47"[^>]*>Pull request 47<svg.*Conversation<svg.*<p class="facts">/);
    expect(html.match(/target="_blank" rel="noreferrer" title="https:/g)).toHaveLength(2);
    expect(draw({})).not.toContain('class="links"');
  });
});
