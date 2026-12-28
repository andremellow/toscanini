// The shape of a flow on disk, and the checks every flow passes before it is written.

const KINDS = ["spec", "plan", "build", "review", "qa", "custom"];
const LEVELS = ["block", "warn", "off"];
const SOURCES = ["toscanini", "computer", "project", "catalog", "github"];
const LIMIT = { text: 200, instructions: 200_000, agents: 200, rules: 200, skills: 40 };

export const isId = (value) => typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value);

export function slugify(value, fallback = "item") {
  // Only the start of a name is needed.
  const slug = String(value).slice(0, 1000).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/, "");
  return slug || fallback;
}

function text(value, name, limit = LIMIT.text) {
  if (typeof value !== "string") throw new Error(`${name} must be text`);
  if (value.length > limit) throw new Error(`${name} is longer than ${limit} characters`);
  return value;
}
const optional = (value, name, limit) => (value === undefined || value === null ? "" : text(value, name, limit));
const oneOf = (value, allowed, name) => {
  if (!allowed.includes(value)) throw new Error(`${name} must be one of ${allowed.join(", ")}`);
  return value;
};
const list = (value, name, limit = LIMIT.agents) => {
  if (!Array.isArray(value)) throw new Error(`${name} must be a list`);
  if (value.length > limit) throw new Error(`${name} has more than ${limit} entries`);
  return value;
};
const id = (value, name) => {
  if (!isId(value)) throw new Error(`${name} must use lowercase letters, numbers and hyphens`);
  return value;
};

export function cleanSkill(value) {
  if (value === null || value === undefined) return null;
  const skill = {
    id: text(value.id, "skill id", 500),
    title: text(value.title, "skill title"),
    source: oneOf(value.source, SOURCES, "skill source"),
  };
  for (const key of ["repo", "path", "sha"]) if (value[key]) skill[key] = text(value[key], `skill ${key}`, 500);
  return skill;
}

/** The kinds of work a new flow knows. The person can rename them, delete them and make others. */
const TYPES = [["feature", "New feature"], ["small-fix", "Small fix"], ["bug-fix", "Bug fix"], ["production-bug", "Production bug"]].map(([id, name]) => ({ id, name }));

// When an agent joins. Every part that is there must fit; with no part, it always joins.
//   skips         types of work it is switched off for, so a type made later starts with everyone in it
//   technologies  at least one of them is in the project
//   globs         at least one changed file matches
// The first versions saved one part at a time, with its name in "type". Those files still open, because the parts kept their names.
export function cleanWhen(value) {
  const when = {}, given = value ?? {};
  const skips = list(given.skips ?? [], "types of work").map((type) => id(type, "type of work"));
  const technologies = list(given.technologies ?? [], "technologies").map((technology) => id(technology, "technology"));
  const globs = list(given.globs ?? [], "file patterns").map((glob) => text(glob, "file pattern"));
  if (skips.length) when.skips = skips;
  if (technologies.length) when.technologies = technologies;
  if (globs.length) when.globs = globs;
  return when;
}

// What happens when an agent rejects: the task goes back to a step ("step:<id>"), stops and asks, or only gets a warning.
// The step may be gone or come later by now. That is shown on the screen, not refused.
const BACK = "step:";
function cleanReject(value) {
  if (value === "ask" || value === "warn" || (typeof value === "string" && value.startsWith(BACK) && isId(value.slice(BACK.length)))) return value;
  throw new Error("onReject must be ask, warn or a step");
}
/** Flows saved by the first version said "build", which meant the step where files are edited. */
export function rejectFrom(value, steps) {
  if (value !== "build") return value;
  const build = steps.find((step) => step.agents.some((agent) => agent?.edits));
  return build ? BACK + build.id : "ask";
}

/** The skills beyond the first ones, each with the technology it is for. The rules are in changes.mjs. */
export const cleanMore = (value) => list(value ?? [], "more skills", LIMIT.skills).flatMap((item) => (item ? [{ ...cleanSkill(item), ...(item.for ? { for: id(item.for, "technology") } : {}) }] : []));

export function cleanAgent(value) {
  const skills = {}, given = Object.entries(value.skills ?? {});
  const more = cleanMore(value.more);
  if (given.length + more.length > LIMIT.skills) throw new Error(`An agent can have at most ${LIMIT.skills} skills`);
  for (const [tech, skill] of given) if (skill) skills[id(tech, "technology")] = cleanSkill(skill);
  return {
    id: id(value.id, "agent id"),
    name: text(value.name, "agent name"),
    color: /^#[0-9a-f]{6}$/i.test(value.color) ? value.color : "#5B6472",
    face: isId(value.face) ? value.face : "plain",
    about: optional(value.about, "agent description"),
    skill: cleanSkill(value.skill),
    skills,
    ...(more.length ? { more } : {}),
    when: cleanWhen(value.when),
    edits: value.edits === true,
    onReject: cleanReject(value.onReject ?? "ask"),
    instructions: optional(value.instructions, "instructions", LIMIT.instructions),
    rules: list(value.rules ?? [], "rules", LIMIT.rules).map((rule) => ({ level: oneOf(rule.level, LEVELS, "rule level"), text: text(rule.text, "rule", 1000) })),
    member: isId(value.member) ? value.member : "",
  };
}
/** Someone of the team: who they are and all they bring to any flow. */
export function cleanMember(value) {
  const { name, color, face, about, skill, skills, more, instructions, rules } = cleanAgent({ ...value, id: "member" });
  if (!name.trim()) throw new Error("This teammate needs a name");
  return { name, color, face, about, skill, skills, ...(more ? { more } : {}), instructions, rules };
}
export function cleanLesson(value) {
  const lesson = text(value, "lesson", 4000).trim();
  if (!lesson) throw new Error("Write what to remember");
  return lesson;
}

