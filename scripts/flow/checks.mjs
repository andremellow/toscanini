// What Toscanini runs by itself before and after a step: the tests of the project, or a command the flow has.
//
// A command comes with the repository or with a flow from somewhere else, so it runs only after the person allowed it on this
// computer. It runs apart from the command that asked for it, because a test suite can take longer than a coding agent waits.
//
//   ~/.toscanini/checks.json                         what the person allowed, for each project
//   .toscanini/runtime/tasks/<id>/checks-<n>.json    one run, written by check-runner.mjs while it goes on
//   .toscanini/runtime/checks.json                   what passed or failed with the same files, not to run it twice

import { spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { uptime } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { digest, git, inside, json, locked, mainCheckout, readJson, toscaniniHome, write } from "./common.mjs";
import { folder } from "./join.mjs";

const RUNNER = fileURLToPath(new URL("check-runner.mjs", import.meta.url));
const read = (path) => { try { return readFileSync(path, "utf8"); } catch { return ""; } };
const scriptsOf = (path) => { const scripts = readJson(path)?.scripts; return scripts && typeof scripts === "object" ? scripts : {}; };
const shown = (value) => [value].flat().map(String).join(" && ").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, (hidden) => `\\u{${hidden.codePointAt(0).toString(16)}}`);
/** What npm and Composer run by themselves when they install. */
const INSTALLS = ["preinstall", "install", "postinstall", "prepublish", "preprepare", "prepare", "postprepare", "pre-install-cmd", "post-install-cmd", "pre-update-cmd", "post-update-cmd", "pre-autoload-dump", "post-autoload-dump"];
const SHORT = { t: ["test"], tst: ["test"], ...Object.fromEntries(["ci", "i", "install", "clean-install", "add", "update", "rebuild", "yarn"].map((word) => [word, INSTALLS])), ...Object.fromEntries(["it", "cit", "install-test", "install-ci-test"].map((word) => [word, [...INSTALLS, "test"]])) };
/** Whether a name has the parts of a pattern in order. Without a regular expression, because the pattern comes with the repository, and one with many stars would take forever. */
function isLike(name, pattern) {
  const [first, ...rest] = pattern.split(/\*+/), last = rest.pop();
  if (!name.startsWith(first) || name.length < first.length + last.length || !name.endsWith(last)) return false;
  const end = name.length - last.length;
  let from = first.length;
  for (const part of rest) { const at = name.indexOf(part, from); if (at < 0 || at + part.length > end) return false; from = at + part.length; }
  return true;
}
/** The scripts a word of a command stands for: its name, a short form of npm, or a pattern such as `test:*`. */
function namedBy(word, scripts) {
  const name = word.replace(/^(@|npm:)/, ""), all = Object.keys(scripts);
  if (/[^*]/.test(name) && name.includes("*")) return all.filter((one) => isLike(one, name));
  return [name, ...(Object.hasOwn(SHORT, name) ? SHORT[name] : [])].filter((one) => Object.hasOwn(scripts, one));
}

/** What a command does by the scripts of its folder: the ones it names in package.json or composer.json, what npm runs before and
    after them, and the ones those name. The person reads it before saying yes, and it counts for whether it is still the same. */
