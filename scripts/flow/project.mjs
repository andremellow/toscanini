// Puts a flow into a project as text, and keeps it up to date.
//
//   .toscanini/flow.json, flow.md   the flow, resolved for this project
//   .toscanini/skills/              the skills its agents read
//   .toscanini/lock.json            what Toscanini wrote, to tell a file it wrote from one a person changed
//   .claude/agents, .codex/agents   one file per agent
//   .claude/settings.json, .codex/hooks.json, AGENTS.md, CLAUDE.md   only Toscanini's own part
//   .toscanini/runtime/             tasks, never in Git
//
// The flows that only some types of work use are a second set, with the same parts and a lock.json of its own. An earlier version knows
// only the first set, and takes out of the project whatever is in that lock.json and not in the main flow.
//
//   .toscanini/flows/types.json, <type>.md, skills/, lock.json
//   .claude/agents/toscanini-<type>--*, .codex/agents/toscanini-<type>--*

import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync, rmSync, rmdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { tidyOthers } from "../studio/changes.mjs";
import { cleanFlow, cleanTests, isId, markOfFlow } from "../studio/flow.mjs";
import { calledAs, digest, git, inside, isHere, json, locked, mainFolder, parsed, readJson, real, toscaniniHome, version, write } from "./common.mjs";
import { agentsIn, technologiesOf } from "./join.mjs";
import { agentText, claudeAgent, codexAgent, END, flowText, line, policy, START } from "./render.mjs";
import { collectSkills } from "./skills.mjs";

export const TOOLS = ["claude", "codex"];
export const FLOW = ".toscanini/flow.json", TYPES = ".toscanini/flows/types.json";
const MAIN = { flow: FLOW, lock: ".toscanini/lock.json", skills: ".toscanini/skills" }, MORE = { flow: TYPES, lock: ".toscanini/flows/lock.json", skills: ".toscanini/flows/skills" };
const SETS = [MAIN, MORE], LOCK = MAIN.lock;
export const RUNTIME = ".toscanini/runtime";
/** The types.json that a person changed, as it was the last time an update took something out of it. */
export const COPY = `${RUNTIME}/types.json`;
/** Everything Toscanini writes while a task runs, checked before the first of it is written. */
export function checkRuntime(root) {
  for (const name of ["tasks", "sessions", "events.jsonl", "lessons.json", "history.json"]) inside(root, `${RUNTIME}/${name}`);
}
/** The files a person shares with Toscanini. The other ones it writes are its own. */
const HOOKS = { claude: ".claude/settings.json", codex: ".codex/hooks.json" };
const SHARED = ["AGENTS.md", "CLAUDE.md", ".claude/CLAUDE.md", ...Object.values(HOOKS), ".toscanini/.gitignore"];
/** Where a shared file is written: a link stays, and what it leads to changes. */
const placeOf = (root, path) => real(join(root, path));
const isLink = (path) => Boolean(lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink());
const read = (root, path) => { const full = inside(root, path); return existsSync(full) ? readFileSync(full) : null; };

// These files come with the repository, so they are checked before they are used.
export function readLock(root, set = MAIN) {
  const { lock: from } = set, lock = readJson(inside(root, from));
  if (!lock) return null;
  const files = lock.files ?? {}, skills = lock.skills ?? {};
  for (const path of Object.keys(files)) inside(root, path, from);
  for (const skill of Object.values(skills)) {
    if (!String(skill?.dir).startsWith(`${set.skills}/`) || !/^[a-z0-9-]+$/.test(skill.dir.slice(set.skills.length + 1))) throw new Error(`${from}: "${skill?.dir}" is not a folder of a skill in the project.`);
    inside(root, skill.dir, from);
  }
  return { ...lock, files, skills, tools: Array.isArray(lock.tools) ? lock.tools : TOOLS };
}
/** The skills that both sets have, as their lock.json says. */
export const skillsCopied = (root) => SETS.flatMap((set) => Object.entries(readLock(root, set)?.skills ?? {}));
/** Why a flow in a file cannot be used. What JavaScript says of a part that is not there helps nobody. */
const whyNot = (error) => (error instanceof TypeError ? "a part of it is missing or has another form" : error.message);
/** The error for a file that cannot be used has its `path` and the reason, `why`. */
const using = (path, work) => { try { return work(); } catch (error) { const why = whyNot(error); throw Object.assign(new Error(`${path} cannot be used: ${why}. Correct it, or restore it from Git, and run this again.`), { path, why }); } };
/** types.json as it is written, with flows that can be used, or null without the file. */
function readTypes(root) {
  const now = read(root, TYPES);
  return now && using(TYPES, () => checkedTypes(now.toString("utf8")));
}
function checkedTypes(text) {
  const file = parsed(text);
  if (!Array.isArray(file?.flows)) throw new Error('it has no list of flows, "flows"');
  for (const [at, one] of file.flows.entries()) {
    const name = typeof one?.flow?.name === "string" && one.flow.name.trim() ? `"${line(one.flow.name).slice(0, 80)}"` : `flow ${at + 1}`;
    if (!Array.isArray(one?.types)) throw new Error(`${name} has no list of types of work, "types"`);
    for (const type of one.types) if (!isId(type)) throw new Error(`${name} has an unknown type of work, ${short(type)}`);
    try { cleanFlow(one.flow); } catch (error) { throw new Error(`in ${name}, ${whyNot(error)}`); }
  }
  return file;
}
/** What a person wrote, in quotes and never long. */
const short = (value) => (typeof value === "string" ? JSON.stringify(value.slice(0, 80)) : JSON.stringify(value).slice(0, 80));
/** The flows of a project, as its files say. */
export function readFlow(root) {
  const main = inside(root, FLOW);
  if (!existsSync(main)) throw new Error("This project has no Toscanini flow. Run 'toscanini init' in it.");
  const config = using(FLOW, () => {
    const { others, ...config } = projectConfig(parsed(readFileSync(main, "utf8")) ?? {});
    if (!config.areas.every((area) => isId(area.technology))) throw new Error("unknown technology");
    if (config.types && !config.types.every(isId)) throw new Error("unknown type of work");
    return config;
  });
  const more = readTypes(root);
  return more ? projectConfig({ ...config, others: more.flows }) : config;
}
const mainOf = ({ others, ...main }) => main;