export function cleanFlow(value) {
  if (!value || typeof value !== "object") throw new Error("This is not a flow");
  const given = list(value.steps, "steps");
  // Counted before anything is done with them: a small text can name the same agents again and again.
  if (given.reduce((count, step) => count + list(step?.agents, "step agents").length, list(value.bench ?? [], "bench").length) > LIMIT.agents) throw new Error(`A flow can have at most ${LIMIT.agents} agents`);
  const build = rejectFrom("build", given), agentIn = (agent) => cleanAgent({ ...agent, onReject: agent.onReject === "build" ? build : agent.onReject });
  const steps = given.map((step) => ({
    id: id(step.id, "step id"),
    name: text(step.name, "step name"),
    kind: oneOf(step.kind ?? "custom", KINDS, "step kind"),
    mode: oneOf(step.mode ?? "together", ["together", "pick-one"], "step mode"),
    agents: list(step.agents, "step agents").map(agentIn),
    ...(step.approval === true ? { approval: true } : {}),
  }));
  const types = list(value.types ?? TYPES, "types of work", 40).map((type) => ({ id: id(type.id, "type of work"), name: text(type.name, "type of work") }));
  const bench = list(value.bench ?? [], "bench").map(agentIn);
  const agents = [...steps.flatMap((step) => step.agents), ...bench];
  for (const [name, ids] of [["agent", agents.map((a) => a.id)], ["step", steps.map((s) => s.id)], ["type", types.map((t) => t.id)]]) {
    if (new Set(ids).size !== ids.length) throw new Error(`Two ${name}s have the same id`);
  }
  return {
    schemaVersion: 1,
    name: text(value.name, "flow name").trim() || "Untitled flow",
    about: optional(value.about, "flow description", 1000),
    origin: optional(value.origin, "origin", 500),
    icon: isId(value.icon) ? value.icon : "path",
    color: /^#[0-9a-f]{6}$/i.test(value.color) ? value.color : "#1A1A1A",
    types,
    steps,
    bench,
  };
}

/** What a project changes in one agent: only the parts that are there. */
function cleanPart(value) {
  // An empty list of more skills is a choice: this project does not want the ones of the flow.
  const all = { more: [], ...cleanAgent({ id: "agent", name: "", ...value }) };
  return Object.fromEntries(Object.entries(all).filter(([key]) => Object.hasOwn(value, key)));
}
function cleanLayout(value) {
  let count = 0;
  const ids = (given, name) => { if ((count += given?.length ?? 0) > LIMIT.agents * 2) throw new Error("This project has too many agents"); return list(given, name, LIMIT.agents * 2).map((one) => id(one, name)); };
  return {
    steps: list(value.steps, "steps").map((step) => ({ id: id(step.id, "step id"), name: text(step.name, "step name"), kind: oneOf(step.kind ?? "custom", KINDS, "step kind"), mode: oneOf(step.mode ?? "together", ["together", "pick-one"], "step mode"), ...(step.approval === true ? { approval: true } : {}), agents: ids(step.agents, "step agents") })),
    bench: ids(value.bench, "bench"), seen: list(value.seen, "agents seen", 5000).map((one) => id(one, "agents seen")),
  };
}
/** A project as it is kept: its name, technologies and types of work, the flow it follows as it was then, and what it changes there. */
export function cleanProject(value) {
  if (typeof value.name !== "string" || !value.name.trim() || value.name.length > 200) throw new Error("The project needs a name");
  const areas = list(value.areas ?? [], "folders").map((area) => ({ dir: text(String(area.dir), "folder", 1000), technology: area.technology }));
  if (areas.some((area) => !isId(area.technology))) throw new Error("Unknown technology");
  const types = value.types ?? null;
  if (types !== null && !(Array.isArray(types) && types.length <= LIMIT.agents && types.every(isId))) throw new Error("Unknown type of work");
  const changes = value.changes ?? {}, base = cleanFlow(value.base), agents = Object.entries(changes.agents ?? {});
  if (agents.length > LIMIT.agents) throw new Error(`A project can change at most ${LIMIT.agents} agents`);
  const current = (agent) => ({ ...agent, ...(agent.onReject ? { onReject: rejectFrom(agent.onReject, base.steps) } : {}) });
  return {
    name: value.name.trim(), areas, types, flow: id(value.flow, "flow"), base,
    changes: { agents: Object.fromEntries(agents.map(([name, agent]) => [id(name, "agent id"), cleanPart(current(agent))])), added: list(changes.added ?? [], "added agents").map((agent) => cleanAgent(current(agent))), ...(changes.layout ? { layout: cleanLayout(changes.layout) } : {}) },
  };
}
