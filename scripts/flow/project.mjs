// Puts a flow into a project as text, and keeps it up to date.
//
//   .toscanini/flow.json, flow.md   the flow, resolved for this project
//   .toscanini/skills/              the skills its agents read
//   .toscanini/lock.json            what Toscanini wrote, to tell a file it wrote from one a person changed
//   .claude/agents, .codex/agents   one file per agent
//   .claude/settings.json, .codex/hooks.json, AGENTS.md, CLAUDE.md   only Toscanini's own part
//   .toscanini/runtime/             tasks, never in Git

import { existsSync, readFileSync, readdirSync, rmSync, rmdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { cleanFlow, isId } from "../studio/flow.mjs";
import { digest, git, inside, json, locked, mainCheckout, PREFIX, readJson, toscaniniHome, version, write } from "./common.mjs";
import { technologiesOf } from "./join.mjs";
import { agentText, claudeAgent, codexAgent, END, flowText, policy, START } from "./render.mjs";
import { collectSkills } from "./skills.mjs";

export const TOOLS = ["claude", "codex"];
const LOCK = ".toscanini/lock.json";
const FLOW = ".toscanini/flow.json";
export const RUNTIME = ".toscanini/runtime";
/** Everything Toscanini writes while a task runs, checked before the first of it is written. */
export function checkRuntime(root) {
  for (const name of ["tasks", "sessions", "events.jsonl", "lessons.json"]) inside(root, `${RUNTIME}/${name}`);
}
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
export const typesOf = (saved) => (saved.types ? saved.flow.types.filter((type) => saved.types.includes(type.id)) : saved.flow.types);
export const flowDigest = ({ flow, areas, types }) => digest(JSON.stringify([flow, areas, types]));

/** Only what the agents need, always in the same order, so equal flows are equal text. */
export function projectConfig({ flow, areas = [], types = null }) {
  return { schemaVersion: 1, flow: cleanFlow(flow), areas: areas.map(({ dir, technology }) => ({ dir, technology })), types: types?.length ? types : null };
}

// ---- Toscanini's part of files that belong to the person

const HOOK = (tool) => `T="$HOME/.toscanini/bin/toscanini"; [ -x "$T" ] || T=$(command -v toscanini) || exit 0; exec "$T" hook ${tool}`;
const ours = (group) => group.hooks?.some((hook) => /toscanini.* hook (claude|codex)$/.test(hook.command ?? ""));
const ALLOW = "Bash(toscanini task:*)";
const EVENTS = { claude: { PreToolUse: "Edit|Write|MultiEdit|NotebookEdit", PostToolUse: "AskUserQuestion|SubagentHandback" }, codex: { PreToolUse: "apply_patch|Edit|Write" } };

function settings(text, tool, on) {
  let value = {};
  if (text?.trim()) {
    try { value = JSON.parse(text); } catch { throw new Error(`${tool === "claude" ? ".claude/settings.json" : ".codex/hooks.json"} is not valid JSON. Fix it and run this again.`); }
  }
  const hooks = { ...value.hooks };
  for (const event of ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "SubagentStart", "SubagentStop", "Stop"]) {
    const others = (hooks[event] ?? []).filter((group) => !ours(group)), matcher = EVENTS[tool][event], used = on && (event !== "PostToolUse" || matcher);
    hooks[event] = used ? [...others, { ...(matcher ? { matcher } : {}), hooks: [{ type: "command", command: HOOK(tool), timeout: 60 }] }] : others;
    if (!hooks[event].length) delete hooks[event];
  }
  const next = { ...value, hooks };
  if (!Object.keys(hooks).length) delete next.hooks;
  if (tool === "claude") {
    const allow = (value.permissions?.allow ?? []).filter((rule) => rule !== ALLOW);
    if (on) next.permissions = { ...value.permissions, allow: [...allow, ALLOW] };
    else if (value.permissions) {
      next.permissions = { ...value.permissions, allow };
      if (!allow.length) delete next.permissions.allow;
      if (!Object.keys(next.permissions).length) delete next.permissions;
    }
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
    files[path] = section(now, importsAgents(now) || !tools.includes("claude") ? "" : block);
  }
  for (const [tool, path] of [["claude", ".claude/settings.json"], ["codex", ".codex/hooks.json"]]) {
    const now = text(path);
    if (tools.includes(tool) || now) files[path] = settings(now, tool, Boolean(config) && tools.includes(tool));
  }
  const ignore = text(".toscanini/.gitignore");
  files[".toscanini/.gitignore"] = config ? ["runtime/", "reports/"].reduce((all, entry) => (all.split("\n").includes(entry) ? all : `${all}${all && !all.endsWith("\n") ? "\n" : ""}${entry}\n`), ignore) : ignore;
  return files;
}

