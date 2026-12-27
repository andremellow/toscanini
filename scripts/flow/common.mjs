import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const version = readFileSync(join(packageRoot, "VERSION"), "utf8").trim();
export const PREFIX = "toscanini-";
export const toscaniniHome = () => resolve(process.env.TOSCANINI_HOME || join(homedir(), ".toscanini"));
export const digest = (data) => createHash("sha256").update(data).digest("hex");
export const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

export function readJson(path, fallback = null) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return fallback; }
}

export function write(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, content);
  renameSync(temporary, path);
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

export function git(folder, args) {
  const result = spawnSync("git", ["-C", folder, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return result.status === 0 ? result.stdout : null;
}

/** The top of the repository a folder is in, or the folder itself outside Git. */
export function repositoryOf(folder) {
  const full = realpathSync(resolve(folder));
  return git(full, ["rev-parse", "--show-toplevel"])?.trim() || full;
}

/** A worktree belongs to the same project as its main checkout. */
export function mainCheckout(root) {
  const common = git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"])?.trim();
  return common?.endsWith("/.git") ? dirname(common) : root;
}

/** The closest folder above that has a flow. */
export function projectRoot(folder) {
  let at;
  try { at = realpathSync(resolve(folder)); } catch { return null; }
  for (;;) {
    if (existsSync(join(at, ".toscanini", "flow.json"))) return at;
    if (dirname(at) === at) return null;
    at = dirname(at);
  }
}
