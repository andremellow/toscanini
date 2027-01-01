// The texts of a task in the account: a long rejection is read whole there, and what gives way when a task is too large, and what an earlier version on the same computer does to it.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import Database from "libsql";
import { move, record, start } from "../scripts/flow/task.mjs";
import { cleanFlow } from "../scripts/studio/flow.mjs";
import { allTasks, collect, oneTask } from "../scripts/studio/history.mjs";
import { createHub, memoryDrive } from "../scripts/studio/hub.mjs";
import * as runs from "../scripts/studio/runs.mjs";
import { openStore, readyFlows } from "../scripts/studio/store.mjs";
import { faultIn, flowBody, markOf } from "../scripts/studio/sync.mjs";

const { bare, cleanRun, filtered, unheard, withWords } = runs;
const top = realpathSync(mkdtempSync(join(tmpdir(), "toscanini-whole-"))), closing = [];
after(() => { closing.forEach((close) => close()); rmSync(top, { recursive: true, force: true }); });
const temporary = (name) => mkdtempSync(join(top, `${name}-`));
const agent = (id, more = {}) => ({ id, name: `The ${id}`, color: "#112233", face: "plain", about: "", skill: null, skills: {}, when: {}, onReject: "step:build", edits: false, instructions: "", rules: [], ...more });
const FLOW = cleanFlow({ schemaVersion: 1, name: "Flow", types: [{ id: "feature", name: "Feature" }], steps: [
  { id: "build", name: "Build", agents: [agent("dev", { edits: true })] }, { id: "review", name: "Review", agents: [agent("reviewer")] },
], bench: [] });
const bytes = (value) => Buffer.byteLength(typeof value === "string" ? value : JSON.stringify(value));
/** So many characters of plain words, with a last one of its own. */
const long = (length, last) => `${"Many words here. ".repeat(Math.ceil(length / 17)).slice(0, length - last.length - 1)} ${last}`;
const cut = ({ text }) => text.endsWith("…");

/** A place with the account `hub`. Without `passing` it is a computer. */
function place(hub, { texts = true, home = temporary("home"), ...options } = {}) {
  const store = openStore(home, undefined, options), sent = [];
  const sync = store.sync({ connect: () => ({ account: "me", exchange: (since, changes) => { sent.push(...changes.filter(({ kind }) => kind === "run").map(({ body }) => body)); return hub.exchange("me", since, changes, { whole: options.passing }); } }) });
  closing.push(() => store.close());
  if (texts && !options.passing) sync.texts(true);
  return { home, store, sync, /** What went up since the last time somebody asked. */ sent: () => sent.splice(0) };
}
/** The same with a project, and a task whose agents said `said`, `[verdict, text]`, one visit each. */
function computer(hub, options) {
  const at = place(hub, options), root = temporary("project"), { store } = at;
  mkdirSync(join(root, ".toscanini")); writeFileSync(join(root, ".toscanini/flow.json"), JSON.stringify({ schemaVersion: 1, flow: FLOW, areas: [], types: null }));
  const project = store.useProject({ path: root, name: "Shop" }).id, file = (id) => join(root, ".toscanini/runtime/tasks", id, "task.json");
  const write = (id, change) => { const task = JSON.parse(readFileSync(file(id), "utf8")); change(task); writeFileSync(file(id), JSON.stringify(task)); };
  const ran = (title, said) => {
    let task = start(root, { title, type: "feature" }); record(root, task, "dev", { verdict: "approve", text: "Fine", witnessed: true }); task = move(root, task);
    record(root, task, "reviewer", { verdict: "approve", text: "Fine", witnessed: true }); task = move(root, task);
    write(task.id, (kept) => { const [, review] = kept.history; kept.history = said.map(([verdict, text]) => ({ ...review, results: [{ ...review.results[0], verdict, text }], ...(verdict === "reject" ? { back: "build" } : {}) })); });
    return task.id;
  };
  return { ...at, root, project, file, write, ran };
}
const inAccount = async (hub) => (await hub.exchange("me", 0, [])).things.filter(({ kind, body }) => kind === "run" && body).map(({ body }) => JSON.parse(body));
const agentsOf = ({ visits }) => visits.flatMap(({ agents }) => agents);
const onWeb = async (hub, project, id) => { const web = place(hub, { passing: true }); await web.sync.now(); return oneTask(web.store, project, id); };

