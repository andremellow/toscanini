import type { Agent, CatalogSkill, Changes, Flow, Member, Project, SkillRef } from "../../studio/src/model";
export function applyChanges(base: Flow, changes: Changes): Flow;
export function keepChosen<F extends Flow>(old: Flow, now: F): F;
/** A flow that a project follows, with the text it had then, what is changed only there, and the types of work that use it. */
export type Place = { types: string[]; flow: string; base: Flow; changes: Changes };
type Placed = Pick<Project, "types" | "flow" | "base" | "changes"> & { others?: Place[] };
export function isChanged(place: Pick<Place, "changes">): boolean;
/** The changed flows that wait in `others` because the main flow lost all their types. No other function here gives them. */
export function waitingIn(project: Placed): Place[];
export function placesOf(project: Placed): Place[];
export function keepChosenIn<P extends Placed>(old: Placed, now: P): P;
export function follows(project: { flow: string; others?: { flow: string }[] }, id: string): boolean;
export function placeFor(project: Placed, type: string | null): Place;
export function withPlace<P extends Placed>(project: P, flow: string, place: Pick<Place, "base" | "changes">): P;
/** The only valid form. The types that something waits for are always on. */
export function tidyPlaces<P extends Placed>(project: P): P;
/** The types that are on, without the ones that something waits for, as the files of the project say them. */
export function typesOn(project: Placed): string[] | null;
export function mapAgents(flow: Flow, change: (agent: Agent) => Agent): Flow;
export function personOf(member: Pick<Agent, "name" | "color" | "face" | "about" | "skill" | "skills" | "more">): Pick<Agent, "name" | "color" | "face" | "about" | "skill" | "skills" | "more">;
export const REST: "rest";
/** A skill and when it counts: "" is always, a technology is only there, REST is where no skill for a technology fits. */
export type Following = { skill: SkillRef; for: string };
type Skilled = Pick<Agent, "skill" | "skills" | "more"> & { when?: Agent["when"] };
export function skillsOf(agent: Skilled): Following[];
export function withSkills(list: Following[]): Pick<Agent, "skill" | "skills" | "more">;
export function skillKey(skill: Pick<SkillRef, "id" | "sha">): string;
export function eachOnce<S extends SkillRef>(skills: S[]): S[];
export function following(agent: Skilled, technologies: string[]): Following[];
export function skillsFor(agent: Skilled, technologies: string[]): SkillRef[];
export type Suggestion = { agent: Agent; technology: string; skill: CatalogSkill };
export function suggestions(flow: Flow, technologies: string[], recommended: Record<string, string>, catalog: CatalogSkill[]): Suggestion[];
export function withSuggestion(agent: Skilled, suggestion: Pick<Suggestion, "technology" | "skill">): Pick<Agent, "skill" | "skills" | "more">;
export function dress<F extends Flow>(flow: F, members: Member[]): F;
export function dressProject(project: Project, members: Member[]): Project;
export function whole(agent: Agent, members: Member[]): Agent;
export function apart(agent: Agent, members: Member[]): Agent;
