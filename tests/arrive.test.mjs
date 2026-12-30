// The flow that comes with a repository shows in Studio, and the person chooses which one the project uses.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import Database from "libsql";
import { originOf } from "../scripts/flow/arrive.mjs";
import { projectConfig } from "../scripts/flow/project.mjs";
import { createStudio } from "../scripts/studio.mjs";
import { createHub, memoryDrive } from "../scripts/studio/hub.mjs";
import { openStore, readyFlows } from "../scripts/studio/store.mjs";

// The tests may run on a machine that has a key of its own.
delete process.env.TOSCANINI_HISTORY_KEY;
const cli = resolve("scripts/toscanini.mjs"), offline = pathToFileURL(resolve("tests/offline.mjs")).href;
const agent = (id, more = {}) => ({ id, name: id, color: "#000000", face: "plain", about: "", skill: null, skills: {}, when: {}, edits: false, onReject: "ask", instructions: `Do ${id}.`, rules: [], ...more });
const flowOf = (name, instructions = "Do dev.") => ({ schemaVersion: 1, name, about: "", origin: "", steps: [{ id: "build", name: "Build", kind: "build", mode: "together", agents: [agent("dev", { edits: true, instructions })] }, { id: "review", name: "Review", kind: "review", mode: "together", agents: [agent("rev")] }], bench: [] });
const read = (...path) => readFileSync(join(...path), "utf8");
const closing = [];
after(() => closing.forEach((close) => close()));

/** A computer with its own Toscanini, and nothing in it. */
function computer() {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "toscanini-arrive-"))), home = join(top, "home", ".toscanini");
  const env = { ...process.env, HOME: join(top, "home"), TOSCANINI_HOME: home, CODEX_HOME: join(top, "home", ".codex"), CLAUDE_CONFIG_DIR: join(top, "home", ".claude"), CLAUDE_CODE_SESSION_ID: "", CODEX_THREAD_ID: "", CLAUDE_PROJECT_DIR: "" };
  mkdirSync(join(top, "home"));
  const git = (cwd, ...args) => { const out = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8" }); assert.equal(out.status, 0, out.stderr); return out.stdout; };
  const run = (cwd, args, input = "") => spawnSync(process.execPath, ["--import", offline, cli, ...args], { cwd, encoding: "utf8", input, env });
  const ok = (cwd, ...args) => { const out = run(cwd, args); assert.equal(out.status, 0, out.stderr + out.stdout); return out.stdout; };
  /** The same while a server of the test answers, which waits for nobody. */
  const later = (cwd, ...args) => new Promise((done, fail) => { let out = ""; const child = spawn(process.execPath, ["--import", offline, cli, ...args], { cwd, env, stdio: ["ignore", "pipe", "pipe"] }); for (const from of [child.stdout, child.stderr]) from.on("data", (text) => { out += text; }); child.on("close", (code) => (code ? fail(new Error(out)) : done(out))); });
  const studio = (work) => { const store = openStore(home); try { return work(store); } finally { store.close(); } };
  /** Puts a flow in a repository and commits it, as another developer would. */
  const put = (root, flow, more = {}) => { mkdirSync(join(root, ".toscanini"), { recursive: true }); writeFileSync(join(root, ".toscanini/flow.json"), `${JSON.stringify(projectConfig({ flow, areas: [], ...more }), null, 2)}\n`); git(root, "add", "."); git(root, "commit", "-qm", flow.name, "--allow-empty"); };
  const repository = (name = "shop", flow = flowOf("Theirs"), more) => {
    const root = join(top, name); mkdirSync(root, { recursive: true }); git(root, "init", "-q", "-b", "main");
    writeFileSync(join(root, "app.js"), "one\n"); writeFileSync(join(root, ".gitignore"), "**/.toscanini/runtime/\n");
    if (flow) put(root, flow, more); else { git(root, "add", "."); git(root, "commit", "-qm", "first"); }
    return root;
  };
  let count = 0;
  const task = (root) => ok(root, "task", "start", "X", "--type", "feature", "--session", `s${count += 1}`);
  const talk = (root) => { const out = run(root, ["hook", "claude"], JSON.stringify({ hook_event_name: "SessionStart", session_id: `t${count += 1}`, cwd: root, source: "startup" })); assert.equal(out.status, 0, out.stderr); return JSON.parse(out.stdout).hookSpecificOutput.additionalContext; };
  /** Each flow with a mark when it is only for one project, and each project with the name of its flow. */
  const shows = () => studio((store) => { const flows = store.flows().items; return { flows: flows.filter(({ id }) => !Object.hasOwn(readyFlows(), id)).map(({ name, project }) => `${name}${project ? "*" : ""}`).sort(), projects: store.projects().items.map((project) => `${project.name}: ${flows.find(({ id }) => id === project.flow)?.name}`).sort() }; });
  const project = (root) => studio((store) => store.projectAt(root));
  const changed = (root) => git(root, "status", "--porcelain");
  /** The person writes something in the flow that a project uses, in Studio. */
  const edit = (name, instructions) => studio((store) => { const flow = store.flows().items.find((item) => item.name === name); flow.steps[0].agents[0].instructions = instructions; store.saveFlow(flow.id, flow, flow.rev); });
  /** What "Use it here" sends: what the page shows, unless the test says something else. */
  const uses = async (call, root, more) => { const { id, rev } = project(root), { repository } = (await call("GET", "/api/activity")).body[id]; return call("PUT", `/api/repository/${id}`, { rev, ...repository, ...more }); };
  return { top, home, env, git, run, ok, later, uses, studio, put, repository, task, talk, shows, project, changed, edit };
}
/** An account on the web, for a computer. `web` is what a page there shows, and `asked` how many times somebody came. */
async function account(here, { broken = false } = {}) {
  const hub = createHub(memoryDrive()), exchange = (since, changes) => hub.exchange("user_1", since, changes, {}), web = openStore(mkdtempSync(join(here.top, "web-")), undefined, { passing: true });
  let asked = 0;
  const server = createServer(async (request, response) => {
    asked += 1;
    let text = ""; for await (const part of request) text += part;
    const answer = !broken && request.url === "/api/sync" ? await exchange(JSON.parse(text).since, JSON.parse(text).changes) : null;
    response.writeHead(answer ? 200 : 503, { "Content-Type": "application/json" }); response.end(JSON.stringify(answer ?? { error: "not now" }));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  closing.push(() => { server.closeAllConnections(); server.close(); web.close(); });
  mkdirSync(here.home, { recursive: true });
  writeFileSync(join(here.home, "account.json"), JSON.stringify({ url: `http://127.0.0.1:${server.address().port}`, secret: "x", account: "user_1", email: "me@example.com" }));
  const meet = () => web.sync({ passing: true, connect: () => ({ account: "user_1", exchange }) }).now();
  return { web, meet, asked: () => asked, shows: async () => { await meet(); const flows = web.flows().items; return { flows: flows.filter(({ id }) => !Object.hasOwn(readyFlows(), id)).map(({ name, project }) => `${name}${project ? "*" : ""}`).sort(), projects: web.projects().items.map((project) => `${project.name}: ${flows.find(({ id }) => id === project.flow)?.name}`) }; } };
}
/** Studio, open on a computer. */
async function opened(here, options = {}) {
  const server = createStudio({ home: here.home, userHome: here.top, every: 600_000, ...options });
  closing.push(() => server.close());
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return async (method, path, body) => { const answer = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) }); return { status: answer.status, body: await answer.json() }; };
}
const until = async (look) => { for (let n = 0; n < 400; n += 1) { if (await look()) return; await new Promise((done) => setTimeout(done, 20)); } assert.fail("it never came"); };
const using = (here, root) => read(root, ".claude/agents/toscanini-dev.md");
/** A project of Studio, with its files in the repository. */
function known(flow = flowOf("Mine")) {
  const here = computer(), root = here.repository("shop", null);
  here.studio((store) => store.createFlow(flow));
  here.ok(root, "init", "--flow", flow.name, "--yes");
  here.git(root, "add", "."); here.git(root, "commit", "-qm", "toscanini");
  return { ...here, root };
}

test("1, 20: a clone Studio does not know shows with its flow, by a task or a conversation, and no file changes", () => {
  for (const start of ["task", "talk"]) {
    const here = computer(), root = here.repository("shop", flowOf("Theirs"), { areas: [{ dir: "/", technology: "go" }], types: ["feature"], tests: [{ dir: "/", command: "true" }] });
    const said = here[start](root);
    assert.doesNotMatch(said, /Note:|login/i);
    assert.deepEqual(here.shows(), { flows: ["Theirs*"], projects: ["shop: Theirs"] });
    const { areas, types, tests } = here.project(root);
    assert.deepEqual([areas, types, tests], [[{ dir: "/", technology: "go" }], ["feature"], [{ dir: "/", command: "true" }]]);
    assert.equal(here.changed(root), "");
    const before = read(here.home, "applied.json"), rev = here.project(root).rev;
    assert.doesNotMatch(here.talk(root), /Note:/);
    assert.deepEqual([here.shows(), read(here.home, "applied.json"), here.project(root).rev], [{ flows: ["Theirs*"], projects: ["shop: Theirs"] }, before, rev]);
  }
});

test("1: what is changed in Studio after the flow came reaches the next task", () => {
  const here = computer(), root = here.repository();
  here.task(root); here.edit("Theirs", "From Studio.");
  assert.match(here.task(root), /updated from Toscanini Studio/);
  assert.match(using(here, root), /From Studio\./);
});

