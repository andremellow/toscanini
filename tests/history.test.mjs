import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { answer, move, readTask, record, start } from "../scripts/flow/task.mjs";
import { createStudio } from "../scripts/studio.mjs";
import { cleanFlow } from "../scripts/studio/flow.mjs";
import { agentsOver, allTasks, collect, oneTask, recordsIn } from "../scripts/studio/history.mjs";
import { createHub, memoryDrive } from "../scripts/studio/hub.mjs";
import { cleanMiss, cleanRun, plain, runFrom } from "../scripts/studio/runs.mjs";
import { sizeOf } from "../scripts/studio/limits.mjs";
import { openStore } from "../scripts/studio/store.mjs";
import { faultIn } from "../scripts/studio/sync.mjs";

const temporary = (name) => realpathSync(mkdtempSync(join(tmpdir(), `toscanini-${name}-`)));
const closing = [];
after(() => closing.forEach((close) => close()));
const agent = (id, more = {}) => ({ id, name: `The ${id}`, color: "#112233", face: "plain", about: "", skill: null, skills: {}, when: { technologies: null, globs: null, skips: [] }, onReject: "step:build", edits: false, instructions: "Secret way of working", rules: [], ...more });
const FLOW = cleanFlow({ schemaVersion: 1, name: "Flow", types: [{ id: "feature", name: "Feature" }], steps: [
  { id: "build", name: "Build", agents: [agent("dev", { edits: true })] }, { id: "review", name: "Review", agents: [agent("reviewer")] },
], bench: [] });

/** A computer with one project, whose tasks go through the engine. */
function computer(hub) {
  const home = temporary("home"), root = temporary("project"), store = openStore(home);
  closing.push(() => store.close());
  mkdirSync(join(root, ".toscanini"));
  writeFileSync(join(root, ".toscanini", "flow.json"), JSON.stringify({ schemaVersion: 1, flow: FLOW, areas: [], types: null }));
  const project = store.useProject({ path: root, name: "Shop" }), sync = store.sync({ connect: () => ({ account: "me", exchange: (since, changes) => hub.exchange("me", since, changes) }) });
  const file = (id) => join(root, ".toscanini/runtime/tasks", id, "task.json");
  const say = (task, id, verdict, text = "Fine") => record(root, task, id, { verdict, text, witnessed: true });
  /** Rejected once, then approved. */
  const run = (title, text) => { let task = start(root, { title, type: "feature" }); say(task, "dev", "approve"); task = move(root, task); say(task, "reviewer", "reject", text); task = move(root, task); say(task, "dev", "approve"); task = move(root, task); say(task, "reviewer", "approve"); return move(root, task); };
  return { home, root, store, sync, project, file, say, run };
}
const place = (hub, options = {}) => { const store = openStore(temporary("other"), undefined, options); closing.push(() => store.close()); return { store, sync: store.sync({ connect: () => ({ account: "me", exchange: (since, changes) => hub.exchange("me", since, changes, { whole: options.passing }) }) }) }; };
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

test("the same task changed in two places asks nobody, and one deleted with its project does not come back alone", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), web = place(hub, { passing: true });
  mac.run("Login", "No"); collect(mac.store); await mac.sync.now(); await web.sync.now();
  const other = place(hub); await other.sync.now();
  const run = other.store.runs()[0];
  other.store.keepRun({ ...run, title: "From the other" }); await other.sync.now();
  mac.store.keepRun({ ...run, title: "From here" }); await mac.sync.now();
  assert.deepEqual([mac.store.runs().map(({ title }) => title), mac.store.kept(), mac.sync.status().problem], [["From the other"], [], ""]);
  await web.sync.now();
  // On the web the project goes, with what ran in it, while it changes here.
  web.store.removeProject(mac.project.id); await web.sync.now();
  mac.store.keepRun({ ...mac.store.runs()[0], title: "Later" });
  await mac.sync.now(); await other.sync.now();
  for (const { store } of [mac, other]) assert.deepEqual([store.projects().items.length, store.runs().length], [0, 0]);
  assert.equal(collect(mac.store), false);
});

test("an earlier version on the same computer, as in the Mac app, takes nothing out of the account and hides nothing", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), other = place(hub), { default: Database } = await import("libsql");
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
  ];
  for (const same of ["- the first; done\n- 1440x820, all fine;", "Import contacts from CSV (first version)", "import contacts from CSV (first version)", "for each user: send one mail", "if the list is empty (new account) show help", "for two accounts (A and B) it fails", "Level = high", "The password is required", "Fix password: show an error", "secret: none", "Token: expires after a day", "Authorization: only the owner can see it", "All tests pass: 14 of 14", "The primary key: id", "Password: Show an error", "tokens: 1200", "Return to the list (as before)", "The commit 4b959c9f0e1d2c3b4a5968778695a4b3c2d1e0f9 has it", "Review (second time)", "20261228-141020-the-task-sees-a-wrong-session-an"]) cases.push([same, same]);
  for (const code of ["router.push('/x')", "user.update(admin: true)", "print(secret_value)", "if (a) b();", "$limit = 5;", "this.x = y", "limit = 5", "import os", "from a.b import c", "return a(b)", "}", "a => b", "<div class=\"x\">", "SELECT * FROM users WHERE id = 1", "public function run()", "def run(self):", "x ".repeat(300) + "{"]) cases.push([`Before\n${code}\nAfter`, "Before\n[code left out]\nAfter"]);
  for (const [text, wanted] of cases) assert.equal(plain(text), wanted, text);
  assert.equal(plain("word ".repeat(3000), 100).length, 101 - 1);
  const began = Date.now();
  for (const text of ["(".repeat(200_000), "x(".repeat(100_000), "\n".repeat(200_000), "`".repeat(100_000), "/a".repeat(90_000), " ".repeat(200_000), "a b ".repeat(50_000), "token ".repeat(30_000)]) plain(text);
  assert.ok(Date.now() - began < 3000, `${Date.now() - began} ms`);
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
  const { default: Database } = await import("libsql"), db = new Database(join(mac.home, "toscanini.db")), { value } = db.prepare("SELECT value FROM notes WHERE name = 'heard'").get();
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
  const { default: Database } = await import("libsql"), db = new Database(join(mac.home, "toscanini.db"));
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
  const connect = (home) => writeFileSync(join(home, "account.json"), JSON.stringify({ url: `http://127.0.0.1:${web.address().port}`, secret: "s", account: "me", email: "me@example.com" }));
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
    assert.ok(task.question.allow);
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
  } finally { if (old === undefined) delete process.env.TOSCANINI_HOME; else process.env.TOSCANINI_HOME = old; }
});

test("why each agent joined stays with the task, here and in the account, without folders of this computer", () => {
  const mac = computer(createHub(memoryDrive())), task = mac.run("Login", "No"), file = mac.file(task.id), saved = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual(oneTask(mac.store, mac.project.id, task.id).visits.map(({ agents }) => agents[0].why), ["always", "always", "always", "always"]);
  saved.history[1].in[0].why = `for php: ${mac.root}/app/Login.php`; delete saved.history[2].in;
  writeFileSync(file, JSON.stringify(saved));
  const { visits } = runFrom(oneTask(mac.store, mac.project.id, task.id));
  assert.deepEqual(visits.map(({ agents }) => agents[0].why), ["always", "for php: Login.php", undefined, "always"]);
});
