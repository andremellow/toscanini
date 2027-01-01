import { applyChanges, apart, dress, dressProject, eachOnce, follows, isChanged, keepChosen, keepChosenIn, mapAgents, personOf, placesOf, REST, skillKey, skillsFor, skillsOf, suggestions, tidyPlaces, waitingIn, whole, withPlace, withSkills, withSuggestion, type Following, type Place as FlowPlace, type Suggestion } from "../../scripts/studio/changes.mjs";

export { applyChanges, apart, dress, dressProject, eachOnce, follows, mapAgents, personOf, REST, skillKey, skillsFor, skillsOf, suggestions, whole, withPlace, withSkills, withSuggestion, type Following, type Suggestion };
export type SkillRef = { id: string; title: string; source: "toscanini" | "computer" | "project" | "catalog" | "github"; repo?: string; path?: string; sha?: string };
export type Skill = SkillRef & { about: string; project?: string; projectName?: string };
/** One of the community. No technology means it helps with any of them. */
export type CatalogSkill = Skill & { by: string; label?: string; technologies: string[]; topics: string[]; stars: number | null; license: string; scripts: number; /** The day its folder last changed on GitHub, how many files it has, and how many skills its repository has. */ updated: string; /** Only when it was not the same day as the rest of the list. */ checked?: string; files: number; inRepo: number; note?: string };
export const TOPICS: Record<string, string> = {
  planning: "Planning", architecture: "Architecture", design: "Design", build: "Writing code", review: "Code review", testing: "Testing", debugging: "Debugging",
  security: "Security", performance: "Performance", database: "Database", docs: "Documentation", deploy: "Deploy",
};
export const topicName = (id: string) => TOPICS[id] ?? id;
/** 358609 is 358k, never more than there are. */
export const starsOf = (stars: number) => (stars < 1000 ? String(stars) : stars < 100_000 ? `${(Math.floor(stars / 100) / 10).toFixed(1).replace(".0", "")}k` : `${Math.floor(stars / 1000)}k`);
/** A day of the calendar, like 2026-12-27, the same in every time zone. */
export const dayOf = (day: string, year = true) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
export type SkillFilter = { search?: string; technology?: string; topic?: string; order?: "stars" | "new" };
/** The community skills that fit. `any` as a technology is for the ones that work with any. */
export function findSkills(skills: CatalogSkill[], { search = "", technology = "", topic = "", order = "stars" }: SkillFilter) {
  const fits = skills.filter((skill) => (!technology || (technology === "any" ? !skill.technologies.length : skill.technologies.includes(technology))) && (!topic || skill.topics.includes(topic)));
  return searchSkills(fits.toSorted((a, b) => (order === "new" ? b.updated.localeCompare(a.updated) : 0) || (b.stars ?? 0) - (a.stars ?? 0)), search);
}
/** Every word has to be there. The ones with the words in their name come first, and the others keep their order. */
export function searchSkills<T extends Skill & Partial<CatalogSkill>>(skills: T[], search: string): T[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean), has = (text: string) => words.every((word) => text.toLowerCase().includes(word));
  return skills.filter((skill) => has([skill.title, skill.about, skill.repo, skill.by, skill.label, skill.projectName, ...(skill.technologies ?? []).map(techName), ...(skill.topics ?? []).map(topicName)].join(" "))).toSorted((a, b) => Number(has(b.title)) - Number(has(a.title)));
}
/** When an agent joins. Every part that is there must fit; with none, it always joins. `skips` lists the types of work it is switched off for. */
export type When = { skips?: string[]; technologies?: string[]; globs?: string[] };
/** A type of work, like a bug fix. One flow serves them all; each agent can be switched off for some. */
export type WorkType = { id: string; name: string };
export type Rule = { level: "block" | "warn" | "off"; text: string };
/** Back to a step, by its id; or stop and ask; or only warn. */
export type Reject = "ask" | "warn" | `step:${string}`;
export type Agent = {
  id: string; name: string; color: string; face: string; about: string;
  skill: SkillRef | null; skills: Record<string, SkillRef>;
  /** The skills after the first ones. Read them all with skillsOf and write them with withSkills. */
  more?: (SkillRef & { for?: string })[];
  when: When; edits: boolean; onReject: Reject; instructions: string; rules: Rule[];
  /** Set when this is someone of the team. Then the name, face and skills come from there, and instructions and rules only count here. */
  member: string;
  before?: Around; after?: Around;
};
/** What comes before or after an agent or a step: an instruction for who works there, and what Toscanini itself runs, the project's own tests or a command. */
export type Around = { text?: string; tests?: boolean; check?: string };
/** Someone of the team: the same person, with the same memory, in every flow and project. */
export type Member = Pick<Agent, "name" | "color" | "face" | "about" | "skill" | "skills" | "more" | "instructions" | "rules"> & { id: string; rev: number };
/** One thing a member learned. Without a project it counts everywhere. */
export type Lesson = { id: string; rev: number; member: string; text: string; project: string; addedAt: string };
export type StepKind = "spec" | "plan" | "build" | "review" | "qa" | "custom";
export type Mode = "together" | "pick-one";
/** With `approval`, the task stops after this step until the person says OK. */
export type Step = { id: string; name: string; kind: StepKind; mode: Mode; agents: Agent[]; approval?: boolean; before?: Around; after?: Around };
export type Flow = { schemaVersion: 1; name: string; about: string; origin: string; icon: string; color: string; types: WorkType[]; steps: Step[]; bench: Agent[]; /** Some version of it had something before or after. */ around?: boolean; /** The least serious level that sends a task back. Without it, any rejection does. */ blocks?: Level; /** How many times a task goes back by itself before it asks, from 0 to 10. Without it, the third rejection in the same step asks. */ rounds?: number };
export type Level = "P1" | "P2" | "P3";
/** `project` is set when the flow was made only for that project. */
export type SavedFlow = Flow & { id: string; rev: number; project: string };
export type Area = { dir: string; technology: string };

/** What a project changes. `seen` lists the agents the global flow had, so one that arrives later still finds its place. */
export type Layout = { steps: (Omit<Step, "agents"> & { agents: string[] })[]; bench: string[]; seen: string[] };
export type Changes = { agents: Record<string, Partial<Agent>>; added: Agent[]; layout?: Layout };
/** `types` lists the types of work the project uses, or null for all of them. */
export type FolderTests = { dir: string; command: string };
export type Project = { id: string; rev: number; name: string; path: string; areas: Area[]; /** How the tests of each folder run, as the coding agent said or the person wrote. An empty command says there are none. Nobody said it yet when this is not here. */ tests?: FolderTests[]; types: string[] | null; flow: string; base: Flow; changes: Changes; /** The flows that only some types of work use, each with its types. The others use the main one, in `flow`. */ others?: FlowPlace[]; around?: boolean };
/** One flow of a project, seen as a project that has only that one. `main` is false for the flow of some types, and `work` names the types that
    use it, or is null when all do. What changes in it goes back with withPlace, and it is never saved as the project. */
export type View = Omit<Project, "others"> & { main: boolean; work: string[] | null };

/** Only names and logos that are ready. Any other name works the same: nothing depends on being here. */
export const TECHNOLOGIES: Record<string, string> = {
  laravel: "Laravel", php: "PHP", react: "React", nextjs: "Next.js", vue: "Vue", svelte: "Svelte", node: "Node", swift: "Swift", kotlin: "Kotlin",
  flutter: "Flutter", "react-native": "React Native", python: "Python", django: "Django", ruby: "Ruby", rails: "Rails", java: "Java", go: "Go", rust: "Rust", angular: "Angular", dotnet: ".NET", elixir: "Elixir", other: "Something else",
};
export const techName = (id: string) => (Object.hasOwn(TECHNOLOGIES, id) ? TECHNOLOGIES[id] : id);
/** The id of a technology from what somebody typed: one that is ready, by its name or id, or a new one. Empty when nothing is left of it.
    "Node.js", "NodeJS" and "node" are the same one, and so are "Next JS" and "Next.js": who typed another one would never match the project. */