test("every rejection of a large task is whole on the web", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub);
  const said = Array.from({ length: 30 }, (_, n) => (n % 3 ? ["approve", long(6000, `approved${n}`)] : ["reject", long(4800, `rejected${n}`)])), id = mac.ran("Large", said);
  collect(mac.store); await mac.sync.now();
  const seen = agentsOf(await onWeb(hub, mac.project, id));
  assert.equal(seen.length, 30);
  for (const [n, one] of seen.entries()) if (one.verdict === "reject") { assert.equal(one.text, said[n][1]); assert.equal(one.more, undefined); }
  assert.equal(seen.filter(({ verdict }) => verdict === "reject").length, 10);
});

const LIMIT = 70_000;
/** A task as history.mjs reads it, with these visits. */
const detail = (visits, more = {}) => ({ id: "20270101-000000-x", project: "shop-aaaaaa", title: "T", type: "Feature", status: "finished", started: "2027-01-01T00:00:00.000Z", finished: "2027-01-01T01:00:00.000Z", flow: FLOW, notes: [], reason: "", links: [], ...more,
  visits: visits.map(({ verdict = "reject", text = "", answer }) => ({ step: "review", state: "passed", worked: 1, waited: 0, agents: [{ id: "reviewer", verdict, accepted: false, seen: true, text, took: 1 }], out: [], answers: answer ? [{ words: answer, go: "on" }] : [] })) });

test("a task over the limit gives up the end of its longest approvals first, and a verdict never", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), kept = (id) => mac.store.run(mac.project, id);
  const mixed = mac.ran("Mixed", Array.from({ length: 40 }, (_, n) => (n % 5 === 0 ? ["reject", long(4500, `no${n}`)] : ["approve", n % 5 === 1 ? long(250, `short${n}`) : long(15_000, `yes${n}`)])));
  const only = mac.ran("Only", Array.from({ length: 30 }, (_, n) => ["reject", long(n ? 15_000 : 1000, `no${n}`)]));
  collect(mac.store); await mac.sync.now();
  assert.ok((await inAccount(hub)).every((run) => bytes(run) <= LIMIT + 200));
  assert.ok(bytes(kept(mixed)) > LIMIT / 2);
  assert.deepEqual(agentsOf(kept(mixed)).map((one) => cut({ text: runs.wholeText(one) })), Array.from({ length: 40 }, (_, n) => n % 5 > 1), "only the longest approvals");
  const all = agentsOf(kept(only)).map((one) => runs.wholeText(one));
  assert.deepEqual([all.length, all[0].endsWith("no0"), all.slice(1).every((text) => text.endsWith("…") && text.length > 1000)], [30, true, true]);
  assert.ok(agentsOf(kept(only)).every(({ verdict }) => verdict === "reject"));
});

test("the answers of the person give way with the rejections, and the notes only when no text fits", () => {
  const notes = Array.from({ length: 20 }, (_, n) => long(1000, `note${n}`)), few = (count, more) => runs.runFrom(detail(Array.from({ length: count }, (_, n) => ({ text: long(n ? 6000 : 500, `no${n}`), answer: long(n ? 3900 : 500, `answer${n}`), ...more })), { notes }));
  const approved = few(8, { verdict: "approve" }), words = ({ visits }) => visits.flatMap(({ answers }) => answers.map((answer) => answer.words));
  assert.ok(bytes(approved) <= LIMIT);
  assert.deepEqual([words(approved).some((text) => cut({ text })), agentsOf(approved).slice(1).every((one) => cut({ text: runs.wholeText(one) }))], [false, true], "an approval before an answer");
  const rejected = few(15);
  assert.ok(bytes(rejected) <= LIMIT);
  assert.deepEqual([words(rejected)[0].endsWith("answer0"), words(rejected).slice(1).every((text) => cut({ text }) && text.length > 1000), rejected.notes.map((note) => cut({ text: note })).includes(true)], [true, true, false]);
  // So many that no text fits.
  const many = few(900);
  assert.deepEqual([many.visits.length, agentsOf(many).every(({ verdict, text, more }) => verdict === "reject" && text === "…" && more === undefined), words(many).every((text) => text === "…"), many.notes.every((note) => note.length <= 201)], [900, true, true, true]);
});

