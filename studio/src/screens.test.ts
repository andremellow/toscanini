import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import starter from "../../tests/fixtures/default-flow-0.10.8.json";
import type { Activity, State } from "./api";
import { bare, chooseFlow, leaving, leftBehind, live, missesFlow, moveMain, NO_CHANGES, oneFlow, patchAgent, removeType, takenAway, views, viewFor, whyKept, withPlace, type Changes, type Flow, type Project, type SavedFlow } from "./model";

// The screens as functions, with nothing but their own state: what a click does, and what they draw after it. Without a browser there are no effects.
const stage = vi.hoisted(() => ({ on: false, at: 0, kept: [] as unknown[] }));
vi.mock("react", async (load) => {
  const real = await load<typeof import("react")>(), given = <T>(first: () => T) => { const at = stage.at++; if (!(at in stage.kept)) stage.kept[at] = first(); return at; };
  const acts = {
    useState: (first: unknown) => { const at = given(() => (typeof first === "function" ? first() : first)); return [stage.kept[at], (next: unknown) => { stage.kept[at] = typeof next === "function" ? next(stage.kept[at]) : next; }]; },
    useRef: (current: unknown) => stage.kept[given(() => ({ current }))], useMemo: (make: () => unknown) => make(), useCallback: (made: unknown) => made, useEffect: () => {}, useSyncExternalStore: (_: unknown, now: () => unknown) => now(),
  };
  return { ...real, ...Object.fromEntries(Object.entries(acts).map(([name, act]) => [name, (...all: unknown[]) => (stage.on ? (act as Function)(...all) : (real as unknown as Record<string, Function>)[name](...all))])) };
});
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} });
vi.stubGlobal("document", { activeElement: null });
const { FlowPage } = await import("./App"), { Row } = await import("./Projects"), { Flows } = await import("./Flows"), { ApplyDialog, Leaving } = await import("./FlowDialogs"), { TypeDialog } = await import("./TypeDialog"), { Confirm } = await import("./ui");

type Drawn = ReactElement<Record<string, any>>;
const all = (node: unknown): Drawn[] => (Array.isArray(node) ? node.flatMap(all) : (node as Drawn | null)?.props ? [node as Drawn, ...all((node as Drawn).props.children)] : []);
const words = (node: unknown): string => (Array.isArray(node) ? node.map(words).join("") : typeof node === "string" || typeof node === "number" ? String(node) : (node as Drawn | null)?.props ? words((node as Drawn).props.children) : "");
/** A screen that stays open: each look draws it again with what it has now. */
function open<P extends object>(screen: (props: P) => unknown, props: () => P) {
  const kept: unknown[] = [];
  const draw = () => { Object.assign(stage, { on: true, at: 0, kept }); try { return all(screen(props())); } finally { stage.on = false; } };
  const button = (name: string) => draw().find((one) => one.type === "button" && (one.props["aria-label"] === name || words(one) === name));
  return { draw, button, has: (kind: unknown) => draw().find((one) => one.type === kind), press: (name: string) => button(name)!.props.onClick(), text: () => words(draw()[0]) };
}

const base = starter as unknown as Flow, nothing = () => {}, later = async () => {};
const saved = (id: string, value = base, project = ""): SavedFlow => ({ ...bare(value), id, rev: 1, name: id, project });
const main = saved("Main"), hunt = saved("Bug hunt", patchAgent(base, "developer", { instructions: "Hunt it." })), tiny = saved("Tiny", patchAgent(base, "developer", { instructions: "Be quick." }));
const some = (many: number): Changes => ({ agents: Object.fromEntries(["developer", "qa", "spec"].slice(0, many).map((id) => [id, { about: "Only here" }])), added: [] });
const plain = (id: string): Project => ({ id, rev: 1, name: id, path: `/${id}`, areas: [], types: null, flow: "Main", base: bare(main), changes: NO_CHANGES });
/** A project where this flow serves these types, with changes made only there. */
const using = (id: string, flow: SavedFlow, types = ["bug-fix"], many = 1) => { const given = types.reduce((now, type) => chooseFlow(now, type, flow), plain(id)); return withPlace(given, flow.id, { base: bare(flow), changes: some(many) }); };
const shop = using("shop", hunt), blog = using("blog", tiny), less = { ...saved("Main", removeType(main, "bug-fix")), rev: 2 };
const taken = (project: Project) => withPlace(project, "Main", { base: bare(less), changes: NO_CHANGES });
const stateOf = (projects: Project[], flows: SavedFlow[]) => ({ web: false, projects, flows, members: [], lessons: [], skills: [], catalog: { checked: "", skills: [] }, community: [], recommended: {}, ready: { small: base, complete: base }, sync: { on: false, changed: 0, problem: "", retry: false } }) as unknown as State;
const ONLY = (project: string, flow: string) => `The changes made only in ${project}, in ${flow}, do not come along.`, WAIT = " They wait in Projects, and count again when the type of work comes back.";

