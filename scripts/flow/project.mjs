// Puts a flow into a project as text, and keeps it up to date.
//
//   .toscanini/flow.json, flow.md   the flow, resolved for this project
//   .toscanini/skills/              the skills its agents read
//   .toscanini/lock.json            what Toscanini wrote, to tell a file it wrote from one a person changed
//   .claude/agents, .codex/agents   one file per agent
//   .claude/settings.json, .codex/hooks.json, AGENTS.md, CLAUDE.md   only Toscanini's own part
//   .toscanini/runtime/             tasks, never in Git

import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync, rmSync, rmdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { cleanFlow, cleanTests, isId } from "../studio/flow.mjs";
import { digest, git, inside, json, locked, mainCheckout, PREFIX, readJson, real, toscaniniHome, version, write } from "./common.mjs";
import { folder, agentsIn, technologiesOf } from "./join.mjs";
import { agentText, claudeAgent, codexAgent, END, flowText, policy, START } from "./render.mjs";
import { collectSkills } from "./skills.mjs";

export const TOOLS = ["claude", "codex"];
const LOCK = ".toscanini/lock.json";
export const FLOW = ".toscanini/flow.json";
export const RUNTIME = ".toscanini/runtime";
/** Everything Toscanini writes while a task runs, checked before the first of it is written. */
export function checkRuntime(root) {
  for (const name of ["tasks", "sessions", "events.jsonl", "lessons.json"]) inside(root, `${RUNTIME}/${name}`);
}
/** The files a person shares with Toscanini. The other ones it writes are its own. */
const HOOKS = { claude: ".claude/settings.json", codex: ".codex/hooks.json" };
const SHARED = ["AGENTS.md", "CLAUDE.md", ".claude/CLAUDE.md", ...Object.values(HOOKS), ".toscanini/.gitignore"];
/** Where a shared file is written: a link stays, and what it leads to changes. */
const placeOf = (root, path) => real(join(root, path));
const isLink = (path) => Boolean(lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink());
const read = (root, path) => { const full = inside(root, path); return existsSync(full) ? readFileSync(full) : null; };

// Both files come with the repository, so they are checked before they are used.
export function readLock(root) {
  const lock = readJson(inside(root, LOCK));
  if (!lock) return null;
  const files = lock.files ?? {}, skills = lock.skills ?? {};
  for (const path of Object.keys(files)) inside(root, path, LOCK);
  for (const skill of Object.values(skills)) {
    if (!/^\.toscanini\/skills\/[a-z0-9-]+$/.test(skill?.dir)) throw new Error(`${LOCK}: "${skill?.dir}" is not a folder of a skill in the project.`);
    inside(root, skill.dir, LOCK);
  }
  return { ...lock, files, skills, tools: Array.isArray(lock.tools) ? lock.tools : TOOLS };
}
export function readFlow(root) {
  const saved = readJson(inside(root, FLOW));
  if (!saved) throw new Error("This project has no Toscanini flow. Run 'toscanini init' in it.");
  try {
    const config = projectConfig(saved);
    if (!config.areas.every((area) => isId(area.technology))) throw new Error("unknown technology");
    if (config.types && !config.types.every(isId)) throw new Error("unknown type of work");
    return config;
  } catch (error) { throw new Error(`${FLOW} cannot be used: ${error.message}. Restore it from Git and run this again.`); }
}
/** Writes only the flow, where nothing else can be reached. The record of what Toscanini wrote follows it. */
export function putFlow(root, config) {
  const lock = readLock(root), text = json(config);
  write(inside(root, FLOW), text);
  if (lock) write(inside(root, LOCK), json({ ...lock, digest: flowDigest(config), files: { ...lock.files, [FLOW]: digest(text) } }));
}
export const typesOf = (saved) => (saved.types ? saved.flow.types.filter((type) => saved.types.includes(type.id)) : saved.flow.types);
export const flowDigest = ({ flow, areas, types, tests }) => digest(JSON.stringify([flow, areas, types, ...(tests ? [tests] : [])]));

/** Only what the agents need, always in the same order, so equal flows are equal text. */
export function projectConfig({ flow, areas = [], types = null, tests }) {
  return { schemaVersion: 1, flow: cleanFlow(flow), areas: areas.map(({ dir, technology }) => ({ dir, technology })), types: types?.length ? types : null, ...(tests ? { tests: cleanTests(tests) } : {}) };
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
  const block = config ? policy(config.flow, { types: typesOf(config) }) : "";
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
  const parts = path.split("/");
  if (path.startsWith(".toscanini/skills/")) for (let end = 3; end < parts.length; end += 1) { const at = parts.slice(0, end).join("/"); if (isLink(join(root, at))) return at; }
  return null;
}

// ---- planning and writing

