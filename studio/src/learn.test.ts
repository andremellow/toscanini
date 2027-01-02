import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import starter from "../data/default-flow.json";
import type { Decision, PastTask, PastTaskDetail, State, Suggestion, Visit } from "./api";
import { applyChanges, asMember, clashes, diff, dressProject, findAgent, follow, patchAgent, removeAgent, type Flow, type Member, type Project, type SavedFlow } from "./model";

const kept = new Map<string, string>();
/** What every test finds of a browser. A test that adds to it gives it back as it was. */
const browser = () => { vi.unstubAllGlobals(); vi.stubGlobal("matchMedia", () => ({ matches: false })); vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } }); vi.stubGlobal("history", { state: null }); };
browser();
const screen = vi.hoisted(() => ({ narrow: false }));
vi.mock("./ui", async (real) => ({ ...(await real<typeof import("./ui")>()), usePhone: () => false, useNarrow: () => screen.narrow }));
/** There is no browser here. `given` is what the server would have answered, for the states that start as null or as an empty list, in their
    order. `play` keeps the state of one component between its drawings, so a test can press its buttons. `due` has the effects of the last
    drawing that must run, and `asked` counts how often the component asked to be drawn again. */
const given = { nulls: [] as unknown[], lists: [] as unknown[] }, play = { on: false, at: 0, kept: [] as unknown[], due: [] as (() => void)[], asked: 0 };
vi.mock("react", async (original) => {
  const real = await original<typeof import("react")>();
  const kept = (first: unknown) => { const at = play.at++; if (!(at in play.kept)) play.kept[at] = first; return at; };
  const effect = (real: (run: () => void | (() => void), needs: unknown[]) => void) => (run: () => void | (() => void), needs: unknown[]) => {
    if (!play.on) return real(run, needs);
    const at = kept(null), last = play.kept[at] as { needs: unknown[]; stop: void | (() => void) } | null;
    if (last && needs.every((need, one) => Object.is(need, last.needs[one]))) return;
    play.due.push(() => { last?.stop?.(); play.kept[at] = { needs, stop: run() }; });
  };
  return {
    ...real,
    useSyncExternalStore: (hear: () => () => void, read: () => unknown) => real.useSyncExternalStore(hear, read, read),
    useRef: (first: unknown) => { if (!play.on) return real.useRef(first); const at = kept({ current: first }); return play.kept[at]; },
    useEffect: effect(real.useEffect), useLayoutEffect: effect(real.useLayoutEffect),
    useState: (first: unknown) => {
      if (play.on) { const at = kept(typeof first === "function" ? first() : first); return [play.kept[at], (next: unknown) => { play.asked += 1; play.kept[at] = typeof next === "function" ? next(play.kept[at]) : next; }]; }
      const seed = first === null ? given.nulls : Array.isArray(first) && !first.length ? given.lists : [];
      return real.useState(seed.length ? seed.shift() : first);
    },
  };
});
const { Side } = await import("./ui");
const { createLook, decided, decideInOrder, Learn, learner, One, ToDecide, whatToLearn } = await import("./Learn");
const { History, Nameless, Opened, Row, Texts } = await import("./History");
beforeEach(() => { screen.narrow = false; kept.clear(); browser(); Object.assign(given, { nulls: [], lists: [] }); Object.assign(play, { on: false, at: 0, kept: [], due: [], asked: 0 }); });

const flow = starter as unknown as Flow, NONE = { agents: {}, added: [] };
const visit = (verdict: "approve" | "reject"): Visit => ({ step: "review", state: "passed", worked: 0, waited: 0, out: [], answers: [], agents: [{ id: "code-review", verdict, accepted: false, seen: true, text: "", took: 0 }] });
const detail = (more: Partial<PastTaskDetail> = {}): PastTaskDetail => ({ id: "t-1", project: "shop", title: "Login", type: "", status: "finished", started: "2026-12-28", finished: "2026-12-28", marks: [], flow, visits: [visit("reject")], notes: [], reason: "", links: [], learn: "ask", ...more });
const item = (id: string, more: Partial<Suggestion> = {}): Suggestion => ({ id, project: "shop", task: "t-1", title: "Login", agent: "code-review", name: "Code review", face: "cat", color: "#112233", text: `Lesson ${id}`, why: "It happened", at: "2026-12-28", state: "waiting", used: "", now: null, problem: false, ...more });
const project = (more: Partial<Project> = {}): Project => ({ id: "shop", rev: 1, name: "Shop", path: "", areas: [], types: null, flow: "f", base: flow, changes: NONE, ...more });
const state = (more: Partial<State> = {}) => ({ projects: [project()], flows: [] as SavedFlow[], members: [] as Member[], sync: { on: false, changed: 0, problem: "", retry: false }, ...more }) as State;
const onDecide = async () => {};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("a task whose texts stayed where it ran", () => {
  it("still says where the suggestions are, and is told by its type in the list with what waits", () => {
    const { flow: _, visits, notes, reason, learn, ...task } = detail({ title: "Task", type: "Bug fix", started: "2026-12-28T16:15:33", bare: true, learn: undefined });
    expect(whatToLearn(detail({ bare: true, learn: undefined }), [])?.text).toMatch(/They stay on the computer where they were made/);
    given.lists = [[], [item("a", { title: "" })]]; given.nulls = [[task]];
    const drawn = text(renderToStaticMarkup(createElement(History, { state: state(), project: "all", task: "eval", go: () => {}, reload: async () => {}, decide: async () => {} })));
    expect(drawn).toMatch(/Bug fix, Dec 28.*1 to decide/); expect(drawn).toMatch(/To decide.*See the task/);
  });
});