export function techId(typed: string) {
  const name = typed.trim().toLowerCase(), key = name.replace(/[\s._-]+/g, "").replace(/^golang$/, "go");
  const forms = (id: string) => [id, TECHNOLOGIES[id].toLowerCase()].map((form) => form.replace(/[\s._-]+/g, ""));
  const ids = Object.keys(TECHNOLOGIES), ready = ids.find((id) => forms(id).includes(key)) ?? ids.find((id) => forms(id).some((form) => key === `${form}js` || form === `${key}js`));
  // This one is taken by "any other technology", where a skill says when it counts.
  if (key === REST) return "rest-api";
  return ready ?? name.replace(/#/g, "-sharp").replace(/\+\+/g, "-plus-plus").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").slice(0, 64).replace(/^-+|-+$/g, "");
}
/** What a field for one technology accepts, said by the browser when it does not. */
export const TECH_PATTERN = { pattern: "[^,]*[A-Za-z0-9\u00C0-\u024F][^,]*", title: "One technology, with letters from A to Z or numbers" };
/** The folder of a project from what somebody typed, also when it is the whole path on this computer. */
export const insideOf = (root: string, dir: string) => { const at = dir.trim(), top = root.replace(/\/+$/, ""); return top && (at === top || at.startsWith(`${top}/`)) ? at.slice(top.length + 1) || "/" : at || "/"; };
/** What to offer where somebody chooses a technology: the ones of these projects first, then the ready names. */
export const techChoices = (projects: Pick<Project, "areas">[]) => [...new Set([...projects.flatMap((project) => project.areas.map((area) => area.technology)), ...Object.keys(TECHNOLOGIES)])].filter((id) => id !== "other");

export const FILE_KINDS = [
  { id: "screens", label: "Screens", phrase: "screens change", sample: "resources/views/orders.blade.php", globs: ["**/views/**", "**/components/**", "**/screens/**", "**/pages/**", "**/ui/**", "**/*.blade.php", "**/*.tsx", "**/*.vue", "**/*.svelte", "**/*View.swift", "**/*.dart"] },
  { id: "database", label: "Database", phrase: "the database changes", sample: "database/migrations/add_orders.sql", globs: ["**/migrations/**", "**/models/**", "**/*.sql", "**/schema.*"] },
  { id: "payments", label: "Payments", phrase: "payments change", sample: "app/payments/refund.txt", globs: ["**/*payment*/**", "**/*payment*", "**/*billing*/**", "**/*billing*", "**/*checkout*/**", "**/*checkout*", "**/*invoice*"] },
];
export const fileKind = (globs: string[]) => FILE_KINDS.find((kind) => same(kind.globs, globs));

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const listed = (items: string[], last = "and") => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} ${last} ${items.at(-1)}`);
export const agentsOf = (flow: Flow) => [...flow.steps.flatMap((step) => step.agents), ...flow.bench];
export const findAgent = (flow: Flow, id: string | null) => agentsOf(flow).find((agent) => agent.id === id);

export function freshId(name: string, taken: string[]) {
  const base = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "agent";
  let id = base;
  for (let n = 2; taken.includes(id); n += 1) id = `${base}-${n}`;
  return id;
}

// ---- who joins a task

/** `places` are the folders the task touches, each with its technologies and files. `outside` has the files in none of the
    project's folders, which are of no known technology, and the technologies of the project.
    `null` means "not known", and what is not known leaves nobody out: the global flow, for one, has no project and so no technology. */
export type Task = { type: string | null; technologies: string[] | null; files: string[] | null; places?: { technologies: string[]; files: string[] | null }[]; outside?: { files: string[]; technologies: string[] } | null };

export function matches(glob: string, path: string) {
  const pattern = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*\/|\*\*|\*|\?/g, (part) => (part === "**/" ? "(?:.*/)?" : part === "**" ? ".*" : part === "*" ? "[^/]*" : "[^/]"));
  return new RegExp(`^${pattern}$`, "i").test(path);
}
/** A path with "/" at its end is a folder, where nobody knows which files change, so it fits a pattern that can match in it: each end of the pattern is tried there. */
const fitsPath = (glob: string, path: string) => matches(glob, path) || (path.endsWith("/") && glob.split("/").some((_, at, parts) => matches(glob, `${path.replace(/^(\.?\/+)+/, "")}${parts.slice(at).join("/")}`.replace(/\*+|\?/g, "x"))));
const NOTHING_KNOWN: Task = { type: null, technologies: null, files: null };
const fitsType = ({ when }: Agent, { type }: Task) => !type || !when.skips?.includes(type);
const fitsFiles = ({ when }: Agent, { files }: Pick<Task, "files">) => !when.globs || !files || files.some((file) => when.globs!.some((glob) => fitsPath(glob, file)));
/** A file outside every folder has no technology, but an agent whose own pattern matches it is for it. That a planned folder could have such a file is not enough. */
const fitsTechnology = (agent: Agent, { technologies, outside }: Task) => !agent.when.technologies || !technologies || agent.when.technologies.some((id) => technologies.includes(id)) || Boolean(agent.when.globs && outside?.files.some((file) => agent.when.globs!.some((glob) => matches(glob, file))));
export const fits = (agent: Agent, task: Task) => fitsType(agent, task) && fitsTechnology(agent, task) && fitsFiles(agent, task);

/** Of an agent that only fits because a planned folder can have files for it nobody knows yet, so one for the technology goes first. */
const guessed = ({ when }: Agent, { files }: Task) => Boolean(when.globs && files && !files.some((file) => when.globs!.some((glob) => matches(glob, file))));
/** How specific an agent is: made for a technology or some files, then for some types of work, then for anything. */
const rank = (agent: Agent, task = NOTHING_KNOWN) => (agent.when.technologies || agent.when.globs ? (guessed(agent, task) ? 0.5 : 0) : agent.when.skips ? 1 : 2);
const parts = (step: Step, task: Task): Task[] => (step.mode === "pick-one" && task.places?.length ? task.places.map((place) => ({ ...task, outside: null, ...place })) : [task]);
/** Where a task with only files outside every folder would leave a step that edits code with nobody for its type of work, they count as any
    technology, so somebody does the work. In a step that only looks they bring nobody: a specialist has nothing of its own to see there. */
const counted = (step: Step, task: Task): Task => (task.outside && step.agents.some((agent) => agent.edits) && !task.places?.length && !step.agents.some((agent) => fits(agent, task)) ? { ...task, technologies: task.outside.technologies } : task);
/** Who joins this task. In a "pick one" step the most specific agent that fits runs, and between equals the first one, once for each folder the task touches. Before the technology or the files are known, everyone who may be picked shows. */
export function joining(step: Step, given: Task) {
  const task = counted(step, given);
  const able = (part: Task) => step.agents.filter((agent) => fits(agent, part));
  if (step.mode === "together" || (!task.technologies && !task.files)) return able(task);
  const picked = parts(step, task).map((part) => able(part).toSorted((a, b) => rank(a, part) - rank(b, part))[0]);
  return step.agents.filter((agent) => picked.includes(agent));
}
/** A task that touches every folder of a project. */
export const everywhere = (areas: Area[], files: string[] | null) => [...new Set(areas.map((area) => area.dir))].map((dir) => ({ technologies: areas.filter((area) => area.dir === dir).map((area) => area.technology), files }));
const forTechnology = ({ when }: Agent) => (when.technologies ?? []).map(techName).join(" or ");
function forFiles({ when }: Agent) {
  const globs = when.globs?.filter((glob) => glob.trim());
  return !globs ? "" : fileKind(globs)?.phrase ?? (globs.length ? `${globs[0]}${globs.length > 1 ? " +" + (globs.length - 1) : ""} changes` : "no files chosen");
}
/** The technology and the files an agent waits for, in words. */
export const condition = (agent: Agent) => [forTechnology(agent), forFiles(agent)].filter(Boolean).join(" and ");
/** The types of work an agent is for, in the fewest words. Empty when it is for all of them. */
export function typesOf(flow: Flow, { when }: Agent) {
  const off = flow.types.filter((type) => when.skips?.includes(type.id)), on = flow.types.filter((type) => !off.includes(type));
  if (!off.length) return "";
  if (!on.length) return "no type of work";
  return on.length <= off.length ? `only ${listed(on.map((type) => type.name))}` : `not ${listed(off.map((type) => type.name))}`;
}
/** Why an agent joins a task or stays out, in words. */
export function reason(flow: Flow, step: Step, agent: Agent, given: Task): string {
  const task = counted(step, given);
  if (!fitsType(agent, task)) return `off for ${flow.types.find((type) => type.id === task.type)?.name}`;
  const all = parts(step, task), near = all.filter((part) => fitsTechnology(agent, part));
  if (!near.length) return `only for ${forTechnology(agent)}${fitsTechnology(agent, task) ? ", and files outside the folders add nobody here" : ""}`;
  if (!near.some((part) => fitsFiles(agent, part))) return `only if ${forFiles(agent)}${fitsFiles(agent, task) ? " in the folders it could be picked for" : ""}`;
  const picked = joining(step, task);
  if (step.mode === "pick-one" && step.agents.length > 1) {
    if (!picked.includes(agent)) return `only one runs in ${step.name}${all.length > 1 ? " for each folder" : ""}, and ${listed(picked.map((one) => one.name))} ${picked.length > 1 ? "fit" : "fits"} first`;
    if (rank(agent) === 2) return `nobody more specific fits in ${step.name}`;
  }
  const why = [agent.when.technologies ? `it is for ${forTechnology(agent)}` : "", forFiles(agent)].filter(Boolean);
  return why.length ? `because ${why.join(" and ")}` : agent.when.skips ? "on for this type" : "always";
}
export const isTechnology = (when: string) => when !== "" && when !== REST;
/** When a skill counts, in words. */
export const skillWhen = (when: string) => (!when ? "Always" : when === REST ? "Any other technology" : `Only for ${techName(when)}`);
/** The choices for one skill of a list. Any other technology only means something beside a skill for one. */
export const whenChoices = (list: Following[], item: Following, technologies = techChoices([])) => [...new Set([item.for, "", ...(list.some((other) => other !== item && isTechnology(other.for)) ? [REST] : []), ...technologies])];
/** Adds a skill, or puts it in the place of `old`. The list may have changed meanwhile, from the web, and whoever is no longer
    there cannot be replaced. Gives null when it changes nothing: the same skill at the same time twice says nothing new. */
export function pickSkill(list: Following[], skill: SkillRef, old: Following | null): Following[] | null {
  const at = list.findIndex((item) => old && skillKey(item.skill) === skillKey(old.skill) && item.for === old.for), when = list[at]?.for ?? "";
  if (list.some((item, place) => place !== at && skillKey(item.skill) === skillKey(skill) && item.for === when)) return null;
  return at < 0 ? [...list, { skill, for: "" }] : list.with(at, { skill, for: when });
}
/** The page of a skill on GitHub, at the version in use. The ones on this computer have none. */
export function skillLink({ id, source, repo, path, sha }: SkillRef) {
  const at = (parts: string) => parts.split("/").map(encodeURIComponent).join("/");
  if (source === "toscanini") return `https://github.com/andremellow/toscanini/tree/main/skills/${at(id.replace(/^toscanini:/, ""))}`;
  return repo ? `https://github.com/${at(repo)}${path || sha ? `/tree/${at(sha ?? "HEAD")}${path ? `/${at(path)}` : ""}` : ""}` : "";
}
export const isOurs = (skill: SkillRef, known?: CatalogSkill) => skill.source === "toscanini" || known?.repo === "andremellow/toscanini";
/** Who looks after a skill, for whoever is about to use it. `known` is what the community list has about it. */
export const careOf = (skill: SkillRef, known?: CatalogSkill) => (skill.source === "toscanini" ? "It comes with Toscanini." : isOurs(skill, known) ? "Toscanini maintains it."
  : known ? "Toscanini does not maintain it and did not try it. Read it before you use it." : "It is not in the community list. Read it before you use it.");
