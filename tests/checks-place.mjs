// A project in a temporary folder, with a flow that has something before or after its steps.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after } from "node:test";
import { pathToFileURL } from "node:url";
import { openStore } from "../scripts/studio/store.mjs";

// The tests may run on a machine that has a key of its own.
delete process.env.TOSCANINI_HISTORY_KEY; delete process.env.TOSCANINI_PROJECT;
const tops = [];
after(() => tops.forEach((top) => rmSync(top, { recursive: true, force: true, maxRetries: 5 })));
const cli = resolve("scripts/toscanini.mjs"), offline = pathToFileURL(resolve("tests/offline.mjs")).href;
export const read = (...path) => readFileSync(join(...path), "utf8");
// Fails while app.js says BAD, and says how many times it ran.
const SUITE = `const { readFileSync, appendFileSync } = require("node:fs"); appendFileSync(process.env.RAN, "x"); const bad = readFileSync("app.js", "utf8").includes("BAD"); console.log(bad ? "1 failing: totals are wrong" : "all good"); process.exit(bad ? 1 : 0);`;
export const FILES = { "app.js": "one\n", "suite.cjs": SUITE, "package.json": '{ "scripts": { "test": "node suite.cjs" } }\n' };

export const agent = (id, more = {}) => ({ id, name: id, color: "#000000", face: "plain", about: "", skill: null, skills: {}, when: {}, edits: false, onReject: "ask", instructions: `Do ${id}.`, rules: [], ...more });
export const step = (id, agents, more = {}) => ({ id, name: id, kind: "custom", mode: "together", agents, ...more });
export const flowOf = (...steps) => ({ schemaVersion: 1, name: "Small", about: "", origin: "", steps, bench: [] });
export const small = (build = { after: { tests: true } }) => flowOf(step("build", [agent("dev", { edits: true })], build), step("review", [agent("rev", { onReject: "step:build" })]), step("qa", [agent("tester", { onReject: "step:build" })]));

/** `tests` is what the coding agent said about the tests of the project. Null when nobody asked it yet. */
export function started(flow = small(), files = FILES, tests = ["/ | - | npm test"]) {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "toscanini-checks-"))), root = join(top, "shop"), home = join(top, "home"), ran = join(top, "ran");
  tops.push(top);
  mkdirSync(root); mkdirSync(home); writeFileSync(ran, "");
  const env = { ...process.env, RAN: ran, HOME: home, TOSCANINI_HOME: join(home, ".toscanini"), CODEX_HOME: join(home, ".codex"), CLAUDE_CONFIG_DIR: join(home, ".claude"), CLAUDE_CODE_SESSION_ID: "", CODEX_THREAD_ID: "", CLAUDE_PROJECT_DIR: "" };
  const git = (...args) => { const out = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "maintenance.auto=false", ...args], { cwd: root, encoding: "utf8" }); assert.equal(out.status, 0, out.stderr); return out.stdout; };
  const put = (path, text) => { mkdirSync(join(root, path, ".."), { recursive: true }); writeFileSync(join(root, path), text); };
  const run = (args, input = "") => spawnSync(process.execPath, ["--import", offline, cli, ...args], { cwd: root, encoding: "utf8", input, env });
  const ok = (...args) => { const out = run(args); assert.equal(out.status, 0, out.stderr + out.stdout); return out.stdout; };
  const no = (...args) => { const out = run(args); assert.notEqual(out.status, 0, out.stdout); return out.stderr; };
  const hook = (event, more = {}) => { const out = run(["hook", "claude"], JSON.stringify({ hook_event_name: event, session_id: "s1", cwd: root, ...more })); assert.equal(out.status, 0, out.stderr); return out.stdout ? JSON.parse(out.stdout) : null; };
  const says = (id, text = "Done.\nVERDICT: APPROVE") => { hook("SubagentStart", { agent_type: `toscanini-${id}`, agent_id: id }); hook("SubagentStop", { agent_type: `toscanini-${id}`, agent_id: id, last_assistant_message: text }); };
  const next = () => ok("task", "next", "--session", "s1");
  const answers = (words, ...how) => { hook("UserPromptSubmit", { prompt: words }); return ok("task", "answer", words, ...how, "--session", "s1"); };
  /** Goes on beside the test, until `until` is true. */
  const beside = async (args, until) => { const child = spawn(process.execPath, ["--import", offline, cli, ...args], { cwd: root, env, stdio: "ignore" }), ended = new Promise((done) => child.on("exit", done)); for (let n = 0; n < 400 && !until(); n += 1) await new Promise((done) => setTimeout(done, 50)); assert.ok(until(), "it never got there"); return ended; };
  /** The agents of a step do their part, and the task goes on. */
  const work = (...ids) => { ids.forEach((id) => says(id)); return next(); };
  const now = () => { const found = task(); return found.status === "open" ? found.flow.steps[found.at].id : found.status; };
  const task = () => { const all = join(root, ".toscanini/runtime/tasks"); return JSON.parse(read(all, readdirSync(all).at(-1), "task.json")); };
  const times = () => read(ran).length;
  const store = openStore(env.TOSCANINI_HOME); try { store.createFlow(flow); } finally { store.close(); }
  git("init", "-q", "-b", "main");
  for (const [path, text] of Object.entries(files)) put(path, text);
  git("add", "."); git("commit", "-qm", "first");
  ok("init", "--flow", "Small", "--yes");
  if (tests) ok("tests", ...tests);
  git("add", "."); git("commit", "-qm", "toscanini");
  hook("SessionStart", { source: "startup" });
  return { top, root, env, git, put, run, ok, no, hook, says, next, answers, beside, work, now, task, times, begin: () => ok("task", "start", "Fix totals", "--type", "feature", "--session", "s1"), report: () => read(root, ".toscanini/runtime/tasks", task().id, "report.md") };
}