describe("what to learn from a task", () => {
  it("shows what waits first, then what was decided, and never another task", () => {
    const all = [item("a", { state: "discarded" }), item("b"), item("e"), item("c", { task: "t-2" }), item("d", { project: "other" }), item("n", { state: "nothing", why: "x" })];
    expect(whatToLearn(detail(), all)?.items.map(({ id }) => id)).toEqual(["e", "b", "a"]);
  });
  it("says in one sentence why there is no suggestion", () => {
    expect(whatToLearn(detail(), [item("n", { state: "nothing", why: "A typo" })])?.text).toBe("Nothing to learn: A typo");
    expect(whatToLearn(detail(), [])?.text).toBe("Nobody looked at this yet. Ask your coding agent: “Suggest what to learn from the task t-1 in Toscanini.”");
    expect(whatToLearn(detail({ learn: undefined }), [])?.text).toBe("No suggestions here. They stay on the computer where they were made, and can be made while its record is still there.");
    expect(whatToLearn(detail({ learn: undefined, status: "cancelled" }), [])?.text).toMatch(/^No suggestions here/);
  });
  it("shows nothing for a task without rejections, still open, or already looked at", () => {
    for (const more of [{ learn: undefined, visits: [visit("approve")] }, { learn: undefined, status: "open" as const }, { learn: "none" as const }, { learn: "done" as const }]) expect(whatToLearn(detail(more), [])).toBeNull();
  });
  it("shows nothing when the only rejection was for less than what sends the task back", () => {
    const below = visit("reject"); below.agents[0].below = true;
    expect(whatToLearn(detail({ learn: undefined, visits: [below] }), [])).toBeNull();
    expect(whatToLearn(detail({ learn: undefined, visits: [below, visit("reject")] }), [])?.text).toMatch(/^No suggestions here/);
  });
  it("asks to look at a task where only a check failed", () => {
    expect(whatToLearn(detail({ visits: [visit("approve")], failedChecks: 1 }), [])?.text).toMatch(/^Nobody looked at this yet/);
  });
  it("copes with a task that came from another computer without its title and texts", () => {
    const bare = detail({ id: "20261228-120000-r-ab12", title: undefined as unknown as string, learn: undefined }), all = [item("a", { task: bare.id, title: "", why: "" })];
    expect(whatToLearn(bare, [])?.text).toMatch(/^No suggestions here/);
    const html = renderToStaticMarkup(createElement(ToDecide, { state: state(), onDecide, all, tasks: [bare] }));
    expect(html).toContain('<a href="#/history/shop/shop.20261228-120000-r-ab12">See the task</a>');
    expect(text(html)).not.toMatch(/undefined|null|What happened/);
  });
  it("says that an accepted lesson goes to the account, only when there is one and something waits", () => {
    const on = state({ sync: { on: true, email: "me@example.com", changed: 0, problem: "", retry: false } }), notice = /A lesson you accept goes to your account \(me@example\.com\), also one for only this project\. Take out names and private details first\./;
    const learn = (more: State, all: Suggestion[]) => text(renderToStaticMarkup(createElement(Learn, { state: more, onDecide, detail: detail(), all }))), list = (more: State, all: Suggestion[]) => text(renderToStaticMarkup(createElement(ToDecide, { state: more, onDecide, all, tasks: [] })));
    for (const draw of [learn, list]) {
      expect(draw(on, [item("a"), item("b")]).match(new RegExp(notice, "g"))).toHaveLength(1);
      expect(draw(state(), [item("a")])).not.toMatch(/your account/);
    }
    expect(learn(on, [item("a", { state: "discarded" })])).not.toMatch(/your account/);
    expect(learn(on, [])).not.toMatch(/your account/);
    // Nobody can accept this one, so nothing would go.
    expect(learn({ ...on, projects: [project({ base: removeAgent(flow, "code-review") })] }, [item("a")])).not.toMatch(/your account/);
  });
  it("knows who would learn it, in the flow the project runs now", () => {
    const ana = { id: "ana" } as Member, joined = patchAgent(flow, "code-review", { member: "ana" });
    expect(learner(state(), item("a"))).toBe("joins");
    expect(learner(state({ members: [ana], projects: [project({ base: joined })] }), item("a"))).toBe("teammate");
    expect(learner(state({ projects: [project({ base: joined })] }), item("a"))).toBe("joins");
    expect(learner(state({ projects: [project({ base: removeAgent(flow, "code-review") })] }), item("a"))).toBe("gone");
    expect(learner(state({ members: [ana], flows: [{ ...joined, id: "f", rev: 1, project: "shop" }] }), item("a"))).toBe("teammate");
    // The agent of the flow that the type of work of the task uses, and the main one when nobody knows the type.
    const types = state({ members: [ana], projects: [project({ others: [{ types: ["bug-fix"], flow: "hunt", base: joined, changes: NONE }] })] });
    expect([item("a", { type: "bug-fix" }), item("a", { type: "feature" }), item("a")].map((one) => learner(types, one))).toEqual(["teammate", "joins", "joins"]);
  });
  it("says where a lesson counts now, also when it was moved or forgotten in Team", () => {
    const all = [{ id: "shop", name: "Shop" }, { id: "blog", name: "Blog" }], used = (project: string | null, works = true) => decided(item("a", { state: "used", now: project === null ? null : { text: "x", project, works } }), all);
    expect([used("shop"), used(""), used("blog"), used(null), decided(item("a", { state: "discarded" }), all)]).toEqual(["in use: only here", "in use: wherever this teammate works", "in use: only in Blog", "forgotten since", "discarded"]);
    expect([used("shop", false), used("", false), used("blog", false)]).toEqual(Array(3).fill("not in use now"));
  });
  it("draws each one with its choices", () => {
    const draw = (all: Suggestion[], more = state()) => text(renderToStaticMarkup(createElement(Learn, { state: more, onDecide, detail: detail(), all })));
    expect(draw([item("a")])).toBe(" What to learn Code review Lesson a What happened: It happened Code review is not in your team yet, and joins it if you accept. It works as before, and remembers this. Only this project Everywhere Edit Discard ");
    expect(draw([item("a", { state: "discarded" })])).toBe(" What to learn Code review discarded Lesson a What happened: It happened Put back ");
    expect(renderToStaticMarkup(createElement(Learn, { state: state(), onDecide, detail: detail(), all: [item("a", { why: "**Nobody** read `a.ts`" })] }))).toContain("What happened: <strong>Nobody</strong> read <code>a.ts</code></p>");
    expect(draw([item("a", { state: "used", used: "Said better" })])).toMatch(/forgotten since Said better/);
    expect(draw([item("a", { state: "used", used: "x", now: { text: "As it is now", project: "", works: true } })])).toMatch(/in use: wherever this teammate works As it is now/);
    const gone = renderToStaticMarkup(createElement(Learn, { state: state({ projects: [project({ base: removeAgent(flow, "code-review") })] }), onDecide, detail: detail(), all: [item("a")] }));
    expect(text(gone)).toMatch(/not in the flow of Shop anymore, so it cannot learn this/);
    expect(gone.match(/disabled=""/g)).toHaveLength(2);
  });
  it("lists in Eval only what waits, with a link when the task is there", () => {
    const draw = (all: Suggestion[]) => renderToStaticMarkup(createElement(ToDecide, { state: state(), onDecide, all, tasks: [detail()] }));
    const html = draw([item("a"), item("b", { task: "t-9" }), item("c", { state: "discarded" })]);
    expect(html.match(/<li>/g)).toHaveLength(2);
    expect(html.match(/href="[^"]+"/g)).toEqual(['href="#/history/shop/shop.t-1"']);
    expect(draw([item("c", { state: "discarded" })])).toBe("");
    // Two copies of a folder can have a task with the same id.
    expect(draw([item("d", { project: "copy" })])).not.toMatch(/href=/);
  });
  it("says when nobody reads an accepted lesson anymore", () => {
    const draw = (project: string, works: boolean) => text(renderToStaticMarkup(createElement(Learn, { state: state(), onDecide, detail: detail(), all: [item("a", { state: "used", used: "x", now: { text: "x", project, works } })] })));
    expect(draw("shop", false)).toMatch(/not in use now x .*No step of Shop has this teammate now, so nobody reads it there\. The lesson is still in Team \./);
    expect(draw("", false)).toMatch(/not in use now x .*No step of your projects has this teammate now, so nobody reads it\. The lesson is still in Team \./);
    expect(draw("shop", true)).not.toMatch(/nobody reads/);
    const look = (more: Partial<Suggestion>) => renderToStaticMarkup(createElement(Learn, { state: state(), onDecide, detail: detail(), all: [item("a", more)] })).match(/class="(learned[^"]*)"/)?.[1], now = (works: boolean) => ({ state: "used" as const, now: { text: "x", project: "shop", works } });
    expect([look(now(true)), look(now(false)), look({ state: "used" }), look({ state: "discarded" })]).toEqual(["learned", "learned past-one", "learned past-one", "learned past-one"]);
  });
  it("tells the name the agent has now", () => {
    const named = state({ projects: [project({ base: patchAgent(flow, "code-review", { name: "Database writer" }) })] }), draw = (more: State) => text(renderToStaticMarkup(createElement(Learn, { state: more, onDecide, detail: detail(), all: [item("a")] })));
    expect(draw(named)).toMatch(/Code review now Database writer .*Database writer is not in your team yet, and joins it if you accept/);
    expect(draw(state())).not.toMatch(/now Code review/);
    // What was decided belongs to the agent as it was then.
    expect(text(renderToStaticMarkup(createElement(Learn, { state: named, onDecide, detail: detail(), all: [item("a", { state: "discarded" })] })))).not.toMatch(/Database writer/);
    const team = state({ members: [{ id: "ana", name: "Ana" } as Member], projects: [project({ base: patchAgent(flow, "code-review", { member: "ana", name: "Ana" }) })] });
    expect(draw(team)).toMatch(/Code review now Ana Lesson a/);
  });
  it("says that the words of a problem go with its texts, before they are accepted", () => {
    const draw = (more: Partial<Suggestion>) => text(renderToStaticMarkup(createElement(Learn, { state: state(), onDecide, detail: detail(), all: [item("a", more)] }))), said = /also part of the texts of the problem that got through\. They go to your account only when you turned on titles, links and texts/;
    expect(draw({ problem: true })).toMatch(said);
    expect(draw({})).not.toMatch(said); expect(draw({ problem: true, state: "discarded" })).not.toMatch(said);
  });
});

