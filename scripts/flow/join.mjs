// Who joins a task. The same rules the Studio screen uses in studio/src/model.ts; tests/flow.test.mjs keeps the two equal.

export function matches(glob, path) {
  const pattern = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*\/|\*\*|\*|\?/g, (part) => (part === "**/" ? "(?:.*/)?" : part === "**" ? ".*" : part === "*" ? "[^/]*" : "[^/]"));
  return new RegExp(`^${pattern}$`, "i").test(path);
}

const fitsType = ({ when }, { type }) => !type || !when.skips?.includes(type);
const fitsTechnology = ({ when }, { technologies }) => !when.technologies || !technologies || when.technologies.some((id) => technologies.includes(id));
const fitsFiles = ({ when }, { files }) => !when.globs || !files || files.some((file) => when.globs.some((glob) => matches(glob, file)));
export const fits = (agent, task) => fitsType(agent, task) && fitsTechnology(agent, task) && fitsFiles(agent, task);

const rank = ({ when }) => (when.technologies || when.globs ? 0 : when.skips ? 1 : 2);
export function joining(step, task) {
  const able = step.agents.filter((agent) => fits(agent, task));
  return step.mode === "together" || (!task.technologies && !task.files) ? able : [...able].sort((a, b) => rank(a) - rank(b)).slice(0, 1);
}

export function whyOut(flow, step, agent, task) {
  if (!fitsType(agent, task)) return `off for ${flow.types.find((type) => type.id === task.type)?.name ?? task.type}`;
  if (!fitsTechnology(agent, task)) return `only for ${agent.when.technologies.join(" or ")}`;
  if (!fitsFiles(agent, task)) return `no changed file matches ${agent.when.globs[0]}${agent.when.globs.length > 1 ? ` or its other ${agent.when.globs.length - 1} patterns` : ""}`;
  return `only one agent runs in ${step.name}`;
}

export const canBlock = (agent) => agent.onReject !== "warn" && agent.rules.some((rule) => rule.level === "block");
export const agentsIn = (flow) => flow.steps.flatMap((step) => step.agents);
export const technologiesOf = (areas) => [...new Set((areas ?? []).map((area) => area.technology))];
