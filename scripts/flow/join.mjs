// Who joins a task. The same rules the Studio screen uses in studio/src/model.ts; tests/flow.test.mjs keeps the two equal.

export function matches(glob, path) {
  const pattern = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*\/|\*\*|\*|\?/g, (part) => (part === "**/" ? "(?:.*/)?" : part === "**" ? ".*" : part === "*" ? "[^/]*" : "[^/]"));
  return new RegExp(`^${pattern}$`, "i").test(path);
}

/** A path with "/" at its end is a folder, where nobody knows which files change, so it fits a pattern that can match in it: each end of the pattern is tried there. */
const fitsPath = (glob, path) => matches(glob, path) || (path.endsWith("/") && glob.split("/").some((_, at, parts) => matches(glob, `${path.replace(/^(\.?\/+)+/, "")}${parts.slice(at).join("/")}`.replace(/\*+|\?/g, "x"))));
export const fitsType = ({ when }, { type }) => !type || !when.skips?.includes(type);
const fitsFiles = ({ when }, { files }) => !when.globs || !files || files.some((file) => when.globs.some((glob) => fitsPath(glob, file)));
/** A file outside every folder has no technology, but an agent whose own pattern matches it is for it. That a planned folder could have such a file is not enough. */
const fitsTechnology = (agent, { technologies, outside }) => !agent.when.technologies || !technologies || agent.when.technologies.some((id) => technologies.includes(id)) || Boolean(agent.when.globs && outside?.files.some((file) => agent.when.globs.some((glob) => matches(glob, file))));
export const fits = (agent, task) => fitsType(agent, task) && fitsTechnology(agent, task) && fitsFiles(agent, task);

/** Of an agent that only fits because a planned folder can have files for it nobody knows yet, so one for the technology goes first. */
const guessed = ({ when }, { files }) => Boolean(when.globs && files && !files.some((file) => when.globs.some((glob) => matches(glob, file))));
const rank = (agent, task) => (agent.when.technologies || agent.when.globs ? (guessed(agent, task) ? 0.5 : 0) : agent.when.skips ? 1 : 2);
/** A "pick one" step chooses once for each folder the task touches. */
const parts = (step, task) => (step.mode === "pick-one" && task.places?.length ? task.places.map((place) => ({ ...task, outside: null, ...place })) : [task]);
/** Where a task with only files outside every folder would leave a step with nobody for its type of work, they count as any technology. */
const counted = (step, task) => (task.outside && !task.places?.length && !step.agents.some((agent) => fits(agent, task)) ? { ...task, technologies: task.outside.technologies } : task);
const able = (step, task) => step.agents.filter((agent) => fits(agent, task));
const best = (step, part) => able(step, part).sort((a, b) => rank(a, part) - rank(b, part))[0];
export function joining(step, given) {
  const task = counted(step, given);
  if (step.mode === "together" || (!task.technologies && !task.files)) return able(step, task);
  const picked = parts(step, task).map((part) => best(step, part));
  return step.agents.filter((agent) => picked.includes(agent));
}

/** Which folders are for each agent that a "pick one" step picks. */
export function shares(step, task) {
  const own = {};
  for (const part of parts(step, task)) {
    const agent = part.dir !== undefined && best(step, part);
    if (agent) (own[agent.id] ??= []).push(part.dir || "/");
  }
  return own;
}

export function whyOut(flow, step, agent, given) {
  const task = counted(step, given);
  if (!fitsType(agent, task)) return `off for ${flow.types.find((type) => type.id === task.type)?.name ?? task.type}`;
  const all = parts(step, task), near = all.filter((part) => fitsTechnology(agent, part));
  if (!near.length) return `only for ${agent.when.technologies.join(" or ")}${fitsTechnology(agent, task) ? ", and files outside the folders add nobody here" : ""}`;
  if (!near.some((part) => fitsFiles(agent, part))) return `no changed file matches ${agent.when.globs[0]}${agent.when.globs.length > 1 ? ` or its other ${agent.when.globs.length - 1} patterns` : ""}${fitsFiles(agent, task) ? " in the folders it could be picked for" : ""}`;
  return `only one agent runs in ${step.name}${all.length > 1 ? " for each folder" : ""}`;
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
