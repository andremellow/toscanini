import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { hint, learnedIn, learnState, rejectionsOf, show, toKeep } from "../scripts/flow/learn.mjs";
import { move, record, save, start } from "../scripts/flow/task.mjs";
import { createStudio } from "../scripts/studio.mjs";
import { applyChanges, whole } from "../scripts/studio/changes.mjs";
import { cleanFlow } from "../scripts/studio/flow.mjs";
import { allTasks, collect, oneTask, recordsIn } from "../scripts/studio/history.mjs";
import { createHub, memoryDrive } from "../scripts/studio/hub.mjs";
import { bare, refOf, withWords } from "../scripts/studio/runs.mjs";
import { openStore } from "../scripts/studio/store.mjs";

// The tests may run on a machine that has a key of its own.
delete process.env.TOSCANINI_HISTORY_KEY; delete process.env.TOSCANINI_PROJECT;

const cli = fileURLToPath(new URL("../scripts/toscanini.mjs", import.meta.url));
const temporary = (name) => realpathSync(mkdtempSync(join(tmpdir(), `toscanini-${name}-`)));
const closing = [];
after(() => closing.reverse().forEach((close) => close()));
const agent = (id, more = {}) => ({ id, name: `The ${id}`, color: "#112233", face: "cat", about: "Works", skill: null, skills: {}, when: {}, onReject: "step:build", edits: false, instructions: `How ${id} works`, rules: [{ level: "block", text: `Rule of ${id}` }], ...more });
const FLOW = cleanFlow({ schemaVersion: 1, name: "Flow", types: [{ id: "feature", name: "Feature" }], steps: [
  { id: "build", name: "Build", agents: [agent("dev", { edits: true })] }, { id: "review", name: "Review", agents: [agent("reviewer"), agent("style", { onReject: "warn" })] },
], bench: [agent("spare")] });

/** A computer whose project follows a shared flow, with tasks that go through the engine. With `texts`, the person said that titles and texts
    go to the account too. */
