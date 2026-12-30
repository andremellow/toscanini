// Who joins a task. The same rules the Studio screen uses in studio/src/model.ts; tests/flow.test.mjs keeps the two equal.

export function matches(glob, path) {
  const pattern = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*\/|\*\*|\*|\?/g, (part) => (part === "**/" ? "(?:.*/)?" : part === "**" ? ".*" : part === "*" ? "[^/]*" : "[^/]"));
  return new RegExp(`^${pattern}$`, "i").test(path);
}

/** What an agent can wait for that a file name cannot tell: a screen can be written in PHP. In a task somebody answers it, yes or no, with a reason.
    The lists are the ones of Studio (FILE_KINDS in studio/src/model.ts), and a flow says which one it means by having exactly that list. */
export const SUBJECTS = [
  { id: "screens", says: "screens change", ask: "Does this task change what a person sees or uses on a screen, page or view, in any language or file?", globs: ["**/views/**", "**/components/**", "**/screens/**", "**/pages/**", "**/ui/**", "**/*.blade.php", "**/*.tsx", "**/*.vue", "**/*.svelte", "**/*View.swift", "**/*.dart"] },
  { id: "database", says: "the database changes", ask: "Does this task change how data is stored: tables, columns, indexes, migrations, or what a query writes?", globs: ["**/migrations/**", "**/models/**", "**/*.sql", "**/schema.*"] },
  { id: "payments", says: "payments change", ask: "Does this task change how money is charged, refunded, billed or shown on an invoice?", globs: ["**/*payment*/**", "**/*payment*", "**/*billing*/**", "**/*billing*", "**/*checkout*/**", "**/*checkout*", "**/*invoice*"] },
];
export const subjectOf = ({ when }) => (when.globs ? SUBJECTS.find(({ globs }) => globs.length === when.globs.length && globs.every((glob, at) => glob === when.globs[at])) : undefined);
/** A "no" stands until somebody who read the code says otherwise. "unsure" counts as a yes. */
export const saidNo = (answer) => answer?.says === "no" && (!answer.check || answer.check.says === "no");

/** A path with "/" at its end is a folder, where nobody knows which files change, so it fits a pattern that can match in it: each end of the pattern is tried there. */
const fitsPath = (glob, path) => matches(glob, path) || (path.endsWith("/") && glob.split("/").some((_, at, parts) => matches(glob, `${path.replace(/^(\.?\/+)+/, "")}${parts.slice(at).join("/")}`.replace(/\*+|\?/g, "x"))));
export const fitsType = ({ when }, { type }) => !type || !when.skips?.includes(type);
const hasFiles = ({ when }, files) => files.some((file) => when.globs.some((glob) => fitsPath(glob, file)));
/** `subjects` has the answers of the task. Without it, in Studio and in tasks of an earlier version, the file names decide. A subject nobody
    answered yet leaves nobody out. */
const answered = (agent, { subjects }) => (subjects ? subjectOf(agent) : undefined);
function fitsFiles(agent, { files, subjects }) {
  const subject = answered(agent, { subjects });
  if (subject) return !saidNo(subjects[subject.id]);
  return !agent.when.globs || !files || hasFiles(agent, files);
}
/** A file outside every folder has no technology, but an agent whose own pattern matches it is for it. That a planned folder could have such a file is not enough. */
const fitsTechnology = (agent, { technologies, outside }) => !agent.when.technologies || !technologies || agent.when.technologies.some((id) => technologies.includes(id)) || Boolean(agent.when.globs && outside?.files.some((file) => agent.when.globs.some((glob) => matches(glob, file))));
export const fits = (agent, task) => fitsType(agent, task) && fitsTechnology(agent, task) && fitsFiles(agent, task);
/** Somebody asked for this agent by name, with a reason. It can bring one that checks, never one that changes code, and never against the type of work. */
export const callOf = (agent, task) => (agent.edits || !fitsType(agent, task) ? undefined : task.calls?.find((call) => call.agents.includes(agent.id)));

