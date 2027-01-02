import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const version = readFileSync(join(packageRoot, "VERSION"), "utf8").trim();
export const PREFIX = "toscanini-";
/** The name of the file and of the subagent of an agent. Of a flow that only some types of work use it has the `slot`, the first of these types.
    Studio gives no id with two hyphens, so it is never the name of an agent of the main flow. */
export const calledAs = (slot, id) => `${PREFIX}${slot ? `${slot}--` : ""}${id}`;
/** The id of an agent from any name it goes by in a task: its id, or the name of its file or its subagent. With a `slot`, the whole name of an
    agent of another flow stays whole, because an agent of this one can have the same id. */
export const idFrom = (name, slot) => { const given = String(name ?? "").trim().replaceAll("_", "-"), id = given.replace(/^toscanini-/, ""); return !slot ? id : id.startsWith(`${slot}--`) ? id.slice(slot.length + 2) : given; };
/** What is not product code: anybody may write documents, and the agents of a step may write tests. */
export const DOCUMENT = /\.(md|mdx|markdown|txt|rst|adoc)$/i;
export const TEST = /(^|\/)(tests?|__tests__|e2e|specs?|cypress|playwright|journeys)\/|\.(test|spec)\.[^/]+$|(Test|Tests|Spec)\.[^/]+$|(^|\/)test_[^/]+$|_test\.[^/]+$/;
export const toscaniniHome = () => resolve(process.env.TOSCANINI_HOME || join(homedir(), ".toscanini"));
export const digest = (data) => createHash("sha256").update(data).digest("hex");
export const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

export function readJson(path, fallback = null) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return fallback; }
}

