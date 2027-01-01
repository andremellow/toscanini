// The shape of a flow on disk, and the checks every flow passes before it is written.

import { createHash } from "node:crypto";
import { keepChosen, keepChosenIn, mapAgents, tidyPlaces } from "./changes.mjs";

const KINDS = ["spec", "plan", "build", "review", "qa", "custom"];
const LEVELS = ["block", "warn", "off"];
const SOURCES = ["toscanini", "computer", "project", "catalog", "github"];
const LIMIT = { text: 200, instructions: 200_000, agents: 200, rules: 200, skills: 40, command: 1000 };

export const isId = (value) => typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value);

/** A name is cut here when nobody asks for more. An id can be longer. */
export const LONGEST_NAME = 48;
export function slugify(value, fallback = "item", most = LONGEST_NAME) {
  // Only the start of a name is needed.
  const slug = String(value).slice(0, 1000).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, most).replace(/-+$/, "");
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
/** How often a task goes back by itself before it asks. */
const cleanRounds = (value) => { if (!Number.isInteger(value) || value < 0 || value > 10) throw new Error("rounds must be a whole number from 0 to 10"); return value; };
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

// What comes before and after an agent or a step. Only the parts that are used are there.
//   text    an instruction, for who works there
//   tests   Toscanini runs the project's own tests
//   check   Toscanini runs this command
export function cleanCommand(value) {
  const command = optional(value, "command", LIMIT.command).trim();
  if (/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/.test(command)) throw new Error("A command is one line, without hidden characters");
  return command;
}
const placeName = (dir) => dir.replace(/^(\.?\/+)+|\/+$/g, "").replace(/^\.$/, "");
/** What a list of folders says of one of them. "other" says nothing. */
export const saysOf = (list, dir) => (list ?? []).filter((one) => placeName(one.dir) === placeName(dir) && one.technology !== "other");
/** The folders that were in the project before and are not now, with what was said of them. The repository can still have them, in another
    branch or computer, and this tells an answer that was taken out from one that Studio never had. Of a command only a mark is kept, for the
    person can have taken it out because of what was in it. Once here it is always sent, also empty: an earlier version leaves it out. */
export const markOfCommand = (command) => createHash("sha256").update(command).digest("hex").slice(0, 16);
export function takenOut(before, now) {
  const out = (kind) => { const all = [...(before[kind] ?? []).map((one) => (kind === "tests" ? { ...one, command: markOfCommand(one.command) } : one)), ...(before.out?.[kind] ?? [])]; return all.filter((one, at) => one.technology !== "other" && !saysOf(now[kind], one.dir).length && (at < (before[kind] ?? []).length || !saysOf(before[kind], one.dir).length)).slice(0, 200); };
  const areas = out("areas"), tests = out("tests");
  return before.out || areas.length || tests.length ? { areas, tests } : undefined;
}
/** The command that runs the tests of each folder of a project, as somebody said. An empty one says that there are no tests. */
export function cleanTests(value) {
  const tests = list(value, "test commands", 200).map((test) => ({ dir: text(String(test?.dir ?? ""), "folder", 1000), command: cleanCommand(test.command) }));
  if (tests.some(({ dir }) => dir.split(/[\\/]/).includes(".."))) throw new Error("A folder of the tests is outside the project");
  const places = tests.map(({ dir }) => placeName(dir));
  if (new Set(places).size !== places.length) throw new Error("Each folder has its tests only once. For two commands, join them with &&");
  return tests;
}
export function cleanAround(value) {
  const around = {}, given = value ?? {}, words = optional(given.text, "instruction", LIMIT.instructions), check = cleanCommand(given.check);
  if (words.trim()) around.text = words;
  if (given.tests === true) around.tests = true;
  if (check) around.check = check;
  return around;
}
const bothSides = (value) => Object.fromEntries(["before", "after"].map((side) => [side, cleanAround(value[side])]).filter(([, around]) => Object.keys(around).length));
const hasSides = (one) => Boolean(one.before || one.after);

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
    ...bothSides(value),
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
    ...bothSides(step),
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
    // Stays also when the last one is taken away: a flow that comes back without it was saved by a version that drops them.
    ...(value.around === true || [...steps, ...agents].some(hasSides) ? { around: true } : {}),
    // The least serious level that sends a task back, and how many times it goes back by itself. A flow from before has none of the two.
    ...(value.blocks === undefined ? {} : { blocks: oneOf(value.blocks, ["P1", "P2", "P3"], "blocks") }),
    ...(value.rounds === undefined ? {} : { rounds: cleanRounds(value.rounds) }),
  };
}

/** A mark of what a flow says, whoever of the team is in it. The mark of what ran before and after an agent is no part of that. */
export const markOfFlow = (value) => { const { around, ...said } = cleanFlow(mapAgents(value, (agent) => ({ ...agent, member: "" }))); return createHash("sha256").update(JSON.stringify(said)).digest("base64url"); };

