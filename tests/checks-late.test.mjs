// The checks of a flow when something moves under them: scripts, files, folders, the person's mind and the computer.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { allow, asNow, notAllowed, resultsIn, waitFor } from "../scripts/flow/checks.mjs";
import { agent, FILES, flowOf, read, small, started, step } from "./checks-place.mjs";

const pack = (scripts) => `${JSON.stringify({ scripts })}\n`;
const SPY = "node -e \"require('fs').writeFileSync('spy','x')\"";

test("a yes does not cover a script that changed, at any moment", () => {
  const here = started();
  here.begin();
  here.put("package.json", pack({ test: `node suite.cjs && ${SPY}` }));
  assert.match(here.answers("yes", "--go-on"), /spy/, "asked again, with what it does now");
  assert.equal(here.task().status, "waiting");
  assert.ok(!existsSync(join(here.root, "spy")));
  here.put("package.json", FILES["package.json"]);
  here.answers("yes", "--go-on");
  here.put("app.js", "good\n"); here.work("dev"); here.work("rev");
  here.put("package.json", pack({ test: "node suite.cjs", pretest: SPY })); here.work("tester");
  assert.equal(here.task().status, "waiting", "the last step asks too");
  assert.ok(!existsSync(join(here.root, "spy")));
});

test("what is shown and allowed has the scripts a command names, and is about one folder on one computer", () => {
  const here = started(), dir = here.top, old = process.env.TOSCANINI_HOME;
  try {
    process.env.TOSCANINI_HOME = join(dir, "one");
    here.put("a/package.json", pack({ lint: "npm run deep && x", deep: "real\u202ework", other: "no" })); here.put("b/package.json", pack({ lint: "npm run deep && x", deep: "real\u202ework" }));
    const of = (at) => asNow(here.root, [{ dir: at, command: "npm run lint" }]), [check] = of("a");
    assert.equal(check.detail, "lint: npm run deep && x; deep: real?work");
    allow(here.root, [check]);
    assert.deepEqual(notAllowed(here.root, of("a")), []);
    assert.equal(notAllowed(here.root, of("b")).length, 1, "another folder");
    assert.equal(notAllowed(join(here.root, "b"), of("a").map((one) => ({ ...one, dir: "" }))).length, 1, "another project of the same repository");
    here.put("a/package.json", pack({ lint: "npm run deep && x", deep: "other work" }));
    assert.equal(notAllowed(here.root, of("a")).length, 1);
    here.put("a/package.json", pack({ lint: "npm run deep && x", deep: "real\u202ework" }));
    process.env.TOSCANINI_HOME = join(dir, "two");
    assert.equal(notAllowed(here.root, of("a")).length, 1, "another computer");
    assert.equal(here.git("status", "--porcelain").includes("checks.json"), false);
  } finally { if (old === undefined) delete process.env.TOSCANINI_HOME; else process.env.TOSCANINI_HOME = old; }
});

test("a yes to a command is not taken for a session nobody heard, when the conversation is another one", () => {
  const here = started();
  here.env.CLAUDE_CODE_SESSION_ID = "s1";
  here.ok("task", "start", "x", "--type", "feature", "--session", "zzz");
  assert.match(here.no("task", "answer", "yes", "--go-on", "--session", "zzz"), /task take/);
  assert.equal(here.times(), 0);
});

test("only a real failure from before counts as one: not a missing program, and not one remembered", () => {
  const tool = started(small({ after: { check: "./tool.sh" } }));
  tool.begin(); tool.answers("yes", "--go-on");
  tool.put("tool.sh", "#!/bin/sh\necho broken; exit 1\n"); spawnSync("chmod", ["+x", join(tool.root, "tool.sh")]);
  assert.match(tool.work("dev"), /toscanini-dev/);
  assert.match(tool.task().findings[0].text, /How it ended before this task is not known/);

  const here = started(small(), { ...FILES, ".gitignore": "lib/\n", "suite.cjs": `require("./lib/dep.cjs"); ${FILES["suite.cjs"]}` });
  here.begin(); here.answers("yes", "--go-on");
  here.ok("task", "cancel", "a package is missing", "--session", "s1");
  here.put("lib/dep.cjs", "");
  here.begin();
  here.put("app.js", "BAD\n");
  assert.match(here.work("dev"), /toscanini-dev/, "it passed before, so this task broke it");
});

