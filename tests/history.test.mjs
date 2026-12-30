import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createSafeServer } from "node:https";
import { connect as connectTo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import Database from "libsql";
import { fileURLToPath, pathToFileURL } from "node:url";
import { keyFor, proxyFor, repositoryName } from "../scripts/flow/key.mjs";
import { sameCheck } from "../scripts/flow/checks.mjs";
import { SUBJECTS } from "../scripts/flow/join.mjs";
import { answer, ask, call, cancel, declare, hear, leaveOut, link, move, planFiles, readTask, record, report, save, say, says, start } from "../scripts/flow/task.mjs";
import { createStudio } from "../scripts/studio.mjs";
import { cleanFlow } from "../scripts/studio/flow.mjs";
import { agentsOver, allTasks, collect, oneTask, recordsIn } from "../scripts/studio/history.mjs";
import { fingerprint } from "../scripts/studio/computers.mjs";
import { createHub, memoryDrive } from "../scripts/studio/hub.mjs";
import { bare, cleanMiss, cleanRun, filtered, goodLinks, markFor, plain, plainLink, unlinked, withoutSecrets, withWords } from "../scripts/studio/runs.mjs";
import { sizeOf } from "../scripts/studio/limits.mjs";
import { openStore } from "../scripts/studio/store.mjs";
import { chooseTexts, loginCommand, logout, syncOf, WHAT_GOES } from "../scripts/studio/link.mjs";
import { faultIn, markOf } from "../scripts/studio/sync.mjs";
import { createWeb } from "../scripts/web.mjs";

// The tests may run on a machine that has a key of its own.
delete process.env.TOSCANINI_HISTORY_KEY;
const temporary = (name) => realpathSync(mkdtempSync(join(tmpdir(), `toscanini-${name}-`)));
const closing = [];
after(() => closing.forEach((close) => close()));
const agent = (id, more = {}) => ({ id, name: `The ${id}`, color: "#112233", face: "plain", about: "", skill: null, skills: {}, when: { technologies: null, globs: null, skips: [] }, onReject: "step:build", edits: false, instructions: "Secret way of working", rules: [], ...more });
const FLOW = cleanFlow({ schemaVersion: 1, name: "Flow", types: [{ id: "feature", name: "Feature" }], steps: [
  { id: "build", name: "Build", agents: [agent("dev", { edits: true })] }, { id: "review", name: "Review", agents: [agent("reviewer")] },
], bench: [] });

/** A computer with one project, whose tasks go through the engine. With `texts`, the person said that they go to the account too. */
function computer(hub, { texts = true } = {}) {
  const home = temporary("home"), root = temporary("project"), store = openStore(home);
  closing.push(() => store.close());
  mkdirSync(join(root, ".toscanini"));
  writeFileSync(join(root, ".toscanini", "flow.json"), JSON.stringify({ schemaVersion: 1, flow: FLOW, areas: [], types: null }));
  const project = store.useProject({ path: root, name: "Shop" }), sync = store.sync({ connect: () => ({ account: "me", exchange: (since, changes) => hub.exchange("me", since, changes) }) });
  if (texts) sync.texts(true);
  const file = (id) => join(root, ".toscanini/runtime/tasks", id, "task.json");
  const say = (task, id, verdict, text = "Fine", at = root) => record(at, task, id, { verdict, text, witnessed: true });
  /** Rejected once, then approved. */
  const run = (title, text, at = root) => { let task = start(at, { title, type: "feature" }); say(task, "dev", "approve", "Fine", at); task = move(at, task); say(task, "reviewer", "reject", text, at); task = move(at, task); say(task, "dev", "approve", "Fine", at); task = move(at, task); say(task, "reviewer", "approve", "Fine", at); return move(at, task); };
  /** Another project on the same computer, with `ran` for its tasks. */
  const more = (name) => { const path = temporary("more"); cpSync(join(root, ".toscanini", "flow.json"), join(path, ".toscanini", "flow.json")); const { id } = store.useProject({ path, name }); return { id, path, ran: (title, text) => run(title, text, path) }; };
  return { home, root, store, sync, project, file, say, run, more };
}
const place = (hub, { texts = true, ...options } = {}) => {
  const home = temporary("other"), store = openStore(home, undefined, options), sync = store.sync({ connect: () => ({ account: "me", exchange: (since, changes) => hub.exchange("me", since, changes, { whole: options.passing }) }) });
  closing.push(() => store.close());
  if (texts && !options.passing) sync.texts(true);
  return { home, store, sync };
};
const miss = (run, more = {}) => ({ run: run.id, project: "", task: run.title, title: "Two windows", level: "P2", by: "Codex", link: "https://github.com/a/b/pull/1#c1", at: new Date().toISOString(), why: "Nobody tried two windows", agents: [{ id: "reviewer", name: "The reviewer", why: "Only one window was open" }], learned: [{ text: "Always open two", done: false }], ...more });

test("a task that ran reaches the web and the other computers, with who ran and why, and without code, folders or instructions", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub);
  const task = mac.run("Login", `P1: the limit resets in ${mac.root}/app/Login.php:12.\n\n\`\`\`php\n$limit = 5;\n\`\`\`\nCount by account.\nVERDICT: REJECT`);
  assert.equal(collect(mac.store), true);
  assert.equal(collect(mac.store), false, "nothing changed since");
  mac.store.keepMiss(miss(task, { project: mac.project.id }));
  await mac.sync.now();
  for (const other of [place(hub), place(hub, { passing: true })]) {
    await other.sync.now();
    const { tasks, misses } = allTasks(other.store), [head] = tasks;
    assert.deepEqual([tasks.length, head.id, head.title, head.type, head.status, head.marks], [1, task.id, "Login", "Feature", "finished", ["passed", "back", "passed", "passed"]]);
    assert.deepEqual([misses[0].title, misses[0].agents[0].id, misses[0].learned], ["Two windows", "reviewer", [{ text: "Always open two", done: false }]]);
    const detail = oneTask(other.store, mac.project.id, task.id);
    assert.equal(detail.visits[1].agents[0].text, "P1: the limit resets in Login.php:12.\n\n[code left out]\nCount by account.");
    assert.deepEqual(detail.flow.steps.map(({ name, agents }) => [name, agents[0].name, agents[0].instructions]), [["Build", "The dev", ""], ["Review", "The reviewer", ""]]);
    assert.deepEqual(agentsOver(other.store).agents.map(({ name, ran, rejected, missed }) => [name, ran, rejected, missed]), [["The reviewer", 2, 1, 1], ["The dev", 2, 0, 0]]);
    assert.equal(oneTask(other.store, "another", task.id), null);
  }
  assert.doesNotMatch(JSON.stringify(await hub.exchange("me", 0, [])), new RegExp(`Secret way|\\$limit|${mac.root}`));
  // Here the whole text is still in the record.
  assert.match(oneTask(mac.store, mac.project.id, task.id).visits[1].agents[0].text, /\$limit/);
});

test("a task stays in the history after its record is gone, and an open one is sent once a minute at most", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), { root, store } = mac;
  let task = start(root, { title: "Slow", type: "feature" });
  assert.equal(collect(store), true);
  const kept = () => store.run(mac.project.id, task.id);
  assert.deepEqual([kept().status, kept().finished], ["open", null]);
  mac.say(task, "dev", "approve"); task = move(root, task);
  assert.equal(collect(store), false, "too soon");
  assert.equal(kept().visits.length, 1);
  // The end does not wait.
  mac.say(task, "reviewer", "approve"); task = move(root, task);
  assert.equal(collect(store), true);
  assert.deepEqual([kept().status, kept().visits.length], ["finished", 2]);
  spawnSync("rm", ["-r", join(root, ".toscanini/runtime/tasks")]);
  assert.deepEqual(allTasks(store).tasks.map(({ title }) => title), ["Slow"]);
  store.removeProject(mac.project.id);
  assert.deepEqual([store.runs(), allTasks(store).tasks], [[], []]);
});

test("the oldest task gives its place to a new one, so nothing is deleted and the account does not grow", () => {
  const { store, project, run } = computer(createHub(memoryDrive())), task = run("One", "No");
  collect(store);
  const first = store.runs()[0], day = (n) => new Date(Date.UTC(2026, 0, 1) + n * 86_400_000).toISOString();
  for (let n = 0; n < 130; n += 1) store.keepRun({ ...first, task: `t-${n}`, started: day(n), finished: day(n) });
  const kept = store.runs().map(({ task }) => task);
  assert.equal(kept.length, 120);
  assert.ok(kept.includes("t-129") && kept.includes(task.id) && !kept.includes("t-0"));
  assert.equal(store.keepRun({ ...first, task: "older", started: day(-9), finished: day(-9) }), false);
  assert.ok(!store.runs().some(({ task }) => task === "older"));
  assert.equal(project.id, first.project);
  for (let n = 0; n < 205; n += 1) store.keepMiss(miss({ id: `t-${n}`, title: "x" }, { project: project.id, at: day(n) }));
  assert.deepEqual([store.misses().length, store.misses()[0].run], [200, "t-204"]);
  const again = store.misses()[0];
  store.keepMiss({ ...miss({ id: "t-204", title: "x" }), project: project.id, title: "Said better", at: day(300) });
  assert.deepEqual([store.misses().length, store.misses()[0].id, store.misses()[0].title], [200, again.id, "Said better"], "the same address is the same problem");
});

test("copies of the same task make room before any other task does", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub, { texts: false }), task = mac.run("Login", "No"); collect(mac.store);
  const [first] = mac.store.runs(), day = (n) => new Date(Date.UTC(2027, 0, 1) + n * 3_600_000).toISOString(), id = (n) => `20270101-${String(100000 + n)}-r-abcd`, bareAt = (n, more = {}) => bare("run", { ...first, task: id(n), started: day(n), ...more });
  const send = (from, bodies) => hub.exchange("me", 0, bodies.map((body, at) => ({ kind: "run", id: `${from}-${at}`, base: 0, body: JSON.stringify(body) }))), here = () => mac.store.runs().map((run) => run.task), cloud = Array.from({ length: 60 }, (_, n) => 100 + n);
  for (let n = 1; n < 58; n += 1) mac.store.keepRun({ ...first, task: id(n), title: `Own ${n}`, started: day(n) });
  await mac.sync.now();
  // The same tasks of the cloud, with one key and then with another.
  for (const key of ["one", "two"]) await send(key, cloud.map((n) => bareAt(n))); await mac.sync.now();
  mac.store.keepRun({ ...first, task: id(300), title: "New", started: day(300) }); await mac.sync.now(); await mac.sync.now();
  assert.deepEqual([here().length, new Set(here()).size, here().includes(task.id), cloud.every((n) => here().includes(id(n)))], [119, 119, true, true], "58 from here, 60 from the cloud and the new one");
  const other = place(hub, { texts: false }); await other.sync.now(); assert.equal(other.store.runs().length, 119);
  // From here on each task counts once, and the oldest gives its place as always.
  for (let n = 301; n < 304; n += 1) mac.store.keepRun({ ...first, task: id(n), started: day(n) });
  assert.deepEqual([here().length, here().includes(id(1)), here().includes(id(3)), here().includes(id(303))], [120, false, true, true]);
});

test("the copy that makes room is never the one with the words, or with a no that others did not hear", async () => {
  for (const [first, second] of [["a", "b"], ["b", "a"]]) for (const no of [false, true]) {
    const hub = createHub(memoryDrive()), far = computer(hub), mac = place(hub), old = far.run("Login", "No"); collect(far.store); await far.sync.now();
    const [sent] = (await hub.exchange("me", 0, [])).things.filter(({ kind }) => kind === "run"), body = JSON.parse(sent.body), day = (n) => new Date(Date.UTC(2027, 0, 1) + n * 3_600_000).toISOString(), put = (id, value) => hub.exchange("me", 0, [{ kind: "run", id, base: 0, body: JSON.stringify(value) }]);
    // Its own record goes, so that the order of the ids is the one of this test.
    await hub.exchange("me", 0, [{ kind: "run", id: sent.id, base: sent.seq, body: null }]);
    await put(first, no ? { ...bare("run", body), taken: "t-1" } : body); await put(second, bare("run", body));
    await mac.sync.now(); const [run] = mac.store.runs();
    for (let n = 0; n < 119; n += 1) mac.store.keepRun({ ...run, texts: undefined, from: undefined, bare: undefined, task: `t-${n}`, started: day(n) });
    await mac.sync.now();
    const left = (await hub.exchange("me", 0, [])).things.filter(({ kind, body: text }) => kind === "run" && text && JSON.parse(text).started === body.started).map(({ body: text }) => JSON.parse(text));
    assert.deepEqual([left.length, left[0].title, left[0].taken, mac.store.runs().length], [1, no ? "Task" : "Login", no ? "t-1" : undefined, 120], `${first} ${no}`);
    assert.ok(old.id);
  }
});

test("two copies of a task that still runs both stay, so each key can write how it ended", async () => {
  for (const [first, second] of [["a", "b"], ["b", "a"]]) for (const status of ["open", "waiting"]) {
    const hub = createHub(memoryDrive()), mac = computer(hub, { texts: false }); mac.run("Login", "No"); collect(mac.store); await mac.sync.now();
    const [run] = mac.store.runs(), day = (n) => new Date(Date.UTC(2027, 0, 1) + n * 3_600_000).toISOString(), id = (n) => `20270101-${String(100000 + n)}-r-abcd`, now = (state) => JSON.stringify(bare("run", { ...run, task: id(500), started: day(500), status: state, finished: state === "finished" ? day(501) : null }));
    for (const name of [first, second]) {
      const { done: [{ seq }] } = await hub.exchange("me", 0, [{ kind: "run", id: name, base: 0, body: now(status) }]);
      assert.equal(await hub.addComputer(`key-${name}`, { account: "me", email: "", name: "Shop", at: day(0), project: run.project, kept: JSON.stringify([{ kind: "run", name: id(500), id: name, seq, date: Date.parse(day(500)) }]) }), "");
    }
    await mac.sync.now();
    for (let n = 0; n < 125; n += 1) mac.store.keepRun({ ...run, task: id(n), started: day(n) });
    await mac.sync.now();
    for (const name of [first, second]) assert.deepEqual(await hub.add(`key-${name}`, "me", [{ kind: "run", name: id(500), date: Date.parse(day(500)), body: now("finished") }]), ["kept"], `${first} ${status} ${name}`);
    await mac.sync.now(); assert.deepEqual(allTasks(mac.store).tasks.filter(({ id: task }) => task === id(500)).map((task) => task.status), ["finished"]);
    // Now that both ended, one of them is spare and makes room.
    mac.store.keepRun({ ...run, task: id(200), started: day(200) }); assert.equal(mac.store.runs().filter(({ task }) => task === id(500)).length, 1);
  }
});

/** A computer whose account has two copies of the task of hour 500, "a" and "b", each as it says. `others(from, to)` adds a task for each hour. */
async function twoCopies(a, b) {
  const hub = createHub(memoryDrive()), mac = computer(hub, { texts: false }), day = (n) => new Date(Date.UTC(2027, 0, 1) + n * 3_600_000).toISOString(), id = (n) => `20270101-${String(100000 + n)}-r-abcd`;
  mac.run("Login", "No"); collect(mac.store); await mac.sync.now();
  const [run] = mac.store.runs(), [first] = (await hub.exchange("me", 0, [])).things.filter(({ kind }) => kind === "run"), base = { ...run, status: "finished", finished: day(501) };
  // The task they are made from goes, so that only the two and the others count.
  await hub.exchange("me", 0, [{ kind: "run", id: first.id, base: first.seq, body: null }, ...Object.entries({ a, b }).map(([name, more]) => ({ kind: "run", id: name, base: 0, body: JSON.stringify(bare("run", { ...base, task: id(500), started: day(500), ...more })) }))]);
  await mac.sync.now();
  const keep = (n) => mac.store.keepRun({ ...base, task: id(n), started: day(n) });
  return { mac, id, keep, others: (from, to) => { for (let n = from; n <= to; n += 1) keep(n); }, left: async () => { await mac.sync.now(); return (await hub.exchange("me", 0, [])).things.filter(({ kind, id: name, body }) => kind === "run" && ["a", "b"].includes(name) && body && JSON.parse(body).task === id(500)).map(({ id: name }) => name).sort(); } };
}

test("of a finished copy and an open one of the oldest task the open one goes first", async () => {
  const open = { status: "open", finished: null };
  for (const [a, b, stays] of [[{}, open, "a"], [open, {}, "b"]]) {
    const { others, left, mac, id } = await twoCopies(a, b); others(501, 619);
    assert.deepEqual([mac.store.runs().length, mac.store.runs().filter(({ task }) => task === id(500)).map(({ status }) => status), await left()], [120, ["finished"], [stays]]);
  }
});

test("a copy that says the texts were taken out is not spare, also when the other one went further", async () => {
  const visit = { step: "build", state: "passed", worked: 1, waited: 0, agents: [], out: [], answers: [] };
  const { others, left } = await twoCopies({ taken: "t-1", visits: [visit] }, { visits: [visit, visit] });
  assert.deepEqual(await left(), ["a", "b"]); others(1, 125);
  assert.deepEqual(await left(), ["a", "b"]);
});

test("a spare copy gives its place also to a task that is older than all the others", async () => {
  const { others, keep, mac, id } = await twoCopies({}, {}); others(2, 119);
  assert.equal(mac.store.runs().length, 120); keep(1);
  const tasks = mac.store.runs().map(({ task }) => task); assert.deepEqual([tasks.length, tasks.includes(id(1)), tasks.filter((task) => task === id(500)).length], [120, true, 1]);
});

test("a spare copy makes room without the last no on the web getting lost, also when marked tasks leave with it", async () => {
  // Two copies of the task of hour 500, two marked tasks that are the oldest, and enough others to be over the limit or just at it.
  for (const [many, left, marked] of [[119, 0, "t-2-bb"], [116, 2, undefined]]) {
    const hub = createHub(memoryDrive()), mac = computer(hub, { texts: false }), day = (n) => new Date(Date.UTC(2027, 0, 1) + n * 3_600_000).toISOString(), id = (n) => `20270101-${String(100000 + n)}-r-abcd`;
    const far = computer(createHub(memoryDrive())); far.run("Login", "No"); collect(far.store);
    const at = (n, more = {}) => JSON.stringify({ ...bare("run", { ...far.store.runs()[0], project: mac.project.id, task: id(n), started: day(n), finished: day(n) }), ...more });
    await mac.sync.now(); const bodies = [at(500), at(500), at(1, { taken: "t-2-bb" }), at(2, { taken: "t-1-aa" }), ...Array.from({ length: many }, (_, n) => at(10 + n))];
    await hub.exchange("me", 0, bodies.map((body, n) => ({ kind: "run", id: `r-${n}`, base: 0, body }))); await mac.sync.now();
    mac.store.keepRun({ ...JSON.parse(at(600)), bare: undefined, title: "New" });
    assert.equal(mac.store.runs().length, 120);
    await mac.sync.now(); const runs = (await hub.exchange("me", 0, [])).things.filter(({ kind, body }) => kind === "run" && body).map(({ body }) => JSON.parse(body)), of = (n) => runs.filter(({ task }) => task === id(n));
    assert.deepEqual([runs.length, of(500).length, of(1).length + of(2).length, of(600)[0].taken], [120, 1, left, marked], `${many}`);
  }
});

test("the same task changed in two places asks nobody, and one deleted with its project does not come back alone", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), web = place(hub, { passing: true });
  mac.run("Login", "No"); collect(mac.store); await mac.sync.now(); await web.sync.now();
  const other = place(hub); await other.sync.now();
  const run = other.store.runs()[0];
  other.store.keepRun({ ...run, title: "From the other" }); await other.sync.now();
  mac.store.keepRun({ ...run, title: "From here" }); await mac.sync.now();
  assert.deepEqual([mac.store.runs().map(({ title }) => title), mac.store.kept(), mac.sync.status().problem], [["From here"], [], ""], "what was written here stays here");
  await web.sync.now();
  // On the web the project goes, with what ran in it, while it changes here.
  web.store.removeProject(mac.project.id); await web.sync.now();
  mac.store.keepRun({ ...mac.store.runs()[0], title: "Later" });
  await mac.sync.now(); await other.sync.now();
  for (const { store } of [mac, other]) assert.deepEqual([store.projects().items.length, store.runs().length], [0, 0]);
  assert.equal(collect(mac.store), false);
});

test("an earlier version on the same computer, as in the Mac app, takes nothing out of the account and hides nothing", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub);
  const task = mac.run("Login", "No"); collect(mac.store); mac.store.keepMiss(miss(task, { project: mac.project.id })); await mac.sync.now(); await other.sync.now();
  const [run] = other.store.runs(), db = new Database(join(mac.home, "toscanini.db")); closing.push(() => db.close());
  // It deletes from the account what has a mark there and is of a kind it does not know.
  assert.deepEqual(db.prepare("SELECT DISTINCT kind FROM marks WHERE kind IN ('run', 'miss')").all(), []);
  // What arrives while it syncs is passed by, and the number moves on.
  other.store.keepRun({ ...run, task: "meanwhile" }); await other.sync.now();
  const { seq } = await hub.exchange("me", 0, []), asked = [];
  db.prepare("UPDATE notes SET value = ? WHERE name = 'since'").run(String(seq));
  const sync = mac.store.sync({ connect: () => ({ account: "me", exchange: (since, changes) => { asked.push(since); return hub.exchange("me", since, changes); } }) });
  await sync.now(); await sync.now();
  assert.deepEqual([mac.store.runs().length, mac.store.misses().length, asked[0] < seq, asked.at(-1) >= seq], [2, 1, true, true]);
  // The first time after an upgrade there is no number of its own.
  db.exec("DELETE FROM notes WHERE name = 'heard'; DELETE FROM run_marks; DELETE FROM records WHERE kind IN ('run', 'miss')");
  await sync.now();
  assert.deepEqual([mac.store.runs().length, mac.store.misses().length], [2, 1]);
  // It entered another account: the history goes there too, and nothing is deleted.
  db.exec("DELETE FROM marks; UPDATE notes SET value = 'you' WHERE name = 'account'; UPDATE notes SET value = '' WHERE name = 'copy'; UPDATE notes SET value = '0' WHERE name = 'since'"); 
  await mac.store.sync({ connect: () => ({ account: "you", exchange: (since, changes) => hub.exchange("you", since, changes) }) }).now();
  const bodies = (await hub.exchange("you", 0, [])).things.filter(({ kind }) => kind === "run" || kind === "miss").map(({ body }) => body !== null);
  assert.deepEqual(bodies, [true, true, true]);
});

test("Studio on a computer tells each task once, and what each agent did in all of them", async () => {
  const mac = computer(createHub(memoryDrive()));
  mac.run("Login", "No");
  const server = createStudio({ home: mac.home, userHome: mac.home });
  await new Promise((done) => server.listen(0, "127.0.0.1", done)); closing.push(() => server.close());
  const get = async (path) => (await fetch(`http://127.0.0.1:${server.address().port}${path}`)).json();
  assert.deepEqual((await get("/api/history")).tasks.map(({ title }) => title), ["Login"]);
  collect(mac.store);
  assert.equal((await get("/api/history")).tasks.length, 1, "the record and the copy are the same task");
  assert.deepEqual([(await get(`/api/eval?project=${mac.project.id}`)).agents.length, (await get("/api/eval?project=none")).tasks, (await get("/api/eval")).tasks], [2, 0, 1]);
  assert.equal(mac.store.runs().length, 1);
});

test("what agents wrote loses its code, its folders and its secrets, and keeps its words", () => {
  const cases = [
    ["See `npm run build` and `fitting()` in `src/Canvas.tsx:12`.", "See npm run build and fitting() in src/Canvas.tsx:12."],
    ["Here `const a = b(1)` and `const limit = 5` and `return total * rate + fee` fail.", "Here [code] and [code] and [code] fail."],
    ["Before\n~~~\nx y z\n~~~\nAfter", "Before\n[code left out]\nAfter"],
    ["Open\n```js\nnever closed\nstill code", "Open\n[code left out]"],
    ["- ```js\n  const a = 1;\n  ```\n- The next finding", "- [code left out]\n- The next finding"],
    ["See this: ```a(1)``` here", "See this: [code left out] here"],
    ["@@ -1,2 +1,2 @@\n-const a = 1;\n+const a = 2;\nDone", "[code left out]\nDone"],
    ["Try:\n    php artisan migrate\n    - a list inside", "Try:\n[code left out]\n    - a list inside"],
    ["In /Users/ana/Code/shop/app/Login.php:9 and C:\\Users\\ana\\x\\y.ts and ~/work/shop.", "In Login.php:9 and y.ts and shop."],
    ["file:///Users/ana/a/b.html, /Users/ana and /home/ana/", "b.html, ~ and ~"],
    ["See https://github.com/a/b/pull/2 and /api/history/x", "See https://github.com/a/b/pull/2 and /api/history/x"],
    ["The password: hunter22 and token=abcdefghijk", "The password: [secret] and token=[secret]"],
    ["Authorization: Bearer abcdef.ghijkl123 and Authorization: Basic YW5hOmFuYQ==", "Authorization: [secret] and Authorization: [secret]"],
    ["Sent Bearer abcdef.ghijkl123 there", "Sent Bearer [secret] there"],
    ["I set DB_PASSWORD=hunter2secret in the env, and AWS_SECRET_ACCESS_KEY=abcd/efgh", "I set DB_PASSWORD=[secret] in the env, and AWS_SECRET_ACCESS_KEY=[secret]"],
    ["- WORKOS_API_KEY: abcdefgh and \"client_secret\": \"abcdefgh\"", "- WORKOS_API_KEY: [secret] and \"client_secret\": \"[secret]\""],
    ["https://a.b/x?access_token=abcdefgh&page=2", "https://a.b/x?access_token=[secret]&page=2"],
    ["Run deploy --token abc123def now; the token is abc123def", "Run deploy --token [secret] now; the token is [secret]"],
    ["Got aB3dE5gH7jK9mN1pQ3sT5vW7yZ9b back", "Got [secret] back"],
    ["ghp_abcdefghijklmnop1234 sk-proj-abcdefghijklmnopqrst AKIAABCDEFGHIJKLMNOP", "[secret] [secret] [secret]"],
    ["- **Token:** abc123def456\n- **API key**: `abcd1234efgh`\n**password**: hunter22", "- **Token:** [secret]\n- **API key**: [secret]\n**password**: [secret]"],
    ["Set DB_PASS=hunter2secret and MYSQL_PWD=abcdefgh and STRIPE_KEY=abcdefgh and APP_KEY=base64:abcdefgh in the env", "Set DB_PASS=[secret] and MYSQL_PWD=[secret] and STRIPE_KEY=[secret] and APP_KEY=[secret] in the env"],
    ["password: \"my horse battery staple\", Password: \"p&ssword99\", senha: hunter", "password: \"[secret]\", Password: \"[secret]\", senha: [secret]"],
    ["Authorization: ApiKey abcdef123456, authorization: Custom abcdef123456", "Authorization: [secret], authorization: [secret]"],
    ["whsec_abcdefghijkl GOCSPX-abcdefghijkl ASIAABCDEFGHIJKL curl -u ana:hunter22 x", "[secret] [secret] [secret] curl -u ana:[secret] x"],
    ["| password | hunter2Zq9 |", "| password | [secret] |"],
    ["Set-Cookie: session=abc; Path=/", "Set-Cookie: [secret]"],
    ["-----BEGIN PGP PRIVATE KEY BLOCK-----\nabc\n-----END PGP PRIVATE KEY BLOCK-----\nok", "[secret]\nok"],
    ["https://ana:s3cretpass@example.com/x", "https://ana:[secret]@example.com/x"],
    ["-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----\nok", "[secret]\nok"],
    ["Signed in with password hunter2, then senha abc123 too", "Signed in with password [secret], then senha [secret] too"],
    ["Mail maria.s+shop@acme.com.br, CPF 123.456.789-00, CNPJ 12.345.678/0001-90, SSN 123-45-6789", "Mail [email], CPF [number], CNPJ [number], SSN [number]"],
    ["Card 4111 1111 1111 1111 or 4111-1111-1111-1111, phone +55 (11) 98765-4321 or +1 407 555 1234", "Card [number] or [number], phone [number] or [number]"],
    ["The password field is empty on 2026-12-28 10:20:30, build 1.2.3.4, 1440x900, line 120-130, order 12345678, react@19.0.0", "The password field is empty on 2026-12-28 10:20:30, build 1.2.3.4, 1440x900, line 120-130, order 12345678, react@19.0.0"],
  ];
  for (const same of ["- the first; done\n- 1440x820, all fine;", "Import contacts from CSV (first version)", "import contacts from CSV (first version)", "for each user: send one mail", "if the list is empty (new account) show help", "for two accounts (A and B) it fails", "Level = high", "The password is required", "Fix password: show an error", "secret: none", "Token: expires after a day", "Authorization: only the owner can see it", "All tests pass: 14 of 14", "The primary key: id", "Password: Show an error", "tokens: 1200", "Return to the list (as before)", "The commit 4b959c9f0e1d2c3b4a5968778695a4b3c2d1e0f9 has it", "Review (second time)", "20261228-141020-the-task-sees-a-wrong-session-an"]) cases.push([same, same]);
  for (const code of ["router.push('/x')", "user.update(admin: true)", "print(secret_value)", "if (a) b();", "$limit = 5;", "this.x = y", "limit = 5", "import os", "from a.b import c", "return a(b)", "}", "a => b", "<div class=\"x\">", "SELECT * FROM users WHERE id = 1", "public function run()", "def run(self):", "x ".repeat(300) + "{"]) cases.push([`Before\n${code}\nAfter`, "Before\n[code left out]\nAfter"]);
  for (const [text, wanted] of cases) assert.equal(plain(text), wanted, text);
  assert.equal(plain("word ".repeat(3000), 100).length, 101 - 1);
  const began = Date.now();
  for (const text of ["(".repeat(200_000), "x(".repeat(100_000), "\n".repeat(200_000), "`".repeat(100_000), "/a".repeat(90_000), " ".repeat(200_000), "a b ".repeat(50_000), "token ".repeat(30_000)]) plain(text);
  assert.ok(Date.now() - began < 3000, `${Date.now() - began} ms`);
});

test("a secret is found however far after its name it comes, at once, and a sentence after such a word stays", () => {
  const NBSP = "\u00a0", SECRET = "hunter2abc";
  for (const gap of ["\n\n  ", "\n\n\n\n", "\n".repeat(50), "\t\t\t\t\t", " ".repeat(60), "\r\n\r\n\r\n", NBSP.repeat(5), `\n\n${NBSP}${NBSP}\t `]) {
    for (const name of ["DB_PASSWORD:", "DB_PASSWORD =", `DB_PASSWORD${gap}:`, '"DB_PASSWORD":', "'DB_PASSWORD':", "**DB_PASSWORD**:", "**Token:**", "| password |", `| password${gap}|`, "Authorization:", `Authorization${gap}:`]) for (const [open, end] of [["", ""], ['"', '"']]) {
      const text = `${name}${gap}${open}${SECRET}${end}\nthen`; assert.equal(withoutSecrets(text), text.replace(SECRET, "[secret]"), JSON.stringify(text)); assert.doesNotMatch(plain(text), /hunter/, JSON.stringify(text));
    }
    for (const name of ["Cookie:", `Set-Cookie${gap}:`]) assert.equal(withoutSecrets(`${name}${gap}sid=${SECRET}`), `${name}${gap}[secret]`);
    for (const same of [`I changed the password:${gap}The screen shows it`, `It has no token.${gap}Then it stops at step 2`, `The api key${gap}Is read on line 12`, `Token:${gap}expires after a day`, `The primary key:${gap}id`, `Password:${gap}none`, `The secret is${gap}not shown`, `tokens:${gap}1200`, `| Password |${gap}Nobody tried it`, `Cookie:${gap}The page keeps it`, `Authorization:${gap}only the owner can see it`]) assert.equal(withoutSecrets(same), same, JSON.stringify(same));
  }
  for (const mark of ["", ":", " |", " is"]) for (const name of ["password", "authorization", "cookie", "DB_KEY", "token"]) for (const blank of [" ", "\n", "\t"]) for (const text of [`${name}${mark}${blank.repeat(200_000)}`, `${name}${blank.repeat(200_000)}:`, `${name}${mark}${blank.repeat(400)}`.repeat(490)]) {
    const began = performance.now(); withoutSecrets(text); const took = performance.now() - began; assert.ok(took < 1000, `${name}${mark} ${text.length}: ${took} ms`);
  }
});

test("the name of the next secret is not taken as the value of the one before", () => {
  const gaps = ["", " ", "\n", "\n  ", "\n\n\n", "\n\n\n\n", "     ", "\n".repeat(50)], marks = [":", "=", " = ", ":\n\n\n\n"];
  const clean = (text) => { const left = withoutSecrets(text); assert.doesNotMatch(left, /PRIVATE/, JSON.stringify(text)); assert.match(left, /\[secret\]/); assert.doesNotMatch(plain(text), /PRIVATE/, JSON.stringify(text)); };
  for (const gap of gaps.slice(1)) for (const mark of marks) {
    for (const first of ["Yes. The secrets", "DB_PASSWORD", '"credentials"', "**Token**", "Authorization", "Cookie"]) {
      for (const next of ["API_KEY", "AWS_SECRET_ACCESS_KEY", '"db_password"', "**Token**", "`API_KEY`", "$env:DB_PASSWORD", "{password", "api key"]) for (const value of ["hunter2PRIVATE", '"hunter2PRIVATE"']) clean(`${first}${mark}${gap}${next}${mark}${gap}${value}`);
      for (const next of ["--password hunter2PRIVATE", "password hunter2PRIVATE", "API_KEY is hunter2PRIVATE", "password | hunter2PRIVATE", "API_KEY :hunter2PRIVATE", "api key:hunter2PRIVATE", "\"DB_PASSWORD\":hunter2PRIVATE", "--user ana:hunter2PRIVATE", "Authorization: Basic PRIVATE", "Cookie: sid=PRIVATE", "Bearer hunter2PRIVATE"]) if (first !== "Authorization" && first !== "Cookie") clean(`${first}${mark}${gap}${next}`);
    }
    clean(`DB_PASSWORD${mark}${gap}API_KEY${mark}${gap}TOKEN${mark}${gap}hunter2PRIVATE`);
  }
  for (const gap of gaps.slice(1)) for (const next of ["Proxy-Authorization = ", '**Authorization:** "']) clean(`Authorization:${gap}${next}hunter2PRIVATE`);
  // A secret that looks like a name is still one.
  for (const text of ["PASSWORD=PRIVATEsecret=\nthen", "Password: PRIVATE-token: it has to change", "password: PRIVATE-token is 12 long", "| password | PRIVATE-key1 | note2 |", "| password | PRIVATE-key=abcd1234 |", 'password: "PRIVATE-secret="', "Password:\n\nPRIVATE-token\n2 tests", "Authorization: PRIVATE\nDB_PASSWORD=hunter2abc"]) clean(text);
  for (const text of ["DB_PASSWORD:\n", "a_KEY=\n\n\n\n", "secrets: --password ", "token: `", "token|", "authorization: ", 'authorization:""', "x:".repeat(20) + "token: "]) { const long = text.repeat(200_000 / text.length), began = performance.now(); withoutSecrets(long); const took = performance.now() - began; assert.ok(took < 1000, `${JSON.stringify(text)}: ${took} ms`); }
});