/** Of an agent that only fits because a planned folder can have files for it nobody knows yet, so one for the technology goes first. */
const guessed = (agent, { files, subjects }) => Boolean(agent.when.globs && !answered(agent, { subjects }) && files && !files.some((file) => agent.when.globs.some((glob) => matches(glob, file))));
const rank = (agent, task) => (agent.when.technologies || agent.when.globs ? (guessed(agent, task) ? 0.5 : 0) : agent.when.skips ? 1 : 2);
/** A "pick one" step chooses once for each folder the task touches. */
const parts = (step, task) => (step.mode === "pick-one" && task.places?.length ? task.places.map((place) => ({ ...task, outside: null, ...place })) : [task]);
/** Where a task with only files outside every folder would leave a step that edits code with nobody for its type of work, they count as any
    technology, so somebody does the work. In a step that only looks they bring nobody: a specialist has nothing of its own to see there. A task
    of an earlier version (`old`) ends by the rule it began with, the same in every step. */
const counted = (step, task) => (task.outside && (task.old || step.agents.some((agent) => agent.edits)) && !task.places?.length && !step.agents.some((agent) => fits(agent, task)) ? { ...task, technologies: task.outside.technologies } : task);
const able = (step, task) => step.agents.filter((agent) => fits(agent, task));
const first = (step, part, order) => able(step, part).sort((a, b) => order(a, part) - order(b, part))[0];
/** Where one agent is picked for each folder, the file names only help to say in which folder the screen is: when they show it in one that this agent gets,
    it goes last in the others, and still takes a folder that nobody else can. */
const shownElsewhere = (step, agent, part) => Boolean(answered(agent, part) && part.dir !== undefined && !hasFiles(agent, part.files) && part.places.some((place) => hasFiles(agent, place.files) && first(step, { ...part, ...place }, rank) === agent));
const best = (step, part) => first(step, part, (agent) => (shownElsewhere(step, agent, part) ? 3 : rank(agent, part)));
export function joining(step, given) {
  const task = counted(step, given);
  const all = step.mode === "together" || (!task.technologies && !task.files) ? able(step, task) : parts(step, task).map((part) => best(step, part));
  return step.agents.filter((agent) => all.includes(agent) || callOf(agent, task));
}

/** What somebody wrote goes in a sentence in one line, and not too long. It is saved with its line breaks, because what leaves this computer
    goes through `free`, the filter that takes code and secrets out (`plainLine` in ../studio/runs.mjs), which reads line by line. So each text goes
    through it by itself, before it is in any sentence, and the words around it never do. */
export const asIs = (text) => String(text ?? "");
export const clean = (text, free = asIs) => free(text).replace(/\s+/g, " ").trim().slice(0, 300).trim();
export const clause = (text, free) => clean(text, free).replace(/[.\s]+$/, "");

/** Which folders are for each agent that a "pick one" step picks. */
export function shares(step, task) {
  const own = {};
  for (const part of parts(step, task)) {
    const agent = part.dir !== undefined && best(step, part);
    if (agent) (own[agent.id] ??= []).push(part.dir || "/");
  }
  return own;
}

export function whyOut(flow, step, agent, given, free = asIs) {
  const task = counted(step, given);
  if (!fitsType(agent, task)) return `off for ${flow.types.find((type) => type.id === task.type)?.name ?? task.type}`;
  const all = parts(step, task), near = all.filter((part) => fitsTechnology(agent, part));
  if (!near.length) return `only for ${agent.when.technologies.join(" or ")}${fitsTechnology(agent, task) ? ", and files outside the folders add nobody here" : ""}`;
  const subject = answered(agent, task);
  if (subject && saidNo(task.subjects[subject.id])) return noWords(subject, task.subjects[subject.id], free);
  if (!near.some((part) => fitsFiles(agent, part))) return `no changed file matches ${free(agent.when.globs[0])}${agent.when.globs.length > 1 ? ` or its other ${agent.when.globs.length - 1} patterns` : ""}${fitsFiles(agent, task) ? " in the folders it could be picked for" : ""}`;
  return `only one agent runs in ${step.name}${all.length > 1 ? " for each folder" : ""}`;
}