test("a text that the task itself ended loses its last word, which can be half of a secret", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), start = (length) => "word ".repeat(length / 5), said = [
    // The task keeps 20,000 characters, so each of these ends in the middle.
    `${start(19_990)}sk-a1B2c3D4e5F6g7H8i9`, `${start(19_990)}maria.silva@example.com`, `VERDICT: REJECT\n${start(19_970)}see maria.silva@example.com`, "maria".repeat(5000),
  ].map((text) => ["reject", text.slice(0, 20_000)]), id = mac.ran("Ended", said);
  collect(mac.store); await mac.sync.now();
  const texts = agentsOf((await inAccount(hub))[0]).map((one) => runs.wholeText(one));
  assert.doesNotMatch(texts.join(), /sk-|a1B2|maria/);
  // All four are over the limit of one task together, so each one alone tells how it ends.
  for (const [n, [, text]] of said.entries()) { const alone = mac.ran(`Alone ${n}`, [["reject", text]]); collect(mac.store); assert.match(runs.wholeText(agentsOf(mac.store.run(mac.project, alone))[0]), n === 3 ? /^…$/ : n === 2 ? /word see…$/ : /word…$/); }
  const whole = mac.ran("Whole", [["reject", long(19_999, "last")]]); collect(mac.store);
  assert.match(runs.wholeText(agentsOf(mac.store.run(mac.project, whole))[0]), /last$/);
  assert.ok(id);
});

test("a text of any length is the same again after it was parted, also with a character on the border", () => {
  const kept = (text) => agentsOf(runs.runFrom(detail([{ text }])))[0];
  for (const text of [long(3999, "end"), long(4000, "end"), long(4001, "end"), long(20_000, "end"), `${"a".repeat(3999)}😀${"b".repeat(50)}`, `${"a".repeat(3990)}${" ".repeat(20)}b`, `${"a".repeat(4000)}…`, `${"a".repeat(5000)}…`]) {
    const one = kept(text);
    assert.equal(runs.wholeText(one), text);
    assert.ok(one.text.length <= 4001 && one.text.isWellFormed() && (one.more ?? "").isWellFormed(), "an earlier version takes it");
    assert.equal(Object.hasOwn(one, "more"), text.length > 4001 || text.endsWith("end") && text.length > 4000);
  }
  assert.ok(runs.wholeText(kept(long(21_000, "end"))).endsWith("…"));
});