test("a whole cookie or authorization is hidden, also when its own name is the name of a secret", () => {
  const clean = (text) => { const left = withoutSecrets(text); assert.doesNotMatch(left, /PRIVATE/, JSON.stringify(text)); assert.match(left, /\[secret\]/); assert.doesNotMatch(plain(text), /PRIVATE/, JSON.stringify(text)); };
  const texts = ["Cookie: my_key:sid=PRIVATE1; b=PRIVATE2", "Authorization:\n\n\n\nDB_PASSWORD:Bearer PRIVATEabcd1"];
  for (const name of ["auth_token_cookie", "SESSION_TOKEN_COOKIE", "my-secret-cookie", "**Token-Cookie**"]) for (const mark of [": ", ":", ":\n", ":\n\n\n\n"]) texts.push(`${name}${mark}sid=PRIVATE1; csrf=PRIVATE2`);
  for (const name of ["token-authorization", "api-key-authorization"]) for (const mark of [": ", "="]) for (const scheme of ["Token", "Digest", "Negotiate", "ApiKey", "api-key", "Custom"]) texts.push(`${name}${mark}${scheme} PRIVATEabcd1`);
  for (const text of texts) for (const before of ["", "Secrets:\n  ", "DB_PASSWORD:\n\n\n\n"]) clean(before + text);
  // The rules before these ones already find them, and have to go on doing it.
  for (const text of ['Cookie: DB_PASSWORD="hunter2PRIVATE"', 'Cookie: a=1; DB_PASSWORD="hunter2PRIVATE"', "The password is PRIVATE-key=abcd1234", "Secrets:\n  spring.datasource.password: PRIVATE1"]) clean(text);
  // What is on the next line is no part of the cookie.
  assert.equal(withoutSecrets("auth_token_cookie: a=abcd1234; b=abcd5678\nThe login works"), "auth_token_cookie: [secret]\nThe login works");
  for (const text of ["cookie:", "cookie: [secret]", "cookie: x", "token_cookie: a=abcd1; ", "authorization: [secret] ", "authorization=[secret]\t", "token-authorization: Custom abcd1 "]) { const long = text.repeat(200_000 / text.length), began = performance.now(); withoutSecrets(long); const took = performance.now() - began; assert.ok(took < 1000, `${JSON.stringify(text)}: ${took} ms`); }
  for (const text of ["cookie:", "authorization:", "authorization: [secret]"]) for (const blank of [" ", "\n", "\t"]) { const began = performance.now(); withoutSecrets(text + blank.repeat(200_000)); const took = performance.now() - began; assert.ok(took < 1000, `${text} and blanks: ${took} ms`); }
});

test("no secret hides the name of the next one, and what is already hidden stays as it is", () => {
  const twice = (text) => { for (const free of [withoutSecrets, plain]) { const once = free(text); assert.equal(free(once), once, JSON.stringify(text)); } return withoutSecrets(text); };
  for (const [text, wanted] of [
    ['auth_token_cookie: abcd1234, DB_PASSWORD="PRIVATE1",API_KEY="PRIVATE2"', 'auth_token_cookie: [secret], DB_PASSWORD="[secret]",API_KEY="[secret]"'],
    ["auth_token_cookie: abcd1234, password: 'PRIVATE1',api_key: 'PRIVATE2'", "auth_token_cookie: [secret], password: '[secret]',api_key: '[secret]'"],
    ['Authorization: Bearer abcd1234ef password: "PRIVATE1",token="PRIVATE2"', 'Authorization: [secret] password: "[secret]",token="[secret]"'],
    ['Authorization: Bearer abcd1234ef "password":"PRIVATE1","token":"PRIVATE2"', 'Authorization: [secret] "password":"[secret]","token":"[secret]"'],
    ['token-authorization: PRIVATE1 password="PRIVATE2",token="PRIVATE3"', 'token-authorization: [secret] password="[secret]",token="[secret]"'],
    ["Authorization:\nPRIVATE1.. token: PRIVATE2..,token: PRIVATE3..", "Authorization:\n[secret] token: [secret],token: [secret]"],
    ['DB_PASSWORD:\n\n\n\nmy_key: "token=PRIVATE11, PRIVATE22"', 'DB_PASSWORD:\n\n\n\n[secret] "[secret]"'],
    ["**token-authorization**: ApiKey PRIVATEab1", "**token-authorization**: [secret]"], ["**token-authorization:** ApiKey PRIVATEab1", "**token-authorization:** [secret]"], ["token-authorization: ApiKey PRIV1", "token-authorization: [secret]"],
    ["**auth_token_cookie:** a=PRIVATE1; b=PRIVATE2", "**auth_token_cookie:** [secret]"],
    ["Cookie: `PRIVATE1`\nAuthorization: PRIV1\nIt ran `x --token PRIV1`", "Cookie: `[secret]`\nAuthorization: [secret]\nIt ran `x --token [secret]`"], ['{"Cookie":"PRIVATE1","token":"PRIVATE2"}', '{"Cookie":"[secret]","token":"[secret]"}'],
    ["He wrote `auth_token_cookie: a=PRIVATE1; b=PRIVATE2` and step 3 failed", "He wrote `auth_token_cookie: [secret]` and step 3 failed"],
    ["token-authorization: PRIVATE1\nLogin works", "token-authorization: [secret]\nLogin works"],
  ]) assert.equal(twice(text), wanted, JSON.stringify(text));
  // A lesson goes through the filter in the command and again in Studio: it has to say the same.
  for (const same of ["The header Authorization: [secret] must never go in a log", "Authorization = [secret] stays out of the log", "The cookie: [secret] stays for a day", "| cookie: [secret] | next cell | P2 |", "Password: [secret] is not shown", "auth_token_cookie: [secret] goes with each call"]) assert.equal(twice(same), same);
  for (const text of ["The header Authorization: Bearer abcd1234ef must never go in a log", "Token: Bearer abcd1234ef goes there", "secrets:\n  token = `abcd1234`\nThen it works", "password: hunter ghp_abcdefghijklmnop1234", "https://ana:hunter22@example.com/x", 'cookie: a=1"x=1"b=2"']) twice(text);
  for (const text of ["token:", "token=token", "password:x,", "authorization:", "authorization:Bearer ", "cookie:", "cookie:a=", "password: show ghp_abcdefghijkl "]) { const long = text.repeat(200_000 / text.length), began = performance.now(); withoutSecrets(long); const took = performance.now() - began; assert.ok(took < 1000, `${JSON.stringify(text)}: ${took} ms`); }
});

test("a secret far after its name in an ordinary answer does not leave this computer", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub), [build, review] = FLOW.steps, text = "Yes. The login of the test shop, DB_PASSWORD:\n\n  hunter2PRIVATE"; useFlow(mac, cleanFlow({ ...FLOW, steps: [{ ...build, approval: true }, review] }));
  let task = start(mac.root, { title: "Approved", type: "feature" }); mac.say(task, "dev", "approve"); task = move(mac.root, task); hear(mac.root, task, [text]); task = answer(mac.root, task, "Yes.", { go: "on" });
  mac.say(task, "reviewer", "approve"); move(mac.root, task); collect(mac.store); await settled(mac, other);
  assert.equal(oneTask(other.store, mac.project.id, task.id).visits[0].answers[0].words, text.replace("hunter2PRIVATE", "[secret]")); assert.doesNotMatch(await accountOf(hub), /PRIVATE/);
});

test("every text of a task is cleaned, with the names, the reasons and the answers whole", () => {
  const mac = computer(createHub(memoryDrive())), dirty = "Keep `a = b(1)` and API_KEY=abcdefgh1", clean = "Keep [code] and API_KEY=[secret]", task = mac.run("Login", "No"), folder = temporary("dirty");
  mkdirSync(join(folder, "x"));
  const whole = { ...task, id: "x", title: dirty, notes: [dirty], reason: dirty, flow: { ...task.flow, about: "Hidden about", steps: task.flow.steps.map((step) => ({ ...step, agents: step.agents.map((agent) => ({ ...agent, rules: [{ level: "warn", text: "Hidden rule" }], about: "Hidden about" })) })) } };
  whole.history[0].out = [{ agent: "reviewer", why: dirty }]; whole.history[0].results[0].tokens = 1200;
  whole.answers = [{ step: "build", words: dirty, go: "on", at: whole.history[0].at }];
  writeFileSync(join(folder, "x", "task.json"), JSON.stringify(whole));
  const { runs: [run], problems } = recordsIn(folder, mac.project.id);
  assert.deepEqual(problems, []);
  assert.deepEqual([run.title, run.notes, run.reason, run.visits[0].out, run.visits[0].answers, run.visits[0].agents[0].tokens], [clean, [clean], clean, [{ id: "reviewer", why: clean }], [{ words: clean, go: "on" }], 1200]);
  assert.doesNotMatch(JSON.stringify(run), /Hidden|Secret way/);
  mac.store.keepRun(run);
  const dev = agentsOver(mac.store).agents.find(({ name }) => name === "The dev");
  assert.deepEqual([dev.tokens, dev.counted, dev.ran], [1200, 1, 2]);
  // A very long one gives up text, and no verdict.
  for (const { results } of whole.history) for (const result of results) result.text = "Many words here. ".repeat(1100);
  whole.history = Array(12).fill(whole.history).flat(); whole.answers = [];
  writeFileSync(join(folder, "x", "task.json"), JSON.stringify(whole));
  const [long] = recordsIn(folder, mac.project.id).runs;
  assert.ok(JSON.stringify(long).length <= 40_000);
  assert.deepEqual([long.visits.length, long.visits.flatMap(({ agents }) => agents).filter(({ verdict }) => verdict === "reject").length], [48, 12]);
  assert.ok(sizeOf("run", JSON.stringify(run)) > JSON.stringify(run).length, "its flow counts in the account");
});

test("tasks are kept without anybody asking: at the end, at the start of the next one, and while Studio is open", async () => {
  const cli = fileURLToPath(new URL("../scripts/toscanini.mjs", import.meta.url));
  for (const [args, wanted] of [[["cancel", "Not needed"], "cancelled"], [["next"], "finished"]]) {
    const mac = computer(createHub(memoryDrive())), env = { ...process.env, TOSCANINI_HOME: mac.home, CLAUDE_CODE_SESSION_ID: "", CODEX_THREAD_ID: "" };
    let task = start(mac.root, { title: "Login", type: "feature" });
    if (args[0] === "next") { mac.say(task, "dev", "approve"); task = move(mac.root, task); mac.say(task, "reviewer", "approve"); }
    const done = spawnSync(process.execPath, [cli, "task", ...args], { cwd: mac.root, encoding: "utf8", env });
    assert.equal(done.status, 0, done.stderr);
    assert.deepEqual(mac.store.runs().map(({ title, status }) => [title, status]), [["Login", wanted]]);
  }
  const before = computer(createHub(memoryDrive()));
  before.run("Earlier", "No");
  spawnSync(process.execPath, [cli, "task", "start", "Next", "--type", "feature"], { cwd: before.root, env: { ...process.env, TOSCANINI_HOME: before.home, CLAUDE_CODE_SESSION_ID: "", CODEX_THREAD_ID: "" } });
  assert.deepEqual(before.store.runs().map(({ title }) => title), ["Earlier"]);
  const open = computer(createHub(memoryDrive())), server = createStudio({ home: open.home, userHome: open.home, every: 20 });
  closing.push(() => server.close()); await new Promise((done) => server.listen(0, "127.0.0.1", done));
  open.run("Seen", "No");
  for (let turn = 0; turn < 100 && !open.store.runs().length; turn += 1) await new Promise((done) => setTimeout(done, 20));
  assert.deepEqual(open.store.runs().map(({ title }) => title), ["Seen"]);
});

test("two computers that were apart lose nothing and tell nothing twice", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), task = mac.run("Login", "No");
  collect(mac.store); await mac.sync.now();
  const other = place(hub); await other.sync.now();
  const [run] = mac.store.runs(), day = (n) => new Date(Date.UTC(2027, 0, 1) + n * 86_400_000).toISOString(), told = (store) => store.runs().map(({ task }) => task).sort();
  // The same folder is added on both.
  for (const { store } of [mac, other]) store.keepRun({ ...run, task: "cloud" });
  await mac.sync.now(); await other.sync.now(); await mac.sync.now();
  for (const { store } of [mac, other]) assert.deepEqual([told(store), agentsOver(store).tasks, store.run(mac.project.id, "cloud").task], [["cloud", task.id].sort(), 2, "cloud"]);
  // An older copy does not take the place of one that knows more.
  assert.equal(other.store.keepRun({ ...run, task: "cloud", status: "open", finished: null, visits: [] }), false);
  // Both are full, and each one puts something else in the place of the oldest.
  for (let n = 0; n < 118; n += 1) mac.store.keepRun({ ...run, task: `t-${n}`, started: day(n) });
  await mac.sync.now(); await other.sync.now();
  mac.store.keepRun({ ...run, task: "from-mac", started: day(300) }); other.store.keepRun({ ...run, task: "from-other", started: day(301) });
  const problem = (title, at) => ({ ...miss(task, { project: mac.project.id }), title, at });
  mac.store.keepMiss(problem("First words", day(1))); other.store.keepMiss(problem("Later words", day(2)));
  for (const { sync } of [mac, other, mac, other]) await sync.now();
  for (const { store } of [mac, other]) { for (const one of ["from-mac", "from-other"]) assert.ok(told(store).includes(one), one); assert.deepEqual(store.misses().map(({ title }) => title), ["Later words"]); }
  mac.store.keepRun({ ...run, task: "one-more", started: day(302) }); await mac.sync.now();
  assert.equal(mac.store.runs().length, 120);
});

test("what ran goes and stays together with its project", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), web = place(hub, { passing: true });
  const ana = mac.store.createMember({ name: "Ana" }); mac.store.addLesson({ member: ana.id, text: "Ask", project: mac.project.id });
  const task = mac.run("Login", "No"); collect(mac.store); mac.store.keepMiss(miss(task, { project: mac.project.id }));
  await mac.sync.now(); await web.sync.now();
  web.store.removeProject(mac.project.id); await web.sync.now();
  // It was edited here at the same time, so it stays, with all that is of it.
  const own = mac.store.readProject(mac.project.id); mac.store.saveProject(own.id, { ...own, name: "Edited" }, own.rev);
  await mac.sync.now(); await web.sync.now();
  for (const { store } of [mac, web]) assert.deepEqual([store.projects().items.map(({ name }) => name), store.runs().length, store.misses().length, store.lessons().length], [["Edited"], 1, 1, 1]);
  // The same, when an earlier version on this computer heard first that the project was deleted, and sent it again.
  web.store.removeProject(own.id); await web.sync.now();
  const again = mac.store.readProject(own.id); mac.store.saveProject(again.id, { ...again, name: "Edited" , types: ["feature"] }, again.rev);
  const old = mac.store.sync({ connect: () => ({ account: "me", exchange: async (since, changes) => { const answer = await hub.exchange("me", since, changes); return { ...answer, things: answer.things.filter(({ kind }) => kind !== "run" && kind !== "miss") }; } }) });
  // It does not touch the number of the newer version.
  const db = new Database(join(mac.home, "toscanini.db")), { value } = db.prepare("SELECT value FROM notes WHERE name = 'heard'").get();
  await old.now(); db.prepare("UPDATE notes SET value = ? WHERE name = 'heard'").run(value); db.close();
  await mac.sync.now(); await web.sync.now();
  const newcomer = place(hub); await newcomer.sync.now();
  for (const { store } of [mac, newcomer]) assert.deepEqual([store.projects().items.length, store.runs().length, store.misses().length], [1, 1, 1]);
  // It goes on the web while a new task ends here.
  web.store.removeProject(own.id); await web.sync.now();
  mac.run("Late", "No"); collect(mac.store);
  await mac.sync.now(); await mac.sync.now();
  const fresh = place(hub); await fresh.sync.now();
  for (const { store } of [mac, fresh]) assert.deepEqual([store.projects().items.length, store.runs().length, store.misses().length], [0, 0, 0]);
});

test("a new task stays when the place it took was deleted elsewhere, and history comes back with its project", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), task = mac.run("Login", "No"), day = (n) => new Date(Date.UTC(2027, 0, 1) + n * 86_400_000).toISOString();
  const second = mac.store.useProject({ path: temporary("second"), name: "Second" }); collect(mac.store);
  const [run] = mac.store.runs(); for (let n = 0; n < 119; n += 1) mac.store.keepRun({ ...run, project: second.id, task: `t-${n}`, started: day(n) });
  await mac.sync.now(); const other = place(hub); await other.sync.now();
  // The oldest is of the first project, which goes on the other computer while its place is taken here.
  mac.store.keepRun({ ...run, project: second.id, task: "new", started: day(200) });
  assert.equal(mac.store.run(mac.project.id, task.id), null);
  other.store.removeProject(mac.project.id); await other.sync.now(); await mac.sync.now(); await other.sync.now();
  for (const { store } of [mac, other]) assert.equal(store.run(second.id, "new")?.task, "new");

  // One removes the project, one has something new of it, and one edited it: whoever comes first, all of it stays.
  const third = place(hub); await third.sync.now();
  other.store.removeProject(second.id); await other.sync.now();
  mac.store.keepRun({ ...run, project: second.id, task: "newer", started: day(201) }); mac.store.keepMiss(miss({ id: "newer", title: "x" }, { project: second.id }));
  const own = third.store.readProject(second.id); third.store.saveProject(own.id, { ...own, name: "Edited" }, own.rev);
  for (const { sync } of [mac, third, other, mac, third, other]) await sync.now();
  for (const { store } of [mac, other, third]) assert.deepEqual([store.projects().items.map(({ name }) => name), store.run(second.id, "newer")?.task, store.misses().length], [["Edited"], "newer", 1]);
});

test("during a sync the copy that knows more stays, and a project that something else needs brings its history back", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), task = mac.run("Login", "No"); collect(mac.store);
  const [run] = mac.store.runs(), other = place(hub), less = { ...run, task: "cloud", status: "open", finished: null, visits: run.visits.slice(0, 1) };
  mac.store.keepRun(less); await mac.sync.now(); await other.sync.now();
  mac.store.keepRun({ ...run, task: "cloud" }); other.store.keepRun({ ...run, task: "cloud", status: "cancelled", visits: run.visits.slice(0, 2) });
  await other.sync.now(); await mac.sync.now(); await other.sync.now();
  for (const { store } of [mac, other]) assert.equal(store.run(run.project, "cloud").status, "finished");
  const flow = mac.store.createFlow({ ...mac.store.flows().items[0], name: "Own" }, run.project), own = mac.store.readProject(run.project);
  mac.store.saveProject(own.id, { ...own, flow: flow.id }, own.rev); await mac.sync.now(); await other.sync.now();
  other.store.removeProject(run.project); await other.sync.now();
  const saved = mac.store.flows().items.find(({ id }) => id === flow.id); mac.store.saveFlow(flow.id, { ...saved, name: "Edited" }, saved.rev);
  for (const { sync } of [mac, other, mac]) await sync.now();
  for (const { store } of [mac, other]) assert.deepEqual([store.projects().items.length, store.run(run.project, task.id)?.task], [1, task.id]);
});

test("a problem without an address is known by its title, and the newest words win", () => {
  const { store, project } = computer(createHub(memoryDrive())), say = (more) => store.keepMiss({ ...miss({ id: "t", title: "T" }), project: project.id, link: "", ...more });
  say({ title: "One", at: "2030-01-01T00:00:00.000Z" }); say({ title: "Two" }); say({ title: "One", why: "Better words" });
  assert.deepEqual(store.misses().map(({ title, why }) => [title, why]).sort(), [["One", "Better words"], ["Two", "Nobody tried two windows"]]);
});

test("a computer that comes from an earlier version still sees that the account started over", async () => {
  let hub = createHub(memoryDrive());
  const mac = computer({ exchange: (...args) => hub.exchange(...args) });
  const task = mac.run("Login", "No"); collect(mac.store); mac.store.keepMiss(miss(task, { project: mac.project.id }));
  await mac.sync.now();
  hub = createHub(memoryDrive());
  const db = new Database(join(mac.home, "toscanini.db"));
  db.exec("DELETE FROM notes WHERE name = 'heard'"); db.close();
  await mac.sync.now(); await mac.sync.now();
  const fresh = place(hub); await fresh.sync.now();
  assert.deepEqual([fresh.store.projects().items.map(({ name }) => name), fresh.store.runs().length, fresh.store.misses().length], [["Shop"], 1, 1]);
  // The same without an upgrade.
  hub = createHub(memoryDrive()); await mac.sync.now(); await mac.sync.now();
  const last = place(hub); await last.sync.now();
  assert.deepEqual([last.store.runs().length, last.store.misses().length], [1, 1]);
});

test("a record from another place is checked before it is kept, and no link in it is followed", () => {
  const mac = computer(createHub(memoryDrive())), task = mac.run("Login", "No"), folder = temporary("cloud"), from = join(mac.root, ".toscanini/runtime/tasks", task.id);
  cpSync(from, join(folder, "good"), { recursive: true });
  symlinkSync(from, join(folder, "linked"));
  mkdirSync(join(folder, "link-inside")); symlinkSync(join(from, "task.json"), join(folder, "link-inside", "task.json"));
  mkdirSync(join(folder, "notes")); writeFileSync(join(folder, "notes", "report.md"), "x");
  const put = (name, text) => { mkdirSync(join(folder, name)); writeFileSync(join(folder, name, "task.json"), text); };
  put("text", "{"); put("empty", "null"); put("odd", JSON.stringify({ ...task, history: [{ step: "ghost", results: [], out: [], at: task.started }] }));
  const { runs, problems } = recordsIn(folder, mac.project.id);
  assert.deepEqual([runs.map(({ title }) => title), problems.length], [["Login"], 4]);
  assert.equal(recordsIn(join(folder, "good"), mac.project.id).runs.length, 1);
  assert.throws(() => recordsIn(join(folder, "nowhere"), mac.project.id), /not a folder/);
  assert.deepEqual([mac.store.keepRun(runs[0]), mac.store.keepRun(runs[0]), mac.store.runs().length], [true, false, 1]);
});

test("a run or a problem that is not whole does not get in", () => {
  const mac = computer(createHub(memoryDrive())), task = mac.run("Login", "No");
  collect(mac.store);
  const run = mac.store.runs()[0], bad = (change) => { const copy = structuredClone(run); change(copy); return faultIn("run", JSON.stringify(copy)); };
  assert.equal(faultIn("run", JSON.stringify(run)), "");
  for (const change of [(run) => { run.visits[0].agents[0].id = "ghost"; }, (run) => { run.visits[0].step = "ghost"; }, (run) => { run.status = "x"; }, (run) => { run.started = "soon"; }, (run) => { run.visits[1].to = "ghost"; }, (run) => { run.visits[0].agents[0].tokens = -1; }, (run) => { run.visits[0].agents.push(run.visits[0].agents[0]); }, (run) => { run.project = "../x"; }, (run) => { delete run.flow; }, (run) => { run.flow.steps = Array(201).fill(run.flow.steps[0]); }]) assert.ok(bad(change), String(change));
  const good = { ...miss(task), project: mac.project.id };
  assert.deepEqual(cleanMiss(good), good);
  for (const more of [{ link: "javascript:alert(1)" }, { link: "https://a.b/\"x" }, { level: "P9" }, { title: " " }, { at: "x" }, { agents: [{ id: "a b", name: "", why: "" }] }]) assert.throws(() => cleanMiss({ ...good, ...more }), /not right/);
  assert.deepEqual(cleanRun(run), run);
});

test("what is kept is sent: after a task, by an open Studio, and by the history command, which also asks first", async () => {
  const hub = createHub(memoryDrive()), web = createServer(async (request, response) => {
    let text = ""; for await (const part of request) text += part;
    const { since, changes } = JSON.parse(text), answer = await hub.exchange("me", since, changes);
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ...answer, account: "me", wrong: [] }));
  });
  await new Promise((done) => web.listen(0, "127.0.0.1", done)); closing.push(() => web.close());
  const connect = (home) => { writeFileSync(join(home, "account.json"), JSON.stringify({ url: `http://127.0.0.1:${web.address().port}`, secret: "s", account: "me", email: "me@example.com" })); const store = openStore(home); syncOf(store, home).texts(true); store.close(); };
  const cli = fileURLToPath(new URL("../scripts/toscanini.mjs", import.meta.url)), run = (at, ...args) => new Promise((done) => { const child = spawn(process.execPath, [cli, ...args], { cwd: at.root, env: { ...process.env, TOSCANINI_HOME: at.home, CLAUDE_CODE_SESSION_ID: "", CODEX_THREAD_ID: "" } }); let text = ""; child.stdout.on("data", (part) => (text += part)); child.stderr.on("data", (part) => (text += part)); child.on("close", () => done(text)); });
  const sent = async () => (await hub.exchange("me", 0, [])).things.filter(({ kind, body }) => (kind === "run" || kind === "miss") && body !== null).map(({ body }) => JSON.parse(body));
  const mac = computer(hub); connect(mac.home);
  const task = start(mac.root, { title: "Login", type: "feature" });
  await run(mac, "task", "next");
  assert.deepEqual((await sent()).map(({ title, status }) => [title, status]), [["Login", "open"]]);
  await run(mac, "task", "cancel", "Not now");
  assert.deepEqual((await sent()).map(({ status }) => status), ["cancelled"]);

  // Another computer asks for what is new before it answers, and sends what it says.
  const far = { home: temporary("far"), root: temporary("far-project") }; connect(far.home);
  assert.match(await run(far, "history", "--project", "Shop"), /Login/);
  const dirty = "`a = b(1)` API_KEY=abcdefgh1", clean = "[code] API_KEY=[secret]";
  const fresh = { home: temporary("fresh"), root: far.root }; connect(fresh.home);
  assert.match(await run(fresh, "history", "missed", task.id, "--project", "Shop", "--title", dirty, "--why", dirty, "--by", dirty, "--link", "https://ana:pass@github.com/a/b/pull/1?access_token=abcdefgh&commentId=7#discussion_r1", "--agent", `dev=${dirty}`, "--learned", dirty, "--proposed", dirty), /Kept/);
  const told = (await sent()).find(({ why }) => why);
  assert.deepEqual([told.title, told.why, told.by, told.link, told.agents[0].why, told.learned.map(({ text }) => text)], [clean, clean, clean, "https://github.com/a/b/pull/1?access_token=secret&commentId=7#discussion_r1", clean, [clean, clean]]);
  const cloud = computer(createHub(memoryDrive())); cloud.run("In the cloud", "No");
  await run(far, "history", "add", join(cloud.root, ".toscanini/runtime/tasks"), "--project", "Shop");
  assert.ok((await sent()).some(({ title }) => title === "In the cloud"));

  const server = createStudio({ home: mac.home, userHome: mac.home, every: 20 }); closing.push(() => server.close());
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  mac.run("While open", "No");
  for (let turn = 0; turn < 200 && !(await sent()).some(({ title }) => title === "While open"); turn += 1) await new Promise((done) => setTimeout(done, 20));
  assert.ok((await sent()).some(({ title }) => title === "While open"));
});

test("toscanini history lists the tasks, brings records in and records what got through", () => {
  const mac = computer(createHub(memoryDrive())), task = mac.run("Login", "No"), far = computer(createHub(memoryDrive())), away = far.run("From the cloud", "No");
  const cli = fileURLToPath(new URL("../scripts/toscanini.mjs", import.meta.url)), run = (...args) => spawnSync(process.execPath, [cli, "history", ...args], { cwd: mac.root, encoding: "utf8", env: { ...process.env, TOSCANINI_HOME: mac.home } });
  assert.match(run().stdout, new RegExp(`${task.id}  finished  Login`));
  const from = join(far.root, ".toscanini/runtime/tasks");
  assert.match(run("add", from).stdout, /1 of 1 tasks are new in Shop/);
  assert.match(run("add", from).stdout, /0 of 1/);
  const told = ["missed", away.id, "--title", "Two windows", "--why", "Nobody tried `a = b(1)`", "--by", "Codex", "--link", "https://github.com/a/b/pull/1", "--agent", "toscanini_reviewer=One window only", "--learned", "Open two", "--proposed", "Open three"];
  const answer = run(...told);
  assert.equal(answer.status, 0, answer.stderr);
  assert.match(run().stdout, /From the cloud\n    got through: P2 Two windows/);
  const [kept] = mac.store.misses();
  assert.deepEqual([kept.level, kept.why, kept.agents, kept.learned], ["P2", "Nobody tried [code]", [{ id: "reviewer", name: "The reviewer", why: "One window only" }], [{ text: "Open two", done: true }, { text: "Open three", done: false }]]);
  for (const [args, wanted] of [[["missed", "nothing"], /has no task nothing/], [["missed", task.id, "--title", "x"], /--why/], [["missed", task.id, "--title", "x", "--why", "y", "--link", "http://a.b/c"], /https:/], [["missed", task.id, "--title", "x", "--why", "y", "--level", "P9"], /P1, P2 or P3/], [["missed", task.id, "--title", "x", "--why", "y", "--agent", "ghost=z"], /dev, reviewer/], [["--project", "Nobody"], /no project called/], [["what"], /Unknown/]]) assert.match(run(...args).stderr, wanted);
});

test("what a check found shows in History, and no command, instruction or output goes with it", () => {
  const home = temporary("home"), root = temporary("project"), old = process.env.TOSCANINI_HOME, store = openStore(home); closing.push(() => store.close());
  const flow = cleanFlow({ ...FLOW, steps: FLOW.steps.map((step, at) => (at ? step : { ...step, before: { text: "PRIVATE words" }, after: { check: "echo PRIVATE; exit 1" }, agents: step.agents.map((one) => ({ ...one, after: { text: "PRIVATE too" } })) })) });
  mkdirSync(join(root, ".toscanini")); writeFileSync(join(root, ".toscanini", "flow.json"), JSON.stringify({ schemaVersion: 1, flow, areas: [], types: null }));
  const project = store.useProject({ path: root, name: "Shop" });
  try {
    process.env.TOSCANINI_HOME = home;
    let task = start(root, { title: "Login", type: "feature" });
    assert.ok(task.question.allow); assert.deepEqual(oneTask(store, project.id, task.id).now.who, ["The dev"], "who starts after the answer");
    const go = () => { for (let n = 0; n < 400 && task.needs === "checks" && task.status === "open"; n += 1) { spawnSync("sleep", ["0.05"]); task = move(root, readTask(root, task.id)); } };
    task.question.at = new Date(Date.now() - 60_000).toISOString(); task.started = new Date(Date.now() - 61_000).toISOString();
    task = answer(root, task, "yes", { go: "on" }); go();
    // It failed before the task too, unless nobody knows.
    task.usual = {}; record(root, task, "dev", { verdict: "approve", text: "Fine", witnessed: true }); task = move(root, task); go();
    assert.equal(task.history[0].checked, true);
    const [first] = oneTask(store, project.id, task.id).visits;
    assert.deepEqual([first.state, first.to, first.checked, first.answers], ["back", "build", true, []], "a yes to a command sends nothing back");
    assert.ok(first.waited >= 59_000 && first.worked < 30_000, `${first.waited} ${first.worked}`);
    collect(store);
    assert.doesNotMatch(JSON.stringify(store.runs()), /PRIVATE/);
    assert.match(JSON.stringify(store.runs()), /Login/);
    // Without texts it still says that a check sent it back.
    const gone = bare("run", store.runs()[0]);
    assert.deepEqual([gone.visits[0].checked, gone.title], [true, "Task"]);
    assert.equal(faultIn("run", JSON.stringify(gone)), "");
  } finally { if (old === undefined) delete process.env.TOSCANINI_HOME; else process.env.TOSCANINI_HOME = old; }
});

test("why each agent joined stays with the task, here and in the account, without folders of this computer", () => {
  const mac = computer(createHub(memoryDrive())), task = mac.run("Login", "No"), file = mac.file(task.id), saved = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual(oneTask(mac.store, mac.project.id, task.id).visits.map(({ agents }) => agents[0].why), ["always", "always", "always", "always"]);
  saved.history[1].in[0].why = `for php: ${mac.root}/app/Login.php`; saved.history[3].in[0].why = `for php: ${"a/".repeat(300)}`; delete saved.history[2].in;
  writeFileSync(file, JSON.stringify(saved));
  collect(mac.store); const [{ visits }] = mac.store.runs();
  assert.deepEqual(visits.map(({ agents }) => agents[0].why), ["always", "for php: Login.php", undefined, `for php: ${"a/".repeat(300)}`.slice(0, 490) + "…"]);
  // A reason is a text too: without the yes it stays here, and here it comes back to its place.
  const whole = mac.store.runs()[0], numbers = bare("run", whole);
  assert.equal(JSON.stringify(numbers).includes('"why":"always"'), false);
  assert.deepEqual(withWords("run", numbers, whole).visits.map(({ agents }) => agents[0].why), whole.visits.map(({ agents }) => agents[0].why));
});