/** The page of a flow, alone or in a project, with what it saves. */
function page(projects: Project[], flows: SavedFlow[], flowId: string, project = "") {
  const now = { projects, flows }, turned: string[][] = [];
  const screen = open(FlowPage, () => ({ version: 0, team: {} as never, saving: { status: "" as const, auto: true, setAuto: nothing, save: nothing, discard: nothing }, state: stateOf(now.projects, now.flows), flow: now.flows.find(({ id }) => id === flowId)!, project: project ? now.projects.filter(({ id }) => id === project).flatMap(views).find((view) => view.flow === flowId)! : null,
    onFlow: (id: string, flow: Flow) => { now.flows = now.flows.map((one) => (one.id === id ? { ...one, ...flow } : one)); now.projects = now.projects.map((one) => live(one, now.flows)); }, onView: (view: Project) => { now.projects = now.projects.map((one) => (one.id === view.id ? withPlace(one, view.flow, view) : one)); }, onType: (...given: string[]) => { turned.push(given); }, reload: later, go: nothing }) as never);
  return { ...screen, now, turned };
}
/** The row of a project, with what it saves. */
function row(project: Project, flows = [main, hunt, tiny]) {
  const now = { project, saves: 0 };
  const screen = open(Row, () => ({ state: stateOf([now.project], flows), project: now.project, settle: async () => true, reload: later, onProject: (_: string, change: (project: Project) => Project) => { now.project = change(now.project); now.saves += 1; } }));
  const pick = (label: string, value: string) => screen.draw().find((one) => one.type === "select" && one.props["aria-label"] === label)!.props.onChange({ target: { value } });
  return { ...screen, now, pick };
}