type Part = { type: unknown; props: { children?: unknown; onClick?: () => void; onChange?: (event: unknown) => void; disabled?: boolean } };
/** One suggestion on the page, with what its buttons do. */
function open(more: Partial<Suggestion> = {}, now = state(), refuse = "") {
  const sent: Decision[] = [], props = { state: now, item: item("a", more), onDecide: async (_id: string, decision: Decision) => { sent.push(decision); if (refuse) throw new Error(refuse); } };
  const draw = () => { play.on = true; play.at = 0; try { return One(props) as unknown as Part; } finally { play.on = false; } };
  const parts = (from: unknown): Part[] => (Array.isArray(from) ? from.flatMap(parts) : from && typeof from === "object" && "props" in from ? [from as Part, ...parts((from as Part).props.children)] : []);
  const words = (from: unknown): string => (Array.isArray(from) ? from.map(words).join("") : from && typeof from === "object" && "props" in from ? words((from as Part).props.children) : typeof from === "string" || typeof from === "number" ? String(from) : "");
  const find = (type: string, name = "") => parts(draw()).find((part) => part.type === type && (!name || words(part) === name));
  return { sent, words: () => words(draw()), buttons: () => parts(draw()).filter(({ type }) => type === "button").map(words), press: async (name: string) => { const button = find("button", name)!; expect(button.props.disabled).toBeFalsy(); button.props.onClick!(); await new Promise((done) => setTimeout(done)); }, text: () => find("textarea") && (find("textarea")!.props as { value: string }).value, write: (value: string) => find("textarea")!.props.onChange!({ target: { value } }) };
}
describe("choosing", () => {
  it("shows the text to edit before a lesson counts everywhere, and says where that is", async () => {
    const one = open();
    expect(one.text()).toBeUndefined(); expect(one.words()).toMatch(/not in your team yet, and joins it if you accept/);
    await one.press("Everywhere"); expect(one.words()).not.toMatch(/not in your team yet/);
    expect([one.sent, one.text(), one.buttons()]).toEqual([[], "Lesson a", ["Use it everywhere", "Cancel"]]);
    expect(one.words()).toMatch(/It will count in every project where this teammate works\. Take out names and details that belong only to Shop\./);
    expect(one.words()).toMatch(/Code review joins your team only in Shop now\. A project where it is still an ordinary agent does not get this lesson\./);
    one.write(" Said for all "); await one.press("Use it everywhere");
    expect(one.sent).toEqual([{ action: "use", text: "Said for all", project: "" }]);
  });
  it("does not speak of joining when the agent is in the team already", async () => {
    const one = open({}, state({ members: [{ id: "ana" } as Member], projects: [project({ base: patchAgent(flow, "code-review", { member: "ana" }) })] }));
    await one.press("Everywhere");
    expect(one.words()).toMatch(/every project where this teammate works/); expect(one.words()).not.toMatch(/ordinary agent|joins/);
  });
  it("goes back from everywhere to what was there, with nothing sent", async () => {
    const one = open(); await one.press("Edit"); one.write("Mine"); await one.press("Everywhere"); one.write("Other"); await one.press("Cancel");
    expect([one.text(), one.sent]).toEqual(["Mine", []]);
    await one.press("Only this project");
    expect(one.sent).toEqual([{ action: "use", text: "Mine", project: "shop" }]);
  });
  it("sends the project of the suggestion, a discard, or a way back, and keeps the text when it was refused", async () => {
    for (const [press, more, wanted] of [["Only this project", {}, { action: "use", text: "Lesson a", project: "shop" }], ["Discard", {}, { action: "discard" }], ["Put back", { state: "discarded" }, { action: "back" }]] as const) { Object.assign(play, { kept: [] }); const one = open(more); await one.press(press); expect(one.sent).toEqual([wanted]); }
    Object.assign(play, { kept: [] });
    const one = open({}, state(), "Save first"); await one.press("Edit"); one.write("Mine"); await one.press("Only this project");
    expect([one.text(), one.words()]).toEqual(["Mine", expect.stringMatching(/Save first/)]);
  });
});

