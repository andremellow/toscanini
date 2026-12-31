import { createElement, isValidElement, useState, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import complete from "../data/default-flow.json";
import small from "../data/small-team-flow.json";
import { api, type State } from "./api";
import { bare, NO_CHANGES, views, type Flow, type Project, type SavedFlow, type View } from "./model";

vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
// Without a browser there is no screen to measure.
vi.mock("./ui", async (real) => ({ ...(await real<typeof import("./ui")>()), usePhone: () => false }));
vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} });
vi.stubGlobal("document", { activeElement: null });
const { FlowPage } = await import("./App"), { BlocksDialog } = await import("./FlowDialogs"), { FlowPeek, FlowSettings, NewFlow } = await import("./Flows");

type Part = ReactElement<Record<string, any>>;
const nothing = () => {}, later = async () => {};
const partsIn = (node: ReactNode): Part[] => (Array.isArray(node) ? node.flatMap(partsIn) : isValidElement<Record<string, any>>(node) ? [node, ...partsIn(node.props.children)] : []);
const wordsOf = (node: ReactNode): string => (Array.isArray(node) ? node.map(wordsOf).join("") : isValidElement<Record<string, any>>(node) ? wordsOf(node.props.children) : typeof node === "string" || typeof node === "number" ? String(node) : "");
const button = (parts: Part[], words: string | RegExp) => parts.find(({ type, props }) => type === "button" && (typeof words === "string" ? wordsOf(props.children) === words : words.test(wordsOf(props.children))))!;
/** Does one thing after another in what a component gives to the page, which is drawn again after each. Only the component itself runs, because a dialog needs a browser. */
function act(component: () => ReactNode, steps: ((parts: Part[]) => void)[]) {
  let last: Part[] = [];
  renderToStaticMarkup(createElement(() => {
    const [turn, setTurn] = useState(0);
    last = partsIn(component());
    if (turn < steps.length) { steps[turn](last); setTurn(turn + 1); }
    return null;
  }));
  return last;
}

const { blocks: _, rounds: __, ...rest } = complete as unknown as Flow, old: Flow = rest;
const saved = (flow: Flow): SavedFlow => ({ ...flow, id: "f", rev: 1, project: "" });
/** The page of a flow, or of a project that follows it, which keeps what is changed in it as the page around it does. */
function page(flow: SavedFlow, base: Flow | null, steps: ((parts: Part[]) => void)[]) {
  const project = { id: "shop", rev: 1, name: "Shop", path: "", areas: [], types: null, flow: flow.id, base, changes: NO_CHANGES } as unknown as Project;
  let now: { flow: SavedFlow; project: View | null } = { flow, project: base && views(project)[0] };
  const state = { projects: base ? [project] : [], flows: [flow], members: [], catalog: { skills: [] } } as unknown as State;
  const parts = act(() => {
    const [kept, setKept] = useState(now); now = kept;
    const put = (next: typeof now) => setKept(next);
    return FlowPage({ version: 0, team: {} as never, saving: { status: "", auto: true, setAuto: nothing, save: nothing, discard: nothing }, state, ...kept, onFlow: (_, next) => put({ ...kept, flow: { ...kept.flow, ...next } }), onView: (view) => put({ ...kept, project: view }), onType: nothing, reload: later, go: nothing });
  }, steps);
  return { parts, now, dialog: parts.find(({ type }) => type === BlocksDialog)?.props };
}
const open = (parts: Part[]) => button(parts, /^Sends back/).props.onClick();
const pick = (patch: Pick<Flow, "blocks" | "rounds">) => (parts: Part[]) => parts.find(({ type }) => type === BlocksDialog)!.props.onEdit(patch);
const undo = (parts: Part[]) => button(parts, "Undo").props.onClick();