export type Use = { name: string; where: string; href: string };
/** Every skill someone follows, each version apart, with who follows it. A teammate counts once, no matter how many flows it is in. */
export function skillsInUse(members: Member[], flows: SavedFlow[], projects: Project[]) {
  const used = new Map<string, { skill: SkillRef; by: Use[] }>();
  const add = (who: Pick<Agent, "skill" | "skills" | "more">, use: Use) => {
    for (const { skill } of skillsOf(who)) {
      const found = used.get(skillKey(skill)) ?? { skill, by: [] };
      if (!found.by.some((other) => same(other, use))) found.by.push(use);
      used.set(skillKey(skill), found);
    }
  };
  for (const member of members) add(member, { name: member.name, where: "Team", href: `#/team/${member.id}` });
  const inside = (flow: Flow, where: string, href: string, counts: (agent: Agent) => boolean = () => true) => { for (const agent of agentsOf(flow)) if (!agent.member && counts(agent)) add(agent, { name: agent.name, where, href }); };
  // A flow of a project that runs another one is on its own too.
  for (const flow of flows.filter((flow) => !flow.project || !usesOf(flow, projects).length)) inside(flow, flow.name, `#/flow/${flow.id}`);
  for (const project of projects.flatMap(views)) {
    const flow = flows.find((other) => other.id === project.flow), mine = [...Object.keys(project.changes.agents), ...project.changes.added.map(({ id }) => id)];
    const keys = (agent: Agent) => skillsOf(agent).map(({ skill }) => skillKey(skill));
    // What it takes from a shared flow is already there. What it changes is its own, and so is what the shared flow changed
    // since: until the project takes the new version, its agents follow the skills of the one it has.
    inside(runs(project, flows), project.name, placeHref(project), (agent) => {
      const shared = flow && flow.project !== project.id && findAgent(flow, agent.id);
      return !shared || shared.member !== agent.member || mine.includes(agent.id) || !same(keys(agent), keys(shared));
    });
  }
  return [...used.values()];
}

// ---- where a rejected task goes back to

export const backTo = (step: Step): Reject => `step:${step.id}`;
const placeOf = (flow: Flow, agent: Agent) => flow.steps.findIndex((step) => step.agents.some((other) => other.id === agent.id));
/** The step a rejection leads to, wherever it is now. */
export const rejectStep = (flow: Flow, agent: Agent) => flow.steps.find((step) => backTo(step) === agent.onReject);
/** Only steps before the agent's own make sense: a task cannot go back to what did not happen yet. */
export const stepsBefore = (flow: Flow, agent: Agent) => flow.steps.slice(0, Math.max(0, placeOf(flow, agent)));
/** Says what is wrong when moving or deleting things left the choice pointing nowhere useful. Nothing is changed for the person. */
export function rejectProblem(flow: Flow, agent: Agent): string {
  const at = placeOf(flow, agent);
  if (at < 0 || !agent.onReject.startsWith("step:")) return "";
  const step = rejectStep(flow, agent);
  if (!step) return "went back to a step that is gone";
  const to = flow.steps.indexOf(step);
  return to < at ? "" : to === at ? `goes back to ${step.name}, the step it is in` : `goes back to ${step.name}, which comes later`;
}
/** For a new agent: the closest step before it where files are edited, or stop and ask. */
export function usualReject(flow: Flow, agent: Agent): Reject {
  const step = stepsBefore(flow, agent).findLast((other) => other.agents.some((one) => one.edits));
  return step ? backTo(step) : "ask";
}