test("a secret, an address or code is taken out of the whole text, also where it is parted", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), key = `sk-${"a1B2c3D4".repeat(6)}`;
  const hidden = [key, "maria.silva@example.com", "```js\nconst hiddenCode = 5;\n```"];
  // A task for each, or they would be over the limit of one.
  const ids = hidden.map((one, n) => mac.ran(`Secrets ${n}`, [3980, 3995, 4000, 9000].map((at) => ["reject", `${"word ".repeat(at / 5).slice(0, at - 1)} ${one.startsWith("```") ? `\n${one}` : one}\nafter it ${"more ".repeat(900)}end`])));
  collect(mac.store); await mac.sync.now();
  const all = await inAccount(hub), [body] = all, leak = /sk-a|a1B2|c3D4|maria|silva|example\.com|hiddenCode/;
  assert.doesNotMatch(JSON.stringify(all), leak);
  for (const one of all.flatMap(agentsOf)) { assert.ok(one.more); assert.doesNotMatch(runs.wholeText(one), leak); assert.match(runs.wholeText(one), /\[(secret|email|code left out)\]\s+after it [\s\S]*end$/); }
  // Again over both parts together, as for what an earlier version kept.
  const part = (text, more) => ({ ...body, visits: [{ ...body.visits[0], agents: [{ ...agentsOf(body)[0], text, more }] }] });
  const raw = `${"word ".repeat(798)}ok ${key} end`.padEnd(4100, " x"), again = agentsOf(filtered("run", part(`${raw.slice(0, 4000)}…`, raw.slice(4000))))[0];
  assert.doesNotMatch(runs.wholeText(again), leak);
  for (const id of ids) assert.equal((await onWeb(hub, mac.project, id)).visits.length, 4);
});

test("only the yes of the person sends the rest of a text, and a no takes it out too", async () => {
  const said = [["reject", long(9000, "last")], ["approve", "Fine"]];
  const hub = createHub(memoryDrive()), mac = computer(hub, { texts: false }), id = mac.ran("Numbers", said), all = async () => JSON.stringify(await inAccount(hub));
  collect(mac.store); await mac.sync.now();
  assert.doesNotMatch(await all(), /Many words|"more"/);
  assert.equal(Object.hasOwn(agentsOf(bare("run", mac.store.run(mac.project, id)))[0], "more"), false);
  mac.sync.texts(true); await mac.sync.now();
  assert.match(await all(), /"more":"[^"]*last"/);
  mac.sync.texts(false); await mac.sync.now();
  assert.doesNotMatch(await all(), /Many words|"more"/);
  // A no on the web, and then a yes for the other project only.
  mac.sync.texts(true); await mac.sync.now();
  const web = place(hub, { passing: true }); await web.sync.now(); web.sync.texts(false); await web.sync.now();
  assert.doesNotMatch(await all(), /Many words|"more"/);
  await mac.sync.now();
  mac.sync.texts(true, mac.store.useProject({ path: temporary("other"), name: "Other" }).id); await mac.sync.now();
  assert.doesNotMatch(await all(), /Many words|"more"/);
  assert.match(runs.wholeText(agentsOf(mac.store.run(mac.project, id))[0]), /last$/, "here it stays");
});

test("no text gets the end of another one, and a part that is not right does not get in", () => {
  const ran = (text, more) => ({ task: "20270101-000000-x", project: "shop-aaaaaa", title: "T", type: "Feature", status: "finished", started: "2027-01-01T00:00:00.000Z", finished: "2027-01-01T01:00:00.000Z", flow: FLOW, notes: [], reason: "", visits: [{ step: "review", state: "passed", worked: 1, waited: 0, agents: [{ id: "reviewer", verdict: "reject", accepted: false, seen: true, text, ...(more === undefined ? {} : { more }), took: 1 }], out: [], answers: [] }] });
  const theirs = ran(`${"a".repeat(4000)}…`, "the end"), [mixed] = agentsOf(withWords("run", theirs, ran("Short"))), [own] = agentsOf(withWords("run", bare("run", theirs), theirs));
  assert.deepEqual([mixed.text, mixed.more], ["Short", undefined]);
  assert.deepEqual([own.text, own.more], [theirs.visits[0].agents[0].text, "the end"]);
  for (const text of ["Short", "Cut shorter by an earlier version…", "a".repeat(4000)]) assert.equal(runs.wholeText({ text, more: "the end" }), text);
  assert.equal(agentsOf(JSON.parse(unheard(JSON.stringify(theirs))))[0].more, "the end", "a text without its rest is not the same");
  assert.equal(faultIn("run", JSON.stringify(theirs)), "");
  for (const more of ["b".repeat(20_001), 5, null, ["b"]]) assert.equal(faultIn("run", JSON.stringify(ran(`${"a".repeat(4000)}…`, more))), "a text is not right");
  assert.equal(agentsOf(cleanRun(theirs))[0].more, "the end");
});

/** What the version before kept and sent of a task: no text over 1,200, and no note of this version. */
function keptBefore(mac, id) {
  const stamp = statSync(mac.file(id)).mtimeMs, { place: _, ...run } = mac.store.run(mac.project, id);
  const visits = run.visits.map((visit) => ({ ...visit, agents: visit.agents.map(({ more, ...one }) => ({ ...one, text: one.text.length > 1200 ? `${one.text.slice(0, 1200)}…` : one.text })) }));
  const db = new Database(join(mac.home, "toscanini.db"));
  db.prepare("UPDATE words SET body = ? WHERE kind = 'run'").run(JSON.stringify({ ...run, visits }));
  db.prepare("UPDATE records SET body = ?, updated_at = ? WHERE kind = 'run'").run(JSON.stringify({ ...run, visits }), new Date().toISOString());
  db.exec("DELETE FROM notes WHERE name LIKE 'whole:%'");
  const later = (minutes) => db.prepare("UPDATE records SET updated_at = ? WHERE kind = 'run'").run(new Date(Date.now() - minutes * 60_000).toISOString());
  closing.push(() => db.close());
  assert.equal(stamp, statSync(mac.file(id)).mtimeMs);
  return { later };
}

test("a task that is cut in the account becomes whole by itself, once, where its folder still is", async () => {
  for (const gone of [false, true]) for (const second of [false, true]) {
    const hub = createHub(memoryDrive()), mac = computer(hub), id = mac.ran("Old", [["reject", long(9000, "last")], ["approve", "Fine"]]);
    collect(mac.store); keptBefore(mac, id); await mac.sync.now();
    const other = second && place(hub); if (other) await other.sync.now();
    assert.equal(agentsOf((await inAccount(hub))[0])[0].text.length, 1201); mac.sent();
    if (gone) rmSync(join(mac.root, ".toscanini/runtime"), { recursive: true });
    const went = [];
    for (let turn = 0; turn < 5; turn += 1) { collect(mac.store); await mac.sync.now(); went.push(mac.sent().length); if (other) { other.sent(); await other.sync.now(); assert.equal(other.sent().length, 0); } }
    assert.deepEqual(went, gone ? [0, 0, 0, 0, 0] : [1, 0, 0, 0, 0]);
    const [seen] = agentsOf(await onWeb(hub, mac.project, id));
    assert.match(seen.text, gone ? /…$/ : /last$/);
    assert.equal(mac.sync.status().problem, "");
  }
});

test("a task that goes on, and was kept cut a moment ago, becomes whole after its minute", async () => {
  for (const status of ["open", "waiting"]) {
    const hub = createHub(memoryDrive()), mac = computer(hub), id = mac.ran("Going", [["reject", long(9000, "last")]]);
    mac.write(id, (task) => { task.status = status; task.at = 1; task.finished = null; task.results = {}; task.joined = ["reviewer"]; if (status === "waiting") task.question = { text: "Again?", at: new Date().toISOString() }; });
    collect(mac.store);
    assert.equal(mac.store.run(mac.project, id).status, status);
    const { later } = keptBefore(mac, id); await mac.sync.now();
    const last = async () => { collect(mac.store); await mac.sync.now(); return runs.wholeText(agentsOf((await inAccount(hub))[0])[0]); };
    assert.match(await last(), /…$/, "too soon"); assert.match(await last(), /…$/);
    later(2); mac.sent();
    assert.match(await last(), /last$/); await last();
    assert.equal(mac.sent().length, 1);
  }
});

test("an account with only numbers gets nothing new after the upgrade", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub, { texts: false }), id = mac.ran("Old", [["reject", long(9000, "last")]]);
  collect(mac.store); keptBefore(mac, id); await mac.sync.now(); mac.sent();
  collect(mac.store); await mac.sync.now();
  assert.equal(mac.sent().length, 0);
  assert.match(runs.wholeText(agentsOf(mac.store.run(mac.project, id))[0]), /last$/);
});

