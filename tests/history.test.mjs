import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { answer, cancel, move, readTask, record, start } from "../scripts/flow/task.mjs";
import { createStudio } from "../scripts/studio.mjs";
import { cleanFlow } from "../scripts/studio/flow.mjs";
import { agentsOver, allTasks, collect, oneTask, recordsIn } from "../scripts/studio/history.mjs";
import { createHub, memoryDrive } from "../scripts/studio/hub.mjs";
import { bare, cleanMiss, cleanRun, plain, runFrom, withWords } from "../scripts/studio/runs.mjs";
import { sizeOf } from "../scripts/studio/limits.mjs";
import { openStore } from "../scripts/studio/store.mjs";
import { chooseTexts, loginCommand, logout, syncOf } from "../scripts/studio/link.mjs";
import { faultIn, markOf } from "../scripts/studio/sync.mjs";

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
    // Without texts it still says that a check sent it back.
    const gone = bare("run", store.runs()[0]);
    assert.deepEqual([gone.visits[0].checked, gone.title], [true, "Task"]);
    assert.equal(faultIn("run", JSON.stringify(gone)), "");
  } finally { if (old === undefined) delete process.env.TOSCANINI_HOME; else process.env.TOSCANINI_HOME = old; }
});

test("why each agent joined stays with the task, here and in the account, without folders of this computer", () => {
  const mac = computer(createHub(memoryDrive())), task = mac.run("Login", "No"), file = mac.file(task.id), saved = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual(oneTask(mac.store, mac.project.id, task.id).visits.map(({ agents }) => agents[0].why), ["always", "always", "always", "always"]);
  saved.history[1].in[0].why = `for php: ${mac.root}/app/Login.php`; delete saved.history[2].in;
  writeFileSync(file, JSON.stringify(saved));
  const { visits } = runFrom(oneTask(mac.store, mac.project.id, task.id));
  assert.deepEqual(visits.map(({ agents }) => agents[0].why), ["always", "for php: Login.php", undefined, "always"]);
  // A reason is a text too: without the yes it stays here, and here it comes back to its place.
  collect(mac.store);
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
  const { default: Database } = await import("libsql"), db = new Database(join(mac.home, "toscanini.db"));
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
  const { default: Database } = await import("libsql"), db = new Database(join(home, "toscanini.db"));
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
  await choose(true, mac.project); assert.match(asked[0], /name cannot be recognized[^]*titles and texts of Shop too/); assert.deepEqual(said(), [false, [shop], true]);
  assert.match(lines[0], /texts of Shop go to your account from now on.*toscanini history texts off --project "Shop"/);
  const [twin] = mac.store.projects().items.filter(({ name }) => name === "Twice"); await choose(true, twin); assert.match(lines[0], new RegExp(`off --project ${twin.id}$`, "m")); await choose(false, twin);
  assert.match(run("off", "--project", "shop"), /runs here in Shop stay on this computer/); assert.deepEqual(said(), [false, [], true]);
  await choose(true); assert.match(asked[0], /Send titles and texts too/); await choose(true, mac.project); assert.deepEqual([asked, said()[0]], [[], true]); assert.match(lines[0], /all projects already go/);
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
  const { default: Database } = await import("libsql"), db = new Database(join(mac.home, "toscanini.db")); closing.push(() => db.close());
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
  const { default: Database } = await import("libsql"), db = new Database(join(mac.home, "toscanini.db"));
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
    assert.match(asked, /name cannot be recognized[^]*Send titles and texts too\?/); assert.match(said.join("\n"), /verdicts, times, tokens[^]*stay on this computer/);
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
  const { default: Database } = await import("libsql"), db = new Database(join(home, "toscanini.db")), all = { run: store.runs(), miss: store.misses().map(({ id, key, ...body }) => body) };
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
  const { default: Database } = await import("libsql"), db = new Database(join(mac.home, "toscanini.db")); closing.push(() => db.close());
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