// ---- what a person wrote in types.json
//
// One rule: nothing that a person wrote there leaves the file without a word and a copy. What is in the file is compared with what will be in
// it, one type of one flow at a time, whatever the reason is. Only what came from Studio can go in silence, and lock.json says which that is.

/** The mark of a flow for one type of work, with all that the flow says. */
const markOfUse = (type, flow) => digest(JSON.stringify([type, flow]));
const usesIn = (config) => (config?.others ?? []).flatMap(({ types, flow }) => types.map((type) => ({ type, flow, mark: markOfUse(type, flow) })));
const isBlank = (value) => value === null || value === undefined || value === false || (typeof value === "string" ? !value.trim() : typeof value === "object" && Object.values(value).every(isBlank));
/** The names of what is in `was` and Toscanini did not take to `now`: a field that it does not know, or a value that it cannot use. */
function leftOut(was, now, name) {
  if (isBlank(was) || was === now) return [];
  if (typeof was === "object" && now && typeof now === "object") return Object.entries(was).flatMap(([key, value]) => leftOut(value, now[key], Array.isArray(was) ? name : key));
  return typeof was === "string" && typeof now === "string" && was.trim() === now.trim() ? [] : [name];
}
const strings = (text) => text.match(/"[^"\\]*(?:\\.[^"\\]*)*"/g)?.length ?? 0;
/** What is written in types.json: each flow with its types, who wrote each one, and what Toscanini does not use of it, `more`. In a file that is as
    Toscanini wrote it, only what lock.json gives to a person is of a person. In one that is not, all is, but what lock.json gives to Studio. */
function writtenIn(root) {
  const file = readTypes(root), lock = readLock(root, MORE);
  if (!file) return { flows: [], more: [], twice: false };
  const text = read(root, TYPES), changed = digest(text) !== lock?.files[TYPES], unknown = (was, now) => (changed ? [...new Set(leftOut(was, now))] : []), { flows, ...rest } = file;
  return {
    flows: flows.map((other) => {
      const flow = cleanFlow(other.flow), types = [...new Set(other.types)];
      return { flow, name: `"${line(flow.name)}"`, more: unknown(other, { types: other.types, flow }), types: types.map((id) => { const mark = markOfUse(id, flow); return { id, mark, byHand: (lock?.entries?.[mark] ?? (changed ? "person" : "studio")) === "person" }; }) };
    }),
    more: unknown(rest, { schemaVersion: 1 }),
    // Of two parts with the same name JSON has only the last one.
    twice: changed && strings(text.toString("utf8")) !== strings(JSON.stringify(file)),
  };
}
/** The marks of what a person wrote there. */
const byHandIn = (root) => writtenIn(root).flows.flatMap(({ types }) => types.filter(({ byHand }) => byHand).map(({ mark }) => mark));
/** What a person wrote in types.json and does not count with these flows of the project, and why, one sentence for each reason. With the flows as they
    will be, it is what an update takes out. What is `inStudio`, by its mark, is not lost, and what Toscanini wrote is only named when something
    written before it took its type. */
export function unusedIn(root, config = readFlow(root), inStudio = new Set()) {
  const { flow: main, types: on } = config, runs = new Map(usesIn(config).map((use) => [use.type, use])), called = (id, all) => all.find((type) => type.id === id)?.name, { flows, more, twice } = writtenIn(root);
  const notUsed = (names) => (names.length ? [`has something that Toscanini does not use: ${names.slice(0, 5).map(short).join(", ")}${names.length > 5 ? `, and ${names.length - 5} more` : ""}.`] : []);
  return [...flows.flatMap(({ flow, name, types, more }, at) => {
    const reasons = new Map();
    for (const { id, mark, byHand } of types) {
      const use = runs.get(id), first = use && flows.slice(0, at).find((other) => other.types.some((type) => type.mark === use.mark));
      if (use?.mark === mark || (!first && (!byHand || inStudio.has(mark)))) continue;
      const type = called(id, main.types), known = called(id, flow.types), runsNow = use?.flow ?? main;
      const why = !type ? `the main flow, "${line(main.name)}", has no such type of work`
        : on && !on.includes(id) ? "turned off in this project"
          : first ? `already given to ${first.name}, earlier in the file`
            : !use && markOfFlow(flow) === markOfFlow(main) ? "it says the same as the main flow"
              : runsNow.name === flow.name ? "this project uses another version of it" : `this project uses "${line(runsNow.name)}"`;
      reasons.set(why, [...(reasons.get(why) ?? []), line(type ?? (known ? `${known} ("${id}")` : `"${id}"`))]);
    }
    return [...(types.length ? [] : [`${name} does not count: it has no type of work.`]), ...[...reasons].map(([why, types]) => `${name} does not count for ${types.join(", ")}: ${why}.`), ...notUsed(more).map((text) => `${name} ${text}`)];
  }), ...notUsed(more).map((text) => `The file ${text}`), ...(twice ? ["The same name is written twice in one part of the file, and only the last one counts."] : [])];
}
/** The same as one text for the person, or an empty one. With `out`, an update takes it out of the file. With `choice`, the person has to choose
    between Studio and the repository first, so 'toscanini update' alone would stop. */
export function unusedText(unused, { out = false, choice = false } = {}) {
  if (!unused.length) return "";
  return out ? `A part of ${TYPES}, changed by hand, does not count, so it goes out of the file. ${unused.join(" ")} A copy of the whole file, as it was, goes to ${COPY}.`
    : `${TYPES} was changed by hand, and a part of it does not count. ${unused.join(" ")} Correct it there${choice ? "." : ", or run 'toscanini update', which takes that part out and keeps a copy of the file."}`;
}
/** The flows of each set, with their types of work by name, and the `slot` that tells their agents from the ones of the main flow. */
const flowsIn = (set, config) => (set === MAIN ? [{ slot: "", flow: config.flow, types: typesOf(config) }] : (config.others ?? []).map(({ types, flow }) => ({ slot: types[0], flow, types: config.flow.types.filter(({ id }) => types.includes(id)) })));
const stepsFile = (slot) => (slot ? `.toscanini/flows/${slot}.md` : ".toscanini/flow.md");
/** Writes only the main flow, where nothing else can be reached. The record of what Toscanini wrote follows it. */
export function putFlow(root, config) {
  const lock = readLock(root), text = json(mainOf(config));
  write(inside(root, FLOW), text);
  if (lock) write(inside(root, LOCK), json({ ...lock, digest: flowDigest(mainOf(config)), files: { ...lock.files, [FLOW]: digest(text) } }));
}
export const typesOf = (saved) => (saved.types ? saved.flow.types.filter((type) => saved.types.includes(type.id)) : saved.flow.types);
/** With no other flow it is the same as in the versions that had only one, or what this computer remembers would count as changed. */
export const flowDigest = ({ flow, areas, types, tests, others }) => digest(JSON.stringify([flow, areas, types, ...(tests ? [tests] : []), ...(others?.length ? [{ others }] : [])]));

/** Only what the agents need, always in the same order, so equal flows are equal text. `others` has the flows that only some types of work
    use, `{ types, flow }`: each type once, and no flow that says the same as the main one or as another. */
export function projectConfig({ flow, areas = [], types = null, tests, others = [] }) {
  const main = cleanFlow(flow), on = types?.length ? types : null, given = others.map((other) => ({ types: other.types, flow: cleanFlow(other.flow) }));
  const more = given.length ? tidyOthers(given, { order: main.types.map(({ id }) => id), types: on, main: markOfFlow(main) }, (other) => markOfFlow(other.flow)) : [];
  return { schemaVersion: 1, flow: main, areas: areas.map(({ dir, technology }) => ({ dir, technology })), types: on, ...(tests ? { tests: cleanTests(tests) } : {}), ...(more.length ? { others: more } : {}) };
}

// ---- Toscanini's part of files that belong to the person

const HOOK = (tool) => `T="$HOME/.toscanini/bin/toscanini"; [ -x "$T" ] || T=$(command -v toscanini) || exit 0; exec "$T" hook ${tool}`;
const ours = (group) => group.hooks?.some((hook) => /toscanini.* hook (claude|codex)$/.test(hook.command ?? ""));
const ALLOW = "Bash(toscanini task:*)";
const EVENTS = { claude: { PreToolUse: "Edit|Write|MultiEdit|NotebookEdit", PostToolUse: "AskUserQuestion|SubagentHandback" }, codex: { PreToolUse: "apply_patch|Edit|Write" } };

function settings(text, tool, on) {
  let value = {};
  if (text?.trim()) {
    try { value = JSON.parse(text); } catch { throw new Error(`${HOOKS[tool]} is not valid JSON. Fix it and run this again.`); }
  }
  const hooks = { ...value.hooks };
  for (const event of ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "SubagentStart", "SubagentStop", "Stop"]) {
    const others = (hooks[event] ?? []).filter((group) => !ours(group)), matcher = EVENTS[tool][event], used = on && (event !== "PostToolUse" || matcher);
    hooks[event] = used ? [...others, { ...(matcher ? { matcher } : {}), hooks: [{ type: "command", command: HOOK(tool), timeout: 60 }] }] : others;
    if (!hooks[event].length) delete hooks[event];
  }
  const next = { ...value, hooks };
  if (!Object.keys(hooks).length) delete next.hooks;
  const allow = (value.permissions?.allow ?? []).filter((rule) => rule !== ALLOW);
  if (on && tool === "claude") next.permissions = { ...value.permissions, allow: [...allow, ALLOW] };
  else if (value.permissions?.allow?.includes(ALLOW)) {
    next.permissions = { ...value.permissions, allow };
    if (!allow.length) delete next.permissions.allow;
    if (!Object.keys(next.permissions).length) delete next.permissions;
  }
  const indent = text?.match(/^\{\r?\n([ \t]+)/)?.[1] ?? 2;
  return Object.keys(next).length ? `${JSON.stringify(next, null, indent)}\n` : "";
}

function section(text, block) {
  const start = text.indexOf(START), end = text.indexOf(END);
  if (start >= 0 && end > start) return `${text.slice(0, start)}${block}${text.slice(end + END.length)}`.replace(/^\n+/, "").replace(/\n{3,}$/, "\n");
  return block ? `${text.trimEnd()}${text.trim() ? "\n\n" : ""}${block}\n` : text;
}
const importsAgents = (text) => /(^|\s)@(\.\/|\.\.\/)?AGENTS\.md\b/.test(text);

function shared(root, tools, config) {
  const text = (path) => read(root, path)?.toString("utf8") ?? "";
  const block = config ? policy(config.flow, { types: typesOf(config), others: flowsIn(MORE, config).map((other) => ({ ...other, file: stepsFile(other.slot) })) }) : "";
  const files = { "AGENTS.md": section(text("AGENTS.md"), block) };
  // Claude Code reads AGENTS.md by itself only where there is no CLAUDE.md.
  for (const path of ["CLAUDE.md", ".claude/CLAUDE.md"]) {
    const now = text(path);
    if (!now) continue;
    // One is a link to the other, so it is one text.
    if (placeOf(root, path) === placeOf(root, "AGENTS.md")) { files[path] = files["AGENTS.md"]; continue; }
    files[path] = section(now, importsAgents(now) || !tools.includes("claude") ? "" : block);
  }
  const one = placeOf(root, HOOKS.claude) === placeOf(root, HOOKS.codex);
  for (const [tool, path] of Object.entries(HOOKS)) {
    // One is a link to the other, so it is the text of the coding agent that is used.
    const now = text(path), by = one && !tools.includes(tool) ? TOOLS.find((other) => other !== tool) : tool;
    if (tools.includes(by) || now) files[path] = settings(now, by, Boolean(config) && tools.includes(by));
  }
  const ignore = text(".toscanini/.gitignore");
  files[".toscanini/.gitignore"] = config ? ["runtime/", "reports/"].reduce((all, entry) => (all.split("\n").includes(entry) ? all : `${all}${all && !all.endsWith("\n") ? "\n" : ""}${entry}\n`), ignore) : ignore;
  return files;
}
/** With both coding agents in use, each would run the hooks of the other from one file. This is the link that becomes its own file. */
function linkToPart(root, tools) {
  if (!TOOLS.every((tool) => tools.includes(tool)) || placeOf(root, HOOKS.claude) !== placeOf(root, HOOKS.codex)) return null;
  const spot = (path) => join(real(dirname(path)), basename(path)), codex = spot(join(root, HOOKS.codex));
  let at = spot(join(root, HOOKS.claude));
  while (at !== codex && isLink(at)) at = spot(resolve(dirname(at), readlinkSync(at)));
  return at === codex ? HOOKS.claude : HOOKS.codex;
}
/** The folder of a skill, or one in it, that is a link. What it leads to is not Toscanini's, so it is never changed. */
function linkedFolder(root, path) {
  const parts = path.split("/"), set = SETS.find(({ skills }) => path.startsWith(`${skills}/`));
  if (set) for (let end = set.skills.split("/").length + 1; end < parts.length; end += 1) { const at = parts.slice(0, end).join("/"); if (isLink(join(root, at))) return at; }
  return null;
}

// ---- planning and writing

/** Each task that did not end, with its folder. A record that cannot be used needs nothing: the commands of the task say what is wrong with it. */
function eachOpen(root, work) {
  const dir = `${RUNTIME}/tasks`, full = inside(root, dir);
  for (const id of existsSync(full) ? readdirSync(full) : []) try { const task = readJson(inside(root, `${dir}/${id}/task.json`)); if (["open", "waiting"].includes(task?.status)) work(task, `${dir}/${id}`); } catch {}
}
/** Where a task keeps its own copy of the files of its agents, as they were when it started. */
export const OWN = "agents";
/** The folders of skills that these agent files tell to read. */
const skillsNamed = (root, paths) => paths.flatMap((path) => read(root, path)?.toString("utf8").match(/\.toscanini\/(?:flows\/)?skills\/[a-z0-9-]+(?=\/)/g) ?? []);
/** The same for all the agents of the tasks that did not end. The files of the project can be of another flow by now. */
function skillsHeld(root) {
  const held = [];
  eachOpen(root, (task, folder) => { const own = inside(root, `${folder}/${OWN}`); if (existsSync(own)) held.push(...skillsNamed(root, readdirSync(own).map((name) => `${folder}/${OWN}/${name}`))); });
  return held;
}
const agentFile = (tool, called) => (tool === "claude" ? `.claude/agents/${called}.md` : `.codex/agents/${called}.toml`);
/** The agent files Toscanini wrote that these flows do not have anymore: the ones an open task still `needs`, and the ones that are `over`. */
function formerAgents(root, { files }, flows, tools) {
  const now = tools.flatMap((tool) => flows.flatMap(({ slot, flow }) => agentsIn(flow).map(({ id }) => agentFile(tool, calledAs(slot, id))))), former = Object.keys(files).filter((path) => /^\.(claude|codex)\/agents\//.test(path) && !now.includes(path));
  const needed = new Set();
  // Every step counts, because a rejection can bring the task back. One that another conversation took may have started in the other tool.
  if (former.length) eachOpen(root, (task) => { for (const agent of agentsIn(task.flow)) for (const tool of task.tool && !task.taken ? [task.tool] : TOOLS) needed.add(agentFile(tool, calledAs(task.slot, agent.id))); });
  return { needs: former.filter((path) => needed.has(path)), over: former.filter((path) => !needed.has(path)) };
}
/** Agents and skills that stayed for a task that is over now. One changed by hand is not waiting for anything. */
export function leftovers(root) {
  return SETS.some((set) => {
    const lock = readLock(root, set), asWritten = (path) => { const now = read(root, path); return Boolean(now) && digest(now) === lock.files[path]; };
    if (!lock) return false;
    if (formerAgents(root, lock, flowsIn(set, readFlow(root)), lock.tools).over.some((path) => !read(root, path) || asWritten(path))) return true;
    // Who reads a skill is only known from agents that are as they were written.
    const files = Object.keys(lock.files), agents = files.filter((path) => /^\.(claude|codex)\/agents\//.test(path));
    if (!agents.every(asWritten)) return false;
    const used = [...skillsNamed(root, agents), ...skillsHeld(root)];
    return Object.values(lock.skills).some(({ dir }) => !used.includes(dir) && files.filter((path) => path.startsWith(`${dir}/`)).every(asWritten));
  });
}

/** Whether the files say what this computer last wrote there, or took from there to Studio, whoever wrote it. An older version wrote the
    flow with fewer fields, and remembered it that way. The flows of the types always count: what one that does not know them remembers is not all. */
function taken(root, last = lastApplied(root)) {
  try { const here = readFlow(root); return [flowDigest(here), flowDigest({ ...readJson(inside(root, FLOW)), others: here.others })].includes(last?.project); } catch { return false; }
}
/** A flow.json edited by hand that still says the same flow is not a file to keep apart. */
function says(root, config) {
  try { return flowDigest(readFlow(root)) === flowDigest(config); } catch { return false; }
}

/** The flows as they will be in the project. A types.json that a person changed stays without `force`, and it decides what runs, so the agents and
    the rest are written for what it says. */
function withKept(root, config, force) {
  const now = read(root, TYPES), hash = readLock(root, MORE)?.files[TYPES];
  if (force || !now || digest(now) === hash || says(root, config) || taken(root)) return config;
  try { return projectConfig({ ...config, others: readTypes(root).flows }); } catch { return config; }
}

/** What of types.json a person loses with these flows, and who wrote each entry of the new one. `studio` is the project as Studio has it. */
function leavingFrom(root, config, studio) {
  const had = (() => { try { const here = readFlow(root); return lastApplied(root)?.studio === flowDigest(here) ? here : null; } catch { return null; } })();
  // The person can have changed there what Studio had of this file, and that is no loss.
  const inStudio = new Set([studio, had].flatMap(usesIn).map(({ mark }) => mark));
  try {
    const unused = unusedIn(root, config, inStudio), byHand = byHandIn(root).filter((mark) => !inStudio.has(mark));
    return { some: unused.length > 0, text: (out, choice) => unusedText(unused, { out, choice }), entries: Object.fromEntries(usesIn(config).map(({ mark }) => [mark, byHand.includes(mark) ? "person" : "studio"])) };
  } catch (error) {
    if (error.path !== TYPES) throw error;
    return { some: true, text: (out) => (out ? `${TYPES} cannot be used: ${error.why}. What is in it goes out of the project, and a copy of the whole file, as it was, goes to ${COPY}.` : error.message), entries: Object.fromEntries(usesIn(config).map(({ mark }) => [mark, "studio"])) };
  }
}

/** Everything the flows become. Nothing is written here. `collected` is the skills of an earlier plan of the same flows, for each set. */
export async function plan(root, wanted, { tools, projects, fetcher, force = false, collected = [], studio, choice } = {}) {
  inside(root, RUNTIME);
  const config = withKept(root, wanted, force), leaving = leavingFrom(root, config, studio);
  const using = tools ?? readLock(root)?.tools ?? TOOLS, trees = new Map(), names = new Map(), done = [], held = skillsHeld(root);
  for (const [at, set] of SETS.entries()) {
    const flows = flowsIn(set, config), before = readLock(root, set), lock = before ?? { files: {}, skills: {} };
    // Nobody ever had another flow here, so there is nothing to look at.
    if (!flows.length && !before && !read(root, set.flow)) { done.push({ changes: [], conflicts: [], problems: [], needs: [], owned: {} }); continue; }
    const { needs } = formerAgents(root, lock, flows, using);
    const reading = [...skillsNamed(root, needs), ...held];
    collected[at] ??= await collectSkills({ steps: flows.flatMap(({ flow }) => flow.steps) }, { root, technologies: technologiesOf(config.areas), projects, previous: lock.skills, written: lock.files, reading, force, fetcher, folder: set.skills, trees });
    const { skills, saved, files, kept, problems } = collected[at];
    const owned = { ...files };
    if (set === MAIN) owned[FLOW] = json(mainOf(config));
    else if (flows.length) owned[TYPES] = json({ schemaVersion: 1, flows: config.others });
    for (const { slot, flow, types } of flows) {
      owned[stepsFile(slot)] = flowText(flow, { types, slot });
      for (const step of flow.steps) for (const agent of step.agents) {
        const text = agentText(flow, step, agent, { areas: config.areas, skills }), called = calledAs(slot, agent.id), who = `"${agent.name}" (${agent.id}) of "${flow.name}"`;
        if (names.has(called)) throw new Error(`Two agents would have the same file, ${called}: ${names.get(called)} and ${who}. Take one of them out of its flow in Studio and add it again, which gives it another id. Nothing was written`);
        names.set(called, who);
        if (using.includes("claude")) owned[agentFile("claude", called)] = claudeAgent(step, agent, text, slot);
        if (using.includes("codex")) owned[agentFile("codex", called)] = codexAgent(step, agent, text, slot);
      }
    }
    const next = compareFiles(root, wanted, { byHand: set === MORE && config !== wanted, set, lock, owned, files, kept, needs, force }), written = Object.entries(next.hashes).filter(([, hash]) => hash).sort(([a], [b]) => a.localeCompare(b));
    const text = set === MAIN || flows.length || written.length ? json({ schemaVersion: 1, toscanini: version, tools: using, digest: set === MAIN ? flowDigest(mainOf(config)) : digest(JSON.stringify(config.others ?? [])), ...(set === MORE ? { entries: next.conflicts.includes(TYPES) ? before?.entries : leaving.entries } : {}), skills: saved, files: Object.fromEntries(written) }) : "";
    const last = (read(root, set.lock)?.toString("utf8") ?? "") === text ? [] : [{ path: set.lock, action: text ? "update" : "remove", ...(text ? { content: text } : {}) }];
    done.push({ changes: next.changes, last, conflicts: next.conflicts, problems, needs, owned });
  }
  const parts = shared(root, using, config), part = linkToPart(root, using), changes = done.flatMap((set) => set.changes);
  for (const [path, content] of Object.entries(parts)) {
    const now = read(root, path), next = Buffer.from(content);
    if (path === part) changes.push({ path, action: "update", content: next, own: true });
    else if (now ? !now.equals(next) : next.length) changes.push({ path, action: !next.length ? "remove" : now ? "update" : "create", content: next });
  }
  changes.push(...done.flatMap(({ last = [] }) => last));
  // The copy is written first, so nothing goes out of the file without it.
  const out = leaving.some && changes.some(({ path }) => path === TYPES);
  if (out) changes.unshift({ path: COPY, action: read(root, COPY) ? "update" : "create", content: read(root, TYPES) });
  // The same skill in both sets has the same problem.
  return { changes, conflicts: done.flatMap(({ conflicts }) => conflicts), problems: [...new Set(done.flatMap(({ problems }) => problems))], unused: leaving.text(out, choice), tools: using, config, wanted, collected, held, needs: done.flatMap(({ needs }) => needs), uses: [...done.flatMap(({ owned }) => Object.keys(owned)), ...Object.keys(parts).filter((path) => parts[path].length)] };
}
/** What changes in the files of one set to have what is in `owned`, and the hash of each one for its lock.json. A file that a person changed stays, and
    `byHand` says that the one with the flows is one of them. */
function compareFiles(root, config, { byHand, set, lock, owned, files, kept, needs, force }) {
  let changes = [], conflicts = [];
  const hashes = {}, known = (path) => path === set.flow && (says(root, config) || taken(root));
  for (const [path, content] of Object.entries(owned)) {
    const now = read(root, path), next = Buffer.from(content);
    hashes[path] = digest(next);
    if (byHand && path === set.flow) { conflicts.push(path); hashes[path] = lock.files[path] ?? null; continue; }
    if (now?.equals(next)) {
      // Behind a linked `.toscanini/skills`, a skill that was there before can be the person's own original.
      if (path in files && !lock.files[path] && !linkedFolder(root, path) && placeOf(root, dirname(path)) !== join(real(root), dirname(path))) hashes[path] = null;
      continue;
    }
    if (now && lock.files[path] !== digest(now) && !force && !known(path)) { conflicts.push(path); hashes[path] = lock.files[path] ?? null; continue; }
    changes.push({ path, action: now ? "update" : "create", content: next });
  }
  // The file with the flows of the types decides what runs, so it goes also when it came without a lock.json.
  for (const [path, hash] of Object.entries({ [set.flow]: null, ...lock.files })) {
    if (path in owned) continue;
    const now = read(root, path), stays = kept.includes(path);
    if (!now) { if (stays) hashes[path] = hash; continue; }
    if (needs.includes(path)) { hashes[path] = hash; continue; }
    if (digest(now) === hash || known(path) || (force && !stays)) changes.push({ path, action: "remove" });
    else { conflicts.push(path); hashes[path] = hash; }
  }
  // The first change in a linked folder makes it Toscanini's own folder, with all its files.
  for (const dir of new Set(changes.map(({ path }) => linkedFolder(root, path)))) {
    const inIt = (path) => path.startsWith(`${dir}/`), all = Object.keys(owned).filter(inIt);
    if (!dir || !all.length) continue;
    conflicts = conflicts.filter((path) => !inIt(path));
    changes = [...changes.filter(({ path }) => !inIt(path)), ...all.map((path) => ({ path, action: "update", content: Buffer.from(owned[path]) }))];
    for (const path of all) hashes[path] = digest(owned[path]);
  }
  return { changes, conflicts, hashes };
}

function tidy(root, path) {
  for (let at = dirname(join(root, path)); at.startsWith(`${root}/`); at = dirname(at)) {
    try { if (readdirSync(at).length) return; rmdirSync(at); } catch { return; }
  }
}

/** `studio` is the flow Studio has now, even when another one was written. False, with nothing written, when a task that started
    after the plan needs an agent or a skill that the plan does not keep: then it is time for a new plan. */
export function apply(root, { changes, config, wanted = config, tools, needs, held }, studio) {
  for (const path of [RUNTIME, ...changes.map((change) => change.path)]) inside(root, path);
  const done = locked(join(root, RUNTIME), () => {
    for (const set of needs ? SETS : []) { const lock = readLock(root, set); if (lock && formerAgents(root, lock, flowsIn(set, config), tools).needs.some((path) => !needs.includes(path))) return false; }
    if (held && skillsHeld(root).some((dir) => !held.includes(dir) && changes.some(({ path, action }) => action === "remove" && path.startsWith(`${dir}/`)))) return false;
    // Only a shared file is written where its link leads. For Toscanini's own files, and one that gets its `own` file, the link itself goes.
    const places = changes.map(({ path, own }) => (SHARED.includes(path) && !own ? placeOf(root, path) : join(root, path)));
    // Nobody knows if what a link leads to was there before Toscanini, so with nothing left it stays, empty.
    const stays = places.filter((place, at) => SHARED.includes(changes[at].path) && isLink(join(root, changes[at].path)));
    for (const [at, { path, action, content }] of changes.entries()) {
      const full = join(root, path), place = places[at], folder = linkedFolder(root, path);
      if (folder) { rmSync(join(root, folder)); tidy(root, folder); }
      if (action !== "remove") { write(place, content); continue; }
      if (stays.includes(place)) write(place, "");
      if (!stays.includes(place) || isLink(full)) rmSync(full, { force: true });
      tidy(root, path);
    }
    return true;
  });
  if (done && config) remember(root, applied(wanted, studio));
  return done;
}

/** Files Git would leave out, so other developers would not get them. */
export function ignored(root, paths) {
  const out = paths.length ? git(root, ["check-ignore", "--", ...paths]) : null;
  return out ? out.trim().split("\n") : [];
}

// ---- did the flow change in Studio, or in the repository?

// What each side had when this computer last wrote the project. They differ after the person kept the repository's flow.
const memory = (home = toscaniniHome()) => join(home, "applied.json");
/** What to remember of both sides: which flow each had, and what the repository said of its folders then. */
export const applied = (config, studio) => ({ project: flowDigest(config), studio: studio ? flowDigest(studio) : null, was: { areas: config.areas, tests: config.tests } });
export const lastApplied = (root, home) => { const applied = readJson(memory(home), {}); return applied[root] ?? applied[mainFolder(root)] ?? null; };
export function remember(root, value, home = toscaniniHome()) {
  locked(join(home, "locks"), () => write(memory(home), json({ ...readJson(memory(home), {}), [root]: value })));
}

/**
 * Compares the project's flow with Studio's.
 *   same     nothing to do
 *   studio   it was changed in Studio since this computer last wrote it
 *   project  the repository has another flow, changed there or kept by the person, and Studio's did not change since
 *   both     changed on both sides, so a person chooses
 *   none     this computer's Studio does not have the project
 */
export function compare(root, fromStudio, home) {
  if (!fromStudio) return "none";
  const here = flowDigest(readFlow(root)), there = flowDigest(fromStudio);
  if (here === there) return "same";
  const last = lastApplied(root, home);
  if (!last?.studio) return "both";
  if (last.studio === there) return "project";
  return taken(root, last) ? "studio" : "both";
}

/** Takes Toscanini out of a project: its files, and only its part of the others. */
export function removal(root) {
  inside(root, RUNTIME);
  const lock = readLock(root), more = readLock(root, MORE);
  if (!lock) throw new Error("There is no Toscanini flow in this project.");
  // Without it nobody knows which files a person changed.
  if (!more && read(root, TYPES)) throw new Error(`${MORE.lock} is missing, so Toscanini cannot tell which files of the other flows are its own. Run 'toscanini update', which writes it again, and then this.`);
  const changes = [], conflicts = [];
  for (const [path, hash] of Object.entries({ ...lock.files, ...more?.files })) {
    const now = read(root, path);
    if (!now) continue;
    // Of a linked folder only the link goes, so what was changed there stays anyway.
    // An update can have written again what a person put in types.json, and that still is of the person.
    if ((digest(now) === hash && !(path === TYPES && byHandIn(root).length)) || linkedFolder(root, path)) changes.push({ path, action: "remove" }); else conflicts.push(path);
  }
  // After lock.json was lost, some files of the other flows can be in no record. They stay, and the person has to know.
  const unsure = [".toscanini/flows", ...(more ?? lock).tools.map((tool) => dirname(agentFile(tool, "")))].flatMap((dir) => (isHere(root, dir) ? readdirSync(join(root, dir)).map((name) => `${dir}/${name}`) : []))
    .filter((path) => /^\.toscanini\/flows\/[^/]+\.(md|json)$|\/toscanini-[^/]+--[^/]+$/.test(path) && path !== MORE.lock && !Object.hasOwn({ ...lock.files, ...more?.files }, path));
  for (const [path, content] of Object.entries(shared(root, lock.tools, null))) {
    const now = read(root, path);
    if (now && !now.equals(Buffer.from(content))) changes.push({ path, action: content ? "update" : "remove", content });
  }
  for (const set of more ? SETS : [MAIN]) changes.push({ path: set.lock, action: "remove" });
  return { changes, conflicts, problems: unsure.length ? [`these files of the other flows stay, because lock.json does not say who wrote them. Delete them if they are not yours: ${unsure.join(", ")}`] : [] };
}

export function check(root) {
  checkRuntime(root);
  const lock = readLock(root), more = readLock(root, MORE), problems = [], files = { ...lock?.files, ...more?.files };
  if (!lock) return ["lock.json is missing. Run 'toscanini update'."];
  if (!more && readFlow(root).others) problems.push(`${MORE.lock} is missing. Run 'toscanini update'.`);
  for (const [path, hash] of Object.entries(files)) {
    const now = read(root, path);
    if (!now) problems.push(`${path} is missing`);
    else if (digest(now) !== hash) problems.push(`${path} was changed by hand`);
  }
  problems.push(...unusedIn(root).map((text) => `${TYPES}: ${text}`));
  const parts = shared(root, lock.tools, readFlow(root));
  for (const [path, content] of Object.entries(parts)) if ((read(root, path)?.toString("utf8") ?? "") !== content) problems.push(`Toscanini's part of ${path} is missing or was changed`);
  const out = ignored(root, [...Object.keys(files), ...Object.keys(parts), LOCK, ...(more ? [MORE.lock] : [])]);
  if (out.length) problems.push(`Git ignores ${out.length} of these files, so other developers do not get them: ${out.slice(0, 3).join(", ")}${out.length > 3 ? "..." : ""}`);
  return problems;
}