const PERSON = "The customer Maria Souza (maria@acme.com, CPF 123.456.789-00) could see invoice 4411 of another tenant.";
/** A task where somebody's data is in every place a person or an agent writes. */
function sensitive(mac) {
  let task = start(mac.root, { title: `Title ${PERSON}`, type: "feature" });
  mac.say(task, "dev", "approve", `Dev ${PERSON}`); task = move(mac.root, task);
  mac.say(task, "reviewer", "reject", `Review ${PERSON}`); task = move(mac.root, task);
  cancel(mac.root, task, `Reason ${PERSON}`);
  collect(mac.store);
  // What this short task did not have: who stayed out, an answer of the person, a note and tokens.
  const run = mac.store.run(mac.project.id, task.id), [first, second, ...rest] = run.visits;
  mac.store.keepRun({ ...run, notes: [`Note ${PERSON}`], visits: [{ ...first, agents: first.agents.map((one) => ({ ...one, tokens: 1500, why: `Why ${PERSON}` })), out: [{ id: "reviewer", why: `Out ${PERSON}` }] }, { ...second, answers: [{ words: `Answer ${PERSON}`, go: "Ask Maria" }, { words: PERSON, go: "build" }] }, ...rest] });
  mac.store.keepMiss(miss(task, { project: mac.project.id, title: `Problem ${PERSON}`, why: PERSON, by: "Maria Souza", link: "https://acme.com/Maria-Souza", agents: [{ id: "reviewer", name: "The reviewer", why: PERSON }], learned: [{ text: PERSON, done: true }, { text: PERSON, done: false }] }));
  return task;
}
const stored = async (drive, account = "me") => JSON.stringify(await drive.after(`accounts/${account}/things`, 0));
const PRIVATE = /Maria|Souza|acme|4411|123\.456|invoice|tenant|maria/;
const settled = async (...places) => { for (let turn = 0; turn < 3; turn += 1) for (const { sync } of places) await sync.now(); };
const titles = ({ store }) => allTasks(store).tasks.map(({ title }) => title);
const problems = ({ store }) => allTasks(store).misses.map(({ title, why }) => [title, why]);
const missed = (at) => agentsOver(at.store).agents.reduce((sum, { missed }) => sum + missed, 0);

test("without the yes of the person nothing that somebody wrote leaves the computer, and the numbers are the same everywhere", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = computer(hub, { texts: false }), went = [];
  const task = sensitive(mac), sync = mac.store.sync({ connect: () => ({ account: "me", exchange: (since, changes) => { went.push(JSON.stringify(changes)); return hub.exchange("me", since, changes); } }) });
  await sync.now();
  assert.equal(went.join("").includes('\\"tokens\\":1500'), true);
  for (const text of [...went, await stored(drive)]) assert.doesNotMatch(text, PRIVATE);
  assert.doesNotMatch(went.join(""), /Secret way of working/);
  const here = agentsOver(mac.store);
  assert.deepEqual(here.agents.map(({ name, ran, rejected, missed, tokens }) => [name, ran, rejected, missed, tokens]), [["The reviewer", 1, 1, 1, 0], ["The dev", 1, 0, 0, 1500]]);
  for (const options of [{ texts: false }, { passing: true }]) {
    const other = place(hub, options); await other.sync.now();
    assert.deepEqual(agentsOver(other.store), here);
    const { tasks: [head], misses: [problem], shared } = allTasks(other.store), detail = oneTask(other.store, mac.project.id, head.id), whole = oneTask(mac.store, mac.project.id, task.id);
    assert.deepEqual([head.bare, head.status, head.type, head.marks, problem.run === head.id, problem.level, problem.agents[0].name, problem.learned.map(({ done }) => done), shared], [true, "cancelled", "Feature", ["passed", "back", "cancelled"], true, "P2", "The reviewer", [true, false], 0]);
    assert.deepEqual(detail.visits.map(({ worked, waited, state }) => [worked, waited, state]), whole.visits.map(({ worked, waited, state }) => [worked, waited, state]));
    assert.deepEqual(detail.visits[1].answers, [{ words: "", go: "" }, { words: "", go: "build" }]);
    assert.equal(oneTask(other.store, mac.project.id, task.id).id, head.id, "also by its whole id");
    assert.equal(faultIn("run", JSON.stringify(other.store.runs()[0])), "");
  }
  // Here all of it stays, also after the record of the task is gone, and after everything went and came.
  assert.match(oneTask(mac.store, mac.project.id, task.id).visits[1].agents[0].text, /Maria/);
  spawnSync("rm", ["-r", join(mac.root, ".toscanini/runtime/tasks")]);
  await mac.sync.now();
  assert.match(oneTask(mac.store, mac.project.id, task.id).visits[1].agents[0].text, /Maria Souza/);
  assert.match(problems(mac)[0].join(), /Maria Souza.*Maria Souza/);
  // Everything is told already, so nothing goes again and again.
  went.length = 0; await sync.now();
  assert.deepEqual(went, ["[]"]);
});

test("the server keeps no text without that yes, gives none out, and an upgraded computer takes back what it sent before", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = computer(hub, { texts: false }), task = sensitive(mac); await mac.sync.now();
  // As the version before this one sent it, and as a server before this one kept it. One with the yes for another account is the same.
  const whole = { run: mac.store.runs()[0], miss: (({ id, key, ...body }) => body)(mac.store.misses()[0]) }, things = await drive.after("accounts/me/things", 0);
  for (const flag of [{}, { texts: "a-0123456789abcdef", from: "c-1" }]) {
    const sent = things.filter(({ kind }) => whole[kind]).map(({ kind, id, seq }) => ({ kind, id, base: seq, body: JSON.stringify({ ...whole[kind], ...flag }) }));
    assert.match(JSON.stringify(sent), PRIVATE);
    await hub.exchange("me", 0, sent);
    assert.doesNotMatch(await stored(drive), PRIVATE);
    await drive.write(sent.map(({ kind, id, base, body }) => [`accounts/me/things/${kind}:${id}`, { kind, id, seq: base, body }]));
    assert.match(await stored(drive), PRIVATE);
    assert.doesNotMatch(JSON.stringify(await hub.exchange("me", 0, [])), PRIVATE);
    assert.doesNotMatch(JSON.stringify(await hub.exchange("me", 0, sent.map((change) => ({ ...change, base: 0 })))), PRIVATE);
  }
  // That version kept the texts in the record itself, and marked what it sent.
  const db = new Database(join(mac.home, "toscanini.db"));
  for (const { kind, id } of things) if (whole[kind]) { const body = JSON.stringify(whole[kind]); db.prepare("UPDATE records SET body = ? WHERE kind = ? AND id = ?").run(body, kind, id); db.prepare("UPDATE run_marks SET mark = ? WHERE kind = ? AND id = ?").run(markOf(body), kind, id); }
  db.exec("DELETE FROM words"); db.close();
  await mac.sync.now();
  assert.doesNotMatch(await stored(drive), PRIVATE);
  assert.match(titles(mac)[0], /Maria/); assert.match(problems(mac)[0].join(), /Maria/);
  // What ran here counts as such, so a yes later is also for it.
  mac.sync.texts(true); await mac.sync.now();
  for (const kind of ["Title The customer Maria", "Problem The customer Maria"]) assert.ok((await stored(drive)).includes(kind), kind);
  assert.equal(allTasks(mac.store).tasks[0].id, task.id);
});

test("with a yes the texts go, and a no takes them out of the account, from a computer or on the web, and out of no computer that ran them", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = computer(hub, { texts: false }), web = place(hub, { passing: true });
  const task = sensitive(mac); await settled(mac, web);
  assert.deepEqual([mac.sync.status().texts, mac.sync.status().told, "texts" in web.sync.status()], [false, false, false]);
  mac.sync.texts(true); await settled(mac, web);
  assert.match(titles(web)[0], /Maria Souza/); assert.match(problems(web)[0].join(), /Maria Souza.*Maria Souza/);
  assert.match(oneTask(web.store, mac.project.id, task.id).visits[1].agents[0].text, /Maria Souza \(\[email\], CPF \[number\]\)/);
  assert.deepEqual([allTasks(web.store).shared, mac.sync.status().texts, mac.sync.status().told], [2, true, true]);
  mac.sync.texts(false); await settled(mac, web);
  assert.doesNotMatch(await stored(drive), PRIVATE);
  assert.deepEqual([titles(web), allTasks(web.store).shared, mac.sync.status().told], [["Task"], 0, true]);

  // From the web it holds: the computer stops too, also for what runs later, until the person says yes there again.
  mac.sync.texts(true); await settled(mac, web);
  assert.throws(() => web.sync.texts(true), /where the tasks run/);
  web.sync.texts(false); await web.sync.now();
  assert.doesNotMatch(await stored(drive), PRIVATE);
  await mac.sync.now();
  mac.run("Of Maria", "Maria"); collect(mac.store); await settled(mac, web);
  assert.doesNotMatch(await stored(drive), PRIVATE);
  assert.equal(mac.sync.status().texts, false);
  assert.match(titles(mac).join(), /Of Maria.*Title The customer Maria/); assert.match(problems(mac)[0].join(), /Maria Souza.*Maria Souza/);
  mac.sync.texts(true); await settled(mac, web);
  assert.match(titles(web).join(), /Of Maria.*Title The customer Maria/); assert.equal(mac.sync.status().texts, true);
});

test("the yes is for one computer, and says nothing about what ran on another one", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = computer(hub), other = computer(hub, { texts: false });
  mac.run("On the Mac", "Mac words"); other.run("On the other", "Other words"); for (const { store } of [mac, other]) collect(store);
  await settled(mac, other);
  assert.match(await stored(drive), /On the Mac/); assert.doesNotMatch(await stored(drive), /On the other|Other words/);
  assert.deepEqual([titles(other).sort(), titles(mac).sort()], [["On the Mac", "On the other"], ["On the Mac", "Task"]]);
  // No here is not a no there.
  other.sync.texts(false); await settled(other, mac);
  assert.match(await stored(drive), /Mac words/); assert.equal(mac.sync.status().texts, true);
  // The Mac stops. The other one had received its texts, and its yes does not send them again.
  mac.sync.texts(false); await settled(mac, other); other.sync.texts(true); await settled(other, mac);
  assert.doesNotMatch(await stored(drive), /On the Mac|Mac words/); assert.match(await stored(drive), /Other words/);
  assert.deepEqual([titles(mac).sort(), titles(other).sort()], [["On the Mac", "On the other"], ["On the other", "Task"]]);
});

test("the yes is for one account and one login, also when an earlier version changes the account", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = computer(hub), at = (account, login) => mac.store.sync({ connect: () => ({ account, login, exchange: (since, changes) => hub.exchange(account, since, changes) }) }); sensitive(mac); await mac.sync.now();
  assert.match(await stored(drive), PRIVATE);
  const other = at("company");
  assert.deepEqual([other.status().texts, other.status().told], [false, false]);
  other.accept(); await other.now();
  mac.run("Of Maria", "Maria"); collect(mac.store); await other.now();
  assert.match(await stored(drive, "company"), /"kind":"run"/); assert.doesNotMatch(await stored(drive, "company"), PRIVATE);
  other.texts(true); await other.now(); assert.match(await stored(drive, "company"), PRIVATE);
  // Out and in again, with the same account: what ran meanwhile waits for the answer.
  const again = at("company", "another"); mac.run("Signed out of Maria", "No"); collect(mac.store);
  assert.equal(again.status().texts, false); await again.now();
  assert.doesNotMatch(await stored(drive, "company"), PRIVATE); assert.match(titles(mac).join(), /Signed out of Maria/);
});

/** A computer with Shop and Bank. Each has a task and a problem that got through, with its own name in every text. */
function twoProjects(hub, options) {
  const mac = computer(hub, options), bank = mac.more("Bank");
  const tell = (project, task, name) => mac.store.keepMiss(miss(task, { project, title: `${name} problem`, why: `${name} why`, link: `https://x.y/${name}` }));
  const shopTask = mac.run("Shop title", "Shop reason"), bankTask = bank.ran("Bank title", "Bank reason"); collect(mac.store);
  tell(mac.project.id, shopTask, "Shop"); tell(bank.id, bankTask, "Bank");
  return { ...mac, bank, shop: mac.project.id };
}
/** The note where the yes is, as any version of Toscanini on this computer reads it. */
async function noteOf(home, value) {
  const db = new Database(join(home, "toscanini.db"));
  try { if (value !== undefined) db.prepare("UPDATE notes SET value = ? WHERE name = 'texts'").run(value); return db.prepare("SELECT value FROM notes WHERE name = 'texts'").get()?.value ?? ""; } finally { db.close(); }
}
const number = async (hub) => (await hub.exchange("me", 0, [])).seq;

test("the yes can be for one project: its texts go, and the others send only numbers", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = twoProjects(hub, { texts: false }), web = place(hub, { passing: true }), other = place(hub, { texts: false }), { shop, bank } = mac;
  await settled(mac, web); assert.doesNotMatch(await stored(drive), /(Shop|Bank) (title|reason|problem|why)/);
  mac.sync.texts(true, shop); await settled(mac, web, other);
  for (const text of ["title", "reason", "problem", "why"]) { assert.match(await stored(drive), new RegExp(`Shop ${text}`)); assert.doesNotMatch(await stored(drive), new RegExp(`Bank ${text}`)); }
  assert.deepEqual([mac.sync.status().texts, mac.sync.status().textsOf, mac.sync.status().told, "textsOf" in web.sync.status()], [false, [shop], true, false]);
  bank.ran("Bank later", "Bank reason"); mac.run("Shop later", "No"); collect(mac.store); await settled(mac, web);
  assert.match(await stored(drive), /Shop later/); assert.doesNotMatch(await stored(drive), /Bank later/);
  // The same yes again changes nothing.
  const before = await number(hub); mac.sync.texts(true, shop); await settled(mac, web, other); assert.equal(await number(hub), before);

  mac.sync.texts(true, bank.id); await settled(mac, web, other); assert.match(await stored(drive), /Bank later/);
  mac.sync.texts(false, shop); await settled(mac, web, other);
  assert.doesNotMatch(await stored(drive), /Shop (title|reason|problem|why|later)/); assert.match(await stored(drive), /Bank reason/);
  for (const at of [web, other]) { assert.deepEqual(titles(at).sort(), ["Bank later", "Bank title", "Task", "Task"]); assert.deepEqual(problems(at).map(([title]) => title).sort(), ["Bank problem", "Problem"]); }
  assert.deepEqual(titles(mac).sort(), ["Bank later", "Bank title", "Shop later", "Shop title"]);
  assert.deepEqual(mac.sync.status().textsOf, [bank.id]);
});

test("a yes for all and a yes for one do not mix, and a project that is not one never means all", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = twoProjects(hub, { texts: false }), web = place(hub, { passing: true }), { sync, shop, bank } = mac, said = () => { const { texts, textsOf } = sync.status(); return [texts, textsOf]; };
  for (const project of ["", null, 7, 0, false, {}, [shop], "nobody"]) for (const on of [true, false]) assert.throws(() => sync.texts(on, project), /has no such project/, String(project));
  assert.deepEqual([said(), sync.status().told, await noteOf(mac.home)], [[false, []], false, ""]);
  sync.texts(true); const all = await noteOf(mac.home);
  sync.texts(true, shop); assert.equal(await noteOf(mac.home), all);
  assert.throws(() => sync.texts(false, shop), /texts of all projects go/); assert.deepEqual([await noteOf(mac.home), said()], [all, [true, []]]);
  // Off for all also ends the ones for one project.
  sync.texts(false); sync.texts(true, shop); assert.notEqual(await noteOf(mac.home), all); sync.texts(true); assert.equal(await noteOf(mac.home), all); sync.texts(false);
  assert.deepEqual([await noteOf(mac.home), said()], ["", [false, []]]);
  await settled(mac, web); assert.doesNotMatch(await stored(drive), /(Shop|Bank) title/);
  // Two windows, each with its own connection to the same Studio.
  const second = openStore(mac.home); closing.push(() => second.close());
  sync.texts(true, shop); second.sync({ connect: () => ({ account: "me" }) }).texts(true, bank.id); assert.deepEqual(said(), [false, [shop, bank.id]]);
  sync.texts(false, shop); sync.texts(false, bank.id); assert.equal(await noteOf(mac.home), "");
  for (const on of [true, false]) assert.throws(() => web.sync.texts(on, shop), /where the tasks run/);
  // Something else in the note is a no.
  sync.texts(true, shop); const one = await noteOf(mac.home);
  for (const broken of [`${one}x`, one.slice(0, -1), one.replace(/\[.*/, "{}"), one.replace(/\[.*/, "null"), one.replace(/\[.*/, "[7]")]) { await noteOf(mac.home, broken); assert.deepEqual(said(), [false, []], broken); }
});

test("a no on the web ends the yes for one project too, also when this computer was away", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = twoProjects(hub, { texts: false }), web = place(hub, { passing: true }), { shop } = mac;
  mac.sync.texts(true, shop); await settled(mac, web); assert.match(await stored(drive), /Shop title/);
  web.sync.texts(false); await web.sync.now(); assert.doesNotMatch(await stored(drive), /Shop title/);
  mac.run("Shop away", "No"); collect(mac.store);
  const went = [], sync = mac.store.sync({ connect: () => ({ account: "me", exchange: (since, changes) => { went.push(JSON.stringify(changes)); return hub.exchange("me", since, changes); } }) });
  await sync.now(); assert.doesNotMatch(went.join(), /Shop (away|title|reason|problem)/); assert.deepEqual([sync.status().textsOf, await noteOf(mac.home)], [[], ""]);
  mac.run("Shop later", "No"); collect(mac.store); await settled(mac, web); assert.doesNotMatch(await stored(drive), /Shop (later|away|title)/);
  mac.sync.texts(true, shop); await settled(mac, web); assert.match(await stored(drive), /Shop later/); assert.doesNotMatch(await stored(drive), /Bank title/); assert.deepEqual(mac.sync.status().textsOf, [shop]);
  // An earlier version compares the whole note, and ends any yes by making it empty.
  await noteOf(mac.home, ""); await settled(mac, web); assert.doesNotMatch(await stored(drive), /Shop title/); assert.deepEqual(mac.sync.status().textsOf, []);
});

/** Tasks of a project that end one after the other, `from` minutes from now. */
const tasksOf = (store, project, title, count, from = 1) => { const [run] = store.runs(); for (let turn = 0; turn < count; turn += 1) { const at = new Date(Date.now() + (from + turn) * 60_000); store.keepRun({ ...run, project, task: `${at.toISOString().replace(/[-:]/g, "").slice(0, 15).replace("T", "-")}-${title.toLowerCase()}`, title, started: at.toISOString(), finished: at.toISOString() }); } };
test("a no on the web reaches a computer that was away, also when other tasks took the place of the ones with texts", async () => {
  // With a yes for one project only the oldest task has texts, and one new task pushes it out. With 125 new ones all the marked ones are out.
  for (const [one, elsewhere] of [[true, 1], [true, 125], [false, 125]]) {
    const drive = memoryDrive(), hub = createHub(drive), mac = computer(hub, { texts: false }), web = place(hub, { passing: true }), other = place(hub, { texts: false }), shop = mac.project.id, bank = mac.more("Bank");
    mac.run("Shop title", "No"); collect(mac.store); tasksOf(mac.store, bank.id, "Numbers", 119); assert.equal(mac.store.runs().length, 120);
    mac.sync.texts(true, one ? shop : undefined); await settled(mac, web, other); assert.match(await stored(drive), /Shop title/);
    web.sync.texts(false); await web.sync.now(); await other.sync.now();
    tasksOf(other.store, bank.id, "Elsewhere", elsewhere, 200); await settled(other, web); assert.doesNotMatch(await stored(drive), /Shop title/);
    tasksOf(mac.store, shop, "Later", 1, 400); await settled(mac, web);
    assert.doesNotMatch(await stored(drive), /Shop title|Later/, `${one} ${elsewhere}`); assert.deepEqual([mac.sync.status().texts, mac.sync.status().textsOf], [false, []]);
    // It counts once: a new yes holds, whatever takes a place after that.
    mac.sync.texts(true, shop); await settled(mac, web, other); tasksOf(other.store, bank.id, "Elsewhere", 3, 500); await settled(other, mac, web); assert.deepEqual(mac.sync.status().textsOf, [shop]); assert.match(await stored(drive), /Later/);
  }
});

test("a no on the web marks what has no texts too, and always fits in one write", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = twoProjects(hub, { texts: false }), web = place(hub, { passing: true });
  mac.sync.texts(true, mac.shop); await settled(mac, web); web.sync.texts(false); await web.sync.now();
  const marks = async () => (await hub.exchange("me", 0, [])).things.filter(({ kind, body }) => ["run", "miss"].includes(kind) && body).map(({ body }) => JSON.parse(body)), all = await marks();
  assert.deepEqual([all.length, new Set(all.map(({ taken }) => taken)).size, all.every(({ taken, bare }) => taken && bare)], [4, 1, true]);
  // Two computers brought more than one place keeps: the texts go out first, also the ones that come last there.
  await settled(mac, web); mac.sync.texts(true, mac.shop); await settled(mac, web); assert.match(await stored(drive), /Shop title/); const [run, problem] = ["run", "miss"].map((kind) => all.find(({ project, ...body }) => project === mac.bank.id && ("visits" in body) === (kind === "run"))), { taken: _, ...numbers } = problem, { seq } = await hub.exchange("me", 0, []);
  assert.ok(run); for (let at = 0; at < 500; at += 100) await hub.exchange("me", seq, Array.from({ length: 100 }, (_, turn) => ({ kind: "miss", id: `miss-0${at + turn}`, base: 0, body: JSON.stringify({ ...numbers, key: `p-${at + turn}` }) })));
  const last = JSON.parse((await hub.exchange("me", 0, [])).things.find(({ kind, body }) => kind === "miss" && body?.includes("Shop problem")).body), { seq: then } = await hub.exchange("me", 0, []);
  await hub.exchange("me", then, Array.from({ length: 5 }, (_, turn) => ({ kind: "miss", id: `miss-z${turn}`, base: 0, body: JSON.stringify({ ...last, key: `p-z${turn}` }) })));
  await web.sync.now(); web.sync.texts(false); await web.sync.now(); assert.doesNotMatch(await stored(drive), /Shop (title|problem)/); assert.ok((await marks()).filter(({ taken }) => taken).length > 400);
  // What is big does not all fit either, however few there are.
  const wide = memoryDrive(), big = createHub(wide), one = twoProjects(big, { texts: false }), window = place(big, { passing: true }), long = bare("run", one.store.runs()[0]);
  one.sync.texts(true, one.shop); await settled(one, window); const start = (await big.exchange("me", 0, [])).seq, visits = Array.from({ length: 250 }, () => long.visits[0]);
  for (let at = 0; at < 160; at += 20) await big.exchange("me", start, Array.from({ length: 20 }, (_, turn) => ({ kind: "run", id: `run-0${at + turn}`, base: 0, body: JSON.stringify({ ...long, task: `task-${at + turn}`, visits }) })));
  await window.sync.now(); assert.ok(window.sync.size() > 5_000_000); window.sync.texts(false); await window.sync.now(); assert.doesNotMatch(await stored(wide), /Shop (title|problem)/);
  // A full account has no room left for anything, and still lets the texts go out.
  const near = memoryDrive(), house = createHub(near), full = twoProjects(house, { texts: false }), page = place(house, { passing: true });
  full.sync.texts(true, full.shop); await settled(full, page); assert.match(await stored(near), /Shop title/);
  const [counter] = await near.read(["accounts/me"]), small = createHub(near, { mostBytes: counter.bytes - 1_000_000 }); await near.write([["accounts/me", { ...counter }]]);
  const sync = page.store.sync({ connect: () => ({ account: "me", exchange: (since, changes) => small.exchange("me", since, changes, { whole: true }) }) }); sync.texts(false); await sync.now(); assert.doesNotMatch(await stored(near), /Shop (title|problem)/);
  assert.equal(sizeOf("flow", JSON.stringify({ flow: { steps: [] }, agents: [], taken: "x".repeat(99) })) > 99, true, "only the mark of a task or a problem counts nothing");
});

// Counted from the one with the mark: how many are older, how many newer, and when the next task ended.
for (const [older, newer, from] of [[0, 130, 300], [10, 119, 300], [5, 120, 300], [0, 130, -300]]) test(`a no on the web stays when two computers brought more tasks than one place keeps: ${older} older, ${newer} newer, the next at ${from}`, async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), web = place(hub, { passing: true }), other = place(hub, { texts: false }), away = place(hub); mac.run("Shop title", "No"); collect(mac.store); await settled(mac, other, away, web);
  web.sync.texts(false); await web.sync.now(); const run = mac.store.runs()[0]; await other.sync.now();
  // As if they had arrived there since then: more than the limit, and what is over it goes.
  const { seq } = await hub.exchange("me", 0, []), at = (turn) => new Date(Date.now() + (turn < older ? turn - 100 : turn + 1) * 60_000).toISOString();
  await hub.exchange("me", seq, Array.from({ length: older + newer }, (_, turn) => ({ kind: "run", id: `run-x${turn}`, base: 0, body: JSON.stringify({ ...bare("run", { ...run, task: `task-${turn}` }), started: at(turn), finished: at(turn) }) })));
  await other.sync.now(); tasksOf(other.store, mac.project.id, "Elsewhere", 1, from); await settled(other); assert.equal(other.store.runs().length, 120);
  await away.sync.now(); assert.equal(away.sync.status().texts, false);
});

// One computer runs what one place keeps, or two do, or a new one hears both at once and in the other order.
for (const who of ["one computer", "two computers", "a new computer"]) test(`the last no on the web is the one that stays, also over the mark of one before it: ${who}`, async (context) => {
  const drive = memoryDrive(), hub = createHub(drive), mac = computer(hub, { texts: false }), web = place(hub, { passing: true }), other = place(hub, { texts: false }), third = who === "two computers" ? [place(hub, { texts: false })] : [], shop = mac.project.id, bank = mac.more("Bank");
  mac.run("Shop title", "No"); collect(mac.store); tasksOf(mac.store, bank.id, "Numbers", 119);
  // Everybody hears the first no, and then there is a new yes.
  mac.sync.texts(true, shop); await settled(mac, web, other, ...third); web.sync.texts(false); await web.sync.now(); await settled(mac, other, ...third, web); assert.deepEqual(mac.sync.status().textsOf, []);
  mac.sync.texts(true, shop); await settled(mac, web, other, ...third); assert.match(await stored(drive), /Shop title/);
  // The second no comes while they are away, and they run as many tasks as one place keeps.
  context.mock.method(Date, "now", ((now) => () => now() + 1000)(Date.now)); web.sync.texts(false); await web.sync.now();
  tasksOf(other.store, bank.id, "Elsewhere", 120, 200); for (const { store, sync } of third) { tasksOf(store, bank.id, "Third", 120, 400); await sync.now(); } await other.sync.now();
  const last = who === "a new computer" ? place(hub, { texts: false }) : other; await settled(last); tasksOf(last.store, bank.id, "Elsewhere", 1, 600); await settled(last, web); assert.equal(last.store.runs().length, 120);
  tasksOf(mac.store, shop, "Later", 1, 800); await settled(mac, web); assert.doesNotMatch(await stored(drive), /Shop title|Later/); assert.deepEqual(mac.sync.status().textsOf, []);
});

// A mark of 0.11.0 or before has no time. Among those the order heard counts, and one with a time is later than all of them.
for (const [what, leaves, stays, last] of [["two without a time", "t-ffffffffffffffff", "t-0000000000000000", "t-0000000000000000"], ["one with a time", "t-mjr3k2p8-0000000000000000", "t-ffffffffffffffff", "t-mjr3k2p8-0000000000000000"]]) test(`the last no on the web stays also among marks of an earlier version: ${what}`, async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub, { texts: false }), other = place(hub, { texts: false }); mac.run("Shop title", "No"); collect(mac.store); const [run] = mac.store.runs();
  // One more than the limit. The oldest leaves, and its mark was heard first.
  await hub.exchange("me", 0, Array.from({ length: 121 }, (_, turn) => { const at = new Date(Date.now() + turn * 60_000).toISOString(), taken = [leaves, stays][turn]; return { kind: "run", id: `run-x${turn}`, base: 0, body: JSON.stringify({ ...bare("run", { ...run, task: `task-${turn}` }), started: at, finished: at, ...(taken ? { taken } : {}) }) }; }));
  await other.sync.now(); assert.equal(other.store.runs().length, 121); tasksOf(other.store, mac.project.id, "Elsewhere", 1, 300); await settled(other);
  const marked = (await hub.exchange("me", 0, [])).things.filter(({ kind, body }) => kind === "run" && body).map(({ body }) => JSON.parse(body)).filter(({ taken }) => taken); assert.deepEqual(marked.map(({ started, taken }) => [Date.parse(started) > Date.now() + 200 * 60_000, taken]), [[true, last]]);
});

test("a task that goes on keeps the mark of the no", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), web = place(hub, { passing: true }); mac.run("Shop title", "No"); collect(mac.store); await settled(mac, web); web.sync.texts(false); await settled(web, mac);
  const mark = async () => JSON.parse((await hub.exchange("me", 0, [])).things.find(({ kind }) => kind === "run").body), before = await mark(), [run] = mac.store.runs(); assert.ok(before.taken);
  mac.store.keepRun({ ...run, visits: [...run.visits, run.visits.at(-1)] }); await settled(mac, web); const now = await mark(); assert.deepEqual([now.taken, now.visits.length], [before.taken, run.visits.length + 1]);
});

test("the yes for one project ends when the project is gone, and does not count again when it comes back", async () => {
  const edit = ({ store }, id) => { const { rev, ...project } = store.readProject(id); store.saveProject(id, { ...project, name: "Shop edited" }, rev); };
  // Taken out on the web and then removed there, while it was edited here, with and without another project to tell it.
  for (const alone of [false, true]) {
    const drive = memoryDrive(), hub = createHub(drive), mac = twoProjects(hub, { texts: false }), web = place(hub, { passing: true }), { shop, bank } = mac;
    if (alone) mac.store.removeProject(bank.id);
    mac.sync.texts(true, shop); await settled(mac, web); edit(mac, shop); web.sync.texts(false); await web.sync.now(); web.store.removeProject(shop); await web.sync.now();
    await settled(mac, web); assert.deepEqual(titles(web).filter((title) => title !== "Task"), []); assert.doesNotMatch(await stored(drive), /Shop (title|reason|problem|why)/); assert.deepEqual([mac.sync.status().textsOf, await noteOf(mac.home), mac.store.readProject(shop).name], [[], "", "Shop edited"]);
  }
  // Removed here, and edited on another computer that brings it back.
  const drive = memoryDrive(), hub = createHub(drive), mac = twoProjects(hub, { texts: false }), other = place(hub, { texts: false }), { shop, bank } = mac;
  mac.sync.texts(true, shop); mac.sync.texts(true, bank.id); await settled(mac, other); edit(other, shop); mac.store.removeProject(shop);
  assert.deepEqual(mac.sync.status().textsOf, [bank.id]); await mac.sync.now(); assert.doesNotMatch(await noteOf(mac.home), new RegExp(shop));
  await settled(other, mac); assert.equal(mac.store.readProject(shop).name, "Shop edited"); assert.deepEqual(mac.sync.status().textsOf, [bank.id]); assert.doesNotMatch(await stored(drive), /Shop (title|reason|problem|why)/); assert.match(await stored(drive), /Bank title/);
  // Removed on another computer: only the yes of that one ends.
  mac.sync.texts(true, shop); await settled(mac, other); assert.match(await stored(drive), /Shop title/); other.store.removeProject(shop); await settled(other, mac);
  assert.deepEqual(mac.sync.status().textsOf, [bank.id]); assert.doesNotMatch(await noteOf(mac.home), new RegExp(shop)); assert.match(await stored(drive), /Bank title/);
});

test("the yes for one project is for one account, one login and what ran on this computer", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = twoProjects(hub, { texts: false }), { shop } = mac, at = (account, login) => mac.store.sync({ connect: () => ({ account, login, exchange: (since, changes) => hub.exchange(account, since, changes) }) });
  const first = at("me", "one"); first.texts(true, shop); await first.now(); assert.match(await stored(drive), /Shop title/);
  const again = at("me", "two"); assert.deepEqual(again.status().textsOf, []); mac.run("Shop out", "No"); collect(mac.store); await again.now(); assert.doesNotMatch(await stored(drive), /Shop (title|out)/);
  // A new yes starts from nothing: the one of the other login does not come along.
  again.texts(true, mac.bank.id); assert.deepEqual(again.status().textsOf, [mac.bank.id]); again.texts(false); first.texts(true, shop);
  const other = at("company", "one"); assert.deepEqual(other.status().textsOf, []); other.accept(); await other.now(); assert.match(await stored(drive, "company"), /"kind":"run"/); assert.doesNotMatch(await stored(drive, "company"), /Shop (title|out)/);

  const near = memoryDrive(), house = createHub(near), giver = computer(house, { texts: false }), taker = place(house, { texts: false });
  giver.run("Of the giver", "No"); collect(giver.store); await settled(giver, taker);
  taker.sync.texts(true, giver.project.id); await settled(taker, giver); assert.doesNotMatch(await stored(near), /Of the giver/);
});