describe("accepting while something is edited", () => {
  const use: Decision = { action: "use", text: "x", project: "shop" };
  /** A page with one edit that was not sent, and maybe one on its way. */
  const page = ({ auto = true, unsaved = true, busy = 0, fails = false, refused = false } = {}) => {
    const done: string[] = [], now = { unsaved, busy };
    const steps = { auto: () => auto, unsaved: () => now.unsaved, busy: () => { if (now.busy) now.busy -= 1; return now.busy > 0; }, stop: () => done.push("stop"), flush: async () => { done.push(`flush ${now.busy}`); if (!fails) now.unsaved = false; }, send: async () => { done.push("send"); if (refused) throw new Error("409"); }, reload: async () => { done.push("reload"); } };
    return { done, go: (decision: Decision = use) => decideInOrder(decision, steps) };
  };
  it("sends the edit first, and reads again after", async () => {
    const one = page({ busy: 3 }); await one.go(); expect(one.done).toEqual(["stop", "flush 0", "send", "reload"]);
    const clean = page({ unsaved: false }); await clean.go(); expect(clean.done).toEqual(["stop", "send", "reload"]);
  });
  it("accepts nothing while the edit is not saved", async () => {
    const off = page({ auto: false }); await expect(off.go()).rejects.toThrow("Save or discard your changes first"); expect(off.done).toEqual([]);
    const bad = page({ fails: true }); await expect(bad.go()).rejects.toThrow(/could not be saved, so this was not accepted/); expect(bad.done).toEqual(["stop", "flush 0"]);
  });
  it("reads again also when another window decided before", async () => {
    const one = page({ unsaved: false, refused: true }); await expect(one.go()).rejects.toThrow("409"); expect(one.done).toEqual(["stop", "send", "reload"]);
  });
  it("discards and puts back without touching what is edited", async () => {
    for (const action of ["discard", "back"] as const) { const one = page({ auto: false }); await one.go({ action }); expect(one.done).toEqual(["send"]); }
  });
});

describe("an agent that joined the team with a lesson", () => {
  it("leaves the project as Add to team does, so what is new in the flow still arrives", () => {
    const base = patchAgent(flow, "code-review", { instructions: "", rules: [] }), agent = findAgent(base, "code-review")!, member = { ...agent, id: "ana" } as unknown as Member;
    // What Studio saves when a lesson is accepted: "a project keeps only what differs when an agent joins the team", in tests/learn.test.mjs.
    const changes = { agents: { "code-review": { member: member.id } }, added: [] }, saved = project({ base, changes });
    expect(diff(base, patchAgent(base, "code-review", asMember(member)))).toEqual(changes);
    const newer = patchAgent(base, "code-review", { instructions: "Look twice", rules: [{ level: "block", text: "New rule" }] }), now = dressProject(saved, [member]);
    expect(clashes(now, newer)).toEqual([]);
    const next = follow(now, newer), got = findAgent(applyChanges(next.base, next.changes), "code-review")!;
    expect([got.member, got.instructions, got.rules]).toEqual([member.id, "Look twice", [{ level: "block", text: "New rule" }]]);
    // Who the agent is comes from the teammate, so a new name, words about it or skill in the flow change nothing here.
    const other = patchAgent(base, "code-review", { name: "Other", about: "Other", skill: null }), after = dressProject({ ...saved, ...follow(saved, other) }, [member]);
    expect(clashes(saved, other)).toEqual([]);
    expect(findAgent(applyChanges(after.base, after.changes), "code-review")).toMatchObject({ name: agent.name, about: agent.about, skill: agent.skill });
  });
});

describe("in History", () => {
  const draw = (task: string, tasks: PastTaskDetail[], suggestions: Suggestion[], chosen = "all") => { Object.assign(given, { nulls: [tasks, ...(task && task !== "eval" ? [tasks[0]] : [])], lists: [[], suggestions] }); return renderToStaticMarkup(createElement(History, { state: state({ projects: [project(), project({ id: "blog", name: "Blog" })] }), project: chosen, task, go: () => {}, reload: async () => {}, decide: onDecide })); };
  const all = [item("a"), item("b"), item("c", { state: "discarded" }), item("d", { project: "blog" }), item("e", { task: "t-2" })];
  it("counts in the list what waits in each task", () => {
    const html = draw("", [detail(), detail({ project: "blog" }), detail({ id: "t-3" })], all);
    expect(html.match(/\d+ to decide/g)).toEqual(["2 to decide", "1 to decide"]);
  });
  it("shows in a task what it can teach", () => {
    const html = text(draw("shop.t-1", [detail()], all));
    expect(html).toMatch(/What to learn Code review Lesson b/); expect(html).not.toMatch(/Lesson [de]/);
  });
  it("lists in Eval what waits, of the project that was chosen, also when its task is gone", () => {
    expect(text(draw("eval", [detail()], all)).match(/Lesson \w/g)).toEqual(["Lesson a", "Lesson b", "Lesson d", "Lesson e"]);
    expect(text(draw("eval", [detail()], all, "blog")).match(/Lesson \w/g)).toEqual(["Lesson d"]);
    expect(draw("eval", [], all, "blog")).toMatch(/href="#\/history\/blog\/eval"/);
  });
  it("does not let an answer that left before a decision show it as waiting again", async () => {
    const answers: ((value: string) => void)[] = [], shown: string[] = [], failed: string[] = [], { look, after } = createLook(() => new Promise<string>((done, fail) => { answers.push((value) => (value === "x" ? fail(new Error(value)) : done(value))); }), (found) => { shown.push(found); }, (error) => { failed.push((error as Error).message); });
    const slow = look(), broken = look(), choice = after(async () => {}); await Promise.resolve();
    answers[0]("waiting"); answers[1]("x"); await slow; await broken; expect([shown, failed]).toEqual([[], []]);
    answers[2]("used"); await choice; expect(shown).toEqual(["used"]);
    // Also when it was refused, and of two that crossed only the newer counts.
    const refused = after(async () => { throw new Error("409"); }).catch(({ message }) => message); await new Promise((done) => setTimeout(done)); answers[3]("fresh"); expect(await refused).toBe("409");
    const first = look(), second = look(); answers[5]("new"); await second; answers[4]("old"); await first; expect(shown).toEqual(["used", "fresh", "new"]);
    const last = look(); answers[6]("x"); await last; expect(failed).toEqual(["x"]);
  });
});

