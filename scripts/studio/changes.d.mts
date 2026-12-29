import type { Agent, Changes, Flow, Member, Project, SkillRef } from "../../studio/src/model";
export function applyChanges(base: Flow, changes: Changes): Flow;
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
export function dress<F extends Flow>(flow: F, members: Member[]): F;
export function dressProject(project: Project, members: Member[]): Project;
export function whole(agent: Agent, members: Member[]): Agent;
export function apart(agent: Agent, members: Member[]): Agent;
