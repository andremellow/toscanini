// What comes before and after agents and steps: the instructions they read, and what Toscanini itself runs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { checksFor, testsIn } from "../scripts/flow/checks.mjs";
import { cleanAround, cleanFlow, cleanProject, keepAround } from "../scripts/studio/flow.mjs";
import { openStore } from "../scripts/studio/store.mjs";

const cli = resolve("scripts/toscanini.mjs"), offline = pathToFileURL(resolve("tests/offline.mjs")).href;
const read = (...path) => readFileSync(join(...path), "utf8");
// Fails while app.js says BAD, and says how many times it ran.
const SUITE = `const { readFileSync, appendFileSync } = require("node:fs"); appendFileSync(process.env.RAN, "x"); const bad = readFileSync("app.js", "utf8").includes("BAD"); console.log(bad ? "1 failing: totals are wrong" : "all good"); process.exit(bad ? 1 : 0);`;
const FILES = { "app.js": "one\n", "suite.cjs": SUITE, "package.json": '{ "scripts": { "test": "node suite.cjs" } }\n' };

const agent = (id, more = {}) => ({ id, name: id, color: "#000000", face: "plain", about: "", skill: null, skills: {}, when: {}, edits: false, onReject: "ask", instructions: `Do ${id}.`, rules: [], ...more });
const step = (id, agents, more = {}) => ({ id, name: id, kind: "custom", mode: "together", agents, ...more });
const flowOf = (...steps) => ({ schemaVersion: 1, name: "Small", about: "", origin: "", steps, bench: [] });
const small = (build = { after: { tests: true } }) => flowOf(step("build", [agent("dev", { edits: true })], build), step("review", [agent("rev", { onReject: "step:build" })]), step("qa", [agent("tester", { onReject: "step:build" })]));

function started(flow = small(), files = FILES) {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "toscanini-checks-"))), root = join(top, "shop"), home = join(top, "home"), ran = join(top, "ran");
  mkdirSync(root); mkdirSync(home); writeFileSync(ran, "");
  const env = { ...process.env, RAN: ran, HOME: home, TOSCANINI_HOME: join(home, ".toscanini"), CODEX_HOME: join(home, ".codex"), CLAUDE_CONFIG_DIR: join(home, ".claude"), CLAUDE_CODE_SESSION_ID: "", CODEX_THREAD_ID: "", CLAUDE_PROJECT_DIR: "" };
  const git = (...args) => { const out = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: root, encoding: "utf8" }); assert.equal(out.status, 0, out.stderr); return out.stdout; };
  const put = (path, text) => { mkdirSync(join(root, path, ".."), { recursive: true }); writeFileSync(join(root, path), text); };
  const run = (args, input = "") => spawnSync(process.execPath, ["--import", offline, cli, ...args], { cwd: root, encoding: "utf8", input, env });
  const ok = (...args) => { const out = run(args); assert.equal(out.status, 0, out.stderr + out.stdout); return out.stdout; };
  const no = (...args) => { const out = run(args); assert.notEqual(out.status, 0, out.stdout); return out.stderr; };
  const hook = (event, more = {}) => { const out = run(["hook", "claude"], JSON.stringify({ hook_event_name: event, session_id: "s1", cwd: root, ...more })); assert.equal(out.status, 0, out.stderr); return out.stdout ? JSON.parse(out.stdout) : null; };
  const says = (id, text = "Done.\nVERDICT: APPROVE") => { hook("SubagentStart", { agent_type: `toscanini-${id}`, agent_id: id }); hook("SubagentStop", { agent_type: `toscanini-${id}`, agent_id: id, last_assistant_message: text }); };
  const next = () => ok("task", "next", "--session", "s1");
  const answers = (words, ...how) => { hook("UserPromptSubmit", { prompt: words }); return ok("task", "answer", words, ...how, "--session", "s1"); };
  const task = () => { const all = join(root, ".toscanini/runtime/tasks"); return JSON.parse(read(all, readdirSync(all).at(-1), "task.json")); };
  const times = () => read(ran).length;
  const store = openStore(env.TOSCANINI_HOME); try { store.createFlow(flow); } finally { store.close(); }
  git("init", "-q", "-b", "main");
  for (const [path, text] of Object.entries(files)) put(path, text);
  git("add", "."); git("commit", "-qm", "first");
  ok("init", "--flow", "Small", "--yes");
  git("add", "."); git("commit", "-qm", "toscanini");
  hook("SessionStart", { source: "startup" });
  return { top, root, env, git, put, run, ok, no, hook, says, next, answers, task, times, begin: () => ok("task", "start", "Fix totals", "--type", "feature", "--session", "s1"), report: () => read(root, ".toscanini/runtime/tasks", task().id, "report.md") };
}