describe("before the changes made only in a project stop counting", () => {
  it("asks in Update this project, and with a yes they wait until the type is back", () => {
    const { now, press, has, button } = page([shop], [less, hunt], "Main", "shop");
    press("Update this project");
    expect(has(Leaving)!.props).toMatchObject({ title: "Update shop?", action: "Update", texts: [ONLY("shop", "Bug hunt") + WAIT] });
    has(Leaving)!.props.onStay();
    expect([now.projects, has(Leaving)]).toEqual([[shop], undefined]);
    press("Update this project"); has(Leaving)!.props.onYes();
    expect([views(now.projects[0]).map(({ flow }) => flow), now.projects[0].others, has(Leaving), button("Update this project")]).toEqual([["Main"], shop.others, undefined, undefined]);
    press("Undo");
    expect(views(now.projects[0])).toEqual(views(shop));
  });
  it("asks nothing in Update this project when another type still uses the flow, or nothing was changed there", () => {
    for (const calm of [using("shop", hunt, ["bug-fix", "production-bug"]), using("shop", hunt, ["bug-fix"], 0)]) {
      const { now, press, has } = page([calm], [less, hunt], "Main", "shop");
      press("Update this project");
      expect([has(Leaving), views(now.projects[0])[0].base.types.length]).toEqual([undefined, less.types.length]);
    }
  });
  it("asks once in Apply to projects, only about the ones that are chosen, and Stay goes back to the list", () => {
    const applied: string[][] = [], calm = plain("api"), { press, has, now } = page([shop, blog, calm], [less, hunt, tiny], "Main");
    press("Apply to projects");
    const given = has(ApplyDialog)!.props, list = open(ApplyDialog, () => ({ ...given, onApply: (ids: string[]) => { applied.push(ids); } }) as never), send = () => list.has("form")!.props.onSubmit({ preventDefault: nothing });
    const tick = (name: string) => list.draw().find((one) => one.type === "label" && words(one).startsWith(name))!.props.children[0].props.onChange();
    expect(list.draw().filter(({ type }) => type === "label").map(words)).toEqual(["shop For New feature, Small fix and Production bug. Gets everything.", "blog For New feature, Small fix and Production bug. Gets everything.", "api Gets everything."]);
    send();
    expect(list.has(Leaving)!.props).toMatchObject({ title: "Apply to shop, blog and api?", action: "Apply", texts: [ONLY("shop", "Bug hunt") + WAIT, ONLY("blog", "Tiny") + WAIT] });
    list.has(Leaving)!.props.onStay();
    expect([applied, list.has(Leaving)]).toEqual([[], undefined]);
    tick("blog"); send(); expect(list.has(Leaving)!.props.texts).toEqual([ONLY("shop", "Bug hunt") + WAIT]);
    list.has(Leaving)!.props.onYes(); expect(applied).toEqual([["shop", "api"]]);
    list.has(Leaving)!.props.onStay(); tick("shop"); send(); expect([applied.at(-1), list.has(Leaving)]).toEqual([["api"], undefined]);
    given.onApply(["shop"]);
    expect(now.projects.map((project) => project.base.types.length)).toEqual([3, 4, 4]);
  });
  it("lets nobody delete a type of the main flow of a project while it has another flow, so Projects asks first", () => {
    const own = saved("Own", base, "shop"), mine = live(moveMain(chooseFlow(plain("shop"), "bug-fix", hunt), own), [own]), { draw, press, has, now } = page([mine], [own, hunt], "Own", "shop");
    expect(draw().filter((one) => one.props.className === "chip").map(words)).toEqual(["Any work", "New feature", "Small fix", "Production bug"]);
    press("Small fix"); press("Rename or delete"); has(TypeDialog)!.props.onDelete();
    expect([now.flows[0].types.length, views(now.projects[0]).map(({ flow }) => flow)]).toEqual([3, ["Own", "Bug hunt"]]);
  });
  it("asks in Projects with the word of what was asked", () => {
    const cases: [(screen: ReturnType<typeof row>) => void, string, string][] = [
      [({ pick }) => pick("Flow for Bug fix in shop", "Tiny"), "Move Bug fix to Tiny in shop?", "Move"], [({ pick }) => pick("Flow for Bug fix in shop", "off"), "Turn off Bug fix in shop?", "Turn off"],
      [({ press }) => press("Use one flow for everything in shop"), "Use one flow for everything in shop?", "Use one flow"],
    ];
    for (const [ask, title, action] of cases) {
      const screen = row(shop);
      ask(screen);
      expect([screen.now.saves, screen.has(Leaving)!.props]).toEqual([0, expect.objectContaining({ title, action, texts: [ONLY("shop", "Bug hunt")] })]);
      screen.has(Leaving)!.props.onStay(); expect([screen.now.project, screen.has(Leaving)]).toEqual([shop, undefined]);
      ask(screen); screen.has(Leaving)!.props.onYes(); expect([screen.now.saves, viewFor(screen.now.project, "bug-fix").flow === "Bug hunt"]).toEqual([1, false]);
    }
    const one = row({ ...plain("shop"), changes: some(2) }); one.pick("Flow of shop", "Tiny");
    expect(one.has(Leaving)!.props.texts).toEqual(["The changes made only in shop do not come along."]);
    const pressed: string[] = [], buttons = all(Leaving({ title: "a", action: "Turn off", texts: ["b"], onYes: () => pressed.push("yes"), onStay: () => pressed.push("stay") })).filter(({ type }) => type === "button");
    expect(buttons.map(words)).toEqual(["Turn off", "Stay"]);
    buttons[1].props.onClick(); expect(pressed).toEqual(["stay"]);
    buttons[0].props.onClick(); expect(pressed).toEqual(["stay", "yes"]);
  });
  it("counts a flow as staying only with its changes, also when the main flow moves to it", () => {
    const flows = [main, hunt, tiny], solo = saved("Solo", removeType(tiny, "bug-fix"));
    expect(leftBehind(shop, moveMain(shop, hunt), flows)).toEqual(["Bug hunt"]);
    expect(leftBehind(taken(shop), moveMain(taken(shop), hunt), flows)).toEqual(["Bug hunt"]);
    expect(leftBehind(taken(shop), oneFlow(taken(shop)), flows)).toEqual(["Bug hunt"]);
    // One that goes on waiting was asked about already, and one that a type uses again comes with its changes.
    expect(leftBehind(taken(shop), moveMain(taken(shop), solo), [...flows, solo])).toEqual([]);
    expect(leftBehind(taken(shop), chooseFlow(taken(shop), "small-fix", hunt), flows)).toEqual([]);
    // Both leave, and only one waits.
    const two = withPlace(shop, "Main", { base: bare(main), changes: some(1) });
    expect(leftBehind(two, moveMain(two, solo), [...flows, solo])).toEqual(["Main", "Bug hunt"]);
    expect(leaving(two, moveMain(two, solo), [...flows, solo])).toBe("The changes made only in shop, in Main and Bug hunt, do not come along. The ones in Bug hunt wait in Projects, and count again when the type of work comes back.");
  });
});