/** A "pick one" step needs someone for any technology to fall back on, in every type of work it takes part in. An agent that waits only for some files is a choice. */
function skippedNotes(flow: Flow, step: Step): Note[] {
  if (step.mode !== "pick-one" || step.agents.length < 2) return [];
  const open = (type: string | null) => { const on = step.agents.filter((agent) => fitsType(agent, { ...NOTHING_KNOWN, type })); return on.length > 0 && on.every((agent) => agent.when.technologies?.length); };
  const types = flow.types.filter((type) => open(type.id));
  if (!types.length && (flow.types.length || !open(null))) return [];
  return [{ agent: step.agents.at(-1)!.id, text: types.length === flow.types.length ? `If nobody fits, ${step.name} is skipped` : `In ${listed(types.map((type) => type.name))}, ${step.name} is skipped if nobody fits` }];
}
/** Types of work for which everyone who edits files is switched off. */
function nobodyBuilds(flow: Flow): Note[] {
  const writers = flow.steps.flatMap((step) => step.agents.filter((agent) => agent.edits));
  const types = flow.types.filter((type) => writers.length && writers.every((agent) => agent.when.skips?.includes(type.id)));
  return types.length ? [{ agent: writers[0].id, text: `Nobody edits files in ${listed(types.map((type) => type.name))}` }] : [];
}
/** Someone of the team who checks work in one step and does it in another. */
function ownReviews(flow: Flow): Note[] {
  const placed = flow.steps.flatMap((step) => step.agents.map((agent) => ({ agent, step }))).filter(({ agent }) => agent.member);
  return placed.flatMap(({ agent, step }) => (step.kind === "review" && placed.some((other) => other.agent.member === agent.member && other.agent.edits) ? [{ agent: agent.id, text: `${agent.name} reviews work they did, and may miss their own mistakes` }] : []));
}

export type Note = { agent: string; text: string };
/** Things worth a look. None of them stops anyone from saving or running. */
export function notes(flow: Flow): Note[] {
  const build = flow.steps.findIndex((step) => step.agents.some((agent) => agent.edits));
  return flow.steps.flatMap((step, at) => [
    ...step.agents.flatMap((agent) => {
      const wrong = rejectProblem(flow, agent);
      if (wrong) return [{ agent: agent.id, text: `If ${agent.name} rejects, it ${wrong}` }];
      if (step.kind === "review" && at < build) return [{ agent: agent.id, text: `${agent.name} reviews before anything is built` }];
      if (!agent.member && !skillsOf(agent).length && !agent.instructions.trim()) return [{ agent: agent.id, text: `${agent.name} has no skill or instruction yet` }];
      return [];
    }),
    ...skippedNotes(flow, step),
  ]).concat(nobodyBuilds(flow), ownReviews(flow));
}

/** What a look at the technologies shows, without asking any AI: a skill for one technology on an agent that joins for all of them, and
    a technology of the project with nobody for it, in a flow that has somebody for others. `catalog` says what each skill is for. */
export function techNotes(flow: Flow, technologies: string[] | null, catalog: Pick<CatalogSkill, "id" | "technologies">[]): Note[] {
  const about = (skill: SkillRef) => catalog.find((other) => other.id === skill.id)?.technologies ?? [];
  const meant = (item: Following) => (isTechnology(item.for) ? [item.for] : item.for === REST ? [] : about(item.skill));
  const loose = flow.steps.flatMap((step) => step.agents).flatMap((agent) => {
    const list = skillsOf(agent), all = list.map(meant);
    // With a skill for any technology, joining for all of them is right.
    if (agent.when.technologies?.length || !all.length || all.some((some) => !some.length)) return [];
    const some = [...new Set(all.flat())], here = technologies?.filter((id) => !some.includes(id));
    if (here && !here.length) return [];
    return [{ agent: agent.id, text: `${agent.name} follows only skills for ${listed(some.map(techName))}, and joins for any technology` }];
  });
  const special = agentsOf({ ...flow, bench: [] }).filter((agent) => agent.when.technologies?.length || skillsOf(agent).some((item) => isTechnology(item.for)));
  // A skill counts only where its agent joins.
  const covered = agentsOf({ ...flow, bench: [] }).flatMap((agent) => (agent.when.technologies?.length ? agent.when.technologies : skillsOf(agent).flatMap(meant)));
  const alone = special.length ? (technologies ?? []).filter((id) => id !== "other" && !covered.includes(id)) : [];
  return [...loose, ...(alone.length ? [{ agent: "", text: `Nobody in this flow is for ${alone.map(techName).join(" or ")}, which this project has` }] : [])];
}

/** What sends a task back in a flow and when it stops to ask, in the words of the button and in full. */
export function backWords({ blocks, rounds }: Pick<Flow, "blocks" | "rounds">, who = "you") {
  const what = blocks === "P1" ? "P1" : blocks === "P2" ? "P1 and P2" : "", times = `${rounds} ${rounds === 1 ? "time" : "times"}`;
  return {
    button: `Sends back ${blocks === "P1" ? "only P1" : what || "everything"}, ${rounds === undefined ? "asks after 3 in a step" : rounds ? `up to ${times}` : "asks me each time"}`,
    full: `A task goes back for ${what ? `${what} problems, and what is less serious goes to the report` : "any problem"}. ${rounds === undefined ? `After 3 rejections in the same step it asks ${who}` : rounds ? `After it went back ${times} it asks ${who}` : `It asks ${who} before each time`}.`,
  };
}
/** What undo brings back. What sends a task back stays as chosen when it had no choice then, because a flow cannot lose it. */
export const undone = <T extends Flow | View>(now: T, last: T): T => ("base" in now && "base" in last ? keepChosenIn(now, last) : keepChosen(now as Flow, last as Flow)) as T;

const onReject = (flow: Flow, agent: Agent) => { const to = rejectStep(flow, agent); return to ? `goes back to ${to.name}` : agent.onReject === "warn" ? "only warns" : "asks me"; };
/** What the person gives to their own coding agent so it judges the flow. Toscanini asks no AI, and what comes back changes nothing by itself.
    The texts of the agents stay out, because the agent reads them in the project. */
export function validationRequest(flow: Flow, home: (Pick<Project, "name" | "path" | "areas"> & Partial<Pick<View, "types" | "main" | "work">>) | null) {
  const line = (text: string) => text.replace(/\s+/g, " ").trim();
  const agentLine = (step: Step) => (agent: Agent) => {
    const last = step.mode === "pick-one" && step.agents.length > 1 && !condition(agent) && "where nobody more specific fits";
    const skills = skillsOf(agent).map(({ skill, for: when }) => `${line(skill.title)}${skillLink(skill) ? ` <${skillLink(skill)}>` : ""}${when ? ` (${skillWhen(when).toLowerCase()})` : ""}`);
    return `   - ${line(agent.name)}${agent.edits ? ", changes code" : ""}. Joins: ${[condition(agent) && `if ${condition(agent)}`, last, typesOf(flow, agent)].filter(Boolean).join(", ") || "always"}. Skills: ${skills.join("; ") || "none"}. If it rejects: ${onReject(flow, agent)}.${around(agent) ? ` Also ${around(agent)}.` : ""}${agent.about ? ` ${line(agent.about)}` : ""}`;
  };
  // A command can hold something private, so only that it exists is said.
  const around = ({ before, after }: { before?: Around; after?: Around }) => [["before", before] as const, ["after", after] as const].flatMap(([side, one]) => {
    const has = [one?.text?.trim() && "an instruction", one?.tests && "the project's tests", one?.check?.trim() && "a command"].filter(Boolean) as string[];
    return has.length ? [`${side} it, ${listed(has)}`] : [];
  }).join("; ");
  const areas = home?.areas.filter((area) => area.technology !== "other") ?? [];
  // The flow of some types has its own files, and there it is found by its types.
  const other = home?.main === false, file = other ? ".toscanini/flows/types.json" : ".toscanini/flow.json", entry = other ? `, in the flow of ${listed((home?.types ?? []).map((id) => `\`${id}\``))}` : "";
  const work = home?.work && `, where ${home.work.length ? `it runs for ${listed(home.work.map(line))}, and other types of work have another flow` : "it is the main flow and no type of work runs it now"}`;
  return `Validate my Toscanini flow "${line(flow.name)}"${home ? ` for the project ${line(home.name)}${work ?? ""}` : ""}. Read and advise only: do not change files, flows or settings, and do not start a Toscanini task.

The flow, as it is in Toscanini Studio now:
${flow.steps.map((step, at) => `${at + 1}. ${line(step.name)}${step.agents.length > 1 ? (step.mode === "pick-one" ? " (only the agent that fits best runs, one for each folder)" : " (all that fit run)") : ""}${step.approval ? ", then it waits for my OK" : ""}${around(step) ? `. Toscanini adds ${around(step)}` : ""}\n${step.agents.map(agentLine(step)).join("\n") || "   - nobody"}`).join("\n")}