const SPACE = /[ \t\r\n]*/y, STRING = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y, PLAIN = /true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
/** What is wrong in a text that is not JSON, and its line. Each version of Node says it in another way, and for some mistakes without the place, so it is looked for here. */
function wrongIn(text) {
  const inLine = (at) => `in line ${text.slice(0, at).split("\n").length}`, mark = text.search(/^([<=>|])\1{6}(?:\s|$)/m);
  if (!text.trim()) return "it is empty";
  if (mark >= 0) return `a merge conflict was left in it, ${inLine(mark)}`;
  if (text.startsWith("\ufeff")) return "it starts with a hidden mark, a BOM, so save it as UTF-8 without BOM";
  // `end` is where the last part that is right ends, and `at` is where the next one starts.
  const after = (form, from) => { form.lastIndex = from; return from + (form.exec(text)?.[0].length ?? 0); };
  let at = after(SPACE, 0), end = 0, comma = "";
  const take = (form) => { const next = after(form, at); if (next === at) return false; end = next; at = after(SPACE, end); return true; };
  const all = (close, one) => {
    if (take(close)) return true;
    while (one()) {
      if (take(close)) return true;
      if (!take(/,/y)) { if (/["{[]/.test(text[at])) comma = "a comma is missing"; return false; }
      const last = end;
      if (take(close)) { end = last; comma = "there is a comma too many"; return false; }
    }
    return false;
  };
  const value = () => (take(/\{/y) ? all(/\}/y, () => take(STRING) && take(/:/y) && value()) : take(/\[/y) ? all(/\]/y, value) : take(STRING) || take(PLAIN));
  // Too deep to follow: only the place is not known.
  try { if (value() && at === text.length) return "it is not valid JSON"; } catch { return "it is not valid JSON"; }
  return comma ? `${comma} ${inLine(end)}` : at === text.length ? 'its end is missing, for example a "}"' : `it stops being valid JSON ${inLine(at)}`;
}
/** The JSON of a file that a person can have changed. The error says what is wrong in it. */
export function parsed(text) {
  try { return JSON.parse(text); } catch { throw new Error(wrongIn(text)); }
}

/** Where a path leads, through links, also when its last part is not there yet. */
export const real = (path, read = realpathSync) => { try { return read(path); } catch { const at = path.lastIndexOf("/"); return at > 0 ? `${real(path.slice(0, at), read)}${path.slice(at)}` : path; } };

export function write(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  // Always a new file, never one that was already there under this name.
  rmSync(temporary, { force: true });
  writeFileSync(temporary, content, { flag: "wx" });
  renameSync(temporary, path);
}

/**
 * The full path of a file of the project. Paths and links that come with a repository are used only through here, so
 * Toscanini's files stay inside the project, and out of Git's own folder. `from` is the file that names the path.
 */
export function inside(root, path, from = "") {
  const refuse = (what) => { throw new Error(`${from && `${from}: `}${what}. Toscanini only uses files inside the project.`); };
  const parts = typeof path === "string" ? path.split(/[\\/]/) : [""];
  if (isAbsolute(String(path)) || parts.some((part) => ["", ".", ".."].includes(part))) refuse(`"${path}" is outside the project`);
  const top = realpathSync(root);
  let at = top;
  for (const part of path.split("/")) {
    at = join(at, part);
    if (!lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink()) continue;
    const link = relative(top, at);
    try { at = realpathSync(at); } catch { refuse(`"${link}" is a link to a place that does not exist`); }
    if (at !== top && !at.startsWith(top.endsWith(sep) ? top : top + sep)) refuse(`"${link}" is a link to a place outside the project`);
  }
  if (relative(top, at).split(sep).some((part) => part.toLowerCase() === ".git")) refuse(`"${path}" is in Git's own folder`);
  return join(root, path);
}

/** Parallel agents finish at the same moment, so whoever changes the state of a task waits for its turn. */
export function locked(folder, work) {
  mkdirSync(folder, { recursive: true });
  const lock = join(folder, ".lock");
  for (let tries = 0; ; tries += 1) {
    try { mkdirSync(lock); break; } catch (error) {
      if (error.code !== "EEXIST") throw error;
      let age = 0;
      try { age = Date.now() - statSync(lock).mtimeMs; } catch { continue; }
      if (age > 20_000) { rmSync(lock, { recursive: true, force: true }); continue; }
      if (tries > 400) throw new Error("Another Toscanini command is still writing. Try again.");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try { return work(); } finally { rmSync(lock, { recursive: true, force: true }); }
}

export function git(folder, args, more = {}) {
  const result = spawnSync("git", ["-C", folder, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...more });
  return result.status === 0 ? result.stdout : null;
}

/** An empty path, often a shell variable that is not set, would resolve to the current folder. */
function given(folder) {
  if (typeof folder !== "string" || !folder) throw new Error("--target requires a path");
  return resolve(folder);
}

/** The top of the repository a folder is in, or the folder itself outside Git. */
export function repositoryOf(folder) {
  const full = realpathSync(given(folder));
  return git(full, ["rev-parse", "--show-toplevel"])?.trim() || full;
}

/** A worktree belongs to the same project as its main checkout. */
export function mainCheckout(root) {
  const common = git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"])?.trim();
  return common?.endsWith("/.git") ? dirname(common) : root;
}

/** The folder of a project in the main checkout: the project can be a folder inside its repository. */
export function mainFolder(root) {
  const main = mainCheckout(root);
  return main === root ? root : resolve(main, git(root, ["rev-parse", "--show-prefix"])?.trim() ?? "");
}

const known = new Map();
/** The working copies of the repository a folder is in, the main one first, always with the folder itself. */
export function copiesOf(path) {
  const before = known.get(path);
  if (before && Date.now() - before.at < 30_000) return before.folders;
  const prefix = git(path, ["rev-parse", "--show-prefix"])?.trim() ?? "";
  const copies = (git(path, ["worktree", "list", "--porcelain"]) ?? "").split("\n").filter((line) => line.startsWith("worktree ")).map((line) => join(line.slice(9), prefix));
  const folders = [...new Set([...copies, path].flatMap((folder) => { try { return [realpathSync.native(folder)]; } catch { return []; } }))];
  known.set(path, { at: Date.now(), folders });
  return folders;
}
/** The other working copies of a project that have a flow. */
export const otherCopies = (root) => { const own = realpathSync.native(root); return copiesOf(root).filter((copy) => copy !== own && existsSync(join(copy, ".toscanini", "flow.json"))); };
/** The option that makes a command work in another working copy, from any folder. */
export const toward = (copy) => `--target "${copy.replace(/["$`\\]/g, "\\$&")}"`;

/** The closest folder above that has a flow, up to the top of the repository. A worktree and a submodule have a .git file there. */
export function projectRoot(folder) {
  const full = given(folder);
  let at;
  try { at = realpathSync(full); } catch { return null; }
  for (;;) {
    if (existsSync(join(at, ".toscanini", "flow.json"))) return at;
    if (existsSync(join(at, ".git"))) return null;
    if (dirname(at) === at) return null;
    at = dirname(at);
  }
}
/** Whether a folder is in the project. One that became a link to a place outside is not. */
export const isHere = (root, dir) => { try { return !dir || existsSync(inside(root, dir)); } catch { return false; } };