test("an account with 120 tasks at the limit has room for forty large flows", async () => {
  // The largest flow that comes ready, because the account counts its steps and agents too.
  const hub = createHub(memoryDrive()), flow = cleanFlow(readyFlows()["toscanini-flow"]), day = (n) => new Date(Date.UTC(2026, 0, 1) + n * 86_400_000).toISOString();
  const step = flow.steps.find(({ agents }) => agents.length), seed = runs.runFrom(detail([], { flow })), send = async (changes) => { const { done, full } = await hub.exchange("me", 0, changes.map((change) => ({ ...change, base: 0 }))); assert.deepEqual([done.length, full ?? []], [changes.length, []]); };
  const said = { step: step.id, state: "passed", worked: 1, waited: 0, agents: [{ id: step.agents[0].id, verdict: "reject", accepted: false, seen: true, text: "", took: 1 }], out: [], answers: [] };
  const visits = Array.from({ length: 30 }, () => ({ ...said, answers: [{ words: "", go: "" }] }));
  // Each one up to the last byte of the limit.
  for (let room = LIMIT - bytes({ ...seed, visits }), n = 0; room > 0; n += 1) { const some = Math.min(room, 4000); visits[n].answers[0] = { words: "n".repeat(some), go: "" }; room -= some; }
  const all = Array.from({ length: 120 }, (_, n) => ({ ...seed, visits, task: `${day(n).slice(0, 10).replaceAll("-", "")}-000000-x`, started: day(n), finished: day(n) }));
  assert.ok(all.every((run) => bytes(run) === LIMIT));
  for (let n = 0; n < 120; n += 10) await send(all.slice(n, n + 10).map((run, at) => ({ kind: "run", id: `run-${n + at}`, body: JSON.stringify({ ...run, texts: runs.markFor("me"), from: "c-0123456789abcdef" }) })));
  const ids = (agents) => agents.map(({ id }) => id), steps = flow.steps.map((one) => ({ ...one, agents: ids(one.agents) }));
  const body = flowBody({ ...flow, steps, bench: ids(flow.bench) }, [...flow.steps.flatMap(({ agents }) => agents), ...flow.bench]);
  await send(Array.from({ length: 40 }, (_, n) => ({ kind: "flow", id: `flow-${n}`, body })));
});