test("in the terminal and in Studio the yes for one project names it, and a wrong name turns nothing on", async (context) => {
  const mac = computer(createHub(memoryDrive()), { texts: false }), bank = mac.more("Bank"), shop = mac.project.id, cli = fileURLToPath(new URL("../scripts/toscanini.mjs", import.meta.url)), room = temporary("user");
  writeFileSync(join(mac.home, "account.json"), JSON.stringify({ url: "http://127.0.0.1:9", secret: "s", account: "me", email: "me@example.com" }));
  const run = (...args) => { const { stdout, stderr } = spawnSync(process.execPath, [cli, "history", "texts", ...args], { cwd: mac.root, encoding: "utf8", env: { ...process.env, HOME: room, TOSCANINI_HOME: mac.home } }); return stdout + stderr; };
  const said = () => { const { texts, textsOf, told } = syncOf(mac.store, mac.home).status(); return [texts, textsOf, told]; }, nothing = [false, [], false];
  assert.match(run("on", "--project", "Shop"), /Only a person can turn this on/); assert.deepEqual(said(), nothing);
  mac.more("Twice"); mac.more("Twice");
  for (const on of ["on", "off"]) for (const [name, wanted] of [["Nobody", /no project called "Nobody"/], ["", /no project called ""/], ["Twice", /more than one project called "Twice"/]]) assert.match(run(on, "--project", name), wanted);
  assert.match(run("on", "Shop"), /--project/); assert.deepEqual(said(), nothing);

  const lines = [], asked = []; context.mock.method(console, "log", (text) => lines.push(text));
  const choose = (on, project) => { lines.length = 0; asked.length = 0; return chooseTexts(mac.store, on, mac.home, { project, ask: async (question) => { asked.push(question); return true; } }); };
  await choose(true, mac.project); assert.match(asked[0], /name cannot be recognized[^]*titles, links and texts of Shop too/); assert.deepEqual(said(), [false, [shop], true]);
  assert.match(lines[0], /texts of Shop go to your account from now on.*toscanini history texts off --project "Shop"/);
  const [twin] = mac.store.projects().items.filter(({ name }) => name === "Twice"); await choose(true, twin); assert.match(lines[0], new RegExp(`off --project ${twin.id}$`, "m")); await choose(false, twin);
  assert.match(run("off", "--project", "shop"), /runs here in Shop stay on this computer/); assert.deepEqual(said(), [false, [], true]);
  await choose(true); assert.match(asked[0], /Send titles, links and texts too/); await choose(true, mac.project); assert.deepEqual([asked, said()[0]], [[], true]); assert.match(lines[0], /all projects already go/);
  assert.match(run("off", "--project", "Shop"), /texts of all projects go/); assert.equal(said()[0], true); assert.match(run("off"), /stay on this computer/);

  const server = createStudio({ home: mac.home, userHome: room }); closing.push(() => server.close());
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${server.address().port}`, put = async (body) => (await fetch(`${url}/api/texts`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).status;
  for (const project of ["", null, 7, "nobody"]) assert.equal(await put({ on: true, project }), 400, String(project));
  assert.deepEqual(said().slice(0, 2), [false, []]);
  assert.equal(await put({ on: "yes", project: shop }), 200); assert.deepEqual(said()[1], [], "only a plain yes counts");
  assert.deepEqual(await Promise.all([put({ on: true, project: shop }), put({ on: true, project: bank.id })]), [200, 200]);
  assert.deepEqual((await (await fetch(`${url}/api/state`)).json()).sync.textsOf.sort(), [shop, bank.id].sort());
});

test("whether Toscanini saw the answer of the person goes as a number does, and the words do not", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = computer(hub, { texts: false }), web = place(hub, { passing: true }), other = place(hub, { texts: false }), task = mac.run("Login", "No"), folder = temporary("cloud");
  mkdirSync(join(folder, "x"));
  const whole = { ...task, id: "20260101-101010-cloud", title: "Cloud title", answers: task.history.slice(0, 3).map(({ step, at }, turn) => ({ step, words: "Cloud answer", go: "on", at, ...[{ heard: false }, { heard: true }, { heard: "yes" }][turn] })) };
  const write = (body) => { mkdirSync(join(folder, whole.id), { recursive: true }); writeFileSync(join(folder, whole.id, "task.json"), JSON.stringify(body)); return recordsIn(folder, mac.project.id).runs[0]; }, answersIn = (at) => at.store.runs().find(({ task }) => task.startsWith("20260101")).visits.flatMap(({ answers }) => answers);
  // Added by a version that did not keep it, and then again.
  const old = write({ ...whole, answers: whole.answers.map(({ heard, ...answer }) => answer) }); assert.equal(old.visits.some(({ answers }) => answers.some((answer) => "heard" in answer)), false);
  mac.store.keepRun(old); await settled(mac, web, other);
  const run = write(whole); assert.deepEqual(run.visits.flatMap(({ answers }) => answers.map(({ heard }) => heard)), [false, true, undefined]);
  assert.equal(mac.store.keepRun(run), true); await settled(mac, web, other);
  for (const at of [web, other]) assert.deepEqual(answersIn(at), [{ words: "", go: "on", heard: false }, { words: "", go: "on", heard: true }, { words: "", go: "on" }]);
  assert.deepEqual(answersIn(mac).map(({ words, heard }) => [words, heard]), [["Cloud answer", false], ["Cloud answer", true], ["Cloud answer", undefined]]);
  assert.doesNotMatch(await stored(drive), /Cloud/);
  const before = await number(hub); assert.equal(mac.store.keepRun(run), false); await settled(mac, web, other); assert.equal(await number(hub), before);
  assert.throws(() => cleanRun({ ...run, visits: run.visits.map((visit) => ({ ...visit, answers: [{ words: "", go: "on", heard: "yes" }] })) }), /an answer is not right/);
});

const unseen = (text) => { const body = JSON.parse(text); for (const visit of body.visits) visit.answers = visit.answers.map(({ heard, ...answer }) => answer); return JSON.stringify(body); };
test("a task that comes back without who was seen, from an earlier version, does not go up and down for ever", async () => {
  for (const answers of [[false, false], [true, false], [true, true]]) {
    const hub = createHub(memoryDrive()), mac = computer(hub, { texts: answers[0] }), other = place(hub, { texts: answers[1] }), task = mac.run("Login", "No"); collect(mac.store);
    const [run] = mac.store.runs(), seen = { ...run, visits: run.visits.map((visit) => ({ ...visit, answers: [{ words: "Go", go: "on", heard: false }] })) };
    await settled(mac, other); for (const { store } of [mac, other]) store.keepRun(seen); await settled(mac, other);
    // What the earlier version of another computer sends, each time it hears who was seen: its server and its page know no such field.
    let sent = 0; const earlier = async () => { const { things, seq } = await hub.exchange("me", 0, []), thing = things.find(({ kind }) => kind === "run"), body = unseen(thing.body); if (body !== thing.body) { sent += 1; await hub.exchange("me", seq, [{ kind: "run", id: thing.id, base: thing.seq, body }]); } };
    for (let turn = 0; turn < 3; turn += 1) { await earlier(); await settled(mac, other); }
    const after = await number(hub); for (let turn = 0; turn < 3; turn += 1) { await earlier(); await settled(mac, other); }
    assert.equal(await number(hub), after, answers.join()); assert.ok(sent > 0);
    assert.equal(mac.store.runs()[0].task, task.id);
  }
});

test("an earlier version on the same computer and this one do not answer each other for ever about who was seen", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub, { texts: false }), web = place(hub, { passing: true }); mac.run("Login", "No"); collect(mac.store);
  const [run] = mac.store.runs(), seen = (heard) => ({ ...run, visits: run.visits.map((visit) => ({ ...visit, answers: [{ words: "Go", go: "on", ...(heard === undefined ? {} : { heard }) }] })) }), shows = () => web.store.runs()[0].visits[0].answers[0].heard;
  const db = new Database(join(mac.home, "toscanini.db")); closing.push(() => db.close());
  // It reads the same records and marks, and leaves out what it does not know.
  const earlier = async () => { for (const { id, body, seq } of (await hub.exchange("me", 0, [])).things.filter(({ kind }) => kind === "run")) { const text = unseen(body), { mark } = db.prepare("SELECT mark FROM run_marks WHERE kind = 'run' AND id = ?").get(id); if (mark === markOf(text)) continue; const { done } = await hub.exchange("me", seq, [{ kind: "run", id, base: seq, body: text }]); db.prepare("UPDATE run_marks SET seq = ?, mark = ? WHERE kind = 'run' AND id = ?").run(done[0].seq, markOf(text), id); } };
  // Added again with who was seen: it goes, once, also when the answer of the account is lost on the way.
  mac.store.keepRun(seen()); await settled(mac, web); assert.equal(shows(), undefined); mac.store.keepRun(seen(true));
  await mac.store.sync({ connect: () => ({ account: "me", exchange: async () => { throw new Error("offline"); } }) }).now().catch(() => {}); await settled(mac, web); assert.equal(shows(), true);
  const turns = async () => { const numbers = []; for (let turn = 0; turn < 5; turn += 1) { await earlier(); await settled(mac, web); numbers.push(await number(hub)); } return numbers; };
  const numbers = await turns(); assert.deepEqual(numbers, Array(5).fill(numbers[0])); assert.equal(mac.store.runs()[0].visits[0].answers[0].heard, true);
  // What is really new in the task still goes, with who was seen.
  mac.store.keepRun({ ...seen(true), visits: [...seen(true).visits, { ...seen(false).visits[0], state: "cancelled", to: undefined }], status: "cancelled" }); await settled(mac, web); assert.equal(web.store.runs()[0].visits.at(-1).answers[0].heard, false);
  const later = await turns(); assert.deepEqual(later, Array(5).fill(later[0]));
  // Also when the earlier version was the last one to sync before the task went on.
  await earlier(); const { visits } = mac.store.runs()[0]; mac.store.keepRun({ ...seen(true), visits: [...visits, visits.at(-1)], status: "cancelled" }); await settled(mac, web);
  assert.deepEqual([mac, web].map(({ store }) => store.runs()[0].visits.length), [visits.length + 1, visits.length + 1]);
});

test("two problems without their words are still two, the same address is one everywhere, and what is told again keeps the words that were here", async () => {
  for (const answers of [[false, false], [true, false], [true, true]]) {
    const hub = createHub(memoryDrive()), mac = computer(hub, { texts: answers[0] }), web = place(hub, { passing: true }), task = mac.run("Login", "No"), at = new Date().toISOString(); collect(mac.store);
    for (const title of ["One", "Two"]) mac.store.keepMiss(miss(task, { project: mac.project.id, title, link: "", at }));
    await mac.sync.now();
    const other = place(hub, { texts: answers[1] }); await settled(other, web);
    assert.deepEqual([missed(other), missed(web)], [2, 2]);
    const tell = (from, more) => from.store.keepMiss(miss(allTasks(from.store).tasks[0], { project: mac.project.id, link: "https://x.y/1", ...more }));
    // Both tell the same one before they hear of each other, and one of them tells it again.
    tell(mac, { title: "Told on the Mac", why: "Mac why", learned: [{ text: "Lesson", done: false }] }); tell(other, { title: "Told there", why: "There" });
    await settled(mac, other, web);
    assert.deepEqual([missed(mac), missed(other), missed(web)], [3, 3, 3], answers.join());
    tell(other, { title: "Told there", why: "There", level: "P1", learned: [{ text: "Lesson", done: true }] }); await settled(other, mac, web);
    assert.deepEqual([missed(mac), missed(other), missed(web)], [3, 3, 3]);
    const mine = allTasks(mac.store).misses.find(({ link, level }) => level === "P1");
    // Only the words say which lesson is in use. Without them it is counted.
    assert.deepEqual([mine.level, mine.learned.filter(({ done }) => done), mine.run], ["P1", [{ text: answers[1] ? "Lesson" : "", done: true }], task.id]);
    if (!answers[1]) assert.deepEqual([mine.title, mine.why], ["Told on the Mac", "Mac why"]);
    assert.deepEqual(problems(mac).filter(([title]) => ["One", "Two"].includes(title)).length, 2);
  }
});

test("a full account takes no words from the computers that share it", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub, { texts: false }), other = place(hub, { texts: false }), task = mac.run("First", "No"); collect(mac.store);
  const [run] = mac.store.runs(), old = (at) => new Date(Date.UTC(2020, 0, 1) + at * 1000).toISOString();
  for (let at = 0; at < 119; at += 1) mac.store.keepRun({ ...run, task: `old-${at}`, title: `Old ${at}`, started: old(at), finished: old(at) });
  for (let at = 0; at < 200; at += 1) mac.store.keepMiss(miss(task, { project: mac.project.id, title: `Old ${at}`, link: "", at: old(at) }));
  await settled(mac, other);
  for (const [{ store }, name] of [[mac, "Only here"], [other, "Only there"]]) { store.keepRun({ ...run, task: name.toLowerCase().replace(" ", "-"), title: name, started: old(1e7), finished: old(1e7) }); store.keepMiss(miss(task, { project: mac.project.id, title: name, link: "", at: old(1e7) })); }
  await settled(mac, other);
  for (const [at, name] of [[mac, "Only here"], [other, "Only there"]]) { assert.ok(titles(at).includes(name), name); assert.ok(problems(at).some(([title, why]) => title === name && why), name); }
});

test("a task that went on elsewhere has the new numbers and the words from here, and a project that comes back does not undo a no", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = computer(hub, { texts: false }), other = place(hub, { texts: false });
  let task = start(mac.root, { title: "Open of Maria", type: "feature" }); mac.say(task, "dev", "approve", "Dev of Maria"); task = move(mac.root, task); collect(mac.store); await settled(mac, other);
  const [copy] = other.store.runs();
  other.store.keepRun({ ...copy, status: "cancelled", finished: new Date().toISOString() }); await settled(other, mac);
  // Without the folder here, only what is kept tells.
  spawnSync("rm", ["-r", join(mac.root, ".toscanini/runtime/tasks")]);
  const [head] = allTasks(mac.store).tasks, detail = oneTask(mac.store, mac.project.id, task.id);
  assert.deepEqual([head.title, head.status, head.bare, detail.visits[0].agents[0].text], ["Open of Maria", "cancelled", undefined, "Dev of Maria"]);

  mac.sync.texts(true); await settled(mac, other); assert.match(await stored(drive), /Maria/);
  mac.store.removeProject(mac.project.id); mac.sync.texts(false);
  const { rev, path, id, ...project } = other.store.projects().items[0]; other.store.saveProject(id, { ...project, name: "Renamed" }, rev);
  await settled(other, mac);
  assert.deepEqual([mac.store.projects().items.map(({ name }) => name), titles(mac)], [["Renamed"], ["Open of Maria"]]);
  assert.doesNotMatch(await stored(drive), /Maria/);
});

test("an earlier version on the same computer, or one with a record of its own making, takes no words and sends none", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = computer(hub, { texts: false }), task = mac.run("Login", "Words"); collect(mac.store); await mac.sync.now();
  const db = new Database(join(mac.home, "toscanini.db"));
  // It writes the whole record in its place while this one is open.
  const { id } = db.prepare("SELECT id FROM records WHERE kind = 'run'").get(); db.prepare("UPDATE records SET body = ? WHERE id = ?").run(JSON.stringify(mac.store.runs()[0]), id); db.close();
  await mac.sync.now();
  assert.doesNotMatch(await stored(drive), /Login|Words/); assert.deepEqual(titles(mac), ["Login"]);
  // A date is a date, whatever was written there.
  const [body] = mac.store.runs(); mac.store.keepRun({ ...body, task: "by-hand", started: "28 Dec 2026 10:00 (Maria Souza)" }); await mac.sync.now();
  assert.match(await stored(drive), /2026-12-28T/); assert.doesNotMatch(await stored(drive), /Maria/);
  assert.ok(task.id);
});

test("only a person turns the texts on, in a terminal or in Studio, and is told at the upgrade", async () => {
  const mac = computer(createHub(memoryDrive()), { texts: false }), cli = fileURLToPath(new URL("../scripts/toscanini.mjs", import.meta.url)), room = temporary("user");
  const run = (...args) => { const { stdout, stderr } = spawnSync(process.execPath, [cli, ...args], { cwd: mac.root, encoding: "utf8", env: { ...process.env, HOME: room, TOSCANINI_HOME: mac.home, CLAUDE_CONFIG_DIR: "", CODEX_HOME: "" } }); return stdout + stderr; };
  assert.match(run("history", "texts", "on"), /not connected to an account/);
  assert.doesNotMatch(run("setup"), /history texts on/);
  writeFileSync(join(mac.home, "account.json"), JSON.stringify({ url: "http://127.0.0.1:9", secret: "s", account: "me", email: "me@example.com" }));
  const status = () => syncOf(mac.store, mac.home).status();
  assert.match(run("history", "texts", "on"), /Only a person can turn this on/);
  assert.deepEqual([status().texts, status().told, "login" in status()], [false, false, false]);
  assert.match(run("setup"), /stay on this computer\.\nTo send the texts too: toscanini history texts on/);
  assert.match(run("history", "texts"), /on or off/);
  await chooseTexts(mac.store, true, mac.home, { ask: async (question) => /name cannot be recognized/.test(question) });
  assert.equal(status().texts, true);
  assert.match(run("history", "texts", "off"), /stay on this computer\.\nNote: your account does not know it yet: 127\.0\.0\.1:9 could not be reached/);
  assert.deepEqual([status().texts, status().told], [false, true]);
  assert.doesNotMatch(run("setup"), /history texts on/);

  const server = createStudio({ home: mac.home, userHome: room }); closing.push(() => server.close());
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${server.address().port}`, choose = (on) => fetch(`${url}/api/texts`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on }) });
  assert.equal((await choose(true)).status, 200);
  assert.equal((await (await fetch(`${url}/api/state`)).json()).sync.texts, true);
  await choose("yes"); assert.equal(status().texts, false, "only a plain yes counts");
  // A task without its texts is told by its type.
  const [body] = (mac.run("Login", "No"), collect(mac.store), mac.store.runs()), other = bare("run", { ...body, task: "20260101-101010-other" }); mac.store.keepRun(other);
  mac.store.keepMiss(bare("miss", { ...miss({ id: other.task, title: "" }), project: mac.project.id }));
  assert.match(run("history"), /Feature, ran on another computer\n {4}got through: P2\n/);
});

test("the login says what goes, asks before any text does, and only a yes sends them", async (context) => {
  const said = []; context.mock.method(console, "log", (text) => said.push(text));
  for (const [answer, texts] of [[true, true], [false, false]]) {
    const drive = memoryDrive(), hub = createHub(drive), mac = computer(hub, { texts: false }), json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
    mac.run("Of Maria", "Maria"); collect(mac.store);
    const fetcher = async (url, { method, body }) => (method === "GET" ? json({ account: "me", email: "me@example.com" }) : json(await hub.exchange("me", ...(({ since, changes }) => [since, changes])(JSON.parse(body)))));
    let asked = "";
    // A Studio that is open sends while the question waits.
    const ask = async (question) => { asked = question; await syncOf(mac.store, mac.home, { fetcher }).now(); assert.match(await stored(drive), /"kind":"run"/); assert.doesNotMatch(await stored(drive), /Maria/); return answer; };
    said.length = 0;
    await loginCommand((work) => work(mac.store), { home: mac.home, fetcher, ask, open: () => {}, wait: 1 });
    assert.match(asked, /name cannot be recognized[^]*Send titles, links and texts too\?/); assert.match(said.join("\n"), /verdicts, times, tokens[^]*stay on this computer/);
    assert.equal(/Maria/.test(await stored(drive)), texts);
    assert.deepEqual([syncOf(mac.store, mac.home).status().texts, syncOf(mac.store, mac.home).status().told], [texts, true]);
  }
});

test("a no on the web counts once: a yes after it holds, whatever the other computers do", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = computer(hub), other = computer(hub), web = place(hub, { passing: true }), yes = async (at) => { await at.sync.now(); at.sync.texts(true); };
  let open = start(mac.root, { title: "Open on the Mac", type: "feature" }); mac.say(open, "dev", "approve"); open = move(mac.root, open);
  collect(mac.store); await settled(mac, other, web);
  web.sync.texts(false); await web.sync.now(); assert.doesNotMatch(await stored(drive), /Open on/);
  // The task goes on before the second computer hears it, which still has to stop.
  mac.store.keepRun({ ...mac.store.runs().find(({ task }) => task === open.id), status: "cancelled", finished: new Date().toISOString() }); await mac.sync.now(); await mac.sync.now();
  // This one has nothing of its own in the account, so only the task of the Mac can tell it.
  await other.sync.now();
  assert.deepEqual([mac, other].map(({ sync }) => sync.status().texts), [false, false]);
  for (const title of ["On the other", "Later there"]) other.run(title, "No"); collect(other.store); await settled(mac, other); assert.doesNotMatch(await stored(drive), /Open on|On the other|Later there/);
  await yes(mac); await yes(other); await settled(mac, other); assert.match(await stored(drive), /Later there/);
  mac.sync.texts(false); await settled(mac, other); assert.equal(other.sync.status().texts, true);
  assert.match(await stored(drive), /On the other/); assert.doesNotMatch(await stored(drive), /Open on/);
  mac.run("One more", "No"); collect(mac.store); await settled(mac, other); assert.equal(other.sync.status().texts, true);
});

test("no text goes before the computer heard that it was taken out, and the yes in the terminal comes after that", async () => {
  const drive = memoryDrive(), hub = createHub(drive), web = place(hub, { passing: true }), mac = computer(hub), went = [];
  mac.run("First", "No"); collect(mac.store); await settled(mac, web); web.sync.texts(false); await web.sync.now();
  mac.run("Offline", "No"); collect(mac.store);
  const sync = mac.store.sync({ connect: () => ({ account: "me", exchange: (since, changes) => { went.push(JSON.stringify(changes)); return hub.exchange("me", since, changes); } }) });
  await sync.now(); assert.doesNotMatch(went.join(), /Offline/); assert.equal(sync.status().texts, false);
  // A computer that did not sync since then: the no is older than its yes.
  const late = computer(hub, { texts: false }); late.run("Late", "No"); collect(late.store);
  writeFileSync(join(late.home, "account.json"), JSON.stringify({ url: "http://x", secret: "s", account: "me", email: "me@example.com" }));
  const fetcher = async (url, { body }) => ({ ok: true, status: 200, json: async () => hub.exchange("me", JSON.parse(body).since, JSON.parse(body).changes) });
  await chooseTexts(late.store, true, late.home, { fetcher, ask: async () => true });
  assert.equal(syncOf(late.store, late.home).status().texts, true); assert.match(await stored(drive), /Late/);
  // All were on here, and ended on the web meanwhile: a yes for one project is still asked for.
  await web.sync.now(); web.sync.texts(false); await web.sync.now(); let asked = 0;
  await chooseTexts(late.store, true, late.home, { fetcher, project: late.project, ask: async () => { asked += 1; return true; } });
  assert.deepEqual([asked, syncOf(late.store, late.home).status().texts, syncOf(late.store, late.home).status().textsOf], [1, false, [late.project.id]]);
  // Taken out on the web between that yes and the sync after it: the terminal does not say that they go.
  const cut = async (...given) => { if (syncOf(late.store, late.home).status().textsOf.length) { await web.sync.now(); web.sync.texts(false); await web.sync.now(); } return fetcher(...given); };
  syncOf(late.store, late.home).texts(false); await syncOf(late.store, late.home, { fetcher }).now();
  await assert.rejects(chooseTexts(late.store, true, late.home, { fetcher: cut, project: late.project, ask: async () => true }), /taken out of your account on the web/); assert.deepEqual(syncOf(late.store, late.home).status().textsOf, []);
});

test("after signing out the next login sends nothing until it is answered, and what came from another computer stays in its account", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = computer(hub, { texts: false }), json = (body) => ({ ok: true, status: 200, json: async () => body });
  const fetcher = async (url, { method, body }) => (method !== "POST" ? json({ account: "me", email: "me@example.com" }) : json(await hub.exchange("me", JSON.parse(body).since, JSON.parse(body).changes)));
  const enter = (ask) => loginCommand((work) => work(mac.store), { home: mac.home, fetcher, ask, open: () => {}, wait: 1 });
  mac.run("First", "No"); collect(mac.store); await enter(async () => true); assert.match(await stored(drive), /First/);
  await logout(mac.home, { fetcher }); mac.run("Signed out", "No"); collect(mac.store);
  await enter(async () => { await syncOf(mac.store, mac.home, { fetcher }).now(); assert.doesNotMatch(await stored(drive), /Signed out|First/); return false; });
  assert.doesNotMatch(await stored(drive), /Signed out|First/);

  const near = createHub(memoryDrive()), giver = computer(near), elsewhere = memoryDrive(), far = createHub(elsewhere), taker = place(near, { texts: false });
  giver.run("Of the giver", "No"); collect(giver.store); await settled(giver, taker); assert.deepEqual(titles(taker), ["Of the giver"]);
  const sync = taker.store.sync({ connect: () => ({ account: "company", exchange: (since, changes) => far.exchange("company", since, changes) }) }); sync.accept(); await sync.now();
  sync.texts(true); await sync.now();
  assert.match(await stored(elsewhere, "company"), /"kind":"run"/); assert.doesNotMatch(await stored(elsewhere, "company"), /Of the giver/);
});

/** The records as the version before kept them: whole, with no other place for the texts. */
async function asBefore({ home, store }, change) {
  const db = new Database(join(home, "toscanini.db")), all = { run: store.runs(), miss: store.misses().map(({ id, key, ...body }) => body) };
  for (const kind of ["run", "miss"]) for (const { id } of db.prepare("SELECT id FROM records WHERE kind = ? AND deleted = 0").all(kind)) {
    const body = JSON.stringify(change(kind, all[kind].shift()));
    db.prepare("UPDATE records SET body = ? WHERE kind = ? AND id = ?").run(body, kind, id); db.prepare("UPDATE run_marks SET mark = ? WHERE kind = ? AND id = ?").run(markOf(body), kind, id);
  }
  // It left a note for each task it read from its folder.
  db.exec("UPDATE OR REPLACE notes SET name = 'run:' || substr(name, 7) WHERE name LIKE 'words:%'; DELETE FROM words; DELETE FROM notes WHERE name = 'computer'"); db.close();
}
test("an upgrade keeps the words before anything arrives, claims nothing that ran elsewhere, and takes nothing from a computer that waits", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = computer(hub, { texts: false }), other = place(hub, { texts: false });
  let task = start(mac.root, { title: "Open here", type: "feature" }); mac.say(task, "dev", "approve", "Dev words"); task = move(mac.root, task); collect(mac.store);
  mac.store.keepMiss(miss(task, { project: mac.project.id, title: "Problem here", link: "https://x.y/1" })); await settled(mac, other);
  const [run] = mac.store.runs(), { id, key, ...problem } = mac.store.misses()[0];
  // That version did not take out an email, which is in all the texts of that time.
  await asBefore(mac, (kind, body) => (kind === "run" ? { ...body, title: "Open here ana@acme.com", visits: body.visits.map((visit) => ({ ...visit, agents: visit.agents.map((agent) => ({ ...agent, text: `${agent.text} ana@acme.com` })) })) } : { ...body, why: `${body.why} ana@acme.com` })); await asBefore(other, (kind) => (kind === "run" ? run : problem));
  const { seq } = await hub.exchange("me", 0, []);
  // The server had them whole too.
  await drive.write((await drive.after("accounts/me/things", 0)).filter(({ kind }) => ["run", "miss"].includes(kind)).map(({ kind, id, seq }) => [`accounts/me/things/${kind}:${id}`, { kind, id, seq, body: JSON.stringify(kind === "run" ? run : problem) }]));
  // The other one upgrades first. It shows what it had, says nothing new, and its yes is not for them.
  await other.sync.now(); assert.equal((await hub.exchange("me", 0, [])).seq, seq);
  other.sync.texts(true); await other.sync.now(); assert.equal((await hub.exchange("me", 0, [])).seq, seq);
  assert.deepEqual([titles(other), problems(other)], [["Open here"], [["Problem here", problem.why]]]);
  // It ends the task. Here nobody looked at the history yet, and the folder is gone.
  other.store.keepRun({ ...other.store.runs()[0], status: "cancelled", finished: new Date().toISOString() }); other.sync.texts(false); await other.sync.now();
  spawnSync("rm", ["-r", join(mac.root, ".toscanini/runtime/tasks")]); await mac.sync.now();
  assert.deepEqual([titles(mac), allTasks(mac.store).tasks[0].status, problems(mac)], [["Open here [email]"], "cancelled", [["Problem here", `${problem.why} [email]`]]]);
  mac.sync.texts(true); await mac.sync.now(); assert.match(await stored(drive), /Open here \[email\]/); assert.doesNotMatch(await stored(drive), /ana@/);
});

test("a folder added before the upgrade counts as from here once it is added again, and until then its texts stay", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = computer(hub), from = computer(createHub(memoryDrive()), { texts: false }); from.run("Added", "No"); collect(from.store);
  const added = { ...from.store.runs()[0], project: mac.project.id }; mac.store.keepRun(added); await asBefore(mac, (kind, body) => body);
  await mac.sync.now(); assert.deepEqual(titles(mac), ["Added"]); assert.doesNotMatch(await stored(drive), /Added/);
  mac.store.keepRun(added); await mac.sync.now(); assert.match(await stored(drive), /Added/);
});

test("a computer that lost its history, or shares a copied folder, gets its own texts back and does not send the same again", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = computer(hub); mac.run("One", "No"); collect(mac.store); await mac.sync.now();
  const copy = temporary("copy"); mac.store.close(); spawnSync("cp", ["-r", `${mac.home}/.`, copy]);
  const at = (home) => { const store = openStore(home), sync = store.sync({ connect: () => ({ account: "me", exchange: (since, changes) => hub.exchange("me", since, changes) }) }); closing.push(() => store.close()); return { store, sync }; }, old = at(mac.home), fresh = at(copy);
  old.store.keepRun({ ...old.store.runs()[0], task: "two", title: "Two", started: new Date().toISOString() }); await settled(old, fresh);
  assert.deepEqual([titles(old).sort(), titles(fresh).sort()], [["One", "Two"], ["One", "Two"]]);
  const { seq } = await hub.exchange("me", 0, []); await settled(old, fresh);
  assert.equal((await hub.exchange("me", 0, [])).seq, seq); assert.match(await stored(drive), /Two/);
});

test("words make room only when their record is gone", () => {
  const { store, project } = computer(createHub(memoryDrive()), { texts: false }), at = (day) => new Date(Date.UTC(2020, 0, day)).toISOString(), tell = (from, run, day) => store.keepMiss({ ...miss({ id: run, title: run }), project: from, title: `Title of ${run}`, link: "", at: at(day) });
  for (let turn = 0; turn < 20; turn += 1) tell(project.id, `kept-${turn}`, turn);
  for (let turn = 0; turn < 4; turn += 1) { const { id } = store.useProject({ path: temporary("more"), name: `P${turn}` }); for (let one = 0; one < 120; one += 1) tell(id, `more-${turn}-${one}`, 100 + one); store.removeProject(id); }
  const mine = store.misses().filter((one) => one.project === project.id);
  assert.deepEqual([mine.length, mine.every(({ title }) => title.startsWith("Title of kept"))], [20, true]);
});

test("the version before on the same computer sees its own records, and what it tells anew is kept", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub, { texts: false }), other = place(hub, { texts: false }), task = mac.run("Login", "No"); collect(mac.store);
  mac.store.keepMiss(miss(task, { project: mac.project.id, title: "Told", link: "https://x.y/1" })); await settled(mac, other);
  other.store.keepMiss(miss(allTasks(other.store).tasks[0], { project: mac.project.id, title: "Told", link: "https://x.y/1", learned: [{ text: "One", done: true }, { text: "Two", done: false }] })); await settled(other, mac);
  assert.deepEqual([allTasks(mac.store).misses[0].learned.length, allTasks(other.store).misses[0].learned.length], [2, 2]);
  const db = new Database(join(mac.home, "toscanini.db")); closing.push(() => db.close());
  // It knows a task by its whole id, and a problem by its address or its title.
  assert.equal(JSON.parse(db.prepare("SELECT body FROM records WHERE kind = 'run'").get().body).task, task.id);
  const row = db.prepare("SELECT id, body FROM records WHERE kind = 'miss'").get(), body = JSON.parse(row.body); assert.deepEqual([body.link, body.title], ["https://x.y/1", "Told"]);
  const { key, ...told } = body; db.prepare("UPDATE records SET body = ? WHERE id = ?").run(JSON.stringify({ ...told, why: "Better words", at: new Date(Date.now() + 1000).toISOString() }), row.id);
  assert.equal(problems(mac)[0][1], "Better words"); await settled(mac, other); assert.equal(problems(mac)[0][1], "Better words");
});

test("a no of one computer leaves in the account what another one sent of the same task", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = computer(hub), other = place(hub, { texts: false }); mac.run("Shared task", "No"); collect(mac.store); await settled(mac, other);
  other.store.keepRun(mac.store.runs()[0]); await settled(other, mac);
  assert.match(await stored(drive), /Shared task/); assert.equal(mac.sync.status().texts, true);
});

test("the same task, still open in two computers with other times, settles with the numbers of one and the words of each", async () => {
  for (const answers of [[false, false], [true, false], [true, true]]) {
    const hub = createHub(memoryDrive()), mac = computer(hub, { texts: answers[0] }), other = place(hub, { texts: answers[1] });
    let task = start(mac.root, { title: "Open", type: "feature" }); mac.say(task, "dev", "approve", "Dev words"); task = move(mac.root, task); collect(mac.store); await mac.sync.now(); await other.sync.now();
    const [run] = mac.store.runs(), later = { ...run, title: "Copied", visits: run.visits.map((visit) => ({ ...visit, waited: visit.waited + 60_000 })) };
    other.store.keepRun(later); await settled(mac, other);
    const { seq } = await hub.exchange("me", 0, []); await settled(mac, other);
    assert.equal((await hub.exchange("me", 0, [])).seq, seq, answers.join());
    assert.deepEqual(agentsOver(mac.store), agentsOver(other.store)); assert.deepEqual(mac.store.runs()[0].visits.map(({ waited }) => waited), other.store.runs()[0].visits.map(({ waited }) => waited));
    assert.deepEqual([mac.store.runs()[0].title, other.store.runs()[0].title], ["Open", "Copied"]);
  }
});

test("a computer that was away hears of the no on the web, also after another one said yes again", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = computer(hub), away = computer(hub), web = place(hub, { passing: true });
  mac.run("On the Mac", "No"); collect(mac.store); await settled(mac, away, web);
  web.sync.texts(false); await web.sync.now(); await mac.sync.now(); mac.sync.texts(true); await mac.sync.now();
  away.run("Away", "No"); collect(away.store); await settled(away, mac);
  assert.deepEqual([away.sync.status().texts, mac.sync.status().texts], [false, true]); assert.doesNotMatch(await stored(drive), /Away/); assert.match(await stored(drive), /On the Mac/);
});

test("a second no on the web is a new one, also when the task went on meanwhile", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), away = computer(hub), web = place(hub, { passing: true }), out = async () => { await web.sync.now(); web.sync.texts(false); await web.sync.now(); };
  let task = start(mac.root, { title: "Open", type: "feature" }); mac.say(task, "dev", "approve"); task = move(mac.root, task); collect(mac.store); await settled(mac, away);
  await out(); await settled(mac, away); for (const { sync } of [mac, away]) sync.texts(true); await settled(mac, away);
  await out(); mac.store.keepRun({ ...mac.store.runs()[0], status: "cancelled", finished: new Date().toISOString() }); await mac.sync.now(); await mac.sync.now(); await away.sync.now();
  assert.deepEqual([mac.sync.status().texts, away.sync.status().texts], [false, false]);
});