describe("what runs now, in History", () => {
  const at = Date.parse("2026-12-29T20:00:00.000Z"), MINUTE = 60_000, ago = (minutes: number) => new Date(at - minutes * MINUTE).toISOString();
  // As the server sends them: the newest start first. What runs started before the one that is over.
  const over: PastTask = { id: "over", project: "shop", title: "Logout", type: "", status: "finished", started: ago(30), finished: ago(10), marks: ["passed"] };
  const runs = (id: string, title: string, news: number, more: Partial<PastTask> = {}): PastTask => ({ id, project: "shop", title, type: "", status: "open", started: ago(120), finished: null, marks: ["open"], now: { step: "Build", number: 3, of: 6, who: ["Developer"], news: ago(news), place: "elsewhere" }, ...more });
  const login = runs("login", "Login", 4), search = runs("search", "Search", 1), ended: PastTask = { ...login, status: "finished", finished: ago(0), now: undefined };
  const props = (task = "eval", web = false, go: (hash: string) => void = () => {}) => ({ state: state({ web }), project: "all", task, go, reload: async () => {}, decide: onDecide });
  const draw = (tasks: PastTask[], web = false) => { Object.assign(given, { nulls: [tasks], lists: [] }); return renderToStaticMarkup(createElement(History, props("eval", web))); };
  const headings = (html: string) => [...html.matchAll(/<h2 id="(\w+)">([^<]+)<\/h2><ul aria-labelledby="(\w+)">(.*?)<\/ul>/g)].map(([, id, words, by, list]) => [id, words, by, [...list.matchAll(/data-task="([^"]+)"/g)].map(([, task]) => task)]);
  beforeEach(() => { vi.useFakeTimers({ now: at }); });
  afterEach(() => { vi.useRealTimers(); });

  it("has its own list over the others, and each task is only in one of them", () => {
    expect(headings(draw([over, login, search]))).toEqual([["running", "Running now", "running", ["shop.search", "shop.login"]], ["earlier", "Earlier", "earlier", ["shop.over"]]]);
    expect(headings(draw([login]))).toEqual([["running", "Running now", "running", ["shop.login"]]]); expect(draw([login])).not.toContain("Earlier");
    const quiet = draw([over]); expect(quiet).toContain('data-task="shop.over"'); expect(quiet).not.toMatch(/Running now|Earlier|aria-labelledby/);
  });
  it("says there how each one is, its step and its place as this side sees it", () => {
    const top = (web: boolean) => text(draw([over, login], web).match(/<ul aria-labelledby="running">.*?<\/ul>/)?.[0] ?? "");
    expect(top(false)).toBe(" Login Working Step 3 of 6, Build , with Developer Shop, on another computer started 2 h ago, last news 4 min ago ");
    expect(top(true)).toContain("Shop, on a computer started");
  });

  /** The page as it lives in a browser: it asks the server, its effects run after each drawing, and it is drawn again. */
  function live(tasks: PastTask[], task: string, web = false) {
    const server = { tasks }, page = { hidden: false, body: {}, activeElement: {} as unknown }, opened: string[] = [];
    vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ tasks: server.tasks, misses: [], shared: 0, suggestions: [] }) }));
    vi.stubGlobal("document", page);
    /** The browser: the pages it visited, at most 50, what each one keeps, and how far each was scrolled when it was left. */
    const web_ = { pages: [{ hash: `#/history/all${task && `/${task}`}`, state: null as unknown, y: 0 }], at: 0, y: 0 }, heard = new Set<(event: object) => void>(), list = { scrollTop: 0 }, went: string[] = [], now = () => web_.pages[web_.at];
    const sync = () => { const [, , project, task = ""] = now().hash.split("/"); Object.assign(view, { project, task }); }, scrollTo = (_: number, y: number) => { web_.y = y; vi.stubGlobal("scrollY", y); };
    const go_ = (by: number) => { if (!web_.pages[web_.at + by]) return; now().y = web_.y; web_.at += by; sync(); };
    vi.stubGlobal("history", { scrollRestoration: "auto", get state() { return now().state; }, replaceState: (state: unknown, _: string, hash?: string) => { now().state = state; if (hash) { now().hash = hash; went.push(hash); } }, go: go_, back: () => go_(-1) });
    vi.stubGlobal("location", { get hash() { return now().hash; } }); vi.stubGlobal("dispatchEvent", sync); vi.stubGlobal("innerHeight", 800); vi.stubGlobal("scrollTo", scrollTo); scrollTo(0, 0);
    vi.stubGlobal("getComputedStyle", () => ({ overflowY: screen.narrow ? "visible" : "auto" }));
    vi.stubGlobal("addEventListener", (_: string, run: (event: object) => void) => heard.add(run)); vi.stubGlobal("removeEventListener", (_: string, run: (event: object) => void) => heard.delete(run));
    const view = props(task, web, (hash) => opened.push(hash));
    const redraw = () => {
      const parts: { type: unknown; props: Record<string, any> }[] = [], walk = (node: ReactNode) => { if (Array.isArray(node)) node.forEach(walk); else if (isValidElement<Record<string, any>>(node)) { parts.push(node); walk(node.props.children); } };
      play.on = true; play.at = 0; try { walk(History(view)); } finally { play.on = false; }
      return { parts, main: parts[0].props, aside: parts.find(({ type }) => type === "aside")!.props, rows: parts.filter(({ type }) => type === Row).map(({ props }) => props) };
    };
    const settle = () => { for (const run of play.due.splice(0)) run(); };
    /** The window turned, or not. Drawn until nothing changes, as in a browser. */
    const turn = (narrow = screen.narrow) => {
      screen.narrow = narrow; let drawn = redraw();
      for (let times = 0; times < 4; times += 1) { play.due.length = 0; drawn = redraw(); settle(); drawn = redraw(); }
      return { ...drawn, side: drawn.parts.find(({ type }) => type === Side)!.props, chosen: drawn.rows.filter(({ chosen }) => chosen).map(({ item }) => item.id), address: now().hash.slice(10) };
    };
    /** A click on a task, or its address. */
    const to = (task: string, project = "all") => { now().y = web_.y; web_.pages.splice(web_.at + 1, 99, { hash: `#/history/${project}/${task}`, state: null, y: 0 }); web_.pages.splice(0, web_.pages.length - 50); web_.at = web_.pages.length - 1; sync(); return turn(); };
    /** After the page is drawn, the browser puts back how far it was scrolled, unless it was told not to. */
    const arrive = () => { const drawn = turn(); if (history.scrollRestoration !== "manual") scrollTo(0, now().y); return drawn; };
    const step = (by: number) => { go_(by); return arrive(); }, close = () => { turn().side.onClose(); return arrive(); };
    return { web: web_, list, to, turn, step, close, scrollTo, scroll: (target: unknown) => { for (const run of [...heard]) run({ target }); }, view, server, went, opened, page, redraw, settle, start: async () => { redraw(); settle(); await vi.advanceTimersByTimeAsync(0); return redraw(); } };
  }
  it("opens what runs, also when another task started later, and without one the newest", async () => {
    const some = live([over, login, search], ""); await some.start(); some.settle(); expect(some.went).toEqual(["#/history/all/shop.search"]);
    Object.assign(play, { at: 0, kept: [], due: [] });
    const none = live([over, ended], ""); await none.start(); none.settle(); expect(none.went).toEqual(["#/history/all/shop.over"]);
  });
  it("gets old by itself once a minute where nothing arrives, and only while something runs", async () => {
    const web = live([over, runs("login", "Login", 60)], "eval", true); await web.start(); web.settle();
    const before = play.asked; await vi.advanceTimersByTimeAsync(MINUTE - 1); expect(play.asked).toBe(before);
    await vi.advanceTimersByTimeAsync(1); expect(play.asked).toBe(before + 1);
    expect(text(renderToStaticMarkup(createElement(Row, web.redraw().rows[0] as Parameters<typeof Row>[0])))).toContain("No recent news");
    // The next drawing is not a new clock, so the minutes go on.
    web.settle(); await vi.advanceTimersByTimeAsync(MINUTE); expect(play.asked).toBe(before + 2);
    // It ended, and the web hears of it: `changed` moves.
    play.kept[0] = [over, ended]; web.redraw(); web.settle(); expect(vi.getTimerCount()).toBe(0);
  });
  it("keeps the keyboard on a task that ends, and takes it from nowhere else", async () => {
    const focused = async (act: (page: ReturnType<typeof live>["page"], aside: Record<string, any>) => void) => {
      Object.assign(play, { at: 0, kept: [], due: [] });
      const one = live([over, login, search], "eval"), { main, aside } = await one.start(), found: unknown[] = []; one.settle();
      main.ref.current = { querySelector: (which: string) => ({ focus: (how: unknown) => found.push([which, how]) }) };
      aside.onFocus({ target: { dataset: { task: "shop.login" } } }); act(one.page, aside);
      // The next answer, five seconds later, says that it is over.
      one.server.tasks = [over, ended, search]; await vi.advanceTimersByTimeAsync(5000); const { rows } = one.redraw(); one.settle();
      expect(rows.map(({ item, top }) => [item.id, top])).toEqual([["search", true], ["over", false], ["login", false]]);
      return found;
    };
    // The button is gone, so the keyboard is nowhere.
    expect(await focused((page) => { page.activeElement = page.body; })).toEqual([['[data-task="shop.login"]', { preventScroll: true }]]);
    expect(await focused(() => {})).toEqual([]);
    expect(await focused((page, aside) => { aside.onBlur(); page.activeElement = page.body; })).toEqual([]);
    expect(await focused((page, aside) => { aside.onFocus({ target: { dataset: {} } }); page.activeElement = page.body; })).toEqual([]);
  });
  it("says above the list, and before what runs, how many of the chosen project came without a name", () => {
    const bare = (id: string, project = "shop", more: Partial<PastTask> = {}) => ({ ...over, id, project, bare: true, ...more }), some = [bare("a"), bare("b", "shop", { ...login, id: "b", bare: true }), bare("c", "blog"), over];
    const page = (chosen: string, tasks: PastTask[] = some, web = true) => { Object.assign(given, { nulls: [tasks], lists: [] }); return renderToStaticMarkup(createElement(History, { ...props("eval", web), project: chosen, state: state({ web, projects: [project(), project({ id: "blog", name: "Blog" })], sync: { on: true, email: "me@example.com", changed: 0, problem: "", retry: false } }) })); };
    const shop = page("shop"), all = page("all");
    expect(shop).toMatch(/<h3>2 tasks came without their name<\/h3>.*Choose <strong>Shop<\/strong>.*Running now/); expect(all).toMatch(/<h3>3 tasks came without their name<\/h3>.*Choose the project\..*Running now/);
    expect(page("blog")).toContain("<h3>1 task came without its name</h3>");
    // The line about the texts says the same, so it is there only when every task has its name. On a computer it has the switch, and stays.
    const LINE = "Texts are not in your account"; for (const html of [shop, all, page("blog")]) expect(html).not.toContain(LINE);
    const named = page("shop", [over, bare("c", "blog")]); expect(named).toContain(LINE); expect(named).not.toContain("without its name"); expect(page("shop", some, false)).toMatch(/2 tasks came without their name.*role="switch"/);
  });
  it("sends the keyboard to the box about names when the texts leave the web, and never on a computer", async () => {
    const after = async (web: boolean, lost: boolean) => {
      Object.assign(play, { at: 0, kept: [], due: [] });
      const one = live([{ ...over, bare: true }], "eval", web), { main, parts } = await one.start(), found: string[] = [];
      expect(parts.some(({ type }) => type === Nameless)).toBe(true);
      main.ref.current = { querySelector: (which: string) => ({ focus: () => found.push(which) }) }; one.page.activeElement = lost ? one.page.body : {};
      const done = parts.find(({ type }) => type === Texts)!.props.done(); await vi.advanceTimersByTimeAsync(100); await done; await vi.advanceTimersByTimeAsync(100); return found;
    };
    expect(await after(true, true)).toEqual([".away summary"]); expect(await after(true, false)).toEqual([]);
    // Safari gives no keyboard to a switch that is clicked, so there it is nowhere, and it must stay so.
    expect(await after(false, true)).toEqual([]);
  });
  it("draws the whole flow when it is opened, goes to the part that is lit, and keeps it open", () => {
    vi.stubGlobal("innerHeight", 1000);
    const given = { detail: detail({ visits: [visit("reject")] }), state: { projects: [], flows: [] }, misses: [], live: false }, went: unknown[] = [], at = (left: number, right: number) => ({ getBoundingClientRect: () => ({ left, right, width: right - left, height: 300 }) });
    const redraw = () => {
      const parts: { type: unknown; props: Record<string, any> }[] = [], walk = (node: ReactNode) => { if (Array.isArray(node)) node.forEach(walk); else if (isValidElement<Record<string, any>>(node)) { parts.push(node); walk(node.props.children); } };
      play.on = true; play.at = 0; try { walk(Opened(given)); } finally { play.on = false; }
      const drawing = parts.find(({ props }) => props.className === "drawing over")?.props;
      // The window shows 0 to 500, and what is lit is from 900 to 1,100.
      if (drawing) drawing.ref.current = { ...at(0, 500), offsetWidth: 500, scrollLeft: 0, querySelectorAll: () => [at(900, 1000), at(1000, 1100)], scrollTo: (to: unknown) => went.push(to) };
      for (const run of play.due.splice(0)) run();
      return { drawing, fold: parts.find(({ props }) => props.className === "whole-flow")!.props, pick: parts.find(({ props }) => props.onPick)!.props };
    };
    const box = (open: boolean) => ({ currentTarget: { open, ...at(0, 500), scrollIntoView() {} } }), first = redraw();
    expect([first.drawing, first.fold.open, went]).toEqual([undefined, false, []]);
    first.fold.onToggle(box(true)); const second = redraw();
    expect([!!second.drawing, second.fold.open, went]).toEqual([true, true, [{ left: 750, behavior: "smooth" }]]);
    // Another drawing of the same page moves nothing.
    redraw(); expect(went).toHaveLength(1);
    Object.assign(play, { at: 0, kept: [], due: [] }); expect(redraw().fold.open).toBe(true);
    redraw().fold.onToggle(box(false)); expect(redraw().drawing).toBeUndefined();
    Object.assign(play, { at: 0, kept: [], due: [] }); expect(redraw().fold.open).toBe(false);
  });
  it("shows a task from its top beside the list, whatever brought it, and does not touch the list", async () => {
    const moved: unknown[] = [], one = live([over, login], "shop.login"), { main } = await one.start(); one.settle(); vi.stubGlobal("scrollTo", (x: number, y: number) => moved.push([x, y]));
    const put = (top: number, scale = 1) => { moved.length = 0; main.ref.current = { offsetWidth: 1000, getBoundingClientRect: () => ({ top, width: 1000 * scale }), scrollIntoView: (how: unknown) => moved.push(how), querySelector: () => null }; };
    const top = [[0, 0], { block: "start" }], to = (task: string) => { one.view.task = task; const { rows, parts } = one.redraw(); one.settle(); return { rows, overAll: parts.find(({ props }) => props.className === "past over-all")!.props }; };
    put(-400); to("shop.over"); expect(moved).toEqual(top); put(-400); to("eval"); expect(moved).toEqual(top);
    // As high as it goes when the page got short, also where Studio is drawn larger. Lower than that, the top is in sight.
    put(57); to("shop.over"); expect(moved).toEqual(top); put(68.4, 1.2); to("shop.login"); expect(moved).toEqual(top); put(120); const { rows, overAll } = to("shop.over"); expect(moved).toEqual([]);
    // The one that is open already goes to its top, and another one is opened.
    moved.length = 0; put(-400); rows[1].onOpen(); expect([moved, one.opened]).toEqual([top, []]); rows[0].onOpen(); expect(one.opened).toEqual(["#/history/all/shop.login"]);
    put(-400); overAll.onClick(); expect(moved).toEqual([]); to("eval").overAll.onClick(); expect(moved).toEqual([...top, ...top]);
  });
  /** What the page has of the browser, and where the keyboard was sent. */
  const screenOf = (one: ReturnType<typeof live>, main: Record<string, any>, top = 300) => {
    const focused: unknown[] = [], row = { getBoundingClientRect: () => ({ top, bottom: top + 90 }), focus: (how: unknown) => focused.push(how) };
    main.ref.current = { offsetWidth: 1000, getBoundingClientRect: () => ({ top: 200, width: 1000 }), scrollIntoView: () => {}, querySelector: (which: string) => (which === "aside" ? one.list : which.startsWith("aside ") ? row : null) };
    return focused;
  };
  const fresh = () => { Object.assign(play, { at: 0, kept: [], due: [] }); };
  it("opens nothing by itself under a panel, and after closing it the list marks what was open and has the keyboard", async () => {
    screen.narrow = true; const one = live([over, login], ""), { main } = await one.start(); one.settle(); expect(one.went).toEqual([]);
    let focused = screenOf(one, main), now = one.to("shop.over"); expect([now.chosen, now.side.title, now.side.open, focused]).toEqual([["over"], "Logout", "shop.over", []]);
    // It goes back to the list, and does not make another one.
    now = one.close(); expect([now.address, now.chosen, now.side.open, one.web.at, focused]).toEqual(["all", ["over"], "", 0, [{ preventScroll: true }]]);
    focused = screenOf(one, main, 2000); one.to("shop.over"); one.step(-1); expect(focused).toEqual([{ preventScroll: false }]);
    // From Eval to a task, whose address has only its project: closing shows the list as it was, and Back from the task shows Eval.
    one.to("eval"); now = one.to("shop.login", "shop"); expect(now.side.open).toBe("shop.login"); expect(one.step(-1).side.open).toBe("eval"); one.step(1); now = one.close(); expect([now.address, now.side.open, now.chosen]).toEqual(["all", "", ["login"]]);
    // Opened by its address, the list was never there, and comes in its place.
    fresh(); const direct = live([over, login], "shop.over"); await direct.start(); direct.settle(); now = direct.close(); expect([now.address, now.side.open, direct.web.pages.length]).toEqual(["all", "", 1]);
  });
  it("keeps what the person chose when the window turns, and not what opened by itself", async () => {
    screen.narrow = true; const one = live([over, login], ""), { main } = await one.start(); one.settle(); const focused = screenOf(one, main);
    // The list alone, turned and turned back: a task opens beside it, and no panel after that.
    let now = one.turn(false); expect([now.chosen, now.side.beside, now.address]).toEqual([["login"], true, "all/shop.login"]);
    now = one.turn(true); expect([now.chosen, now.side.open, now.address, focused]).toEqual([[], "", "all", []]);
    // One that was opened and closed is still the marked one, and the keyboard does not move.
    one.to("shop.over"); one.close(); expect(focused).toHaveLength(1); one.turn(false); now = one.turn(true); expect([now.chosen, now.side.open, focused.length]).toEqual([["over"], "", 1]);
    // Whoever used the one that opened by itself has chosen it, and closing it brings the list in its place.
    now = one.turn(false); expect(now.chosen).toEqual(["login"]); now.side.onUse(); now = one.turn(true); expect([now.side.open, now.chosen]).toEqual(["shop.login", ["login"]]); now = one.close(); expect([now.address, now.side.open, now.chosen]).toEqual(["all", "", ["login"]]);
  });
  it("closes to the list, whatever the browser has behind", async () => {
    const start = async (narrow: boolean) => { fresh(); screen.narrow = narrow; const one = live([over, login], ""), { main } = await one.start(); one.settle(); screenOf(one, main); return one; }, shut = { address: "all", open: "" }, end = ({ address, side }: ReturnType<ReturnType<typeof live>["turn"]>) => ({ address, open: side.open });
    // Opened in a panel, turned, Back, Forward, turned.
    let one = await start(true); one.to("shop.over"); one.turn(false); expect(one.step(-1).address).toBe("all/shop.login"); one.step(1); one.turn(true); expect(end(one.close())).toEqual(shut);
    // The same, and on the way the one that opened by itself was used, so it is a choice too.
    one = await start(true); one.to("shop.over"); one.turn(false); one.step(-1).side.onUse(); one.step(1); one.turn(true); let now = one.close(); expect([end(now), now.chosen]).toEqual([shut, ["over"]]);
    one = await start(false); one.to("shop.over"); one.step(-1).side.onUse(); one.step(1); one.turn(true); expect(end(one.close())).toEqual(shut);
    // More choices than the browser keeps. What is closed opens again.
    one = await start(false); for (let times = 0; times < 60; times += 1) one.to(times % 2 ? "shop.over" : "shop.login"); one.turn(true); expect(end(one.close())).toEqual(shut); expect(one.to("shop.over").side.open).toBe("shop.over"); expect(end(one.close())).toEqual(shut);
    // The list that was behind is one of those that it forgot.
    one = await start(true); one.to("shop.over"); one.turn(false); for (let times = 0; times < 49; times += 1) one.to(times % 2 ? "shop.over" : "shop.login"); while (one.web.at) one.step(-1); one.turn(true); one.close(); await vi.advanceTimersByTimeAsync(1000); expect(end(one.turn())).toEqual(shut);
  });
  it("passes on how far the list is scrolled when the window turns, and the browser does not undo it", async () => {
    screen.narrow = true; const one = live([over, login], ""), { main } = await one.start(); screenOf(one, main); one.turn(true);
    one.scrollTo(0, 300); one.scroll(one.page); one.turn(false); expect(one.list.scrollTop).toBe(300);
    // The page scrolls the task there, and the list goes on by itself.
    one.scrollTo(0, 900); one.scroll(one.page); one.list.scrollTop = 420; one.scroll(one.list); one.turn(true); expect(one.web.y).toBe(420);
    // Chosen beside the list, turned and closed, in each way.
    for (const way of ["close", "back"]) { one.turn(false); one.list.scrollTop = 420; one.scroll(one.list); one.scrollTo(0, 0); one.to("shop.over"); one.turn(true); if (way === "close") one.close(); else one.step(-1); expect([way, one.web.y]).toEqual([way, 420]); }
    // A list that got short behind the panel comes back to where it was.
    one.to("eval"); one.scrollTo(0, 10); one.scroll(one.page); one.close(); expect(one.web.y).toBe(420);
  });
  it("gives the keys to the task after a choice with the mouse, and leaves them in the list after one with the keyboard", async () => {
    screen.narrow = false; const one = live([over, login], ""), { main } = await one.start(), focused: unknown[] = []; one.settle(); screenOf(one, main); const row = { closest: (which: string) => (which === ".past" ? {} : null) }, other = { closest: () => null };
    main.ref.current = { ...main.ref.current, querySelector: (which: string) => (which === ".in-place > div" ? { focus: (how: unknown) => focused.push(how) } : null) };
    const click = (detail: number, target: object) => { one.turn().aside.onClick?.({ detail, target }); return focused.splice(0); };
    expect([click(1, row), click(0, row), click(1, other)]).toEqual([[{ preventScroll: true }], [], []]); screen.narrow = true; expect(click(1, row)).toEqual([]);
  });
  it("keeps a lesson that is being written when what shows it closes, until it is decided or cancelled", async () => {
    const given = { item: item("draft"), state: state(), onDecide }, open = () => { Object.assign(play, { at: 0, kept: [], due: [] }); return look(); };
    const look = () => { const parts: Record<string, any>[] = [], walk = (node: ReactNode) => { if (Array.isArray(node)) node.forEach(walk); else if (isValidElement<Record<string, any>>(node)) { parts.push({ type: node.type, ...node.props }); walk(node.props.children); } }; play.on = true; play.at = 0; try { walk(One(given)); } finally { play.on = false; } for (const run of play.due.splice(0)) run(); return { area: parts.find(({ type }) => type === "textarea"), press: (words: string) => { parts.find(({ type, children }) => type === "button" && children === words)!.onClick(); return look(); } }; };
    let now = open().press("Edit"); expect(now.area!.autoFocus).toBe(true); now.area!.onChange({ target: { value: "Mine" } }); look();
    now = open(); expect([now.area!.value, now.area!.autoFocus]).toEqual(["Mine", false]);
    now.press("Everywhere"); now = open(); expect(now.area!.value).toBe("Mine"); now = now.press("Cancel"); expect(now.area!.value).toBe("Mine");
    // The cursor does not jump to a text that comes back, and goes to one that was just opened.
    now = now.press("Cancel"); expect(now.press("Edit").area!.autoFocus).toBe(true); look().press("Cancel"); expect(open().area).toBeUndefined();
  });
});