/** What 0.11.0 does in the same home, as the Mac app that is not upgraded yet. It does not know `more`, `heard`, `below` and `links`: a record that
    it writes again has none, be it from the account (`takes`) or from the task (`reads`). What a record has, it passes on when it sends it. */
function earlier(mac, hub) {
  const db = new Database(join(mac.home, "toscanini.db")), note = (name) => db.prepare("SELECT value FROM notes WHERE name = ?").get(name)?.value;
  closing.push(() => db.close());
  const records = () => db.prepare("SELECT id, body FROM records WHERE kind = 'run' AND deleted = 0").all().map(({ id, body }) => ({ id, body: JSON.parse(body) }));
  const less = ({ links, ...run }) => ({ ...run, visits: run.visits.map((visit) => ({ ...visit, agents: visit.agents.map(({ more, below, ...one }) => one), answers: visit.answers.map(({ heard, ...one }) => one) })) });
  const takes = () => { for (const { id, body } of records()) db.prepare("UPDATE records SET body = ? WHERE kind = 'run' AND id = ?").run(JSON.stringify(less(body)), id); };
  return {
    takes,
    reads(id) {
      takes();
      for (const { rowid, body } of db.prepare("SELECT rowid, body FROM words WHERE kind = 'run'").all()) db.prepare("UPDATE words SET body = ? WHERE rowid = ?").run(JSON.stringify(less(JSON.parse(body))), rowid);
      db.prepare("UPDATE notes SET value = ? WHERE name = ?").run(String(statSync(mac.file(id)).mtimeMs), `words:${mac.project}:${id}`);
    },
    /** Returns how many it sent. */
    async sends() {
      const changes = records().flatMap(({ id, body: { taken, ...body } }) => {
        const text = JSON.stringify({ ...body, texts: runs.markFor("me"), from: note("computer"), ...(taken ? { taken } : {}) }), { seq, mark } = db.prepare("SELECT seq, mark FROM run_marks WHERE kind = 'run' AND id = ?").get(id);
        return markOf(text) === mark ? [] : [{ kind: "run", id, base: seq, body: text }];
      });
      const { done } = await hub.exchange("me", 0, changes);
      assert.equal(done.length, changes.length);
      for (const [n, { id, seq }] of done.entries()) db.prepare("UPDATE run_marks SET seq = ?, mark = ? WHERE kind = 'run' AND id = ?").run(seq, markOf(changes[n].body), id);
      return changes.length;
    },
  };
}

