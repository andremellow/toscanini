import { condition, fits, isTechnology, joining, skillsFor, skillsOf, techName, typesOf, type Agent, type Flow, type Project, type Step, type Task, type WorkType } from "./model";

export type View = { flow: Flow; project: Project | null; task: Task; running: number; type: WorkType | null };

/** What the flow says about an agent in few words, the same in a wide window and on a phone. */
export function labelsOf({ flow, project, task, running, type }: View, step: Step, agent: Agent) {
  const at = flow.steps.indexOf(step), joins = joining(step, task).includes(agent);
  const added = !!project?.changes.added.some((other) => other.id === agent.id), here = added || !!project?.changes.agents[agent.id];
  const when = condition(agent), types = typesOf(flow, agent), on = !type || !agent.when.skips?.includes(type.id), pickOne = step.mode === "pick-one" && step.agents.length > 1;
  const technologies = [...new Set(skillsOf(agent).map((item) => item.for).filter(isTechnology))];
  const skills = skillsFor(agent, task.technologies ?? []);
  const tag = added ? "only here" : here ? "changed here" : pickOne ? (when ? `if ${when}` : types || "otherwise") : when ? `if ${when}` : types && !type ? types : !project && technologies.length ? technologies.slice(0, 2).map(techName).join(", ") + (technologies.length > 2 ? ` +${technologies.length - 2}` : "") : "";
  const now = running < 0 ? "" : at < running ? "done" : at === running ? "working" : "";
  const sub = !joins ? (!on ? `off for ${type!.name}` : fits(agent, task) ? "another one fits" : fits(agent, { ...task, technologies: null }) ? "not this technology" : "not this task")
    : now || (skills.length ? skills.map((skill) => skill.title).join(", ") : technologies.length ? "skill by technology" : agent.member ? "from your team" : agent.instructions.trim() ? "instruction only" : "nothing to follow yet");
  return { joins, on, here, tag, sub, now, all: [when && `if ${when}`, types].filter(Boolean).join(", ") };
}
/** How the agents of a step run. */
export const modeOf = (step: Step) => (step.mode === "pick-one" ? "Pick one" : step.agents.filter((agent) => agent.edits).length > 1 ? "In turn" : "Together");