function detailIn(path, command) {
  const files = ["package.json", "composer.json"].map((name) => scriptsOf(join(path, name))), found = new Map();
  const look = (text) => {
    for (const word of text.split(/[\s;&|()'"`]+/)) for (const scripts of files) for (const name of namedBy(word, scripts)) {
      for (const one of [`pre${name}`, name, `post${name}`]) if (Object.hasOwn(scripts, one) && !found.has(`${files.indexOf(scripts)} ${one}`)) { const does = shown(scripts[one]); found.set(`${files.indexOf(scripts)} ${one}`, [one, does]); look(does); }
    }
  };
  look(command);
  const list = [...found.values()];
  return list.length > 1 ? list.map(([name, does]) => `${name}: ${does}`).join("; ") : list[0]?.[1];
}
const withDetail = (path, check) => { const detail = detailIn(path, check.command), { detail: _, ...rest } = check; return { ...rest, ...(detail ? { detail } : {}) }; };
/** The checks as the files are now. A script can change after its check was found. */
export const asNow = (root, checks) => checks.map((check) => withDetail(check.dir ? inside(root, check.dir) : root, check));

/** The commands that run the tests of a folder, as its own files say. */
export function testsIn(path) {
  const has = (name) => existsSync(join(path, name)), found = [], add = (command) => found.push(withDetail(path, { command }));
  const names = (() => { try { return readdirSync(path); } catch { return []; } })();
  const composer = scriptsOf(join(path, "composer.json")).test, node = scriptsOf(join(path, "package.json")).test;
  if (composer) add("composer test");
  else if (has("artisan")) add("php artisan test");
  else if (has("phpunit.xml") || has("phpunit.xml.dist")) add("vendor/bin/phpunit");
  if (typeof node === "string" && !/no test specified/.test(node)) add(has("pnpm-lock.yaml") ? "pnpm test" : has("yarn.lock") ? "yarn test" : has("bun.lock") || has("bun.lockb") ? "bun run test" : "npm test");
  if (has("Cargo.toml")) add("cargo test");
  if (has("go.mod")) add("go test ./...");
  if (has("Package.swift")) add("swift test");
  if (has("manage.py")) add("python3 manage.py test");
  else if (has("pytest.ini") || /\bpytest\b/.test(read(join(path, "pyproject.toml")))) add("python3 -m pytest");
  if (has("Gemfile")) { if (has("spec")) add("bundle exec rspec"); else if (has("bin/rails")) add("bin/rails test"); }
  if (has("gradlew")) add("./gradlew test");
  if (has("mvnw")) add("./mvnw test"); else if (has("pom.xml")) add("mvn test");
  if (has("pubspec.yaml")) add("flutter test");
  if (has("mix.exs")) add("mix test");
  if (names.some((name) => /\.(slnx?|csproj)$/.test(name))) add("dotnet test");
  return found;
}

/** The tests of a folder of the project, or of the closest one around it that has some. */
function testsFor(root, dir) {
  for (let at = folder(dir).slice(0, -1); ; at = at.includes("/") ? at.slice(0, at.lastIndexOf("/")) : "") {
    const found = testsIn(at ? inside(root, at) : root);
    if (found.length) return found.map((test) => ({ ...test, dir: at }));
    if (!at) return [];
  }
}

/** Two places that ask for the same command in the same folder run it once. */
export const sameCheck = ({ dir, command }) => `${dir} ${command}`;
/** What to run for some places: `places` has, for each, what the flow says there and the folders it is about. */
export function checksFor(root, places) {
  const all = new Map(), none = [];
  for (const { around, from, dirs } of places) {
    const add = (check) => { if (!all.has(sameCheck(check))) all.set(sameCheck(check), { ...check, from }); };
    if (around?.tests) for (const dir of dirs.tests) { const found = testsFor(root, dir); found.forEach(add); if (!found.length) none.push({ dir: folder(dir).slice(0, -1), from }); }
    // A folder that is not there, because the task took it away, has nothing to check.
    if (around?.check) for (const dir of dirs.check) { const at = folder(dir).slice(0, -1); if (!at || existsSync(inside(root, at))) add({ command: around.check, dir: at }); }
  }
  return { checks: asNow(root, [...all.values()]), none };
}

// ---- what the person allowed here

const allowedFile = () => join(toscaniniHome(), "checks.json");
// Two projects can be in one repository, so the folder counts from its top.
const keyOf = (root, { dir, command, detail = "" }) => digest(JSON.stringify([`${git(root, ["rev-parse", "--show-prefix"])?.trim() ?? ""}${dir}`, command, detail]));
const allowedIn = (root) => { const list = readJson(allowedFile(), {})?.[mainCheckout(root)]; return Array.isArray(list) ? list : []; };
export function notAllowed(root, checks) { const known = allowedIn(root); return checks.filter((check) => !known.includes(keyOf(root, check))); }
export function allow(root, checks) {
  try {
    locked(join(toscaniniHome(), "locks"), () => { const all = readJson(allowedFile(), {}) ?? {}; write(allowedFile(), json({ ...all, [mainCheckout(root)]: [...new Set([...allowedIn(root), ...checks.map((check) => keyOf(root, check))])] })); });
  } catch (error) { throw new Error(`Toscanini could not write in ${allowedFile()} what the person allowed (${error.message}). Your sandbox may keep commands out of the home folder: ask to run this same command outside it.`); }
}

// ---- running

const LIMIT = 30 * 60_000;
const minuteItStarted = () => Math.round((Date.now() - uptime() * 1000) / 60_000);
export const LIMIT_WORDS = "30 minutes";
/** Starts a run apart from this command. What it says goes to `file`. */
export function startRun(root, file, checks) {
  write(file, json({ limit: LIMIT, beat: 0, since: minuteItStarted(), checks: checks.map(({ dir, command }) => ({ command, cwd: dir ? inside(root, dir) : root })), results: [] }));
  spawn(process.execPath, [RUNNER, file], { detached: true, stdio: "ignore", windowsHide: true, cwd: root }).unref();
}
/** The results in the order of the checks, or nothing while it goes on. */
export function resultsIn(file, count) {
  const { results } = readJson(file, {}) ?? {};
  return Array.isArray(results) && results.length === count ? results : null;
}
/** Stops a run that did not end, with the command it was in. Not after the computer was started again: the numbers belong to others then. */
export function stopRun(file) {
  const run = readJson(file);
  if (!run?.pid || run.results?.length === run.checks?.length || Math.abs(run.since - minuteItStarted()) > 2) return;
  for (const id of [run.pid, run.child && (process.platform === "win32" ? run.child : -run.child)]) if (id) try { process.kill(id, "SIGKILL"); } catch { /* it is over */ }
}
const pause = (time) => new Promise((done) => setTimeout(done, time));
/** Waits for a run. "done", "running" when `until` came first, or "gone" when nobody is running it anymore. */
export async function waitFor(file, count, until, silence = 20_000) {
  let beat, seen = Date.now();
  for (;;) {
    if (resultsIn(file, count)) return "done";
    const now = readJson(file)?.beat;
    if (now !== beat) { beat = now; seen = Date.now(); } else if (Date.now() - seen > silence) return "gone";
    if (Date.now() > until) return "running";
    const before = Date.now();
    await pause(150);
    // The computer slept, and the run with it. It gets the time to say that it is still there.
    if (Date.now() - before > 3000) seen = Date.now();
  }
}

// ---- the same files give the same answer

const knownFile = (root) => inside(root, ".toscanini/runtime/checks.json");
export function remembered(root, tree, check) {
  const found = tree && readJson(knownFile(root), [])?.find?.((item) => item.tree === tree && item.key === keyOf(root, check));
  return found ? { ...found.result, before: true } : null;
}
export function remember(root, tree, checks, results) {
  if (!tree) return;
  const old = readJson(knownFile(root), []), added = checks.map((check, at) => ({ tree, key: keyOf(root, check), result: results[at] })).filter(({ result }) => Number.isInteger(result.code));
  write(knownFile(root), json([...added, ...(Array.isArray(old) ? old : [])].slice(0, 40)));
}