${areas.length ? `Technologies, by folder: ${areas.map((area) => `${insideOf(home?.path ?? "", area.dir)} ${techName(area.technology)}`).join(", ")}.\n\n` : ""}How it works: "if screens, the database or payments change" is answered in each task by the first agent that plans, and a reviewer with no condition checks each "no" in the code. A technology counts when files in its folders change. An agent with no condition always joins, except in a step where only the one that fits best runs. ${backWords(flow, "me").full}${flow.blocks ? " P1 breaks what was asked, loses data or opens a security hole, P2 is a real error in a real case, and P3 is style, wording or something rare." : ""}

${home ? `First, see if the project has this flow already. A change in Studio reaches its files only with the next task or \`toscanini update\`. In the project's folder, run \`toscanini update --dry-run\`, which writes nothing there, and compare the steps and agents above with \`${file}\`${entry}.
- If the command lists files to create, update or remove, says that the repository has a different flow, or fails, or if the steps or agents are not the same, the files are not the flow above. Start your answer with that and with what the command said, and tell me to bring the project up to date and ask you again. Until then, judge only what is written here. Name the agents whose instructions or skills are old or missing in the project, and do not judge those texts.
- A file that it "kept" was changed by hand, and is what runs.
- The command knows only what reached Studio on this computer. Say in your answer that a change made on the web or on another computer may not be here yet.

Then look at, in the same folder:
- \`${file}\` for the instructions and rules of each agent, and \`${other ? ".toscanini/flows/skills" : ".toscanini/skills"}\` for the text of their skills
- \`.toscanini/runtime/tasks/*/report.md\`, the newest 10${home.work?.length ? " of these types of work" : ""}, for who joined, why, who rejected and what came back
- \`toscanini history\` for what got through and was found later
- the code itself, to check that the technologies and the folders above are right` : "This flow is not of one project, so judge it for any project that would follow it. Read the skills at their links. The instructions of the agents are not here, so do not judge them."}

Then tell me, with the evidence of each point (the task, the file or the line of the skill):
1. Who joins for nothing, and who is missing. Compare why each one joined with what the task changed.
2. Skills that do not fit their agent: made for another technology, another kind of work, or saying the opposite of its instructions.
3. Agents that do the same work twice, and work that nobody does.
4. Rules that block for taste, and problems that only warn.
5. What makes it slow, and the shortest version of this flow that would have found the same problems.