test("a task does not end while the project's tests fail, whatever the agents say", () => {
  const here = started();
  assert.match(here.begin(), /npm test/);
  assert.equal(here.task().status, "waiting", "the person allows the command first");
  assert.equal(here.times(), 0);
  assert.match(here.answers("yes", "--go-on"), /toscanini-dev/);
  assert.equal(here.times(), 1, "once before any change");
  for (let round = 1; round < 3; round += 1) {
    here.put("app.js", `BAD ${round}\n`); here.says("dev");
    assert.match(here.next(), /toscanini-dev/, "back to who edits, and not to review");
    const now = here.task();
    assert.equal(now.flow.steps[now.at].id, "build");
    assert.match(now.findings[0].text, /1 failing: totals are wrong/);
    assert.equal(now.history.at(-1).checked, true);
  }
  here.put("app.js", "BAD 3\n"); here.says("dev"); here.next();
  assert.equal(here.task().status, "waiting", "after three times the person decides");
  assert.match(here.next(), /totals are wrong/);
  here.answers("try again", "--again");
  here.put("app.js", "good\n"); here.says("dev"); here.next();
  assert.equal(here.task().flow.steps[here.task().at].id, "review");
  here.says("rev"); here.next(); here.says("tester"); here.next();
  assert.equal(here.task().status, "finished");
  assert.match(here.report(), /## Checked by Toscanini[\s\S]*After build: `npm test` failed, with code 1[\s\S]*After build: `npm test` passed/);
});

test("a change after the tests passed makes them run again before the end, and then through every step", () => {
  const here = started();
  here.begin(); here.answers("yes", "--go-on");
  here.put("app.js", "good\n"); here.says("dev"); here.next(); here.says("rev"); here.next();
  const before = here.times();
  here.put("app.js", "BAD late\n"); here.says("tester"); here.next();
  assert.equal(here.times(), before + 1);
  const now = here.task();
  assert.equal(now.status, "open"); assert.equal(now.flow.steps[now.at].id, "build");
  here.put("app.js", "good again\n"); here.says("dev");
  assert.match(here.next(), /toscanini-rev/, "review comes again");
  here.says("rev"); assert.match(here.next(), /toscanini-tester/);
  const last = here.times(); here.says("tester"); here.next();
  assert.equal(here.task().status, "finished");
  assert.equal(here.times(), last, "nothing changed, so nothing ran again");
});

test("tests that already failed do not stop the task, and who reviews compares the two", () => {
  const here = started(small(), { ...FILES, "app.js": "BAD from before\n" });
  here.begin(); here.answers("yes", "--go-on");
  here.put("app.js", "still BAD\n"); here.says("dev");
  assert.match(here.next(), /toscanini-rev/);
  const { id, at, flow } = here.task(), dir = join(here.root, ".toscanini/runtime/tasks", id, "briefs");
  const brief = readdirSync(dir).map((name) => read(dir, name)).find((text) => text.includes("failed before this task too"));
  assert.ok(brief, `${flow.steps[at].id} has no comparison`);
  here.says("rev"); here.next(); here.says("tester"); here.next();
  assert.match(here.report(), /it already failed before this task/);
});

test("without the person's yes nothing runs, and the report says so", () => {
  const here = started();
  here.begin();
  assert.match(here.no("task", "answer", "x", "--again", "--session", "s1"), /--go-on or --without/);
  assert.match(here.answers("no, leave it", "--without"), /toscanini-dev/);
  here.put("app.js", "BAD\n"); here.says("dev"); here.next(); here.says("rev"); here.next(); here.says("tester"); here.next();
  assert.equal(here.task().status, "finished"); assert.equal(here.times(), 0);
  assert.match(here.report(), /did not run, because the person did not allow it/);
});

test("a command is allowed once on each computer, and asked again when what it does changes", () => {
  const here = started();
  here.begin(); here.answers("yes", "--go-on");
  here.ok("task", "cancel", "enough", "--session", "s1");
  here.begin();
  assert.equal(here.task().status, "open", "known already");
  here.ok("task", "cancel", "enough", "--session", "s1");
  here.put("package.json", '{ "scripts": { "test": "node suite.cjs && echo other" } }\n');
  assert.match(here.begin(), /echo other/);
  assert.equal(here.task().status, "waiting");
  assert.ok(!existsSync(join(here.root, ".toscanini/checks.json")), "the yes is not in the project, where a repository could bring it");
});

test("a check before a step stops it, and one after a step that edits nothing goes back to who does", () => {
  const before = started(small({ before: { check: "node suite.cjs" } }), { ...FILES, "app.js": "BAD\n" });
  before.begin(); before.answers("yes", "--go-on");
  assert.equal(before.task().status, "waiting");
  assert.match(before.next(), /totals are wrong/);
  assert.match(before.answers("go anyway", "--go-on"), /toscanini-dev/);

  const flow = small({}); flow.steps[2].agents[0].after = { check: "node suite.cjs" };
  const after = started(flow);
  after.begin(); after.put("app.js", "BAD\n"); after.says("dev"); after.next(); after.says("rev"); after.next(); after.says("tester"); after.next();
  assert.equal(after.task().status, "waiting", "asked only when it is about to run");
  after.answers("yes", "--go-on");
  assert.equal(after.task().flow.steps[after.task().at].id, "build");
});

test("nobody edits while a check runs, and a slow one is waited for", () => {
  const here = started(small({ after: { check: "node -e \"setTimeout(() => {}, 1500)\"" } }));
  here.begin(); here.answers("yes", "--go-on");
  here.put("app.js", "two\n"); here.says("dev"); here.next();
  assert.equal(here.task().flow.steps[here.task().at].id, "review");
  assert.ok(here.task().checks.at(-1).seconds >= 1);
});

test("a program that is not there and a folder with no tests block nothing, and the report says nothing ran", () => {
  const missing = started(small({ after: { check: "no-such-program-here" } }));
  missing.begin(); missing.answers("yes", "--go-on");
  missing.put("app.js", "x\n"); missing.says("dev"); missing.next(); missing.says("rev"); missing.next(); missing.says("tester"); missing.next();
  assert.match(missing.report(), /could not run, because a program it needs was not found/);
  const none = started(small(), { "app.js": "one\n" });
  assert.match(none.begin(), /toscanini-dev/);
  none.put("app.js", "x\n"); none.says("dev"); none.next(); none.says("rev"); none.next(); none.says("tester"); none.next();
  assert.match(none.report(), /no tests found, so nothing ran/);
  const plain = started(small({}));
  plain.begin(); plain.put("app.js", "x\n"); plain.says("dev"); plain.next(); plain.says("rev"); plain.next(); plain.says("tester"); plain.next();
  assert.match(plain.report(), /This flow has no check before or after its steps/);
});

test("the instructions before and after are in the agent's file, the step's first", () => {
  const flow = small({ before: { text: "Step first." }, after: { text: "Step last.", tests: true } });
  Object.assign(flow.steps[0].agents[0], { before: { text: "Mine first." }, after: { text: "Mine last.", check: "npm run lint" } });
  const here = started(flow), text = read(here.root, ".claude/agents/toscanini-dev.md");
  assert.match(text, /## First, before your work\n\nStep first\.\n\nMine first\.\n\n## What you do/);
  assert.match(text, /## Last, before you finish\n\nStep last\.\n\nMine last\./);
  assert.match(text, /Toscanini itself runs `npm run lint` and the project's tests/);
  assert.match(read(here.root, ".toscanini/flow.md"), /After this step: every agent in it reads an instruction, and Toscanini runs the project's tests\./);
});

test("finds the tests of a folder, or of the closest one around it", () => {
  const top = mkdtempSync(join(tmpdir(), "toscanini-tests-")), put = (path, text = "") => { mkdirSync(join(top, path, ".."), { recursive: true }); writeFileSync(join(top, path), text); };
  put("package.json", '{ "scripts": { "test": "vitest run" } }'); put("pnpm-lock.yaml"); put("web/src/a.js");
  put("api/artisan"); put("app/Package.swift"); put("new/package.json", '{ "scripts": { "test": "echo \\"Error: no test specified\\" && exit 1" } }');
  assert.deepEqual(testsIn(top), [{ command: "pnpm test", detail: "vitest run" }]);
  assert.deepEqual(testsIn(join(top, "new")), []);
  const { checks, none } = checksFor(top, [{ around: { tests: true }, from: "Build", dirs: { tests: ["web/", "api/", "app/"], check: [""] } }, { around: { tests: true, check: "npm run lint" }, from: "Dev", dirs: { tests: ["api/"], check: ["gone/", "web/"] } }]);
  assert.deepEqual(checks.map(({ dir, command }) => [dir, command]), [["", "pnpm test"], ["api", "php artisan test"], ["app", "swift test"], ["web", "npm run lint"]]);
  assert.deepEqual(none, []);
  rmSync(top, { recursive: true });
});

test("keeps only the sides that are used, and refuses a command with more than one line", () => {
  assert.deepEqual(cleanAround({ text: "  ", tests: false, check: " npm test ", other: 1 }), { check: "npm test" });
  for (const check of ["a\nb", "a\u202eb"]) assert.throws(() => cleanAround({ check }), /one line/);
  const flow = cleanFlow(small({ before: { text: "" }, after: { tests: true } }));
  assert.equal(flow.around, true); assert.ok(!("before" in flow.steps[0])); assert.deepEqual(flow.steps[0].after, { tests: true });
  assert.ok(!("around" in cleanFlow(small({}))));
  assert.equal(cleanFlow({ ...flow, steps: cleanFlow(small({})).steps }).around, true, "stays after the last one is taken away");
});

test("a version that does not know before and after does not erase them", () => {
  const drop = ({ around, before, after, ...one }) => one;
  const flow = cleanFlow(small()), body = (from) => ({ flow: { ...from, steps: from.steps.map((one) => ({ ...one, agents: one.agents.map(({ id }) => id) })), bench: [] }, agents: from.steps.flatMap((one) => one.agents) });
  const mine = body(flow), old = { flow: { ...drop(mine.flow), name: "Renamed", steps: mine.flow.steps.map(drop) }, agents: mine.agents.map(drop) };
  const kept = keepAround("flow", mine, old);
  assert.equal(kept.flow.name, "Renamed"); assert.deepEqual(kept.flow.steps[0].after, { tests: true }); assert.equal(kept.flow.around, true);
  const taken = { ...mine, flow: { ...mine.flow, steps: mine.flow.steps.map(drop) } };
  assert.deepEqual(keepAround("flow", mine, taken), taken, "a newer version that takes it away is followed");
  assert.equal(keepAround("flow", null, old), old);

  const project = cleanProject({ name: "shop", areas: [], types: null, flow: "small", base: flow, changes: { agents: { rev: { before: { text: "Mine." } } }, added: [] } });
  const stale = { ...drop(project), base: { ...drop(flow), steps: flow.steps.map((one) => ({ ...drop(one), agents: one.agents.map(drop) })) }, changes: { agents: { rev: { edits: true } }, added: [] } };
  const back = keepAround("project", project, stale);
  assert.deepEqual(back.changes.agents.rev, { edits: true, before: { text: "Mine." } });
  assert.deepEqual(back.base.steps[0].after, { tests: true });
});