const noWords = (subject, { why, by, check }, free) => `${by} said no to "${subject.says}": ${clause(why, free)}${check ? `. ${check.by} read the code and agreed: ${clause(check.why, free)}` : ""}`;
/** Why an agent joined, for the history: the same questions as in whyOut, from the other side. */
export function whyIn(step, agent, given, free = asIs) {
  const call = callOf(agent, given), task = counted(step, given), here = parts(step, task).filter((part) => fits(agent, part));
  if (call && !here.length) return `${call.by} called it: ${clause(call.why, free)}`;
  const why = [], subject = answered(agent, task), answer = subject && task.subjects[subject.id];
  if (agent.when.technologies) {
    if (task !== given) why.push("nobody else could join for files outside the folders");
    else if (!task.files) why.push("which files change is not known");
    else {
      const files = here.flatMap((part) => part.places && part.dir === undefined ? part.places.filter((place) => agent.when.technologies.some((id) => place.technologies.includes(id))).flatMap((place) => place.files) : part.files ?? []);
      const named = [...new Set(files)].filter((file) => file && file !== ".");
      why.push(`for ${agent.when.technologies.join(" or ")}${named.length ? `: ${free(named[0])}${named.length > 1 ? ` and ${named.length - 1} more` : ""}` : ""}`);
    }
  }
  if (subject) {
    const by = answer?.check && answer.check.says !== "no" ? answer.check : answer;
    why.push(!by ? `nobody said yet if ${subject.says}` : by.says === "unsure" ? `${by.by} was not sure if ${subject.says}: ${clause(by.why, free)}` : `${by.by} said that ${subject.says}: ${clause(by.why, free)}`);
  } else if (agent.when.globs) {
    const file = task.files?.find((name) => agent.when.globs.some((glob) => fitsPath(glob, name)));
    why.push(file ? `${free(file)} matches its files` : "which files change is not known");
  }
  if (why.length) return why.join(", and ");
  return step.mode === "pick-one" && step.agents.length > 1 ? "nobody more specific fits" : "always";
}

export const canBlock = (agent) => agent.onReject !== "warn" && agent.rules.some((rule) => rule.level === "block");
export const agentsIn = (flow) => flow.steps.flatMap((step) => step.agents);
export const technologiesOf = (areas) => [...new Set((areas ?? []).map((area) => area.technology))];

/** "ios", "./ios" and "/ios/" are all "ios/". The whole project is "". */
export const folder = (path) => { const name = path.replace(/^(\.?\/+)+/, "").replace(/\/+$/, ""); return name && name !== "." ? `${name}/` : ""; };
/** The folder a planned pattern is about: "ios/**" and "ios/*" are "ios". A pattern of files, such as "ios/*.swift", is like one file there. */
export const about = (path) => path.replace(/\/+$/, "").replace(/(^|\/)([^/]*[*?][^/]*\/.*|[^/.]*[*?][^/.]*)$/, "");
/** What the files of a task say about it: the technologies of the folders they are in, and each of these folders apart, in `places`.
    The deepest folder counts. A file outside all of them is of no known technology, and goes in `outside` with the ones of the
    project. A task whose files are not known can be of any technology. */
export function touched(areas, files) {
  if (!areas.length || !files?.length) return { technologies: areas.length ? technologiesOf(areas) : null, files };
  const dirs = [...new Set(areas.map((area) => folder(area.dir)))], places = new Map();
  const add = (dir, ...paths) => places.set(dir, [...new Set([...(places.get(dir) ?? []), ...paths])]);
  const outside = [];
  for (const file of files) {
    const path = folder(about(file)), own = dirs.filter((dir) => path.startsWith(dir)).sort((a, b) => b.length - a.length)[0];
    // A planned folder stands for the ones inside it. The rest of it is of the folder around, or outside when there is none.
    const inner = dirs.filter((dir) => dir !== path && dir.startsWith(path));
    // Of a pattern of files, only what it says is planned there: "ios/*.swift" for "**/*.swift".
    const wild = file.search(/[^/]*[*?]/), inIt = (dir) => (file.endsWith("/") ? [dir] : wild < 0 ? [file, dir] : [file, `${dir}${file.slice(wild)}`]);
    for (const dir of inner) add(dir, ...inIt(dir));
    if (own !== undefined) add(own, file);
    else outside.push(file);
  }
  const at = (dir) => technologiesOf(areas.filter((area) => folder(area.dir) === dir));
  const list = dirs.filter((dir) => places.has(dir)).map((dir) => ({ dir, technologies: at(dir), files: places.get(dir) }));
  return { technologies: [...new Set(list.flatMap((place) => place.technologies))], files: [...new Set([...files, ...list.flatMap((place) => place.files)])], places: list, outside: outside.length ? { files: outside, technologies: technologiesOf(areas) } : null };
}