Finish with at most 5 changes, the most useful first. For each one say what to change, on which agent or step in Studio, why, and what could get worse. Say it when the flow is already good, and when there is too little history to know. I decide what changes.`;
}

// ---- changing a flow

export type Place = { gap: number; name?: string } | { beside: string } | { step: string } | { bench: true };

// A step stays when its last agent leaves. Only the person removes it.
const without = (flow: Flow, id: string): Flow => ({ ...flow, steps: flow.steps.map((step) => ({ ...step, agents: step.agents.filter((agent) => agent.id !== id) })), bench: flow.bench.filter((agent) => agent.id !== id) });
const nameKey = (name: string) => name.trim().toLowerCase();
export function freeStepName(flow: Flow, name = "New step") {
  const taken = flow.steps.map((step) => nameKey(step.name));
  let free = name;
  for (let n = 2; taken.includes(nameKey(free)); n += 1) free = `${name} ${n}`;
  return free;
}
export const addStep = (flow: Flow, gap: number, name?: string, agents: Agent[] = []): Flow => {
  const free = freeStepName(flow, name?.trim() || undefined);
  return { ...flow, steps: flow.steps.toSpliced(gap, 0, { id: freshId(free, flow.steps.map((step) => step.id)), name: free, kind: "custom", mode: "together", agents }) };
};
export function moveStep(flow: Flow, id: string, gap: number): Flow {
  const at = flow.steps.findIndex((step) => step.id === id);
  if (at < 0) return flow;
  return { ...flow, steps: flow.steps.toSpliced(at, 1).toSpliced(gap > at ? gap - 1 : gap, 0, flow.steps[at]) };
}
/** Removes a step. Its agents go to the bench, so none is lost. */
export function removeStep(flow: Flow, id: string): Flow {
  const step = flow.steps.find((other) => other.id === id);
  return step ? { ...flow, steps: flow.steps.filter((other) => other !== step), bench: [...flow.bench, ...step.agents] } : flow;
}
/** Names used by more than one step. */
export const repeated = (flow: Flow) => [...new Map(flow.steps.filter((step) => flow.steps.some((other) => other !== step && nameKey(other.name) === nameKey(step.name))).map((step) => [nameKey(step.name), step])).values()];
/** Puts the agents of every step with this name in the first one of them. */
export function joinSteps(flow: Flow, name: string): Flow {
  const twins = flow.steps.filter((step) => nameKey(step.name) === nameKey(name));
  const gone = twins.slice(1).map(backTo), moved = (agent: Agent) => (gone.includes(agent.onReject) ? { ...agent, onReject: backTo(twins[0]) } : agent);
  const joined = { ...flow, steps: flow.steps.filter((step) => step === twins[0] || !twins.includes(step)).map((step) => (step === twins[0] ? { ...step, agents: twins.flatMap((twin) => twin.agents), before: joinAround(twins.map((twin) => twin.before)), after: joinAround(twins.map((twin) => twin.after)) } : step)) };
  return { ...joined, steps: joined.steps.map((step) => ({ ...step, agents: step.agents.map(moved) })), bench: joined.bench.map(moved) };
}

/** Puts an agent somewhere, new or already in the flow: into a step that exists, or in a gap, where it gets a new step. */
export function place(flow: Flow, agent: Agent, where: Place, mode?: Mode): Flow {
  const cleared = without(flow, agent.id);
  if ("bench" in where) return { ...cleared, bench: [...cleared.bench, agent] };
  if ("gap" in where) return addStep(cleared, where.gap, where.name, [agent]);
  if ("step" in where) return { ...cleared, steps: cleared.steps.map((step) => (step.id === where.step ? { ...step, agents: [...step.agents, agent] } : step)) };
  if (where.beside === agent.id) return flow;
  return { ...cleared, steps: cleared.steps.map((step) => {
    const at = step.agents.findIndex((other) => other.id === where.beside);
    return at < 0 ? step : { ...step, mode: mode ?? step.mode, agents: step.agents.toSpliced(at + 1, 0, agent) };
  }) };
}
export function patchAgent(flow: Flow, id: string, patch: Partial<Agent>): Flow {
  const change = (agent: Agent) => (agent.id === id ? { ...agent, ...patch } : agent);
  return { ...flow, steps: flow.steps.map((step) => ({ ...step, agents: step.agents.map(change) })), bench: flow.bench.map(change) };
}
export const patchStep = (flow: Flow, id: string, patch: Partial<Step>): Flow => ({ ...flow, steps: flow.steps.map((step) => (step.id === id ? { ...step, ...patch } : step)) });
/** Gives an agent a new step right after the one it is in. A name that already exists means that step. */
export function intoNewStep(flow: Flow, agent: Agent, name: string): Flow {
  const known = flow.steps.find((step) => nameKey(step.name) === nameKey(name));
  if (known) return known.agents.includes(agent) ? flow : place(flow, agent, { step: known.id });
  const at = flow.steps.findIndex((step) => step.agents.some((other) => other.id === agent.id));
  return place(flow, agent, { gap: at < 0 ? flow.steps.length : at + 1, name });
}
/** Changes one or more parts of an agent's When. A part left empty goes away, which means "any". */
export function setWhen(flow: Flow, agent: Agent, part: When): Flow {
  const all = { ...agent.when, ...part }, when: When = {};
  if (all.skips?.length) when.skips = all.skips;
  if (all.technologies?.length) when.technologies = all.technologies;
  if (all.globs?.length) when.globs = all.globs;
  return patchAgent(flow, agent.id, { when });
}
export function switchType(flow: Flow, agent: Agent, type: string, on: boolean): Flow {
  const rest = (agent.when.skips ?? []).filter((id) => id !== type);
  // Always in the order of the flow's types, so switching off and on again is no change.
  const skips = flow.types.map(({ id }) => id).filter((id) => rest.includes(id) || (!on && id === type));
  return setWhen(flow, agent, { skips });
}

/** Adds a type of work. It starts with every agent on, or with the same ones as another type. */
export function addType(flow: Flow, name: string, like = ""): Flow {
  const type = { id: freshId(name, flow.types.map(({ id }) => id)), name: name.trim() };
  const next = { ...flow, types: [...flow.types, type] };
  return mapAgents(next, (agent) => (like && agent.when.skips?.includes(like) ? { ...agent, when: { ...agent.when, skips: [...agent.when.skips, type.id] } } : agent));
}
export const renameType = (flow: Flow, id: string, name: string): Flow => ({ ...flow, types: flow.types.map((type) => (type.id === id ? { ...type, name: name.trim() } : type)) });
export function removeType(flow: Flow, id: string): Flow {
  const next = { ...flow, types: flow.types.filter((type) => type.id !== id) };
  return agentsOf(flow).filter((agent) => agent.when.skips?.includes(id)).reduce((now, agent) => switchType(now, agent, id, true), next);
}

/** Changes one part of what comes before or after. A part left empty goes away, and with none left there is nothing there. */
export function setAround(around: Around | undefined, part: Around): Around | undefined {
  const { text, tests, check } = { ...around, ...part };
  const next: Around = { ...(text?.trim() ? { text } : {}), ...(tests ? { tests } : {}), ...(check?.trim() ? { check } : {}) };
  return Object.keys(next).length ? next : undefined;
}
/** What Toscanini runs there by itself, in words. */
export const runsThere = (around?: Around) => [around?.tests ? "the project's tests" : "", around?.check?.trim() ?? ""].filter(Boolean);
/** The same in a few words, with the instruction. */
export const beside = (around?: Around) => listed([...(around?.text?.trim() ? ["an instruction"] : []), ...runsThere(around)]);
/** Where the task goes when a check after this step fails: here if someone here edits files, or else the closest step before that does. */
export const fixerOf = (flow: Flow, step: Step) => flow.steps.slice(0, flow.steps.indexOf(step) + 1).reverse().find((one) => one.agents.some((agent) => agent.edits));
const joinAround = (all: (Around | undefined)[]) => { const list = all.flatMap((one) => one ?? []); return setAround(undefined, { text: list.flatMap(({ text }) => text ?? []).join("\n\n"), tests: list.some(({ tests }) => tests), check: [...new Set(list.flatMap(({ check }) => check ?? []))].join(" && ") }); };

export const removeAgent = (flow: Flow, id: string) => without(flow, id);

/** Into the step before or after. The steps themselves stay as they are. */
export function nudge(flow: Flow, id: string, by: -1 | 1): Flow {
  const at = flow.steps.findIndex((step) => step.agents.some((agent) => agent.id === id));
  const agent = findAgent(flow, id), next = flow.steps[at + by];
  return at < 0 || !agent || !next ? flow : place(flow, agent, { step: next.id });
}

// ---- a project keeps only what it changes

export const NO_CHANGES: Changes = { agents: {}, added: [] };
const strip = ({ agents, ...step }: Step) => ({ ...step, agents: agents.map((agent) => agent.id) });

/** No more skills is the same as an empty list of them, and nothing before or after the same as an empty one. */
const even = ({ before = {}, after = {}, ...agent }: Agent): Agent => ({ more: [], before, after, ...agent });
export function diff(base: Flow, now: Flow): Changes {
  const changes: Changes = { agents: {}, added: [] };
  for (const agent of agentsOf(now)) {
    const before = findAgent(base, agent.id);
    if (!before) { changes.added.push(agent); continue; }
    const fields = Object.fromEntries(Object.entries(even(agent)).filter(([key, value]) => !same(value, even(before)[key as keyof Agent])));
    if (Object.keys(fields).length) changes.agents[agent.id] = fields;
  }
  if (!same([now.steps.map(strip), now.bench.map((agent) => agent.id)], [base.steps.map(strip), base.bench.map((agent) => agent.id)])) {
    changes.layout = { steps: now.steps.map(strip), bench: now.bench.map((agent) => agent.id), seen: agentsOf(base).map((agent) => agent.id) };
  }
  return changes;
}
export const countChanges = (changes: Changes) => Object.keys(changes.agents).length + changes.added.length + (changes.layout ? 1 : 0);

export const bare = ({ schemaVersion, name, about, origin, icon, color, types, steps, bench, around, blocks, rounds }: Flow): Flow => ({ schemaVersion, name, about, origin, icon, color, types, steps, bench, ...(around ? { around } : {}), ...(blocks === undefined ? {} : { blocks }), ...(rounds === undefined ? {} : { rounds }) });
export const sharedFlows = (flows: SavedFlow[]) => flows.filter((flow) => !flow.project);
/** Every flow of a project, the main one first. */
export function views(project: Project): View[] {
  const { others, ...main } = tidyPlaces(project), places = placesOf({ ...main, others }), all = places.flatMap(({ types }) => types).length;
  const names = (ids: string[]) => main.base.types.filter(({ id }) => ids.includes(id)).map(({ name }) => name);
  return places.map((place, at) => ({ ...main, ...place, types: places.length > 1 ? place.types : main.types, main: !at, work: place.types.length === all ? null : names(place.types) }));
}
/** The flow that a task of this type of work runs. */
export const viewFor = (project: Project, type = ""): View => { const [main, ...others] = views(project); return others.find(({ types }) => types?.includes(type)) ?? main; };
/** It is the main flow, and every type of work has another one. */
const idle = ({ work }: View) => work?.length === 0;
/** Where a flow is used, once for each project. */
export const usesOf = (flow: { id: string }, projects: Project[]) => projects.flatMap(views).filter((view) => view.flow === flow.id);
export const placeHref = ({ id, flow, main }: Pick<View, "id" | "flow" | "main">) => `#/project/${id}${main ? "" : `/${flow}`}`;
/** The project, and the types when they do not all use this flow. */
export const placeName = (view: View) => `${view.name}${!view.work ? "" : idle(view) ? ", main flow" : `, for ${listed(view.work)}`}`;
/** Where a flow opens. One of a project that runs another flow opens as itself. */
export const flowHref = (flow: SavedFlow, projects: Project[]) => { const [use] = flow.project ? usesOf(flow, projects) : []; return use ? placeHref(use) : `#/flow/${flow.id}`; };
export function usedBy(flow: SavedFlow, projects: Project[]) {
  const uses = usesOf(flow, projects);
  if (flow.project) return `Only for ${projects.find((project) => project.id === flow.project)?.name ?? "one project"}${!uses.length ? ", not in use" : idle(uses[0]) ? ": its main flow, for no type now" : uses[0].work ? `, for ${listed(uses[0].work)}` : ""}`;
  const names = (list: View[]) => listed(list.map(({ name }) => name)), whole = uses.filter(({ work }) => !work), rest = uses.filter(idle);
  const by = [...(whole.length ? [`by ${names(whole)}`] : []), ...uses.filter(({ work }) => work?.length).map(({ name, work }) => `by ${name} for ${listed(work!)}`)];
  return [by.length ? `Used ${by.length < 2 ? by[0] : `${by.slice(0, -1).join(", ")}, and ${by.at(-1)}`}` : "", rest.length ? `Main flow of ${names(rest)}, for no type now` : ""].filter(Boolean).join(". ") || "No project uses it yet";
}
/** What the card of a flow says: who uses it as it is, and apart, with a link, each project that changed something only there. */
export function whoUses(flow: SavedFlow, projects: Project[]) {
  const changed = flow.project ? [] : usesOf(flow, projects).filter(({ changes }) => countChanges(changes)), rest = projects.filter(({ id }) => !changed.some((view) => view.id === id));
  const note = changed.length && !usesOf(flow, rest).length ? "" : usedBy(flow, rest);
  return { note, changed: changed.map((view) => ({ name: view.name, href: placeHref(view), text: `${!view.work ? "" : idle(view) ? ", main flow for no type now" : ` for ${listed(view.work)}`}, ${changedOnly(view)} there` })) };
}

// ---- which flow each type of work uses