describe("the row of a project", () => {
  it("has one line for what waits, only when something does, and lets go of it after a yes", () => {
    for (const calm of [plain("shop"), shop, taken(using("shop", hunt, ["bug-fix"], 0))]) expect(row(calm).button("Discard what waits in shop")).toBeUndefined();
    const { now, press, has, text } = row(taken(shop));
    expect(text()).toContain("WaitingBug hunt with 1 change only here, until the main flow has Bug fix againDiscard");
    expect(text()).toContain("All types use this flow");
    expect(views(now.project)[0]).toMatchObject({ types: null, work: null });
    press("Discard what waits in shop"); expect(has(Confirm)!.props).toMatchObject({ title: "Discard what waits in shop?", action: "Discard" });
    has(Confirm)!.props.onClose(); expect([now.saves, has(Confirm)]).toEqual([0, undefined]);
    press("Discard what waits in shop"); has(Confirm)!.props.onYes();
    expect([now.project.others, text().includes("Waiting")]).toEqual([[], false]);
    // What waits keeps its flow from being deleted, and the page says why.
    expect([whyKept(hunt, [main, hunt], [taken(shop)]), whyKept(hunt, [main, hunt], [now.project])]).toEqual(["shop has changes in it that wait for a type of work. Discard them in Projects first, then you can delete this one.", ""]);
    expect([whyKept(hunt, [main, hunt], [shop]).slice(0, 13), whyKept(main, [main], [])]).toEqual(["shop uses it.", "It is your only flow, so it stays."]);
  });
  it("has one alert with what does not count in its types.json, word for word, and nothing without it", () => {
    const now: Activity[string] = { missing: false, installed: true, last: null };
    const drawn = (more: Partial<Activity[string]> | null) => renderToStaticMarkup(createElement(Row, { state: stateOf([shop], [main, hunt]), project: shop, now: more ? { ...now, ...more } : undefined, settle: async () => true, reload: later, onProject: nothing }));
    const alerts = (html: string) => html.match(/<[^>]*role="alert"[^>]*>.*?<\/p>/g) ?? [];
    expect([null, {}].map((more) => alerts(drawn(more)))).toEqual([[], []]);
    const unused = ['"Twice" does not count for Bug fix: already given to "Bug hunt", earlier in the file.', '"<b>Late</b>" does not count: it has no type of work.'];
    const said = '<p class="problem" role="alert">Changed by hand in .toscanini/flows/types.json: &quot;Twice&quot; does not count for Bug fix: already given to &quot;Bug hunt&quot;, earlier in the file. &quot;&lt;b&gt;Late&lt;/b&gt;&quot; does not count: it has no type of work.</p>';
    expect(alerts(drawn({ unused }))).toEqual([said]);
    // It is about the file, so it stays beside what the repository runs.
    const both = drawn({ unused, repository: { name: "Theirs", mark: "m", flow: "", flowRev: 0, flows: [], rev: 1, replaces: [] } });
    expect([alerts(both), both.includes("Its repository runs Theirs")]).toEqual([[said], true]);
  });
  it("says that what was changed only there goes with the project, in the flow of a type and in one that waits too", () => {
    const own = saved("Own", base, "shop"), gone = (project: Project) => takenAway(project, [main, hunt, own]);
    expect([plain("shop"), shop, taken(shop)].map(gone)).toEqual(["The flow made only for it goes with it.", ...Array(2).fill("The flow made only for it goes with it, and what you changed only there.")]);
  });
  it("loads again when the repository has a flow that came later, the main one or the one of a type", () => {
    const runs = (flow: string, type: string) => ({ name: "Main", flow, flowRev: 1, flows: [{ name: "x", types: [], flow: type, flowRev: 1 }] }), misses = (...theirs: Parameters<typeof missesFlow>[0]) => missesFlow(theirs, [main, hunt]);
    expect([misses(), misses(undefined, runs("Main", "Bug hunt")), misses(runs("", "")), misses(runs("New", "")), misses(undefined, runs("Main", "New"))]).toEqual([false, false, false, true, true]);
  });
  it("says which types do not use the flow, and keeps the last one on", () => {
    const off = (project: Project) => { const screen = row(project); if (screen.button(`Different flow for a type in ${project.name}`)) screen.press(`Different flow for a type in ${project.name}`); return screen.draw().filter((one) => one.type === "option" && one.props.value === "off").map((one) => Boolean(one.props.disabled)); };
    const but = (types: string[] | null) => /All types.*this flow/.exec(row({ ...plain("shop"), types }).text())![0];
    expect([but(null), but(["feature", "bug-fix", "production-bug"]), but(["feature", "production-bug"])]).toEqual(["All types use this flow", "All types but Small fix use this flow", "All types but Small fix and Bug fix use this flow"]);
    expect([off(plain("shop")), off({ ...plain("shop"), types: ["bug-fix"] }), off({ ...plain("shop"), types: ["bug-fix", "feature"] })]).toEqual([[false, false, false, false], [false, false, true, false], [false, false, false, false]]);
  });
  it("turns a type on when the main flow has none of the ones that are on, asks nothing and keeps what waits", () => {
    const project = { ...taken(shop), types: ["bug-fix"] }, { now, draw, press, pick, has } = row(project), rows = () => draw().filter((one) => one.type === "select").map((one) => [one.props["aria-label"], one.props.value]);
    press("Different flow for a type in shop");
    expect(rows()).toEqual(["New feature", "Small fix", "Production bug"].map((name) => [`Flow for ${name} in shop`, "off"]));
    pick("Flow for New feature in shop", "Main");
    expect([rows().map(([, value]) => value), has(Leaving), now.saves]).toEqual([["Main", "off", "off"], undefined, 1]);
    expect([now.project.types, now.project.others]).toEqual([["feature", "bug-fix"], shop.others]);
  });
  it("goes back to one flow for everything, with every type on, and asks nothing when nothing was changed", () => {
    const { now, press, has, button } = row({ ...using("shop", hunt, ["bug-fix"], 0), types: ["feature", "bug-fix"] });
    press("Use one flow for everything in shop");
    expect([now.project.others, now.project.types, now.saves, has(Leaving), Boolean(button("Different flow for a type in shop"))]).toEqual([[], null, 1, undefined, true]);
    const only = row(plain("shop")); only.press("Different flow for a type in shop"); only.press("Use one flow for everything in shop"); expect(only.now.saves).toBe(0);
  });
});

