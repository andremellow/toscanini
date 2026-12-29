import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import starter from "../data/default-flow.json";
import type { Around, Flow } from "./model";

vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} });
vi.stubGlobal("innerWidth", 1400);
vi.stubGlobal("document", { body: { getBoundingClientRect: () => ({ width: 1 }), offsetWidth: 1 } });
const { Beside } = await import("./BeforeAfter"), { StepPanel } = await import("./StepPanel"), { sidesOf } = await import("./Canvas"), { Column } = await import("./Column"), { FlowPeek } = await import("./Flows");
const flow = starter as unknown as Flow, nothing = () => {}, saving = { status: "" as const, auto: true, setAuto: nothing, save: nothing, discard: nothing };

/** The first element of a kind in what a component draws. */
const inside = (node: unknown, kind: string): ReactElement<Record<string, any>> | undefined => {
  if (Array.isArray(node)) { for (const one of node) { const found = inside(one, kind); if (found) return found; } return; }
  const element = node as ReactElement<Record<string, any>> | null;
  return !element?.props ? undefined : element.type === kind || element.props.type === kind ? element : inside(element.props.children, kind);
};

describe("what comes before and after, on the screen", () => {
  it("saves each part, and nothing when all are empty", () => {
    const saved: (Around | undefined)[] = [], draw = (value?: Around) => Beside({ side: "after", of: "Build", readers: "", fails: "It goes back.", value, onChange: (next) => saved.push(next) });
    inside(draw(), "textarea")!.props.onChange({ target: { value: "Look again" } });
    inside(draw({ text: "a" }), "checkbox")!.props.onChange({ target: { checked: true } });
    inside(draw({ tests: true }), "checkbox")!.props.onChange({ target: { checked: false } });
    expect(saved).toEqual([{ text: "Look again" }, { text: "a", tests: true }, undefined]);
    expect(renderToStaticMarkup(draw({ tests: true }))).toContain("asks you once");
    expect(renderToStaticMarkup(draw({ text: "a" }))).not.toContain("asks you once");
  });
  it("shows a step in the order it happens, and where a failure goes", () => {
    const draw = (id: string) => renderToStaticMarkup(createElement(StepPanel, { flow, step: flow.steps.find((step) => step.id === id)!, saving, onEdit: nothing, onAgent: nothing, onClose: nothing }));
    const build = draw("build"), places = ["Before Build", "Developer</strong>", "After Build", "Wait for my OK"].map((text) => build.indexOf(text));
    expect(places.every((at, index) => at > (places[index - 1] ?? 0))).toBe(true);
    expect(build).toContain("the task goes back to Build and comes through every step after it again");
  });
  it("marks the step in the drawing, and warns before a flow with commands is brought in", () => {
    const build = flow.steps.find((step) => step.id === "build")!, quiet = { ...flow, steps: flow.steps.map((step) => ({ ...step, after: undefined })) };
    expect(sidesOf(build)).toEqual(["After: the project's tests"]);
    expect(renderToStaticMarkup(createElement(Column, { flow, project: null, task: { type: null, technologies: null, files: null }, running: -1, type: null, selected: null, onSwitch: nothing, onSelect: nothing, onAdd: nothing, onMove: nothing, onMode: nothing, onStep: nothing, onMoveStep: nothing }))).toContain("After: the project&#x27;s tests");
    const peek = (one: Flow) => renderToStaticMarkup(createElement(FlowPeek, { flow: one }));
    expect(peek(flow)).toContain("after you allow each one on that computer"); expect(peek(flow)).toContain("After Build: the project&#x27;s tests");
    expect(peek(quiet)).not.toContain("after you allow");
  });
});
