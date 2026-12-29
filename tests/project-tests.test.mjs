// What the coding agent says about a project: technologies and test commands, in any language.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { learned, parseAnswers } from "../scripts/flow/tests.mjs";
import { cleanProject, cleanTests, keepAround } from "../scripts/studio/flow.mjs";
import { putFlow } from "../scripts/flow/project.mjs";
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
  assert.match(asked, /nobody said yet how they run/); assert.match(asked, /toscanini task tests "<folder>/);
  assert.doesNotMatch(asked, /package\.json|composer|Cargo|toscanini-dev/);
  assert.match(here.ok("task", "tests", "/ | zork | ./check"), /`\/`: `\.\/check`/);
  assert.deepEqual(saved(here).tests, [{ dir: "/", command: "./check" }]);
  assert.deepEqual(saved(here).areas, [{ dir: "/", technology: "zork" }]);
  assert.deepEqual(studio(here, (_, { tests, areas }) => [tests, areas]), [saved(here).tests, saved(here).areas]);
  assert.match(here.next(), /not allowed it on this computer/);
  here.answers("yes", "--go-on");
  here.put("app.zk", "BAD\n"); here.work("dev");
  assert.equal(here.now(), "build"); assert.match(here.task().findings[0].text, /1 zork broken/);
  here.put("app.zk", "two\n");
  const end = over(here);
  assert.match(end, /The task is finished/); assert.match(end, /Only if that is not right anymore[\s\S]*toscanini task tests/);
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
  here.ok("task", "tests", "web | - | -");
  here.next(); here.work("rev");
  assert.match(here.work("tester"), /The task is finished/);
  assert.match(here.report(), /no tests in `web\/`, as somebody said/);
});

test("a command that changed is asked about again, and the one that was there cannot be taken away by an agent", () => {
  const here = started(small(), { ...FILES, "sub/a": "" });
  assert.match(here.ok("tests", "/ | - | -"), /Not changed: the tests of `\/` stay as `npm test`/);
  assert.match(here.ok("tests", "sub | - | -"), /stay as `npm test`/);
  here.begin(); here.answers("yes", "--go-on");
  here.put("app.js", "two\n"); here.ok("task", "tests", "/ | - | node suite.cjs");
  assert.match(here.work("dev"), /`node suite\.cjs` \(asked for by build\)/);
});

test("what the person changed in Studio reaches the project with the next task", () => {
  const here = started();
  studio(here, (store, project) => store.saveProject(project.id, { ...project, tests: [{ dir: "/", command: "node suite.cjs" }] }, project.rev, true));
  assert.match(here.begin(), /`node suite\.cjs`/);
  assert.deepEqual(saved(here).tests, [{ dir: "/", command: "node suite.cjs" }]);
});