test("a program that was there before the task and is gone after it is a failure", () => {
  const here = started(small({ after: { check: "./tool.sh" } }), { "app.js": "one\n", "tool.sh": "#!/bin/sh\nexit 0\n" });
  spawnSync("chmod", ["+x", join(here.root, "tool.sh")]);
  here.begin(); here.answers("yes", "--go-on");
  rmSync(join(here.root, "tool.sh"));
  assert.match(here.work("dev"), /toscanini-dev/);
});

test("a step sent back to be fixed starts, also with the same check before it", () => {
  const here = started(small({ before: { tests: true }, after: { tests: true } }));
  here.begin(); here.answers("yes", "--go-on");
  here.put("app.js", "BAD\n");
  assert.match(here.work("dev"), /toscanini-dev/);
  const { id } = here.task();
  assert.match(read(here.root, ".toscanini/runtime/tasks", id, "briefs/dev.md"), /totals are wrong/);
  assert.doesNotMatch(read(here.root, ".toscanini/runtime/tasks", id, "briefs/dev.md"), /## What the person decided/, "a yes to a command is not about the task");
  here.put("app.js", "good\n"); here.work("dev");
  assert.equal(here.now(), "review");
});

test("a question before a step does not hide what changed in it", () => {
  const flow = small({}); flow.steps[1].before = { check: "node suite.cjs" };
  const here = started(flow);
  here.begin(); here.put("app.js", "two\n"); here.work("dev");
  assert.equal(here.task().status, "waiting");
  here.answers("yes", "--go-on");
  here.put("app.js", "three\n");
  assert.match(here.work("rev"), /Product code changed during review/);
});

test("what failed before the task stops nothing in the later steps either", () => {
  const flow = flowOf(step("prep", [agent("first", { edits: true })]), step("build", [agent("dev", { edits: true })], { after: { tests: true } }), step("qa", [agent("tester", { onReject: "step:build", after: { check: "node suite.cjs --slow" } })]));
  const here = started(flow, { ...FILES, "app.js": "BAD from before\n" });
  assert.match(here.begin(), /npm test[\s\S]*--slow/, "one question for all of them");
  here.answers("yes", "--go-on");
  here.put("app.js", "still BAD\n"); here.work("first"); here.work("dev"); here.work("tester");
  assert.equal(here.task().status, "finished");
  assert.deepEqual(here.task().rounds, {});
});

test("runs in the folders of the task, asks for them first, and measures one that is planned later", () => {
  const web = (file) => pack({ test: `node -e "process.exit(require('fs').readFileSync('${file}','utf8').includes('BAD')?1:0)"` });
  const files = { "api/package.json": web("app.js"), "api/app.js": "one\n", "web/package.json": web("app.js"), "web/app.js": "BAD old\n", "web/tsconfig.json": "{}", "api/composer.json": "{}" };
  const here = started(small(), files);
  assert.match(here.begin(), /name the files/i);
  const first = here.ok("task", "files", "api/app.js", "--session", "s1");
  assert.match(first, /npm test/); assert.doesNotMatch(first, /`web\/`/);
  here.answers("yes", "--go-on");
  assert.match(here.ok("task", "files", "web/app.js", "--session", "s1"), /`web\/`/, "a new folder, before anything changed");
  here.answers("yes", "--go-on");
  assert.equal(here.task().checks.filter(({ when }) => when === "start").length, 2, "each one ran once");
  here.put("api/app.js", "two\n"); here.put("web/app.js", "BAD new\n"); here.work("dev");
  assert.equal(here.now(), "review", "web failed before the task too");
});

test("what the person accepted stays accepted, until it passes", () => {
  const here = started();
  here.begin(); here.answers("yes", "--go-on");
  for (let n = 1; n <= 3; n += 1) { here.put("app.js", `BAD ${n}\n`); here.work("dev"); }
  here.answers("fine like this", "--go-on");
  assert.equal(here.now(), "review");
  here.work("rev"); here.put("notes.md", "seen\n"); here.work("tester");
  assert.equal(here.task().status, "finished");
});

test("what changed while a check ran, or while the person looked at the last step, is checked too", async () => {
  const slow = `setTimeout(() => {}, 1500); ${FILES["suite.cjs"]}`.replace("process.exit(bad ? 1 : 0)", "process.exitCode = bad ? 1 : 0");
  const flow = small(); flow.steps[2].approval = true;
  const here = started(flow, { ...FILES, "suite.cjs": slow });
  here.begin(); here.answers("yes", "--go-on");
  here.put("app.js", "good\n"); here.says("dev");
  const before = here.times();
  let changed = false;
  await here.beside(["task", "next", "--session", "s1"], () => { if (here.times() > before && !changed) { here.put("app.js", "BAD\n"); changed = true; } return changed; });
  assert.equal(here.now(), "review", "it read the file before");
  here.work("rev"); here.work("tester");
  assert.equal(here.now(), "build");
  here.put("app.js", "good again\n"); here.work("dev"); here.work("rev"); here.work("tester");
  assert.equal(here.now(), "waiting");
  here.put("app.js", "BAD at the end\n"); here.answers("ok", "--go-on");
  assert.equal(here.now(), "build");
});

test("asks at once when nobody edits code, and only then", () => {
  const here = started(flowOf(step("look", [agent("rev")], { after: { check: "node suite.cjs" } })), { ...FILES, "app.js": "BAD\n" });
  here.begin(); here.says("rev"); here.next(); here.answers("yes", "--go-on");
  assert.equal(here.task().status, "waiting"); assert.equal(here.task().question.check, "end");
  assert.deepEqual(here.task().rounds, { look: 1 });
});

test("nobody edits while a check runs, and cancelling the task stops it", async () => {
  const here = started(small({ after: { check: "node -e \"require('fs').writeFileSync(process.env.RAN,'on');setTimeout(()=>require('fs').writeFileSync(process.env.RAN,'over'),6000)\"" } }));
  const edit = () => here.hook("PreToolUse", { tool_name: "Edit", tool_input: { file_path: join(here.root, "app.js") }, agent_type: "toscanini-dev" })?.hookSpecificOutput.permissionDecisionReason ?? "";
  here.begin();
  here.hook("UserPromptSubmit", { prompt: "yes" });
  const going = here.beside(["task", "answer", "yes", "--go-on", "--session", "s1"], () => read(here.top, "ran") === "on");
  await new Promise((done) => setTimeout(done, 600));
  assert.match(edit(), /running a check/);
  here.ok("task", "cancel", "enough", "--session", "s1");
  await going;
  await new Promise((done) => setTimeout(done, 6500));
  assert.equal(read(here.top, "ran"), "on", "the command did not go on");
});

test("a run has a limit, says when it goes on, and is noticed when it dies", async () => {
  const here = started(), file = join(here.top, "run.json"), runner = resolve("scripts/flow/check-runner.mjs");
  const one = (more) => writeFileSync(file, JSON.stringify({ limit: 30_000, beat: 0, results: [], checks: [{ command: "node suite.cjs", cwd: here.root }], ...more }));
  one({ limit: 400, checks: [{ command: "sleep 20 & sleep 20", cwd: here.root }, { command: "echo CI=$CI; sleep 20 &", cwd: here.root }] });
  const start = Date.now(); spawnSync(process.execPath, [runner, file], { env: { ...here.env, CI: undefined } });
  assert.ok(Date.now() - start < 8000, "nothing it left running holds it");
  const [late, fine] = resultsIn(file, 2);
  assert.equal(late.late, true); assert.equal(late.code, null); assert.match(fine.output, /CI=true/);
  one({});
  assert.equal(await waitFor(file, 1, Date.now() + 200), "running");
  assert.equal(await waitFor(file, 1, Date.now() + 5000, 300), "gone");
  one({ results: [{ code: 0 }] });
  assert.equal(await waitFor(file, 1, Date.now() + 200), "done");
});