/** A task where the main agent wrote the code and the person went on without the reviewer, asked `ago` milliseconds before. */
function alone(mac, { yes = true, ago = 0 } = {}) {
  let task = start(mac.root, { title: "Alone", type: "feature" });
  leaveOut(mac.root, task, "dev", "REASON one"); task = answer(mac.root, task, "WORDS of Maria", { go: "on" });
  declare(mac.root, task, "dev", "approve", "Wrote it", {}); task = move(mac.root, task);
  leaveOut(mac.root, task, "reviewer", "REASON two"); collect(mac.store);
  const waiting = mac.store.run(mac.project.id, task.id), shown = oneTask(mac.store, mac.project.id, task.id);
  task.question.at = new Date(Date.now() - ago).toISOString(); task.started = task.history[0].at = new Date(Date.now() - ago - 1000).toISOString();
  return { waiting, shown, task: answer(mac.root, task, "WORDS again", { go: yes ? "on" : "again" }) };
}

test("work of an agent that no hook saw is counted in the history, on every computer, and is never told as proven", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub, { texts: false }), other = place(hub, { texts: false }), web = place(hub, { passing: true });
  let task = start(mac.root, { title: "Quiet", type: "feature" });
  // Each one ran twice, and counts once.
  for (const [id, run, verdict] of [["dev", "d1", "approve"], ["reviewer", "r1", "reject"], ["dev", "d2", "approve"], ["reviewer", "r2", "approve"]]) { declare(mac.root, task, id, verdict, "Fine", { run }); task = move(mac.root, task); }
  mac.run("Seen", "No"); collect(mac.store); await settled(mac, other, web);
  for (const { store } of [mac, other, web]) {
    const { tasks } = allTasks(store), quiet = tasks.find(({ unseen }) => unseen);
    assert.deepEqual(tasks.map(({ unseen }) => unseen).sort(), [0, 2]); assert.equal(oneTask(store, mac.project.id, quiet.id).unseen, 2);
    assert.deepEqual(agentsOver(store).agents.map(({ ran, unseen }) => [ran, unseen]), [[4, 2], [4, 2]]);
  }
  assert.ok(mac.store.runs().every((run) => !("unseen" in run)), "it is counted, not kept");
  assert.doesNotMatch(JSON.stringify(mac.store.runs()), /"[dr][12]"/, "nor the id of a run");
});

test("what the person decided about an agent is in the notes, and nothing new of it goes to the account", () => {
  const mac = computer(createHub(memoryDrive())), { waiting, shown, task } = alone(mac);
  assert.equal(task.status, "finished"); collect(mac.store);
  const kept = mac.store.run(mac.project.id, task.id), plainKeys = (run) => run.visits.flatMap((visit) => [Object.keys(visit), ...visit.agents.map(Object.keys)]).flat();
  const last = shown.visits.at(-1); assert.deepEqual([last.state, last.question, shown.status], ["waiting", undefined, "waiting"]);
  assert.match(oneTask(mac.store, mac.project.id, task.id).notes.join("\n"), /without The dev\? The reason given: REASON one\. The main agent says that you said yes: WORDS of Maria[\s\S]*without The reviewer/);
  for (const run of [waiting, kept]) {
    assert.equal(faultIn("run", JSON.stringify(run)), ""); assert.ok(run.visits.every(({ answers }) => !answers.length));
    assert.equal(run.visits[0].agents[0].why, "written by the main agent, which says that the person decided it"); assert.equal(run.visits[0].agents[0].seen, false);
    const numbers = bare("run", run); assert.doesNotMatch(JSON.stringify(numbers), /WORDS|REASON|Maria|person/);
    assert.ok(plainKeys(numbers).every((key) => ["step", "state", "question", "worked", "waited", "agents", "out", "answers", "id", "verdict", "accepted", "seen", "text", "took"].includes(key)));
  }
});

test("a no about an agent is time the person took, and not a step that was asked for again", () => {
  const mac = computer(createHub(memoryDrive())); let { task } = alone(mac, { yes: false, ago: 60_000 });
  assert.deepEqual([task.status, task.history.length], ["open", 1]);
  mac.say(task, "reviewer", "approve"); task = move(mac.root, task);
  const { visits, notes } = oneTask(mac.store, mac.project.id, task.id), last = visits.at(-1);
  assert.deepEqual([last.state, last.answers], ["passed", []]); assert.ok(last.waited >= 59_000 && last.worked < 30_000, `${last.waited} ${last.worked}`);
  assert.match(notes.join("\n"), /no, it has to run: WORDS again/);
});

test("who works while the person decides about another one is not told as one that did not start", () => {
  const mac = computer(createHub(memoryDrive())), shown = askedAs(mac, (task, at) => { Object.assign(task, { status: "waiting", answers: [], question: { step: "review", leave: "hunter", why: "x", findings: [], at: at(31) }, joined: ["reviewer", "hunter"] }); task.running = { a: { agent: "reviewer", at: 1 }, b: { agent: "hunter", at: 1 } }; });
  assert.deepEqual(shown.visits.at(-1).agents.map(({ id, verdict }) => [id, verdict]), [["reviewer", "working"], ["hunter", ""]]);
});

test("a task where the person left somebody out says so in the list, also where the texts did not go", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub, { texts: false }), web = place(hub, { passing: true }), { task } = alone(mac, { ago: 60_000 });
  mac.run("Seen", "No"); collect(mac.store); await settled(mac, web); assert.equal(task.status, "finished");
  // Without the texts nobody knows that the main agent did it, and it is one more agent that no hook saw.
  for (const [{ store }, ...wanted] of [[mac, 0, 1], [web, 1, 0]]) {
    assert.deepEqual(allTasks(store).tasks.map(({ unseen, byMain, without }) => [unseen, byMain, without]).sort(), [[0, 0, false], [...wanted, true]].sort());
    assert.deepEqual(agentsOver(store).agents.map(({ name, ran, unseen }) => [name, ran, unseen]).sort(), [["The dev", 2 + wanted[0], wanted[0]], ["The reviewer", 2, 0]]);
  }
  assert.ok(mac.store.runs().every((run) => !("without" in run) && !("byMain" in run)), "it is told each time, and not kept");
  // One of two, beside one that worked.
  const beside = askedAs(mac, (task, at, ended) => { Object.assign(task, { status: "finished", finished: at(91), at: 2, joined: null }); task.history.push({ step: "review", name: "Review", at: at(91), results: [ended("reviewer", "approve", 20)], in: [], out: [{ agent: "hunter", why: "left out by the person" }] }); });
  assert.equal(beside.without, true);
  // The same when only the main agent says that the person decided it.
  const says = askedAs(mac, (task, at, ended) => { Object.assign(task, { status: "finished", finished: at(91), at: 2, joined: null }); task.history.push({ step: "review", name: "Review", at: at(91), results: [ended("reviewer", "approve", 20)], in: [], out: [{ agent: "hunter", why: "as the main agent says that the person decided" }] }); });
  assert.equal(says.without, true);
});

test("a step that waited for the person after its only agent was left out is told in the list, without the texts too", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub, { texts: false }), web = place(hub, { passing: true });
  askedAs(mac, (task, at) => {
    Object.assign(task, { status: "finished", finished: at(91), at: 2, joined: null }); task.answers = [{ step: "review", without: "reviewer", why: "x", words: "yes", go: "on", heard: true, asked: at(21), at: at(51) }, { step: "review", words: "Fine", go: "on", heard: true, approval: true, asked: at(51), at: at(81) }];
    task.history.push({ step: "review", name: "Review", at: at(81), results: [], in: [], out: [{ agent: "reviewer", why: "left out by the person" }] });
  });
  collect(mac.store); await settled(mac, web); const [{ status, without }] = allTasks(web.store).tasks; assert.deepEqual([status, without], ["finished", true]);
  assert.deepEqual(web.store.runs()[0].visits[1].out.map(({ why }) => why), [""]);
});

test("a task where nobody was left out by the person never says so, with the texts and without them", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub, { texts: false }), web = place(hub, { passing: true }), out = [{ agent: "hunter", why: "off for Bug fix" }], off = "not needed for this type of work";
  const ended = (change) => askedAs(mac, (task, at, said) => { Object.assign(task, { status: "finished", finished: at(91), at: 2, joined: null, answers: [] }); change(task, at, said); });
  // Nobody worked in Review and nobody waited. One stayed out, and the person said that the other one has to run. The person looked at a step that has no agents.
  // A check failed before anybody of Review started, and the person sent it back.
  ended((task, at) => { task.history.push({ step: "review", name: "Review", at: at(10), results: [], in: [], out: [{ agent: "reviewer", why: off }, { agent: "hunter", why: off }] }); });
  ended((task, at, said) => { task.answers = [{ step: "review", without: "reviewer", why: "x", words: "no", go: "again", heard: true, asked: at(21), at: at(51) }]; task.history.push({ step: "review", name: "Review", at: at(81), results: [said("reviewer", "approve", 80)], in: [], out }); });
  ended((task, at) => { task.flow.steps[1].agents = []; task.answers = [{ step: "review", words: "Fine", go: "on", heard: true, approval: true, asked: at(10), at: at(81) }]; task.history.push({ step: "review", name: "Review", at: at(81), results: [], in: [], out: [] }); });
  ended((task, at, said) => { task.answers = [{ step: "review", words: "Fix it first", go: "build", heard: true, approval: false, asked: at(20), at: at(60) }]; task.history.push({ step: "review", name: "Review", at: at(60), back: "build", results: [], in: [], out }, { step: "build", name: "Build", at: at(70), results: [said("dev", "approve", 70)], in: [], out: [] }, { step: "review", name: "Review", at: at(91), results: [said("reviewer", "approve", 90)], in: [], out }); });
  collect(mac.store); await settled(mac, web);
  for (const { store } of [mac, web]) assert.deepEqual(allTasks(store).tasks.map(({ status, without, mixed }) => [status, without, mixed]), Array(4).fill(["finished", false, false]));
});

test("where the agent itself ran after a yes for the main agent, the history says that part can be of the main agent", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub), web = place(hub, { passing: true });
  const ended = (heard, more = () => {}) => askedAs(mac, (task, at, said) => {
    Object.assign(task, { status: "finished", finished: at(91), at: 2, joined: null, left: [{ agent: "dev", step: "build", why: "x", at: at(5), edits: true }], answers: [{ step: "build", without: "dev", why: "x", words: "yes", go: "on", heard, asked: at(4), at: at(5) }] });
    task.history[0].in = [{ agent: "dev", why: "for php: a.php" }]; task.history.push({ step: "review", name: "Review", at: at(91), results: [said("reviewer", "approve", 20)], in: [], out: [] }); more(task, at);
  });
  const TOO = "the person let the main agent do its work too, for php: a.php", shown = ended(true);
  assert.deepEqual([shown.visits[0].agents[0].why, shown.mixed, shown.without, shown.unseen], [TOO, true, false, 0]);
  assert.equal(ended(false).visits[0].agents[0].why, "the main agent says that the person let it do this work too, for php: a.php");
  // What it did before the yes is its own.
  const before = ended(true, (task, at) => { task.left[0].at = at(10); }); assert.deepEqual([before.visits[0].agents[0].why, before.mixed], ["for php: a.php", false]);
  // One that always joins has no other reason.
  const always = ended(true, (task) => { task.history[0].in[0].why = "always"; }); assert.equal(always.visits[0].agents[0].why, "the person let the main agent do its work too");
  for (const { id } of [before, always]) rmSync(join(mac.file(id), ".."), { recursive: true });
  collect(mac.store); await settled(mac, other, web);
  for (const { store } of [mac, other, web]) assert.deepEqual(allTasks(store).tasks.map(({ mixed }) => mixed), [true, true], "where the texts are");
  assert.ok(mac.store.runs().every((run) => !("mixed" in run) && faultIn("run", JSON.stringify(run)) === "" && !/person/.test(JSON.stringify(bare("run", run)))));
});

test("a question about an agent names it, with the reason, only where the texts are", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub, { texts: false }), web = place(hub, { passing: true }), task = start(mac.root, { title: "Open", type: "feature" });
  leaveOut(mac.root, task, "dev", "cannot start"); collect(mac.store); await settled(mac, web);
  const [here, there] = [mac, web].map(({ store }) => { const { now, visits } = oneTask(store, mac.project.id, allTasks(store).tasks[0].id); return [now.who, now.about, visits.at(-1).agents[0].why]; });
  assert.deepEqual([here, there], [[[], "The dev", "asked to go on without it: cannot start"], [[], "", undefined]]);
  // Answered, or for something else, nobody is asked about an agent.
  assert.equal("about" in oneTask(mac.store, mac.project.id, answer(mac.root, task, "No", { go: "again" }).id).now, false); ask(mac.root, readTask(mac.root, task.id), "Blue?"); assert.equal("about" in allTasks(mac.store).tasks[0].now, false);
});

test("the work of the main agent is told as its own in the list, also when the agent itself ran later", () => {
  const mac = computer(createHub(memoryDrive())), of = (more) => { const { id } = askedAs(mac, (task, at, said) => {
    Object.assign(task, { status: "finished", finished: at(91), at: 2, joined: null, left: [{ agent: "dev", step: "build", why: "x", at: at(5), edits: true }], answers: [{ step: "build", without: "dev", why: "x", words: "yes", go: "on", heard: true, asked: at(4), at: at(5) }] });
    Object.assign(task.history[0].results[0], { witnessed: false, main: true }); more(task, at, said);
  }); collect(mac.store); const { unseen, byMain, mixed } = allTasks(mac.store).tasks.find((task) => task.id === id); assert.deepEqual([unseen, byMain, mixed], Object.values((({ unseen, byMain, mixed }) => ({ unseen, byMain, mixed }))(mac.store.runs().length && oneTask(mac.store, mac.project.id, id)))); return [unseen, byMain, mixed]; };
  const review = (task, at, said, more = {}) => task.history.push({ step: "review", name: "Review", at: at(20), results: [{ ...said("reviewer", "approve", 20), ...more }], in: [], out: [] });
  assert.deepEqual(of(review), [0, 1, false]);
  const later = (task, at, said) => { review(task, at, said); task.history.push({ step: "build", name: "Build", at: at(30), results: [said("dev", "approve", 30)], in: [], out: [] }); };
  // Its work in two rounds is still the work of one agent.
  assert.deepEqual(of((task, at, said) => { later(task, at, said); Object.assign(task.history[2].results[0], { witnessed: false, main: true }); }), [0, 1, false]);
  assert.deepEqual(of(later), [0, 1, false]); assert.deepEqual(of((task, at, said) => review(task, at, said, { witnessed: false })), [1, 1, false]);
  assert.deepEqual(agentsOver(mac.store).agents.map(({ name, ran, unseen }) => [name, ran, unseen]), [["The reviewer", 4, 1], ["The dev", 1, 0]]);
});

test("what the main agent says that the person decided is not told as heard", () => {
  const mac = computer(createHub(memoryDrive())), said = (heard) => oneTask(mac.store, mac.project.id, askedAs(mac, (task, at) => {
    task.history[0].results[0] = { ...task.history[0].results[0], witnessed: false, main: true }; task.answers = [{ step: "build", without: "dev", why: "x", words: "yes", go: "on", heard, asked: at(1), at: at(2) }];
  }).id).visits[0].agents[0].why;
  assert.equal(said(true), "written by the main agent, as the person decided"); assert.equal(said(false), "written by the main agent, which says that the person decided it");
});

test("a task of the cloud that asks about an agent is told at once, with nothing of the question or the answer", async () => {
  const site = await online(), { task } = machine(site.url, await site.key("Shop")), saved = async () => { const [{ id, ...body }] = await site.things(); assert.equal(faultIn("run", JSON.stringify(body)), ""); return body; };
  await task("start", "PRIVATE login", "--type", "feature"); await task("next"); await task("without", "dev", "PRIVATE reason");
  assert.equal((await saved()).status, "waiting");
  await task("answer", "PRIVATE yes", "--go-on"); await task("done", "dev", "approve", "PRIVATE"); await task("next"); await task("without", "reviewer", "PRIVATE too"); await task("answer", "PRIVATE yes", "--go-on");
  const body = await saved(); assert.deepEqual([body.status, body.visits.map(({ agents, answers }) => [agents.map(({ id, seen }) => [id, seen]), answers])], ["finished", [[[["dev", false]], []], [[], []]]]);
  assert.doesNotMatch(JSON.stringify(body), /PRIVATE|person|main agent|"(without|run|main|heard)"/);
});

/** What people and agents paste as a reason or an answer, what a sentence keeps of it, and what may never leave the computer. */
const PASTED = [
  ["Yes, do it yourself. This is the part:\n\n    public function total()\n    {\n        return $this->sum('PRIVATE');\n    }\n\nKeep it", "Yes, do it yourself. This is the part: [code left out] Keep it"],
  ["It says:\nconst PRIVATE = await run();\nand stops", "It says: [code left out] and stops"],
  ["def PRIVATE(a):\n    return a + 1", "[code left out]"],
  ["It ends at once with {\"error\":\"PRIVATE\"}", "[code left out]"],
  ["npm run PRIVATE => exit 1", "[code left out]"],
  ["model = (PRIVATE) is refused;", "[code left out]"],
  ["It says token=PRIVATE123456 and stops", "It says token=[secret] and stops"],
  ["Yes. The login of the test shop, DB_PASSWORD:\n\n  hunter2PRIVATE", "Yes. The login of the test shop, DB_PASSWORD: [secret]"],
  ["The login, \"DB_PASSWORD\":\n\n\n\nhunter2PRIVATE", "The login, \"DB_PASSWORD\": [secret]"],
  ["Yes. The secrets:\n\n\n\nDB_PASSWORD: hunter2PRIVATE", "Yes. The secrets: [secret] [secret]"],
  ["DB_PASSWORD=\n\n\n\nAPI_KEY = hunter2PRIVATE", "DB_PASSWORD= [code left out]"],
  ["Secrets:\n  DB_PASSWORD:\n  API_KEY: hunter2PRIVATE", "Secrets: [secret] [secret] [secret]"],
  ["Ask maria.PRIVATE@acme.com", "Ask [email]"],
  ["/Users/PRIVATE/shop/app.php is not there", "app.php is not there"],
  ["First\n\n\nthen", "First then"],
  // Words that equal the ones Toscanini writes itself.
  ["left out by the person", "left out by the person"], ["asked to go on without it: The reviewer", "asked to go on without it: The reviewer"], ["written by the main agent, as the person decided", "written by the main agent, as the person decided"],
  ["the main agent does its work, as the person decided", "the main agent does its work, as the person decided"], ["the person let the main agent do its work too", "the person let the main agent do its work too"],
];
/** Without what is said of every project outside Git. */
const notesIn = ({ notes }) => notes.filter((note) => !note.startsWith("This project is not in Git"));
const accountOf = async (hub) => JSON.stringify((await hub.exchange("me", 0, [])).things);

test("a reason and an answer about an agent leave this computer without their code, with the agent, the question and the yes in place", async () => {
  for (const [text, kept] of PASTED) for (const [as, go] of [["reason", "on"], ["answer", "on"], ["answer", "again"]]) {
    const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub), web = place(hub, { passing: true }), why = as === "reason" ? text : "cannot start", words = as === "answer" ? text : "Go ahead", said = as === "reason" ? [kept, "Go ahead"] : ["cannot start", kept];
    let task = start(mac.root, { title: "Pasted", type: "feature" }); leaveOut(mac.root, task, "dev", why); collect(mac.store); await settled(mac, other, web);
    for (const { store } of [mac, other, web]) { const { now, visits } = oneTask(store, mac.project.id, task.id), [{ why: shown }] = visits[0].agents; assert.equal(now.about, "The dev", text); assert.ok(shown.startsWith("asked to go on without it: "), shown); if (store !== mac.store) assert.equal(shown, `asked to go on without it: ${said[0]}`); }
    assert.doesNotMatch(await accountOf(hub), /PRIVATE/, text);
    // Here the person reads all of it.
    assert.equal(oneTask(mac.store, mac.project.id, task.id).visits[0].agents[0].why, `asked to go on without it: ${why.replace(/\s+/g, " ")}`);
    hear(mac.root, task, [words]); task = answer(mac.root, task, words.split("\n")[0].trim(), { go });
    if (go === "on") declare(mac.root, task, "dev", "approve", "Wrote it", {}); else mac.say(task, "dev", "approve");
    task = move(mac.root, task); mac.say(task, "reviewer", "approve"); move(mac.root, task); collect(mac.store);
    // The record goes away, and what Studio kept has it all.
    rmSync(join(mac.file(task.id), ".."), { recursive: true }); await settled(mac, other, web);
    for (const { store } of [mac, other, web]) {
      const detail = oneTask(store, mac.project.id, task.id), { visits, byMain } = detail;
      assert.deepEqual(notesIn(detail), [`Go on without The dev? The reason given: ${said[0]}. You said ${go === "on" ? "yes" : "no, it has to run"}: ${said[1]}`], text);
      assert.deepEqual([visits[0].agents[0].why, byMain], go === "on" ? ["written by the main agent, as the person decided", 1] : ["always", 0]);
    }
    const all = await accountOf(hub); assert.doesNotMatch(all, /PRIVATE/, text); assert.equal(faultIn("run", JSON.stringify(mac.store.runs()[0])), "");
  }
});

test("a long answer about an agent is kept as long as any other answer, and its reason does not take its place", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub), long = Array.from({ length: 625 }, (_, at) => `word${String(at).padStart(3, "0")}`).join(" ").slice(0, 4999) + "E";
  let task = start(mac.root, { title: "Long", type: "feature" }); leaveOut(mac.root, task, "dev", long); collect(mac.store); await settled(mac, other); assert.equal(task.question.why.length, 4000);
  assert.equal(oneTask(other.store, mac.project.id, task.id).visits[0].agents[0].why, `asked to go on without it: ${long.slice(0, 300).trim()}`);
  task = answer(mac.root, task, long, { go: "again" }); mac.say(task, "dev", "approve"); task = move(mac.root, task); mac.say(task, "reviewer", "approve"); move(mac.root, task); collect(mac.store); await settled(mac, other);
  const notes = notesIn(oneTask(other.store, mac.project.id, task.id)), whole = notes.join(" ");
  assert.ok(notes.length > 1 && notes.every((note) => note.length <= 2000), String(notes.map(({ length }) => length)));
  assert.equal(whole, `Go on without The dev? The reason given: ${long.slice(0, 300).trim()}. The main agent says that you said no, it has to run: ${long.slice(0, 4000).trimEnd()}… (written by the main agent, not seen)`);
});

test("a long answer without a space is told in parts too, with nothing lost", () => {
  const mac = computer(createHub(memoryDrive())); let task = start(mac.root, { title: "One word", type: "feature" }); leaveOut(mac.root, task, "dev", "x"); task = answer(mac.root, task, "é".repeat(3999), { go: "again" }); collect(mac.store);
  const [{ notes }] = mac.store.runs(); assert.ok(notes.length === 3 && notes.every(({ length }) => length <= 2000)); assert.match(notes.join("").replace(/\s+/g, ""), /hastorun:é{3999}\(writtenbythemainagent,notseen\)$/);
});

test("a task too large for its texts keeps the start of what the person decided", () => {
  const mac = computer(createHub(memoryDrive())); let task = start(mac.root, { title: "Large", type: "feature" }); leaveOut(mac.root, task, "dev", "cannot start"); task = answer(mac.root, task, "word ".repeat(700), { go: "again" });
  for (let turn = 0; turn < 12; turn += 1) { mac.say(task, "dev", "approve", "long ".repeat(800)); task = move(mac.root, task); mac.say(task, "reviewer", "reject", "long ".repeat(800)); task = move(mac.root, task); if (task.status === "waiting") task = answer(mac.root, task, "Again", { go: "build" }); }
  collect(mac.store); const [{ notes }] = mac.store.runs(); assert.equal(notes.length, 1); assert.match(notes[0], /^Go on without The dev\? The reason given: cannot start\. The main agent says that you said no, it has to run: word/); assert.ok(notes[0].length <= 1001 && notes[0].endsWith("…"));
});

/** A flow where who joins depends on what is said about screens, or on a call. */
const SCREENS = SUBJECTS[0], ASKING = cleanFlow({ ...FLOW, steps: [{ id: "build", name: "Build", agents: [agent("dev", { edits: true }), agent("ui", { edits: true, when: { technologies: null, globs: SCREENS.globs, skips: [] } })] }, { id: "review", name: "Review", agents: [agent("reviewer"), agent("designer", { when: { technologies: null, globs: SCREENS.globs, skips: [] } }), agent("swift", { when: { technologies: ["swift"], globs: null, skips: [] } })] }] });
const useFlow = (mac, flow, areas = []) => writeFileSync(join(mac.root, ".toscanini", "flow.json"), JSON.stringify({ schemaVersion: 1, flow, areas, types: null }));

test("why an agent joined or stayed out, and what nobody confirmed, leave this computer without the code in the reason", async () => {
  for (const [text, kept] of PASTED) for (const answer_ of ["yes", "unsure", "no"]) {
    const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub), once = kept.replace(/[.\s]+$/, ""), raw = text.replace(/\s+/g, " "), [build, review] = ASKING.steps;
    // Nobody is left to check a no.
    useFlow(mac, answer_ !== "no" ? ASKING : { ...ASKING, steps: [build, { ...review, agents: review.agents.slice(1) }] }, [{ dir: "ios", technology: "swift" }, { dir: "app", technology: "php" }]);
    let task = start(mac.root, { title: "Reasons", type: "feature" }); planFiles(mac.root, task, ["app/a.php"]); says(mac.root, task, "screens", answer_, text); call(mac.root, task, "swift", text); task = readTask(mac.root, task.id);
    const joined = answer_ !== "no", SAID = answer_ === "yes" ? "the coding agent said that screens change" : "the coding agent was not sure if screens change", MIXED = "the person let the main agent do its work too";
    if (joined) { leaveOut(mac.root, task, "ui", "x"); hear(mac.root, task, ["Yes"]); task = answer(mac.root, task, "Yes", { go: "on" }); mac.say(task, "ui", "approve"); }
    mac.say(task, "dev", "approve"); task = move(mac.root, task);
    // The brief of who was called has the whole reason.
    say(mac.root, task); assert.ok(readFileSync(join(mac.root, `.toscanini/runtime/tasks/${task.id}/briefs/swift.md`), "utf8").includes(`The coding agent called it: ${raw}`), raw); assert.ok(report(task).includes(`said the coding agent: ${raw}`), raw);
    for (const id of task.joined) mac.say(task, id, "approve"); task = move(mac.root, task); assert.equal(task.status, "finished"); collect(mac.store); await settled(mac, other);
    const { visits, notes, mixed } = oneTask(other.store, mac.project.id, task.id), of = (visit, id) => [...visits[visit].agents, ...visits[visit].out].find((one) => one.id === id).why;
    assert.equal(of(1, "swift"), `the coding agent called it: ${once}`);
    // Here the page has the reasons whole.
    const own = oneTask(mac.store, mac.project.id, task.id).visits, UNDOTTED = raw.replace(/[.\s]+$/, ""); assert.ok(own[1].agents.find(({ id }) => id === "swift").why === `the coding agent called it: ${UNDOTTED}` && [...own[0].agents, ...own[0].out].find(({ id }) => id === "ui").why.endsWith(`: ${UNDOTTED}`), raw);
    assert.deepEqual([of(0, "ui"), of(1, "designer"), mixed], joined ? [`${MIXED}, ${SAID}: ${once}`, `${SAID}: ${once}`, true] : [`the coding agent said no to "screens change": ${once}`, `the coding agent said no to "screens change": ${once}`, false]);
    if (!joined) assert.equal(notes[0], `Nobody who read the code confirmed that no screens change. The coding agent said it before: ${kept}`);
    assert.doesNotMatch(await accountOf(hub), /PRIVATE/, text);
  }
});

test("a check that agrees with a no is told without the code of either reason, and in the record of an earlier version the sentence is filtered whole", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub); useFlow(mac, ASKING);
  let task = start(mac.root, { title: "Agreed", type: "feature" }); says(mac.root, task, "screens", "no", "Only:\n$PRIVATE = 1;\nin a rule"); task = readTask(mac.root, task.id); mac.say(task, "dev", "approve"); task = move(mac.root, task);
  say(mac.root, task); assert.match(readFileSync(join(mac.root, `.toscanini/runtime/tasks/${task.id}/briefs/reviewer.md`), "utf8"), /said no: Only: \$PRIVATE = 1; in a rule\n/);
  mac.say(task, "reviewer", "approve", "Fine\nSCREENS: NO - it returns {PRIVATE}\nVERDICT: APPROVE"); task = move(mac.root, task); collect(mac.store); await settled(mac, other);
  const outs = () => oneTask(other.store, mac.project.id, task.id).visits.map(({ out }) => out.find(({ id }) => ["ui", "designer"].includes(id)).why);
  const first = 'the coding agent said no to "screens change": Only: [code left out] in a rule'; assert.deepEqual(outs(), [first, `${first}. The reviewer read the code and agreed: [code left out]`]); assert.doesNotMatch(await accountOf(hub), /PRIVATE/);
  // Without the sentence made apart there is only the whole one.
  const file = mac.file(task.id), saved = JSON.parse(readFileSync(file, "utf8")); for (const { out } of [...saved.history, saved]) for (const one of out) delete one.kept;
  const old = { ...saved, id: `${saved.id}x`, title: "Old" }; mkdirSync(join(file, "..", "..", old.id)); writeFileSync(mac.file(old.id), JSON.stringify(old)); collect(mac.store); await settled(mac, other);
  assert.equal(oneTask(other.store, mac.project.id, old.id).visits[1].out.find(({ id }) => id === "designer").why, "[code left out]");
});

test("what the person had written when the agent ran after all goes without its code too, and here all of it is read", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub), [[text, kept]] = PASTED; let task = start(mac.root, { title: "After all", type: "feature" });
  leaveOut(mac.root, task, "dev", text); hear(mac.root, task, ["Wait", text]); mac.say(task, "dev", "approve"); task = move(mac.root, task); mac.say(task, "reviewer", "approve"); move(mac.root, task); collect(mac.store); await settled(mac, other);
  const told = (words) => [`Go on without The dev? The reason given: ${words}. The dev ran after all. You had written: Wait ${words}`], [here, there] = [mac, other].map(({ store }) => oneTask(store, mac.project.id, task.id));
  assert.deepEqual([notesIn(here), notesIn(there)], [told(text.replace(/\s+/g, " ")), told(kept)]); assert.doesNotMatch(await accountOf(hub), /PRIVATE/);
});

test("the names of files and commands in a sentence are filtered by themselves, and the sentence stays", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub), when = (more) => ({ when: { technologies: null, globs: null, skips: [], ...more } }), FILE = "ios/{PRIVATE}", CODE = "[code left out]";
  inGit(mac.root, "init", "-q"); inGit(mac.root, "add", "."); inGit(mac.root, "commit", "-qm", "First");
  useFlow(mac, cleanFlow({ ...FLOW, steps: [FLOW.steps[0], { ...FLOW.steps[1], agents: [agent("reviewer"), agent("swift", when({ technologies: ["swift"] })), agent("files", when({ globs: ["ios/**"] })), agent("none", when({ globs: ["**/*.{PRIVATE}"] })), agent("late", when({ technologies: ["php"] }))] }] }), [{ dir: "ios", technology: "swift" }, { dir: "app", technology: "php" }]);
  const put = (path) => { mkdirSync(join(mac.root, path, ".."), { recursive: true }); writeFileSync(join(mac.root, path), "x"); };
  let task = start(mac.root, { title: "Names", type: "feature" }); put(FILE); mac.say(task, "dev", "approve"); task = move(mac.root, task); put("ios/{PRIVATE2}"); put("notes.txt");
  const check = { command: "node -e 'PRIVATE()'", dir: "" }; Object.assign(task, { checks: [{ ...check, step: "build", name: "Build", when: "end", code: 1, seconds: 1 }], accepted: [`end ${sameCheck(check)}`], calls: [{ agents: ["late"], why: PASTED[0][0], by: "Spec" }] });
  for (const id of task.joined) mac.say(task, id, "approve"); task = move(mac.root, task); assert.equal(task.status, "finished"); collect(mac.store); await settled(mac, other);
  const { visits, notes } = oneTask(other.store, mac.project.id, task.id), of = (id) => [...visits[1].agents, ...visits[1].out].find((one) => one.id === id).why;
  assert.deepEqual([of("swift"), of("files"), of("none")], [`for swift: ${CODE}`, `${CODE} matches its files`, `no changed file matches ${CODE}`]);
  assert.deepEqual(notes, [`Changed after the last step that edits code, so the agents may not have seen it: ${CODE}, notes.txt.`, `The late stayed out of Review, but later it was for it: Spec called it: ${PASTED[0][1]}.`, "The person accepted that [code] fails."]);
  assert.doesNotMatch(await accountOf(hub), /PRIVATE/); assert.match(oneTask(mac.store, mac.project.id, task.id).notes.join("\n"), /ios\/\{PRIVATE2\}, notes\.txt[\s\S]*function total[\s\S]*node -e/);
});