test("init ends with the question, until it is answered, and tests alone shows it with what is known", () => {
  const here = started(small(), FILES, null);
  assert.match(here.ok("init", "--yes"), /For the coding agent, now[\s\S]*toscanini tests "<folder>/);
  here.ok("tests", "/ | - | npm test");
  assert.doesNotMatch(here.ok("init", "--yes"), /For the coding agent, now/);
  assert.match(here.ok("tests"), /What it knows today:\n- `\/`: `npm test`/);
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
  assert.match(here.ok("tests", "/ | zork | ./check"), /only in this repository/);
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
  for (const command of [["tests", "sub | - | true"], ["update"]]) {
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
  assert.match(here.ok("tests", "/ | - | npm test"), /`npm test`/);
  assert.deepEqual([saved(here).tests, studio(here, (_, { tests }) => tests)], Array(2).fill([{ dir: "/", command: "npm test" }]));
  writeFileSync(path, JSON.stringify(saved(here)));
  assert.match(here.ok("tests", "/ | - | node suite.cjs"), /`node suite\.cjs`\nReplaced, so tell the person: the tests of `\/` were `npm test`/);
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
  assert.match(here.ok("task", "tests", "old | - | -"), /`old\/` is out of the list/);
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
  assert.match(here.no("tests", "/ | - | DATABASE_URL=postgres://u:p4ssw0rd@db/x npm test"), /password or a key/);
  assert.equal(saved(here).tests, undefined);
  assert.throws(() => cleanTests([{ dir: "/", command: "a" }, { dir: "./", command: "b" }]), /only once/);
});

// Both sides at once: what each one says of its folders, and what is changed by hand on each.
const known = (project) => [Object.fromEntries((project.tests ?? []).map(({ dir, command }) => [dir, command])), Object.fromEntries(project.areas.map(({ dir, technology }) => [dir.replace(/\/$/, "") || "/", technology]))];
const inStudio = (here, change) => studio(here, (store, project) => store.saveProject(project.id, { ...project, ...change(project) }, project.rev, true));
const inFiles = (here, change) => { const flow = saved(here); change(flow); writeFileSync(join(here.root, ".toscanini/flow.json"), JSON.stringify(flow, null, 2)); };
const PLACES = { ...FILES, "web/a": "", "api/a": "", "old/a": "" };
/** The answer is given where Studio cannot be opened. */
const alone = (here, ...texts) => { const home = here.env.TOSCANINI_HOME; writeFileSync(join(here.top, "a-file"), ""); here.env.TOSCANINI_HOME = join(here.top, "a-file"); try { assert.match(here.ok("tests", ...texts), /only in this repository for now/); } finally { here.env.TOSCANINI_HOME = home; } };

test("an answer that is only in the repository survives the next one, also when Studio has others", () => {
  const here = started(small(), PLACES);
  alone(here, "web | gleam | web-tests");
  here.ok("tests", "api | zork | api-tests");
  const all = [{ "/": "npm test", "web/": "web-tests", "api/": "api-tests" }, { "/": "node", web: "gleam", api: "zork" }];
  assert.deepEqual(known(saved(here)), all); assert.deepEqual(studio(here, (_, project) => known(project)), all);
});

test("what a teammate brought stays when an agent answers, and so does what Studio says", () => {
  const here = started(small(), PLACES);
  inFiles(here, (flow) => { flow.tests = [{ dir: "/", command: "npm run all" }, { dir: "web/", command: "web-tests" }]; });
  here.ok("tests", "api | - | api-tests");
  assert.deepEqual(known(saved(here))[0], { "/": "npm run all", "web/": "web-tests", "api/": "api-tests" });
  assert.deepEqual(studio(here, (_, project) => known(project))[0], { "/": "npm test", "web/": "web-tests", "api/": "api-tests" });
  // The two still differ, so a change in Studio is a choice for the person and does not replace what the teammate wrote.
  inStudio(here, () => ({ types: ["feature"] }));
  assert.match(here.begin(), /are different/);
  assert.equal(known(saved(here))[0]["/"], "npm run all");
});

test("a folder the person took out in Studio does not come back with an answer", () => {
  const here = started(small(), PLACES, ["/ | - | npm test", "web | react | web-tests"]);
  alone(here, "api | zork | api-tests");
  inStudio(here, ({ tests, areas }) => ({ tests: tests.filter(({ dir }) => dir !== "web/"), areas: areas.filter(({ dir }) => !dir.startsWith("web")) }));
  here.ok("update");
  const all = [{ "/": "npm test", "api/": "api-tests" }, { "/": "node", api: "zork" }];
  assert.deepEqual(known(saved(here)), all); assert.deepEqual(studio(here, (_, project) => known(project)), all);
});

test("a technology said where Studio had only a guess goes into Studio, and init on another computer keeps it", () => {
  const here = started(small(), PLACES, null);
  inStudio(here, () => ({ areas: [{ dir: "/", technology: "other" }] })); here.ok("update");
  alone(here, "/ | zork | npm test"); here.ok("update");
  inStudio(here, () => ({ types: ["feature"] })); here.ok("update");
  const all = [{ "/": "npm test" }, { "/": "zork" }];
  assert.deepEqual(known(saved(here)), all); assert.deepEqual(studio(here, (_, project) => known(project)), all);
  for (const args of [["init", "--yes"], ["init", "--flow", "Other", "--yes"]]) {
    rmSync(here.env.TOSCANINI_HOME, { recursive: true });
    const store = openStore(here.env.TOSCANINI_HOME); try { store.createFlow({ ...small(), name: "Other" }); } finally { store.close(); }
    here.ok(...args);
    assert.deepEqual(known(saved(here)), all); assert.deepEqual(studio(here, (_, project) => known(project)), all);
  }
});

test("when Studio and the repository both changed, nothing is kept and nobody loses a flow", () => {
  const here = started(small(), PLACES);
  inStudio(here, () => ({ types: ["feature"] })); inFiles(here, (flow) => { flow.flow.name = "Of the team"; });
  const before = [saved(here), studio(here, (_, project) => project)];
  assert.match(here.no("tests", "web | - | web-tests"), /nothing was kept/);
  assert.deepEqual([saved(here), studio(here, (_, project) => project)], before);
  // An answer that comes with it does not make the flow of the team an old one.
  inFiles(here, (flow) => { flow.tests.push({ dir: "web/", command: "web-tests" }); });
  assert.match(here.begin(), /are different/); assert.match(here.no("update"), /cannot tell which one is newer/);
  assert.equal(saved(here).flow.name, "Of the team");
});

test("an answer does not make the flow of the team an old one", () => {
  const here = started(small(), PLACES);
  inFiles(here, (flow) => { flow.flow.name = "Of the team"; });
  here.ok("tests", "web | - | web-tests"); inStudio(here, () => ({ types: ["feature"] }));
  assert.match(here.begin(), /are different/); assert.equal(saved(here).flow.name, "Of the team");
});

test("a correction in Studio that is not in the repository yet survives an answer", () => {
  const here = started(small(), PLACES);
  inStudio(here, () => ({ tests: [{ dir: "/", command: "make all" }], areas: [{ dir: "/", technology: "gleam" }] }));
  here.ok("tests", "web | - | web-tests");
  const all = [{ "/": "make all", "web/": "web-tests" }, { "/": "gleam" }];
  assert.deepEqual(known(saved(here)), all); assert.deepEqual(studio(here, (_, project) => known(project)), all);
});

test("an answer that came with a pull is known on both sides, so the next change in Studio arrives", () => {
  const here = started(small(), PLACES, null);
  inFiles(here, (flow) => { flow.tests = [{ dir: "/", command: "npm test" }]; });
  here.ok("update"); inStudio(here, () => ({ tests: [{ dir: "/", command: "make all" }] })); here.ok("update");
  assert.equal(known(saved(here))[0]["/"], "make all");
});

test("a dry run shows that an instruction in Studio is newer, which \"Validate my flow\" relies on", () => {
  const here = started(small(), PLACES), flow = () => read(here.root, ".toscanini/flow.json"), before = flow();
  assert.match(here.ok("update", "--dry-run"), /This project is up to date/);
  inStudio(here, (project) => ({ changes: { ...project.changes, agents: { ...project.changes.agents, dev: { instructions: "Use tabs." } } } }));
  assert.match(here.ok("update", "--dry-run"), /update \.toscanini\/flow\.json/);
  assert.equal(flow(), before);
  here.ok("update");
  assert.match(flow(), /Use tabs\./);
  assert.match(here.ok("update", "--dry-run"), /This project is up to date/);
});

test("a dry run writes nothing in Studio, and init keeps the command of Studio", () => {
  const here = started(small(), PLACES);
  inFiles(here, (flow) => { flow.tests.push({ dir: "web/", command: "web-tests" }); });
  here.ok("update", "--dry-run");
  assert.deepEqual(studio(here, (_, project) => known(project))[0], { "/": "npm test" });
  const other = started();
  inStudio(other, () => ({ tests: [{ dir: "/", command: "make all" }] }));
  studio(other, (store) => store.createFlow({ ...small(), name: "Other" }));
  other.ok("init", "--flow", "Other", "--yes");
  assert.equal(known(saved(other))[0]["/"], "make all");
});

test("a project that is not in Studio keeps the answer in its files, and says so", () => {
  const here = started(small(), PLACES, null);
  rmSync(here.env.TOSCANINI_HOME, { recursive: true });
  assert.match(here.ok("tests", "/ | - | npm test"), /not in Studio on this computer/);
  assert.deepEqual(known(saved(here))[0], { "/": "npm test" });
  assert.doesNotMatch(here.run(["doctor"]).stdout, /changed by hand|missing/);
});

test("an answer about a folder that became a link to another place stops nothing", () => {
  const here = started(small(), PLACES, ["/ | - | npm test", "old | - | true"]), outside = join(here.top, "outside");
  mkdirSync(outside); const away = () => { rmSync(join(here.root, "old"), { recursive: true }); symlinkSync(outside, join(here.root, "old")); };
  here.begin(); here.ok("task", "files", "old/a", "--session", "s1"); here.answers("yes", "--go-on");
  writeFileSync(join(here.root, "old/a"), "changed"); here.work("dev");
  if (here.task().needs) here.answers("yes", "--go-on");
  away(); here.work("rev"); here.work("tester");
  assert.equal(here.now(), "finished");
});

test("the tests of a folder run for the agent around it, when its own agent does not ask for them", () => {
  const picked = (id, technology, more) => agent(id, { edits: true, when: { technologies: [technology] }, ...more });
  const here = started(flowOf(step("build", [picked("back", "php", { before: { tests: true } }), picked("front", "react")], { mode: "pick-one" })), { "composer.json": "{}", "a.php": "", "web/package.json": '{"dependencies":{"react":"1"}}', "web/b": "" }, ["/ | - | top", "web | - | side"]);
  here.begin(); const text = here.ok("task", "files", "a.php", "web/b", "--session", "s1");
  assert.match(text, /`top` \(asked for by back\)/); assert.match(text, /`side` in `web\/` \(asked for by back\)/);
});

test("the name of a variable, or a long name, is not a secret", () => {
  const { root } = started();
  for (const command of ["DB_PASSWORD=$DB_PASSWORD npm test", "npm test -- --token=$TOKEN", 'TOKEN="$(cat .token)" npm test', "DATABASE_URL=postgres://u:${PASS}@db/x npm test", "PGPASSWORD='$X' make"]) assert.equal(parseAnswers(root, [`/ | - | ${command}`])[0].command, command);
  assert.throws(() => parseAnswers(root, ["/ | - | API_KEY=abc123def npm test"]), /API_KEY=abc123def.*person can write/s);
});

// As a teammate's work arrives: the file and its mark in lock.json.
const pulled = (here, change) => { const flow = saved(here); change(flow); putFlow(here.root, flow); };
const without = (dir) => ({ tests, areas }) => ({ tests: tests.filter((one) => one.dir !== `${dir}/`), areas: areas.filter((one) => one.dir.replace(/\/$/, "") !== dir) });
const both = (here) => [known(saved(here))[0], studio(here, (_, project) => known(project))[0]];

test("what was taken out in Studio stays out, on every branch and computer, until something new is said of that folder", () => {
  const here = started(small(), PLACES, ["/ | - | npm test", "web | react | web-tests"]), other = join(here.top, "worktree");
  here.git("worktree", "add", "-q", other);
  inStudio(here, without("web")); here.ok("update");
  assert.deepEqual(both(here), [{ "/": "npm test" }, { "/": "npm test" }]);
  // The branch of the worktree still has it.
  assert.match(read(other, ".toscanini/flow.json"), /web-tests/);
  spawnSync(process.execPath, [resolve("scripts/toscanini.mjs"), "update"], { cwd: other, env: here.env });
  assert.deepEqual(studio(here, (_, project) => known(project)), [{ "/": "npm test" }, { "/": "node" }]);
  // A new answer, where Studio cannot be opened.
  alone(here, "web | gleam | web-new"); here.ok("update"); inStudio(here, () => ({ types: ["feature"] })); here.ok("update");
  assert.deepEqual(both(here), Array(2).fill({ "/": "npm test", "web/": "web-new" }));
  assert.deepEqual(studio(here, (_, project) => project.out), { areas: [], tests: [] });
});

test("taken out stays out when the same answer had come to both sides", () => {
  const here = started(small(), PLACES), web = [{ dir: "/", command: "npm test" }, { dir: "web/", command: "web-tests" }];
  pulled(here, (flow) => { flow.tests = web; }); inStudio(here, () => ({ tests: web }));
  here.hook("SessionStart", { source: "startup" }); inStudio(here, without("web"));
  here.begin();
  assert.deepEqual(both(here), Array(2).fill({ "/": "npm test" }));
});

test("taken out stays out beside another flow in the repository, also when the answer came from the command", () => {
  for (const learn of [false, true]) {
    const here = started(small(), PLACES);
    pulled(here, (flow) => { flow.flow.name = "Of the team"; if (!learn) flow.tests.push({ dir: "web/", command: "web-tests" }); });
    if (learn) here.ok("tests", "web | - | web-tests"); else here.begin();
    assert.equal(both(here)[1]["web/"], "web-tests");
    inStudio(here, without("web")); here.run(["update"]); here.run(["update"]);
    assert.deepEqual(both(here), [{ "/": "npm test", "web/": "web-tests" }, { "/": "npm test" }]);
  }
});

test("a different answer on each side, with a change in Studio, is a choice of the person", () => {
  const here = started(small(), PLACES, ["/ | - | npm test", "web | - | web-tests"]);
  pulled(here, (flow) => { flow.tests = [{ dir: "/", command: "npm test" }, { dir: "api/", command: "api-tests" }, { dir: "web/", command: "of the team" }]; });
  inStudio(here, () => ({ types: ["feature"], tests: [{ dir: "/", command: "npm test" }, { dir: "web/", command: "mine" }] }));
  assert.match(here.begin(), /are different/);
  assert.equal(both(here)[0]["web/"], "of the team");
  assert.match(here.no("tests", "old | - | true"), /nothing was kept/);
});

test("after a pulled answer both sides are the same, so a change in Studio arrives with the next task", () => {
  const here = started(small(), PLACES);
  pulled(here, (flow) => { flow.tests.push({ dir: "web/", command: "web-tests" }); });
  here.hook("SessionStart", { source: "startup" }); here.ok("update"); inStudio(here, () => ({ types: ["feature"] }));
  assert.doesNotMatch(here.begin(), /are different/);
  assert.deepEqual(saved(here).types, ["feature"]);
});

test("init takes the answers that only the repository has, with any flow", () => {
  for (const args of [["init", "--yes"], ["init", "--flow", "Other", "--yes"]]) {
    const here = started(small(), PLACES);
    studio(here, (store) => store.createFlow({ ...small(), name: "Other" }));
    alone(here, "web | gleam | web-tests"); here.ok(...args);
    assert.equal(both(here)[1]["web/"], "web-tests");
    here.ok("update");
    for (const [tests, areas] of [known(saved(here)), studio(here, (_, project) => known(project))]) assert.deepEqual([tests, areas.web], [{ "/": "npm test", "web/": "web-tests" }, "gleam"]);
  }
});

test("without a memory of what was taken out, only a technology with an answer is taken", () => {
  for (const answer of [false, true]) {
    const here = started(small(), PLACES, null), file = join(here.env.TOSCANINI_HOME, "applied.json");
    inStudio(here, () => ({ areas: [] }));
    studio(here, (store, project) => assert.ok(project.out.areas.length));
    pulled(here, (flow) => { flow.areas = [{ dir: "web/", technology: "react" }]; if (answer) flow.tests = [{ dir: "web/", command: "web-tests" }]; });
    const memory = JSON.parse(read(file)); for (const one of Object.values(memory)) delete one.was; writeFileSync(file, JSON.stringify(memory));
    here.run(["update"]);
    assert.deepEqual(studio(here, (_, project) => known(project)[1]), answer ? { web: "react" } : {});
  }
});

test("tests names what it replaced on each side", () => {
  const here = started(small(), PLACES);
  pulled(here, (flow) => { flow.tests = [{ dir: "/", command: "make team" }]; });
  assert.match(here.ok("tests", "/ | - | true"), /were `make team`; in Studio, the tests of `\/` were `npm test`/);
});

test("folders without tests ask for no files", () => {
  const here = started(small(), PLACES, ["/ | - | npm test", "web | - | -"]);
  assert.doesNotMatch(here.begin(), /toscanini task files/);
});

test("a secret in place of a variable is still a secret", () => {
  const { root } = started();
  for (const command of ["DB_PASSWORD=${DB_PASSWORD:-hunter2secret} npm test", "DB_PASSWORD=$(echo Sup3rS3cret9) npm test", "DB_PASSWORD=$( /bin/echo -n Sup3rS3cret9) t", "DB_PASSWORD=$(cat .pw || echo hunter2secret) t", "DB_PASSWORD=$(cat <<< hunter2secret) t", "DB_PASSWORD=$(cat <<<hunter2secret) t", "DB_PASSWORD=$(printf '%s' 'hunter2secret') make", 'TOKEN=$(DB_PASSWORD="hunter2secret" ./get-token) make', "TOKEN=$(./get-token --password='hunter2secret') make", "DB_PASSWORD=${DB_PASSWORD:?hunter2secret} t; DB_PASSWORD=hunter2secret t", "DB_PASSWORD=$X-hunter2secret t", "TOKEN=$(vault --token ghp_abcdefghij0123456789) make"]) assert.throws(() => parseAnswers(root, [`/ | - | ${command}`]), /password or a key/, command);
  for (const command of ["DB_PASSWORD=${DB_PASSWORD:-} npm test", "DB_PASSWORD=${DB_PASSWORD:?set it first} npm test", "DB_PASSWORD=${DB_PASSWORD:-$PW} t", "npm test -- --port ${PORT:-3000}"]) assert.equal(parseAnswers(root, [`/ | - | ${command}`])[0].command, command);
});

test("when only half of an answer about a folder taken out is new, both halves come back", () => {
  for (const [text, all] of [["web | react | web-new", ["web-new", "react"]], ["web | vue | web-tests", ["web-tests", "vue"]]]) {
    const here = started(small(), PLACES, ["/ | - | npm test", "web | react | web-tests"]);
    inStudio(here, without("web")); here.ok("update"); alone(here, text); here.ok("update"); inStudio(here, () => ({ types: ["feature"] })); here.ok("update");
    for (const [tests, areas] of [known(saved(here)), studio(here, (_, project) => known(project))]) assert.deepEqual([tests["web/"], areas.web], all);
  }
});

test("a command that was taken out is not kept in words", () => {
  const here = started(small(), PLACES, ["/ | - | npm test", "web | - | web-tests"]);
  inStudio(here, without("web"));
  assert.doesNotMatch(studio(here, (_, project) => JSON.stringify(project)), /web-tests/);
});
