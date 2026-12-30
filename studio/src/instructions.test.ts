import { describe, expect, it } from "vitest";
import starter from "../data/default-flow.json";
import { instructionWords } from "./labels";
import { findAgent, patchAgent, patchStep, place, type Changes, type Flow, type Member, type Project } from "./model";

const flow = starter as unknown as Flow, none: Changes = { agents: {}, added: [] };
const member = { id: "m", name: "OpenSpec", instructions: "Who I am." } as Member;
const project = (changes: Partial<Changes> = {}) => ({ name: "Acme", changes: { ...none, ...changes } }) as Project;
const words = (now: Flow, given: { project?: Project; member?: Member; skills?: number } = {}) => instructionWords({ flow: now, agent: findAgent(now, "qa")!, project: given.project ?? null, member: given.member, skills: given.skills ?? 1 });
const named = patchAgent(patchStep(flow, "qa", { name: "Check" }), "qa", { name: "OpenSpec", instructions: "Here you check." });
const benched = place(named, findAgent(named, "qa")!, { bench: true });

describe("the words of the Instructions tab", () => {
  it("names the step, and says that both texts are read", () => {
    expect(words(named, { member, skills: 2 })).toEqual({
      reads: "OpenSpec reads both texts before it starts, and before its skills.", title: "Only in Check, in this flow",
      about: "An instruction for OpenSpec in this step. In another step it can have a different one.", example: "What OpenSpec does in Check.",
    });
  });
  it("does not speak of a second text or a skill that is not there", () => {
    const reads = "OpenSpec reads this before it starts, and before its skill.";
    expect(words(named).reads).toBe(reads);
    expect(words(named, { member: { ...member, instructions: " \n" } }).reads).toBe(reads);
    expect(words(patchAgent(named, "qa", { instructions: " " }), { member }).reads).toBe(reads);
    expect(words(named, { skills: 0 }).reads).toBe("OpenSpec reads this before it starts.");
  });
  it("says that nobody else reads it when the agent is not a teammate", () => {
    expect(words(named).about).toBe("An instruction for OpenSpec in this step. No other agent reads it.");
  });
  it("names no step on the bench", () => {
    expect(words(benched, { member })).toMatchObject({ title: "Only in this flow", about: "An instruction for OpenSpec in this flow. In another flow it can have a different one.", example: "Tell this agent what to do." });
    expect(words(benched, { project: project({ agents: { qa: { instructions: "x" } } }) }).title).toBe("Only in Acme");
  });
  it("says that a text counts only in a project when the project really has its own", () => {
    const title = (changes?: Partial<Changes>) => words(named, { project: project(changes) }).title;
    expect(title()).toBe("Only in Check, in this flow");
    expect(title({ agents: { qa: { edits: true } } })).toBe("Only in Check, in this flow");
    expect(title({ agents: { qa: { instructions: "" } } })).toBe("Only in Check, in Acme");
    expect(title({ added: [findAgent(named, "qa")!] })).toBe("Only in Check, in Acme");
    expect(words(named, { project: project() }).about).toBe("An instruction for OpenSpec in this step. No other agent reads it. What you write here counts only in Acme.");
  });
  it("still reads well while the name is empty", () => {
    const { reads, about } = words(patchAgent(named, "qa", { name: "" }));
    expect([reads, about]).toEqual(["This agent reads this before it starts, and before its skill.", "An instruction for this agent in this step. No other agent reads it."]);
  });
});