const agentFile = (tool, id) => (tool === "claude" ? `.claude/agents/${PREFIX}${id}.md` : `.codex/agents/${PREFIX}${id}.toml`);
/** The agent files Toscanini wrote that the flow does not have anymore: the ones an open task still `needs`, and the ones that are `over`. */
function formerAgents(root, { files }, flow, tools) {
  const now = tools.flatMap((tool) => agentsIn(flow).map(({ id }) => agentFile(tool, id))), former = Object.keys(files).filter((path) => /^\.(claude|codex)\/agents\//.test(path) && !now.includes(path));
  const needed = new Set(), dir = inside(root, `${RUNTIME}/tasks`);
  for (const id of former.length && existsSync(dir) ? readdirSync(dir) : []) {
    // A record that cannot be used needs nothing. The commands of the task say what is wrong with it.
    try {
      const task = readJson(inside(root, `${RUNTIME}/tasks/${id}/task.json`));
      // Every step counts, because a rejection can bring the task back. One that another conversation took may have started in the other tool.
      if (["open", "waiting"].includes(task?.status)) for (const agent of agentsIn(task.flow)) for (const tool of task.tool && !task.taken ? [task.tool] : TOOLS) needed.add(agentFile(tool, agent.id));
    } catch {}
  }
  return { needs: former.filter((path) => needed.has(path)), over: former.filter((path) => !needed.has(path)) };
}
/** Agents that stayed for a task that is over now. One changed by hand is not waiting for anything. */
export function leftovers(root) {
  const lock = readLock(root);
  return Boolean(lock) && formerAgents(root, lock, readFlow(root).flow, lock.tools).over.some((path) => { const now = read(root, path); return !now || digest(now) === lock.files[path]; });
}

/** A flow.json edited by hand that still says the same flow is not a file to keep apart. */
function says(root, config) {
  try { return flowDigest(readFlow(root)) === flowDigest(config); } catch { return false; }
}

/** Everything a flow becomes. Nothing is written here. `collected` is the skills of an earlier plan of the same flow. */
export async function plan(root, config, { tools, projects, fetcher, force = false, collected } = {}) {
  inside(root, RUNTIME);
  const lock = readLock(root) ?? { files: {}, skills: {}, tools: TOOLS };
  const using = tools ?? lock.tools, { needs } = formerAgents(root, lock, config.flow, using);
  const reading = needs.flatMap((path) => read(root, path)?.toString("utf8").match(/\.toscanini\/skills\/[a-z0-9-]+(?=\/)/g) ?? []);
  collected ??= await collectSkills(config.flow, { root, technologies: technologiesOf(config.areas), projects, previous: lock.skills, written: lock.files, reading, force, fetcher });
  const { skills, saved, files, kept, problems } = collected;
  const owned = { ...files, ".toscanini/flow.json": json(config), ".toscanini/flow.md": flowText(config.flow, { types: typesOf(config) }) };
  for (const step of config.flow.steps) for (const agent of step.agents) {
    const text = agentText(config.flow, step, agent, { areas: config.areas, skills });
    if (using.includes("claude")) owned[agentFile("claude", agent.id)] = claudeAgent(step, agent, text);
    if (using.includes("codex")) owned[agentFile("codex", agent.id)] = codexAgent(step, agent, text);
  }
  let changes = [], conflicts = [];
  const hashes = {};
  for (const [path, content] of Object.entries(owned)) {
    const now = read(root, path), next = Buffer.from(content);
    hashes[path] = digest(next);
    if (now?.equals(next)) {
      // Behind a linked `.toscanini/skills`, a skill that was there before can be the person's own original.
      if (path in files && !lock.files[path] && !linkedFolder(root, path) && placeOf(root, dirname(path)) !== join(real(root), dirname(path))) hashes[path] = null;
      continue;
    }
    if (now && lock.files[path] !== digest(now) && !force && !(path === FLOW && says(root, config))) { conflicts.push(path); hashes[path] = lock.files[path] ?? null; continue; }
    changes.push({ path, action: now ? "update" : "create", content: next });
  }
  for (const [path, hash] of Object.entries(lock.files)) {
    if (path in owned) continue;
    const now = read(root, path), stays = kept.includes(path);
    if (!now) { if (stays) hashes[path] = hash; continue; }
    if (needs.includes(path)) { hashes[path] = hash; continue; }
    if (digest(now) === hash || (force && !stays)) changes.push({ path, action: "remove" });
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
  const parts = shared(root, using, config), part = linkToPart(root, using);
  for (const [path, content] of Object.entries(parts)) {
    const now = read(root, path), next = Buffer.from(content);
    if (path === part) changes.push({ path, action: "update", content: next, own: true });
    else if (now ? !now.equals(next) : next.length) changes.push({ path, action: !next.length ? "remove" : now ? "update" : "create", content: next });
  }
  const next = json({ schemaVersion: 1, toscanini: version, tools: using, digest: flowDigest(config), skills: saved, files: Object.fromEntries(Object.entries(hashes).filter(([, hash]) => hash).sort(([a], [b]) => a.localeCompare(b))) });
  if (read(root, LOCK)?.toString("utf8") !== next) changes.push({ path: LOCK, action: "update", content: next });
  return { changes, conflicts, problems, tools: using, config, collected, needs, uses: [...Object.keys(owned), ...Object.keys(parts).filter((path) => parts[path].length)] };
}

function tidy(root, path) {
  for (let at = dirname(join(root, path)); at.startsWith(`${root}/`); at = dirname(at)) {
    try { if (readdirSync(at).length) return; rmdirSync(at); } catch { return; }
  }
}

/** `studio` is the flow Studio has now, even when another one was written. False, with nothing written, when a task that started
    after the plan needs an agent that the plan does not keep: then it is time for a new plan. */
export function apply(root, { changes, config, tools, needs }, studio) {
  for (const path of [RUNTIME, ...changes.map((change) => change.path)]) inside(root, path);
  const done = locked(join(root, RUNTIME), () => {
    const lock = needs && readLock(root);
    if (lock && formerAgents(root, lock, config.flow, tools).needs.some((path) => !needs.includes(path))) return false;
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
  if (done && config) remember(root, applied(root, config, studio));
  return done;
}

/** Files Git would leave out, so other developers would not get them. */
export function ignored(root, paths) {
  const out = paths.length ? git(root, ["check-ignore", "--", ...paths]) : null;
  return out ? out.trim().split("\n") : [];
}

// ---- did the flow change in Studio, or in the repository?

// What each side had when this computer last wrote the project. They differ after the person kept the repository's flow.
const memory = () => join(toscaniniHome(), "applied.json");
/** What to remember of both sides: which flow, what the repository said of its folders then, and the folders that Studio already had. */
export function applied(root, config, studio) {
  const before = lastApplied(root)?.seen, places = (list) => (list ?? []).filter(({ technology }) => technology !== "other").map(({ dir }) => folder(dir));
  const seen = (kind) => [...new Set([...(before?.[kind] ?? []), ...places(config[kind]).filter((dir) => places(studio?.[kind]).includes(dir))])];
  return { project: flowDigest(config), studio: studio ? flowDigest(studio) : null, was: { areas: config.areas, tests: config.tests }, seen: { areas: seen("areas"), tests: seen("tests") } };
}
export const lastApplied = (root) => { const applied = readJson(memory(), {}); return applied[root] ?? applied[mainCheckout(root)] ?? null; };
export function remember(root, value) {
  locked(join(toscaniniHome(), "locks"), () => write(memory(), json({ ...readJson(memory(), {}), [root]: value })));
}

/**
 * Compares the project's flow with Studio's.
 *   same     nothing to do
 *   studio   it was changed in Studio since this computer last wrote it
 *   project  the repository has another flow, changed there or kept by the person, and Studio's did not change since
 *   both     changed on both sides, so a person chooses
 *   none     this computer's Studio does not have the project
 */
export function compare(root, fromStudio) {
  if (!fromStudio) return "none";
  const here = flowDigest(readFlow(root)), there = flowDigest(fromStudio);
  if (here === there) return "same";
  const last = lastApplied(root);
  if (!last?.studio) return "both";
  if (last.studio === there) return "project";
  // An older version wrote the flow with fewer fields, and remembered it that way.
  return [here, flowDigest(readJson(inside(root, FLOW)))].includes(last.project) ? "studio" : "both";
}

/** Takes Toscanini out of a project: its files, and only its part of the others. */
export function removal(root) {
  inside(root, RUNTIME);
  const lock = readLock(root);
  if (!lock) throw new Error("There is no Toscanini flow in this project.");
  const changes = [], conflicts = [];
  for (const [path, hash] of Object.entries(lock.files)) {
    const now = read(root, path);
    if (!now) continue;
    // Of a linked folder only the link goes, so what was changed there stays anyway.
    if (digest(now) === hash || linkedFolder(root, path)) changes.push({ path, action: "remove" }); else conflicts.push(path);
  }
  for (const [path, content] of Object.entries(shared(root, lock.tools, null))) {
    const now = read(root, path);
    if (now && !now.equals(Buffer.from(content))) changes.push({ path, action: content ? "update" : "remove", content });
  }
  changes.push({ path: LOCK, action: "remove" });
  return { changes, conflicts };
}

export function check(root) {
  checkRuntime(root);
  const lock = readLock(root), problems = [];
  if (!lock) return ["lock.json is missing. Run 'toscanini update'."];
  for (const [path, hash] of Object.entries(lock.files)) {
    const now = read(root, path);
    if (!now) problems.push(`${path} is missing`);
    else if (digest(now) !== hash) problems.push(`${path} was changed by hand`);
  }
  const parts = shared(root, lock.tools, readFlow(root));
  for (const [path, content] of Object.entries(parts)) if ((read(root, path)?.toString("utf8") ?? "") !== content) problems.push(`Toscanini's part of ${path} is missing or was changed`);
  const out = ignored(root, [...Object.keys(lock.files), ...Object.keys(parts), LOCK]);
  if (out.length) problems.push(`Git ignores ${out.length} of these files, so other developers do not get them: ${out.slice(0, 3).join(", ")}${out.length > 3 ? "..." : ""}`);
  return problems;
}