test("2: a flow equal to a shared one makes no other, also with teammates", () => {
  const here = computer(), theirs = flowOf("Mine", "Be Ana.\n\nDo dev.");
  here.studio((store) => { const { id } = store.createMember({ name: "dev", color: "#000000", face: "plain", about: "", skill: null, skills: {}, instructions: "Be Ana.", rules: [] }), flow = flowOf("Mine"); flow.steps[0].agents[0].member = id; store.createFlow(flow); theirs.steps[0].agents[0].member = "someone-elsewhere"; });
  const root = here.repository("shop", theirs);
  here.task(root);
  assert.deepEqual(here.shows(), { flows: ["Mine"], projects: ["shop: Mine"] });
  assert.doesNotMatch(here.task(root), /Note:/);
  here.studio((store) => { const [ana] = store.team().items; store.saveMember(ana.id, { ...ana, instructions: "Be Bia." }, ana.rev); });
  here.task(root);
  assert.match(using(here, root), /Be Bia\./, "a teammate that changes later still reaches the project");
});

test("3: an equal flow of another project becomes shared, and both run the text they had", () => {
  const here = computer(), one = here.repository("one"), two = here.repository("two", flowOf("Theirs", "Edited here."));
  here.task(one); here.edit("Theirs", "Edited here."); here.task(one);
  const runs = (root) => here.studio((store) => store.projectFlow(store.projectAt(root).id).steps);
  const before = runs(one);
  here.task(two);
  assert.deepEqual(here.shows(), { flows: ["Theirs"], projects: ["one: Theirs", "two: Theirs"] });
  assert.deepEqual([runs(one), runs(two)], [before, before]);
  assert.doesNotMatch(here.task(one), /Note:|updated/);
  here.edit("Theirs", "Later.");
  assert.deepEqual(runs(one), before, "a shared flow reaches a project only when it takes the new version");
});

test("4: Bring in uses the flow, folders, types and tests of the repository, and twice is the same", async () => {
  const here = computer(), root = here.repository("shop", flowOf("Theirs"), { areas: [{ dir: "/", technology: "go" }], types: ["feature"], tests: [{ dir: "/", command: "true" }] }), call = await opened(here);
  const bring = () => call("POST", "/api/projects", { project: { name: "My shop", path: root, areas: [{ dir: "/", technology: "php" }] } });
  const made = await bring();
  assert.deepEqual([made.status, made.body.name, made.body.areas, made.body.types, made.body.tests], [200, "My shop", [{ dir: "/", technology: "go" }], ["feature"], [{ dir: "/", command: "true" }]]);
  assert.equal((await bring()).body.id, made.body.id);
  assert.deepEqual([here.shows(), here.changed(root)], [{ flows: ["Theirs*"], projects: ["My shop: Theirs"] }, ""]);
  here.edit("Theirs", "From Studio.");
  assert.match(here.task(root), /updated from Toscanini Studio/);
});

test("5: a new flow by git pull shows beside the one of Studio, which stays, and the task uses the repository's", () => {
  const here = known();
  here.put(here.root, flowOf("Theirs", "Theirs."));
  here.ok(here.root, "update");
  const said = here.task(here.root);
  assert.match(said, /are different\. This task uses the repository's, "Theirs"\. Studio shows both\. .*--from studio' or '--from project', or in Studio/);
  assert.deepEqual(here.shows(), { flows: ["Mine", "Theirs*"], projects: ["shop: Mine"] });
  assert.equal(JSON.parse(read(here.root, ".toscanini/flow.json")).flow.name, "Theirs");
  assert.match(here.talk(here.root), /are different/);
  assert.equal(here.shows().flows.length, 2);
});

test("5, 17: with Studio open it shows without a task, and a flow.json that cannot be read stops no other", async () => {
  const here = known(), broken = here.repository("broken", flowOf("Theirs"));
  here.task(broken);
  const call = await opened(here, { every: 20 });
  writeFileSync(join(broken, ".toscanini/flow.json"), "{");
  here.put(here.root, flowOf("New", "New."));
  await until(() => here.shows().flows.includes("New*"));
  assert.deepEqual(here.shows().projects, ["broken: Theirs", "shop: Mine"]);
  assert.equal((await call("GET", "/api/activity")).status, 200);
  here.put(broken, flowOf("Repaired", "Repaired."));
  await until(() => here.shows().flows.includes("Repaired*"));
  const unknown = here.repository("unknown", flowOf("Unknown", "Unknown."));
  // What is seen after it shows that Studio looked again.
  here.put(here.root, flowOf("Last", "Last.")); await until(() => here.shows().flows.includes("Last*"));
  assert.equal(here.project(unknown), null, "a folder nobody knows waits in Bring in");
});