// ---- planning and writing

/** A flow.json edited by hand that still says the same flow is not a file to keep apart. */
function says(root, config) {
  try { return flowDigest(readFlow(root)) === flowDigest(config); } catch { return false; }
}

/** Everything a flow becomes. Nothing is written here. `collected` is the skills of an earlier plan of the same flow. */
export async function plan(root, config, { tools, projects, fetcher, force = false, collected } = {}) {
  inside(root, RUNTIME);
  const lock = readLock(root) ?? { files: {}, skills: {}, tools: TOOLS };
  const using = tools ?? lock.tools;
  collected ??= await collectSkills(config.flow, { root, technologies: technologiesOf(config.areas), projects, previous: lock.skills, written: lock.files, force, fetcher });
  const { skills, saved, files, kept, problems } = collected;
  const owned = { ...files, ".toscanini/flow.json": json(config), ".toscanini/flow.md": flowText(config.flow, { types: typesOf(config) }) };
  for (const step of config.flow.steps) for (const agent of step.agents) {
    const text = agentText(config.flow, step, agent, { areas: config.areas, skills });
    if (using.includes("claude")) owned[`.claude/agents/${PREFIX}${agent.id}.md`] = claudeAgent(step, agent, text);
    if (using.includes("codex")) owned[`.codex/agents/${PREFIX}${agent.id}.toml`] = codexAgent(step, agent, text);
  }
  const changes = [], conflicts = [], hashes = {};
  for (const [path, content] of Object.entries(owned)) {
    const now = read(root, path), next = Buffer.from(content);
    hashes[path] = digest(next);
    if (now?.equals(next)) continue;
    if (now && lock.files[path] !== digest(now) && !force && !(path === FLOW && says(root, config))) { conflicts.push(path); hashes[path] = lock.files[path] ?? null; continue; }
    changes.push({ path, action: now ? "update" : "create", content: next });
  }
  for (const [path, hash] of Object.entries(lock.files)) {
    if (path in owned) continue;
    const now = read(root, path), stays = kept.includes(path);
    if (!now) { if (stays) hashes[path] = hash; continue; }
    if (digest(now) === hash || (force && !stays)) changes.push({ path, action: "remove" });
    else { conflicts.push(path); hashes[path] = hash; }
  }
  const parts = shared(root, using, config);
  for (const [path, content] of Object.entries(parts)) {
    const now = read(root, path), next = Buffer.from(content);
    if (now ? !now.equals(next) : next.length) changes.push({ path, action: !next.length ? "remove" : now ? "update" : "create", content: next });
  }
  const next = json({ schemaVersion: 1, toscanini: version, tools: using, digest: flowDigest(config), skills: saved, files: Object.fromEntries(Object.entries(hashes).filter(([, hash]) => hash).sort(([a], [b]) => a.localeCompare(b))) });
  if (read(root, LOCK)?.toString("utf8") !== next) changes.push({ path: LOCK, action: "update", content: next });
  return { changes, conflicts, problems, tools: using, config, collected, uses: [...Object.keys(owned), ...Object.keys(parts).filter((path) => parts[path].length)] };
}

function tidy(root, path) {
  for (let at = dirname(join(root, path)); at.startsWith(`${root}/`); at = dirname(at)) {
    try { if (readdirSync(at).length) return; rmdirSync(at); } catch { return; }
  }
}

/** `studio` is the flow Studio has now, even when another one was written. */
export function apply(root, { changes, config }, studio) {
  for (const path of [RUNTIME, ...changes.map((change) => change.path)]) inside(root, path);
  locked(join(root, RUNTIME), () => {
    for (const { path, action, content } of changes) {
      if (action === "remove") { rmSync(join(root, path), { force: true }); tidy(root, path); } else write(join(root, path), content);
    }
  });
  if (config) remember(root, { project: flowDigest(config), studio: studio ? flowDigest(studio) : null });
}

/** Files Git would leave out, so other developers would not get them. */
export function ignored(root, paths) {
  const out = paths.length ? git(root, ["check-ignore", "--", ...paths]) : null;
  return out ? out.trim().split("\n") : [];
}

// ---- did the flow change in Studio, or in the repository?

// What each side had when this computer last wrote the project. They differ after the person kept the repository's flow.
const memory = () => join(toscaniniHome(), "applied.json");
function remember(root, value) {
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
  const applied = readJson(memory(), {});
  const last = applied[root] ?? applied[mainCheckout(root)];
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
    if (digest(now) === hash) changes.push({ path, action: "remove" }); else conflicts.push(path);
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