test("what an agent says of a subject, and whom it calls, before the code and later, is cut only after it was filtered", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub), LONG = `${"a ".repeat(140)}\`const PRIVATE = run(1)\` and ${"b ".repeat(100)}`, kept = `${"a ".repeat(140)}[code] and ${"b ".repeat(100)}`.slice(0, 300).trim();
  useFlow(mac, { ...ASKING, steps: [{ id: "spec", name: "Spec", agents: [agent("spec")] }, ASKING.steps[0], { ...ASKING.steps[1], agents: [...ASKING.steps[1].agents, agent("kotlin", { when: { technologies: ["kotlin"], globs: null, skips: [] } })] }] }, ["swift", "php", "kotlin"].map((technology) => ({ dir: technology, technology })));
  let task = start(mac.root, { title: "Said", type: "feature" }); planFiles(mac.root, task, ["php/a.php"]); mac.say(task, "spec", "approve", `CALL: The swift - ${LONG}\nSCREENS: NO - ${LONG}\nVERDICT: APPROVE`); task = move(mac.root, task); mac.say(task, "dev", "approve"); task = move(mac.root, task);
  // One is called while its step goes on.
  call(mac.root, task, "kotlin", PASTED[1][0]); mac.say(task, "reviewer", "approve", `SCREENS: NO - ${LONG}\nVERDICT: APPROVE`); for (const id of ["swift", "kotlin"]) mac.say(task, id, "approve"); task = move(mac.root, task); assert.equal(task.status, "finished"); collect(mac.store); await settled(mac, other);
  const { visits } = oneTask(other.store, mac.project.id, task.id), of = (visit, id) => [...visits[visit].agents, ...visits[visit].out].find((one) => one.id === id).why;
  assert.deepEqual([of(1, "ui"), of(2, "swift"), of(2, "kotlin")], [`The spec said no to "screens change": ${kept}`, `The spec called it: ${kept}`, `the coding agent called it: ${PASTED[1][1]}`]);
  // Two long reasons together are longer than what the account takes.
  assert.equal(of(2, "designer"), `${`The spec said no to "screens change": ${kept}. The reviewer read the code and agreed: ${kept}`.slice(0, 490).trimEnd()}…`); assert.doesNotMatch(await accountOf(hub), /PRIVATE/);
});

test("words of a question or of work that goes on end with the moment they are about, also when no time passed", () => {
  const mac = computer(createHub(memoryDrive())), task = start(mac.root, { title: "Moment", type: "feature" }); leaveOut(mac.root, task, "dev", "x"); collect(mac.store);
  const mine = mac.store.runs()[0], whyIn = (words, change) => { const body = structuredClone(bare("run", mine)); Object.assign(body.visits[0], change); return withWords("run", body, { ...mine, visits: [{ ...mine.visits[0], agents: [{ ...mine.visits[0].agents[0], why: words }] }] }).visits[0].agents[0].why; }, ASKED = "asked to go on without it: x", DOING = "the main agent does its work, as the person decided";
  assert.deepEqual([{}, { state: "open" }, { state: "cancelled" }, { worked: mine.visits[0].worked + 20 }, { worked: mine.visits[0].worked - 20 }].map((change) => whyIn(ASKED, change)), [ASKED, undefined, undefined, undefined, undefined]);
  // The time of a file can be a little before the one in it.
  for (const more of [-4, 4]) assert.equal(whyIn(ASKED, { worked: mine.visits[0].worked + more }), ASKED);
  assert.deepEqual(["waiting", "open", "cancelled"].map((state) => whyIn(DOING, { state })), [DOING, DOING, undefined]); assert.equal(whyIn("for php: a.php", { state: "cancelled" }), "for php: a.php");
});

test("two questions about two agents in the same minute reach the other computers, each with its agent", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub); useFlow(mac, cleanFlow({ ...FLOW, steps: [FLOW.steps[0], { ...FLOW.steps[1], agents: [agent("reviewer"), agent("second")] }] }));
  let task = start(mac.root, { title: "Two", type: "feature" }); mac.say(task, "dev", "approve"); task = move(mac.root, task);
  const asked = async (id, why) => { leaveOut(mac.root, task, id, why); collect(mac.store); await settled(mac, other); const { now, visits } = oneTask(other.store, mac.project.id, task.id); return [now.about, visits.at(-1).agents.find(({ why = "" }) => why.startsWith("asked"))?.why]; };
  assert.deepEqual(await asked("reviewer", "one"), ["The reviewer", "asked to go on without it: one"]); task = answer(mac.root, task, "No", { go: "again" });
  // The same agent for another reason, and then another agent for the same one.
  assert.deepEqual(await asked("reviewer", "two"), ["The reviewer", "asked to go on without it: two"]); task = answer(mac.root, task, "Yes", { go: "on" });
  assert.deepEqual(await asked("second", "two"), ["The second", "asked to go on without it: two"]);
});

test("what an agent was asked about is told only while the task waits for that, also with newer numbers from where it runs", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub, { texts: false }), other = place(hub, { texts: false }), folder = temporary("copy"), db = new Database(join(mac.home, "toscanini.db")); closing.push(() => db.close()); useFlow(mac, cleanFlow({ ...FLOW, steps: [FLOW.steps[0], { ...FLOW.steps[1], agents: [agent("reviewer"), agent("second")] }] }));
  const last = () => { const { now, visits } = oneTask(other.store, mac.project.id, task.id); return [visits.at(-1).state, now?.about, visits.at(-1).agents.map(({ why }) => why)]; };
  /** The record as it is now is added on the other computer, which then shows its texts and sends none. */
  const added = () => { cpSync(join(mac.file(task.id), ".."), join(folder, task.id), { recursive: true }); const { runs, problems } = recordsIn(folder, mac.project.id); assert.deepEqual(problems, []); for (const run of runs) other.store.keepRun(run); };
  // A minute later the numbers go again.
  const goes = async () => { db.prepare("UPDATE records SET updated_at = ? WHERE kind = 'run'").run(new Date(0).toISOString()); collect(mac.store); await settled(mac, other); };
  let task = start(mac.root, { title: "Away", type: "feature" }); await goes(); leaveOut(mac.root, task, "dev", "cannot start"); await goes(); assert.deepEqual(last(), ["waiting", "", [undefined]]);
  added(); assert.deepEqual(last(), ["waiting", "The dev", ["asked to go on without it: cannot start"]]);
  task = answer(mac.root, task, "No", { go: "again" }); await goes(); assert.deepEqual(last(), ["open", undefined, [undefined]]);
  // Asked again about an agent, it is another question, and only that computer knows about whom.
  spawnSync("sleep", ["0.02"]); leaveOut(mac.root, task, "dev", "another reason"); await goes(); assert.deepEqual(last(), ["waiting", "", [undefined]]);
  // While the main agent does the work it stays told, also when the person is asked about something else, and ends with the task.
  task = answer(mac.root, task, "Yes", { go: "on" }); added(); await goes(); const DOING = "the main agent does its work, as the main agent says that the person decided"; assert.deepEqual(last(), ["open", undefined, [DOING]]);
  ask(mac.root, task, "Blue?"); await goes(); assert.deepEqual(last()[2], [DOING]); cancel(mac.root, task, "No"); await goes(); assert.deepEqual(last(), ["cancelled", undefined, [undefined]]);
});

for (const [what, takes, wrong] of [
  ["who did the work", (run) => { run.visits[0].agents[0].why = "always"; }, [1, 1]], ["an answer about an agent, as any other", (run) => { run.notes = []; run.visits.forEach((visit) => visit.answers.push({ words: "WORDS", go: "on" })); }, [0, 0]],
]) test(`a task that the version before on the same computer read first is told right by this one, once: ${what}`, async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub), db = new Database(join(mac.home, "toscanini.db")); closing.push(() => db.close());
  const { task } = alone(mac); save(mac.root, task); collect(mac.store); const right = JSON.stringify(mac.store.runs());
  // It leaves only the first of the two notes.
  const older = () => { for (const table of ["records", "words"]) for (const { rowid, body } of db.prepare(`SELECT rowid, body FROM ${table} WHERE kind = 'run'`).all()) { const run = JSON.parse(body); takes(run); db.prepare(`UPDATE ${table} SET body = ? WHERE rowid = ?`).run(JSON.stringify(run), rowid); } db.exec("DELETE FROM notes WHERE name LIKE 'links:%'"); };
  older(); assert.notEqual(JSON.stringify(mac.store.runs()), right); assert.deepEqual(agentsOver(mac.store).agents.reduce(([ran, unseen], agent) => [ran + agent.ran, unseen + agent.unseen], [0, 0]), wrong);
  assert.equal(collect(mac.store), true); assert.equal(JSON.stringify(mac.store.runs()), right); await settled(mac, other); for (const { store } of [mac, other]) { assert.deepEqual(agentsOver(store).agents, []); assert.equal(notesIn(oneTask(store, mac.project.id, task.id)).length, 2); }
  const before = await number(hub); assert.equal(collect(mac.store), false); await settled(mac, other); assert.equal(await number(hub), before);
  // One that made room for newer tasks does not come back.
  db.exec("DELETE FROM records WHERE kind = 'run'; DELETE FROM notes WHERE name LIKE 'links:%'"); assert.equal(collect(mac.store), false); assert.deepEqual(mac.store.runs(), []);
});

test("why an agent stayed out of a finished task, which the version before on the same computer told as code, is told right by this one, once", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub), db = new Database(join(mac.home, "toscanini.db")); closing.push(() => db.close()); useFlow(mac, ASKING);
  let task = start(mac.root, { title: "Out", type: "feature" }); says(mac.root, task, "screens", "no", "model = (PRIVATE) is refused;"); task = readTask(mac.root, task.id);
  mac.say(task, "dev", "approve"); task = move(mac.root, task); for (const id of ["reviewer", "swift"]) mac.say(task, id, "approve", "SCREENS: NO - right\nVERDICT: APPROVE"); task = move(mac.root, task); assert.equal(task.status, "finished"); collect(mac.store);
  const outs = ({ store }) => oneTask(store, mac.project.id, task.id).visits[0].out.map(({ why }) => why), right = ['the coding agent said no to "screens change": [code left out]'];
  // Only the sentence is another one: who ran and the answers are the same.
  for (const table of ["records", "words"]) for (const { rowid, body } of db.prepare(`SELECT rowid, body FROM ${table} WHERE kind = 'run'`).all()) { const run = JSON.parse(body); assert.equal(run.visits[0].out.length, 1); run.visits[0].out[0].why = "[code left out]"; db.prepare(`UPDATE ${table} SET body = ? WHERE rowid = ?`).run(JSON.stringify(run), rowid); }
  db.exec("DELETE FROM notes WHERE name LIKE 'links:%'");
  assert.deepEqual(mac.store.runs()[0].visits[0].out.map(({ why }) => why), ["[code left out]"]); assert.equal(collect(mac.store), true); assert.deepEqual(mac.store.runs()[0].visits[0].out.map(({ why }) => why), right);
  await settled(mac, other); assert.deepEqual(outs(other), right); const before = await number(hub); assert.equal(collect(mac.store), false); await settled(mac, other); assert.equal(await number(hub), before);
});

/** A step that began at minute 10 of a task, where one agent ended at 20 and the person was asked about the other one from 21 to 81. */
function askedAs(mac, more) {
  const task = start(mac.root, { title: "Asked", type: "feature" }), from = Date.now() - 91 * 60_000, at = (minute) => new Date(from + minute * 60_000).toISOString();
  task.flow.steps[1].agents.push(agent("hunter"));
  const ended = (id, verdict, minute) => ({ agent: id, verdict, text: "Said", witnessed: true, at: at(minute) });
  Object.assign(task, { started: at(0), at: 1, joined: ["reviewer"], history: [{ step: "build", name: "Build", at: at(10), results: [ended("dev", "approve", 9)], in: [], out: [] }],
    answers: [{ step: "review", without: "hunter", why: "cannot start", words: "yes", go: "on", asked: at(21), at: at(81) }] });
  more(task, at, ended); writeFileSync(mac.file(task.id), JSON.stringify(task));
  return oneTask(mac.store, mac.project.id, task.id);
}
function askedTwice(mac, more, visit = 1) {
  const { worked, waited } = askedAs(mac, more).visits[visit];
  return [worked, waited].map((time) => Math.round(time / 60_000));
}

test("in a step where the person was asked twice, no minute counts twice", () => {
  const mac = computer(createHub(memoryDrive())), passed = (task, at, results, more = {}) => { Object.assign(task, { status: "finished", finished: at(91), at: 2, joined: null }); task.history.push({ step: "review", name: "Review", at: at(91), results, in: [], out: [], ...more }); };
  assert.deepEqual(askedTwice(mac, (task, at, ended) => { task.answers.push({ step: "review", words: "fine", go: "on", approval: true, asked: at(81), at: at(91) }); passed(task, at, [ended("reviewer", "approve", 20)]); }), [11, 70], "an approval");
  assert.deepEqual(askedTwice(mac, (task, at, ended) => { task.answers.push({ step: "review", words: "again", go: "again", asked: at(81), at: at(91) }); passed(task, at, [ended("reviewer", "reject", 20)], { back: "review" }); }), [11, 70], "a rejection");
  for (const more of [{ approval: true }, {}]) assert.deepEqual(askedTwice(mac, (task, at, ended) => { task.results.reviewer = ended("reviewer", more.approval ? "approve" : "reject", 20); Object.assign(task, { status: "waiting", question: { step: "review", findings: [], at: at(81), ...more } }); }), [11, 70], "still waiting");
  assert.deepEqual(askedTwice(mac, (task, at, ended) => { task.results.reviewer = ended("reviewer", "approve", 20); task.answers = []; Object.assign(task, { status: "waiting", question: { step: "review", leave: "hunter", why: "x", findings: [], at: at(31) } }); }), [21, 60], "about an agent, still waiting");
});

test("a question that waits now does not change the times of the steps before it", () => {
  const mac = computer(createHub(memoryDrive()));
  assert.deepEqual(askedTwice(mac, (task, at, ended) => {
    task.history[0].results = [ended("dev", "approve", 3)]; task.answers = [{ step: "build", words: "fine", go: "on", approval: true, asked: at(6), at: at(10) }];
    Object.assign(task, { status: "waiting", question: { step: "review", leave: "hunter", why: "x", findings: [], at: at(31) } });
  }, 0), [3, 7]);
});

// ---- a machine in the cloud, with a key and no login

const inGit = (root, ...args) => { const done = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: root, encoding: "utf8" }); assert.equal(done.status, 0, done.stderr); return done.stdout; };
/** Studio on the web on this computer, for the account "me" with some projects. `trouble` answers in place of it. */
async function online(names = ["Shop"], tls) {
  const drive = memoryDrive(), hub = createHub(drive), asked = [], store = openStore(temporary("mac")), sync = store.sync({ connect: () => ({ account: "me", exchange: (since, changes) => hub.exchange("me", since, changes) }) });
  const projects = names.map((name) => store.useProject({ path: temporary("project"), name })); await sync.now();
  const site = { trouble: null, asked, hub, store, sync, drive }; let web;
  const front = (tls ? createSafeServer : createServer)(...(tls ? [tls] : []), (request, response) => { asked.push(`${request.method} ${request.url}`); if (site.trouble?.(request, response) !== undefined) return; web.emit("request", request, response); });
  await new Promise((done) => front.listen(0, "127.0.0.1", done));
  site.port = front.address().port; site.url = tls ? `https://studio.test:${site.port}` : `http://127.0.0.1:${site.port}`;
  web = createWeb({ url: site.url, clientId: "c", secret: "s".repeat(32), drive });
  closing.push(() => { front.closeAllConnections(); front.close(); web.close(); store.close(); });
  site.key = async (name, letter = "k") => { const secret = letter.repeat(43), project = projects[names.indexOf(name)]; await hub.addComputer(`key-${fingerprint(secret)}`, { account: "me", email: "me@example.com", name, at: new Date().toISOString(), project: project.id, kept: "[]" }); return `${name.toLowerCase()}:${secret}`; };
  site.things = async (kind = "run") => (await drive.after("accounts/me/things", 0)).filter((item) => item.kind === kind && item.body !== null).map(({ id, body }) => ({ id, ...JSON.parse(body) }));
  return site;
}
/** A fresh machine with a checkout and an empty Studio, whose commands are real ones. */
function machine(url, key, { origin = "https://git@github.com/acme/shop.git", env: more = {} } = {}) {
  const home = temporary("cloud"), root = temporary("checkout"), env = { ...process.env, HTTPS_PROXY: "", https_proxy: "", NO_PROXY: "", no_proxy: "", TOSCANINI_HOME: home, TOSCANINI_URL: url, TOSCANINI_HISTORY_KEY: key, CLAUDE_CODE_SESSION_ID: "", CODEX_THREAD_ID: "", ...more };
  inGit(root, "init", "-q"); if (origin) inGit(root, "remote", "add", "origin", origin);
  mkdirSync(join(root, ".toscanini")); writeFileSync(join(root, ".toscanini", "flow.json"), JSON.stringify({ schemaVersion: 1, flow: FLOW, areas: [], types: null }));
  const cli = fileURLToPath(new URL("../scripts/toscanini.mjs", import.meta.url)), outputs = [];
  const run = (...args) => new Promise((done) => { const child = spawn(process.execPath, [cli, ...args], { cwd: root, env }); let text = ""; for (const stream of [child.stdout, child.stderr]) stream.on("data", (part) => (text += part)); child.on("close", (status) => { outputs.push(text); done({ status, text }); }); });
  const task = async (...args) => { const { status, text } = await run("task", ...args); assert.equal(status, 0, text); return text; };
  return { home, root, env, run, task, outputs };
}
const filesIn = (folder) => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((item) => item.isFile()).map((item) => join(item.parentPath, item.name));
const NOTE = /Note: .*/g;

