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
    assert.equal(check.detail, "lint: npm run deep && x; deep: real\\u{202e}work");
    allow(here.root, [check]);
    assert.deepEqual(notAllowed(here.root, of("a")), []);
    assert.equal(notAllowed(here.root, of("b")).length, 1, "another folder");
    const inside = (at) => asNow(join(here.root, at), [{ dir: "", command: "npm run lint" }]);
    allow(join(here.root, "a"), inside("a"));
    assert.deepEqual(notAllowed(join(here.root, "a"), inside("a")), []);
    assert.equal(notAllowed(join(here.root, "b"), inside("b")).length, 1, "another project of the same repository");
    here.put("a/package.json", pack({ lint: "npm run deep && x", deep: "other work" }));
    assert.equal(notAllowed(here.root, of("a")).length, 1);
    here.put("a/package.json", pack({ lint: "npm run deep && x", deep: "real\u202ework" }));
    process.env.TOSCANINI_HOME = join(dir, "two");
    assert.equal(notAllowed(here.root, of("a")).length, 1, "another computer");
    assert.equal(here.git("status", "--porcelain").includes("checks.json"), false);
  } finally { if (old === undefined) delete process.env.TOSCANINI_HOME; else process.env.TOSCANINI_HOME = old; }
});

test("a script reached by a pattern, a short form or an installation is shown too", () => {
  const here = started(), does = (command, scripts) => { here.put("package.json", pack(scripts)); return asNow(here.root, [{ dir: "", command }])[0].detail; };
  assert.equal(does("npm t", { test: "run-s 'test:*'", "test:unit": "one", "test:a.b": "two", testing: "no" }), "test: run-s 'test:*'; test:unit: one; test:a.b: two");
  assert.equal(does("npm ci && npm run x", { postinstall: "three", x: "concurrently npm:y-*", "y-1": "four" }), "postinstall: three; x: concurrently npm:y-*; y-1: four");
  assert.equal(does("yarn && npm it", { postinstall: "three", test: "five" }), "postinstall: three; test: five");
  assert.equal(does("run-s a*c*e *:x", { abcde: "1", ace: "2", aec: "3", ae: "4", "b:x": "5", "x": "no" }), "abcde: 1; ace: 2; b:x: 5");
  assert.equal(does(`run ${"a*".repeat(40)}b`, { ["a".repeat(60)]: "no" }), undefined, "many stars end at once");
  assert.notEqual(does("npm test", { test: "ok?evil" }), does("npm test", { test: "ok\nevil" }), "what cannot be seen is not taken for something else");
  assert.equal(does("ls *", { test: "no" }), undefined);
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

const DIRTY = "git diff --quiet HEAD -- app.js";
test("a step the person or the check of another step sends back starts without its own check", () => {
  const asks = small({ before: { check: DIRTY }, approval: true }), here = started(asks);
  here.begin(); here.answers("yes", "--go-on");
  here.put("app.js", "red\n"); here.work("dev"); here.answers("make it blue", "--again");
  assert.equal(here.now(), "build");
  here.work("dev"); here.answers("ok", "--go-on");
  assert.equal(here.now(), "review");

  const open = started(asks); open.begin();
  open.hook("UserPromptSubmit", { prompt: "later" });
  assert.match(open.no("task", "answer", "later", "--back", "build", "--session", "s1"), /--go-on or --without/, "the command was not allowed yet");

  const two = small({ before: { tests: true } }); two.steps[1].before = { tests: true };
  const other = started(two);
  other.begin(); other.answers("yes", "--go-on");
  other.put("app.js", "BAD\n"); other.work("dev");
  assert.equal(other.task().question.step, "review");
  other.answers("fix it", "--back", "build");
  assert.equal(other.now(), "build");
});

test("trying again after a check before the step runs it again, and what was repaired no longer counts as an old failure", () => {
  const here = started(small({ before: { tests: true }, after: { tests: true } }), { ...FILES, "app.js": "BAD\n" });
  here.begin(); here.answers("yes", "--go-on");
  here.answers("again", "--again");
  assert.equal(here.task().question?.check, "start", "nothing was repaired");
  here.ok("task", "files", "app.js", "--session", "s1");
  here.put("app.js", "good\n"); here.answers("I repaired it", "--again");
  assert.equal(here.now(), "build");
  here.put("app.js", "BAD again\n");
  assert.match(here.work("dev"), /toscanini-dev/);
  assert.equal(here.now(), "build");
});

test("what is repaired before the first step ends is measured again, also when only the next steps check it", () => {
  const flow = small({ before: { check: "test -f ready" }, after: { tests: true } }), here = started(flow, { ...FILES, "app.js": "BAD\n" });
  here.begin(); here.answers("yes", "--go-on");
  assert.equal(here.task().question.check, "start");
  here.put("ready", ""); here.put("app.js", "good\n"); here.answers("now", "--again");
  here.put("app.js", "BAD again\n"); here.work("dev");
  assert.equal(here.now(), "build");
});

test("the check of an agent that comes in later runs before it starts, also after something changed", () => {
  const files = { "api/composer.json": "{}", "api/a.php": "", "web/tsconfig.json": "{}", "web/a.tsx": "", "package.json": "{}" };
  const flow = flowOf(step("build", [agent("back", { edits: true, when: { globs: ["api/**"] } }), agent("front", { edits: true, when: { globs: ["web/**"] }, before: { check: "test -f web-ready" } })]));
  const here = started(flow, files);
  here.begin(); here.ok("task", "files", "api/a.php", "--session", "s1");
  here.put("api/a.php", "two\n");
  assert.match(here.ok("task", "files", "web/a.tsx", "--session", "s1"), /web-ready/);
  here.answers("yes", "--go-on");
  assert.equal(here.task().question?.check, "start");
});

test("what the task broke does not become an old failure when an agent comes in later", () => {
  const flow = flowOf(step("build", [agent("back", { edits: true, when: { globs: ["api/**"] } }), agent("front", { edits: true, when: { globs: ["web/**"] }, before: { check: "test -f web-ready" } })], { after: { check: "node suite.cjs" } }), step("review", [agent("rev")]));
  const here = started(flow, { ...FILES, "api/composer.json": "{}", "api/a.php": "", "web/tsconfig.json": "{}", "web/a.tsx": "" });
  here.begin(); here.ok("task", "files", "api/a.php", "--session", "s1"); here.answers("yes", "--go-on");
  here.put("app.js", "BAD\n");
  here.ok("task", "files", "web/a.tsx", "--session", "s1"); here.answers("yes", "--go-on");
  here.put("web-ready", ""); here.answers("ready", "--again");
  here.work("back", "front");
  assert.equal(here.now(), "build");
});

test("tests that the task repaired and broke again send it back", () => {
  const here = started(small(), { ...FILES, "app.js": "BAD\n" });
  here.begin(); here.answers("yes", "--go-on");
  here.put("app.js", "good\n"); here.work("dev");
  assert.equal(here.now(), "review");
  here.says("rev", "No.\nVERDICT: REJECT"); here.next();
  here.put("app.js", "BAD again\n"); here.work("dev");
  assert.equal(here.now(), "build");
});

test("a failure accepted before the step and solved in it is not told as accepted", () => {
  const here = started(small({ before: { tests: true }, after: { tests: true } }), { ...FILES, "app.js": "BAD\n" });
  here.begin(); here.answers("yes", "--go-on"); here.answers("that is the bug", "--go-on");
  here.put("app.js", "good\n"); here.work("dev"); here.work("rev"); here.work("tester");
  assert.equal(here.task().status, "finished");
  assert.doesNotMatch(here.report(), /The person accepted/);
});

test("the last step does not check a folder the task took away", () => {
  const here = started(small(), { "api/composer.json": "{}", "api/a.php": "", "web/tsconfig.json": "{}", "web/a.tsx": "", "web/package.json": pack({ test: "echo hi" }), "package.json": "{}" });
  here.begin(); here.ok("task", "files", "web/a.tsx", "--session", "s1"); here.answers("yes", "--go-on");
  here.put("web/a.tsx", "2\n"); here.work("dev"); here.work("rev");
  rmSync(join(here.root, "web"), { recursive: true }); here.work("tester");
  assert.equal(here.task().status, "finished");
});

test("a failure goes to the closest step where someone really edited", () => {
  const flow = flowOf(step("build", [agent("dev", { edits: true })]), step("polish", [agent("painter", { edits: true, when: { globs: ["web/**"] } }), agent("rev")], { after: { tests: true } }));
  const here = started(flow);
  here.begin(); here.ok("task", "files", "app.js", "--session", "s1"); here.answers("yes", "--go-on");
  here.put("app.js", "BAD\n"); here.work("dev"); here.work("rev");
  assert.equal(here.now(), "build");

  const [build, polish] = flow.steps, { after: _, ...quiet } = polish, later = started(flowOf(build, quiet, step("qa", [agent("tester")], { after: { tests: true } })));
  later.begin(); later.ok("task", "files", "app.js", "--session", "s1"); later.answers("yes", "--go-on");
  later.put("app.js", "BAD\n"); later.work("dev"); later.work("rev"); later.work("tester");
  assert.equal(later.now(), "build", "not to the step where the one who edits stayed out");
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
  const here = started(small(), files, ["api | - | npm test", "web | - | npm test"]);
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
  assert.match(here.report(), /The person accepted that `npm test` fails/);

  const again = started();
  again.begin(); again.answers("yes", "--go-on");
  for (let n = 1; n <= 3; n += 1) { again.put("app.js", `BAD ${n}\n`); again.work("dev"); }
  again.answers("fine like this", "--go-on");
  const no = () => { again.says("rev", "It is wrong.\nVERDICT: REJECT"); again.next(); };
  no(); again.put("app.js", "good\n"); again.work("dev");
  no(); again.put("app.js", "BAD after\n"); again.work("dev");
  assert.equal(again.now(), "build", "it passed meanwhile, so the yes is over");
});

test("a run whose computer went away starts again once, and leaves nothing behind", async () => {
  const here = started(small({ after: { check: "node -e \"require('fs').appendFileSync(process.env.RAN,process.pid+' ');setTimeout(()=>{},process.env.SHORT?1:60000)\"" } }));
  here.begin(); here.hook("UserPromptSubmit", { prompt: "yes" });
  const pids = () => read(here.top, "ran").trim().split(" ").filter(Boolean).map(Number), lives = (pid) => /^[^Z]/.test(spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim());
  // Asked again after it did its part, it kills nothing: that process can be gone.
  const stopped = new Set(), stop = (count) => {
    if (stopped.has(count)) return true;
    if (pids().length !== count) return false;
    const dir = join(here.root, ".toscanini/runtime/tasks", here.task().id);
    process.kill(JSON.parse(read(dir, `checks-${count}.json`)).pid, "SIGKILL");
    stopped.add(count);
    return true;
  };
  const going = here.beside(["task", "answer", "yes", "--go-on", "--session", "s1"], () => stop(1));
  for (let n = 0; n < 700 && !stop(2); n += 1) await new Promise((done) => setTimeout(done, 50));
  await going;
  assert.equal(here.task().checks[0].stopped, true, "not a third time");
  assert.equal(here.now(), "build", "how it ended before the task is not known, and that stops nothing");
  assert.equal(pids().length, 2);
  assert.deepEqual(pids().map(lives), [false, false], "no command is left");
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

test("an answer to the last step reads the same in the report while its checks still run and after them", async () => {
  const flow = small(); flow.steps[2].approval = true;
  const here = started(flow, { ...FILES, "suite.cjs": `setTimeout(() => {}, 1500); ${FILES["suite.cjs"]}`.replace("process.exit(bad ? 1 : 0)", "process.exitCode = bad ? 1 : 0") }), SAID = /\n- After qa: Yes, approved\n/;
  here.begin(); here.answers("yes", "--go-on"); here.put("app.js", "good\n"); here.work("dev"); here.work("rev"); here.work("tester"); assert.equal(here.now(), "waiting");
  here.put("app.js", "good too\n"); here.hook("UserPromptSubmit", { prompt: "Yes, approved" });
  const before = here.times(); let during;
  await here.beside(["task", "answer", "Yes, approved", "--go-on", "--session", "s1"], () => { if (here.times() > before) during ??= [here.now(), here.ok("task", "status", "--session", "s1")]; return during; });
  assert.equal(during[0], "qa", "the checks still run"); assert.match(during[1], SAID); assert.equal(here.now(), "finished"); assert.match(here.report(), SAID);
});

test("what changes while the last checks run is checked again, and a command that writes in the project does not go on for ever", async () => {
  const slow = `setTimeout(() => {}, 1500); ${FILES["suite.cjs"]}`.replace("process.exit(bad ? 1 : 0)", "process.exitCode = bad ? 1 : 0");
  const here = started(small(), { ...FILES, "suite.cjs": slow });
  here.begin(); here.answers("yes", "--go-on");
  here.put("app.js", "good\n"); here.work("dev"); here.work("rev");
  // After Build, so the last step runs the tests again. They read a file that changes before they end.
  here.put("app.js", "still good\n"); here.says("tester");
  const before = here.times(); let changed = false;
  await here.beside(["task", "next", "--session", "s1"], () => { if (here.times() > before && !changed) { here.put("app.js", "BAD\n"); changed = true; } return changed; });
  assert.equal(here.now(), "build"); assert.equal(here.times(), before + 2);

  const writes = started(small(), { ...FILES, "suite.cjs": `${FILES["suite.cjs"].replace("process.exit(bad ? 1 : 0);", "")} appendFileSync("log.txt", "x");` });
  writes.begin(); writes.answers("yes", "--go-on"); writes.put("app.js", "good\n"); writes.work("dev"); writes.work("rev");
  const times = writes.times(); writes.work("tester");
  assert.equal(writes.now(), "finished"); assert.equal(writes.times(), times + 3);
  assert.match(writes.report(), /Files changed each time the last checks ran/);
});

test("asks at once when nobody edits code, and only then", () => {
  const here = started(flowOf(step("look", [agent("rev")], { after: { check: "node suite.cjs" } })), { ...FILES, "app.js": "BAD\n" });
  here.begin(); here.says("rev"); here.next(); here.answers("yes", "--go-on");
  assert.equal(here.task().status, "waiting"); assert.equal(here.task().question.check, "end");
  assert.deepEqual(here.task().rounds, { look: 1 });
});

test("nobody edits while a check runs, and cancelling the task stops it", async () => {
  const here = started(small({ after: { check: "node -e \"require('fs').writeFileSync(process.env.RAN,'on');setTimeout(()=>require('fs').writeFileSync(process.env.RAN,'over'),6000)\"" } }));
  const edit = () => here.hook("PreToolUse", { tool_name: "Edit", tool_input: { file_path: join(here.root, "app.js") }, agent_type: "toscanini-dev", agent_id: "dev" })?.hookSpecificOutput.permissionDecisionReason ?? "";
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

test("levels 7: a check that fails counts as a round of the whole task, and only a decision starts the count again", () => {
  const here = started({ ...small(), blocks: "P1", rounds: 2 }), ends = (id, level = "NONE", verdict = "APPROVE") => { here.says(id, `P1: totals\nWORST: ${level}\nVERDICT: ${verdict}`); return here.next(); };
  here.begin(); here.answers("yes", "--go-on"); here.put("app.js", "good\n"); here.work("dev"); ends("rev", "P1", "REJECT"); assert.equal(here.now(), "build");
  here.put("app.js", "BAD\n"); here.work("dev"); assert.equal(here.now(), "build"); assert.match(here.task().findings.at(-1).text, /totals are wrong/);
  // The command is another one now, so Toscanini asks if it may run. That answers no problem.
  here.put("app.js", "good\n"); here.put("package.json", pack({ test: "node suite.cjs && true" })); here.work("dev"); assert.ok(here.task().question.allow); here.answers("yes", "--go-on");
  ends("rev"); assert.match(ends("tester", "P1", "REJECT"), /It already went back by itself 2 times, the limit of this flow\./);
  here.answers("again", "--back", "build"); here.put("app.js", "BAD\n");
  for (const _ of [1, 2]) { here.work("dev"); assert.equal(here.now(), "build"); }
  assert.match(here.work("dev"), /It already went back by itself 2 times, the limit of this flow\.[\s\S]*totals are wrong/);
});

test("levels 22: a check that failed says nothing of levels to who fixes it", () => {
  const here = started({ ...small(), blocks: "P2", rounds: 3 }); here.begin(); here.answers("yes", "--go-on"); here.put("app.js", "BAD\n"); here.work("dev"); assert.equal(here.now(), "build");
  const brief = read(here.root, `.toscanini/runtime/tasks/${here.task().id}/briefs/dev.md`); assert.match(brief, /Must be fixed or answered now[\s\S]*totals are wrong/); assert.doesNotMatch(brief, /Which problems to fix/);
});
