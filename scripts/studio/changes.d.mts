import type { Agent, Changes, Flow, Member, Project } from "../../studio/src/model";
export function applyChanges(base: Flow, changes: Changes): Flow;
export function mapAgents(flow: Flow, change: (agent: Agent) => Agent): Flow;
export function personOf(member: Pick<Agent, "name" | "color" | "face" | "about" | "skill" | "skills">): Pick<Agent, "name" | "color" | "face" | "about" | "skill" | "skills">;
export function dress<F extends Flow>(flow: F, members: Member[]): F;
export function dressProject(project: Project, members: Member[]): Project;
export function whole(agent: Agent, members: Member[]): Agent;
export function apart(agent: Agent, members: Member[]): Agent;
