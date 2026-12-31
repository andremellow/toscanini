// What comes before and after agents and steps: the instructions they read, and what Toscanini itself runs.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checksFor } from "../scripts/flow/checks.mjs";
import { cleanAround, cleanFlow, cleanProject, keepAround, markOfFlow } from "../scripts/studio/flow.mjs";
import { FILES, read, small, started } from "./checks-place.mjs";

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
  here.says("rev"); here.next(); here.says("tester");
  assert.match(here.next(), /A check failed in this task[\s\S]*toscanini task learn --task/, "what failed can become a lesson");
  assert.match(here.ok("task", "learn", "--task", here.task().id), /## A check failed, in build: the task went back to build[\s\S]*1 failing: totals are wrong/);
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
  assert.equal(here.times(), 1, "and what passed with these files does not run again");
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
  after.begin(); after.answers("yes", "--go-on"); after.put("app.js", "BAD\n"); after.says("dev"); after.next(); after.says("rev"); after.next(); after.says("tester"); after.next();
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
  const none = started(small(), { "app.js": "one\n" }, ["/ | - | -"]);
  assert.match(none.begin(), /toscanini-dev/);
  none.put("app.js", "x\n"); none.says("dev"); none.next(); none.says("rev"); none.next(); none.says("tester"); none.next();
  assert.match(none.report(), /no tests in this project, as somebody said, so nothing ran/);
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

test("runs the tests of a folder as somebody said, or of the closest one around it, in any language", () => {
  const top = mkdtempSync(join(tmpdir(), "toscanini-tests-")); for (const dir of ["web", "api", "docs"]) mkdirSync(join(top, dir));
  const tests = [{ dir: "/", command: "zork check" }, { dir: "api/", command: "blub test | cat" }, { dir: "docs", command: "" }, { dir: "gone", command: "x" }];
  const run = (paths, known = tests) => checksFor(top, [{ around: { tests: true }, from: "Build", dirs: { tests: paths, check: [""] } }], known);
  const of = (...paths) => run(paths).checks.map(({ dir, command }) => [dir, command]);
  assert.deepEqual(of("web/src/a.zk", "api/x"), [["", "zork check"], ["api", "blub test | cat"]]);
  assert.deepEqual(of("api"), [["api", "blub test | cat"]]); assert.deepEqual(of("apis/a"), [["", "zork check"]]);
  assert.deepEqual(of("gone/a"), [["", "zork check"]], "a folder that is not there says nothing"); assert.deepEqual(run(["docs/a.md"]).none, [{ dir: "docs", from: "Build" }]);
  assert.deepEqual(of("."), [["", "zork check"], ["api", "blub test | cat"]], "the whole project");
  assert.deepEqual(run(["web/a", "api/b"], tests.slice(1)).none, [{ dir: "", from: "Build", unknown: ["web/a"] }]);
  assert.deepEqual(checksFor(top, [{ around: { tests: true, check: "lint" }, from: "Dev", dirs: { tests: ["api"], check: ["gone/", "web/"] } }], tests).checks.map(({ dir, command }) => [dir, command]), [["api", "blub test | cat"], ["web", "lint"]]);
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

test("a version that does not know what sends a task back does not erase it, in a flow or in any place of a project", () => {
  const plain = cleanFlow(small({})), flow = cleanFlow({ ...small({}), blocks: "P1", rounds: 0 }), body = (from) => ({ flow: from, agents: [] });
  assert.deepEqual([flow.blocks, flow.rounds], ["P1", 0]); assert.equal(new Set([plain, flow, { ...flow, rounds: 5 }, { ...flow, blocks: "P2" }].map(markOfFlow)).size, 4, "with another choice it is another flow");
  const kept = keepAround("flow", body(flow), body({ ...plain, name: "Renamed" })).flow; assert.deepEqual([kept.name, kept.blocks, kept.rounds], ["Renamed", "P1", 0]);
  const chosen = body({ ...flow, blocks: "P3", rounds: 9 }), never = body({ ...plain, name: "Renamed" });
  assert.equal(keepAround("flow", body(flow), chosen), chosen); assert.equal(keepAround("flow", body(plain), never), never, "a flow that never had it gets nothing");
  const changes = { agents: {}, added: [] }, project = (one, more = {}) => ({ name: "shop", areas: [], types: null, flow: "small", base: one, changes, others: [{ types: ["bug-fix"], flow: "bugs", base: one, changes }], ...more });
  const said = (value) => [value, ...value.others].map(({ base }) => [base.blocks, base.rounds]);
  assert.deepEqual(said(keepAround("project", project(flow), project(plain))), [["P1", 0], ["P1", 0]]);
  // The flow of a type becomes the main one, and the main one a flow that was not here.
  assert.deepEqual(said(keepAround("project", project(flow), project(plain, { flow: "bugs", others: [{ types: ["bug-fix"], flow: "new", base: plain, changes }] }))), [["P1", 0], [undefined, undefined]]);
  const same = project(plain); assert.equal(keepAround("project", project(plain), same), same);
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
  const other = { ...project, flow: "another", base: { ...cleanFlow(small({})) }, changes: { agents: {}, added: [] } };
  assert.equal(keepAround("project", project, other), other, "another flow has its own");
  const stale = { ...drop(project), base: { ...drop(flow), steps: flow.steps.map((one) => ({ ...drop(one), agents: one.agents.map(drop) })) }, changes: { agents: { rev: { edits: true } }, added: [] } };
  const back = keepAround("project", project, stale);
  assert.deepEqual(back.changes.agents.rev, { edits: true, before: { text: "Mine." } });
  assert.deepEqual(back.base.steps[0].after, { tests: true });
});