const byType = (project: Project, others: FlowPlace[], types: string[] | null): Project => tidyPlaces({ ...project, types, ...(others.length || project.others ? { others } : {}) });
/** The project with another flow for one type of work, or with that type off when there is no flow. */
export function chooseFlow(project: Project, type: string, flow: SavedFlow | null): Project {
  const order = project.base.types.map(({ id }) => id), on = order.filter((id) => (id === type ? flow : !project.types || project.types.includes(id))), types = on.length === order.length ? null : on;
  const others = (project.others ?? []).map((place) => ({ ...place, types: place.types.filter((id) => id !== type) }));
  if (!flow || flow.id === project.flow) return byType(project, others, types);
  const found = others.some((place) => place.flow === flow.id);
  return byType(project, found ? others.map((place) => (place.flow === flow.id ? { ...place, types: [...place.types, type] } : place)) : [...others, { types: [type], flow: flow.id, base: bare(flow), changes: NO_CHANGES }], types);
}
/** The project with a type just made in its main flow turned on. With no list all are on already. One that something waits for is in the list too. */
export const turnOn = (project: Project, type: string): Project => (!project.types || project.types.includes(type) ? project : { ...project, types: [...project.types, type] });
/** The project with only its main flow, for every type of work. */
export const oneFlow = (project: Project) => byType(project, [], null);
/** Another main flow means another base, so the changes made only in the project would not fit it anymore. */
export const moveMain = (project: Project, flow: SavedFlow): Project => tidyPlaces({ ...project, flow: flow.id, base: bare(flow), changes: NO_CHANGES });
const nameIn = ({ base, flow }: FlowPlace | View, flows: SavedFlow[]) => flows.find(({ id }) => id === flow)?.name ?? base.name;
const changedOnly = (view: Pick<View, "changes">) => { const many = countChanges(view.changes); return `with ${many} ${many === 1 ? "change" : "changes"} only`; };
/** The flows with changes only there that `next` does not use anymore: the ones in use now, and the ones that wait, when they do not wait
    anymore either. A flow stays with its changes, and not only by its id, and what another flow of `next` says too is not lost. */
function lost(project: Project, next: Project, flows: SavedFlow[]) {
  const stay = views(next), waiting = waitingIn(project), still = waitingIn(tidyPlaces(next)), says = (place: FlowPlace | View) => inOrder(runs({ ...place, id: project.id }, flows));
  return [...views(project), ...waiting.filter(({ flow }) => !still.some((other) => other.flow === flow))].filter((place) => isChanged(place) && !stay.some((other) => (other.flow === place.flow && isChanged(other)) || same(says(other), says(place))));
}
/** Their names. */
export const leftBehind = (project: Project, next: Project, flows: SavedFlow[]) => lost(project, next, flows).map((place) => nameIn(place, flows));
/** What the person is asked before the project becomes `next`, or nothing when no change made only there is left behind. */
export function leaving(project: Project, next: Project, flows: SavedFlow[]) {
  const left = lost(project, next, flows), wait = left.filter(({ flow }) => waitingIn(tidyPlaces(next)).some((place) => place.flow === flow)), names = (places: typeof left) => listed(places.map((place) => nameIn(place, flows)));
  if (!left.length) return "";
  return `The changes made only in ${project.name}${project.others?.length ? `, in ${names(left)},` : ""} do not come along.${wait.length ? ` ${wait.length === left.length ? "They" : `The ones in ${names(wait)}`} wait in Projects, and count again when the type of work comes back.` : ""}`;
}
/** The same question for a project that takes the newest text of a flow it follows, in `view`. */
export const leavingOnUpdate = (project: Project, view: View, flow: SavedFlow, flows: SavedFlow[]) => leaving(project, withPlace(project, flow.id, follow(view, flow)), flows);
/** The flows that wait for a type of work that the main flow lost, by name and in words, or null. */
export function whatWaits(project: Project, flows: SavedFlow[]) {
  const waiting = waitingIn(project), types = [...new Set(waiting.flatMap((place) => place.types.map((type) => place.base.types.find(({ id }) => id === type)?.name ?? type)))];
  return waiting.length ? { names: listed(waiting.map((place) => nameIn(place, flows))), text: `${listed(waiting.map((place) => `${nameIn(place, flows)} ${changedOnly(place)} here`))}, until the main flow has ${types.join(" or ")} again` } : null;
}
/** The project without the ones that wait. Their changes are gone for good. */
export const letGo = (project: Project): Project => { const waiting = waitingIn(project); return waiting.length ? { ...project, others: project.others!.filter((place) => !waiting.includes(place)) } : project; };
/** Whether something was changed only in the project, in a flow that it uses or that waits. */
export const hasOwnChanges = (project: Project) => [...views(project), ...waitingIn(project)].some(isChanged);
/** Why a flow cannot be deleted, or nothing. */
export function whyKept(flow: SavedFlow, flows: SavedFlow[], projects: Project[]) {
  const users = usesOf(flow, projects).map(({ name }) => name), waiting = projects.filter((project) => waitingIn(project).some((place) => place.flow === flow.id)).map(({ name }) => name);
  if (users.length) return `${listed(users)} ${users.length > 1 ? "use" : "uses"} it. Give ${users.length > 1 ? "them" : "it"} another flow in Projects first, then you can delete this one.`;
  if (waiting.length) return `${listed(waiting)} ${waiting.length > 1 ? "have" : "has"} changes in it that wait for a type of work. Discard them in Projects first, then you can delete this one.`;
  return !flow.project && sharedFlows(flows).length === 1 ? "It is your only flow, so it stays." : "";
}
/** A flow made only for a project is used as it is now, so its text there follows each edit of it. */
export const live = (project: Project, flows: SavedFlow[]): Project => flows.filter((flow) => flow.project === project.id && follows(project, flow.id)).reduce((now, flow) => withPlace(now, flow.id, { base: bare(flow), changes: NO_CHANGES }), project);

type Theirs = { name: string; flow: string; flowRev: number };
/** The flows that a repository runs, in the order they are said: the main one, and each other with the words around it. */
export const theirFlows = ({ name, flow, flowRev, flows }: Theirs & { flows: (Theirs & { types: WorkType[] })[] }) => [{ name, flow, flowRev, before: "", after: "" }, ...flows.map((one, at) => ({ ...one, before: at === flows.length - 1 ? ", and " : ", ", after: ` for ${listed(one.types.map((type) => type.name))}` }))];
/** Whether the page has the flow that a repository runs, as Studio has it now. An older one, or none, waits for the page to load again. */
export const upToDate = ({ flow, flowRev }: { flow: string; flowRev: number }, flows: SavedFlow[]) => flows.some(({ id, rev }) => id === flow && rev >= flowRev);
/** Whether a repository runs a flow that came to Studio after the page loaded. Without it here, its link would lead to another one. */
export const missesFlow = (theirs: (Parameters<typeof theirFlows>[0] | undefined)[], flows: SavedFlow[]) => theirs.some((one) => !!one && theirFlows(one).some((each) => each.flow && !upToDate(each, flows)));
/** What leaves Studio with a project, in words. */
export function takenAway(project: Project, flows: SavedFlow[]) {
  const own = flows.filter((flow) => flow.project === project.id);
  if (!own.length) return "What you changed in the flow only for it goes with it.";
  return `${own.length === 1 ? "The flow made only for it goes" : `The ${own.length} flows made only for it go`} with it${hasOwnChanges(project) ? ", and what you changed only there" : ""}.`;
}
/** What an address shows: a flow, and the project it is seen in, with only that flow. `place` is the flow of some types, and without it, or when
    the project does not use it anymore, it is the main one. */
