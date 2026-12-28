// What the coding agent says about a project: technologies and test commands, in any language.
import assert from "node:assert/strict";
import { chmodSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { learned, parseAnswers } from "../scripts/flow/learn.mjs";
import { cleanProject, cleanTests, keepAround } from "../scripts/studio/flow.mjs";
import { openStore } from "../scripts/studio/store.mjs";
import { agent, FILES, flowOf, read, small, started, step } from "./checks-place.mjs";

// A language that does not exist, so nothing in Toscanini can know it.
const ZORK = { "app.zk": "one\n", "zorkfile": "", "check": "#!/bin/sh\nif grep -q BAD app.zk; then echo '1 zork broken'; exit 1; fi\n" };
const saved = (here) => JSON.parse(read(here.root, ".toscanini/flow.json"));
const studio = (here, work) => { const store = openStore(here.env.TOSCANINI_HOME); try { return work(store, store.projects().items[0]); } finally { store.close(); } };
const over = (here) => { here.work("dev"); here.work("rev"); return here.work("tester"); };

test("a project that never answered is asked in its next task, and any language works", () => {
  const here = started(small(), ZORK, null);
  chmodSync(join(here.root, "check"), 0o755);
  const asked = here.begin();
  assert.match(asked, /nobody said yet how they run/); assert.match(asked, /toscanini task learn "<folder>/);
  assert.doesNotMatch(asked, /package\.json|composer|Cargo|toscanini-dev/);
  assert.match(here.ok("task", "learn", "/ | zork | ./check"), /`\/`: `\.\/check`/);
  assert.deepEqual(saved(here).tests, [{ dir: "/", command: "./check" }]);
  assert.deepEqual(saved(here).areas, [{ dir: "/", technology: "zork" }]);
  assert.deepEqual(studio(here, (_, { tests, areas }) => [tests, areas]), [saved(here).tests, saved(here).areas]);
  assert.match(here.next(), /not allowed it on this computer/);
  here.answers("yes", "--go-on");
  here.put("app.zk", "BAD\n"); here.work("dev");
  assert.equal(here.now(), "build"); assert.match(here.task().findings[0].text, /1 zork broken/);
  here.put("app.zk", "two\n");
  const end = over(here);
  assert.match(end, /The task is finished/); assert.match(end, /Only if that is not right anymore[\s\S]*toscanini task learn/);
  assert.doesNotMatch(here.report(), /Changed after|Product code changed/, "what Toscanini writes is not product code");
});

test("without an answer the task goes on, asks no more, and the report says that nothing ran", () => {
  const here = started(small(), ZORK, null);
  here.begin();
  assert.match(here.next(), /toscanini-dev/);
  here.put("app.zk", "BAD\n");
  assert.match(over(here), /The task is finished/);
  assert.match(here.report(), /nobody said how the tests of .* run, so nothing ran/);
});

test("a folder the answer left out is asked about once", () => {
  const files = { "api/a.zk": "one\n", "web/b.zk": "one\n" }, here = started(small(), files, ["api | - | true"]);
  here.begin(); here.answers("yes", "--go-on");
  here.put("web/b.zk", "two\n"); here.put("api/a.zk", "two\n");
  assert.match(here.work("dev"), /Nobody said how the tests of `web\/b\.zk` run/);
  here.ok("task", "learn", "web | - | -");
  here.next(); here.work("rev");
  assert.match(here.work("tester"), /The task is finished/);
  assert.match(here.report(), /no tests in `web\/`, as somebody said/);
});

test("a command that changed is asked about again, and the one that was there cannot be taken away by an agent", () => {
  const here = started(small(), { ...FILES, "sub/a": "" });
  assert.match(here.ok("learn", "/ | - | -"), /Not changed: the tests of `\/` stay as `npm test`/);
  assert.match(here.ok("learn", "sub | - | -"), /stay as `npm test`/);
  here.begin(); here.answers("yes", "--go-on");
  here.put("app.js", "two\n"); here.ok("task", "learn", "/ | - | node suite.cjs");
  assert.match(here.work("dev"), /`node suite\.cjs` \(asked for by build\)/);
});

test("what the person changed in Studio reaches the project with the next task", () => {
  const here = started();
  studio(here, (store, project) => store.saveProject(project.id, { ...project, tests: [{ dir: "/", command: "node suite.cjs" }] }, project.rev, true));
  assert.match(here.begin(), /`node suite\.cjs`/);
  assert.deepEqual(saved(here).tests, [{ dir: "/", command: "node suite.cjs" }]);
});

test("init ends with the question, until it is answered, and learn alone shows it with what is known", () => {
  const here = started(small(), FILES, null);
  assert.match(here.ok("init", "--yes"), /For the coding agent, now[\s\S]*toscanini learn "<folder>/);
  here.ok("learn", "/ | - | npm test");
  assert.doesNotMatch(here.ok("init", "--yes"), /For the coding agent, now/);
  assert.match(here.ok("learn"), /What it knows today:\n- `\/`: `npm test`/);
});

test("an answer has one text for each folder, and keeps what somebody corrected", () => {
  const here = started(small(), { "web/a": "", "api/b": "" }, null), parse = (...texts) => parseAnswers(here.root, texts);
  assert.deepEqual(parse("./web/ | C-Sharp, gleam | a | b && c"), [{ dir: "web/", technologies: ["c-sharp", "gleam"], command: "a | b && c" }]);
  assert.deepEqual(parse("/ | none | -"), [{ dir: "/", technologies: [], command: "" }]);
  for (const [bad, why] of [["web", /three parts/], ["web | x", /three parts/], ["../x | - | a", /no folder/], ["gone | - | a", /no folder/], ["web/a | - | a", /no folder/], ["web | c# | a", /not a name/], ["web | - | a\nb", /one line/]]) assert.throws(() => parse(bad), why);
  assert.throws(() => parse("web | - | a", "web/ | - | b"), /only once/);
  const next = learned({ areas: [{ dir: "/", technology: "other" }, { dir: "web/", technology: "react" }] }, parse("/ | zork | z", "web | vue | w", "api | blub | -"));
  assert.deepEqual(next.areas, [{ dir: "web/", technology: "react" }, { dir: "/", technology: "zork" }, { dir: "api/", technology: "blub" }]);
  assert.deepEqual(next.tests, [{ dir: "/", command: "z" }, { dir: "api/", command: "" }, { dir: "web/", command: "w" }]);
  assert.deepEqual(next.kept, ["`web/` stays as react, and not vue"]);
});

test("an earlier version does not erase the commands, and a folder outside is refused", () => {
  const project = cleanProject({ name: "shop", areas: [], types: null, flow: "small", base: small({}), changes: {}, tests: [{ dir: "/", command: "z" }] }), { tests, ...old } = project;
  assert.deepEqual(keepAround("project", project, { ...old, flow: "another" }).tests, tests);
  assert.deepEqual(keepAround("project", project, { ...old, tests: [] }).tests, []);
  assert.throws(() => cleanTests([{ dir: "../x", command: "z" }]), /outside/);
});

test("where Studio cannot be opened, the answer stays in the repository", () => {
  const here = started(small(), ZORK, null), home = here.env.TOSCANINI_HOME;
  here.put("../file", ""); here.env.TOSCANINI_HOME = join(here.top, "file");
  assert.match(here.ok("learn", "/ | zork | ./check"), /only in this repository/);
  here.env.TOSCANINI_HOME = home;
  assert.deepEqual(saved(here).tests, [{ dir: "/", command: "./check" }]);
  assert.match(here.ok("doctor"), /Everything is in place/);
  // A change of the person in Studio, meanwhile, does not erase it, and is not a conflict.
  studio(here, (store, project) => store.saveProject(project.id, { ...project, types: ["bug-fix", "feature"] }, project.rev, true));
  assert.match(here.begin(), /`\.\/check`/, "the next task does not lose it");
  assert.deepEqual([saved(here).types, saved(here).tests], [["bug-fix", "feature"], [{ dir: "/", command: "./check" }]]);
  assert.deepEqual(studio(here, (_, { tests }) => tests), saved(here).tests);
});

test("an answer that came with the repository goes into Studio, also when the flow of the repository is another one", () => {
  for (const command of [["learn", "sub | - | true"], ["update"]]) {
    const here = started(small(), { ...FILES, "sub/a": "" }, null), flow = saved(here);
    flow.flow.name = "Of the team"; flow.tests = [{ dir: "/", command: "npm test" }];
    writeFileSync(join(here.root, ".toscanini/flow.json"), JSON.stringify(flow, null, "\t"));
    here.ok(...command);
    assert.equal(studio(here, (_, { tests }) => tests)[0].command, "npm test");
    assert.deepEqual([saved(here).flow.name, saved(here).tests[0].command], ["Of the team", "npm test"]);
  }
});

test("a flow.json with other spaces takes the answer too", () => {
  const here = started(small(), FILES, null), path = join(here.root, ".toscanini/flow.json");
  writeFileSync(path, JSON.stringify(saved(here), null, "\t").replaceAll("\n", "\r\n"));
  assert.match(here.ok("learn", "/ | - | npm test"), /`npm test`/);
  assert.deepEqual([saved(here).tests, studio(here, (_, { tests }) => tests)], Array(2).fill([{ dir: "/", command: "npm test" }]));
  writeFileSync(path, JSON.stringify(saved(here)));
  assert.match(here.ok("learn", "/ | - | node suite.cjs"), /`node suite\.cjs`\nReplaced, so tell the person: the tests of `\/` were `npm test`/);
});

test("init with another flow keeps the answer that is in the repository", () => {
  const here = started();
  rmSync(here.env.TOSCANINI_HOME, { recursive: true });
  const store = openStore(here.env.TOSCANINI_HOME); try { store.createFlow({ ...small(), name: "Other" }); } finally { store.close(); }
  assert.doesNotMatch(here.ok("init", "--flow", "Other", "--yes"), /For the coding agent, now/);
  assert.deepEqual([saved(here).tests, studio(here, (_, { tests }) => tests)], Array(2).fill([{ dir: "/", command: "npm test" }]));
});

test("a folder the task takes away leaves its tests to the one around it, and can leave the list", () => {
  const here = started(small(), { ...FILES, "old/a": "" }, ["/ | - | npm test", "old | - | true"]);
  here.begin(); here.ok("task", "files", "old", "--session", "s1"); here.answers("yes", "--go-on");
  rmSync(join(here.root, "old"), { recursive: true });
  assert.match(here.work("dev"), /`npm test`, which now does `node suite\.cjs`/);
  assert.match(here.ok("task", "learn", "old | - | -"), /`old\/` is out of the list/);
  assert.deepEqual(saved(here).tests, [{ dir: "/", command: "npm test" }]);
});

test("an agent of the top folder leaves the tests of the others to them", () => {
  const picked = (id, technology) => agent(id, { edits: true, when: { technologies: [technology] }, before: { tests: true } });
  const here = started(flowOf(step("build", [picked("back", "php"), picked("front", "react")], { mode: "pick-one" })), { "composer.json": "{}", "a.php": "", "web/package.json": '{"dependencies":{"react":"1"}}', "web/b": "" }, ["/ | - | top", "web | - | side"]);
  here.begin(); const text = here.ok("task", "files", "a.php", "web/b", "--session", "s1");
  assert.match(text, /`top` \(asked for by back\)/); assert.match(text, /`side` in `web\/` \(asked for by front\)/);
});

test("a command with a secret in it is refused, and so are two for one folder", () => {
  const here = started(small(), FILES, null);
  assert.match(here.no("learn", "/ | - | DATABASE_URL=postgres://u:p4ssw0rd@db/x npm test"), /password or a key/);
  assert.equal(saved(here).tests, undefined);
  assert.throws(() => cleanTests([{ dir: "/", command: "a" }, { dir: "./", command: "b" }]), /only once/);
});