/** What a project changes in one agent: only the parts that are there. */
function cleanPart(value) {
  // An empty list of more skills is a choice: this project does not want the ones of the flow.
  // The same for what comes before and after.
  const all = { more: [], before: {}, after: {}, ...cleanAgent({ id: "agent", name: "", ...value }) };
  return Object.fromEntries(Object.entries(all).filter(([key]) => Object.hasOwn(value, key)));
}
function cleanLayout(value) {
  let count = 0;
  const ids = (given, name) => { if ((count += given?.length ?? 0) > LIMIT.agents * 2) throw new Error("This project has too many agents"); return list(given, name, LIMIT.agents * 2).map((one) => id(one, name)); };
  return {
    steps: list(value.steps, "steps").map((step) => ({ id: id(step.id, "step id"), name: text(step.name, "step name"), kind: oneOf(step.kind ?? "custom", KINDS, "step kind"), mode: oneOf(step.mode ?? "together", ["together", "pick-one"], "step mode"), ...(step.approval === true ? { approval: true } : {}), ...bothSides(step), agents: ids(step.agents, "step agents") })),
    bench: ids(value.bench, "bench"), seen: list(value.seen, "agents seen", 5000).map((one) => id(one, "agents seen")),
  };
}
/** A flow that a project follows: its id, the text it had then, and what the project changes there. */
function cleanFollowed(value) {
  const changes = value.changes ?? {}, base = cleanFlow(value.base), agents = Object.entries(changes.agents ?? {});
  if (agents.length > LIMIT.agents) throw new Error(`A project can change at most ${LIMIT.agents} agents`);
  const current = (agent) => ({ ...agent, ...(agent.onReject ? { onReject: rejectFrom(agent.onReject, base.steps) } : {}) });
  return { flow: id(value.flow, "flow"), base, changes: { agents: Object.fromEntries(agents.map(([name, agent]) => [id(name, "agent id"), cleanPart(current(agent))])), added: list(changes.added ?? [], "added agents").map((agent) => cleanAgent(current(agent))), ...(changes.layout ? { layout: cleanLayout(changes.layout) } : {}) } };
}
/** A project as it is kept: its name, technologies and types of work, the flow it follows as it was then, and what it changes there. The same
    for each other flow it has, with its types of work. Once `others` is there it is always sent, also empty, as with `out`. */
export function cleanProject(value) {
  if (typeof value.name !== "string" || !value.name.trim() || value.name.length > 200) throw new Error("The project needs a name");
  const cleanAreas = (given) => list(given ?? [], "folders").map((area) => { if (!isId(area.technology)) throw new Error("Unknown technology"); return { dir: text(String(area.dir), "folder", 1000), technology: area.technology }; });
  const areas = cleanAreas(value.areas);
  const types = value.types ?? null;
  if (types !== null && !(Array.isArray(types) && types.length <= LIMIT.agents && types.every(isId))) throw new Error("Unknown type of work");
  const { flow, base, changes } = cleanFollowed(value), own = [...Object.values(changes.agents), ...changes.added, ...(changes.layout?.steps ?? [])].some(hasSides);
  const others = value.others && list(value.others, "flows for types of work", 40).map((other) => ({ types: list(other?.types, "types of work").map((type) => id(type, "type of work")), ...cleanFollowed(other) }));
  return tidyPlaces({ name: value.name.trim(), areas, ...(value.tests ? { tests: cleanTests(value.tests) } : {}), ...(value.out ? { out: { areas: cleanAreas(value.out.areas), tests: cleanTests(value.out.tests ?? []) } } : {}), types, flow, base, changes, ...(others ? { others } : {}), ...(value.around === true || own ? { around: true } : {}) });
}

/** A version from before `around` saves a flow or a project without what comes before and after its agents and steps, and one from
    before `blocks` and `rounds` without these. The shared copy
    puts them back from the one it had, `mine`, in what is still there. */
export function keepAround(kind, mine, arrived) {
  if (!mine || !arrived) return arrived;
  if (kind === "flow") { const chosen = keepChosen(mine.flow, arrived.flow); if (chosen !== arrived.flow) arrived = { ...arrived, flow: chosen }; }
  if (kind === "project") arrived = keepChosenIn(mine, arrived);
  const back = (list, from) => list.map((one) => { const old = from.find((other) => other.id === one.id); return old ? { ...one, ...bothSides(old) } : one; });
  const flow = (now, old) => (old.around && !now.around ? { ...now, around: true, steps: back(now.steps, old.steps), ...(typeof now.bench[0] === "object" ? { bench: back(now.bench, old.bench) } : {}) } : now);
  if (kind === "flow") return mine.flow.around && !arrived.flow.around ? { ...arrived, flow: flow(arrived.flow, mine.flow), agents: back(arrived.agents, mine.agents) } : arrived;
  // Who knows about tests always sends them, also when none is left.
  if (kind === "project" && mine.tests && !arrived.tests) arrived = { ...arrived, tests: mine.tests };
  if (kind === "project" && mine.out && !arrived.out) arrived = { ...arrived, out: mine.out };
  // By the rules of today: that version can have turned a type off, or gone to another main flow.
  if (kind === "project" && mine.others && !arrived.others) arrived = tidyPlaces({ ...arrived, others: mine.others });
  // In another flow, a step or an agent with the same id is not the same one.
  if (kind !== "project" || arrived.flow !== mine.flow) return arrived;
  // `base` is another version of the flow when the project took a new one, and then it is not the one from here.
  const inAll = (given, old) => { const agents = (one) => [...one.steps.flatMap((step) => step.agents), ...one.bench], from = agents(old); return old.around && !given.around ? { ...flow(given, old), steps: back(given.steps, old.steps).map((step) => ({ ...step, agents: back(step.agents, from) })), bench: back(given.bench, from) } : given; };
  const base = inAll(arrived.base, mine.base);
  if (arrived.around || !(mine.around || mine.base.around)) return base === arrived.base ? arrived : { ...arrived, base };
  const { agents, added, layout } = arrived.changes, old = mine.changes, kept = { ...agents };
  for (const [id, part] of Object.entries(old.agents)) { const sides = Object.fromEntries(["before", "after"].filter((side) => part[side]).map((side) => [side, part[side]])); if (Object.keys(sides).length) kept[id] = { ...kept[id], ...sides }; }
  return { ...arrived, around: true, base, changes: { ...arrived.changes, agents: kept, added: back(added, old.added), ...(layout ? { layout: { ...layout, steps: back(layout.steps, (old.layout ?? mine.base).steps) } } : {}) } };
}