describe("situation 14: what sends a task back, on the page of a flow", () => {
  it("says the choice on the button, which opens the dialog, and saves what is picked", () => {
    const { parts, now, dialog } = page(saved(old), null, [open, pick({ blocks: "P1" }), pick({ rounds: 2 })]);
    expect(wordsOf(button(page(saved(old), null, []).parts, /^Sends back/))).toBe("Sends back everything, asks after 3 in a step");
    expect(wordsOf(button(parts, /^Sends back/))).toBe("Sends back only P1, up to 2 times");
    expect(dialog).toMatchObject({ shared: null, flow: { blocks: "P1", rounds: 2 } });
    expect([now.flow.blocks, now.flow.rounds]).toEqual(["P1", 2]);
  });
  it("does not count the first choice as a step of undo, and counts the next ones", () => {
    const first = page(saved(old), null, [open, pick({ blocks: "P1" }), pick({ rounds: 2 })]);
    expect(button(first.parts, "Undo").props.disabled).toBe(true);
    const next = page(saved(old), null, [open, pick({ blocks: "P1" }), pick({ blocks: "P2" })]);
    expect(button(next.parts, "Undo").props.disabled).toBe(false);
    expect(page(saved(old), null, [open, pick({ blocks: "P1" }), pick({ blocks: "P2" }), undo]).now.flow.blocks).toBe("P1");
  });
  it("keeps the choice when an edit from before it is undone", () => {
    const settings = (parts: Part[]) => button(parts, "Name and icon").props.onClick(), rename = (parts: Part[]) => parts.find(({ type }) => type === FlowSettings)!.props.onEdit({ name: "Edited" });
    expect(page(saved(old), null, [settings, rename]).now.flow.name).toBe("Edited");
    const { now } = page(saved(old), null, [settings, rename, open, pick({ blocks: "P1" }), undo]);
    expect([now.flow.name, now.flow.blocks]).toEqual([old.name, "P1"]);
  });
  it("keeps in a project the choice that an update brought, when the update is undone", () => {
    const update = (parts: Part[]) => button(parts, "Update this project").props.onClick(), flow = saved({ ...old, name: "Newer", blocks: "P1", rounds: 5 });
    expect(page(flow, bare(old), [update]).now.project!.base).toMatchObject({ name: "Newer", blocks: "P1", rounds: 5 });
    expect(page(flow, bare(old), [update, undo]).now.project!.base).toMatchObject({ name: old.name, blocks: "P1", rounds: 5 });
  });
  it("shows what a project runs now, and only to look at, with the way to its flow", () => {
    const { parts, dialog } = page(saved({ ...old, blocks: "P1", rounds: 5 }), { ...bare(old), blocks: "P2", rounds: 3 }, [open]);
    expect(wordsOf(button(parts, /^Sends back/))).toBe("Sends back P1 and P2, up to 3 times");
    expect(dialog).toMatchObject({ shared: { id: "f" }, flow: { blocks: "P2", rounds: 3 } });
  });
  it("lets a flow made only for one project be changed there", () => {
    expect(page({ ...saved(old), project: "shop" }, old, [open]).dialog!.shared).toBeNull();
  });
});

describe("the dialog of what sends a task back", () => {
  const draw = (flow: Flow, shared: SavedFlow | null = null) => {
    const picked: object[] = [], parts = partsIn(BlocksDialog({ flow, shared, onEdit: (patch) => picked.push(patch), onClose: nothing }));
    return { parts, picked, options: parts.filter(({ type }) => type === "option").map(({ props }) => wordsOf(props.children)), radios: parts.filter(({ props }) => props.type === "radio"), select: parts.find(({ type }) => type === "select") };
  };
  it("shows an old flow as it works, and the old limit leaves the list after a choice", () => {
    const { radios, select, options } = draw(old), after = draw({ ...old, blocks: "P2", rounds: 0 });
    expect(radios.map(({ props }) => props.checked)).toEqual([false, false, true]);
    expect([select!.props.value, options[0], options.length]).toEqual(["", "3 rejections in the same step", 12]);
    expect(after.radios.map(({ props }) => props.checked)).toEqual([false, true, false]);
    expect([after.select!.props.value, after.options[0], after.options[1], after.options.length]).toEqual([0, "Always ask me", "1 time", 11]);
  });
  it("saves the level of each option and the number that was picked", () => {
    const { parts, picked, radios, select } = draw(old);
    expect(parts.filter(({ type }) => type === "strong").map(({ props }) => wordsOf(props.children))).toEqual(["Only P1", "P1 and P2", "Everything"]);
    radios.forEach(({ props }) => props.onChange()); select!.props.onChange({ target: { value: "0" } });
    expect(picked).toEqual([{ blocks: "P1" }, { blocks: "P2" }, { blocks: "P3" }, { rounds: 0 }]);
  });
  it("has nothing to change in a project, and links to the flow", () => {
    const { parts, radios, select } = draw({ ...old, blocks: "P2", rounds: 3 }, saved(old));
    expect([radios.length, select, parts.find(({ type }) => type === "a")!.props.href]).toEqual([0, undefined, "#/flow/f"]);
    expect(wordsOf(parts)).toContain("A task goes back for P1 and P2 problems");
  });
});

describe("a flow before it is made", () => {
  it("starts from scratch with P1 and P2, and 3 times", async () => {
    const create = vi.spyOn(api, "createFlow").mockResolvedValue(saved(old));
    const state = { projects: [], flows: [saved(old)], members: [], community: [], ready: { small, complete } } as unknown as State;
    act(() => NewFlow({ state, from: { start: "small" }, reload: later, onClose: nothing, onDone: nothing }), [
      (parts) => button(parts, /^From scratch/).props.onClick(),
      (parts) => parts.find(({ props }) => props["aria-label"] === "Name of the flow")!.props.onChange({ target: { value: "Mine" } }),
      (parts) => parts.find(({ type }) => type === "form")!.props.onSubmit({ preventDefault: nothing }),
    ]);
    expect(create).toHaveBeenCalledOnce();
    expect(create.mock.calls[0][0]).toMatchObject({ name: "Mine", steps: [], blocks: "P2", rounds: 3 });
  });
  it("says what sends a task back in the look inside", () => {
    const peek = (flow: Flow) => renderToStaticMarkup(createElement(FlowPeek, { flow }));
    expect(peek({ ...old, blocks: "P1", rounds: 2 })).toContain("A task goes back for P1 problems, and what is less serious goes to the report. After it went back 2 times it asks you.");
    expect(peek(old)).toContain("After 3 rejections in the same step it asks you.");
  });
});