export function opened({ page, id, place = "" }: { page: string; id: string; place?: string }, flows: SavedFlow[], projects: Project[]) {
  const all = projects.flatMap(views), asked = page === "flow" ? flows.find((flow) => flow.id === id) : undefined;
  const project = (page === "project" ? all.find((view) => view.id === id && view.flow === place) ?? all.find((view) => view.id === id) : all.find((view) => asked?.project && view.id === asked.project && view.flow === id)) ?? null;
  return { project, flow: flows.find((flow) => flow.id === (project?.flow ?? id)) ?? sharedFlows(flows)[0] };
}
/** The main flow a project runs, or the one of a view. One made only for it is used as it is; a shared one comes with what the project changes. */
export function runs(project: Pick<Project, "id" | "flow" | "base" | "changes">, flows: SavedFlow[]): Flow {
  const own = flows.find((flow) => flow.id === project.flow && flow.project === project.id);
  return own ? bare(own) : applyChanges(project.base, project.changes);
}
/** Technologies some agent of the flow has a skill for, or waits for. */
export const techsOf = (flow: Flow) => [...new Set(agentsOf(flow).flatMap((agent) => [...skillsOf(agent).map((item) => item.for).filter(isTechnology), ...(agent.when.technologies ?? [])]))];
const inOrder = (flow: Flow) => { const { types, steps, bench } = mapAgents(flow, even); return [types, steps, bench, flow.blocks, flow.rounds]; };
export const isBehind = (project: Pick<Project, "base">, flow: Flow & { project?: string }) => !flow.project && !same(inOrder(project.base), inOrder(flow));

/** What arrives when a project moves from the version it follows to the latest one, in words. */
export function news(from: Flow, to: Flow): string[] {
  const change = diff(from, to);
  const gone = agentsOf(from).filter((agent) => !findAgent(to, agent.id));
  return [
    ...change.added.map((agent) => `${agent.name} is new`),
    ...Object.keys(change.agents).map((id) => `${findAgent(to, id)!.name} changed`),
    ...gone.map((agent) => `${agent.name} is gone`),
    ...(change.layout && !change.added.length && !gone.length ? ["the steps changed"] : []),
    ...(same(from.types, to.types) ? [] : ["the types of work changed"]),
    ...(from.blocks === to.blocks && from.rounds === to.rounds ? [] : ["what sends a task back changed"]),
  ];
}
/** The shared agent became someone of the team, but this project had changed who it is. */
function staysApart(project: Pick<Project, "base" | "changes">, flow: Flow, id: string) {
  const mine = project.changes.agents[id], next = findAgent(flow, id);
  return !!next?.member && !findAgent(project.base, id)?.member && mine.member === undefined && Object.keys(personOf(next)).some((key) => key in mine);
}
// These three keep one list between them, so who changed one of them changed the skills.
const SKILLS = ["skill", "skills", "more"] as const;
const changesSkills = (change: Partial<Agent> = {}) => SKILLS.some((key) => key in change);
/** Agents changed on both sides. The project's version stays. */
export function clashes(project: Pick<Project, "base" | "changes">, flow: Flow): string[] {
  const arriving = diff(project.base, flow).agents;
  return Object.entries(project.changes.agents)
    .filter(([id, mine]) => Object.keys(arriving[id] ?? {}).some((key) => key in mine) || (changesSkills(arriving[id]) && changesSkills(mine)) || staysApart(project, flow, id))
    .map(([id]) => findAgent(flow, id)?.name ?? id);
}
/** Agents a project adjusted that the global flow no longer has. They stay, as agents of this project. */
export function follow(project: Pick<Project, "base" | "changes">, flow: Flow): Pick<Project, "base" | "changes"> {
  const lost = Object.keys(project.changes.agents).filter((id) => !findAgent(flow, id) && findAgent(project.base, id));
  const now = applyChanges(project.base, project.changes);
  const kept = lost.map((id) => findAgent(now, id)!);
  const added = [...project.changes.added, ...kept];
  const base = bare(flow);
  // A project with its own steps still follows what comes before and after each one, where it did not change that.
  const own = project.changes.layout, old = (id: string) => project.base.steps.find((step) => step.id === id), fresh = (id: string) => base.steps.find((step) => step.id === id);
  const sides = (step: Omit<Step, "agents">) => { const [was, is] = [old(step.id), fresh(step.id)], side = (key: "before" | "after") => (was && is && same(step[key] ?? {}, was[key] ?? {}) ? is[key] : step[key]); return { before: side("before"), after: side("after") }; };
  const layout = own && { ...own, steps: own.steps.map((step) => ({ ...step, ...sides(step) })) };
  const mine = (id: string, change: Partial<Agent>): Partial<Agent> => { const own = findAgent(now, id); if (!own) return change; if (!staysApart(project, flow, id)) return changesSkills(change) ? { ...change, skill: own.skill, skills: own.skills, more: own.more ?? [] } : change; return { ...change, ...personOf(own), instructions: own.instructions, rules: own.rules, member: "" }; };
  const changes: Changes = { ...project.changes, ...(layout ? { layout } : {}), agents: Object.fromEntries(Object.entries(project.changes.agents).filter(([id]) => !lost.includes(id)).map(([id, change]) => [id, mine(id, change)])), added };
  if (kept.length && !changes.layout) {
    let next = applyChanges(base, { ...changes, added: project.changes.added });
    for (const agent of kept) {
      const step = project.base.steps.find((other) => other.agents.some((one) => one.id === agent.id));
      const beside = next.steps.find((other) => other.id === step?.id)?.agents.at(-1);
      next = place(next, agent, beside ? { beside: beside.id } : { gap: next.steps.length });
    }
    return { base, changes: diff(base, next) };
  }
  return { base, changes };
}

const FACES = ["smile", "beard", "long", "glasses", "short", "bun", "robot", "curls", "moustache", "cat", "headphones", "pigtails"];
export const COLORS = ["#2F6BFF", "#0B8A6A", "#B8429A", "#7A4FD6", "#CC420C", "#0E7C9E", "#A8650A", "#C2304F", "#4B7A1E", "#5B6472"];
export function newAgent(flow: Flow, name: string, given: Partial<Agent>): Agent {
  const agents = agentsOf(flow);
  const color = COLORS.toSorted((a, b) => agents.filter((agent) => agent.color === a).length - agents.filter((agent) => agent.color === b).length)[0];
  return { id: freshId(name, agents.map((agent) => agent.id)), name, color, face: FACES[agents.length % FACES.length], about: "", skill: null, skills: {}, when: {}, edits: false, onReject: "ask", instructions: "", rules: [], member: "", ...given };
}

// ---- the team

/** How an agent looks in a flow when it is someone of the team. What they know stays with them. */
export const asMember = (member: Member) => ({ ...personOf(member), member: member.id, instructions: "", rules: [] });
export type Post = { flow: SavedFlow; steps: string[] };
/** Where someone of the team works: the flows, with their steps, and the projects that run them, each with the first of its flows that has them. */
export function worksIn(id: string, flows: SavedFlow[], projects: Project[]) {
  const stepsOf = (flow: Flow) => flow.steps.filter((step) => step.agents.some((agent) => agent.member === id)).map((step) => step.name);
  const posts: Post[] = flows.map((flow) => ({ flow, steps: stepsOf(flow) })).filter(({ flow, steps }) => steps.length || flow.bench.some((agent) => agent.member === id));
  return { posts, projects: projects.flatMap((project) => views(project).find((view) => !idle(view) && stepsOf(runs(view, flows)).length) ?? []) };
}

// ---- what is on screen and what arrives

/** Remembers what was touched here and when, so an answer that left before that never takes it back. `accept` says if an
    answer that left at `start` is newer than the one on screen. `clear` forgets what was touched, and time goes on. */
export function createTouched() {
  const when = new Map<string, number>();
  let tick = 0, shown = 0;
  return {
    accept: (start: number) => { if (start < shown) return false; shown = start; return true; },
    clear: () => { when.clear(); },
    now: () => (tick += 1),
    touch: (key: string) => { when.set(key, (tick += 1)); },
    since: (key: string, start: number) => (when.get(key) ?? 0) > start,
  };
}
/** The list that arrived, with each one that is `mine` as it is on screen: also when it is new here, or gone. */
export function merge<T extends { id: string }>(fresh: T[], shown: T[], mine: (id: string) => boolean): T[] {
  const here = new Map(shown.map((item) => [item.id, item]));
  const arrived = fresh.flatMap((item) => (mine(item.id) ? here.get(item.id) ?? [] : item)), known = new Set(fresh.map(({ id }) => id));
  return [...arrived, ...shown.filter(({ id }) => !known.has(id) && mine(id))];
}