function computer(hub = createHub(memoryDrive()), { texts = false } = {}) {
  const home = temporary("home"), root = temporary("project"), store = openStore(home);
  closing.push(() => store.close());
  mkdirSync(join(root, ".toscanini"));
  writeFileSync(join(root, ".toscanini", "flow.json"), JSON.stringify({ schemaVersion: 1, flow: FLOW, areas: [], types: null }));
  const flow = store.createFlow(FLOW), project = store.useProject({ path: root, name: "Shop", flow: flow.id });
  const sync = store.sync({ connect: () => ({ account: "me", exchange: (since, changes) => hub.exchange("me", since, changes) }) });
  if (texts) sync.texts(true);
  const file = (id, at = root) => join(at, ".toscanini/runtime/tasks", id, "task.json");
  const read = (id) => JSON.parse(readFileSync(file(id), "utf8")), write = (task) => writeFileSync(file(task.id), JSON.stringify(task));
  const say = (task, id, verdict, text = "Fine") => record(root, task, id, { verdict, text, witnessed: true });
  const all = (task, verdicts, text) => { for (const id of [...task.joined]) say(task, id, verdicts[id] ?? "approve", text); return move(root, task); };
  /** Rejected once by the reviewer, then approved. */
  const run = (title, text = "The limit is wrong\nVERDICT: REJECT") => { let task = start(root, { title, type: "feature" }); task = all(task, {}); task = all(task, { reviewer: "reject" }, text); task = all(task, {}); return all(task, {}); };
  const env = (session = "") => ({ ...process.env, TOSCANINI_HOME: home, CLAUDE_CODE_SESSION_ID: session, CODEX_THREAD_ID: "" });
  const command = (args, { cwd = root, session } = {}) => { const done = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8", env: env(session) }); return { ...done, text: done.stdout + done.stderr }; };
  const learn = (...args) => command(["task", "learn", ...args]);
  const suggested = () => allTasks(store).suggestions, find = (text) => suggested().find((item) => item.text === text);
  /** One suggestion for an agent, kept in Studio. */
  const propose = (id, text, more = {}) => { const { name, face, color } = agent(id); store.propose({ project: project.id, task: "t-1", agent: id, name, face, color, text, why: "It happened", at: new Date().toISOString(), ...more }); return suggested().find((item) => item.text === text && item.agent === id); };
  const now = (id = project.id) => { const own = store.readProject(id); return applyChanges(own.base, own.changes); };
  const lookAt = (id = project.id) => { const found = now(id), members = store.team().items; return [...found.steps.flatMap((step) => step.agents), ...found.bench].map((one) => { const { member, more, ...all } = whole(one, members); return all; }); };
  return { hub, home, root, store, flow, project, sync, file, read, write, say, all, run, command, learn, suggested, find, propose, now, lookAt };
}
const place = (hub) => { const store = openStore(temporary("other")); closing.push(() => store.close()); return { store, sync: store.sync({ connect: () => ({ account: "me", exchange: (since, changes) => hub.exchange("me", since, changes) }) }) }; };
const agentIn = (flow, id) => [...flow.steps.flatMap((step) => step.agents), ...flow.bench].find((one) => one.id === id);

// ---- the command line

test("the end of a task with a rejection asks to look at it, until something was suggested or nothing repeats", () => {
  const mac = computer(), task = mac.run("Login"), session = "c-1", next = () => mac.command(["task", "next"], { session });
  mkdirSync(join(mac.root, ".toscanini/runtime/sessions"), { recursive: true });
  writeFileSync(join(mac.root, ".toscanini/runtime/sessions/c-1.json"), JSON.stringify({ task: task.id }));
  const wanted = new RegExp(`Before you show the result to the person, run: toscanini task learn --task ${task.id}\\n$`);
  assert.match(next().stdout, wanted); assert.match(next().stdout, wanted);
  const shown = mac.command(["task", "learn"], { session }).stdout;
  assert.match(shown, /## The reviewer \(reviewer\), in Review: the task went back to Build\n\nThe limit is wrong\n/);
  for (const said of [/should have avoided the problem or seen it earlier/, /one or two sentences/, /No code, no command output, no names of people and no data/, /only if the problem can happen again/, /Do not add the lesson anywhere else/, /The person decides in Toscanini Studio, in History/, /Tell the person what you suggested/, /- dev: The dev, in Build/, /--nothing/]) assert.match(shown, said);
  assert.doesNotMatch(shown, /VERDICT/);
  assert.match(mac.learn("dev", "Count by account", "--why", "It counted by computer", "--task", task.id).stdout, /Suggested for The dev/);
  assert.doesNotMatch(next().stdout, /task learn/);
  assert.deepEqual(mac.read(task.id).learned.items, [{ agent: "dev", text: "Count by account", why: "It counted by computer" }]);
  // It is in Studio at once.
  assert.deepEqual(mac.suggested().map(({ agent, name, face, text, why, state, title, task: from, now }) => [agent, name, face, text, why, state, title, from, now]), [["dev", "The dev", "cat", "Count by account", "It counted by computer", "waiting", "Login", task.id, null]]);

  const other = computer(), second = other.run("Second");
  assert.match(hint(other.read(second.id)), /task learn/);
  assert.match(other.learn("--task", second.id, "--nothing", "The words of the request were not clear").stdout, /nothing to learn/);
  assert.equal(hint(other.read(second.id)), "");
  other.learn("--task", second.id, "--nothing", "Said better");
  assert.deepEqual(other.suggested().map(({ state, why, agent }) => [state, why, agent]), [["nothing", "Said better", ""]]);
  // A suggestion after "nothing" takes its place.
  assert.equal(other.learn("dev", "Ask first", "--why", "x", "--task", second.id).status, 0);
  assert.equal(other.read(second.id).learned.nothing, undefined);
});

test("a task without a rejection says nothing, and a warning, an accepted or a stopped one counts", () => {
  const mac = computer(), begin = (title) => mac.all(start(mac.root, { title, type: "feature" }), {});
  const clean = mac.all(begin("Clean"), {});
  assert.deepEqual([clean.status, hint(clean), learnState(clean)], ["finished", "", "none"]);
  assert.match(mac.learn("--task", clean.id).stdout, /No agent rejected anything and no check failed/);

  const warned = mac.all(begin("Warned"), { style: "reject" }, "Long names");
  assert.equal(warned.status, "finished");
  assert.deepEqual(rejectionsOf(warned), [{ agent: "style", step: "Review", text: "Long names", after: "it was only a warning" }]);
  assert.match(hint(warned), /task learn/);
  // What the main agent rejected in place of an agent is not told as a rejection of agents.
  const mine = structuredClone(warned); for (const { results } of mine.history) for (const result of results) if (result.verdict === "reject") result.main = true;
  assert.match(hint(mine), /The main agent rejected work it did itself in this task\./); assert.doesNotMatch(hint(mine), /[Aa]gents rejected/);
  mine.history.at(-1).results.push({ agent: "reviewer", verdict: "reject", text: "No" }); assert.match(hint(mine), /\n\nAgents rejected something in this task\./);

  // Nobody can go back from Build, so the task waits. What the person says can end it, or they stop it there.
  const flow = JSON.parse(readFileSync(join(mac.root, ".toscanini/flow.json"), "utf8")); flow.flow.steps.pop();
  writeFileSync(join(mac.root, ".toscanini/flow.json"), JSON.stringify(flow));
  const waits = (title) => { let task = start(mac.root, { title, type: "feature" }); task = mac.all(task, { dev: "reject" }, "I cannot do it"); assert.equal(task.status, "waiting"); return task; };
  const accepted = waits("Accepted"), answer = mac.command(["task", "answer", "It is fine", "--go-on"]);
  assert.match(answer.stdout, new RegExp(`The task is finished[\\s\\S]*toscanini task learn --task ${accepted.id}`));
  assert.equal(rejectionsOf(mac.read(accepted.id))[0].after, "the person accepted it");
  const stopped = waits("Stopped"), cancelled = mac.command(["task", "cancel", "Not now"]);
  assert.match(cancelled.stdout, new RegExp(`^Cancelled\\.\\n\\nAgents rejected[^\\n]*toscanini task learn --task ${stopped.id}`));
  assert.match(mac.learn("--task", stopped.id).stdout, /The dev \(dev\), in Build: the task stopped to ask the person\n\nI cannot do it/);
});

test("many long rejections are cut, one by one and all together", () => {
  const mac = computer(), task = mac.run("Long");
  task.history = Array.from({ length: 30 }, () => ({ step: "review", at: task.started, back: "build", out: [], results: [{ agent: "reviewer", verdict: "reject", text: "word ".repeat(4000), at: task.started }] }));
  const text = show(task);
  assert.ok(text.length < 15_000, String(text.length));
  assert.equal(text.match(/\[cut\]/g).length, 7);
  assert.match(text, /23 more are not shown here/);
});

/** A task that a failed check sent back, as the coming check step writes it: every agent approved. */
const failedCheck = (mac, title, found, more = {}) => { const task = mac.run(title), back = task.history.find((entry) => entry.back); for (const result of back.results) Object.assign(result, { verdict: "approve", text: "Fine" }); Object.assign(back, { checked: true, found }, more); mac.write(task); return mac.read(task.id); };

test("a check that failed counts as much as an agent that rejected", () => {
  const mac = computer(), said = "`npm test` in api, after Review, ended with 1:\n" + "line ".repeat(1000) + "\n3 of 40 tests failed", task = failedCheck(mac, "Checked", [said, "`npm run lint` ended with 2"]);
  assert.deepEqual(rejectionsOf(task).map(({ agent, step, after }) => [agent, step, after]), [["", "Review", "the task went back to Build"], ["", "Review", "the task went back to Build"]]);
  assert.equal(learnState(task), "ask");
  assert.match(hint(task), /^\n\nA check failed in this task\. Before you show [^\n]*toscanini task learn --task/);
  const { stdout } = mac.learn("--task", task.id);
  assert.match(stdout, /## A check failed, in Review: the task went back to Build\n\n`npm test` in api/);
  assert.match(stdout, /3 of 40 tests failed\n/, "the end of the output says what failed");
  assert.match(stdout, /\[cut\]/); assert.ok(stdout.length < 6000, String(stdout.length));
  assert.match(stdout, /`npm run lint` ended with 2/); assert.match(stdout, /no command output/);

  // The page counts the same, and what is kept or sent has nothing of the output.
  collect(mac.store);
  const detail = oneTask(mac.store, mac.project.id, task.id), rejected = (one) => one.visits.flatMap(({ agents }) => agents).filter(({ verdict }) => verdict === "reject").length;
  assert.deepEqual([detail.learn, detail.failedChecks, rejected(detail)], ["ask", 2, 0]);
  assert.doesNotMatch(JSON.stringify([detail, mac.store.runs(), mac.suggested()]), /npm|tests failed/);
  assert.match(mac.learn("dev", "Run the tests before you hand off", "--why", "`DB_PASSWORD=hunter2secret npm test` failed in /Users/ana/shop/api", "--task", task.id).stdout, /Suggested/);
  assert.doesNotMatch(readFileSync(mac.file(task.id), "utf8").split('"learned"')[1], /hunter2|\/Users/);
  assert.equal(oneTask(mac.store, mac.project.id, task.id).learn, "done");
  assert.equal(hint(mac.read(task.id)), "");

  // An agent that rejected in the same visit is there too, and the count of the page has both.
  const both = failedCheck(mac, "Both", ["`npm test` ended with 1"]); both.history.find(({ back }) => back).results[0].verdict = "reject"; mac.write(both);
  assert.deepEqual(rejectionsOf(both).map(({ agent }) => agent), ["reviewer", ""]);
  assert.match(hint(both), /Agents rejected something and a check failed in this task\./);
  const seen = oneTask(mac.store, mac.project.id, both.id); assert.equal(rejected(seen) + seen.failedChecks, rejectionsOf(both).length);
});

test("checks that were not the fault of the task teach nothing, and an odd entry does not throw", () => {
  const mac = computer(), clean = failedCheck(mac, "Usual", undefined, { back: undefined });
  clean.checks = [{ usual: true, exit: 1 }, { missing: true }, { refused: true }];
  assert.deepEqual([rejectionsOf(clean), learnState(clean), hint(clean)], [[], "none", ""]);
  const at = clean.history.findIndex(({ checked }) => checked), odd = (more) => { const task = structuredClone(clean); Object.assign(task.history[at], more); return rejectionsOf(task).map(({ text, after }) => [text, after]); };
  assert.deepEqual(odd({ found: ["It failed"] }), [["It failed", "the task went on"]]);
  for (const found of [undefined, null, "x", 7, {}, [], [null, 5, " ", {}]]) assert.deepEqual([odd({ found }), odd({ found, back: "build" })], [[], [["", "the task went back to Build"]]]);
  assert.deepEqual(odd({ checked: "yes", found: ["It failed"], back: "build" }), []);
  const many = structuredClone(clean); Object.assign(many.history[at], { back: "build", found: Array(5000).fill("word ".repeat(400)) });
  assert.ok(show(many).length < 15_000);
});

test("a task stopped while it waited because of a check has what that check said", () => {
  const mac = computer(), task = start(mac.root, { title: "Stopped", type: "feature" }), said = "Toscanini ran `npm test` after Build, and it ended with code 1.";
  mac.say(task, "dev", "approve");
  const stopped = (question) => ({ ...mac.read(task.id), status: "cancelled", question: { step: "build", ...question } }), found = (question) => rejectionsOf(stopped(question)).map(({ agent, step, text, after }) => [agent, step, text, after]);
  const findings = [{ agent: "toscanini:check", step: "build", text: said }];
  assert.deepEqual(found({ check: "end", findings }), [["", "Build", said, "the task stopped to ask the person"]]);
  assert.match(hint(stopped({ check: "end", findings })), /A check failed in this task/); assert.match(show(stopped({ check: "end", findings })), /## A check failed, in Build[^\n]*\n\nToscanini ran `npm test`/);
  // Before the step it failed without anybody working in it. A question for a yes to a command, or for an OK, has no failure.
  for (const question of [{ check: "start", findings }, { allow: [{ command: "npm test" }], findings: [] }, { approval: true, findings: [] }, { check: "end" }, { check: "end", findings: [null, 5, { text: " " }] }]) assert.deepEqual([found(question), hint(stopped(question))], [[], ""]);
  // Once it is finished, what it was asked before is over.
  assert.deepEqual(rejectionsOf({ ...stopped({ check: "end", findings }), status: "finished" }), []);
});

test("a task without a title is told by its id", () => {
  const mac = computer(), task = mac.run("Login");
  for (const title of [undefined, null, ""]) {
    const { title: _, ...rest } = mac.read(task.id), bare = title === undefined ? rest : { ...rest, title };
    assert.match(show(bare), new RegExp(`in "${task.id}"`));
    assert.throws(() => show({ ...bare, status: "open" }), new RegExp(`"${task.id}" is not over yet`));
    mac.write({ ...bare, learned: { items: [{ agent: "dev", text: "Ask", why: "x" }] } }); collect(mac.store);
    assert.equal(mac.find("Ask").task, task.id);
  }
  assert.equal(mac.propose("dev", "Of a task that is gone").title, "");
});

test("the task can be an old one, in another working copy, or not the one of this conversation", () => {
  const mac = computer(), { root } = mac, git = (...args) => assert.equal(spawnSync("git", ["-C", root, "-c", "user.name=a", "-c", "user.email=a@example.com", ...args]).status, 0, args.join(" "));
  writeFileSync(join(root, ".gitignore"), ".toscanini/runtime/\n");
  git("init"); git("add", "."); git("commit", "-m", "x");
  const old = mac.run("Old"), copy = join(temporary("copies"), "second");
  const session = "c-2", open = JSON.parse(mac.command(["task", "start", "Open one", "--type", "feature"], { session }).status === 0 ? readFileSync(join(root, ".toscanini/runtime/sessions/c-2.json"), "utf8") : "{}");
  const kept = () => [readFileSync(mac.file(open.task), "utf8"), readFileSync(join(root, ".toscanini/runtime/sessions/c-2.json"), "utf8")], before = kept();
  assert.match(mac.command(["task", "learn"], { session }).stderr, /"Open one" is not over yet/);
  assert.match(mac.command(["task", "learn", "--task", old.id], { session }).stdout, /stopped in "Old"/);
  assert.match(mac.command(["task", "learn", "dev", "Ask", "--why", "x", "--task", old.id], { session }).stdout, /Suggested/);
  assert.deepEqual(kept(), before);

  git("worktree", "add", copy);
  const there = start(copy, { title: "There", type: "feature" }); record(copy, there, "dev", { verdict: "approve", text: "Fine", witnessed: true });
  const task = move(copy, there); for (const id of [...task.joined]) record(copy, task, id, { verdict: id === "style" ? "reject" : "approve", text: "Hm", witnessed: true });
  assert.equal(move(copy, task).status, "finished");
  assert.match(mac.learn("style", "Say it once", "--why", "x", "--task", there.id).stdout, /Suggested/);
  assert.equal(JSON.parse(readFileSync(mac.file(there.id, copy), "utf8")).learned.items.length, 1);
  assert.ok(!existsSync(mac.file(there.id)));
  collect(mac.store);
  assert.ok(mac.find("Say it once"));
});

test("a suggestion that is not right says why and changes nothing", () => {
  const mac = computer(), task = mac.run("Login"), on = ["--task", task.id], bytes = () => readFileSync(mac.file(task.id), "utf8");
  let before = bytes();
  const refused = (wanted, ...args) => { const done = mac.learn(...args); assert.equal(done.status, 1, args.join(" ")); assert.match(done.stderr, wanted); assert.equal(bytes(), before); };
  refused(/dev, reviewer, style/, "ghost", "x", "--why", "y", ...on);
  refused(/--why/, "dev", "Ask", ...on); refused(/--why/, "dev", "Ask", "--why", " ", ...on);
  refused(/Write the lesson/, "dev", "--why", "y", ...on);
  refused(/601 characters/, "dev", "x".repeat(601), "--why", "y", ...on);
  refused(/code, a secret or data of a person/, "dev", "Always write `a = b(1)` there", "--why", "y", ...on);
  refused(/no record of a task/, "--task", "../x"); refused(/no record of a task/, "--task", "gone"); refused(/Say which task/);
  refused(/Say why/, "--nothing", " ", ...on); refused(/not both/, "dev", "x", "--nothing", "y", ...on);
  const names = ["toscanini_reviewer", "toscanini-reviewer", "reviewer"];
  assert.match(mac.learn(names[0], "Open two windows", "--why", "In `a = b(1)`", ...on).stdout, /Suggested/);
  for (const name of names) assert.match(mac.learn(name, " Open  two\nwindows ", "--why", "y", ...on).stdout, /Nothing changed/);
  mac.learn("dev", "Two", "--why", "y", ...on); mac.learn("dev", "Three", "--why", "y", ...on);
  before = bytes();
  assert.match(mac.learn("reviewer", "Open two windows", "--why", "z", ...on).stdout, /Nothing changed/);
  refused(/already has 3/, "dev", "Four", "--why", "y", ...on); refused(/already has suggestions/, "--nothing", "x", ...on);
  assert.equal(mac.read(task.id).learned.items[0].why, "In [code]");
  // One that ended before this version has no `learned`, and one still open is not over.
  const open = start(mac.root, { title: "Open", type: "feature" }), was = readFileSync(mac.file(open.id), "utf8");
  for (const args of [[], ["dev", "x", "--why", "y"], ["--nothing", "x"]]) assert.match(mac.learn(...args, "--task", open.id).stderr, /not over yet/);
  assert.equal(readFileSync(mac.file(open.id), "utf8"), was);
  assert.match(mac.command(["task", "--help"]).stdout, /task learn <agent>/);
  assert.match(mac.command(["history", "--help"]).stdout, /--proposed "<id>=<lesson>"/);
});

test("where the home folder cannot be written, the suggestion waits in the task until Studio looks", () => {
  const mac = computer(), task = mac.run("Codex"), blocked = join(temporary("blocked"), "file");
  writeFileSync(blocked, ""); chmodSync(blocked, 0o444);
  const done = spawnSync(process.execPath, [cli, "task", "learn", "dev", "Ask", "--why", "x", "--task", task.id], { cwd: mac.root, encoding: "utf8", env: { ...process.env, TOSCANINI_HOME: blocked, CLAUDE_CODE_SESSION_ID: "", CODEX_THREAD_ID: "t" } });
  assert.equal(done.status, 0, done.stderr);
  assert.deepEqual([mac.read(task.id).learned.items.length, mac.suggested().length], [1, 0]);
  collect(mac.store);
  assert.ok(mac.find("Ask"));
});

// ---- what Studio keeps

const propose = (mac, task, ...texts) => { const read = mac.read(task.id); read.learned = { at: new Date().toISOString(), items: texts.map((text) => ({ agent: "dev", text, why: "x" })) }; mac.write(read); };
const touch = (mac, task, seconds) => { const at = Date.now() / 1000 + seconds; utimesSync(mac.file(task.id), at, at); };

test("each suggestion is kept once, and one that was decided does not come back", () => {
  const mac = computer(), task = mac.run("Login");
  collect(mac.store);
  propose(mac, task, "One", "Two", "Three"); touch(mac, task, 5);
  collect(mac.store); collect(mac.store);
  assert.deepEqual(mac.suggested().map(({ text }) => text), ["Three", "Two", "One"], "the newest first");
  mac.store.decide(mac.find("One").id, { action: "discard" });
  mac.store.decide(mac.find("Two").id, { action: "use", text: "Two, said better", project: mac.project.id });
  for (const seconds of [10, 20]) { touch(mac, task, seconds); collect(mac.store); }
  assert.deepEqual(mac.suggested().map(({ text, state }) => [text, state]).sort(), [["One", "discarded"], ["Three", "waiting"], ["Two", "used"]]);
  assert.equal(mac.store.lessons().length, 1);
});

// The first versions left the note "run:". The next one leaves "words:", and reads again what has only the first, for its texts.
for (const [kept, again] of [["run", true], ["words", false]]) test(`a task that an earlier version already kept, with the note "${kept}:", still brings its suggestions`, async () => {
  const mac = computer(), task = mac.run("Login"), { default: Database } = await import("libsql");
  propose(mac, task, "One");
  const db = new Database(join(mac.home, "toscanini.db"));
  db.prepare("INSERT OR REPLACE INTO notes (name, value) VALUES (?, ?)").run(`${kept}:${mac.project.id}:${task.id}`, String(statSync(mac.file(task.id)).mtimeMs)); db.close();
  assert.equal(collect(mac.store), again, "a suggestion is not news for the account");
  assert.deepEqual([mac.suggested().length, mac.store.runs().length], [1, Number(again)]);
});

test("a broken or hostile record loses only what is not right", () => {
  const mac = computer(), items = [null, 7, "x", { agent: "ghost", text: "a" }, { agent: "dev", text: 5 }, { agent: "dev", text: "x".repeat(1_000_000) }, { agent: "constructor", text: "a" }, { agent: "dev", text: "```\nall code\n```" }, { agent: "dev", text: "Ask for DB_PASSWORD=hunter2secret and `a = b(1)`", why: "In /Users/ana/shop/a.js" }];
  const [text, many, odd] = ["Text", "Many", "Odd"].map((title) => mac.run(title));
  mac.write({ ...mac.read(text.id), learned: "x" });
  mac.write({ ...mac.read(many.id), learned: { at: "soon", items: Array(10_000).fill({ agent: "ghost", text: "a" }), nothing: 5 } });
  mac.write({ ...mac.read(odd.id), learned: { at: [], items } });
  collect(mac.store);
  assert.equal(mac.store.runs().length, 3);
  assert.deepEqual(mac.suggested().map(({ agent, text, why }) => [agent, text, why]), [["dev", "Ask for DB_PASSWORD=[secret] and [code]", "In a.js"]]);
  for (const learned of [null, [], 5, { items: {} }, { items: [[]] }]) assert.deepEqual(learnedIn({ ...text, learned }).items, []);
});

test("over the limit the oldest decided one goes first, only of that project, and does not come back", () => {
  const mac = computer(), at = (n) => new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString(), second = mac.store.useProject({ path: temporary("second"), name: "Second" });
  mac.propose("dev", "Elsewhere", { project: second.id, at: at(-5) });
  for (let n = 0; n < 200; n += 1) mac.propose("dev", `Lesson ${n}`, { at: at(n) });
  for (const n of [50, 60]) mac.store.decide(mac.find(`Lesson ${n}`).id, { action: "discard" });
  mac.propose("dev", "New", { at: at(300) });
  const has = (text) => Boolean(mac.find(text));
  assert.deepEqual([mac.suggested().length, has("Lesson 0"), has("Lesson 50"), has("Lesson 60"), has("Elsewhere")], [201, true, false, true, true]);
  mac.propose("dev", "Newer", { at: at(301) }); mac.propose("dev", "Newest", { at: at(302) });
  assert.deepEqual([has("Lesson 60"), has("Lesson 0"), has("Lesson 1"), has("Newest")], [false, false, true, true]);
  mac.propose("dev", "Lesson 0", { at: at(400) }); mac.propose("dev", "Lesson 50", { at: at(401) });
  assert.deepEqual([has("Lesson 0"), has("Lesson 50")], [false, false]);
});

for (const texts of [false, true]) test(`nothing of a suggestion leaves the computer before it is accepted, ${texts ? "also when the texts of the tasks go" : "and no text of a task does"}`, async () => {
  const mac = computer(undefined, { texts }), task = mac.run("Login"), { default: Database } = await import("libsql"), db = new Database(join(mac.home, "toscanini.db"));
  closing.push(() => db.close());
  propose(mac, task, "Private words one", "Private words two"); collect(mac.store);
  const silent = mac.run("Silent"); mac.write({ ...mac.read(silent.id), learned: { items: [], nothing: "Private words three" } }); collect(mac.store);
  mac.store.decide(mac.find("Private words one").id, { action: "discard" });
  await mac.sync.now();
  const sent = async () => JSON.stringify((await mac.hub.exchange("me", 0, [])).things);
  const marks = () => ["marks", "run_marks"].flatMap((table) => db.prepare(`SELECT * FROM ${table} WHERE kind = 'suggestion'`).all());
  assert.doesNotMatch(await sent(), /Private words|suggestion/); assert.deepEqual(marks(), []);
  assert.equal(/The limit is wrong/.test(await sent()), texts);
  assert.equal(mac.suggested().length, 3);
  mac.store.decide(mac.find("Private words two").id, { action: "use", text: "Public words", project: "" });
  await mac.sync.now();
  assert.match(await sent(), /Public words/); assert.doesNotMatch(await sent(), /Private words|suggestion/); assert.deepEqual(marks(), []);
  const other = place(mac.hub); await other.sync.now();
  assert.deepEqual([other.store.team().items.length, other.store.lessons()[0].text, allTasks(other.store).suggestions], [1, "Public words", []]);
  // The other computer has the task, and nothing that says that somebody looked at it.
  assert.equal(oneTask(other.store, mac.project.id, task.id).learn, undefined);
  assert.equal(oneTask(mac.store, mac.project.id, task.id).learn, "done");
});

test("the suggestions of a project leave and come back with it", async () => {
  const mac = computer(); mac.propose("dev", "One"); const two = mac.propose("dev", "Two"); mac.store.decide(two.id, { action: "discard" });
  await mac.sync.now(); const other = place(mac.hub); await other.sync.now();
  other.store.removeProject(mac.project.id); await other.sync.now(); await mac.sync.now(); await mac.sync.now();
  assert.deepEqual([mac.store.projects().items.length, mac.store.suggestions().length], [0, 0]);
  assert.throws(() => mac.store.decide(two.id, { action: "back" }), /not here anymore/);
  const third = computer(); third.propose("dev", "One"); third.store.removeProject(third.project.id);
  assert.deepEqual(third.store.suggestions(), []);

  // It goes on one computer while it is edited on another, so it comes back here, with its suggestions as they were.
  const hub = createHub(memoryDrive()), a = computer(hub); a.propose("dev", "One"); a.store.decide(a.propose("dev", "Two").id, { action: "discard" }); await a.sync.now();
  const b = place(hub), c = place(hub); await b.sync.now(); await c.sync.now();
  c.store.removeProject(a.project.id); await c.sync.now(); await a.sync.now();
  assert.equal(a.store.suggestions().length, 0);
  const own = b.store.readProject(a.project.id); b.store.saveProject(own.id, { ...own, name: "Edited" }, own.rev); await b.sync.now(); await a.sync.now();
  assert.deepEqual(a.suggested().map(({ text, state }) => [text, state]).sort(), [["One", "waiting"], ["Two", "discarded"]]);
});

test("a lesson proposed with a problem that got through waits for the person, and is in use there after they accept it", async () => {
  const mac = computer(undefined, { texts: true }), task = mac.run("Login"), miss = (...more) => { const done = mac.command(["history", "missed", task.id, "--title", "Two windows", "--why", "Nobody tried", "--link", "https://github.com/a/b/pull/1", ...more]); assert.equal(done.status, 0, done.stderr); };
  miss("--proposed", "toscanini_reviewer=Open two", "--proposed", "Use a=b");
  const learned = (store = mac.store) => store.misses()[0].learned;
  assert.deepEqual(learned(), [{ text: "Open two", done: false }, { text: "Use a=b", done: false }]);
  assert.deepEqual(mac.suggested().map(({ agent, name, text, why, state }) => [agent, name, text, why, state]), [["reviewer", "The reviewer", "Open two", "Two windows", "waiting"]]);
  await mac.sync.now(); const other = place(mac.hub); await other.sync.now();
  mac.store.decide(mac.find("Open two").id, { action: "use", text: "Open two windows", project: mac.project.id });
  assert.deepEqual(learned()[0], { text: "Open two", done: true });
  await mac.sync.now(); await other.sync.now();
  assert.deepEqual(learned(other.store)[0], { text: "Open two", done: true });
  miss("--proposed", "reviewer=Open two");
  assert.deepEqual([learned(), mac.suggested().length, mac.store.lessons().length], [[{ text: "Open two", done: true }], 1, 1]);
  assert.match(mac.command(["history", "missed", task.id, "--title", "x", "--why", "y", "--proposed", "reviewer= "]).stderr, /needs the lesson/);
  assert.match(mac.command(["history", "missed", task.id, "--title", "Code", "--why", "y", "--proposed", "reviewer=`a = b(1)`"]).stdout, /only code[\s\S]*Kept in the history/);
});

test("without a yes for the texts, only that a lesson is in use reaches the other computers, and its words stay", async () => {
  const mac = computer(), task = mac.run("Login"), other = place(mac.hub), sent = async () => JSON.stringify((await mac.hub.exchange("me", 0, [])).things);
  const both = async () => { await mac.sync.now(); await other.sync.now(); await mac.sync.now(); }, learned = (store) => store.misses()[0].learned;
  collect(mac.store); tell(mac, task, ...LINK, "--learned", "Read twice", "--proposed", "reviewer=Open two", "--proposed", "dev=Ask"); await both();
  assert.deepEqual(learned(other.store), [{ text: "", done: true }, { text: "", done: false }, { text: "", done: false }]);
  use(mac, mac.find("Open two")); await both();
  const here = [{ text: "Read twice", done: true }, { text: "Open two", done: true }, { text: "Ask", done: false }], there = here.map(({ done }) => ({ text: "", done }));
  assert.deepEqual([learned(mac.store), learned(other.store), other.store.misses()[0].bare], [here, there, true]);
  // The accepted lesson went, as every lesson does. Of the one that waits, nothing.
  assert.doesNotMatch(await sent(), /Ask|Read twice|The limit is wrong/);
  // Told again it is only proposed there, and the person already accepted it.
  tell(mac, task, ...LINK, "--learned", "Read twice", "--proposed", "reviewer=Open two", "--proposed", "dev=Ask"); await both();
  assert.deepEqual([learned(mac.store), learned(other.store)], [here, there]);
  mac.sync.texts(true); await both();
  assert.deepEqual(learned(other.store), here);
  use(mac, mac.find("Ask")); await both();
  assert.deepEqual(learned(other.store)[2], { text: "Ask", done: true });
  mac.sync.texts(false); await both();
  assert.deepEqual([learned(mac.store).map(({ text, done }) => [text, done]), learned(other.store)], [[["Read twice", true], ["Open two", true], ["Ask", true]], [1, 2, 3].map(() => ({ text: "", done: true }))]);
});

test("a problem told on a computer that does not have the texts of the task works there too, also when they arrive later", async () => {
  const mac = computer(), task = mac.run("Login"), other = computer(mac.hub); collect(mac.store); await mac.sync.now(); await other.sync.now();
  const [ran] = allTasks(other.store).tasks.filter(({ project }) => project === mac.project.id), only = () => other.suggested().map(({ task: from, title, state }) => [from, title, state]);
  assert.deepEqual([ran.bare, ran.id === task.id], [true, false]);
  const told = (id, words) => { const done = other.command(["history", "missed", id, "--project", mac.project.id, ...LINK, "--title", "Two windows", "--why", "y", "--proposed", `reviewer=${words}`]); assert.equal(done.status, 0, done.stderr); };
  told(ran.id, "Open two");
  assert.deepEqual(only(), [[ran.id, "", "waiting"]], "a title that is not here is not made up");
  other.store.decide(other.find("Open two").id, { action: "discard" });
  mac.sync.texts(true); await mac.sync.now(); await other.sync.now();
  assert.deepEqual(only(), [[task.id, "Login", "discarded"]], "it follows the task, which has its own id now");
  told(task.id, "Open two");
  assert.deepEqual(only(), [[task.id, "Login", "discarded"]], "the same words are the same suggestion");
  other.store.decide(other.find("Open two").id, { action: "back" });
  told(task.id, "Open three"); assert.deepEqual(other.suggested().map(({ text }) => text), ["Open three"], "corrected words take the place of the first ones");
  told(task.id, "Open two");
  other.store.decide(other.find("Open two").id, { action: "use", text: "Open two", project: "" });
  assert.deepEqual(other.store.misses()[0].learned, [{ text: "Open two", done: true }]);
  await other.sync.now(); await mac.sync.now();
  assert.deepEqual([mac.store.misses()[0].learned, mac.store.misses()[0].bare], [[{ text: "", done: true }], true], "that computer said no yes for its own texts");
  // Told on the first one too, with its own words.
  tell(mac, task, ...LINK, "--proposed", "dev=Mine"); use(mac, mac.find("Mine"));
  assert.deepEqual(mac.store.misses()[0].learned, [{ text: "Mine", done: true }]);
});

test("a lesson is accepted in a problem whose words only this computer has, or only its record has", async () => {
  const { default: Database } = await import("libsql"), mac = computer(), task = mac.run("Login"), db = new Database(join(mac.home, "toscanini.db")); closing.push(() => db.close());
  collect(mac.store); tell(mac, task, ...LINK, "--proposed", "reviewer=Open two", "--proposed", "dev=Ask", "--proposed", "dev=Third");
  const row = db.prepare("SELECT id, body FROM records WHERE kind = 'miss'").get(), save = db.prepare("UPDATE records SET body = ? WHERE kind = 'miss'"), raw = () => JSON.parse(db.prepare("SELECT body FROM records WHERE kind = 'miss'").get().body);
  const learned = () => mac.store.misses()[0].learned;
  save.run(JSON.stringify(bare("miss", JSON.parse(row.body)))); use(mac, mac.find("Open two"));
  assert.deepEqual(learned(), [{ text: "Open two", done: true }, { text: "Ask", done: false }, { text: "Third", done: false }]);
  assert.doesNotMatch(JSON.stringify(raw()), /Open two|Ask/, "the words are not put back in the record that goes");
  // Words that are newer than the record, such as after an older one arrived. What the person said on the web stays in it.
  save.run(JSON.stringify({ ...JSON.parse(row.body), at: "2026-01-01T00:00:00.000Z", taken: "t-1" })); use(mac, mac.find("Third"));
  assert.deepEqual([learned()[2], raw().taken], [{ text: "Third", done: true }, "t-1"]);
  assert.ok(raw().at > JSON.parse(row.body).at, "the words that count go up, not the older record");
  // As an earlier version left it: the words only in the record, and no note of what was suggested in the task.
  save.run(row.body); db.exec("DELETE FROM words; DELETE FROM notes WHERE name LIKE 'words:%' OR name LIKE 'learned:%'");
  db.prepare("INSERT OR REPLACE INTO notes (name, value) VALUES (?, '1')").run(`run:${mac.project.id}:${task.id}`);
  mac.write({ ...mac.read(task.id), learned: { items: [{ agent: "dev", text: "From the task", why: "x" }] } });
  collect(mac.store); use(mac, mac.find("Ask"));
  assert.deepEqual(learned().map(({ text, done }) => [text, done]), [["Open two", false], ["Ask", true], ["Third", false]]);
  assert.equal(mac.find("From the task").state, "waiting");
  assert.equal(oneTask(mac.store, mac.project.id, task.id).title, "Login");
});

test("the words and the suggestions of a project leave with it, and come back with what was accepted", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), task = mac.run("Login"), b = place(hub), c = place(hub);
  collect(mac.store); tell(mac, task, ...LINK, "--proposed", "reviewer=Open two", "--proposed", "dev=Ask"); use(mac, mac.find("Open two"));
  await mac.sync.now(); await b.sync.now(); await c.sync.now();
  c.store.removeProject(mac.project.id); await c.sync.now(); await mac.sync.now();
  assert.deepEqual([mac.store.suggestions(), mac.store.misses(), mac.store.runs(), mac.store.run(mac.project.id, task.id)], [[], [], [], null]);
  assert.doesNotMatch(JSON.stringify((await hub.exchange("me", 0, [])).things.filter(({ body }) => body)), /Ask|The limit is wrong/);
  const own = b.store.readProject(mac.project.id); b.store.saveProject(own.id, { ...own, name: "Edited" }, own.rev); await b.sync.now(); await mac.sync.now();
  assert.deepEqual(mac.store.misses()[0].learned, [{ text: "Open two", done: true }, { text: "Ask", done: false }]);
  assert.deepEqual(mac.suggested().map(({ text, state }) => [text, state]).sort(), [["Ask", "waiting"], ["Open two", "used"]]);
  use(mac, mac.find("Ask")); assert.equal(mac.store.misses()[0].learned[1].done, true);
});

test("a lesson with data of a person in it is refused, and one with nothing else is not kept", () => {
  const mac = computer(), task = mac.run("Login");
  for (const text of ["Ask ana@example.com first", "Test with 123.456.789-09"]) assert.match(mac.learn("dev", text, "--why", "x", "--task", task.id).stderr, /data of a person/);
  assert.equal(mac.store.propose({ project: mac.project.id, task: task.id, title: "", agent: "dev", name: "", text: "ana@example.com", why: "" }), "");
});

test("records brought from another place bring their suggestions", () => {
  const mac = computer(), cloud = computer(), task = cloud.run("In the cloud"); propose(cloud, task, "`a = b(1)`", "Ask");
  const from = join(cloud.root, ".toscanini/runtime/tasks");
  assert.deepEqual(recordsIn(from, mac.project.id).learned.map(({ text, project }) => [text, project]), [["`a = b(1)`", mac.project.id], ["Ask", mac.project.id]]);
  for (let turn = 0; turn < 2; turn += 1) assert.equal(mac.command(["history", "add", from]).status, 0);
  assert.deepEqual(mac.suggested().map(({ text }) => text), ["Ask"]);
});

// ---- accepting

const use = (mac, item, more = {}) => mac.store.decide(item.id, { action: "use", text: item.text, project: item.project, ...more });

test("a teammate learns it, and nothing else changes", () => {
  const mac = computer(), ana = mac.store.createMember(agent("ana", { name: "Ana" })), flow = mac.store.createFlow({ ...FLOW, bench: [], steps: FLOW.steps.map((step) => ({ ...step, agents: step.agents.map((one) => (one.id === "dev" ? { ...one, member: ana.id } : one)) })) });
  const project = mac.store.useProject({ path: temporary("p"), name: "Two", flow: flow.id }), before = [mac.store.readProject(project.id), mac.store.flows().items];
  use(mac, mac.propose("dev", "Here", { project: project.id })); use(mac, mac.propose("dev", "All", { project: project.id }), { project: "" });
  assert.deepEqual(mac.store.lessons().map(({ member, text, project }) => [member, text, project]), [[ana.id, "Here", project.id], [ana.id, "All", ""]]);
  assert.deepEqual([[mac.store.readProject(project.id), mac.store.flows().items], mac.store.team().items.length], [before, 1]);
  assert.deepEqual(mac.suggested().filter(({ state }) => state === "used").map(({ now }) => now), [{ text: "All", project: "", works: true }, { text: "Here", project: project.id, works: true }]);
  assert.throws(() => use(mac, mac.propose("dev", "Other", { project: project.id }), { project: mac.project.id }), /own project/);
  assert.throws(() => use(mac, mac.find("Other"), { text: " " }), /Write what to remember/);
  assert.equal(mac.find("Other").state, "waiting");
});

test("an ordinary agent joins the team wherever it is, and follows the same as before", () => {
  const add = (mac) => { const own = mac.store.readProject(mac.project.id); const extra = cleanFlow({ ...FLOW, steps: [], bench: [agent("extra", { onReject: "ask" })] }).bench[0];
    // Another agent with a change, one of its own in a step, and an order of its own.
    mac.store.saveProject(own.id, { ...own, changes: { agents: { style: { name: "Style here" }, reviewer: { instructions: "Only here", rules: [], color: "#abcdef" } }, added: [extra], layout: { steps: [...FLOW.steps].map(({ agents, ...step }) => ({ ...step, agents: [...agents.map(({ id }) => id), ...(step.id === "build" ? ["extra"] : [])].reverse() })), bench: ["spare"], seen: ["dev", "reviewer", "style", "spare"] } } }, own.rev); };
  for (const [id, prepare] of [["dev", () => {}], ["dev", add], ["reviewer", add], ["extra", add], ["spare", () => {}], ["spare", add]]) {
    const mac = computer(); prepare(mac);
    const before = mac.lookAt(), flows = mac.store.flows().items, project = mac.store.readProject(mac.project.id);
    use(mac, mac.propose(id, "Ask"));
    const [member] = mac.store.team().items, joined = agentIn(mac.now(), id), after = mac.store.readProject(mac.project.id);
    assert.deepEqual(mac.lookAt(), before, id);
    assert.deepEqual([joined.member, joined.instructions, joined.rules, mac.store.lessons()[0].member], [member.id, "", [], member.id]);
    assert.deepEqual([mac.store.flows().items, after.changes.layout], [flows, project.changes.layout]);
    for (const other of ["style", "reviewer"]) if (other !== id) assert.deepEqual(after.changes.agents[other], project.changes.agents[other]);
    // The next one goes to the same teammate.
    use(mac, mac.propose(id, "Ask twice"));
    assert.equal(mac.store.team().items.length, 1);
  }
  const mac = computer(), own = mac.store.createFlow(FLOW, mac.project.id), project = mac.store.readProject(mac.project.id);
  mac.store.saveProject(project.id, { ...project, flow: own.id }, project.rev);
  for (const id of ["reviewer", "spare"]) { const before = mac.lookAt(); use(mac, mac.propose(id, "Ask")); assert.deepEqual(mac.lookAt(), before); }
  assert.deepEqual([mac.store.team().items.length, mac.store.flows().items.find(({ id }) => id === own.id).project, mac.store.flows().items.find(({ id }) => id === own.id).rev], [2, mac.project.id, own.rev + 2]);
});

test("an equal teammate of the same flow is used again, and one that is different is not", () => {
  const mac = computer(), second = mac.store.useProject({ path: temporary("b"), name: "B", flow: mac.flow.id }), third = mac.store.useProject({ path: temporary("c"), name: "C", flow: mac.flow.id });
  use(mac, mac.propose("dev", "Ask"));
  const [dev] = mac.store.team().items;
  use(mac, mac.propose("dev", "Ask B", { project: second.id }));
  assert.deepEqual([mac.store.team().items.length, agentIn(mac.now(second.id), "dev").member], [1, dev.id]);
  const own = mac.store.readProject(third.id);
  mac.store.saveProject(third.id, { ...own, changes: { agents: { dev: { rules: [{ level: "warn", text: "Another" }] } }, added: [] } }, own.rev);
  use(mac, mac.propose("dev", "Ask C", { project: third.id }));
  assert.equal(mac.store.team().items.length, 2);
  assert.notEqual(agentIn(mac.now(third.id), "dev").member, dev.id);
});

test("each project uses the flow it really runs, also one that is a version behind", () => {
  const mac = computer(), behind = mac.project, flow = mac.store.flows().items.find(({ id }) => id === mac.flow.id);
  const changed = { ...flow, steps: flow.steps.map((step) => ({ ...step, agents: step.agents.map((one) => (one.id === "dev" ? { ...one, instructions: "New way" } : one)) })) };
  mac.store.saveFlow(flow.id, changed, flow.rev);
  const fresh = mac.store.useProject({ path: temporary("fresh"), name: "Fresh", flow: flow.id }), base = mac.store.readProject(behind.id).base;
  for (const id of [behind.id, fresh.id]) { const before = mac.lookAt(id); use(mac, mac.propose("dev", `Ask ${id}`, { project: id })); assert.deepEqual(mac.lookAt(id), before); }
  assert.deepEqual(mac.store.team().items.map(({ instructions }) => instructions).sort(), ["How dev works", "New way"]);
  assert.deepEqual(mac.store.readProject(behind.id).base, base, "it stays behind");
});

test("an agent that left the flow, a failure in the middle and a second answer make no lesson", async () => {
  const mac = computer(), counts = () => [mac.store.team().items.length, mac.store.lessons().length, mac.store.readProject(mac.project.id).rev];
  const gone = mac.propose("dev", "Ask"), own = mac.store.readProject(mac.project.id);
  const flow = mac.store.createFlow({ ...FLOW, steps: FLOW.steps.slice(1) }); mac.store.saveProject(own.id, { ...own, flow: flow.id, base: { ...FLOW, steps: FLOW.steps.slice(1) } }, own.rev);
  let before = counts();
  assert.throws(() => use(mac, gone), /The dev is not in the flow of Shop anymore/);
  assert.deepEqual([counts(), mac.find("Ask").state], [before, "waiting"]);

  const { default: Database } = await import("libsql"), db = new Database(join(mac.home, "toscanini.db")), problem = mac.store.keepMiss({ run: "t-1", project: mac.project.id, task: "Login", title: "x", level: "P2", by: "", link: "", at: new Date().toISOString(), why: "y", agents: [], learned: [{ text: "Open two", done: false }] });
  const item = mac.propose("reviewer", "Open two", { problem });
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON records WHEN NEW.kind = 'miss' BEGIN SELECT RAISE(ABORT, 'full'); END"); before = counts();
  assert.throws(() => use(mac, item), /full/);
  assert.deepEqual([counts(), mac.find("Open two").state], [before, "waiting"]);
  db.exec("DROP TRIGGER fail"); db.close();

  const server = createStudio({ home: mac.home, userHome: mac.home }); await new Promise((done) => server.listen(0, "127.0.0.1", done)); closing.push(() => server.close());
  const put = async (id, body) => { const answer = await fetch(`http://127.0.0.1:${server.address().port}/api/suggestions/${id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); return [answer.status, await answer.json()]; };
  const accept = { action: "use", text: "Open two", project: mac.project.id }, both = await Promise.all([put(item.id, accept), put(item.id, accept)]);
  assert.deepEqual(both.map(([status]) => status).sort(), [200, 409]);
  assert.match(both.find(([status]) => status === 409)[1].error, /already decided/);
  assert.deepEqual([mac.store.team().items.length, mac.store.lessons().length], [1, 1]);
  for (const action of ["discard", "back"]) assert.equal((await put(item.id, { action }))[0], 409);
  const third = mac.propose("reviewer", "Third");
  assert.deepEqual([(await put(third.id, { action: "discard" }))[0], (await put(third.id, accept))[0], (await put(third.id, { action: "back" }))[1].state, (await put(third.id, { ...accept, text: "Third" }))[0]], [200, 409, "waiting", 200]);
  assert.deepEqual([(await put("nothing-here", { action: "discard" }))[0], (await put(gone.id, {}))[0], (await put(gone.id, accept))[0]], [404, 400, 400]);
});

test("a forgotten lesson, or a teammate that left, does not break the list", () => {
  const mac = computer(); use(mac, mac.propose("dev", "One")); use(mac, mac.propose("reviewer", "Two"));
  mac.store.removeLesson(mac.store.lessons()[0].id);
  assert.deepEqual([mac.find("One").now, mac.find("Two").now?.text], [null, "Two"]);
  const reviewer = mac.store.team().items.find(({ name }) => name === "The reviewer"); mac.store.removeMember(reviewer.id);
  assert.deepEqual(mac.suggested().map(({ state, now }) => [state, now]), [["used", null], ["used", null]]);
});

test("the next task tells the lesson to that agent, once, and everywhere means every project where that teammate works", () => {
  const mac = computer();
  assert.equal(mac.command(["init", "--yes", "--for", "claude", "--flow", "Flow"]).status, 0);
  const second = temporary("second"); mac.store.useProject({ path: second, name: "Second", flow: mac.flow.id });
  assert.equal(mac.command(["init", "--yes", "--for", "claude"], { cwd: second }).status, 0);
  const task = mac.run("Login"); mac.learn("dev", "Count by account", "--why", "x", "--task", task.id);
  const item = mac.find("Count by account"), brief = (root, title) => { const done = mac.command(["task", "start", title, "--type", "feature"], { cwd: root }); assert.equal(done.status, 0, done.stderr); const [, id] = done.stdout.match(/tasks\/([^/]+)\/briefs/); const read = (agent) => { const file = join(root, ".toscanini/runtime/tasks", id, "briefs", `${agent}.md`); return existsSync(file) ? readFileSync(file, "utf8") : ""; }; const text = read("dev"); mac.command(["task", "cancel", "x"], { cwd: root }); return [text, done.stdout, JSON.parse(readFileSync(join(root, ".toscanini/runtime/tasks", id, "task.json"), "utf8")).lessons]; };
  assert.doesNotMatch(brief(mac.root, "Before")[0], /Count by account/);
  use(mac, item, { project: "" });
  const [first, said, lessons] = brief(mac.root, "After");
  assert.match(first, /## What you have learned\n\n- Count by account/);
  assert.match(said, /The flow was updated from Toscanini Studio/);
  assert.deepEqual(Object.keys(lessons), ["dev"]);
  assert.equal(brief(mac.root, "Again")[0].split("Count by account").length, 2);
  assert.doesNotMatch(brief(second, "Not yet a teammate there")[0], /Count by account/);
  const own = mac.store.projects().items.find(({ name }) => name === "Second"); use(mac, mac.propose("dev", "Only there", { project: own.id }));
  const [there] = brief(second, "There");
  assert.match(there, /## What you have learned\n\n- Count by account/); assert.match(there, /in this project[\s\S]*- Only there/);
  assert.doesNotMatch(brief(mac.root, "Not here")[0], /Only there/);
});

test("a flow of the repository that the person kept stays when a lesson makes an agent join the team", () => {
  const mac = computer();
  assert.equal(mac.command(["init", "--yes", "--for", "claude", "--flow", "Flow"]).status, 0);
  const file = join(mac.root, ".toscanini/flow.json"), flow = JSON.parse(readFileSync(file, "utf8")); flow.flow.about = "From the repository";
  writeFileSync(file, JSON.stringify(flow));
  assert.equal(mac.command(["update", "--from", "project"]).status, 0);
  use(mac, mac.propose("dev", "Ask first"));
  assert.match(mac.command(["task", "start", "Next", "--type", "feature"]).stdout, /The flow was updated from Toscanini Studio/);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).flow.about, "From the repository");
  assert.equal(mac.store.flows().items.find(({ id }) => id === mac.store.projectAt(mac.root).flow).steps.flatMap(({ agents }) => agents).find(({ id }) => id === "dev").member, mac.store.team().items[0].id);
  assert.match(readFileSync(new URL("../docs/flows.md", import.meta.url), "utf8"), /kept the repository's version[^\n]*Studio follows that one, so it stays/);
});

test("the skill says how to learn from a task, and that the person accepts", () => {
  const [, front, body] = readFileSync(new URL("../templates/flow/SKILL.md", import.meta.url), "utf8").split(/^---$/m);
  assert.match(front, /what to learn from a task/);
  assert.match(body, /toscanini task learn --task <id>/);
  assert.match(body, /--proposed "<id>=<lesson>"/);
  assert.match(body, /Lessons and changes to the flow belong to the person/);
});

// ---- after the first review

test("while a task goes on after a rejection, nothing is said about learning from it", () => {
  const mac = computer(); let task = start(mac.root, { title: "Open", type: "feature" });
  task = mac.all(task, {}); task = mac.all(task, { reviewer: "reject" });
  assert.deepEqual([task.status, task.at, rejectionsOf(task).length, hint(task), learnState(task)], ["open", 0, 1, "", "none"]);
  const done = mac.command(["task", "next"]);
  assert.match(done.stdout, /Build/); assert.doesNotMatch(done.stdout, /task learn/);
});

test("a task that ends when its files are told asks to look at it too", () => {
  const mac = computer(), flow = cleanFlow({ ...FLOW, bench: [], steps: [{ id: "spec", name: "Spec", agents: [agent("style", { onReject: "warn" })] }, { id: "build", name: "Build", agents: [agent("dev", { edits: true, when: { globs: ["*.sql"] } })] }] });
  writeFileSync(join(mac.root, ".toscanini/flow.json"), JSON.stringify({ schemaVersion: 1, flow, areas: [], types: null }));
  writeFileSync(join(mac.root, ".gitignore"), ".toscanini/runtime/\n");
  for (const args of [["init"], ["add", "."], ["commit", "-m", "x"]]) assert.equal(spawnSync("git", ["-C", mac.root, "-c", "user.name=a", "-c", "user.email=a@example.com", ...args]).status, 0);
  const task = mac.all(start(mac.root, { title: "Files", type: "feature" }), { style: "reject" }, "Unclear");
  assert.deepEqual([task.status, task.needs], ["open", "files"]);
  assert.match(mac.command(["task", "files", "a.md"]).stdout, new RegExp(`toscanini task learn --task ${task.id}`));
  assert.equal(mac.read(task.id).status, "finished");
});

test("a date out of any calendar loses neither the task nor its suggestions", () => {
  for (const at of ["+275760-09-13T00:00:00.000Z", "-200000-01-01T00:00:00.000Z"]) {
    const mac = computer(), task = mac.run("Odd date"), folder = join(mac.root, ".toscanini/runtime/tasks");
    propose(mac, task, "One", "Two"); const read = mac.read(task.id); mac.write({ ...read, learned: { ...read.learned, at } });
    assert.match(learnedIn(mac.read(task.id)).at, /^20\d\d-/);
    collect(mac.store);
    assert.deepEqual([mac.store.runs().length, mac.suggested().map(({ text }) => text)], [1, ["Two", "One"]]);
    const other = computer(), added = other.command(["history", "add", folder]);
    assert.match(added.stdout, /1 of 1 tasks are new/); assert.doesNotMatch(added.stdout, /Left out/);
    assert.equal(other.suggested().length, 2);
    // With no good date anywhere, each still gets one.
    const lost = { ...mac.read(task.id), started: at, finished: at };
    assert.deepEqual(toKeep(mac.project.id, lost).map(({ text }) => text), ["One", "Two"]);
    assert.match(mac.propose("dev", "Given", { at }).at, /^20\d\d-/);
  }
});

test("when the database cannot take a suggestion, the task is kept and the suggestion comes the next time", async () => {
  const mac = computer(), task = mac.run("Login"), { default: Database } = await import("libsql"), db = new Database(join(mac.home, "toscanini.db"));
  propose(mac, task, "One");
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON records WHEN NEW.kind = 'suggestion' BEGIN SELECT RAISE(ABORT, 'full'); END");
  assert.equal(collect(mac.store), true);
  assert.deepEqual([mac.store.runs().length, mac.suggested().length], [1, 0]);
  db.exec("DROP TRIGGER fail"); db.close();
  collect(mac.store);
  assert.deepEqual(mac.suggested().map(({ text }) => text), ["One"]);
});

test("a record with more than three suggestions gives only three", () => {
  const mac = computer(), task = mac.run("Many"); propose(mac, task, "One", "Two", "Three", "Four");
  assert.equal(learnedIn(mac.read(task.id)).items.length, 3);
  collect(mac.store);
  assert.deepEqual(mac.suggested().map(({ text }) => text), ["Three", "Two", "One"]);
});

test("the look, the names and the reason of a suggestion are cleaned before they are kept", () => {
  const mac = computer(), odd = mac.propose("dev", "Ask", { name: "Dev DB_PASSWORD=hunter2secret", why: "Login with token=hunter2secret9 in /Users/ana/shop/a.js", color: "red;background:url(//e)", face: "../x" });
  assert.deepEqual([odd.name, odd.why, odd.color, odd.face], ["Dev DB_PASSWORD=[secret]", "Login with token=[secret] in a.js", "#5B6472", "plain"]);
  assert.equal(mac.propose("dev", "List", { color: ["#112233"] }).color, "#5B6472");
  assert.equal(mac.propose("dev", "Nameless", { name: "" }).name, "dev");
});

test("two texts that only look the same without their secrets are two suggestions", () => {
  const mac = computer();
  for (const secret of ["hunter2secret", "hunter3secret"]) mac.propose("dev", `Never write DB_PASSWORD=${secret}`);
  assert.deepEqual(mac.suggested().map(({ text }) => text), Array(2).fill("Never write DB_PASSWORD=[secret]"));
});

test("what the task shows says what was already done, and an answer without a reason", () => {
  const mac = computer(), task = mac.run("Login", "VERDICT: REJECT"), on = ["--task", task.id];
  assert.match(mac.learn(...on).stdout, /It gave no reason\./);
  mac.learn("--nothing", "Only a typo, in `a = b(1)`", ...on);
  assert.equal(mac.read(task.id).learned.nothing, "Only a typo, in [code]");
  assert.match(mac.learn(...on).stdout, /Already recorded: nothing to learn, because Only a typo, in \[code\]\n$/);
  mac.learn("dev", "Ask first", "--why", "x", ...on);
  const { stdout } = mac.learn(...on);
  assert.match(stdout, /Already suggested:\n- The dev: Ask first\n$/); assert.doesNotMatch(stdout, /Already recorded/);
});

test("the record of a task in another working copy is named with its full path", () => {
  const mac = computer(), { root } = mac, git = (...args) => assert.equal(spawnSync("git", ["-C", root, "-c", "user.name=a", "-c", "user.email=a@example.com", ...args]).status, 0, args.join(" "));
  writeFileSync(join(root, ".gitignore"), ".toscanini/runtime/\n"); git("init"); git("add", "."); git("commit", "-m", "x");
  const task = mac.run("Long"), copy = join(temporary("copies"), "second"); git("worktree", "add", copy);
  const read = mac.read(task.id); read.history = Array.from({ length: 30 }, () => ({ step: "review", at: read.started, back: "build", out: [], results: [{ agent: "reviewer", verdict: "reject", text: "word ".repeat(400), at: read.started }] })); mac.write(read);
  assert.match(mac.learn("--task", task.id).stdout, new RegExp(`has them all: \\.toscanini/runtime/tasks/${task.id}/task\\.json`));
  assert.ok(mac.command(["task", "learn", "--task", task.id], { cwd: copy }).stdout.includes(`has them all: ${mac.file(task.id)}`));
});

test("in a project that Studio does not have, it says that nobody can decide there yet", () => {
  const mac = computer(), task = mac.run("Login"), on = ["--task", task.id], note = /Studio on this computer does not have this project yet[\s\S]*toscanini init/;
  assert.doesNotMatch(mac.learn("dev", "Here", "--why", "x", ...on).stdout, note);
  mac.store.removeProject(mac.project.id);
  for (const args of [[], ["dev", "Ask", "--why", "x"]]) assert.match(mac.learn(...args, ...on).stdout, note);
  // Where Studio cannot be opened, as in Codex, nobody knows.
  const blocked = join(temporary("blocked"), "file"); writeFileSync(blocked, "");
  const done = spawnSync(process.execPath, [cli, "task", "learn", ...on], { cwd: mac.root, encoding: "utf8", env: { ...process.env, TOSCANINI_HOME: blocked, CLAUDE_CODE_SESSION_ID: "", CODEX_THREAD_ID: "t" } });
  assert.equal(done.status, 0, done.stderr); assert.doesNotMatch(done.stdout, note);
});

test("a project whose flow is a working copy of one in Studio is one that Studio has", () => {
  const mac = computer(), { root } = mac, git = (...args) => assert.equal(spawnSync("git", ["-C", root, "-c", "user.name=a", "-c", "user.email=a@example.com", ...args]).status, 0, args.join(" "));
  writeFileSync(join(root, ".gitignore"), ".toscanini/runtime/\n"); git("init"); git("add", "."); git("commit", "-m", "x");
  const [one, two] = ["one", "two"].map((name) => { const copy = join(temporary("copies"), name); git("worktree", "add", copy); return copy; }), task = mac.run("Login");
  mac.store.removeProject(mac.project.id); mac.store.useProject({ path: one, name: "Copy", flow: mac.flow.id });
  assert.doesNotMatch(mac.command(["task", "learn", "--task", task.id], { cwd: two }).stdout, /does not have this project/);
});

// ---- a problem told again

const tell = (mac, task, ...more) => { const done = mac.command(["history", "missed", task.id, "--title", "Two windows", "--why", "Nobody tried", ...more]); assert.equal(done.status, 0, done.stderr); return done; };
const LINK = ["--link", "https://github.com/a/b/pull/1"];

test("a corrected lesson takes the place of the one told before with the same problem", () => {
  const mac = computer(), task = mac.run("Login"), waiting = () => mac.suggested().filter(({ state }) => state === "waiting").map(({ text }) => text).sort();
  tell(mac, task, ...LINK, "--proposed", "reviewer=Open tow", "--proposed", "dev=Ask");
  tell(mac, task, ...LINK, "--proposed", "reviewer=Open two", "--proposed", "dev=Ask");
  assert.deepEqual(waiting(), ["Ask", "Open two"]);
  // The first words can come back.
  tell(mac, task, ...LINK, "--proposed", "reviewer=Open tow");
  assert.deepEqual(waiting(), ["Open tow"]);
  // Another problem of the same task has the same words, so they are not only of the one told again.
  tell(mac, task, "--title", "Another", "--proposed", "reviewer=Open tow");
  tell(mac, task, ...LINK);
  assert.deepEqual(waiting(), ["Open tow"]);
  tell(mac, task, "--title", "Another");
  assert.deepEqual(waiting(), []);
  // Of another task, and for another agent, they stay.
  const second = mac.run("Second"); tell(mac, second, ...LINK, "--proposed", "reviewer=Same"); tell(mac, task, ...LINK, "--proposed", "reviewer=Same"); tell(mac, task, ...LINK);
  assert.deepEqual(mac.suggested().filter(({ text }) => text === "Same").map(({ task: from }) => from), [second.id]);
  tell(mac, task, ...LINK, "--proposed", "reviewer=Same", "--proposed", "dev=Same"); tell(mac, task, ...LINK, "--proposed", "dev=Same");
  assert.deepEqual(mac.suggested().filter(({ task: from }) => from === task.id).map(({ agent }) => agent), ["dev"]);
});

test("a problem that only made room for a new one does not take its suggestion with it", () => {
  const mac = computer(), task = mac.run("Login");
  tell(mac, task, "--title", "Oldest", "--proposed", "reviewer=Open two");
  const [{ id, ...oldest }] = mac.store.misses();
  for (let n = 1; n < 200; n += 1) mac.store.keepMiss({ ...oldest, title: `Problem ${n}`, learned: [], at: new Date(Date.parse(oldest.at) + n * 10).toISOString() });
  tell(mac, task, ...LINK);
  assert.ok(!mac.store.misses().some(({ title }) => title === "Oldest"));
  assert.equal(mac.find("Open two").state, "waiting");
});

test("words that the task itself suggested, or that were decided, stay when the problem is told again", () => {
  const mac = computer(), task = mac.run("Login"), states = () => mac.suggested().map(({ text, state }) => [text, state]).sort();
  mac.learn("dev", "Before", "--why", "x", "--task", task.id);
  tell(mac, task, ...LINK, "--proposed", "dev=Before", "--proposed", "dev=After", "--proposed", "dev=Discarded", "--proposed", "dev=Used");
  mac.learn("dev", "After", "--why", "x", "--task", task.id);
  mac.store.decide(mac.find("Discarded").id, { action: "discard" }); use(mac, mac.find("Used"));
  tell(mac, task, ...LINK);
  assert.deepEqual(states(), [["After", "waiting"], ["Before", "waiting"], ["Discarded", "discarded"], ["Used", "used"]]);
  // A second time changes nothing: they are only of the task now.
  tell(mac, task, ...LINK); touch(mac, task, 9); collect(mac.store);
  assert.equal(states().length, 4);
});

test("a suggestion says when its words are also part of a problem", () => {
  const mac = computer(), task = mac.run("Login"), of = (text) => mac.find(text).problem;
  mac.learn("dev", "Task", "--why", "x", "--task", task.id); mac.learn("dev", "Both", "--why", "x", "--task", task.id);
  tell(mac, task, ...LINK, "--proposed", "dev=Both", "--proposed", "dev=Problem");
  assert.deepEqual([of("Task"), of("Both"), of("Problem")], [false, true, true]);
  tell(mac, task, ...LINK);
  assert.equal(of("Both"), false);
});

test("an accepted lesson stays in use in its problem, also after its suggestion made room for others", () => {
  const mac = computer(), task = mac.run("Login"), learned = () => mac.store.misses()[0].learned;
  tell(mac, task, ...LINK, "--proposed", "reviewer=Open two");
  const before = mac.store.misses()[0].at;
  use(mac, mac.find("Open two"));
  assert.equal(Date.parse(mac.store.misses()[0].at) - Date.parse(before), 1, "it counts as newer on the other computers");
  for (let n = 0; n < 200; n += 1) mac.propose("dev", `Lesson ${n}`);
  assert.equal(mac.find("Open two"), undefined);
  tell(mac, task, ...LINK, "--proposed", "reviewer=Open two");
  assert.deepEqual([learned(), mac.find("Open two")], [[{ text: "Open two", done: true }], undefined]);
});

test("only the problem of that task shows the lesson as in use", () => {
  const mac = computer(), tasks = ["One", "Two"].map((title) => mac.run(title));
  for (const task of tasks) tell(mac, task, ...LINK, "--proposed", "reviewer=Open two");
  use(mac, mac.suggested().find(({ task }) => task === tasks[0].id));
  const done = (task) => mac.store.misses().find(({ run }) => run === task.id).learned[0].done;
  assert.deepEqual(tasks.map(done), [true, false]);
  // A copy of the folder is another project, with the same task.
  const copy = mac.store.useProject({ path: temporary("copy"), name: "Copy" }), { id: _, ...told } = mac.store.misses().find(({ run }) => run === tasks[1].id);
  mac.store.keepMiss({ ...told, project: copy.id, key: undefined }); use(mac, mac.suggested().find(({ task }) => task === tasks[1].id));
  assert.deepEqual(mac.store.misses().filter(({ run }) => run === tasks[1].id).map(({ project, learned }) => [project === copy.id, learned[0].done]).sort(), [[false, true], [true, false]]);
});

/** Two computers that know the same task, each with its own words of the problem at LINK. */
async function two({ a = false, b = false } = {}) {
  const hub = createHub(memoryDrive()), mac = computer(hub, { texts: a }), other = computer(hub), task = mac.run("Login"); collect(mac.store);
  const round = async () => { for (let n = 0; n < 2; n += 1) { await mac.sync.now(); await other.sync.now(); } };
  await round(); if (b) other.sync.texts(true);
  const there = () => ({ id: allTasks(other.store).tasks.find(({ project }) => project === mac.project.id).id }), learned = ({ store }) => store.misses().find(({ project }) => project === mac.project.id)?.learned.map(({ text, done }) => [text, done]);
  const all = async () => (await hub.exchange("me", 0, [])).things, account = async () => JSON.parse((await all()).find(({ kind, body }) => kind === "miss" && body).body);
  return { hub, mac, other, task, round, learned, account, last: async () => Math.max(...(await all()).map(({ seq }) => seq)), onMac: (...more) => tell(mac, task, ...LINK, ...more), onOther: (...more) => tell(other, there(), "--project", mac.project.id, ...LINK, ...more) };
}
const inUse = (list) => list.filter(([, done]) => done).map(([text]) => text), marks = ({ learned }) => learned.map(({ done }) => done);

test("two computers that told other lessons of one problem never show the words of one as accepted because of the other", async () => {
  const one = await two(), { mac, other, round, learned } = one;
  one.onMac("--proposed", "reviewer=Words of A"); await round(); one.onOther("--proposed", "dev=Words of B"); await round();
  assert.deepEqual([learned(mac), learned(other)], [[["Words of A", false]], [["Words of B", false]]]);
  use(other, other.find("Words of B")); await round();
  assert.deepEqual([learned(mac), learned(other)], [[["Words of A", false], ["", true]], [["Words of B", true]]], "the other computer has one more in use, without its words");
  assert.equal(mac.find("Words of A").state, "waiting");
  // What each one accepts is counted, also when the other computer told the problem last.
  use(mac, mac.find("Words of A")); await round();
  assert.deepEqual([learned(mac), learned(other)], [[["Words of A", true], ["", true]], [["Words of B", true], ["", true]]]);
  assert.deepEqual(marks(await one.account()), [true, true]);
  // Nobody has anything left to say.
  const before = await one.last(); await round(); assert.equal(await one.last(), before);
});

for (const yes of [false, true]) test(`a lesson in use stays so when another computer tells the same problem with its own words, ${yes ? "with" : "without"} a yes on both`, async () => {
  const one = await two({ a: yes, b: yes }), { mac, other, round, learned } = one;
  one.onMac("--proposed", "reviewer=Words of A"); use(mac, mac.find("Words of A")); await round();
  one.onOther("--proposed", "dev=Words of B"); await round();
  assert.deepEqual(learned(mac), yes ? [["Words of B", false], ["Words of A", true]] : [["Words of A", true]]);
  assert.deepEqual(learned(other), [["Words of B", false]]);
  assert.equal(other.find("Words of B").state, "waiting");
  const before = await one.last(); await round(); assert.equal(await one.last(), before);
  use(other, other.find("Words of B")); await round();
  assert.deepEqual(inUse(learned(other)), ["Words of B"]);
  assert.deepEqual(inUse(learned(mac)), yes ? ["Words of B", "Words of A"] : ["Words of A"]);
});

for (const yes of [false, true]) test(`corrected words take the place of the first ones, also when another computer told the problem between them, ${yes ? "with" : "without"} a yes on both`, async () => {
  const one = await two({ a: yes, b: yes }), { mac, other, round } = one;
  one.onOther("--proposed", "dev=Old words"); await round(); one.onMac(); await round(); one.onOther("--proposed", "dev=New words"); await round();
  assert.deepEqual(other.suggested().map(({ text, state }) => [text, state]), [["New words", "waiting"]]);
  assert.deepEqual([one.learned(other), mac.suggested()], [[["New words", false]], []]);
});

test("a yes, a no and a yes again never bring the words of the other computer back, and lose no lesson in use", async () => {
  const one = await two({ a: true }), { mac, other, round, learned } = one, words = async () => JSON.stringify(await one.account());
  one.onMac("--proposed", "reviewer=Words of A"); await round(); one.onOther("--proposed", "dev=Words of B"); await round();
  use(mac, mac.find("Words of A")); use(other, other.find("Words of B")); await round();
  assert.match(await words(), /Words of A/); assert.doesNotMatch(await words(), /Words of B/);
  for (const [on, found] of [[false, false], [true, true], [false, false]]) {
    mac.sync.texts(on); await round();
    assert.deepEqual([/Words of A/.test(await words()), /Words of B/.test(await words())], [found, false]);
    assert.ok(inUse(learned(mac)).includes("Words of A")); assert.ok(inUse(learned(other)).includes("Words of B"));
  }
  const before = await one.last(); await round(); assert.equal(await one.last(), before);
});

for (const how of ["on the web", "on that computer"]) test(`accepting does not put back the texts that the person took out ${how}`, async () => {
  const one = await two({ a: true }), { hub, mac, other, round } = one, same = ["--proposed", "reviewer=Open two"];
  one.onMac(...same); await round(); one.onOther(...same); await round();
  assert.match(JSON.stringify(await one.account()), /Open two/);
  if (how === "on the web") { const web = openStore(temporary("web"), undefined, { passing: true }), sync = web.sync({ connect: () => ({ account: "me", exchange: (since, changes) => hub.exchange("me", since, changes) }) }); closing.push(() => web.close()); await sync.now(); sync.texts(false); await sync.now(); }
  else { mac.sync.texts(false); await mac.sync.now(); }
  assert.doesNotMatch(JSON.stringify(await one.account()), /Open two/);
  use(other, other.find("Open two")); await other.sync.now();
  assert.doesNotMatch(JSON.stringify(await one.account()), /Open two|Two windows/);
  assert.deepEqual(marks(await one.account()), [true]);
  await round(); assert.doesNotMatch(JSON.stringify(await one.account()), /Open two|Two windows/);
  assert.deepEqual(one.learned(other), [["Open two", true]]);
});

test("a computer with a valid yes still sends its words after another one accepted, with what is in use counted", async () => {
  const one = await two({ a: true }), { mac, other, round } = one, same = ["--proposed", "reviewer=Open two"];
  one.onMac(...same); await round(); one.onOther(...same); await round();
  use(other, other.find("Open two")); await round();
  const { learned, title } = await one.account();
  assert.deepEqual([title, learned], ["Two windows", [{ text: "Open two", done: false }, { text: "", done: true }]]);
  assert.deepEqual([one.learned(other), mac.find("Open two").state], [[["Open two", true]], "waiting"]);
});

test("a lesson that a third computer accepted is counted too, next to the words of a computer with a yes", async () => {
  const one = await two({ b: true }), { hub, mac, other, learned } = one, third = computer(hub), all = async () => { for (let n = 0; n < 2; n += 1) for (const { sync } of [mac, other, third]) await sync.now(); };
  await all();
  one.onMac("--proposed", "reviewer=Words of A"); await all(); one.onOther("--proposed", "dev=Words of B"); await all();
  tell(third, { id: allTasks(third.store).tasks.find(({ project }) => project === mac.project.id).id }, "--project", mac.project.id, ...LINK, "--proposed", "dev=Words of C"); await all();
  use(third, third.find("Words of C")); await third.sync.now(); await other.sync.now(); use(other, other.find("Words of B")); await all();
  assert.deepEqual(marks(await one.account()), [true, true]);
  for (let n = 0; n < 3; n += 1) { assert.deepEqual(inUse(learned(mac)), ["Words of B", ""]); await all(); }
  assert.equal(mac.find("Words of A").state, "waiting");
  assert.deepEqual([inUse(learned(other)), inUse(learned(third))], [["Words of B", ""], ["Words of B", "Words of C"]], "only B lets its words go");
});

test("what another computer counts joins the lessons here only by their words", () => {
  const all = (own, other, from = {}) => { const at = "2026-12-28T10:00:00.000Z", body = (lessons, more) => ({ run: "t", project: "p", title: "x", at, agents: [], learned: lessons.map(([text, done]) => ({ text, done })), ...more }); return withWords("miss", body(other, from), body(own)).learned.map(({ text, done }) => [text, done]); }, newer = { at: "2026-12-28T11:00:00.000Z" };
  assert.deepEqual(all([["One", false], ["Two", false]], [["Two", true], ["One", false]]), [["One", false], ["Two", true]]);
  assert.deepEqual(all([["One", true]], [["One", false], ["Two", false]], newer), [["One", true], ["Two", false]]);
  assert.deepEqual(all([["One", false]], [["Two", true], ["", true]], newer), [["Two", true], ["", true]], "what a newer record counts stays");
  assert.deepEqual(all([["One", true]], [["Two", true], ["", true]], newer), [["Two", true], ["One", true]], "one that is known by its words is not counted twice");
  assert.deepEqual(all([["One", false], ["", true]], [["", false]], { bare: true }), [["One", false]], "a count from before does not stay");
  assert.equal(all(Array.from({ length: 40 }, (_, n) => [`Own ${n}`, false]), [["", true]], { bare: true }).length, 40, "a record has no room for more");
});

test("in another account, a yes sends only the words of this computer", async () => {
  const one = await two({ a: true }), { mac, other, round } = one, hub = createHub(memoryDrive());
  one.onOther("--proposed", "dev=Words of B"); await round(); one.onMac("--proposed", "reviewer=Words of A"); await round();
  assert.deepEqual(one.learned(other), [["Words of A", false]]);
  const sync = other.store.sync({ connect: () => ({ account: "you", exchange: (since, changes) => hub.exchange("you", since, changes) }) });
  sync.accept(); sync.texts(true); await sync.now();
  const sent = JSON.stringify((await hub.exchange("you", 0, [])).things.filter(({ kind }) => kind === "miss"));
  assert.match(sent, /Words of B/); assert.doesNotMatch(sent, /Words of A/);
});

test("the same problem is the one with the same address, or without one the same title", () => {
  const mac = computer(), task = mac.run("Login"), second = mac.run("Second"), waiting = () => mac.suggested().map(({ text }) => text).sort(), problem = (title, words, ...more) => tell(mac, task, "--title", title, "--proposed", `reviewer=${words}`, ...more);
  problem("A", "Of A"); problem("B", "Of B"); assert.deepEqual(waiting(), ["Of A", "Of B"]);
  problem("A", "Linked first", ...LINK); problem("B", "Linked", ...LINK); assert.deepEqual(waiting(), ["Linked", "Of A", "Of B"]);
  // Another task has a problem of its own at that address, and with that title.
  tell(mac, second, ...LINK, "--proposed", "reviewer=Second"); tell(mac, second, "--title", "A", "--proposed", "reviewer=Second A");
  problem("B", "Linked last", ...LINK); problem("A", "Of A last");
  assert.deepEqual(waiting(), ["Linked last", "Of A last", "Of B", "Second", "Second A"]);
});

test("a lesson told under the id without a title is in use after the texts arrived and it was told under the whole id", async () => {
  const one = await two(), { mac, other, task, round } = one;
  one.onOther("--proposed", "reviewer=Open two"); mac.sync.texts(true); await round();
  tell(other, task, "--project", mac.project.id, ...LINK, "--proposed", "reviewer=Open two");
  assert.deepEqual(other.suggested().map(({ task: from, title }) => [from, title]), [[task.id, "Login"]]);
  use(other, other.find("Open two"));
  assert.deepEqual(one.learned(other), [["Open two", true]]);
});

test("the same words for two agents are in use one by one", () => {
  const mac = computer(), task = mac.run("Login"), done = () => mac.store.misses()[0].learned.map((lesson) => lesson.done), of = (id) => mac.suggested().find(({ agent }) => agent === id);
  tell(mac, task, ...LINK, "--proposed", "reviewer=Same", "--proposed", "dev=Same");
  use(mac, of("dev")); assert.deepEqual(done().sort(), [false, true]);
  use(mac, of("reviewer")); assert.deepEqual(done(), [true, true]);
});

test("a lesson in use in two problems is counted once in each, also when one is told again", () => {
  const mac = computer(), task = mac.run("Login"), learned = () => mac.store.misses().map((miss) => miss.learned);
  tell(mac, task, ...LINK, "--proposed", "dev=Ask"); tell(mac, task, "--title", "Another", "--proposed", "dev=Ask"); use(mac, mac.find("Ask"));
  tell(mac, task, ...LINK, "--proposed", "dev=Ask");
  assert.deepEqual(learned(), [[{ text: "Ask", done: true }], [{ text: "Ask", done: true }]]);
});

test("a lesson that waits because of two problems is in use in both, without telling them again", () => {
  const mac = computer(), task = mac.run("Login"), done = [{ text: "Ask", done: true }];
  tell(mac, task, ...LINK, "--proposed", "dev=Ask"); tell(mac, task, "--title", "Another", "--proposed", "dev=Ask"); use(mac, mac.find("Ask"));
  assert.deepEqual(mac.store.misses().map(({ learned }) => learned), [done, done]);
});

test("a lesson of a problem that the task suggested after it is in use there too", () => {
  const mac = computer(), task = mac.run("Login");
  tell(mac, task, ...LINK, "--proposed", "dev=Ask"); mac.learn("dev", "Ask", "--why", "x", "--task", task.id); use(mac, mac.find("Ask"));
  assert.deepEqual(mac.store.misses()[0].learned, [{ text: "Ask", done: true }]);
});

test("the title of a task from another computer is only shown while it is here", async () => {
  const one = await two({ a: true }), { mac, other, task, round } = one, { default: Database } = await import("libsql"), db = new Database(join(other.home, "toscanini.db")); closing.push(() => db.close());
  tell(other, task, "--project", mac.project.id, ...LINK, "--proposed", "reviewer=Open two");
  assert.equal(other.find("Open two").title, "Login");
  mac.sync.texts(false); await round();
  assert.equal(other.find("Open two").title, "");
  assert.doesNotMatch(db.prepare("SELECT body FROM records WHERE kind = 'suggestion'").all().map(({ body }) => body).join(), /Login/);
});

test("a lesson that waits only because of a problem says what that is called now", () => {
  const mac = computer(), task = mac.run("Login"), why = (text) => mac.find(text).why;
  mac.learn("dev", "Of both", "--why", "From the task", "--task", task.id);
  for (const title of ["Two widnows", "Two windows"]) tell(mac, task, ...LINK, "--title", title, "--proposed", "dev=Of the problem", "--proposed", "dev=Of both");
  assert.deepEqual([why("Of the problem"), why("Of both")], ["Two windows", "From the task"]);
  use(mac, mac.find("Of the problem")); tell(mac, task, ...LINK, "--title", "Later", "--proposed", "dev=Of the problem");
  assert.equal(why("Of the problem"), "Two windows", "it was accepted for that reason");
});

test("a task is found by the id that the web and the other computers show", () => {
  const mac = computer(), task = mac.run("Login"), ref = refOf(task.id);
  assert.notEqual(ref, task.id);
  assert.match(mac.learn("--task", ref).stdout, /What was stopped in "Login"/);
  assert.match(mac.learn("dev", "Ask", "--why", "x", "--task", ref).stdout, /Suggested/);
  assert.deepEqual([mac.read(task.id).learned.items.length, mac.find("Ask").task], [1, task.id]);
  assert.match(mac.learn("--task", refOf("20200101-000000-other")).stderr, /There is no record of a task/);
});

test("an agent on the bench never runs, so its lesson is not in use", () => {
  const mac = computer(), works = () => mac.find("Ask").now.works;
  use(mac, mac.propose("dev", "Ask")); assert.equal(works(), true);
  const own = mac.store.readProject(mac.project.id), { member } = agentIn(mac.now(), "dev"), steps = FLOW.steps.map((step) => ({ ...step, agents: step.agents.map(({ id }) => id).filter((id) => id !== "dev") }));
  mac.store.saveProject(own.id, { ...own, changes: { ...own.changes, layout: { steps, bench: ["spare", "dev"], seen: ["dev", "reviewer", "style", "spare"] } } }, own.rev);
  assert.deepEqual(mac.now().bench.map((one) => [one.id, one.member]), [["spare", ""], ["dev", member]]);
  assert.equal(works(), false);
});

test("a lesson with a secret is refused, and one that speaks of what is taken out is not", () => {
  const mac = computer(), task = mac.run("Login"), learn = (text) => mac.learn("dev", text, "--why", "x", "--task", task.id);
  assert.match(learn("Never write DB_PASSWORD=hunter2secret").stderr, /has code, a secret or data of a person/);
  assert.match(learn("Leave [code] out of a message").stdout, /Suggested/);
  assert.deepEqual(mac.suggested().map(({ text }) => text), ["Leave [code] out of a message"]);
});

// ---- accepting, again

test("a project keeps only what differs when an agent joins the team, so the shared flow still reaches it", () => {
  const bare = agent("reviewer", { instructions: "", rules: [] }), flowOf = (more = {}) => cleanFlow({ ...FLOW, steps: FLOW.steps.map((step) => ({ ...step, agents: step.agents.map((one) => (one.id === "reviewer" ? { ...bare, ...more } : one)) })) });
  const mac = computer(), flow = mac.store.createFlow(flowOf()), project = mac.store.useProject({ path: temporary("p"), name: "P", flow: flow.id }), saved = () => mac.store.projects([]).items.find(({ id }) => id === project.id);
  use(mac, mac.propose("reviewer", "Ask", { project: project.id }));
  const [member] = mac.store.team().items;
  assert.deepEqual(saved().changes, { agents: { reviewer: { member: member.id } }, added: [] });
  // What the person had changed stays, and what is the same as in the flow does not.
  const second = mac.store.useProject({ path: temporary("q"), name: "Q", flow: flow.id });
  mac.store.saveProject(second.id, { ...second, changes: { agents: { reviewer: { name: "Mine", instructions: "Mine", about: "Works", when: { skips: ["feature"] } } }, added: [] } }, second.rev);
  const before = mac.lookAt(second.id); use(mac, mac.propose("reviewer", "Ask", { project: second.id }));
  const mine = mac.store.projects([]).items.find(({ id }) => id === second.id).changes.agents.reviewer;
  assert.deepEqual([Object.keys(mine).sort(), mine.name], [["member", "name", "when"], "Mine"]);
  assert.deepEqual(mac.lookAt(second.id), before);
  // Where the flow has instructions and rules, they are taken out, as they came with the teammate.
  use(mac, mac.propose("dev", "Ask", { project: project.id }));
  assert.deepEqual(Object.keys(saved().changes.agents.dev).sort(), ["instructions", "member", "rules"]);
});

test("a teammate is shared only with the same flow, also when the shared flow has it and the project is a version behind", () => {
  const mac = computer(), other = mac.store.createFlow(FLOW), apart = mac.store.useProject({ path: temporary("o"), name: "Other flow", flow: other.id });
  use(mac, mac.propose("dev", "Ask")); use(mac, mac.propose("dev", "Ask there", { project: apart.id }));
  assert.equal(mac.store.team().items.length, 2);
  assert.notEqual(agentIn(mac.now(apart.id), "dev").member, agentIn(mac.now(), "dev").member);

  const late = computer(), ana = late.store.createMember(agent("reviewer")), shared = late.store.flows().items.find(({ id }) => id === late.flow.id);
  late.store.saveFlow(shared.id, { ...shared, steps: shared.steps.map((step) => ({ ...step, agents: step.agents.map((one) => (one.id === "reviewer" ? { ...one, member: ana.id, instructions: "", rules: [] } : one)) })) }, shared.rev);
  assert.equal(agentIn(late.now(), "reviewer").member, "", "it is behind");
  use(late, late.propose("reviewer", "Ask"));
  assert.deepEqual([late.store.team().items.length, agentIn(late.now(), "reviewer").member], [1, ana.id]);
});

test("an agent that points to a teammate who is gone joins again", () => {
  const mac = computer(), own = mac.store.readProject(mac.project.id);
  mac.store.saveProject(own.id, { ...own, changes: { agents: { dev: { member: "gone-123456" } }, added: [] } }, own.rev);
  use(mac, mac.propose("dev", "Ask"));
  const [member] = mac.store.team().items;
  assert.deepEqual([agentIn(mac.now(), "dev").member, mac.store.lessons()[0].member], [member.id, member.id]);
});

test("where a lesson counts is said, never guessed, and who has it and the accepted words are kept", () => {
  const mac = computer(), item = mac.propose("dev", "Ask");
  for (const project of [undefined, null, 5, [], {}]) assert.throws(() => use(mac, item, { project }), /where the lesson counts/);
  assert.deepEqual([mac.find("Ask").state, mac.store.lessons().length, mac.store.team().items.length], ["waiting", 0, 0]);
  use(mac, item, { text: "Ask first" });
  const [lesson] = mac.store.lessons();
  assert.deepEqual([mac.find("Ask").used, mac.find("Ask").now], ["Ask first", { text: "Ask first", project: mac.project.id, works: true }]);
  mac.store.removeLesson(lesson.id);
  assert.deepEqual([mac.find("Ask").used, mac.find("Ask").now], ["Ask first", null]);
});

test("a lesson is in use only where the agent is still the teammate who has it", async () => {
  const mac = computer(), works = (text) => mac.find(text).now.works, undo = (id = mac.project.id) => { const own = mac.store.readProject(id); mac.store.saveProject(id, { ...own, changes: { agents: {}, added: [] } }, own.rev); };
  const second = mac.store.useProject({ path: temporary("s"), name: "Second", flow: mac.flow.id });
  use(mac, mac.propose("dev", "Here")); use(mac, mac.propose("dev", "All"), { project: "" });
  assert.deepEqual([works("Here"), works("All")], [true, true]);
  use(mac, mac.propose("dev", "There", { project: second.id }));
  undo();
  assert.deepEqual([works("Here"), works("All"), works("There")], [false, true, true], "the one for every project still counts in the other");
  undo(second.id);
  assert.deepEqual([works("Here"), works("All"), works("There")], [false, false, false]);
  // The agent joins again as another teammate, and the old lesson stays with the first.
  use(mac, mac.propose("dev", "Again"));
  assert.deepEqual([works("Again"), works("Here")], [true, false]);
  // In a flow only for the project, that flow says who works there.
  const own = mac.store.createFlow(FLOW, mac.project.id), project = mac.store.readProject(mac.project.id);
  mac.store.saveProject(project.id, { ...project, flow: own.id, changes: { agents: {}, added: [] } }, project.rev);
  assert.equal(works("Again"), false);
});

test("when two computers accept without a connection, the lesson that reaches nobody says so", async () => {
  const a = computer(), b = place(a.hub); await a.sync.now(); await b.sync.now();
  use(a, a.propose("dev", "From a")); b.store.propose({ project: a.project.id, task: "t-9", title: "x", agent: "dev", name: "The dev", face: "cat", color: "#112233", text: "From b", why: "x", at: new Date().toISOString() });
  b.store.decide(b.store.suggestions()[0].id, { action: "use", text: "From b", project: a.project.id });
  await a.sync.now(); await b.sync.now(); await a.sync.now();
  const reached = (store) => { const found = store.projectFlow(a.project.id); return agentIn(found, "dev").lessons.map(({ text }) => text); };
  for (const [store, text] of [[a.store, "From a"], [b.store, "From b"]]) assert.equal(store.suggestions()[0].now.works, reached(store).includes(text), text);
  assert.deepEqual([a.store.suggestions()[0].now.works, b.store.suggestions()[0].now.works], [true, false]);
});

test("the page hears which number of the state is of its own decision", async () => {
  const mac = computer(), item = mac.propose("dev", "Ask"), server = createStudio({ home: mac.home, userHome: mac.home }); await new Promise((done) => server.listen(0, "127.0.0.1", done)); closing.push(() => server.close());
  const answer = await fetch(`http://127.0.0.1:${server.address().port}/api/suggestions/${item.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "discard" }) });
  assert.equal(answer.status, 200); assert.match(answer.headers.get("toscanini-changed") ?? "", /^\d+ \d+$/);
});

test("the guides say where a proposed lesson goes, and to leave names out of it", () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  for (const path of ["docs/flows.md", "docs/web.md", "CHANGELOG.md"]) assert.match(read(path), /only (after that yes|when you turned (on titles and texts|those on))/, path);
  assert.match(read("templates/flow/SKILL.md"), /without data of real people, such as names[^\n]*--proposed/);
  assert.match(computer().command(["history", "--help"]).stdout, /--proposed[\s\S]*no names of people/);
  assert.match(read("docs/flows.md"), /every project where that teammate works/);
});

test("a thousand records are read once", () => {
  const mac = computer(), task = mac.run("Many"), folder = join(mac.root, ".toscanini/runtime/tasks");
  for (let n = 0; n < 1000; n += 1) { mkdirSync(join(folder, `t-${n}`)); writeFileSync(join(folder, `t-${n}`, "task.json"), JSON.stringify({ ...task, id: `t-${n}`, learned: { items: [{ agent: "dev", text: `Lesson ${n}`, why: "x" }] } })); }
  let reads = 0; const spy = { ...mac.store, keepLearned: (...args) => { reads += 1; return mac.store.keepLearned(...args); } };
  const time = (work) => { const began = performance.now(); work(); return Math.round(performance.now() - began); };
  const first = time(() => collect(spy)), once = reads, second = time(() => collect(spy)), list = time(() => allTasks(mac.store));
  console.log(`# 1,001 records: ${first} ms the first time, ${second} ms after; History with ${mac.suggested().length} suggestions: ${list} ms, and again ${time(() => allTasks(mac.store))} ms`);
  assert.deepEqual([once, reads, mac.suggested().length], [1001, 1001, 200]);
  rmSync(folder, { recursive: true });
});