test("a task on a new machine in the cloud reaches the account with only a key, which is written nowhere", async () => {
  const site = await online(), key = await site.key("Shop"), { root, home, task, outputs } = machine(site.url, key, { env: { CLAUDE_CODE_SESSION_ID: "cloud-1" } });
  await task("start", "Login of Maria", "--type", "feature");
  await task("next");
  assert.deepEqual((await site.things()).map(({ status }) => status), ["open"]);
  await task("done", "dev", "approve", "Maria is done", "--run", "dev-1"); await task("next");
  await task("done", "reviewer", "approve", "Fine", "--run", "reviewer-1"); assert.match(await task("next"), /finished/);
  const [run, ...rest] = await site.things();
  assert.deepEqual([rest.length, run.status, run.visits.length, run.title, run.bare], [0, "finished", 2, "Task", true]);
  const { length } = site.asked, last = outputs.at(-1);
  assert.equal(await task("next"), last);
  assert.equal(site.asked.length, length, "nothing is new");
  assert.doesNotMatch(outputs.join("").replace(/^Note: Toscanini's hooks do not see/m, ""), /Note:/, "nothing to say about the key");
  assert.doesNotMatch(JSON.stringify(await site.drive.after("accounts/me/things", 0)), /Maria/);
  const secret = key.split(":")[1], all = [...filesIn(root), ...filesIn(home)];
  assert.ok(all.some((file) => file.endsWith("runtime/history.json")));
  for (const text of [...outputs, ...all.map((file) => readFileSync(file, "latin1"))]) assert.ok(!text.includes(secret) && !text.includes(fingerprint(secret)));
  // The computer of the person has it too, and a folder copied from there is the same task, now with its texts.
  await site.sync.now();
  const [project] = site.store.projects().items, { runs } = recordsIn(join(root, ".toscanini/runtime/tasks"), project.id);
  assert.equal(allTasks(site.store).tasks.length, 1); site.store.keepRun(runs[0]);
  assert.deepEqual(allTasks(site.store).tasks.map(({ title }) => title), ["Login of Maria"]);
});

test("the answer of the person goes to the account at once, without waiting for the next command", async () => {
  const site = await online(), { root, task } = machine(site.url, await site.key("Shop")), [build, review] = FLOW.steps;
  writeFileSync(join(root, ".toscanini", "flow.json"), JSON.stringify({ schemaVersion: 1, flow: { ...FLOW, steps: [build, { ...review, agents: [agent("reviewer", { onReject: "ask" })] }] }, areas: [], types: null }));
  const status = async () => (await site.things()).map((run) => run.status);
  await task("start", "One", "--type", "feature"); await task("next"); await task("done", "dev", "approve", "Fine", "--run", "dev-1"); await task("next");
  await task("done", "reviewer", "reject", "No", "--run", "reviewer-1"); await task("next"); assert.deepEqual(await status(), ["waiting"]);
  const { length } = site.asked; await task("answer", "Again", "--back", "build");
  assert.deepEqual([site.asked.slice(length), await status()], [["POST /api/history"], ["open"]]);
});

test("a question of the main agent goes to the account at once, without its words, and so does what comes after it", async () => {
  const site = await online(), { task } = machine(site.url, await site.key("Shop")), states = async () => (await site.things()).map(({ status, visits }) => [status, visits.at(-1).state]);
  await task("start", "One", "--type", "feature"); await task("next"); assert.deepEqual(await states(), [["open", "open"]]);
  // Nothing runs after it until the person answers.
  assert.equal(await task("ask", "Is Maria a customer?"), "Ask the person now and end your turn. After they answer, run 'toscanini task next'.\n"); assert.deepEqual(await states(), [["waiting", "open"]]);
  assert.equal(allTasks(site.store).tasks.length, 0); await site.sync.now(); assert.deepEqual(allTasks(site.store).tasks.map(({ status, marks }) => [status, marks]), [["waiting", ["waiting"]]]);
  await task("next"); assert.deepEqual(await states(), [["open", "open"]]); assert.doesNotMatch(await stored(site.drive), PRIVATE);
});

test("without an answer the work goes on the same, one line says so once, and all of it goes later", async () => {
  const site = await online(), key = await site.key("Shop"), { task } = machine(site.url, key), host = new URL(site.url).host;
  const plainText = async () => { const { root, task: quiet } = machine(site.url, ""); await quiet("start", "One", "--type", "feature"); return { root, text: await quiet("next") }; }, { text: usual } = await plainText();
  await task("start", "One", "--type", "feature");
  site.trouble = () => true;
  const start = Date.now(), first = await task("next"), [note] = first.match(NOTE), same = (text) => text.replace(/\d{8}-\d{6}/g, "");
  assert.ok(Date.now() - start < 9000, `${Date.now() - start} ms`);
  assert.ok(note.includes(host) && first.match(NOTE).length === 1);
  assert.equal(same(first.replace(`\nNote: ${note.slice(6)}\n`, "")), same(usual));
  assert.doesNotMatch(await task("next"), /Note:/, "said once");
  // The server kept it, and its answer got lost.
  site.trouble = (request, response) => { response.writeHead = () => response.destroy(); };
  await task("cancel", "Later");
  assert.equal((await site.things()).length, 1);
  site.trouble = null;
  await task("start", "Two", "--type", "feature"); assert.doesNotMatch(await task("next"), /Note:/);
  assert.deepEqual((await site.things()).map(({ status }) => status).sort(), ["cancelled", "open"]);
  // After it worked, the same trouble is news again. A busy server is not.
  site.trouble = (request, response) => { response.writeHead(503).end("busy"); return true; };
  await task("done", "dev", "approve", "Fine", "--run", "dev-1"); const { length } = site.asked;
  assert.doesNotMatch(await task("next"), /Note:/); assert.equal(site.asked.length, length + 1);
  site.trouble = (request, response) => { response.writeHead(200).end("<html>Sign in to this network"); return true; };
  assert.match(await task("next"), new RegExp(`Note: ${host.replaceAll(".", "\\.")} could not`));
});

test("a key that is cancelled, not whole or for another repository says one line, without any of it, and the task goes on", async () => {
  const site = await online(["Shop", "Other"]), key = await site.key("Shop"), secret = key.split(":")[1], other = await site.key("Other", "o");
  for (const [value, wanted] of [[secret, /not a whole key/], [`${key.slice(0, -3)}`, /not a whole key/], [other, /"shop"/], [`shop:${"x".repeat(43)}`, /cancelled or is not right/]]) {
    const { task } = machine(site.url, value); await task("start", "One", "--type", "feature");
    const text = await task("next"), notes = text.match(NOTE);
    assert.equal(notes?.length, 1, text); assert.match(notes[0], wanted);
    assert.ok(!text.includes(value.slice(-20)) && !/\bother\b/.test(text), text);
    assert.doesNotMatch(await task("cancel", "No"), /Note:/, "not said again");
  }
  assert.equal((await site.things()).length, 0);
  // Two keys, one line pasted whole, and the same name twice.
  const { root, task } = machine(site.url, `shop:${"x".repeat(43)} ${other}  TOSCANINI_HISTORY_KEY=${key}`); await task("start", "One", "--type", "feature"); await task("next");
  assert.equal((await site.things())[0].project, site.store.projects().items.find(({ name }) => name === "Shop").id);
  // Another key in the same checkout: its tasks go again, and count once.
  const { env } = machine(site.url, await site.key("Shop", "n")), cli = fileURLToPath(new URL("../scripts/toscanini.mjs", import.meta.url));
  await new Promise((done) => spawn(process.execPath, [cli, "task", "next"], { cwd: root, env, stdio: "ignore" }).on("close", done));
  await site.sync.now();
  assert.deepEqual([(await site.things()).length, allTasks(site.store).tasks.length], [2, 1]);
  const shop = (await site.drive.after("accounts/me/things", 0)).find(({ kind, body }) => kind === "project" && JSON.parse(body).name === "Shop");
  await site.hub.exchange("me", 0, [{ kind: "project", id: shop.id, base: shop.seq, body: null }]);
  const last = machine(site.url, key); await last.task("start", "One", "--type", "feature");
  assert.match(await last.task("next"), /Note: the project of the key/);
});

test("a computer that is signed in uses only its login, also with a key", async () => {
  const site = await online(), { home, task } = machine(site.url, await site.key("Shop"));
  writeFileSync(join(home, "account.json"), JSON.stringify({ url: site.url, secret: "c".repeat(43), account: "me", email: "me@example.com" }));
  await task("start", "One", "--type", "feature"); await task("next");
  assert.ok(!site.asked.includes("POST /api/history"), site.asked.join());
});

test("the name of a repository comes from its origin, or its main folder, or the folder of the project in it", () => {
  const root = temporary("Main-Folder"), name = (origin) => { inGit(root, "config", "remote.origin.url", origin); return repositoryName(root); };
  assert.equal(repositoryName(temporary("No-Git")).startsWith("toscanini-no-git-"), true);
  inGit(root, "init", "-q"); inGit(root, "commit", "-q", "--allow-empty", "-m", "One");
  const folder = repositoryName(root); assert.match(folder, /^toscanini-main-folder-/);
  const tree = join(temporary("trees"), "other"); inGit(root, "worktree", "add", "-q", tree);
  assert.equal(repositoryName(tree), folder);
  for (const origin of ["https://ana@github.com/acme/My.Shop.git", "https://github.com/acme/My.Shop", "git@github.com:acme/My.Shop.git", "git@github.com:My.Shop.git", "ssh://git@host:22/acme/My.Shop/", "http://proxy@127.0.0.1:99/git/acme/My.Shop"]) assert.equal(name(origin), "my-shop", origin);
  assert.equal(repositoryName(tree), "my-shop");
  mkdirSync(join(root, "Web App")); assert.equal(repositoryName(join(root, "Web App")), "web-app");
  const before = process.env.TOSCANINI_HOME; process.env.TOSCANINI_HOME = temporary("home");
  try { assert.deepEqual(keyFor(root, { TOSCANINI_HISTORY_KEY: `My Shop:${"k".repeat(43)}`.replace(" ", "-") }), { name: "my-shop", secret: "k".repeat(43) }); assert.equal(keyFor(root, {}), null); } finally { if (before === undefined) delete process.env.TOSCANINI_HOME; else process.env.TOSCANINI_HOME = before; }
});

test("the proxy of the machine is used, unless the address is one that goes direct", () => {
  const via = (env, url = "https://studio.example") => proxyFor(url, env)?.host ?? null;
  assert.deepEqual([via({}), via({ https_proxy: "http://p:1" }), via({ HTTPS_PROXY: "p:1" }), via({ ALL_PROXY: "http://p:1" }), via({ HTTP_PROXY: "http://p:1" }), via({ HTTPS_PROXY: "http://p:1" }, "http://127.0.0.1:4")], [null, "p:1", "p:1", "p:1", null, null]);
  for (const [list, direct] of [["*", true], ["studio.example", true], [".example", true], ["*.example", true], ["a.b, Studio.Example:443", true], ["studio.example:8443", false], ["dio.example", false], ["other.example", false], ["10.0.0.0/8,::1", false], ["", false]]) for (const name of ["NO_PROXY", "no_proxy"]) assert.equal(via({ HTTPS_PROXY: "http://p:1", [name]: list }), direct ? null : "p:1", list);
});

const TLS = { skip: spawnSync("openssl", ["version"]).status !== 0 && "needs openssl" };
/** Studio on the web behind a proxy, with a certificate for `name`. In `env`, what a machine needs to get there, and in `lines` what the proxy was asked. */
async function behind(name = "studio.test") {
  const folder = temporary("tls"), file = (named) => join(folder, named), lines = [];
  const made = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", `/CN=${name}`, "-addext", `subjectAltName=DNS:${name}`, "-keyout", file("key.pem"), "-out", file("cert.pem")]); assert.equal(made.status, 0, String(made.stderr));
  const site = await online(["Shop"], { key: readFileSync(file("key.pem")), cert: readFileSync(file("cert.pem")) });
  const proxy = createServer().on("connect", (request, socket) => { lines.push([request.url, request.headers["proxy-authorization"]]); const line = connectTo(site.port, "127.0.0.1", () => { socket.write("HTTP/1.1 200 OK\r\n\r\n"); line.pipe(socket).pipe(line); }); for (const end of [line, socket]) end.on("error", () => { line.destroy(); socket.destroy(); }); });
  await new Promise((done) => proxy.listen(0, "127.0.0.1", done)); closing.push(() => { proxy.closeAllConnections(); proxy.close(); });
  return { site, key: await site.key("Shop"), lines, folder, env: { HTTPS_PROXY: `http://ana:p%40ss@127.0.0.1:${proxy.address().port}`, NODE_EXTRA_CA_CERTS: file("cert.pem") } };
}

test("through the proxy of the machine the history arrives, and the certificate is checked", TLS, async () => {
  const { site, key, lines, env } = await behind();
  const go = async (more) => { const { task } = machine(site.url, key, { env: { ...env, ...more } }); await task("start", "One", "--type", "feature"); return task("next"); };
  assert.doesNotMatch(await go(), /Note:/);
  assert.deepEqual([(await site.things()).length, lines], [1, [[`studio.test:${site.port}`, `Basic ${Buffer.from("ana:p@ss").toString("base64")}`]]]);
  assert.match(await go({ NODE_EXTRA_CA_CERTS: "" }), /studio\.test:\d+ could not be reached/);
  assert.equal((await site.things()).length, 1);
  const { length } = lines; assert.match(await go({ NO_PROXY: "studio.test" }), /could not be reached/); assert.equal(lines.length, length, "it went direct");
});

test("through a proxy, a certificate that is trusted but names another server is refused, and nothing is sent", TLS, async () => {
  const { site, key, lines, env } = await behind("other.test"), { task } = machine(site.url, key, { env });
  await task("start", "One", "--type", "feature"); assert.match(await task("next"), /studio\.test:\d+ could not be reached/);
  assert.deepEqual([lines.length, site.asked], [1, []]);
});

test("through a proxy the history arrives also when what the server said waits unread", TLS, async () => {
  // Node 24 looks for unread data on the socket of a request at the next tick. The command stops for a moment right before it, so the answer of the server is always there.
  const { site, key, folder, env } = await behind(), slow = join(folder, "slow.mjs");
  writeFileSync(slow, 'import https from "node:https";\nimport { syncBuiltinESMExports } from "node:module";\nconst { request } = https;\nhttps.request = (...all) => { const sent = request(...all); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300); return sent; };\nsyncBuiltinESMExports();\n');
  const { task } = machine(site.url, key, { env: { ...env, NODE_OPTIONS: `--import ${pathToFileURL(slow)}` } });
  await task("start", "One", "--type", "feature"); assert.doesNotMatch(await task("next"), /Note:/); assert.equal((await site.things()).length, 1);
});

test("through a proxy, an answer that ends when the connection closes counts, and one that was cut does not", TLS, async () => {
  const { site, key, env } = await behind(), all = '{"runs":["kept"],"misses":[]}', size = all.length;
  // The two in the middle say everything, but not that it is everything.
  for (const [answer, whole] of [[`\r\n${all}`, true], [`Content-Length: ${size + 1}\r\n\r\n${all}`, false], [`Transfer-Encoding: chunked\r\n\r\n${size.toString(16)}\r\n${all}\r\n`, false], [`\r\n${all.slice(0, -1)}`, false]]) {
    let asked = 0; site.trouble = (request) => { asked += 1; request.resume().on("end", () => request.socket.end(`HTTP/1.1 200 OK\r\n${answer}`)); return true; };
    const { task } = machine(site.url, key, { env }); await task("start", "One", "--type", "feature");
    const text = await task("next"); assert.equal(/could not be reached/.test(text), !whole, `${answer}\n${text}`);
    await task("next"); assert.equal(asked, whole ? 1 : 2, answer);
  }
});

test("through a proxy, a server that goes silent ends at the time limit, also in the middle of its answer", TLS, async () => {
  const { site, key, env } = await behind();
  // The second one looks whole, but only the end of the connection says that it is.
  for (const begins of ["", 'HTTP/1.1 200 OK\r\n\r\n{"runs":["kept"],"misses":[]}']) {
    let asked = 0; site.trouble = (request) => { asked += 1; request.socket.write(begins); return true; };
    const { task } = machine(site.url, key, { env }); await task("start", "One", "--type", "feature");
    const start = Date.now(), text = await task("next"), took = Date.now() - start;
    assert.deepEqual([asked, text.match(NOTE)?.length, text.includes("could not be reached")], [1, 1, true], text);
    assert.ok(took > 3500 && took < 7500, `${took} ms`);
  }
});

test("a task with checks, answers and reasons of today's engine arrives finished, without a text, and no computer writes over it", async () => {
  const site = await online(), { root, task, run, outputs } = machine(site.url, await site.key("Shop"));
  const flow = cleanFlow({ ...FLOW, steps: [
    { ...FLOW.steps[0], before: { text: "PRIVATE words" }, after: { check: "echo PRIVATE; test ! -e bad" } }, { ...FLOW.steps[1], agents: [agent("reviewer", { onReject: "ask", after: { text: "PRIVATE too" } })] },
  ] });
  writeFileSync(join(root, ".toscanini", "flow.json"), JSON.stringify({ schemaVersion: 1, flow, areas: [], types: null })); inGit(root, "add", "."); inGit(root, "commit", "-qm", "first");
  const items = async () => (await site.drive.after("accounts/me/things", 0)).filter(({ kind }) => kind === "run").map(({ id, seq }) => [id, seq]);
  /** A computer hears of it and answers nothing, or the key could not go on with it. */
  const heard = async () => { const before = await items(); await site.sync.now(); await site.sync.now(); assert.deepEqual(await items(), before); };
  await task("start", "PRIVATE login", "--type", "feature"); await task("answer", "PRIVATE yes", "--go-on"); await heard();
  writeFileSync(join(root, "bad"), "x"); await task("done", "dev", "approve", "PRIVATE", "--run", "dev-1"); await task("next"); await heard();
  rmSync(join(root, "bad")); await task("done", "dev", "approve", "PRIVATE", "--run", "dev-1"); await task("next");
  await task("done", "reviewer", "reject", "PRIVATE", "--run", "reviewer-1"); await task("next"); await heard(); await task("answer", "PRIVATE again", "--back", "build"); await heard();
  await task("done", "dev", "approve", "PRIVATE", "--run", "dev-1"); await task("next"); await task("done", "reviewer", "approve", "PRIVATE", "--run", "reviewer-1"); assert.match(await task("next"), /finished/);
  const [saved, ...rest] = await site.things(), { id, ...body } = saved; assert.equal(rest.length, 0, id);
  assert.deepEqual([body.status, body.bare, body.visits.map(({ step, state, checked }) => [step, state, checked === true])], ["finished", true, [["build", "back", true], ["build", "passed", false], ["review", "back", false], ["build", "passed", false], ["review", "passed", false]]]);
  assert.deepEqual(body.visits.flatMap(({ answers }) => answers), [{ words: "", go: "build", heard: false }], "a yes to a command is no answer to an agent");
  assert.doesNotMatch(JSON.stringify(body), /PRIVATE|always|"why":"[^"]/); assert.equal(JSON.stringify(bare("run", body)), JSON.stringify(body)); assert.equal(faultIn("run", JSON.stringify(body)), "");
  assert.doesNotMatch(outputs.join(""), /Note: (?:this task|the key|127)/);
  // A lesson for an agent has no Studio to wait in here, and that is said.
  const told = (...more) => run("history", "missed", readdirSync(join(root, ".toscanini/runtime/tasks"))[0], "--title", "Seen", "--why", "Nobody looked", ...more);
  assert.doesNotMatch((await told("--proposed", "PRIVATE for all")).text, /Note:/);
  const lesson = await told("--proposed", "dev=PRIVATE lesson"); assert.equal(lesson.status, 0, lesson.text); assert.match(lesson.text, /Note: Studio on this machine does not have this project/);
  const problems = await site.things("miss"); assert.deepEqual(problems.map(({ learned, bare }) => [learned, bare]), [[[{ text: "", done: false }], true]]);
});

test("where Studio does not know the project, the history and what got through come from the checkout", async () => {
  const site = await online(), key = await site.key("Shop"), { root, run, task } = machine(site.url, key);
  await task("start", "Login of Maria", "--type", "feature"); await task("next");
  const [id] = readdirSync(join(root, ".toscanini/runtime/tasks"));
  assert.match((await run("history")).text, new RegExp(`${id}  open  Login of Maria`));
  const told = (...more) => run("history", "missed", id, "--title", "Maria saw it", "--why", "Maria", "--agent", "dev=Maria", ...more), link = ["--link", "https://github.com/a/b/pull/1#maria"];
  site.trouble = () => true;
  const offline = await told(...link); assert.deepEqual([offline.status, /Kept in/.test(offline.text), offline.text.match(NOTE).length], [0, true, 1]);
  site.trouble = null; await task("next");
  assert.deepEqual((await site.things("miss")).map(({ level, title }) => [level, title]), [["P2", "Problem"]]);
  await told(...link, "--level", "P1"); await told(); await told("--level", "P3");
  assert.deepEqual((await site.things("miss")).map(({ level }) => level), ["P1", "P3"], "the same address, and the same title without one");
  assert.match((await run("history")).text, /Login of Maria\n    got through: P[13]\n    got through: P[13]/);
  for (const text of [readFileSync(join(root, ".toscanini/runtime/history.json"), "utf8").replaceAll(id, ""), JSON.stringify(await site.things("miss"))]) assert.doesNotMatch(text, /maria/i);
  const nothing = await run("history", "missed", "nothing", "--title", "x", "--why", "y"); assert.notEqual(nothing.status, 0);
  // Two commands at the same moment lose nothing.
  site.trouble = (request, response) => { response.writeHead(503).end(); return true; };
  const both = await Promise.all([told("--title", "A"), told("--title", "B"), run("task", "next"), run("task", "next")]); assert.deepEqual(both.map(({ status }) => status), [0, 0, 0, 0]);
  site.trouble = null; await Promise.all([run("task", "next"), run("task", "next")]);
  assert.equal((await site.things("miss")).length, 4);
  assert.ok(existsSync(join(root, ".toscanini/runtime/history.json")) && !existsSync(join(root, ".toscanini/runtime/.lock")));
});

test("a task adds its project to Studio, but not on a machine with a key, whose Studio goes away, until a person asks", async () => {
  const site = await online(), key = await site.key("Shop"), has = ({ home, root }) => { const store = openStore(home); try { return Boolean(store.projectAt(root)); } finally { store.close(); } };
  for (const [value, added] of [["", true], [key, false], ["shop:half", false]]) {
    const here = machine(site.url, value); await here.task("start", "One", "--type", "feature"); await here.task("next");
    assert.equal(has(here), added, value ? "a key" : "no key");
    if (added) continue;
    const { status, text } = await here.run("init", "--yes"); assert.equal(status, 0, text);
    assert.equal(has(here), true); assert.match((await here.run("history")).text, /open {2}One/);
  }
});

test("the command ends when the time is over, also when the name of the server or of the proxy is not answered", async () => {
  // A lookup that stays, as when a name server takes the question and never answers. Nothing in the process can stop it. The process that
  // looks up gets no options, so there the program itself is one that stays.
  const folder = temporary("stuck"), stuck = join(folder, "stuck.mjs"), sleeper = join(folder, "sleeper"); writeFileSync(sleeper, "#!/bin/sh\nexec sleep 60\n", { mode: 0o755 });
  writeFileSync(stuck, `process.execPath = ${JSON.stringify(sleeper)};\n` + 'import dns from "node:dns";\nimport { pbkdf2 } from "node:crypto";\ndns.lookup = () => { pbkdf2("a", "b", 60_000_000, 64, "sha512", () => {}); };\n');
  const NODE_OPTIONS = `--import ${pathToFileURL(stuck)}`, key = `shop:${"k".repeat(43)}`;
  for (const env of [{}, { HTTPS_PROXY: "http://proxy.invalid:3128" }]) {
    const { task } = machine("https://studio.invalid", key, { env: { ...env, NODE_OPTIONS } }); await task("start", "One", "--type", "feature");
    const start = Date.now(), text = await task("next"), took = Date.now() - start;
    assert.deepEqual([text.match(NOTE)?.length, text.includes("studio.invalid could not be reached")], [1, true], text);
    assert.ok(took > 3500 && took < 7500, `${took} ms`);
  }
});

test("options that the machine gives to Node do not break the lookup of the name", async () => {
  const site = await online(), { heard, answer } = listening(), loud = join(temporary("loud"), "loud.cjs"); site.trouble = answer;
  writeFileSync(loud, 'console.log("Loaded");\n');
  const { task } = machine(`http://localhost:${site.port}`, await site.key("Shop"), { env: { NODE_OPTIONS: `--require ${loud}` } }); await task("start", "One", "--type", "feature");
  assert.doesNotMatch(await task("next"), /Note:/); assert.equal(heard.length, 1);
});

test("an address that is not one, or not safe, says one line without it, and nothing goes there", async () => {
  const site = await online(), key = await site.key("Shop");
  // The last one is this computer too, and would answer.
  for (const url of ["studio.wrong", "http://studio.wrong", `http://0.0.0.0:${site.port}`]) {
    const { task } = machine(url, key); await task("start", "One", "--type", "feature");
    const text = await task("next"); assert.deepEqual(text.match(NOTE)?.length, 1, text);
    assert.match(text, /Note: TOSCANINI_URL .*https:\/\//); assert.ok(!text.includes("wrong") && !text.includes("0.0.0.0"), text);
    assert.doesNotMatch(await task("next"), /Note:/, "said once");
  }
  assert.deepEqual(site.asked, []);
});

test("the history says why a key does not count here", async () => {
  const site = await online(["Shop", "Other"]), other = await site.key("Other");
  for (const [value, wanted] of [[other, /no key in TOSCANINI_HISTORY_KEY is for this repository, "shop"/], ["shop:half", /not a whole key/]]) {
    const { run } = machine(site.url, value);
    for (const args of [["history"], ["history", "missed", "x", "--title", "x", "--why", "y"]]) { const { status, text } = await run(...args); assert.equal(status, 1); assert.match(text, wanted); assert.ok(!text.includes(value), text); }
  }
  const { run } = machine(site.url, ""), { text } = await run("history"); assert.match(text, /not a project in Studio/); assert.doesNotMatch(text, /KEY/);
});

/** What a server hears, when it answers in place of Studio. `words` says something for each record. */
const listening = (words = () => "kept") => { const heard = []; return { heard, answer: (request, response) => { let text = ""; request.on("data", (part) => (text += part)).on("end", () => { const sent = JSON.parse(text); heard.push(sent); response.writeHead(200).end(JSON.stringify({ runs: sent.runs.map(words), misses: sent.misses.map(words) })); }); return true; } }; };

test("only the bare record leaves the machine, and what was left is not sent again while what waits is", async () => {
  const site = await online(), key = await site.key("Shop"), { root, run, task } = machine(site.url, `"${key}"`);
  let word = "later"; const { heard, answer } = listening(() => word); site.trouble = answer;
  await task("start", "Login of Maria", "--type", "feature");
  await task("done", "dev", "approve", "Maria is done", "--run", "dev-1"); await task("next"); await task("next");
  assert.equal(heard.length, 2, "it waits, so it goes again");
  word = "left"; await task("next"); await task("next");
  assert.equal(heard.length, 3);
  const [id] = readdirSync(join(root, ".toscanini/runtime/tasks"));
  await run("history", "missed", id, "--title", "Maria saw it", "--why", "Maria", "--by", "Maria", "--agent", "dev=Maria", "--learned", "Maria", "--link", "https://github.com/maria/b");
  await task("cancel", "Maria said no");
  assert.deepEqual([heard.at(-1).runs[0].status, heard.flatMap(({ misses }) => misses).length], ["cancelled", 1]);
  assert.doesNotMatch(JSON.stringify(heard), /maria|login/i);
  for (const { runs, misses } of heard) for (const one of [...runs, ...misses]) assert.equal(one.bare, true);
});

test("an open task goes at most once a minute while only its time changed", async () => {
  const site = await online(), { root, task } = machine(site.url, await site.key("Shop")), { heard, answer } = listening(); site.trouble = answer;
  await task("start", "One", "--type", "feature"); await task("next");
  const [id] = readdirSync(join(root, ".toscanini/runtime/tasks")), file = join(root, ".toscanini/runtime/tasks", id, "task.json"), memory = join(root, ".toscanini/runtime/history.json");
  const later = () => { const at = new Date(statSync(file).mtimeMs + 5000); utimesSync(file, at, at); };
  later(); await task("next"); assert.equal(heard.length, 1);
  // A minute ago, as the file remembers it.
  writeFileSync(memory, readFileSync(memory, "utf8").replace(/"at": (\d+)/, (_, at) => `"at": ${at - 61_000}`)); await task("next");
  assert.deepEqual([heard.length, heard[1].runs[0].visits[0].worked > heard[0].runs[0].visits[0].worked], [2, true]);
  later(); await task("done", "dev", "approve", "Done", "--run", "dev-1"); await task("next"); assert.equal(heard.length, 3, "a step that ended goes at once");
});

test("a task that is too long does not go and says so once, and what the machine lets through always gets in", async () => {
  const site = await online(), [key, next] = ["k", "n"].map((letter) => `shop:${letter.repeat(43)}`), { root, env, task } = machine(site.url, key), LONG = "Note: this task is too long for a history key. Add it later on a computer: toscanini history add <folder>";
  // The id of the project in the account is as long as one can be, and the machine only knows the name of the repository.
  const [{ id: before, ...project }] = await site.things("project"), long = "p".repeat(64); await site.hub.exchange("me", 0, [{ kind: "project", id: long, base: 0, body: JSON.stringify(project) }]);
  for (const given of [key, next]) assert.equal(await site.hub.addComputer(`key-${fingerprint(given.split(":")[1])}`, { account: "me", email: "me@example.com", name: "Shop", at: new Date().toISOString(), project: long, kept: "[]" }), "");
  await task("start", "One", "--type", "feature"); await task("done", "dev", "approve", "Fine", "--run", "dev-1"); await task("next");
  const folder = join(root, ".toscanini/runtime/tasks"), [own] = readdirSync(folder), read = () => JSON.parse(readFileSync(join(folder, own, "task.json"), "utf8")), saved = read();
  const sized = (path) => sizeOf("run", JSON.stringify({ ...bare("run", recordsIn(path, "shop").runs[0]), project: long }));
  /** Writes the task with so many rounds, and names so long, that it takes exactly this much in the account. */
  const exact = (name, size, more = {}) => {
    const path = join(folder, name), write = (rounds, fill) => { const flow = structuredClone(saved.flow); let left = fill; for (const named of [flow, ...flow.steps, ...flow.steps.flatMap(({ agents }) => agents)]) { const part = Math.min(left, 39); named.name = "N" + "n".repeat(part); left -= part; } mkdirSync(path, { recursive: true }); writeFileSync(join(path, "task.json"), JSON.stringify({ ...saved, id: name, status: "cancelled", ...more, flow, history: Array(rounds).fill(saved.history[0]) })); return sized(path); };
    let rounds = 1; while (write(rounds + 1, 0) <= size) rounds += 1;
    assert.equal(write(rounds, size - write(rounds, 0)), size, `${name} ${rounds}`);
  };
  exact("20260101-100000-fits", 25_000, { started: "2026-01-01T10:00:00.000Z" }); exact("20260101-110000-over", 25_001, { started: "2026-01-01T11:00:00.000Z" });
  const text = await task("next"); assert.deepEqual(text.match(NOTE), [LONG]);
  assert.deepEqual((await site.things()).map(({ task, project }) => [task.slice(0, 15), project]).sort(), [["20260101-100000", long], [own.slice(0, 15), long]].sort());
  assert.doesNotMatch(await task("next"), /Note:/, "said once");
  // The open one grows too long while the server does not answer: both are told, once, and it stays as it was.
  const open = (await site.things()).find(({ task }) => task.startsWith(own.slice(0, 15))), grow = (many) => writeFileSync(join(folder, own, "task.json"), JSON.stringify({ ...read(), history: Array(many).fill(saved.history[0]) }));
  site.trouble = (request, response) => { response.destroy(); return true; }; exact("20260101-120000-other", 20_000, { started: "2026-01-01T12:00:00.000Z" }); grow(150);
  const both = (await task("next")).match(NOTE); assert.equal(both.length, 2); assert.equal(both[0], LONG); assert.match(both[1], /could not be reached/);
  grow(151); assert.doesNotMatch(await task("next"), /Note:/, "neither is said again");
  site.trouble = null; env.TOSCANINI_HISTORY_KEY = next; grow(152); assert.doesNotMatch(await task("next"), /Note:/, "also not with another key");
  env.TOSCANINI_HISTORY_KEY = key; assert.doesNotMatch(await task("cancel", "Enough"), /Note:/);
  const all = await site.things(); assert.deepEqual(all.find(({ id }) => id === open.id), open);
  assert.ok(all.some(({ task }) => task.startsWith("20260101-120000")), "the others go");
});

/** More tasks in a checkout, copied from the one that is there, each a minute newer. */
function copies(root, many) {
  const folder = join(root, ".toscanini/runtime/tasks"), [id] = readdirSync(folder), saved = JSON.parse(readFileSync(join(folder, id, "task.json"), "utf8"));
  for (let at = 1; at <= many; at += 1) { const started = new Date(Date.UTC(2026, 0, 1) + at * 60_000).toISOString(), name = `${started.slice(0, 19).replace(/[-:]/g, "").replace("T", "-")}-copy`; mkdirSync(join(folder, name)); writeFileSync(join(folder, name, "task.json"), JSON.stringify({ ...saved, id: name, started })); }
  return folder;
}
test("more tasks than go at once go in parts, the newest first, in the time of one command", async () => {
  const site = await online(), key = await site.key("Shop"), { root, task } = machine(site.url, key); await task("start", "One", "--type", "feature"); await task("cancel", "No");
  const folder = copies(root, 45), fresh = () => writeFileSync(join(root, ".toscanini/runtime/history.json"), "{}"), [own] = readdirSync(folder).filter((name) => !name.endsWith("-copy"));
  await task("start", "Two", "--type", "feature"); fresh();
  const { heard, answer } = listening(); site.trouble = answer; await task("next");
  assert.deepEqual(heard.map(({ runs }) => runs.length), [20, 20, 7]);
  const order = heard.flatMap(({ runs }) => runs.map(({ started }) => started)); assert.deepEqual(order, [...order].sort().reverse());
  // Slow answers: what fits in four seconds, all together. The rest is not the fault of the address.
  fresh(); site.trouble = (request, response) => { setTimeout(() => { site.trouble && answer(request, response); }, 1500); return true; }; heard.length = 0;
  const start = Date.now(), text = await task("next"); assert.ok(Date.now() - start < 6500, `${Date.now() - start} ms`);
  assert.equal(heard.length, 2); assert.doesNotMatch(text, /Note:/);
  site.trouble = answer; heard.length = 0; await task("next"); assert.deepEqual(heard.map(({ runs }) => runs.length), [7]);
  // What is gone from the checkout is forgotten.
  rmSync(join(folder, own), { recursive: true }); await task("cancel", "No");
  const memory = readFileSync(join(root, ".toscanini/runtime/history.json"), "utf8"); assert.ok(!memory.includes(own) && memory.includes("-copy"));
});

test("a task that did not change goes again with another key, one with too large a flow does not go, and neither does a problem that is too large, which says so once", async () => {
  const site = await online(), key = await site.key("Shop"), next = await site.key("Shop", "n"), here = machine(site.url, key, { env: { CLAUDE_CODE_SESSION_ID: "cloud-1" } }); await here.task("start", "One", "--type", "feature");
  await here.task("done", "dev", "approve", "Fine", "--run", "dev-1"); await here.task("next"); await here.task("done", "reviewer", "approve", "Fine", "--run", "reviewer-1"); await here.task("next");
  const cli = fileURLToPath(new URL("../scripts/toscanini.mjs", import.meta.url)), other = () => new Promise((done) => spawn(process.execPath, [cli, "task", "next"], { cwd: here.root, env: { ...here.env, TOSCANINI_HISTORY_KEY: next }, stdio: "ignore" }).on("close", done));
  const { length } = site.asked; await other(); assert.deepEqual([site.asked.length, (await site.things()).length], [length + 1, 2]);
  await other(); assert.equal(site.asked.length, length + 1);
  const folder = join(here.root, ".toscanini/runtime/tasks"), [id] = readdirSync(folder), saved = JSON.parse(readFileSync(join(folder, id, "task.json"), "utf8"));
  const [step] = saved.flow.steps, steps = Array.from({ length: 40 }, (_, at) => ({ ...step, id: `more-${at}`, agents: step.agents.map((agent) => ({ ...agent, id: `${agent.id}-${at}`, name: "A name that is long" })) }));
  writeFileSync(join(folder, id, "task.json"), JSON.stringify({ ...saved, flow: { ...saved.flow, steps: [...saved.flow.steps, ...steps] } }));
  assert.equal(recordsIn(join(folder, id), "shop").runs[0].flow.steps.length, saved.flow.steps.length + 40);
  assert.match((await here.run("task", "next")).text, /Note: this task is too long/); assert.equal(site.asked.length, length + 1);
  const { status, text } = await here.run("history", "missed", id, "--title", "Seen", "--why", "Nobody looked", ...steps.flatMap(({ agents }) => ["--agent", `${agents[0].id}=No`])); assert.equal(status, 0, text);
  assert.deepEqual(text.match(NOTE), ["Note: this problem names too many agents for a history key, so it does not go to your account."]); assert.equal(site.asked.length, length + 1);
  assert.doesNotMatch(await here.task("next"), /Note:/, "said once"); assert.equal(site.asked.length, length + 1);
  here.env.TOSCANINI_HISTORY_KEY = await site.key("Shop", "o"); assert.doesNotMatch(await here.task("next"), /Note:/, "also not with another key");
});

test("a problem told where Studio knows the project is kept there and goes to the account too", async () => {
  const site = await online(), { home, root, run, task } = machine(site.url, await site.key("Shop")), store = openStore(home); store.useProject({ path: root, name: "Here" }); store.close();
  await task("start", "Login of Maria", "--type", "feature"); const [id] = readdirSync(join(root, ".toscanini/runtime/tasks"));
  const { status, text } = await run("history", "missed", id, "--title", "Maria saw it", "--why", "Nobody looked", "--level", "P1"); assert.equal(status, 0, text);
  const again = openStore(home); assert.deepEqual(again.misses().map(({ title }) => title), ["Maria saw it"]); again.close();
  assert.deepEqual((await site.things("miss")).map(({ title, level }) => [title, level]), [["Problem", "P1"]]);
});

test("a busy server says nothing, trouble with the memory changes nothing, and two commands take turns with it", async () => {
  const site = await online(), key = await site.key("Shop"), { root, run, task } = machine(site.url, key); await task("start", "One", "--type", "feature");
  site.trouble = (request, response) => { response.writeHead(429).end("{}"); return true; }; assert.doesNotMatch(await task("next"), /Note:/); site.trouble = null;
  const [id] = readdirSync(join(root, ".toscanini/runtime/tasks")), lock = join(root, ".toscanini/runtime/.lock"), memory = join(root, ".toscanini/runtime/history.json");
  mkdirSync(lock); let over = false; const told = run("history", "missed", id, "--title", "x", "--why", "y").then((answer) => { over = true; return answer; });
  await new Promise((done) => setTimeout(done, 1500)); assert.deepEqual([over, existsSync(memory) && /problem /.test(readFileSync(memory, "utf8"))], [false, false]);
  rmSync(lock, { recursive: true }); assert.equal((await told).status, 0); assert.equal((await site.things("miss")).length, 1);
  const usual = await task("next"); rmSync(memory); mkdirSync(memory); assert.equal(await task("next"), usual);
});

// ---- links, and what runs now

const PULL = "https://github.com/a/b/pull/47", CHAT = "https://claude.ai/code/session_01Q", pr = (address) => ({ what: "pr", address });
/** Puts links in the record of a task as `toscanini task link` does, or anything else, and Studio reads it. */
function linkIn(mac, id, links, at) {
  const file = mac.file(id), task = JSON.parse(readFileSync(file, "utf8")), later = at ?? new Date(statSync(file).mtimeMs + 1000);
  if (links === undefined) delete task.links; else task.links = links;
  writeFileSync(file, JSON.stringify(task)); utimesSync(file, later, later); return collect(mac.store);
}
const linksOf = ({ store }, id, project = store.projects().items[0].id) => oneTask(store, project, id).links.map(({ address }) => address);
const nowIn = ({ store }) => allTasks(store).tasks.map(({ now }) => now), forgetFolder = (mac, root = mac.root) => rmSync(join(root, ".toscanini/runtime/tasks"), { recursive: true });

test("a link opens from the task in Studio, also after the record is gone, and only a good one ever gets there", async () => {
  const mac = computer(createHub(memoryDrive()), { texts: false }), task = mac.run("Login", "No"), server = createStudio({ home: mac.home, userHome: mac.home }); closing.push(() => server.close());
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const get = async (path) => (await fetch(`http://127.0.0.1:${server.address().port}${path}`)).json(), detail = () => get(`/api/history/${task.id}?project=${mac.project.id}`);
  assert.deepEqual((await detail()).links, []);
  linkIn(mac, task.id, [pr(PULL), { what: "conversation", address: CHAT }, pr("https://x.y/merge_requests/12"), pr("https://x.y/pull-requests/5/"), pr("https://x.y/pull/47/files")]);
  const names = [["pr", "Pull request 47", PULL], ["conversation", "Conversation", CHAT], ["pr", "Pull request 12", "https://x.y/merge_requests/12"], ["pr", "Pull request 5", "https://x.y/pull-requests/5/"], ["pr", "Pull request", "https://x.y/pull/47/files"]];
  assert.deepEqual((await detail()).links.map(({ what, name, address }) => [what, name, address]), names);
  const inList = async () => (await get("/api/history")).tasks.map((task) => "links" in task); assert.deepEqual(await inList(), [false]);
  forgetFolder(mac); assert.deepEqual(await inList(), [false]); assert.deepEqual((await detail()).links.map(({ what, name, address }) => [what, name, address]), names);

  // A record comes with a repository, so anything can be in it.
  const bad = [null, "https://x.y/1", { what: "pr" }, pr("javascript:alert(1)"), pr("http://x.y/1"), pr({ href: PULL }), { what: "shell", address: PULL }, pr(`https://x.y/${"a".repeat(600)}`), pr("https://x.y/a b\"><script>")], other = mac.run("Payments", "No");
  for (const [links, wanted] of [["https://x.y", []], [{ 0: pr(PULL) }, []], [bad, ["https://x.y/a%20b%22%3E%3Cscript%3E"]], [[...bad.slice(0, -1), pr("https://me:pass@x.y/1?token=abc123456"), pr(PULL), pr(PULL)], ["https://x.y/1?token=secret", PULL]], [Array.from({ length: 5000 }, (_, at) => pr(`https://x.y/${at}`)), Array.from({ length: 10 }, (_, at) => `https://x.y/${at}`)]]) {
    linkIn(mac, other.id, links); assert.deepEqual(linksOf(mac, other.id), wanted);
    const [kept] = mac.store.runs().filter(({ task }) => task === other.id); assert.deepEqual((kept.links ?? []).map(({ address }) => address), wanted);
  }
  const [run] = mac.store.runs();
  for (const links of ["x", [pr("http://x.y/1")], [pr("https://x.y/\"")], [{ what: "other", address: PULL }], Array(11).fill(pr(PULL))]) assert.throws(() => cleanRun({ ...run, links }), /link/);
});

test("links go to the account only with the yes for the texts, of all projects or of one, and a no takes them out", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = twoProjects(hub, { texts: false }), web = place(hub, { passing: true }), other = place(hub, { texts: false }), { shop, bank } = mac;
  const both = () => { for (const { id, project, root } of allTasks(mac.store).tasks.map((task) => ({ ...task, root: task.project === shop ? mac.root : bank.path }))) linkIn({ ...mac, file: () => join(root, ".toscanini/runtime/tasks", id, "task.json") }, id, [pr(`https://x.y/${project === shop ? "shops" : "banks"}/1`)]); };
  both(); await settled(mac, web, other); assert.doesNotMatch(await stored(drive), /links|x\.y/);
  const shown = (at) => Object.fromEntries(allTasks(at.store).tasks.map(({ id, project }) => [project === shop ? "shop" : "bank", linksOf(at, id, project)]));
  mac.sync.texts(true, shop); await settled(mac, web, other); assert.doesNotMatch(await stored(drive), /banks/);
  for (const at of [web, other]) assert.deepEqual(shown(at), { shop: ["https://x.y/shops/1"], bank: [] });
  mac.sync.texts(true); await settled(mac, web, other); for (const at of [web, other]) assert.deepEqual(shown(at), { shop: ["https://x.y/shops/1"], bank: ["https://x.y/banks/1"] });
  mac.sync.texts(false); await settled(mac, web, other); assert.doesNotMatch(await stored(drive), /links|x\.y/);
  mac.sync.texts(true); await settled(mac, web, other); assert.match(await stored(drive), /shops/); web.sync.texts(false); await settled(web, mac, other); assert.doesNotMatch(await stored(drive), /links|x\.y/);
  for (const at of [web, other]) assert.deepEqual(shown(at), { shop: [], bank: [] }); assert.deepEqual(shown(mac), { shop: ["https://x.y/shops/1"], bank: ["https://x.y/banks/1"] });
});

test("a link given or taken out goes at once, also in a task that goes on, and the same one again sends nothing", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = computer(hub), web = place(hub, { passing: true }); let task = start(mac.root, { title: "Open", type: "feature" });
  collect(mac.store); await settled(mac, web); assert.deepEqual(linksOf(web, task.id), []);
  assert.equal(linkIn(mac, task.id, [pr(PULL)]), true, "not once a minute"); await settled(mac, web); assert.deepEqual(linksOf(web, task.id), [PULL]);
  const before = await number(hub); assert.equal(linkIn(mac, task.id, [pr(PULL)]), false); await settled(mac, web); assert.equal(await number(hub), before);
  linkIn(mac, task.id, undefined); await settled(mac, web); assert.deepEqual(linksOf(web, task.id), []); assert.doesNotMatch(await stored(drive), /links/);
  linkIn(mac, task.id, [pr(PULL)]); await settled(mac, web); assert.deepEqual(linksOf(web, task.id), [PULL]);
  // A task that is over has the very same text each time.
  const over = mac.run("Over", "No"); for (const links of [[pr(PULL)], undefined, [pr(PULL)]]) { linkIn(mac, over.id, links); await settled(mac, web); assert.deepEqual(linksOf(web, over.id, mac.project.id), links ? [PULL] : []); }
  // It ended on another computer, and the link is taken out here after the folder told it all.
  const ofTask = (at) => at.store.runs().find((one) => one.task === task.id), run = ofTask(mac), other = place(hub, { texts: false }); await other.sync.now(); other.store.keepRun({ ...other.store.runs().find(({ status }) => status === "open"), status: "cancelled", finished: new Date().toISOString() }); await settled(other, mac, web);
  assert.equal(run.links.length, 1); linkIn(mac, task.id, [pr(PULL), pr("https://x.y/2")]); await settled(mac, web); assert.deepEqual([linksOf(web, task.id).length, ofTask(web).status], [2, "cancelled"]);
  linkIn(mac, task.id, undefined); forgetFolder(mac); await settled(mac, web); for (const at of [mac, web]) assert.deepEqual(linksOf(at, task.id), []);
  // The version before keeps how a task went on elsewhere without its links. They are still known here.
  const db = new Database(join(mac.home, "toscanini.db")), mine = db.prepare("SELECT id, body FROM records WHERE kind = 'run'").all().find(({ body }) => JSON.parse(body).task === over.id), { links, ...body } = JSON.parse(mine.body);
  db.prepare("UPDATE records SET body = ? WHERE id = ?").run(JSON.stringify({ ...body, visits: [...body.visits, body.visits.at(-1)] }), mine.id); db.close(); assert.deepEqual([links.length, mac.store.runs().find(({ task }) => task === over.id).links], [1, [pr(PULL)]]);
});

test("a computer that has the task without its links shows the ones that came from another computer", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub), task = mac.run("Login", "No"); collect(mac.store); other.store.useProject({ path: temporary("none"), name: "Mine" });
  await mac.sync.now(); await other.sync.now(); other.store.keepRun(mac.store.runs()[0]); linkIn(mac, task.id, [pr(PULL)]); await settled(mac, other);
  assert.deepEqual(linksOf(other, task.id, mac.project.id), [PULL]); const before = await number(hub); await settled(other, mac, other); assert.equal(await number(hub), before);
  // A copy from before the link, added again, takes nothing out.
  const [{ links, ...older }] = mac.store.runs(); assert.deepEqual([links, mac.store.keepRun(older), mac.store.runs()[0].links], [[pr(PULL)], false, [pr(PULL)]]);
  mac.store.keepRun({ ...older, links: [pr("https://x.y/2")] }); assert.deepEqual(mac.store.runs()[0].links, [pr(PULL), pr("https://x.y/2")]);
});

test("the version before on the same computer hides no link, and the two do not answer each other for ever about it", async () => {
  for (const [texts, heard] of [[true, true], [true, false], [false, true]]) {
    const hub = createHub(memoryDrive()), mac = computer(hub, { texts }), web = place(hub, { passing: true }), task = mac.run("Login", "No"), file = mac.file(task.id), db = new Database(join(mac.home, "toscanini.db")); closing.push(() => db.close());
    const say = JSON.parse(readFileSync(file, "utf8")); say.answers = [{ step: "build", words: "Go", go: "on", at: say.history[0].at, heard: true }]; writeFileSync(file, JSON.stringify(say));
    // What it knows of a text: no links, and before that also not who was seen.
    const known = (text) => { const { links, ...body } = JSON.parse(text); return heard ? JSON.stringify(body) : unseen(JSON.stringify(body)); };
    const reads = (first) => { collect(mac.store); for (const table of ["records", "words"]) for (const row of db.prepare(`SELECT * FROM ${table} WHERE kind = 'run'`).all()) db.prepare(`UPDATE ${table} SET body = ? WHERE kind = 'run' AND ${table === "records" ? "id" : "name"} = ?`).run(known(row.body), row.id ?? row.name); if (first) db.exec("UPDATE notes SET value = '1' WHERE name LIKE 'links:%'"); };
    const sends = async () => { for (const { id, body, seq } of (await hub.exchange("me", 0, [])).things.filter(({ kind }) => kind === "run")) { const text = known(body), { mark } = db.prepare("SELECT mark FROM run_marks WHERE kind = 'run' AND id = ?").get(id); if (mark === markOf(text)) continue; const { done } = await hub.exchange("me", seq, [{ kind: "run", id, base: seq, body: text }]); db.prepare("UPDATE run_marks SET seq = ?, mark = ? WHERE kind = 'run' AND id = ?").run(done[0].seq, markOf(text), id); } };
    linkIn(mac, task.id, [pr(PULL)]); reads(true); assert.deepEqual(mac.store.runs()[0].links, undefined);
    collect(mac.store); assert.deepEqual(mac.store.runs()[0].links, [pr(PULL)]); await settled(mac, web); assert.deepEqual(linksOf(web, task.id), texts ? [PULL] : []);
    const turns = async () => { const numbers = []; for (let turn = 0; turn < 5; turn += 1) { reads(); await sends(); collect(mac.store); await settled(mac, web); numbers.push(await number(hub)); } return numbers; };
    const numbers = await turns(); assert.deepEqual(numbers, Array(5).fill(numbers[0]), `${texts} ${heard}`); assert.deepEqual(mac.store.runs()[0].links, [pr(PULL)]);
    // Another link is news, and so is one that goes and comes back.
    for (const links of [[pr(PULL), pr(`${PULL}8`)], undefined, [pr(PULL)]]) { linkIn(mac, task.id, links); await settled(mac, web); if (texts) assert.deepEqual(linksOf(web, task.id), (links ?? []).map(({ address }) => address)); const later = await turns(); assert.deepEqual(later, Array(5).fill(later[0])); }
  }
});