describe("the page of a flow", () => {
  const types = (screen: ReturnType<typeof page>) => { screen.press("Bug fix"); return [Boolean(screen.button("Type of work")), Boolean(screen.button("Rename or delete")), /Types are edited in the \w+ flow/.exec(screen.text())?.[0]]; };
  it("offers a new type of work only where it would show", () => {
    const own = saved("Own", base, "shop"), type = live(chooseFlow(plain("shop"), "bug-fix", own), [own]), whole = live(moveMain(plain("shop"), own), [own]);
    expect(types(page([type], [main, own], "Own", "shop"))).toEqual([false, false, "Types are edited in the main flow"]);
    expect(types(page([shop], [main, hunt], "Bug hunt", "shop"))).toEqual([false, false, "Types are edited in the shared flow"]);
    expect(types(page([whole], [main, own], "Own", "shop"))).toEqual([true, true, undefined]);
    expect(types(page([shop], [main, hunt], "Bug hunt"))).toEqual([true, true, undefined]);
    // A project that says which types it uses gets the new one too.
    const made = page([{ ...whole, types: ["feature", "bug-fix"] }], [main, own], "Own", "shop"); made.press("Type of work"); made.has(TypeDialog)!.props.onSave("Refactor", "");
    expect([made.turned, made.now.flows[1].types.at(-1)]).toEqual([[["shop", "refactor"]], { id: "refactor", name: "Refactor" }]);
  });
  it("links from the card of a flow to the project that changed something only there", () => {
    const drawn = renderToStaticMarkup(createElement(Flows, { state: stateOf([{ ...plain("blog"), changes: some(3) }, shop], [main, hunt]), settle: async () => true, reload: later, go: nothing }));
    expect(drawn).toContain('<p class="only-there"><a href="#/project/blog">blog</a>, with 3 changes only there</p>');
    expect(drawn).toContain('<p class="only-there">Used by <a href="#/project/shop/Bug hunt">shop</a> for Bug fix, with 1 change only there</p>');
  });
});