test("6: an older commit is not a new flow, also after a change in Studio", () => {
  const here = known(), first = here.git(here.root, "rev-parse", "HEAD").trim();
  here.edit("Mine", "Second.");
  here.studio((store) => { const project = store.projectAt(here.root), { id, rev, project: _, ...flow } = store.flows().items.find(({ name }) => name === "Mine"); store.saveProject(project.id, { ...project, base: flow }, project.rev); });
  here.ok(here.root, "update"); here.git(here.root, "add", "."); here.git(here.root, "commit", "-qm", "second");
  here.git(here.root, "checkout", "-q", first);
  assert.match(here.task(here.root), /are different\. This task uses the repository's, "Mine"\. Tell/);
  assert.deepEqual(here.shows().flows, ["Mine"]);
  here.git(here.root, "checkout", "-q", "main");
  assert.doesNotMatch(here.task(here.root), /Note:/);
});

test("7: two worktrees with other flows take turns, and neither changes the files of the other", () => {
  const here = known(), tree = join(here.top, "tree");
  here.git(here.root, "worktree", "add", "-q", "-b", "other", tree);
  here.put(tree, flowOf("Branch", "Branch."));
  for (let turn = 0; turn < 3; turn += 1) for (const root of [tree, here.root]) {
    here.task(root);
    assert.deepEqual([here.shows(), here.changed(root)], [{ flows: ["Branch*", "Mine"], projects: ["shop: Mine"] }, ""]);
  }
  // A third copy runs the same one as the first, so the first can go on without taking it away.
  const third = join(here.top, "third");
  here.git(here.root, "worktree", "add", "-q", "-b", "third", third, "other");
  here.task(third); here.put(tree, flowOf("Branch", "Newer.")); here.task(tree);
  assert.deepEqual(here.shows().flows, ["Branch*", "Branch*", "Mine"]);
  here.put(tree, flowOf("Branch", "Newest.")); here.task(tree);
  assert.equal(here.shows().flows.length, 3, "one place for each copy");
});

test("an unknown worktree brings in its main checkout, and a project inside a repository its own folder there", () => {
  const here = computer(), root = here.repository("shop"), tree = join(here.top, "tree");
  here.put(join(root, "packages/api"), flowOf("Api", "Api."));
  here.git(root, "worktree", "add", "-q", "-b", "other", tree);
  here.task(tree); here.task(join(tree, "packages/api"));
  assert.deepEqual(here.studio((store) => store.projects().items.map(({ path }) => path).sort()), [root, join(root, "packages/api")]);
  assert.deepEqual(here.shows().projects, ["api: Api", "shop: Theirs"]);
});

test("8: when only folders, types or tests are different there is no new flow", () => {
  for (const more of [{ areas: [{ dir: "/", technology: "go" }] }, { types: ["feature"] }, { tests: [{ dir: "/", command: "true" }] }]) {
    const here = known();
    here.put(here.root, flowOf("Mine"), more); here.task(here.root);
    assert.deepEqual(here.shows(), { flows: ["Mine"], projects: ["shop: Mine"] });
  }
});

test("9, 19: Use it here points the project to the flow of the repository, and the next change in Studio reaches it", async () => {
  const here = known(), call = await opened(here);
  here.put(here.root, flowOf("Theirs", "Theirs."), { areas: [{ dir: "/", technology: "go" }], types: ["feature"] });
  const { id, rev } = here.project(here.root), other = async () => (await call("GET", "/api/activity")).body[id].repository;
  assert.deepEqual([(await other()).name, (await other()).flow], ["Theirs", ""]);
  here.task(here.root);
  const { mark, flow, replaces } = await other();
  assert.ok(flow);
  assert.deepEqual(replaces, ["types of work: all"]);
  const use = (body) => call("PUT", `/api/repository/${id}`, { replaces, ...body });
  assert.deepEqual([(await use({ rev, mark: "older" })).body.error, (await use({ rev: rev - 1, mark })).status], ["The repository has another flow now. Look at it and choose again", 409]);
  assert.deepEqual(here.shows().projects, ["shop: Mine"]);
  const now = here.project(here.root).rev, used = await use({ rev: now, mark });
  assert.deepEqual([used.status, used.body.flow, used.body.areas, used.body.types], [200, flow, [{ dir: "/", technology: "go" }], ["feature"]]);
  assert.equal((await use({ rev: now, mark })).body.rev, used.body.rev, "twice is the same");
  assert.deepEqual([here.shows(), await other()], [{ flows: ["Mine", "Theirs*"], projects: ["shop: Theirs"] }, undefined]);
  assert.doesNotMatch(here.task(here.root), /Note:|updated/);
  here.edit("Theirs", "From Studio.");
  assert.equal(await other(), undefined, "a change in Studio on its way to the repository is nothing to choose");
  assert.match(here.task(here.root), /updated from Toscanini Studio/);
  assert.match(using(here, here.root), /From Studio\./);
});

test("9: after update --from project the next change in Studio reaches the repository, and --from studio works", () => {
  const here = known();
  here.put(here.root, flowOf("Theirs", "Theirs."));
  assert.match(here.ok(here.root, "update", "--from", "project"), /Studio uses the repository's flow for "shop" too\.\n/);
  assert.deepEqual(here.shows(), { flows: ["Mine", "Theirs*"], projects: ["shop: Theirs"] });
  assert.match(here.ok(here.root, "update"), /up to date/);
  assert.doesNotMatch(here.task(here.root), /Note:|updated/);
  here.edit("Theirs", "From Studio.");
  assert.match(here.task(here.root), /updated from Toscanini Studio/);
  here.put(here.root, flowOf("Again", "Again.")); here.task(here.root);
  here.ok(here.root, "update", "--from", "studio", "--force");
  assert.match(using(here, here.root), /From Studio\./);
  assert.doesNotMatch(here.task(here.root), /Note:/);
  assert.deepEqual(here.shows().projects, ["shop: Theirs"]);
});

test("10: update --from project keeps what was changed only in the project as a flow of it", () => {
  const here = known();
  here.studio((store) => { const project = store.projectAt(here.root); store.saveProject(project.id, { ...project, changes: { agents: { dev: { instructions: "Only here." } }, added: [] } }, project.rev); });
  here.put(here.root, flowOf("Theirs", "Theirs."));
  assert.match(here.ok(here.root, "update", "--from", "project"), /stays in Studio as "Mine, as shop had it"/);
  here.ok(here.root, "update", "--from", "project");
  assert.deepEqual(here.shows(), { flows: ["Mine", "Mine, as shop had it*", "Theirs*"], projects: ["shop: Theirs"] });
  here.studio((store) => assert.equal(store.flows().items.find(({ name }) => name.includes("as shop")).steps[0].agents[0].instructions, "Only here."));
});

test("11: an arrived flow that the person edited stays when another version comes, and one they deleted does not come back", () => {
  const here = known();
  here.put(here.root, flowOf("Theirs", "One.")); here.task(here.root);
  here.put(here.root, flowOf("Theirs", "Two.")); here.task(here.root);
  assert.deepEqual(here.shows().flows, ["Mine", "Theirs*"], "nobody edited it, so the new one takes its place");
  here.edit("Theirs", "Edited."); here.put(here.root, flowOf("Theirs", "Three.")); here.task(here.root);
  const texts = () => here.studio((store) => store.flows().items.filter(({ name }) => name === "Theirs").map(({ steps }) => steps[0].agents[0].instructions).sort());
  assert.deepEqual(texts(), ["Edited.", "Three."]);
  here.studio((store) => store.removeFlow(store.flows().items.find(({ steps }) => steps[0].agents[0]?.instructions === "Three.").id));
  here.task(here.root); here.talk(here.root);
  assert.deepEqual(texts(), ["Edited."]);
});

test("12: a project taken out stays out until init or Bring in", async () => {
  const here = computer(), root = here.repository();
  here.task(root);
  here.studio((store) => store.removeProject(store.projectAt(root).id));
  assert.doesNotMatch(here.task(root), /Note:/); here.talk(root);
  assert.deepEqual(here.shows(), { flows: [], projects: [] });
  here.ok(root, "init", "--yes");
  assert.deepEqual(here.shows(), { flows: ["Theirs*"], projects: ["shop: Theirs"] });
  here.studio((store) => store.removeProject(store.projectAt(root).id));
  here.task(root);
  await (await opened(here))("POST", "/api/projects", { project: { name: "shop", path: root, areas: [] } });
  assert.deepEqual(here.shows().projects, ["shop: Theirs"]);
});

test("12: a flow that came shows on the web, and a project taken out there stays out here", async () => {
  const here = computer(), root = here.repository(), hub = createHub(memoryDrive()), exchange = (since, changes) => hub.exchange("user_1", since, changes, {});
  const web = openStore(mkdtempSync(join(here.top, "web-")), undefined, { passing: true }); closing.push(() => web.close());
  const meet = async () => { const store = openStore(here.home); try { await store.sync({ connect: () => ({ account: "user_1", exchange }) }).now(); await web.sync({ passing: true, connect: () => ({ account: "user_1", exchange }) }).now(); } finally { store.close(); } };
  here.task(root); await meet();
  const [project] = web.projects().items;
  assert.deepEqual(web.flows().items.filter((flow) => flow.project === project.id).map(({ name }) => name), ["Theirs"]);
  web.removeProject(project.id); await web.sync({ passing: true, connect: () => ({ account: "user_1", exchange }) }).now(); await meet();
  here.task(root);
  assert.deepEqual(here.shows(), { flows: [], projects: [] });
});

test("13: a second clone of one origin is no second project, and two projects of one repository are two", () => {
  const here = computer(), one = here.repository("one"), two = here.repository("two", flowOf("Branch", "Branch."));
  here.git(one, "remote", "add", "origin", "git@github.com:Ana/Shop.git"); here.git(two, "remote", "add", "origin", "https://ana:secret@github.com/ana/shop");
  here.task(one); here.task(two); here.task(two);
  assert.deepEqual(here.shows(), { flows: ["Branch*", "Theirs*"], projects: ["one: Theirs"] });
  here.put(join(two, "web"), flowOf("Web", "Web.")); here.task(join(two, "web"));
  assert.deepEqual(here.shows().projects, ["one: Theirs", "web: Web"]);
  assert.deepEqual([here.changed(one), here.changed(two)], ["", ""]);
  const origin = (url) => { here.git(one, "remote", "set-url", "origin", url); return originOf(one); };
  assert.equal(new Set(["ssh://git@github.com:22/ana/shop.git", "https://github.com/ana/shop/", "github.com:ana/shop"].map(origin)).size, 1);
  assert.notEqual(origin("https://github.com/ana/other"), origin("https://github.com/ana/shop"));
  assert.notEqual(origin("https://gitlab.com/ana/shop"), origin("https://github.com/ana/shop"));
});

test("14: with a project of that name from another computer nothing is made or connected, and the task says to run init", () => {
  const here = computer(), root = here.repository(), first = here.studio((store) => store.useProject({ path: mkdtempSync(join(here.top, "first-")), name: "Shop" }));
  // What a sync leaves on the second computer: the project, without a folder.
  const db = new Database(join(here.home, "toscanini.db")); db.exec("DELETE FROM records WHERE kind = 'folder'"); db.close();
  assert.match(here.task(root), /Studio has a project called "Shop", from another computer.*'toscanini init'/);
  assert.deepEqual(here.shows(), { flows: [], projects: ["Shop: Small Team"] });
  here.ok(root, "init", "--yes", "--project", "Shop");
  assert.equal(here.project(root).id, first.id);
  assert.deepEqual(here.shows(), { flows: ["Theirs*"], projects: ["Shop: Small Team"] }, "init brings the flow of the repository too");
});

test("15: when the account cannot be reached nothing is made, and the next task with it makes it once", async () => {
  const here = computer(), root = here.repository(), link = join(here.home, "account.json");
  mkdirSync(here.home, { recursive: true }); writeFileSync(link, JSON.stringify({ url: "http://127.0.0.1:9", secret: "x", account: "user_1", email: "me@example.com" }));
  assert.match(here.task(root), /toscanini-dev/);
  assert.deepEqual(here.shows(), { flows: [], projects: [] });
  const both = known(), { asked } = await account(both, { broken: true });
  both.put(both.root, flowOf("Theirs", "Theirs."));
  assert.match(await both.later(both.root, "task", "start", "X", "--type", "feature", "--session", "s"), /are different\. This task uses the repository's, "Theirs"\. Tell/);
  assert.deepEqual(both.shows().flows, ["Mine"]);
  await opened(both, { every: 20 });
  const before = asked(); await until(() => asked() > before + 2);
  assert.deepEqual(both.shows().flows, ["Mine"], "an open Studio waits too");
  rmSync(link); here.task(root); here.task(root);
  assert.deepEqual(here.shows(), { flows: ["Theirs*"], projects: ["shop: Theirs"] });
});

test("a flow that comes ready stays in Studio while a repository runs it, also when the account brings other flows", async () => {
  const here = known(), hub = createHub(memoryDrive()), place = (store) => store.sync({ connect: () => ({ account: "user_1", exchange: (since, changes) => hub.exchange("user_1", since, changes, {}) }) }).now();
  const ready = () => here.studio((store) => store.flows().items.map(({ id }) => id).filter((id) => Object.hasOwn(readyFlows(), id)));
  here.put(here.root, readyFlows()["small-team"]); here.task(here.root);
  assert.deepEqual([here.shows(), ready().length], [{ flows: ["Mine"], projects: ["shop: Mine"] }, 2], "it is there already");
  // The account of the person, from a version where only the other one came ready.
  const theirs = openStore(computer().home, readyFlows()["toscanini-flow"]), store = openStore(here.home);
  try { await place(theirs); await place(store); } finally { theirs.close(); store.close(); }
  assert.ok(ready().includes("small-team"), "the repository runs it");
});

test("16: two starts at once make one project and one flow", async () => {
  const here = computer(), root = here.repository();
  here.shows();
  const start = (session) => new Promise((done) => spawn(process.execPath, ["--import", offline, cli, "task", "start", "X", "--type", "feature", "--session", session], { cwd: root, env: here.env, stdio: "ignore" }).on("close", done));
  assert.deepEqual(await Promise.all(["a", "b", "c"].map(start)), [0, 0, 0]);
  assert.deepEqual(here.shows(), { flows: ["Theirs*"], projects: ["shop: Theirs"] });
});

test("18: a flow of one project can be used in others, and the project goes on with the same text", async () => {
  const here = computer(), root = here.repository(), call = await opened(here);
  here.task(root); here.edit("Theirs", "Edited here."); here.put(root, flowOf("Second", "Second.")); here.task(root);
  const runs = () => here.studio((store) => store.projectFlow(store.projectAt(root).id).steps), before = runs();
  const flows = async () => (await call("GET", "/api/state")).body.flows, id = async (name) => (await flows()).find((flow) => flow.name === name).id;
  assert.equal((await call("PUT", `/api/shared/${await id("Theirs")}`, {})).body.project, "");
  assert.equal((await call("PUT", `/api/shared/${await id("Second")}`, {})).body.project, "");
  assert.equal((await call("PUT", `/api/shared/${await id("Second")}`, {})).status, 200, "twice is the same");
  assert.equal((await call("PUT", "/api/shared/nothing", {})).status, 404);
  assert.deepEqual(here.shows(), { flows: ["Second", "Theirs"], projects: ["shop: Theirs"] });
  const { base, changes } = here.project(root);
  assert.deepEqual([base.name, base.steps[0].agents[0].instructions, changes], ["Theirs", "Edited here.", { agents: {}, added: [] }]);
  assert.deepEqual(runs(), before);
  // The flow is for all now, so it stays when the project goes.
  here.studio((store) => store.removeProject(store.projectAt(root).id));
  assert.deepEqual(here.shows().flows, ["Second", "Theirs"]);
});

test("init on a known project lets the other flow of the repository show", () => {
  const here = known();
  here.put(here.root, flowOf("Theirs", "Theirs."));
  here.ok(here.root, "init", "--yes");
  assert.deepEqual(here.shows(), { flows: ["Mine", "Theirs*"], projects: ["shop: Mine"] });
});

test("choosing the arrived flow in the list of the project is the same choice", () => {
  const here = known();
  here.put(here.root, flowOf("Theirs", "Theirs.")); here.task(here.root);
  here.studio((store) => { const project = store.projectAt(here.root), { id, rev, project: _, ...base } = store.flows().items.find(({ name }) => name === "Theirs"); store.saveProject(project.id, { ...project, flow: id, base, changes: {} }, project.rev); });
  assert.doesNotMatch(here.task(here.root), /Note:|updated/);
  here.edit("Theirs", "From Studio.");
  assert.match(here.task(here.root), /updated from Toscanini Studio/);
});

/** What the task runs, and the agents it has: the ones of flow.json, each with its file. */
const build = (root) => JSON.parse(read(root, ".toscanini/flow.json")).flow.steps[0].agents.map(({ id }) => id).filter((id) => existsSync(join(root, `.claude/agents/toscanini-${id}.md`)));
const addAgent = (here, name, id) => here.studio((store) => { const flow = store.flows().items.find((item) => item.name === name); flow.steps[0].agents.push(agent(id)); store.saveFlow(flow.id, flow, flow.rev); });

test("1, 9: an edit in Studio reaches the next task also when flow.json was written by hand, or came without a lock", async () => {
  for (const how of ["use", "update", "hand", "alone"]) {
    const here = ["use", "update"].includes(how) ? known() : computer(), root = here.root ?? here.repository("shop", flowOf("Theirs"));
    if (how === "hand") { here.ok(root, "init", "--yes"); here.studio((store) => store.removeProject(store.projectAt(root).id)); rmSync(here.home, { recursive: true }); }
    if (how !== "alone") here.put(root, flowOf("Theirs", "By hand."));
    here.task(root);
    if (how === "use") assert.equal((await here.uses(await opened(here), root)).status, 200);
    if (how === "update") here.ok(root, "update", "--from", "project");
    assert.deepEqual(here.shows().projects, ["shop: Theirs"], how);
    addAgent(here, "Theirs", "newone");
    const said = here.task(root);
    assert.match(said, /updated from Toscanini Studio/, how); assert.doesNotMatch(said, /by hand|Note:/, how);
    assert.match(said, /toscanini-newone/, how);
    assert.deepEqual(build(root), ["dev", "newone"], how);
    assert.doesNotMatch(here.task(root), /by hand|Note:|updated/, how);
    assert.match(here.ok(root, "update"), /up to date/, how);
    assert.deepEqual(build(root), ["dev", "newone"], how);
  }
});

test("9: a flow.json that somebody changes by hand after that stays, and nothing goes over it", () => {
  const here = computer(), root = here.repository();
  here.task(root); addAgent(here, "Theirs", "newone");
  here.put(root, flowOf("Theirs", "By hand."));
  assert.match(here.task(root), /are different/);
  assert.match(read(root, ".toscanini/flow.json"), /By hand\./);
});

/** What the person set in Studio only: a folder, a test command and the types of work. */
const setUp = (here) => here.studio((store) => { const project = store.projectAt(here.root); return store.saveProject(project.id, { ...project, areas: [{ dir: "api", technology: "laravel" }], tests: [{ dir: "api", command: "composer test" }], types: ["feature", "bug-fix"] }, project.rev); });
const LOST = ["folder api: laravel", "tests of api: composer test", "types of work: New feature, Bug fix"];
const theirs = { areas: [{ dir: "web", technology: "react" }], tests: [{ dir: "web", command: "npm test" }], types: ["feature"] };

test("9: Use it here says which folders, types and test commands it replaces, and takes nothing that was not shown", async () => {
  const here = known(), call = await opened(here);
  setUp(here); here.put(here.root, flowOf("Theirs", "Theirs."), theirs); here.task(here.root);
  // The task brings to Studio the folders that only the repository has.
  const { id, areas } = here.project(here.root);
  assert.deepEqual((await call("GET", "/api/activity")).body[id].repository.replaces, LOST);
  const refused = await here.uses(call, here.root, { replaces: LOST.slice(1) });
  assert.deepEqual([refused.status, refused.body.error, here.project(here.root).areas], [400, "This project changed since you looked. Look at it and choose again", areas]);
  const used = await here.uses(call, here.root);
  assert.deepEqual([used.status, used.body.areas, used.body.tests, used.body.types], [200, theirs.areas, theirs.tests, theirs.types]);
  assert.deepEqual([used.body.out?.areas ?? [], used.body.out?.tests ?? []], [[], []], "the person took none of them out");
});

test("9: update --from project prints what it replaces in Studio, and only once", () => {
  const here = known();
  setUp(here); here.put(here.root, flowOf("Theirs", "Theirs."), theirs);
  const said = here.ok(here.root, "update", "--from", "project");
  for (const line of LOST) assert.ok(said.includes(`- ${line}\n`), said);
  const { areas, tests, types, out } = here.project(here.root);
  assert.deepEqual([areas, tests, types, out?.areas ?? [], out?.tests ?? []], [theirs.areas, theirs.tests, theirs.types, [], []]);
  assert.doesNotMatch(here.ok(here.root, "update", "--from", "project"), /folder|tests of|types of work/);
});

test("9: what the person took out before stays taken out after the choice", () => {
  const here = known();
  setUp(here); here.studio((store) => { const project = store.projectAt(here.root); store.saveProject(project.id, { ...project, areas: [], tests: [] }, project.rev); });
  here.put(here.root, flowOf("Theirs", "Theirs."), { areas: theirs.areas });
  here.ok(here.root, "update", "--from", "project");
  assert.deepEqual(here.project(here.root).out.areas, [{ dir: "api", technology: "laravel" }]);
});

test("10: Use it here keeps an older text of a shared flow, and what was changed only in the project", async () => {
  for (const change of ["older", "only here"]) {
    const here = known(), call = await opened(here);
    if (change === "older") here.edit("Mine", "Newer.");
    else here.studio((store) => { const project = store.projectAt(here.root); store.saveProject(project.id, { ...project, changes: { agents: { dev: { instructions: "Only here." } }, added: [] } }, project.rev); });
    here.put(here.root, flowOf("Theirs", "Theirs.")); here.task(here.root);
    assert.equal((await here.uses(call, here.root)).status, 200);
    assert.deepEqual(here.shows(), { flows: ["Mine", "Mine, as shop had it*", "Theirs*"], projects: ["shop: Theirs"] });
    here.studio((store) => assert.equal(store.flows().items.find(({ name }) => name.includes("as shop")).steps[0].agents[0].instructions, change === "older" ? "Do dev." : "Only here."));
  }
});

test("7, 11: two branches of one folder take turns, and Studio always shows the one that runs", () => {
  const here = known(), names = () => here.shows().flows;
  for (const branch of ["a", "b"]) { here.git(here.root, "checkout", "-q", "-b", branch, "main"); here.put(here.root, flowOf(branch, `${branch}.`)); }
  for (const branch of ["a", "b", "a", "b", "a"]) { here.git(here.root, "checkout", "-q", branch); here.task(here.root); assert.deepEqual(names(), ["Mine", `${branch}*`].sort()); }
  here.studio((store) => store.removeFlow(store.flows().items.find(({ name }) => name === "a").id));
  here.task(here.root);
  assert.deepEqual(names(), ["Mine"], "the person deleted this one");
  here.git(here.root, "checkout", "-q", "main"); here.task(here.root);
  assert.deepEqual(names(), ["Mine"]);
});

test("the flow that takes the place of another in the account does not get what that one ran before and after", async () => {
  const here = known(), { web, meet } = await account(here), first = flowOf("Theirs", "One.");
  first.steps[0].after = { tests: true }; first.steps[0].agents[0].before = { text: "Before." };
  let count = 0;
  const task = () => here.later(here.root, "task", "start", "X", "--type", "feature", "--session", `s${count += 1}`);
  here.put(here.root, first); await task(); await meet();
  const sides = (store) => { const [step] = store.flows().items.find(({ name }) => name === "Theirs").steps; return [step.agents[0].instructions, step.after, step.agents[0].before]; };
  assert.deepEqual(sides(web), ["One.", { tests: true }, { text: "Before." }]);
  here.put(here.root, flowOf("Theirs", "Two.")); await task(); await meet();
  assert.deepEqual(sides(web), ["Two.", undefined, undefined]);
  await task();
  assert.deepEqual(here.studio(sides), ["Two.", undefined, undefined]);
  assert.deepEqual(here.shows().flows, ["Mine", "Theirs*"]);
});

test("the product itself sends to the web what came: a task, an open Studio, and update --from project", async () => {
  const here = known(), web = await account(here);
  // On a slow computer the account may not answer in time, and then the next command sends it.
  let count = 0;
  const sends = (command, there) => until(async () => { await here.later(here.root, ...command()); return there(await web.shows()); });
  here.put(here.root, flowOf("Task", "Task."));
  await sends(() => ["task", "start", "X", "--type", "feature", "--session", `s${count += 1}`], ({ flows }) => flows.includes("Task*"));
  assert.deepEqual(await web.shows(), { flows: ["Mine", "Task*"], projects: ["shop: Mine"] });
  await sends(() => ["update", "--from", "project"], ({ projects }) => projects.includes("shop: Task"));
  assert.deepEqual((await web.shows()).projects, ["shop: Task"]);
  await opened(here, { every: 20 });
  here.put(here.root, flowOf("Open", "Open."));
  await until(async () => (await web.shows()).flows.includes("Open*"));
});

test("12: a project taken out stays out also for a task in a worktree of it", () => {
  const here = computer(), root = here.repository(), tree = join(here.top, "tree");
  here.task(root); here.studio((store) => store.removeProject(store.projectAt(root).id));
  here.git(root, "worktree", "add", "-q", "-b", "other", tree);
  here.task(tree); here.talk(tree);
  assert.deepEqual(here.shows(), { flows: [], projects: [] });
});

test("a worktree of a project in a subfolder follows that project, and gets what changes in Studio", () => {
  const here = computer(), root = here.repository("shop"), api = join(root, "packages/api"), tree = join(here.top, "tree");
  here.put(api, flowOf("Api", "Api."));
  here.task(root); here.task(api);
  here.git(root, "worktree", "add", "-q", "-b", "other", tree);
  here.edit("Api", "From Studio.");
  assert.match(here.task(join(tree, "packages/api")), /updated from Toscanini Studio/);
  assert.match(using(here, join(tree, "packages/api")), /From Studio\./);
  assert.deepEqual(here.shows(), { flows: ["Api*", "Theirs*"], projects: ["api: Api", "shop: Theirs"] });
});

test("12, 14: init in a project inside a repository, or under it, connects that one and not the top", () => {
  const here = computer(), root = here.repository("mono", null), api = join(root, "packages/api");
  here.put(api, flowOf("Api", "Api.")); mkdirSync(join(api, "src")); mkdirSync(join(root, "docs"));
  here.task(api); here.studio((store) => store.removeProject(store.projectAt(api).id)); here.task(api);
  assert.deepEqual(here.shows().projects, []);
  here.ok(join(api, "src"), "init", "--yes");
  assert.deepEqual([here.shows(), here.project(api).name, existsSync(join(root, ".toscanini")), existsSync(join(api, "src/.toscanini"))], [{ flows: ["Api*"], projects: ["api: Api"] }, "api", false, false]);
  // A folder without a flow of its own is still the repository's.
  here.ok(join(root, "docs"), "init", "--yes");
  assert.deepEqual(here.studio((store) => store.projects().items.map(({ path }) => path).sort()), [root, api]);
  const second = computer(), other = join(second.repository("mono", null), "packages/api");
  second.put(other, flowOf("Api", "Api."));
  const first = second.studio((store) => store.useProject({ path: mkdtempSync(join(second.top, "first-")), name: "Api" }));
  const db = new Database(join(second.home, "toscanini.db")); db.exec("DELETE FROM records WHERE kind = 'folder'"); db.close();
  assert.match(second.task(other), /Studio has a project called "Api", from another computer/);
  second.ok(other, "init", "--yes", "--project", "Api");
  assert.equal(second.project(other).id, first.id);
  assert.equal(second.studio((store) => store.projects().items.length), 1);
});

test("init --flow in an unknown worktree adds its main checkout", () => {
  const here = computer(), root = here.repository("shop", null), tree = join(here.top, "tree");
  here.studio((store) => store.createFlow(flowOf("Mine")));
  here.git(root, "worktree", "add", "-q", "-b", "other", tree);
  here.ok(tree, "init", "--flow", "Mine", "--yes");
  assert.deepEqual(here.studio((store) => store.projects().items.map(({ path }) => path)), [root]);
});

test("update --from project --dry-run changes nothing in Studio, nor in the memory of this computer", () => {
  const here = known(), all = () => [here.shows(), here.project(here.root), read(here.home, "applied.json"), here.changed(here.root)];
  setUp(here); here.put(here.root, flowOf("Theirs", "Theirs."), theirs);
  const before = all();
  here.ok(here.root, "update", "--from", "project", "--dry-run");
  assert.deepEqual(all(), before);
});

test("a teammate of another Studio does not come in with a flow", () => {
  const here = computer(), flow = flowOf("Theirs");
  flow.steps[0].agents[0].member = "someone-elsewhere";
  here.task(here.repository("shop", flow));
  const db = new Database(join(here.home, "toscanini.db")), saved = db.prepare("SELECT body FROM records WHERE kind IN ('agent', 'flow', 'project')").all().map(({ body }) => body).join("\n"); db.close();
  assert.match(saved, /Theirs/); assert.doesNotMatch(saved, /someone-elsewhere/);
});

/** A teammate in Studio, and who of the team each agent of a flow.json is. */
const mate = (here, name, more = {}) => here.studio((store) => store.createMember({ name, color: "#000000", face: "plain", about: "", skill: null, skills: {}, instructions: "", rules: [], ...more }).id);
const memberOf = (root) => JSON.parse(read(root, ".toscanini/flow.json")).flow.steps.flatMap((step) => step.agents).map(({ member }) => member);
const joins = (here, name, id, member) => here.studio((store) => { const flow = store.flows().items.find((item) => item.name === name); for (const step of flow.steps) for (const one of step.agents) if (one.id === id) one.member = member; store.saveFlow(flow.id, flow, flow.rev); });
const withMate = (flow, member) => { flow.steps[0].agents[0].member = member; return flow; };

test("a teammate that this Studio does not know is no other flow, and stays in flow.json also after an edit in Studio", async () => {
  for (const how of ["init", "task", "bring in"]) {
    const here = computer(), root = here.repository("shop", withMate(flowOf("Theirs"), "ana-of-another"));
    if (how === "init") { here.ok(root, "init", "--yes"); here.git(root, "add", "."); here.git(root, "commit", "-qm", "init"); }
    if (how === "task") here.task(root);
    if (how === "bring in") assert.equal((await (await opened(here))("POST", "/api/projects", { project: { name: "shop", path: root, areas: [] } })).status, 200);
    for (const args of [["update"], ["update"], ["init", "--yes"], ["update", "--from", "project"], ["update"], ["update", "--from", "studio"], ["update"]]) assert.doesNotMatch(here.ok(root, ...args), /different|Studio uses/, `${how}: ${args.join(" ")}`);
    assert.doesNotMatch(here.task(root), /Note:|updated/, how);
    assert.deepEqual(memberOf(root), ["ana-of-another", ""], how);
    here.edit("Theirs", "From Studio.");
    assert.match(here.task(root), /updated from Toscanini Studio/, how);
    assert.match(using(here, root), /From Studio\./);
    assert.deepEqual(memberOf(root), ["ana-of-another", ""], how);
    // Also when init is what brings the change, and when this computer lost what it remembered.
    here.edit("Theirs", "By init."); here.ok(root, "init", "--yes"); here.edit("Theirs", "After init."); here.ok(root, "update");
    assert.match(using(here, root), /After init\./, how);
    rmSync(join(here.home, "applied.json"));
    assert.doesNotMatch(here.ok(root, "update"), /different/, how);
    assert.deepEqual(memberOf(root), ["ana-of-another", ""], how);
    // Who joins, takes the place of another or leaves in Studio still reaches the repository, and nobody is asked.
    const bia = mate(here, "rev"), caio = mate(here, "dev");
    for (const [id, member, now] of [["rev", bia, ["ana-of-another", bia]], ["dev", caio, [caio, bia]], ["dev", "", ["", bia]]]) {
      joins(here, "Theirs", id, member);
      assert.match(here.task(root), /updated from Toscanini Studio/, `${how}: ${id} ${member}`);
      assert.deepEqual(memberOf(root), now, how);
    }
    here.studio((store) => store.removeMember(bia));
    here.ok(root, "update");
    assert.deepEqual(memberOf(root), ["", ""], `${how}: who left the team leaves flow.json too`);
    assert.doesNotMatch(here.ok(root, "update"), /different/, how);
  }
});

test("a teammate that this Studio has, in a flow that came with an earlier text of them, is no other flow either", () => {
  const here = computer(), ana = mate(here, "dev", { instructions: "Be Ana now." }), root = here.repository("shop", withMate(flowOf("Theirs", "Be Ana.\n\nDo dev."), ana));
  here.task(root);
  for (const args of [["update"], ["init", "--yes"], ["update", "--from", "project"], ["update"], ["tests", "/ | node | npm test"], ["update"]]) {
    assert.doesNotMatch(here.ok(root, ...args), /different|Studio uses/, args.join(" "));
    assert.deepEqual(memberOf(root), [ana, ""], args.join(" "));
  }
  assert.doesNotMatch(here.task(root), /Note:/);
  assert.deepEqual(here.project(root).tests, [{ dir: "/", command: "npm test" }]);
});

test("a repository that lost only who of the team is in it is no other flow, but a teammate that joined meanwhile is not forgotten", () => {
  const { root, ...here } = known(), ana = mate(here, "dev"), bia = mate(here, "rev");
  /** What a page does: someone joins, and the project takes it. */
  const enters = (id, member) => { joins(here, "Mine", id, member); here.studio((store) => { const project = store.projectAt(root); store.saveProject(project.id, { ...project, base: store.flows().items.find(({ id: flow }) => flow === project.flow) }, project.rev); }); };
  const lost = () => here.git(root, "checkout", "HEAD", "--", ".");
  enters("dev", ana); here.ok(root, "update");
  assert.deepEqual(memberOf(root), [ana, ""]);
  lost();
  assert.doesNotMatch(here.ok(root, "update"), /different/);
  assert.deepEqual(memberOf(root), ["", ""]);
  here.ok(root, "update", "--from", "studio");
  assert.deepEqual(memberOf(root), [ana, ""]);
  // The same, and somebody joins in Studio before anything runs here. Only a person knows which one counts.
  lost(); enters("rev", bia);
  assert.match(here.task(root), /are different.*choose/);
  const out = here.run(root, ["update"]);
  assert.equal(out.status, 1); assert.match(out.stderr, /cannot tell which one is newer/);
  here.ok(root, "update", "--from", "studio");
  assert.deepEqual(memberOf(root), [ana, bia]);
});

test("a teammate of another Studio does not pass to another flow with an agent of the same id", () => {
  const here = computer(), root = here.repository("shop", withMate(flowOf("Theirs"), "ana-of-another"));
  here.studio((store) => store.createFlow(flowOf("Mine")));
  here.ok(root, "init", "--flow", "Mine", "--yes", "--force");
  assert.match(read(root, ".toscanini/flow.json"), /"name": "Mine"/);
  assert.deepEqual(memberOf(root), ["", ""]);
  assert.match(here.ok(root, "update"), /up to date/);
});

test("types 45: a teammate that this Studio has stays linked when the person takes the repository's flow, and the person hears who does not", async () => {
  for (const how of ["page", "command"]) {
    const { root, ...here } = known(), ana = mate(here, "Ana", { instructions: "Be Ana.", rules: [{ level: "block", text: "Small." }] }), bia = mate(here, "Bia");
    /** Another developer's commit, with the text the repository has. */
    const theirs = (work) => { const saved = JSON.parse(read(root, ".toscanini/flow.json")), agents = saved.flow.steps.flatMap((step) => step.agents); work(agents); here.put(root, saved.flow); };
    const team = (id, change) => here.studio((store) => { const member = store.team().items.find((one) => one.id === id); store.saveMember(id, { ...member, ...change }, member.rev); });
    const call = how === "page" ? await opened(here) : null, shown = async () => (await call("GET", "/api/activity")).body[here.project(root).id].repository.replaces;
    const take = async () => { if (how === "command") return here.ok(root, "update", "--from", "project"); const list = await shown(); assert.equal((await here.uses(call, root)).status, 200); return list.join("\n"); };
    joins(here, "Mine", "dev", ana); joins(here, "Mine", "rev", bia);
    here.studio((store) => { const project = store.projectAt(root); store.saveProject(project.id, { ...project, base: store.flows().items.find(({ id }) => id === project.flow) }, project.rev); });
    here.ok(root, "update"); here.git(root, "add", "."); here.git(root, "commit", "-qm", "team");
    assert.deepEqual(memberOf(root), [ana, bia]);
    // The text of Bia's agent is another one there, and the one of Ana is as she is.
    theirs(([, rev]) => { rev.about = "Reads twice."; });
    const said = await take();
    assert.match(said, /teammate: Bia \(this agent is not the one of your team in the repository/, how);
    assert.doesNotMatch(said, /Ana/, how);
    assert.match(here.studio((store) => JSON.stringify(store.projectFlow(store.projectAt(root).id))), /Reads twice\./, "the text of the repository stays");
    team(ana, { instructions: "Be Ana, always." });
    assert.match(here.task(root), /updated from Toscanini Studio/, how);
    assert.match(using(here, root), /Be Ana, always\.\n\nDo dev\./, how);
    assert.match(here.ok(root, "update"), /up to date/, how);
    // Another version comes: the one before, that nobody edited, is in use, and Ana is still Ana with a text of this place.
    here.git(root, "add", "."); here.git(root, "commit", "-qm", "ana");
    theirs(([dev]) => { dev.instructions = "Be Ana, always.\n\nDo dev slowly."; });
    assert.equal(/teammate/.test(await take()), false, how);
    team(ana, { instructions: "Be Ana again." });
    here.task(root);
    assert.match(using(here, root), /Be Ana again\.\n\nDo dev slowly\./, how);
  }
});

test("types 45: a flow that came and nobody uses gives its place to the next one also after a teammate in it changed", () => {
  const { root, ...here } = known(), ana = mate(here, "Ana", { instructions: "Be Ana." });
  const theirs = (text) => { const flow = flowOf("Theirs", text); Object.assign(flow.steps[0].agents[0], { name: "Ana", member: ana }); here.put(root, flow); here.task(root); };
  theirs("Be Ana.\n\nOne.");
  here.studio((store) => { const [member] = store.team().items; store.saveMember(ana, { ...member, instructions: "Be Ana, always." }, member.rev); });
  theirs("Be Ana, always.\n\nTwo.");
  assert.deepEqual(here.shows().flows, ["Mine", "Theirs*"]);
  assert.equal(here.studio((store) => store.flows().items.find(({ name }) => name === "Theirs").steps[0].agents[0].instructions), "Two.");
  theirs("Be Ana.\n\nOne.");
  assert.deepEqual(here.shows().flows, ["Mine", "Theirs*"], "the one before can come back");
});

test("both sides that took away what ran after a step say the same, and nobody chooses", () => {
  const flow = flowOf("Mine"); flow.steps[0].after = { check: "true" };
  const { root, ...here } = known(flow);
  // Another developer has a version that never had it, and here it was taken away in Studio.
  const bare = JSON.parse(read(root, ".toscanini/flow.json")); delete bare.flow.steps[0].after; delete bare.flow.around;
  here.studio((store) => { const now = store.flows().items.find(({ name }) => name === "Mine"); delete now.steps[0].after; const { rev, ...base } = store.saveFlow(now.id, now, now.rev, true), project = store.projectAt(root); store.saveProject(project.id, { ...project, base: { ...base, rev } }, project.rev, true); });
  writeFileSync(join(root, ".toscanini/flow.json"), `${JSON.stringify(bare, null, 2)}\n`);
  assert.doesNotMatch(here.task(root), /different/);
  assert.doesNotMatch(here.ok(root, "update"), /different/);
});

test("a teammate of another Studio stays in flow.json on the bench too", () => {
  const flow = withMate(flowOf("Theirs"), "ana-of-another"); flow.bench = [agent("spare", { member: "leo-of-another" })];
  const here = computer(), root = here.repository("shop", flow), bench = () => JSON.parse(read(root, ".toscanini/flow.json")).flow.bench.map(({ member }) => member);
  here.task(root); here.edit("Theirs", "From Studio.");
  assert.match(here.task(root), /updated from Toscanini Studio/);
  assert.deepEqual([memberOf(root), bench()], [["ana-of-another", ""], ["leo-of-another"]]);
});

test("this computer remembers the last 200 flows a project had", () => {
  const here = known(), { id } = here.project(here.root), old = flowOf("Old", "Old.");
  const come = (more) => here.studio((store) => { store.sawFlow(id, old); store.sawFlow(id, ...Array.from({ length: more }, (_, at) => flowOf("Other", `${more} ${at}.`))); return store.arrive({ path: here.root, config: projectConfig({ flow: old, areas: [] }) }).news; });
  assert.deepEqual([come(199), come(200)], [false, true]);
});

test("9: update --from project says what it replaces also when it was changed on the web, and did not come here yet", async () => {
  const here = known(), { web, meet } = await account(here), update = () => here.later(here.root, "update", "--from", "project");
  here.studio((store) => { const project = store.projectAt(here.root); store.saveProject(project.id, { ...project, areas: theirs.areas, tests: theirs.tests }, project.rev); });
  await here.later(here.root, "update"); await meet();
  assert.doesNotMatch(await update(), /Studio uses/, "both are equal");
  await meet();
  const [project] = web.projects().items;
  web.saveProject(project.id, { ...project, tests: [{ dir: "web", command: "npm run all" }], types: ["feature"], changes: { agents: { dev: { instructions: "From the web." } }, added: [] } }, project.rev); await meet();
  const said = await update();
  for (const text of ["Studio uses the repository's flow for \"shop\" too. What it had there stays in Studio as \"Mine, as shop had it\"", "- tests of web: npm run all\n", "- types of work: New feature\n"]) assert.ok(said.includes(text), said);
  assert.doesNotMatch(await update(), /Studio uses/);
  // A flow only for this project stays in Studio as it is there, so nothing is kept or replaced, but the project leaves it.
  await meet();
  here.put(here.root, flowOf("Theirs", "Theirs."), theirs); await update(); await meet();
  const flow = web.flows().items.find(({ name }) => name === "Theirs"); flow.steps[0].agents[0].instructions = "From the web.";
  web.saveFlow(flow.id, flow, flow.rev); await meet();
  assert.match(await update(), /Studio uses the repository's flow for "shop" too\.\n/);
});

const go = { areas: [{ dir: "api", technology: "go" }], tests: [{ dir: "api", command: "go test ./..." }] }, web = { areas: theirs.areas, tests: theirs.tests };
const has = (here) => { const { areas, tests, out } = here.project(here.root); return { areas, tests, out: [out?.areas ?? [], out?.tests ?? []] }; };
const ASKS = /(are|is) different[^]*--from studio.*--from project/;
const both = { areas: [...go.areas, ...web.areas], tests: [...go.tests, ...web.tests] };
/** Somebody of the team adds the folder web to the flow that the repository has. */
const brought = (root, here) => { const file = join(root, ".toscanini/flow.json"), config = JSON.parse(read(file)); config.areas.push(...web.areas); config.tests = [...(config.tests ?? []), ...web.tests]; writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`); here.git(root, "add", "."); here.git(root, "commit", "-qm", "web again"); };
/** The person changes an agent only in this project. */
const only = (here, instructions) => here.studio((store) => { const project = store.projectAt(here.root); store.saveProject(project.id, { ...project, changes: { agents: { dev: { instructions } }, added: [] } }, project.rev); });
/** "shop" follows Mine, with the folder web, and so does an older branch, `old`. Then main got Theirs, with api, and the person chose that. */
async function chose(how, place) {
  const here = known(), old = place === "worktree" ? join(here.top, "old") : here.root;
  here.studio((store) => { const project = store.projectAt(here.root); store.saveProject(project.id, { ...project, ...web }, project.rev); });
  here.ok(here.root, "update"); here.git(here.root, "add", "."); here.git(here.root, "commit", "-qm", "web");
  if (place === "worktree") here.git(here.root, "worktree", "add", "-q", "-b", "old", old); else here.git(here.root, "branch", "old");
  here.put(here.root, flowOf("Theirs", "Theirs."), go); here.task(here.root);
  if (how === "button") assert.equal((await here.uses(await opened(here), here.root)).status, 200); else here.ok(here.root, "update", "--from", "project");
  // The files of the agents follow with the next task, and are committed so that Git can change the branch.
  here.task(here.root); here.ok(here.root, "update"); here.git(here.root, "add", "."); here.git(here.root, "commit", "-qm", "chosen", "--allow-empty");
  const on = (branch, work) => { if (place !== "worktree") here.git(here.root, "checkout", "-q", branch); return work(branch === "old" ? old : here.root); };
  return { ...here, on };
}

test("9: folders and tests that the choice replaced do not come back with an older branch or worktree", async () => {
  for (const how of ["button", "command"]) for (const place of ["worktree", "branch"]) {
    const here = await chose(how, place), flow = () => read(here.root, ".toscanini/flow.json"), before = flow(), which = `${how}, ${place}`;
    assert.deepEqual(has(here), { ...go, out: [[], []] }, which);
    for (let turn = 0; turn < 2; turn += 1) {
      here.on("old", (root) => { assert.match(here.task(root), ASKS, which); assert.match(here.run(root, ["update"]).stderr, ASKS, which); here.ok(root, "init", "--yes"); assert.equal(here.changed(root), "", which); });
      assert.deepEqual(has(here), { ...go, out: [[], []] }, which);
      here.on("main", here.task);
      assert.deepEqual([has(here), flow()], [{ ...go, out: [[], []] }, before], which);
    }
  }
});

test("9: a replaced folder is back when the person puts it back, or the repository they chose brings it, or an older branch says something else", async () => {
  const put = await chose("command", "worktree");
  put.studio((store) => { const project = store.projectAt(put.root); store.saveProject(project.id, { ...project, areas: [...go.areas, ...web.areas] }, project.rev); });
  put.on("main", put.task);
  assert.deepEqual(JSON.parse(read(put.root, ".toscanini/flow.json")).areas, [...go.areas, ...web.areas]);
  put.on("old", put.task);
  assert.deepEqual(has(put), { areas: [...go.areas, ...web.areas], tests: go.tests, out: [[], []] }, "only what the person put back");

  const brings = await chose("command", "worktree");
  brings.put(brings.root, flowOf("Theirs", "Theirs."), both); brings.on("main", brings.task);
  assert.deepEqual(has(brings), { ...both, out: [[], []] });

  const back = await chose("command", "worktree");
  back.on("old", (root) => back.ok(root, "update", "--from", "project"));
  assert.deepEqual([has(back), back.shows().projects], [{ ...web, out: [[], []] }, ["shop: Mine"]]);
  back.on("main", back.task);
  assert.deepEqual(has(back), { ...web, out: [[], []] }, "now it is the other one that was replaced");

  const other = await chose("command", "worktree");
  other.on("old", (root) => { other.put(root, flowOf("Mine"), { areas: [{ dir: "web", technology: "vue" }] }); other.task(root); });
  assert.deepEqual(has(other).areas, [...go.areas, { dir: "web", technology: "vue" }]);
});

test("9: folders replaced by the ones of the same flow do not come back with an older worktree either", () => {
  const earlier = { areas: [{ dir: "api", technology: "python" }, ...web.areas], tests: [{ dir: "api", command: "pytest" }, ...web.tests] };
  for (const [which, before, now] of [
    ["both", web, go],
    ["only folders", { areas: web.areas }, { areas: go.areas }],
    ["only tests", { ...both, tests: web.tests }, { ...both, tests: go.tests }],
    ["another technology", { areas: earlier.areas }, { areas: go.areas }],
    ["another command", { ...both, tests: earlier.tests }, { ...both, tests: go.tests }],
  ]) {
    const here = known(), old = join(here.top, "old");
    here.studio((store) => { const project = store.projectAt(here.root); store.saveProject(project.id, { ...project, ...before }, project.rev); });
    here.ok(here.root, "update"); here.git(here.root, "add", "."); here.git(here.root, "commit", "-qm", "before");
    here.git(here.root, "worktree", "add", "-q", "-b", "old", old);
    here.put(here.root, flowOf("Mine"), now); here.ok(here.root, "update", "--from", "project");
    here.task(old); here.task(here.root);
    assert.deepEqual(has(here), { areas: now.areas, tests: now.tests, out: [[], []] }, which);
  }
});

/** "shop" follows Mine with `before`, and so does an older worktree, `old`. Then main got the same flow, with `now`, and the person chose that.
    With `again` the flow of main was another one, and after the choice they picked Mine again in Studio. */
function replacedBy(before, now, again = false) {
  const here = known(), { root } = here, old = join(here.top, "old"), commit = () => { here.git(root, "add", "."); here.git(root, "commit", "-qm", "files", "--allow-empty"); };
  const save = (more) => here.studio((store) => { const project = store.projectAt(root); store.saveProject(project.id, { ...project, ...more(store) }, project.rev); });
  save(() => before); here.ok(root, "update"); commit();
  here.git(root, "worktree", "add", "-q", "-b", "old", old);
  here.put(root, flowOf(again ? "Theirs" : "Mine"), now); here.ok(root, "update", "--from", "project"); commit();
  if (again) { save((store) => { const { id, rev, project: _, ...base } = store.flows().items.find(({ name }) => name === "Mine"); return { flow: id, base, changes: {} }; }); here.task(root); commit(); }
  return { ...here, old, commit, save, says: (folder = root) => { const { areas, tests } = JSON.parse(read(folder, ".toscanini/flow.json")); return { areas, tests }; } };
}

test("9: a replaced folder that the repository gets again in the same flow is asked about, and never erased without a word", () => {
  const changed = { areas: [{ dir: "api", technology: "rust" }, ...web.areas], tests: [{ dir: "api", command: "cargo test" }, ...web.tests] };
  for (const [which, theirs, again] of [["beside api", both, false], ["Mine picked again", both, true], ["api changed", changed, false], ["api removed", web, false], ["only its folder", { ...both, tests: go.tests }, false], ["only its tests", { ...both, areas: go.areas }, false]]) for (const middle of which.startsWith("only") ? ["update"] : ["nothing", "update", "older lock"]) {
    const here = replacedBy(web, go, again), { root } = here, name = `${which}, ${middle}`;
    here.put(root, flowOf("Mine"), theirs);
    if (middle === "older lock") { const file = join(root, ".toscanini/lock.json"); writeFileSync(file, JSON.stringify({ ...JSON.parse(read(file)), toscanini: "0.0.1" })); }
    const asks = () => { assert.match(here.task(root), ASKS, name); if (middle === "update") for (const more of [[], ["--dry-run"]]) { const out = here.run(root, ["update", ...more]); assert.equal(out.status, 1, name); assert.match(out.stderr, ASKS, name); } assert.deepEqual(here.says(), theirs, name); };
    asks();
    const learned = here.run(root, ["tests", "/ | go | go vet"]);
    assert.equal(learned.status, 1, name); assert.match(learned.stderr, /nothing was kept/, name);
    assert.deepEqual(has(here), { ...go, out: [[], []] }, name);
    here.save(() => ({ types: ["feature"] })); here.edit("Mine", "Newer."); asks();
    if (middle === "update") {
      here.ok(root, "update", "--from", "studio", "--force");
      assert.deepEqual([here.says(), has(here)], [go, { ...go, out: [[], []] }], name);
    } else {
      here.ok(root, "update", "--from", "project");
      assert.deepEqual([here.says(), has(here)], [theirs, { ...theirs, out: [[], []] }], name);
    }
    assert.doesNotMatch(here.task(root), /Note:/, name); assert.match(here.ok(root, "update"), /up to date/, name);
    // The choice is over: what changes in Studio reaches the repository again.
    here.save(() => ({ types: ["feature", "bug-fix"] }));
    assert.match(here.task(root), /updated from Toscanini Studio/, name);
  }
});

test("9: an older worktree of the same flow, with a replaced folder beside the ones that stayed, brings nothing back", () => {
  const here = replacedBy(both, go), { root, old } = here;
  for (let turn = 0; turn < 2; turn += 1) for (const folder of [old, root]) {
    assert[folder === old ? "match" : "doesNotMatch"](here.task(folder), /Note:/);
    assert.deepEqual([has(here), here.says(), here.says(old)], [{ ...go, out: [[], []] }, go, both]);
  }
});

test("9: a folder that the person put back in Studio and then took out goes out of the repository, and nobody is asked", () => {
  const here = replacedBy(web, go), { root } = here;
  for (const more of [both, { types: ["feature"] }, go]) {
    here.save(() => more);
    const said = here.task(root);
    assert.match(said, /updated from Toscanini Studio/); assert.doesNotMatch(said, /Note:/);
    assert.deepEqual(here.says(), more === go ? go : both);
  }
});

test("9: a folder that says something else, or nothing, is not one that was replaced, so nobody is asked", () => {
  for (const area of [{ dir: "web", technology: "vue" }, { dir: "web", technology: "other" }, { dir: "lib", technology: "go" }]) {
    const { root, ...here } = replacedBy(web, go), name = area.technology;
    here.put(root, flowOf("Mine"), { ...go, areas: [...go.areas, area] });
    here.ok(root, "update", "--dry-run");
    assert.doesNotMatch(here.task(root), /Note:/, name); here.ok(root, "update");
    assert.deepEqual(here.project(root).areas, name === "other" ? go.areas : [...go.areas, area]);
  }
});

test("9: a folder set to Something else in Studio was not replaced by a choice, so what changes there still reaches the repository", () => {
  const other = { areas: [{ dir: "web", technology: "other" }], tests: web.tests }, other2 = { areas: [...go.areas, ...other.areas], tests: go.tests };
  for (const [which, first, then] of [["a task between", web, [other]], ["back before any task", other, [web, other]], ["with its tests out", both, [other2]], ["taken out before any task", other, [web, { areas: [], tests: web.tests }]]]) {
    const here = known(), { root } = here, says = () => JSON.parse(read(root, ".toscanini/flow.json"));
    const save = (more) => here.studio((store) => { const project = store.projectAt(root); store.saveProject(project.id, { ...project, ...more }, project.rev); });
    save(first); here.task(root);
    then.forEach(save); here.task(root);
    save({ types: ["feature"] });
    assert.match(here.task(root), /^The flow was updated from Toscanini Studio\./, which);
    assert.deepEqual([says().types, says().areas], [["feature"], then.at(-1).areas], which);
    save({ types: ["feature", "bug-fix"] });
    here.ok(root, "update"); assert.deepEqual(says().types, ["feature", "bug-fix"], which);
    here.ok(root, "tests", "/ | go | go vet"); assert.ok(says().tests.some(({ command }) => command === "go vet"), which);
  }
});

test("9: init --flow says which folders and tests of the repository go away", () => {
  const here = replacedBy(web, go), { root } = here, gone = "- folder web: react\n- tests of web: npm test\n";
  here.studio((store) => store.createFlow(flowOf("Third", "Third.")));
  here.put(root, flowOf("Mine"), both);
  assert.doesNotMatch(here.ok(root, "init", "--yes", "--flow", "Third", "--dry-run"), /goes away/, "one changed by hand stays without --force");
  for (const more of [["--dry-run"], []]) assert.ok(here.ok(root, "init", "--yes", "--flow", "Third", "--force", ...more).includes(`This is only in the repository, and goes away:\n${gone}`));
  assert.deepEqual(here.says(), go);
  assert.doesNotMatch(here.ok(root, "init", "--yes", "--flow", "Third"), /goes away/);
  writeFileSync(join(root, ".toscanini/flow.json"), "{");
  here.ok(root, "init", "--yes", "--flow", "Third", "--force"); assert.deepEqual(here.says(), go);
});

test("9: init keeps what was replaced and is in the repository, and Projects shows the other flow, also after a change in Studio", async () => {
  const here = await chose("command", "branch"), call = await opened(here);
  here.git(here.root, "checkout", "-q", "old"); here.ok(here.root, "init", "--yes");
  const before = read(here.root, ".toscanini/flow.json");
  here.edit("Theirs", "Newer.");
  here.ok(here.root, "init", "--yes");
  here.edit("Theirs", "Newest.");
  assert.match(here.task(here.root), /are different.*in Studio, in Projects/);
  assert.equal(read(here.root, ".toscanini/flow.json"), before);
  assert.equal((await call("GET", "/api/activity")).body[here.project(here.root).id].repository?.name, "Mine");
});

test("9: an older worktree with an earlier text of the flow that ran brings nothing back either, also when it has all that Studio has", () => {
  const here = known(), old = join(here.top, "old"), commit = () => { here.git(here.root, "add", "."); here.git(here.root, "commit", "-qm", "files"); };
  here.studio((store) => { const project = store.projectAt(here.root); store.saveProject(project.id, { ...project, ...both }, project.rev); });
  here.ok(here.root, "update"); commit();
  here.git(here.root, "worktree", "add", "-q", "-b", "old", old);
  only(here, "Newer."); here.ok(here.root, "update"); commit();
  here.put(here.root, flowOf("Theirs", "Theirs."), go); here.ok(here.root, "update", "--from", "project");
  here.task(old); here.task(here.root);
  assert.deepEqual(has(here), { ...go, out: [[], []] });
});

test("9: after two choices only the folders of the last one stay, also with a worktree from before both", async () => {
  const here = await chose("command", "worktree"), lib = { areas: [{ dir: "lib", technology: "go" }], tests: [{ dir: "lib", command: "go vet" }] };
  here.put(here.root, flowOf("Third", "Third."), lib); here.ok(here.root, "update", "--from", "project");
  here.on("old", here.task); here.on("main", here.task);
  assert.deepEqual(has(here), { ...lib, out: [[], []] });
});

test("9: a teammate in the flow, or a change only in the project, does not stop a folder that the repository brings again", async () => {
  for (const which of ["teammate", "change"]) {
    const here = await chose("command", "worktree");
    here.studio((store) => {
      const flow = store.flows().items.find(({ name }) => name === "Theirs");
      if (which === "change") { store.shareFlow(flow.id); return; }
      const ana = store.createMember({ name: "dev", color: "#000000", face: "plain", about: "", skill: null, skills: {}, instructions: "Be Ana.", rules: [] });
      flow.steps[0].agents[0].member = ana.id; store.saveFlow(flow.id, flow, flow.rev);
    });
    if (which === "change") only(here, "Only here.");
    here.on("main", here.task); here.git(here.root, "add", "."); here.git(here.root, "commit", "-qm", "changed");
    assert.match(read(here.root, ".toscanini/flow.json"), which === "change" ? /Only here\./ : /Be Ana\./);
    brought(here.root, here); here.on("main", here.task);
    assert.deepEqual(has(here), { ...both, out: [[], []] }, which);
  }
});

test("9: what a choice replaced stays on this computer, and the account hears only the project as it is", async () => {
  const here = await chose("command", "worktree"), { web: page, meet } = await account(here);
  await here.later(here.root, "update", "--from", "project"); await meet();
  const [{ areas, tests, out }] = page.projects().items;
  assert.deepEqual([areas, tests, out], [go.areas, go.tests, undefined]);
});

test("5: Studio hears of the flow of the repository with its version, so a page knows when its text is another one", async () => {
  const here = computer(), root = here.repository("shop", flowOf("One")), call = await opened(here);
  const now = async () => { here.task(root); const { id } = here.project(root), { repository } = (await call("GET", "/api/activity")).body[id]; return repository; };
  await now();
  here.put(root, flowOf("Two", "Two.")); const two = await now();
  here.put(root, flowOf("Three", "Three.")); const three = await now();
  assert.deepEqual([three.name, three.flow], ["Three", two.flow], "it took the same place");
  assert.ok(three.flowRev > two.flowRev);
  assert.equal(three.flowRev, here.studio((store) => store.flows().items.find(({ id }) => id === three.flow).rev));
});

test("9: a repository that says nothing of tests replaces none, and the next change in Studio reaches it", async () => {
  const here = known(), call = await opened(here);
  here.studio((store) => { const project = store.projectAt(here.root); store.saveProject(project.id, { ...project, ...web }, project.rev); });
  here.put(here.root, flowOf("Theirs", "Theirs."), { areas: go.areas }); here.task(here.root);
  const { id } = here.project(here.root), { replaces } = (await call("GET", "/api/activity")).body[id].repository;
  assert.deepEqual(replaces, ["folder web: react"]);
  assert.equal((await here.uses(call, here.root)).status, 200);
  assert.deepEqual(here.project(here.root).tests, web.tests);
  addAgent(here, "Theirs", "newone");
  assert.doesNotMatch(here.task(here.root), /Note:/);
  assert.deepEqual(build(here.root), ["dev", "newone"]);
});

test("10: what the project ran is kept also when only a flow of another project says the same", async () => {
  const here = known(), call = await opened(here), second = here.repository("second", null);
  here.edit("Mine", "Newer.");
  here.studio((store) => { const { id } = store.useProject({ path: second }); store.createFlow(flowOf("Mine"), id); });
  here.put(here.root, flowOf("Theirs", "Theirs.")); here.task(here.root);
  assert.equal((await here.uses(call, here.root)).status, 200);
  assert.deepEqual(here.shows().flows, ["Mine", "Mine*", "Mine, as shop had it*", "Theirs*"]);
});

test("9: a folder without a known technology, and all types of work, are nothing to replace", async () => {
  const here = known(), call = await opened(here);
  here.studio((store) => { const project = store.projectAt(here.root); store.saveProject(project.id, { ...project, areas: [{ dir: "x", technology: "other" }], types: project.base.types.map(({ id }) => id) }, project.rev); });
  here.put(here.root, flowOf("Theirs", "Theirs.")); here.task(here.root);
  const { id, areas, types } = here.project(here.root);
  assert.deepEqual([areas, types.length > 1], [[{ dir: "x", technology: "other" }], true]);
  assert.deepEqual((await call("GET", "/api/activity")).body[id].repository.replaces, []);
});