test("a task kept before there were links goes nowhere again because of the upgrade", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), task = mac.run("Login", "No"); let open = start(mac.root, { title: "Open", type: "feature" }); mac.say(open, "dev", "approve"); open = move(mac.root, open);
  // Kept by a version that knew less of an answer.
  const file = mac.file(task.id), body = JSON.parse(readFileSync(file, "utf8")); body.answers = [{ step: "build", words: "Go", go: "on", at: body.history[0].at }]; const at = statSync(file).mtime; writeFileSync(file, JSON.stringify(body)); utimesSync(file, at, at); collect(mac.store);
  body.answers[0].heard = true; writeFileSync(file, JSON.stringify(body)); utimesSync(file, at, at); await mac.sync.now();
  const db = new Database(join(mac.home, "toscanini.db")); db.exec("DELETE FROM notes WHERE name LIKE 'links:%'"); db.close();
  const before = await number(hub), words = JSON.stringify(mac.store.runs()); assert.equal(collect(mac.store), false); await settled(mac); assert.deepEqual([await number(hub), JSON.stringify(mac.store.runs())], [before, words]);
  for (const { id } of [task, open]) assert.deepEqual(linksOf(mac, id), []);
});

test("a history key sends no link, and the folder added on a computer brings it", async () => {
  const site = await online(), { root, task, home } = machine(site.url, await site.key("Shop"), { env: { CLAUDE_CODE_SESSION_ID: "cloud-1" } }); const { heard, answer } = listening(() => "later"); site.trouble = answer;
  await task("start", "Login", "--type", "feature");
  const said = await task("link", CHAT, "--conversation"); assert.match(said, /^Linked to "Login": Conversation\.[^\n]*\nNote: a history key sends no links\. This one stays in the record of the task here, and arrives when the task is added on a computer\.\n$/);
  await task("next"); await task("done", "dev", "approve", "Done", "--run", "d1"); await task("next"); await task("done", "reviewer", "approve", "Fine", "--run", "r1"); await task("next"); await task("link", PULL); await task("next");
  assert.equal(heard.at(-1).runs[0].status, "finished"); site.trouble = null; await task("next"); assert.doesNotMatch(JSON.stringify(heard), /links|github|claude\.ai/); assert.doesNotMatch(JSON.stringify(await site.drive.after("accounts/me/things", 0)), /links|github|claude\.ai/);
  await site.sync.now(); const [{ id }] = site.store.projects().items, [there] = allTasks(site.store).tasks; assert.deepEqual(oneTask(site.store, id, there.id).links, []);
  for (const run of recordsIn(join(root, ".toscanini/runtime/tasks"), id).runs) site.store.keepRun(run); assert.deepEqual(oneTask(site.store, id, there.id).links.map(({ address }) => address), [CHAT, PULL]); assert.ok(home);
});

test("without a connection the link stays, and goes with the next sync", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), web = place(hub, { passing: true }), task = mac.run("Login", "No"); writeFileSync(join(mac.home, "account.json"), JSON.stringify({ url: "http://127.0.0.1:9", secret: "s", account: "me", email: "me@example.com" }));
  // The same login, when the account can be reached.
  mac.sync = mac.store.sync({ connect: () => ({ account: "http://127.0.0.1:9 me", login: fingerprint("s"), exchange: (since, changes) => hub.exchange("me", since, changes) }) }); mac.sync.texts(true); collect(mac.store); await settled(mac, web);
  const cli = fileURLToPath(new URL("../scripts/toscanini.mjs", import.meta.url)), done = spawnSync(process.execPath, [cli, "task", "link", PULL, "--task", task.id], { cwd: mac.root, encoding: "utf8", env: { ...process.env, TOSCANINI_HOME: mac.home, CLAUDE_CODE_SESSION_ID: "", CODEX_THREAD_ID: "" } });
  assert.deepEqual([done.status, done.stdout, done.stderr], [0, 'Linked to "Login": Pull request 47. The person opens it in Studio, in History.\n', ""]); assert.deepEqual(mac.store.runs()[0].links, [pr(PULL)]);
  assert.deepEqual(linksOf(web, task.id), []); await settled(mac, web); assert.deepEqual(linksOf(web, task.id), [PULL]);
});

test("a task that goes on says its step, who is in it, where it runs and when it was last heard of", () => {
  const mac = computer(createHub(memoryDrive()), { texts: false }), began = Date.now(), ago = (minutes) => new Date(began - minutes * 60_000); let task = start(mac.root, { title: "Open", type: "feature" });
  /** Moves the whole task to the past, with its last change so many minutes ago. */
  const back = (minutes) => { const file = mac.file(task.id), body = JSON.parse(readFileSync(file, "utf8")), by = statSync(file).mtimeMs - ago(minutes).getTime(); writeFileSync(file, readFileSync(file, "utf8").replace(/"(\d{4}-\d\d-\d\dT[\d:.]+Z)"/g, (_, at) => `"${new Date(Date.parse(at) - by).toISOString()}"`)); utimesSync(file, ago(minutes), ago(minutes)); return body; };
  // The file says when, so a slow computer changes nothing. What happens now is between the start of the test and this moment.
  const near = (value, minutes) => assert.ok(Date.parse(value) >= ago(minutes).getTime() - 100 && Date.parse(value) <= (minutes ? ago(minutes).getTime() : Date.now()) + 100, `${value} is not ${minutes} minutes ago`);
  back(4); const [{ news, ...first }] = nowIn(mac); assert.deepEqual(first, { step: "Build", number: 1, of: 2, who: ["The dev"], place: "here" }); near(news, 4);
  // As time goes by, with the file as it was: here, in the page of the task, and in what is kept.
  back(35); near(nowIn(mac)[0].news, 35); near(oneTask(mac.store, mac.project.id, task.id).now.news, 35); collect(mac.store);
  const kept = mac.store.runs()[0]; near(new Date(Date.parse(kept.started) + kept.visits.reduce((sum, { worked, waited }) => sum + worked + waited, 0)).toISOString(), 35);
  task = readTask(mac.root, task.id); mac.say(task, "dev", "approve"); task = move(mac.root, task); assert.deepEqual([nowIn(mac)[0].step, nowIn(mac)[0].number, nowIn(mac)[0].who], ["Review", 2, ["The reviewer"]]); near(nowIn(mac)[0].news, 0);
  mac.say(task, "reviewer", "approve"); assert.deepEqual(nowIn(mac)[0].who, [], "nobody without a verdict"); move(mac.root, task); assert.deepEqual([nowIn(mac), "now" in oneTask(mac.store, mac.project.id, task.id)], [[undefined], false], "a task that is over runs nowhere");
  const stopped = start(mac.root, { title: "Stopped", type: "feature" }); assert.equal(nowIn(mac)[0].place, "here"); cancel(mac.root, stopped, "No"); assert.deepEqual(nowIn(mac), [undefined, undefined]);
  const again = start(mac.root, { title: "Rejected", type: "feature" }); mac.say(again, "dev", "reject"); assert.deepEqual(nowIn(mac).find((now) => now).who, [], "who rejected gave a verdict too");
});

test("a question in the middle of a step says that the task waits for the person, here and in the account, and its words go nowhere", async () => {
  const drive = memoryDrive(), hub = createHub(drive), mac = computer(hub), other = place(hub), web = place(hub, { passing: true }); let task = start(mac.root, { title: "Open", type: "feature" });
  const shown = (at) => { const [head] = allTasks(at.store).tasks, page = oneTask(at.store, mac.project.id, head.id), last = page.visits.at(-1); return [head.status, head.marks.at(-1), page.status, page.marks.at(-1), last.state, last.question, last.waited, head.now.step, head.now.who, page.now.who]; };
  const waits = ["waiting", "waiting", "waiting", "waiting", "waiting", undefined, 0, "Build", ["The dev"], ["The dev"]], works = ["open", "open", "open", "open", "open", undefined, 0, "Build", ["The dev"], ["The dev"]];
  const everywhere = async (wanted) => { collect(mac.store); await settled(mac, other, web); for (const at of [mac, other, web]) assert.deepEqual(shown(at), wanted); };
  // Both ways it goes at once, and not with the minute of a task that only took longer.
  await everywhere(works); ask(mac.root, task, "Is Maria a customer?"); await everywhere(waits);
  // An earlier version says "rejected it" of a step that waits. So it gets the step as open, in a task that waits.
  const [sent] = (await drive.after("accounts/me/things", 0)).filter(({ kind }) => kind === "run").map(({ body }) => JSON.parse(body));
  assert.deepEqual([sent.status, sent.visits.at(-1).state, "question" in sent.visits.at(-1)], ["waiting", "open", false]); assert.deepEqual(cleanRun(sent), sent);
  assert.doesNotMatch(await stored(drive), PRIVATE, "not even with the yes"); assert.doesNotMatch(JSON.stringify(oneTask(mac.store, mac.project.id, task.id)), PRIVATE);
  mac.sync.texts(false); await everywhere(waits); mac.sync.texts(true); await everywhere(waits);
  forgetFolder(mac); assert.deepEqual(shown(mac), waits, "also without its record");

  // It goes on, asks again after a verdict, and is stopped with the question there.
  const next = computer(createHub(memoryDrive())); task = start(next.root, { title: "Two", type: "feature" }); const of = () => { const page = oneTask(next.store, next.project.id, task.id); return [page.status, page.visits.map(({ state }) => state), page.now?.who]; };
  ask(next.root, task, "Blue?"); assert.deepEqual(of(), ["waiting", ["waiting"], ["The dev"]]);
  next.say(task, "dev", "approve"); assert.deepEqual(of(), ["waiting", ["waiting"], []]);
  task = move(next.root, task); assert.deepEqual(of(), ["open", ["passed", "open"], ["The reviewer"]]);
  ask(next.root, task, "Red?"); assert.deepEqual(of(), ["waiting", ["passed", "waiting"], ["The reviewer"]]);
  cancel(next.root, task, "No"); assert.deepEqual(of(), ["cancelled", ["passed", "cancelled"], undefined]); assert.deepEqual(allTasks(next.store).tasks[0].marks, ["passed", "cancelled"]);
});

test("what runs now names who really works: not who the question is about, and the main agent where it does the work", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub);
  const who = (at) => allTasks(at.store).tasks[0].now.who, last = (at) => { const { visits } = oneTask(at.store, mac.project.id, allTasks(at.store).tasks[0].id), { state, asking, agents } = visits.at(-1); return [state, asking, agents.map(({ why }) => why)]; };
  const both = async (wanted, page) => { collect(mac.store); await settled(mac, other); for (const at of [mac, other]) { assert.deepEqual(who(at), wanted); assert.deepEqual(last(at), page); assert.equal(oneTask(at.store, mac.project.id, allTasks(at.store).tasks[0].id).now.who.join(), wanted.join()); } };
  let task = start(mac.root, { title: "Open", type: "feature" });
  leaveOut(mac.root, task, "dev", "cannot start"); await both([], ["waiting", undefined, ["asked to go on without it: cannot start"]]); assert.deepEqual([mac, other].map((at) => allTasks(at.store).tasks[0].now.about), ["The dev", "The dev"]);
  task = answer(mac.root, task, "Do it", { go: "on" }); await both(["the main agent in place of The dev"], ["open", undefined, ["the main agent does its work, as the main agent says that the person decided"]]);
  // A question of the main agent itself is another one than whether to go on without an agent.
  ask(mac.root, task, "Blue?"); await both(["the main agent in place of The dev"], ["waiting", true, ["the main agent does its work, as the main agent says that the person decided"]]);
  assert.ok(mac.store.runs().every(({ visits }) => visits.every((visit) => !("asking" in visit))), "it is told to the page, and not kept");
  // The agent itself runs after all.
  task.running = { a: { agent: "dev", at: 1 } }; task = move(mac.root, task); assert.deepEqual([who(mac), last(mac)[2]], [["The dev"], ["always"]]); task.running = {};
  declare(mac.root, task, "dev", "approve", "Wrote it", {}); task = move(mac.root, task); await both(["The reviewer"], ["open", undefined, ["always"]]);
  leaveOut(mac.root, task, "reviewer", "cannot start"); task = answer(mac.root, task, "No", { go: "again" }); await both(["The reviewer"], ["open", undefined, ["always"]]);
  const numbers = JSON.stringify(bare("run", mac.store.runs()[0])); assert.doesNotMatch(numbers, /main agent|person|asking/);
  // Who works while the person decides about another one is not who the question is about.
  const quiet = computer(createHub(memoryDrive())), { project, id } = askedAs(quiet, (task, at) => { Object.assign(task, { status: "waiting", answers: [], question: { step: "review", leave: "hunter", why: "x", findings: [], at: at(31) }, joined: ["reviewer", "hunter"] }); task.running = { a: { agent: "reviewer", at: 1 } }; });
  assert.deepEqual([oneTask(quiet.store, project, id).now.who, oneTask(quiet.store, project, id).now.about], [[], "The hunter"], "nobody is named beside the one in question");
  // A yes that the hooks heard is told as one of the person. Once the task is stopped, nobody does the work anymore, also when the agent was running.
  let sure = start(mac.root, { title: "Heard", type: "feature" }); leaveOut(mac.root, sure, "dev", "cannot start"); hear(mac.root, sure, ["Do it"]); sure = answer(mac.root, sure, "Do it", { go: "on" });
  const heard = () => { const { visits, now } = oneTask(mac.store, mac.project.id, sure.id), { state, agents } = visits.at(-1); return [state, agents.map(({ verdict, why }) => [verdict, why]), now?.who]; };
  assert.deepEqual(heard(), ["open", [["", "the main agent does its work, as the person decided"]], ["the main agent in place of The dev"]]);
  sure.running = { a: { agent: "dev", at: 1 } }; cancel(mac.root, sure, "No"); assert.deepEqual(heard(), ["cancelled", [["", "always"]], undefined]);
  // Who stops it at the question about an agent leaves the question in the record, and the person is asked nothing anymore.
  sure = start(mac.root, { title: "Stopped", type: "feature" }); leaveOut(mac.root, sure, "dev", "cannot start"); cancel(mac.root, sure, "No"); assert.equal(sure.question.leave, "dev"); assert.deepEqual(heard(), ["cancelled", [["", "always"]], undefined]);
});

test("what a task waits for reaches the other computers at once, also when it was waiting for something else a moment before", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub), path = join(mac.root, ".toscanini", "flow.json"), saved = JSON.parse(readFileSync(path, "utf8")); saved.flow.steps[1].approval = true; writeFileSync(path, JSON.stringify(saved));
  const asks = async () => { collect(mac.store); await settled(mac, other); const { visits } = oneTask(other.store, mac.project.id, allTasks(other.store).tasks[0].id), { state, asking, question } = visits.at(-1); return [state, asking, question]; };
  let task = start(mac.root, { title: "Open", type: "feature" }); ask(mac.root, task, "What now?"); assert.deepEqual(await asks(), ["waiting", true, undefined]);
  leaveOut(mac.root, task, "dev", "cannot start"); assert.deepEqual(await asks(), ["waiting", undefined, undefined]);
  task = answer(mac.root, task, "No", { go: "again" }); mac.say(task, "dev", "approve"); task = move(mac.root, task);
  leaveOut(mac.root, task, "reviewer", "cannot start"); assert.deepEqual(await asks(), ["waiting", undefined, undefined]);
  task = answer(mac.root, task, "Go on", { go: "on" }); assert.deepEqual([task.status, await asks()], ["waiting", ["waiting", undefined, "approval"]]);
  // The same question, which only takes longer, goes once a minute as before.
  const before = await number(hub), file = mac.file(task.id); utimesSync(file, new Date(), new Date(Date.now() + 5000)); assert.equal(collect(mac.store), false); await settled(mac); assert.equal(await number(hub), before);
});

test("the OK of the next step, and a check that fails after the person accepted a rejection, reach the other computers at once", async () => {
  /** Two computers, and what the other one says that the task waits for. */
  const pair = (flow) => { const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub); writeFileSync(join(mac.root, ".toscanini", "flow.json"), JSON.stringify({ schemaVersion: 1, flow: cleanFlow(flow), areas: [], types: null })); return { mac, asks: async () => { collect(mac.store); await settled(mac, other); const { visits } = oneTask(other.store, mac.project.id, allTasks(other.store).tasks[0].id), { step, state, question, checked } = visits.at(-1); return [step, state, question, checked]; } }; };
  const steps = pair({ ...FLOW, steps: FLOW.steps.map((step) => ({ ...step, approval: true })) }); let task = start(steps.mac.root, { title: "Steps", type: "feature" });
  steps.mac.say(task, "dev", "approve"); task = move(steps.mac.root, task); assert.deepEqual(await steps.asks(), ["build", "waiting", "approval", undefined]);
  task = answer(steps.mac.root, task, "Fine", { go: "on" }); steps.mac.say(task, "reviewer", "approve"); task = move(steps.mac.root, task); assert.deepEqual(await steps.asks(), ["review", "waiting", "approval", undefined]);

  // No step before it changes code, so a check that fails waits for the person too.
  const { mac, asks } = pair({ ...FLOW, steps: [{ ...FLOW.steps[1], after: { check: "node -e 'process.exit(fs.existsSync(`broken`) ? 1 : 0)'" }, agents: [agent("reviewer", { onReject: "ask" })] }] }), old = process.env.TOSCANINI_HOME;
  const go = () => { for (let n = 0; n < 400 && task.needs === "checks" && task.status === "open"; n += 1) { spawnSync("sleep", ["0.05"]); task = move(mac.root, readTask(mac.root, task.id)); } };
  try {
    // The person let it run in a task before this one, where it passed.
    process.env.TOSCANINI_HOME = mac.home; task = start(mac.root, { title: "First", type: "feature" }); mac.say(task, "reviewer", "approve"); task = move(mac.root, task);
    assert.ok(task.question.allow); task = answer(mac.root, task, "Run it", { go: "on" }); go(); assert.equal(task.status, "finished"); forgetFolder(mac); task = start(mac.root, { title: "Check", type: "feature" });
    writeFileSync(join(mac.root, "broken"), ""); mac.say(task, "reviewer", "reject", "No"); task = move(mac.root, task); assert.deepEqual(await asks(), ["review", "waiting", "rejected", undefined]);
    task = answer(mac.root, task, "Go on", { go: "on" }); go(); assert.equal(task.question?.check, "end"); assert.deepEqual(await asks(), ["review", "waiting", "rejected", true]);
  } finally { if (old === undefined) delete process.env.TOSCANINI_HOME; else process.env.TOSCANINI_HOME = old; }
});

test("a question reaches the other computers also when the version before on the same computer read the record first", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub), task = start(mac.root, { title: "Open", type: "feature" }), db = new Database(join(mac.home, "toscanini.db")); closing.push(() => db.close());
  collect(mac.store); await settled(mac, other); ask(mac.root, task, "Blue?");
  // It takes the task as open, and leaves only the first of the two notes.
  assert.equal(db.prepare("UPDATE notes SET value = ? WHERE name = ?").run(String(statSync(mac.file(task.id)).mtimeMs), `words:${mac.project.id}:${task.id}`).changes, 1);
  const status = () => allTasks(other.store).tasks.map(({ status }) => status);
  assert.equal(collect(mac.store), true); await settled(mac, other); assert.deepEqual(status(), ["waiting"]);
  const before = await number(hub); assert.equal(collect(mac.store), false); await settled(mac, other); assert.equal(await number(hub), before);
});

test("where a task runs is told as here, elsewhere, in the cloud or not known", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub, { texts: false }), web = place(hub, { passing: true }), task = start(mac.root, { title: "Open", type: "feature" }); collect(mac.store); await settled(mac, other, web);
  const where = (at) => nowIn(at).map((now) => now?.place).sort();
  assert.deepEqual([where(mac), where(other), where(web)], [["here"], ["elsewhere"], ["elsewhere"]]);
  mac.sync.texts(false); await settled(mac, other, web); assert.deepEqual([where(other), where(web)], [["elsewhere"], ["elsewhere"]], "the same without texts"); assert.equal(oneTask(web.store, mac.project.id, task.id).now.step, "Build"); assert.equal(oneTask(web.store, mac.project.id, task.id).now.place, "elsewhere", "its page says it too");
  // As a key names what it adds.
  const [run] = mac.store.runs(), at = (n) => new Date(Date.UTC(2020, 0, 1) + n * 3_600_000).toISOString(), id = (n) => `202701${String(n).padStart(4, "0").slice(0, 2)}-1000${String(n % 100).padStart(2, "0")}-r-abcd`;
  await hub.exchange("me", 0, [{ kind: "run", id: "run-0123456789ab", base: 0, body: JSON.stringify(bare("run", { ...run, task: id(1) })) }]); await settled(mac, other, web);
  assert.deepEqual([where(mac), where(other), where(web)], [["cloud", "here"], ["cloud", "elsewhere"], ["cloud", "elsewhere"]]);
  // A computer gave the place of an old one to a task of its own, and says so in what it sends with its texts.
  const [{ seq }] = (await hub.exchange("me", 0, [])).things.filter(({ id }) => id === "run-0123456789ab"), sent = (body) => hub.exchange("me", 0, [{ kind: "run", id: "run-ba9876543210", base: 0, body: JSON.stringify(body) }]); assert.ok(seq);
  await sent({ ...run, task: id(2), title: "Far", texts: markFor("me"), from: "c-other" }); await settled(other, web); for (const one of [other, web]) assert.equal(allTasks(one.store).tasks.find(({ id: task }) => task === id(2)).now.place, "elsewhere");
  // With all the places taken, a computer may have given this one to a task of its own.
  for (let n = 0; n < 117; n += 1) other.store.keepRun({ ...run, task: `old-${n}`, status: "finished", started: at(n), finished: at(n) }); await settled(other, mac, web);
  for (const one of [mac, other, web]) assert.equal(allTasks(one.store).tasks.find(({ id: task }) => task === id(1)).now.place, "unknown");
  // Its words are from here and its folder is gone: nobody knows if it goes on.
  forgetFolder(mac); assert.equal(allTasks(mac.store).tasks.find(({ title }) => title === "Open").now.place, "");
});

test("a time out of any calendar, from another place, does not hide the other tasks", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub); start(mac.root, { title: "Open", type: "feature" }); collect(mac.store); const [run] = mac.store.runs();
  mac.store.keepRun({ ...run, task: "t-1", title: "Odd", visits: run.visits.map((visit) => ({ ...visit, worked: 1e300 })) }); await settled(mac, other); assert.deepEqual(titles(other).sort(), ["Odd", "Open"]);
  // A stop for the person where nobody works has its mark from the first moment.
  mac.store.keepRun({ ...run, task: "t-2", status: "waiting", visits: [{ ...run.visits[0], state: "waiting", question: "approval", worked: 0, waited: 0, agents: [] }] }); assert.deepEqual(allTasks(mac.store).tasks.find(({ id }) => id === "t-2").marks, ["waiting"]);
});

/** A backup of a computer: its Studio, and the folder of the project when it is in it too. `back` gives the computer as it was. */
function backup(hub, mac, withFolder) {
  const home = temporary("backup"), tasks = join(mac.root, ".toscanini/runtime/tasks"), kept = temporary("tasks"), db = new Database(join(mac.home, "toscanini.db"));
  db.exec(`VACUUM INTO '${join(home, "toscanini.db")}'`); db.close(); cpSync(tasks, kept, { recursive: true, preserveTimestamps: true });
  return () => {
    rmSync(tasks, { recursive: true }); if (withFolder) cpSync(kept, tasks, { recursive: true, preserveTimestamps: true });
    const store = openStore(home), sync = store.sync({ connect: () => ({ account: "me", exchange: (since, changes) => hub.exchange("me", since, changes) }) }); closing.push(() => store.close());
    return { ...mac, home, store, sync };
  };
}
test("a computer that comes back from a backup takes from the account the link given after it, and keeps it", async () => {
  for (const withFolder of [true, false]) for (const first of [undefined, [pr("https://x.y/1")]]) {
    const hub = createHub(memoryDrive()), mac = computer(hub), web = place(hub, { passing: true }), task = mac.run("Login", "No"), all = [...(first ?? []).map(({ address }) => address), PULL], what = `${withFolder} ${all}`;
    if (first) linkIn(mac, task.id, first); collect(mac.store); await settled(mac, web); const back = backup(hub, mac, withFolder);
    linkIn(mac, task.id, [...first ?? [], pr(PULL)]); await settled(mac, web); assert.deepEqual(linksOf(web, task.id), all, what);
    const old = back(); collect(old.store); await settled(old, web); collect(old.store); await settled(old, web);
    for (const at of [old, web]) assert.deepEqual(linksOf(at, task.id), all, what);
    const before = await number(hub); collect(old.store); await settled(old, web); assert.equal(await number(hub), before, what);
    if (!withFolder) continue;
    // The record does not have that link, and what comes next in it takes nothing out. Given again and taken out, it goes.
    linkIn(old, task.id, [...first ?? [], pr("https://x.y/2")]); await settled(old, web); for (const at of [old, web]) assert.deepEqual(linksOf(at, task.id).sort(), [...all, "https://x.y/2"].sort(), what);
    linkIn(old, task.id, first); await settled(old, web); for (const at of [old, web]) assert.deepEqual(linksOf(at, task.id).sort(), [...all].sort(), what);
    linkIn(old, task.id, [...first ?? [], pr(PULL)]); linkIn(old, task.id, undefined); await settled(old, web); for (const at of [old, web]) assert.deepEqual(linksOf(at, task.id), [], what);
  }
});

test("a link taken out on a computer does not come back from the copy of it that took it from the account", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), web = place(hub, { passing: true }), task = mac.run("Login", "No"); collect(mac.store); await settled(mac, web); const back = backup(hub, mac, true);
  linkIn(mac, task.id, [pr(PULL)]); await settled(mac, web); const copy = back(); await settled(copy, web); assert.deepEqual(linksOf(copy, task.id), [PULL]);
  linkIn(mac, task.id, undefined, new Date(statSync(mac.file(task.id)).mtimeMs + 5000)); await settled(mac, copy, web); assert.deepEqual(linksOf(web, task.id), []);
  const before = await number(hub); await settled(copy, mac, web); assert.equal(await number(hub), before);
});

test("a link taken out stays out, and one given again goes, also when the answer of the account is lost", async () => {
  const drive = memoryDrive(), real = createHub(drive); let lose = false;
  const hub = { ...real, exchange: async (account, since, changes, ...more) => { const answer = await real.exchange(account, since, changes, ...more); if (lose && changes.length) { lose = false; throw new Error("lost"); } return answer; } };
  const mac = computer(hub), web = place(real, { passing: true }), task = mac.run("Login", "No"), lost = async () => { lose = true; await assert.rejects(mac.sync.now(), /lost/); };
  const shown = async (wanted, what) => { await settled(mac, web); for (const at of [mac, web]) assert.deepEqual(linksOf(at, task.id), wanted, what); };
  collect(mac.store); await shown([]);
  linkIn(mac, task.id, [pr(PULL)]); await shown([PULL]);
  linkIn(mac, task.id, undefined); await lost(); linkIn(mac, task.id, [pr(PULL)]); await shown([PULL], "taken out, and given again");
  linkIn(mac, task.id, undefined); await shown([]);
  linkIn(mac, task.id, [pr(PULL)]); await lost(); linkIn(mac, task.id, undefined); await shown([], "given, and taken out again"); assert.doesNotMatch(await stored(drive), /links/);
  // Taken out without a connection, when this computer has to hear all of the account again.
  linkIn(mac, task.id, [pr(PULL)]); await shown([PULL]); linkIn(mac, task.id, undefined); forgetFolder(mac);
  const db = new Database(join(mac.home, "toscanini.db")); db.exec("DELETE FROM run_marks; UPDATE notes SET value = '' WHERE name = 'heard'"); db.close(); await shown([], "taken out offline"); assert.doesNotMatch(await stored(drive), /links/);
});

test("an earlier version on another computer sees the task, and the account does not go on changing because of its links", async () => {
  for (const own of [false, true]) {
    const real = createHub(memoryDrive()), hub = { ...real, exchange: (account, since, changes, ...more) => real.exchange(account, since, changes.map((change) => (change.kind === "run" && change.body ? { ...change, body: unlinked(change.body) } : change)), ...more) };
    const mac = computer(real), earlier = place(hub), web = place(real, { passing: true }), task = mac.run("Login", "No"); collect(mac.store); await settled(mac, earlier, web);
    const [run] = mac.store.runs(); if (own) earlier.store.keepRun(run);
    linkIn(mac, task.id, [pr(PULL)]); await settled(mac, earlier, web); const quiet = async () => { const before = await number(real); for (let turn = 0; turn < 3; turn += 1) { collect(mac.store); await settled(mac, earlier, web); } assert.equal(await number(real), before, String(own)); };
    await quiet(); assert.deepEqual([titles(earlier), linksOf(web, task.id), linksOf(mac, task.id)], [["Login"], [PULL], [PULL]]);
    if (!own) continue;
    // It tells more of the same task, in its own way. The computer with the task still has the link.
    earlier.store.keepRun({ ...run, visits: [...run.visits, run.visits.at(-1)] }); await settled(earlier, mac, web); await quiet();
    for (const at of [mac, web]) assert.equal(at.store.runs()[0].visits.length, run.visits.length + 1); assert.deepEqual(linksOf(mac, task.id), [PULL]);
  }
});

test("a link is no news of a task: one that stopped days ago does not look like it runs", () => {
  const mac = computer(createHub(memoryDrive())), task = start(mac.root, { title: "Old", type: "feature" }), file = mac.file(task.id), DAY = 86_400_000, then = new Date(Date.now() - 3 * DAY);
  writeFileSync(file, readFileSync(file, "utf8").replaceAll(task.started, then.toISOString())); utimesSync(file, then, then); assert.equal(collect(mac.store), true);
  const news = () => [nowIn(mac)[0].news, oneTask(mac.store, mac.project.id, task.id).now.news].map((at) => Math.round((Date.now() - Date.parse(at)) / DAY));
  assert.deepEqual(news(), [3, 3]);
  link(mac.root, readTask(mac.root, task.id), PULL); assert.equal(collect(mac.store), true); assert.deepEqual([news(), linksOf(mac, task.id)], [[3, 3], [PULL]]);
  link(mac.root, readTask(mac.root, task.id), PULL, { remove: true }); assert.equal(collect(mac.store), true); assert.deepEqual([news(), linksOf(mac, task.id)], [[3, 3], []]);
  forgetFolder(mac); const [run] = mac.store.runs(); assert.ok(run.visits.reduce((sum, { worked, waited }) => sum + worked + waited, 0) < DAY, "nor in what is kept and sent");
  // What the task does itself still is.
  const other = start(mac.root, { title: "New", type: "feature" }), from = mac.file(other.id); utimesSync(from, then, then); mac.say(readTask(mac.root, other.id), "dev", "approve"); assert.equal(Math.round((Date.now() - Date.parse(nowIn(mac)[0].news)) / DAY), 0);
});

test("a secret used as the name of something in an address is taken out of it", () => {
  assert.equal(plainLink("https://x.y/1?ghp_abcdefghijklmnop1234"), "https://x.y/1");
  assert.equal(plainLink("https://x.y/1?view=2&ghp_abcdefghijklmnop1234=on&tab=a#c1"), "https://x.y/1?view=2&tab=a#c1");
  assert.equal(plainLink("https://x.y/1?token=abc123456&view=2"), "https://x.y/1?token=secret&view=2"); assert.equal(plainLink("https://x.y/1?token"), "https://x.y/1?token");
});

test("an address that cannot be read is left out of a task from the account, which opens the same", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub), web = place(hub, { passing: true }), task = mac.run("Login", "No"); collect(mac.store); await mac.sync.now();
  const [{ id, seq, body }] = (await hub.exchange("me", 0, [])).things.filter(({ kind }) => kind === "run"), text = JSON.stringify({ ...JSON.parse(body), links: [pr("https://[[["), pr(PULL)] });
  assert.equal(faultIn("run", text), ""); await hub.exchange("me", seq, [{ kind: "run", id, base: seq, body: text }]);
  await settled(other, web); for (const at of [other, web]) assert.deepEqual(linksOf(at, task.id, mac.project.id), [PULL]);
  assert.deepEqual(goodLinks([pr("https://[[["), pr(PULL)]), [pr(PULL)]);
});

test("the links of a task are few, clean, each once, and the ones known here count before the ones that came", () => {
  assert.deepEqual(goodLinks([pr(PULL), pr(`${PULL}/`), pr(`${PULL}/#c1`), pr(`${PULL}#c1`), pr(`${PULL}/files`)]), [pr(PULL), pr(`${PULL}/#c1`), pr(`${PULL}/files`)]);
  // Too long to look at, though what is left of it would be short.
  assert.deepEqual(goodLinks([pr(`https://me:${"a".repeat(2000)}@x.y/1`), pr(`https://me:${"a".repeat(1900)}@x.y/2`)]), [pr("https://x.y/2")]);
  const mac = computer(createHub(memoryDrive())); mac.run("Login", "No"); collect(mac.store); const [run] = mac.store.runs(), one = [pr("https://x.y/1")], two = [pr("https://x.y/2")];
  assert.deepEqual(filtered("run", { ...run, links: [pr("https://me:pass@x.y/1?token=abc123456"), pr("http://x.y/2")] }).links, [pr("https://x.y/1?token=secret")]); assert.ok(!("links" in filtered("run", run)));
  assert.deepEqual([withWords("run", { ...run, links: one }, { ...run, links: two }).links, withWords("run", { ...run, links: one }, run).links, withWords("run", run, run).links], [two, one, undefined]);
});

test("whoever is asked about the texts is told of the links too", () => {
  assert.match(WHAT_GOES, /Titles, links and what you and the agents wrote stay on this computer\./);
  const cli = fileURLToPath(new URL("../scripts/toscanini.mjs", import.meta.url)), { stdout } = spawnSync(process.execPath, [cli, "history", "--help"], { encoding: "utf8", env: { ...process.env, TOSCANINI_HOME: temporary("home") } });
  assert.match(stdout, /whether titles, links and what you and the agents wrote go to your account/); assert.match(stdout, /Titles, links and texts stay on this computer until a person turns them on/); assert.match(stdout, /without titles, links or texts/);
});