test("a text that an earlier version on the same computer cut in the account is whole again, and they do not answer each other for ever", async () => {
  const events = {
    "signed in again": async (mac, app) => { mac.sync.accept(); await mac.sync.now(); app.takes(); },
    "a no on the web and a yes here": async (mac, app, hub) => { const web = place(hub, { passing: true }); await web.sync.now(); web.sync.texts(false); await web.sync.now(); await mac.sync.now(); app.takes(); mac.sync.texts(true); },
    "the record written again": async (mac, app, hub, id) => { const now = Date.now() / 1000 + 5; utimesSync(mac.file(id), now, now); app.reads(id); },
  };
  for (const [name, happens] of Object.entries(events)) for (const link of [false, true]) for (const both of [false, true]) {
    const what = `${name}, ${link ? "with a link" : "no link"}, ${both ? "both run" : "only this one runs"}`;
    const hub = createHub(memoryDrive()), mac = computer(hub), id = mac.ran("Cut", [["reject", long(9000, "last")], ["approve", "Fine"]]), app = earlier(mac, hub);
    mac.write(id, (task) => { task.history[0].results[0].below = true; if (link) task.links = [{ what: "pr", address: "https://github.com/acme/shop/pull/12" }]; });
    collect(mac.store); await mac.sync.now(); assert.equal(await app.sends(), 0, `${what}: it passes on what the record has`);
    await happens(mac, app, hub, id);
    assert.equal(await app.sends(), 1, what); assert.match(agentsOf((await inAccount(hub))[0])[0].text, /…$/); assert.equal(agentsOf((await inAccount(hub))[0])[0].more, undefined, what);
    mac.sent(); const went = [];
    for (let turn = 0; turn < 4; turn += 1) { collect(mac.store); await mac.sync.now(); went.push([mac.sent().length, both ? await app.sends() : 0]); }
    assert.deepEqual(went, [[1, 0], [0, 0], [0, 0], [0, 0]], what);
    const [run] = await inAccount(hub);
    assert.match(runs.wholeText(agentsOf(run)[0]), /last$/, what); assert.equal(run.links?.length, link ? 1 : undefined, what); if (name === "the record written again") assert.equal(agentsOf(run)[0].below, true, what);
  }
});

test("after an earlier version on the same computer sent its copy, a task that goes on and a no still reach the account", async () => {
  const hub = createHub(memoryDrive()), mac = computer(hub), id = mac.ran("Goes on", [["reject", long(9000, "last")]]), app = earlier(mac, hub);
  collect(mac.store); await mac.sync.now(); app.takes(); assert.equal(await app.sends(), 1);
  mac.write(id, (task) => { task.history.push({ ...task.history[0], results: [{ ...task.history[0].results[0], text: long(9000, "second") }] }); });
  collect(mac.store); await mac.sync.now();
  const texts = async () => agentsOf((await inAccount(hub))[0]).map((one) => runs.wholeText(one).split(" ").at(-1));
  assert.deepEqual(await texts(), ["last", "second"]);
  app.takes(); await app.sends(); mac.sync.texts(false); await mac.sync.now();
  assert.deepEqual(await texts(), ["", ""]);
  assert.doesNotMatch(JSON.stringify(await inAccount(hub)), /Many words|"more"/);
});
