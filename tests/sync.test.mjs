import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, verify } from "node:crypto";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createStudio } from "../scripts/studio.mjs";
import { firestoreDrive, readCredentials } from "../scripts/studio/firestore.mjs";
import { createHub, memoryDrive } from "../scripts/studio/hub.mjs";
import { bringTogether, connectWith, login, logout, readLink, stillConnected } from "../scripts/studio/link.mjs";
import { openRecords } from "../scripts/studio/records.mjs";
import { openStore, readyFlows } from "../scripts/studio/store.mjs";
import { sizeOf } from "../scripts/studio/limits.mjs";
import { isChanged, tidyPlaces, waitingIn } from "../scripts/studio/changes.mjs";
import { cleanProject } from "../scripts/studio/flow.mjs";
import { createSync, faultIn } from "../scripts/studio/sync.mjs";
import { createWeb } from "../scripts/web.mjs";

// With FIRESTORE_EMULATOR_HOST the same tests run on Google's test server.
const emulator = process.env.FIRESTORE_EMULATOR_HOST;
const newDrive = () => (emulator ? firestoreDrive({ project: `demo-${randomBytes(4).toString("hex")}`, emulator }) : memoryDrive());
const temporary = (name) => mkdtempSync(join(tmpdir(), `toscanini-${name}-`));
const closing = [];
after(() => closing.forEach((close) => close()));

// Most situations here are about one ready-made flow, as every version before 0.10.9 had. The ones about both say so.
const ONE = readyFlows()["toscanini-flow"];
/** Places that share one account. `passing` is the server on the web, which starts empty. */
function account(drive = newDrive()) {
  const hub = createHub(drive);
  return (options = {}) => {
    const store = openStore(options.home ?? temporary("home"), options.ready ?? ONE), trip = { before: null };
    const sync = store.sync({ connect: () => ({ account: options.account ?? "user_1", exchange: async (since, changes) => { const answer = await hub.exchange(options.account ?? "user_1", since, changes, { whole: options.whole }); await trip.before?.(); trip.before = null; return answer; } }), ...options });
    closing.push(() => store.close());
    return { store, sync, trip, names: () => store.flows().items.map(({ name }) => name).sort() };
  };
}
const rename = (store, id, name) => { const flow = store.flows().items.find((item) => item.id === id); return store.saveFlow(id, { ...flow, name }, flow.rev); };
const FIRST = "toscanini-flow";

test("what a computer has reaches the web, and what changes on the web comes back", async () => {
  const place = account(), mac = place(), web = place({ passing: true });
  const folder = temporary("project"), shop = mac.store.useProject({ path: folder });
  const ana = mac.store.createMember({ name: "Ana", instructions: "Small steps" });
  mac.store.addLesson({ member: ana.id, text: "Ask first", project: shop.id });
  const own = mac.store.createFlow({ ...mac.store.flows().items[0], name: "Mine" });
  await mac.sync.now(); await web.sync.now();
  assert.deepEqual(web.names(), mac.names());
  assert.deepEqual([web.store.team().items[0].name, web.store.lessons()[0].text, web.store.projects().items[0].name, web.store.projects().items[0].path], ["Ana", "Ask first", shop.name, ""]);
  rename(web.store, own.id, "Mine, from the web");
  web.store.saveProject(shop.id, { ...web.store.readProject(shop.id), types: ["feature"] }, web.store.readProject(shop.id).rev);
  await web.sync.now();
  const { changed } = mac.sync.status();
  await mac.sync.now();
  assert.ok(mac.sync.status().changed > changed && mac.names().includes("Mine, from the web"));
  assert.deepEqual([mac.store.readProject(shop.id).types, mac.store.projectAt(folder).id], [["feature"], shop.id]);
  // An open window still has the old version, so it cannot write over the new one.
  assert.throws(() => mac.store.saveFlow(own.id, own, own.rev), /another window/);
  const quiet = mac.sync.status().changed;
  await mac.sync.now(); await web.sync.now(); await mac.sync.now();
  assert.equal(mac.sync.status().changed, quiet);
});

test("the server on the web starts empty again and gets everything back, without a flow the person deleted", async () => {
  const place = account(), mac = place(), own = mac.store.createFlow({ ...mac.store.flows().items[0], name: "Mine" });
  mac.store.removeFlow(FIRST);
  await mac.sync.now();
  const web = place({ passing: true });
  await web.sync.now();
  assert.deepEqual(web.names(), ["Mine"]);
  rename(web.store, own.id, "Mine 2"); await web.sync.now();
  const again = place({ passing: true });
  await again.sync.now(); await mac.sync.now();
  assert.deepEqual([again.names(), mac.names()], [["Mine 2"], ["Mine 2"]]);
});

test("the ready-made flow of an earlier version gives way too, after an upgrade", async () => {
  const place = account(), web = place(), home = temporary("upgraded");
  rename(web.store, FIRST, "Edited on the web");
  await web.sync.now();
  openStore(home, JSON.parse(readFileSync(new URL("fixtures/default-flow-0.10.6.json", import.meta.url), "utf8"))).close();
  const mac = place({ home });
  assert.equal(mac.store.flows().items[0].bench[0].skill, null, "an upgrade does not change a flow the person has");
  await mac.sync.now();
  assert.deepEqual(mac.names(), ["Edited on the web"]);
});

test("the first versions had other ready-made flows, and those give way too", async () => {
  const place = account(), web = place();
  rename(web.store, FIRST, "Edited on the web");
  await web.sync.now();
  const older = JSON.parse(readFileSync(new URL("fixtures/default-flow-0.10.6.json", import.meta.url), "utf8"));
  for (const step of older.steps) delete step.approval;
  for (const release of ["0.10.1", "0.10.0"]) {
    const home = temporary(release);
    openStore(home, older).close();
    // In 0.10.0 there was no team, so an agent did not say if it was someone of it.
    if (release === "0.10.0") {
      const records = openRecords(join(home, "toscanini.db"));
      for (const { id, parent, body: { member, ...body } } of records.list("agent")) records.put("agent", id, body, parent);
      records.close();
    }
    const mac = place({ home });
    await mac.sync.now();
    assert.deepEqual(mac.names(), ["Edited on the web"], release);
  }
});

test("the flow every Studio starts with gives way while nobody edited it", async () => {
  const place = account(), web = place({ passing: true }), mac = place();
  await web.sync.now();
  rename(web.store, FIRST, "Edited on the web"); await web.sync.now(); await mac.sync.now();
  assert.deepEqual(mac.names(), ["Edited on the web"]);
});

test("a change in both places keeps both", async () => {
  const place = account(), mac = place(), web = place({ passing: true, place: "the web" });
  const ana = mac.store.createMember({ name: "Ana", instructions: "One" });
  mac.store.addLesson({ member: ana.id, text: "First" });
  await mac.sync.now(); await web.sync.now();
  rename(mac.store, FIRST, "Here"); rename(web.store, FIRST, "There");
  for (const [{ store }, text] of [[mac, "Here"], [web, "There"]]) {
    const [member] = store.team().items, [lesson] = store.lessons();
    store.saveMember(ana.id, { ...member, instructions: text }, member.rev);
    store.saveLesson(lesson.id, { text, project: "" }, lesson.rev);
  }
  await web.sync.now(); await mac.sync.now(); await web.sync.now();
  for (const { names, store } of [mac, web]) {
    assert.deepEqual(names(), ["Here (from this computer)", "There"]);
    assert.deepEqual(store.team().items.map(({ name, instructions }) => [name, instructions]).sort(), [["Ana (from this computer)", "Here"], ["Ana", "There"]]);
    assert.deepEqual(store.lessons().map(({ text }) => text).sort(), ["Here", "There"]);
  }
  assert.equal(mac.store.flows().problems.length, 0);
});

test("an edit wins over a deletion, whichever came first", async () => {
  const place = account(), mac = place(), web = place({ passing: true }), copy = (name) => mac.store.createFlow({ ...mac.store.flows().items[0], name }), [a, b, c] = ["A", "B", "C"].map(copy);
  await mac.sync.now(); await web.sync.now();
  mac.store.removeFlow(a.id); rename(web.store, a.id, "A edited");
  web.store.removeFlow(b.id); rename(mac.store, b.id, "B edited");
  web.store.removeFlow(c.id);
  await web.sync.now(); await mac.sync.now(); await web.sync.now();
  for (const { names } of [mac, web]) assert.deepEqual(names().filter((name) => /^[ABC]\b/.test(name)), ["A edited", "B edited"]);
});

test("what is edited while the answer is on its way still goes up", async () => {
  const place = account(), mac = place(), web = place({ passing: true });
  await mac.sync.now();
  rename(mac.store, FIRST, "One");
  mac.trip.before = () => rename(mac.store, FIRST, "Two");
  await mac.sync.now(); await web.sync.now();
  assert.deepEqual([mac.names(), web.names()], [["Two"], ["Two"]]);
});

test("many places at once lose nothing, and another account sees nothing", async () => {
  const drive = newDrive(), place = account(drive), places = Array.from({ length: 4 }, () => place());
  await Promise.all(places.map(({ store, sync }, at) => { store.createMember({ name: `M${at}` }); return sync.now(); }));
  for (const { sync } of places) await sync.now();
  for (const { store } of places) assert.deepEqual(store.team().items.map(({ name }) => name).sort(), ["M0", "M1", "M2", "M3"]);
  const other = place({ account: "user_2" });
  await other.sync.now();
  assert.equal(other.store.team().items.length, 0);
});

test("without the web everything still works here, and the reason is shown", async () => {
  const store = openStore(temporary("home"), ONE), sync = store.sync({ connect: () => ({ account: "user_1", exchange: async () => { throw new Error("studio.example could not be reached"); } }) });
  closing.push(() => store.close());
  store.createMember({ name: "Ana" });
  await assert.rejects(sync.now());
  assert.deepEqual([sync.status().problem, store.team().items.length], ["studio.example could not be reached", 1]);
});

test("a computer is connected by the person, on the web, and both Studios show the same", async () => {
  const people = { url: "http://localhost:1", clientId: "client_1", emails: ["me@example.com"], secret: "s".repeat(32) }, home = temporary("home");
  let challenge = "";
  const fetcher = async () => ({ ok: true, json: async () => ({ user: { id: "user_1", email: "me@example.com", email_verified: true }, access_token: "x.e30.x" }) });
  // The address has to be known before the server, so the port is taken first.
  const { createServer } = await import("node:net"), probe = createServer();
  const port = await new Promise((done) => probe.listen(0, "127.0.0.1", () => { const { port } = probe.address(); probe.close(() => done(port)); }));
  const url = `http://localhost:${port}`, web = createWeb({ ...people, url, fetcher, drive: newDrive() }), mac = createStudio({ home, userHome: temporary("user") });
  await new Promise((done) => web.listen(port, done)); await new Promise((done) => mac.listen(0, "127.0.0.1", done));
  closing.push(() => web.close(), () => mac.close());
  const call = async (base, method, path, { body, form, cookie, ...headers } = {}) => { const answer = await fetch(base + path, { method, redirect: "manual", headers: { ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: form ? new URLSearchParams(form) : body && JSON.stringify(body) }); return { status: answer.status, headers: answer.headers, text: await answer.text() }; };
  const state = async (base, cookie) => JSON.parse((await call(base, "GET", "/api/state", { cookie })).text);
  const here = `http://localhost:${mac.address().port}`;
  assert.equal((await state(here)).sync.on, false);

  let shown;
  const waiting = login(home, { url, wait: 20, show: (page, words) => { shown = { page, words }; } });
  const path = shown.page.slice(url.length), id = new URL(shown.page).searchParams.get("id");
  // Whoever is not signed in goes through WorkOS and comes back to the same page.
  const asked = await call(url, "GET", path), started = asked.headers.getSetCookie()[0].split(";")[0];
  challenge = new URL(asked.headers.get("location")).searchParams.get("state");
  assert.equal((await call(url, "POST", "/auth/link", { origin: url, form: { id } })).status, 401);
  const arrived = await call(url, "GET", `/auth/callback?code=x&state=${challenge}`, { cookie: started }), cookie = arrived.headers.getSetCookie().at(-1).split(";")[0];
  assert.equal(new URL(arrived.headers.get("location"), url).searchParams.get("id"), id);
  const page = await call(url, "GET", path, { cookie });
  assert.ok(page.text.includes(shown.words) && /form-action 'self'/.test(page.headers.get("content-security-policy")));
  assert.ok(!(await call(url, "GET", `/auth/link?id=${id}&name=${encodeURIComponent('"><script>x')}`, { cookie })).text.includes("<script"));
  for (const headers of [{}, { origin: "https://other.example" }]) assert.equal((await call(url, "POST", "/auth/link", { cookie, form: { id }, ...headers })).status, 403);
  assert.equal((await call(url, "POST", "/auth/link", { cookie, origin: url, form: { id, name: "Mac", email: "me@example.com" } })).status, 200);
  assert.deepEqual(await waiting, { account: "user_1", email: "me@example.com" });
  if (process.platform !== "win32") assert.equal(statSync(join(home, "account.json")).mode & 0o777, 0o600);

  // The whole way: change it on the web, and see it in the Studio of the computer. And back.
  const news = () => call(here, "GET", "/api/news");
  assert.deepEqual(JSON.parse((await call(here, "GET", "/api/listen")).text), { pass: null });
  await news();
  const flow = (await state(url, cookie)).flows[0];
  assert.equal((await call(url, "PUT", `/api/flows/${flow.id}`, { cookie, body: { rev: flow.rev, flow: { ...flow, name: "Changed on the web" } } })).status, 200);
  await news();
  const now = await state(here);
  assert.deepEqual([now.flows[0].name, now.sync.on, now.sync.email, now.sync.problem], ["Changed on the web", true, "me@example.com", ""]);
  await call(here, "POST", "/api/members", { body: { member: { name: "Bia" } } });
  await news();
  assert.deepEqual((await state(url, cookie)).members.map(({ name }) => name), ["Bia"]);

  const secret = `Bearer ${readLink(home).secret}`;
  for (const [body, why] of [[{ since: 0, changes: [{ kind: "folder", id: "x", base: 0, body: "{}" }] }, "kind"], [{ since: 0, changes: [{ kind: "flow", id: "../x", base: 0, body: "{}" }] }, "id"], [{ changes: [] }, "since"]]) assert.equal((await call(url, "POST", "/api/sync", { authorization: secret, body })).status, 400, why);
  assert.equal((await call(url, "GET", "/api/state", { authorization: secret })).status, 404);
  assert.equal((await call(url, "POST", "/api/sync", { authorization: `Bearer ${"x".repeat(43)}`, body: { since: 0, changes: [] } })).status, 401);
  assert.equal(await logout(home), true);
  assert.equal((await call(url, "GET", "/auth/computer", { authorization: secret })).status, 401);
  assert.equal((await state(here)).sync.on, false);
});

test("a deletion gives way to an edit elsewhere, with all that the edit needs", async () => {
  const place = account(), mac = place(), web = place({ passing: true }), folder = temporary("project");
  const ana = mac.store.createMember({ name: "Ana", instructions: "Small steps" }), bia = mac.store.createMember({ name: "Bia" });
  const lesson = mac.store.addLesson({ member: ana.id, text: "First" }), project = mac.store.useProject({ path: folder });
  const flow = mac.store.createFlow({ ...mac.store.flows().items[0], name: "Used" });
  await mac.sync.now(); await web.sync.now();
  const second = mac.store.useProject({ path: temporary("second") }), other = { path: second.path }; await mac.sync.now(); await web.sync.now();
  const there = web.store.readProject(second.id); web.store.saveProject(second.id, { ...there, types: ["feature"] }, there.rev); mac.store.removeProject(second.id);
  await web.sync.now(); await mac.sync.now(); await web.sync.now();
  assert.equal(mac.store.projectAt(other.path)?.id, second.id, "it goes back to its folder");
  mac.store.removeProject(second.id); await mac.sync.now(); await web.sync.now();
  // Each side deletes something the other one is changing or starts to use.
  mac.store.removeMember(ana.id); web.store.saveLesson(lesson.id, { text: "Second", project: "" }, web.store.lessons()[0].rev);
  web.store.removeProject(project.id); const mine = mac.store.readProject(project.id); mac.store.saveProject(project.id, { ...mine, types: ["feature"] }, mine.rev);
  await web.sync.now(); await mac.sync.now(); await web.sync.now(); await mac.sync.now();
  for (const { store } of [mac, web]) assert.deepEqual([store.team().items.map(({ name }) => name).sort(), store.lessons().map(({ text }) => text), store.projects().items.map(({ types }) => types)], [["Ana", "Bia"], ["Second"], [["feature"]]]);
  assert.equal(mac.store.team().items.find(({ id }) => id === ana.id).instructions, "Small steps");
  assert.equal(mac.store.projectAt(folder)?.id, project.id, "it goes back to its folder");
  web.store.removeFlow(flow.id); const now = mac.store.readProject(project.id); mac.store.saveProject(project.id, { ...now, flow: flow.id }, now.rev);
  await web.sync.now(); await mac.sync.now(); await web.sync.now();
  for (const { names } of [mac, web]) assert.ok(names().includes("Used"));
  // Without an edit on the other side, what is deleted stays deleted.
  web.store.removeMember(bia.id); await web.sync.now(); await mac.sync.now(); await web.sync.now();
  for (const { store } of [mac, web]) assert.deepEqual(store.team().items.map(({ name }) => name), ["Ana"]);
});

test("when each side deletes the last flow of the other, Studio still has one, the same on both", async () => {
  const place = account(), mac = place(), web = place({ passing: true }), own = mac.store.createFlow({ ...mac.store.flows().items[0], name: "Mine" });
  await mac.sync.now(); await web.sync.now();
  mac.store.removeFlow(own.id); web.store.removeFlow(FIRST);
  await web.sync.now(); await mac.sync.now(); await web.sync.now(); await mac.sync.now();
  assert.deepEqual([mac.store.flows().items.map(({ id }) => id), web.store.flows().items.map(({ id }) => id)], [[FIRST], [FIRST]]);
});

test("the flow every Studio starts with: an edited one wins over an untouched one, a deleted one stays deleted, and it does not vanish on the web", async () => {
  const place = account(), untouched = place(), edited = place();
  rename(edited.store, FIRST, "Edited before the login");
  await untouched.sync.now(); await edited.sync.now(); await untouched.sync.now();
  for (const { names } of [untouched, edited]) assert.deepEqual(names(), ["Edited before the login"]);

  const other = account(), mac = other(); mac.store.createFlow({ ...mac.store.flows().items[0], name: "Mine" });
  await mac.sync.now(); mac.store.removeFlow(FIRST); await mac.sync.now();
  const late = other(); await late.sync.now(); await mac.sync.now();
  for (const { names } of [late, mac]) assert.deepEqual(names(), ["Mine"]);

  const only = account(), web = only({ passing: true }); await web.sync.now();
  const both = [...web.names(), "Second"].sort();
  web.store.createFlow({ ...web.store.flows().items[0], name: "Second" }); await web.sync.now();
  const again = only({ passing: true }); await again.sync.now();
  assert.deepEqual([web.names(), again.names()], [both, both]);
});

test("the two ready-made flows go up once, and a second computer makes no copy", async () => {
  const place = account(), ready = readyFlows(), both = ["Small Team", "Toscanini Flow"], mac = place({ ready });
  await mac.sync.now();
  const pro = place({ ready }), web = place({ ready, passing: true });
  await pro.sync.now(); await web.sync.now(); await mac.sync.now();
  for (const { names } of [mac, pro, web]) assert.deepEqual(names(), both);
});

test("a new computer takes only what the account has, and nothing is deleted there", async () => {
  const ready = readyFlows();
  for (const passing of [false, true]) {
    const drive = newDrive(), hub = createHub(drive), place = account(drive), old = place(), home = temporary("late");
    old.store.createFlow({ ...old.store.flows().items[0], name: "Mine" }); old.store.removeFlow(FIRST); await old.sync.now();
    const sent = (await hub.exchange("user_1", 0, [])).things;
    const late = place({ ready, passing, home });
    await late.sync.now(); await late.sync.now();
    assert.deepEqual([late.names(), (await hub.exchange("user_1", 0, [])).things], [["Mine"], sent]);
  }
});

test("the first login of someone with a flow of their own takes nothing away", async () => {
  const place = account(), ready = readyFlows(), all = ["Mine", "Small Team", "Toscanini Flow"], mac = place({ ready });
  mac.store.createFlow({ ...mac.store.flows().items[0], name: "Mine" });
  mac.trip.before = () => { mac.trip.before = null; throw new Error("lost"); };
  await assert.rejects(mac.sync.now());
  // Edited before the next try, so the first text comes back from the account as an old one of this computer.
  const mine = mac.store.flows().items.find(({ name }) => name === "Mine"); rename(mac.store, mine.id, "Mine 2"); rename(mac.store, mine.id, "Mine");
  mac.store.saveFlow(mine.id, { ...mac.store.flows().items.find(({ id }) => id === mine.id), about: "Newer" }, mine.rev + 2);
  await mac.sync.now(); await mac.sync.now();
  const pro = place({ ready }); await pro.sync.now();
  for (const { names } of [mac, pro]) assert.deepEqual(names(), all);
});

test("the untouched flows wait for the first answer, also when it is lost", async () => {
  const drive = newDrive(), place = account(drive), old = place();
  rename(old.store, FIRST, "Mine"); await old.sync.now();
  const hub = createHub(drive), store = openStore(temporary("home"));
  closing.push(() => store.close());
  let tries = 0;
  const seen = [], sync = store.sync({ connect: () => ({ account: "user_1", exchange: async (since, changes) => { seen.push(changes.length); const answer = await hub.exchange("user_1", since, changes); if (!tries++) throw new Error("lost"); return answer; } }) });
  await assert.rejects(sync.now()); await sync.now();
  assert.deepEqual([store.flows().items.map(({ name }) => name), seen[0]], [["Mine"], 0]);
});

test("a ready-made flow that is used or edited is the person's, and one deleted before the login stays deleted", async () => {
  const ready = readyFlows(), place = account(), old = place();
  rename(old.store, FIRST, "Mine"); await old.sync.now();
  const used = place({ ready }), edited = place({ ready });
  const project = used.store.useProject({ path: temporary("project") });
  assert.equal(project.flow, "small-team");
  await used.sync.now();
  assert.deepEqual([used.names(), used.store.readProject(project.id).flow], [["Mine", "Small Team"], "small-team"]);
  rename(edited.store, "small-team", "My team"); await edited.sync.now(); await old.sync.now();
  assert.ok(edited.names().includes("My team"), edited.names().join());
  assert.deepEqual(old.names(), edited.names());

  const other = account(), first = other({ ready }), second = other({ ready });
  first.store.removeFlow("small-team"); await first.sync.now(); await second.sync.now(); await first.sync.now();
  for (const { names } of [first, second]) assert.deepEqual(names(), ["Toscanini Flow"]);
});

test("on the web nothing is stored by looking, and what the person deletes of the ready-made flows stays deleted", async () => {
  const ready = readyFlows(), drive = newDrive(), hub = createHub(drive), place = account(drive), things = async () => (await hub.exchange("user_1", 0, [])).things.filter(({ body }) => body !== null).length;
  const web = place({ ready, passing: true }); await web.sync.now(); await web.sync.now();
  assert.equal(await things(), 0);
  web.store.removeFlow("toscanini-flow"); await web.sync.now();
  assert.equal(await things(), 1, "the one that stays is the person's now");
  const again = place({ ready, passing: true }), mac = place({ ready });
  await again.sync.now(); await mac.sync.now();
  for (const { names } of [web, again, mac]) assert.deepEqual(names(), ["Small Team"]);
});

test("a flow made from a ready-made one is the person's from the start, also when nothing in it changed", async () => {
  const ready = readyFlows(), place = account(), old = place();
  rename(old.store, FIRST, "Mine"); await old.sync.now();
  for (const [name, flow] of [["Small Team", ready["small-team"]], ["Toscanini Flow", ready["toscanini-flow"]]]) {
    const web = place({ ready, passing: true }); await web.sync.now();
    const made = web.store.createFlow(flow); await web.sync.now();
    const again = place({ ready, passing: true }); await again.sync.now();
    assert.ok(again.names().includes(name), `${name} is still there on the next visit`);
    again.store.removeFlow(made.id); await again.sync.now();
    // Before the first login of a computer.
    const mac = place({ ready }), here = mac.store.createFlow(flow); await mac.sync.now();
    assert.deepEqual(mac.store.flows().items.map(({ id }) => id).sort(), [here.id, FIRST].sort());
    mac.store.removeFlow(here.id); await mac.sync.now();
  }
});

test("when the account started over with a flow of its own, the untouched ones here stay out of it", async () => {
  let hub = createHub(newDrive()); const store = openStore(temporary("home")), sync = store.sync({ connect: () => ({ account: "user_1", exchange: (...asked) => hub.exchange("user_1", ...asked) }) });
  closing.push(() => store.close());
  await sync.now();
  const drive = newDrive(), other = account(drive)(); rename(other.store, FIRST, "Mine"); await other.sync.now();
  hub = createHub(drive); await sync.now(); await other.sync.now();
  assert.deepEqual([store.flows().items.map(({ name }) => name), other.names()], [["Mine"], ["Mine"]]);
});

test("the ready-made flow of 0.10.8 gives way too, after an upgrade", async () => {
  const place = account(), web = place(), home = temporary("upgraded");
  rename(web.store, FIRST, "Mine"); await web.sync.now();
  openStore(home, JSON.parse(readFileSync(new URL("fixtures/default-flow-0.10.8.json", import.meta.url), "utf8"))).close();
  const mac = place({ home, ready: readyFlows() });
  await mac.sync.now();
  assert.deepEqual(mac.names(), ["Mine"]);
});

test("another account on the same computer gets nothing until the person says yes", async () => {
  const drive = newDrive(), hub = createHub(drive), home = temporary("home"), store = openStore(home, ONE), inB = async () => (await hub.exchange("B", 0, [])).things.length;
  closing.push(() => store.close());
  let who = "A", asked = 0;
  const fetcher = async (url, { method, body }) => ({ ok: true, json: async () => (method === "POST" ? hub.exchange(who, ...Object.values(JSON.parse(body))) : {}) });
  const connected = () => writeFileSync(join(home, "account.json"), JSON.stringify({ url: "https://studio.example", secret: "s", account: who, email: `${who}@example.com` }));
  store.createMember({ name: "Secret" }); connected();
  assert.equal((await bringTogether(store, home, "A", { fetcher, ask: async () => { asked += 1; } })).problem, "");
  who = "B"; connected();
  const sync = store.sync({ connect: connectWith(home, { fetcher }) });
  await assert.rejects(sync.now(), /another account/);
  assert.deepEqual([sync.status().retry, asked, await inB()], [false, 0, 0]);
  assert.equal(await bringTogether(store, home, "B", { fetcher, ask: async () => false }), false);
  assert.deepEqual([readLink(home), await inB()], [null, 0]);
  connected();
  assert.equal((await bringTogether(store, home, "B", { fetcher, ask: async () => true })).problem, "");
  assert.equal(await inB(), 2);
  // An answer for someone else never comes in.
  who = "A"; await assert.rejects(sync.now(), /for another account/);
});

test("an answer lost on the way makes no copy, also when it was edited since", async () => {
  const hub = createHub(newDrive()), store = openStore(temporary("home"), ONE);
  closing.push(() => store.close());
  let lose = false, down = false;
  const sync = store.sync({ connect: () => ({ account: "user_1", exchange: async (...asked) => { if (down) throw new Error("down"); const answer = await hub.exchange("user_1", ...asked); if (lose) { lose = false; throw new Error("lost"); } return answer; } }) });
  await sync.now();
  rename(store, FIRST, "One"); lose = true; await assert.rejects(sync.now());
  assert.equal(sync.status().retry, true);
  // Then a try that does not even arrive, with something newer.
  rename(store, FIRST, "Two"); down = true; await assert.rejects(sync.now()); down = false; await sync.now();
  assert.deepEqual([store.flows().items.map(({ name }) => name), JSON.parse((await hub.exchange("user_1", 0, [])).things[0].body).flow.name], [["Two"], "Two"]);
});

test("something broken, too big or too many does not hold the rest, and says its name", async () => {
  const drive = newDrive(), hub = createHub(drive), place = account(drive), mac = place();
  await hub.exchange("user_1", 0, [["bad-1", "{}"], ["bad-2", "null"]].map(([id, body]) => ({ kind: "lesson", id, base: 0, body })));
  const agent = mac.store.flows().items[0].steps[0].agents[0];
  mac.store.createFlow({ ...mac.store.flows().items[0], name: "Big one", bench: Array.from({ length: 5 }, (_, at) => ({ ...agent, id: `big-${at}`, instructions: "x".repeat(190_000) })) });
  for (let at = 0; at < 250; at += 1) mac.store.createMember({ name: `M${at}` });
  await mac.sync.now();
  assert.deepEqual([mac.sync.status().problem, mac.sync.status().retry, mac.store.lessons().length], ['"Big one" is too big to keep in your account', false, 0]);
  const other = place(); await other.sync.now();
  assert.deepEqual([other.store.team().items.length, other.names().includes("Big one")], [250, false]);
  await mac.sync.now(); await other.sync.now();
  assert.equal(other.store.team().items.length, 250);
});

test("a project changed in both places waits for a choice, and on the web the save is refused", async () => {
  const place = account(), mac = place(), pro = place(), web = place({ passing: true }), project = mac.store.useProject({ path: temporary("project") });
  const name = ({ store }, value) => { const now = store.readProject(project.id); store.saveProject(project.id, { ...now, name: value }, now.rev); }, shown = ({ store }) => store.readProject(project.id).name;
  for (const { sync } of [mac, pro, web]) await sync.now();
  name(pro, "Theirs"); name(mac, "Mine"); name(web, "Web");
  await pro.sync.now(); await mac.sync.now();
  assert.deepEqual([shown(mac), mac.store.kept()], ["Theirs", [{ ...mac.store.kept()[0], project: project.id, name: "Theirs" }]]);
  await assert.rejects(web.sync.now(), /somewhere else/);
  // A second time, before the choice: both versions from here are still there.
  name(pro, "Theirs 2"); name(mac, "Mine 2"); await pro.sync.now(); await mac.sync.now();
  assert.equal(mac.store.kept().length, 2);
  const texts = () => mac.store.kept().map(({ id }) => id);
  mac.store.settleKept(texts()[0], false);
  assert.equal(shown(mac), "Theirs 2");
  name(mac, "Mine"); await mac.sync.now(); mac.store.settleKept(texts()[0], false); await mac.sync.now(); await pro.sync.now();
  assert.deepEqual([shown(mac), shown(pro), mac.store.kept()], ["Mine", "Mine", []]);
});

test("a shared copy that started over gets everything from the computer again", async () => {
  let hub = createHub(newDrive()); const store = openStore(temporary("home"), ONE), sync = store.sync({ connect: () => ({ account: "user_1", exchange: (...asked) => hub.exchange("user_1", ...asked) }) });
  closing.push(() => store.close());
  store.createMember({ name: "Ana" }); await sync.now();
  hub = createHub(newDrive()); await sync.now();
  assert.deepEqual([(await hub.exchange("user_1", 0, [])).things.length, store.team().items.length], [2, 1]);
  // Also when the new one already went further than this computer knew.
  hub = createHub(newDrive()); await hub.exchange("user_1", 0, Array.from({ length: 9 }, (_, at) => ({ kind: "member", id: `m${at}`, base: 0, body: JSON.stringify({ name: `M${at}` }) })));
  await sync.now();
  assert.deepEqual([(await hub.exchange("user_1", 0, [])).things.length, store.team().items.length], [11, 10]);
});

test("a page knows there is news also when the server let go of its room meanwhile", async () => {
  const place = account(), web = place({ passing: true }), mac = place();
  await mac.sync.now(); await web.sync.now();
  // Something of its own first, so a count and a number are not the same by chance.
  for (const name of ["One", "Two"]) { rename(web.store, FIRST, name); await web.sync.now(); }
  await mac.sync.now(); const ana = mac.store.createMember({ name: "Ana" }); await mac.sync.now(); await web.sync.now();
  const seen = web.sync.status().changed;
  const same = place({ passing: true }); await same.sync.now();
  assert.equal(same.sync.status().changed, seen);
  rename(mac.store, FIRST, "New"); await mac.sync.now();
  const again = place({ passing: true }); await again.sync.now();
  assert.notEqual(again.sync.status().changed, seen);
  mac.store.removeMember(ana.id); await mac.sync.now();
  const last = place({ passing: true }); await last.sync.now();
  assert.notEqual(last.sync.status().changed, again.sync.status().changed, "a deletion is news too");
});

test("on the web a request is kept whole or not at all, and a computer never deletes what an edit still needs", async () => {
  const place = account(), web = place({ passing: true, whole: true }), mac = place(), base = mac.store.flows().items[0];
  const ana = mac.store.createMember({ name: "Ana", instructions: "x".repeat(190_000) }), lesson = mac.store.addLesson({ member: ana.id, text: "First" });
  const flow = mac.store.createFlow({ ...base, name: "Uses", bench: Array.from({ length: 5 }, (_, at) => ({ id: `ana-${at}`, name: "Ana", member: ana.id })) });
  await mac.sync.now(); await web.sync.now();
  // Without her, each agent takes the instructions, and the flow does not fit anymore.
  web.store.removeMember(ana.id); await assert.rejects(web.sync.now(), /"Uses" is too big/);
  const again = place({ passing: true, whole: true }); await again.sync.now();
  assert.deepEqual([again.store.team().items.length, again.store.lessons().length], [1, 1]);
  mac.store.removeMember(ana.id); await mac.sync.now();
  const still = place({ passing: true }); await still.sync.now();
  assert.deepEqual([mac.sync.status().problem, still.store.team().items.length, still.store.lessons().length], ['"Uses" is too big to keep in your account', 1, 1]);

  const other = account(), one = other(), site = other({ passing: true, whole: true }), bia = one.store.createMember({ name: "Bia" }), used = one.store.createFlow({ ...base, name: "Uses", bench: [{ id: "bia", name: "Bia", member: bia.id }] });
  one.store.addLesson({ member: bia.id, text: "Keep me" });
  await one.sync.now(); await site.sync.now();
  rename(one.store, used.id, "Edited"); await one.sync.now();
  site.store.removeMember(bia.id); await assert.rejects(site.sync.now(), /somewhere else/);
  // The same on a computer: the edit wins, and she comes back with what she learned.
  const two = other(); await two.sync.now(); rename(one.store, used.id, "Edited again"); await one.sync.now();
  two.store.removeMember(bia.id); await two.sync.now(); await one.sync.now();
  for (const { store } of [one, two]) assert.deepEqual([store.team().items.map(({ name }) => name), store.lessons().map(({ text }) => text)], [["Bia"], ["Keep me"]]);
});

test("one thing that cannot go up holds only what it needs, and room can always be made", async () => {
  const drive = newDrive(), hub = createHub(drive, { mostThings: 5 }), store = openStore(temporary("home"), ONE), sync = store.sync({ connect: () => ({ account: "user_1", exchange: (...asked) => hub.exchange("user_1", ...asked) }) });
  closing.push(() => store.close());
  const team = Array.from({ length: 8 }, (_, at) => store.createMember({ name: `M${at}` })), there = async () => (await hub.exchange("user_1", 0, [])).things.filter(({ kind, body }) => kind === "member" && body).length;
  await sync.now(); assert.match(sync.status().problem, /does not fit/);
  const kept = new Set((await hub.exchange("user_1", 0, [])).things.map(({ id }) => id)), gone = team.filter(({ id }) => kept.has(id)).slice(0, 3);
  for (const { id } of gone) store.removeMember(id);
  await sync.now(); await sync.now();
  assert.deepEqual([store.team().items.length, await there()], [5, 5]);
  store.removeMember(store.team().items[0].id); await sync.now(); await sync.now();
  assert.deepEqual([sync.status().problem, await there()], ["", 4]);

  const place = account(), mac = place(), flow = mac.store.flows().items[0], other = mac.store.createMember({ name: "Other" }); await mac.sync.now();
  mac.store.createFlow({ ...flow, name: "Big one", bench: Array.from({ length: 5 }, (_, at) => ({ ...flow.steps[0].agents[0], id: `big-${at}`, instructions: "x".repeat(190_000) })) });
  mac.store.removeMember(other.id); await mac.sync.now();
  const pro = place(); await pro.sync.now();
  assert.deepEqual([mac.sync.status().problem, pro.store.team().items.length], ['"Big one" is too big to keep in your account', 0]);
});

/** The server on the web, which counts how many times it reads one thing. */
function counting(hub, ...one) {
  const records = openRecords(join(temporary("home"), "a.db")), count = { reads: 0 }, empty = { name: "Start", steps: [], bench: [] };
  const counted = (name) => (...asked) => { if (asked.join() === one.join()) count.reads += 1; return records[name](...asked); };
  closing.push(() => records.close());
  const sync = createSync({ records: { ...records, ...Object.fromEntries(["get", "last", "known", "list", "deletedAt"].map((name) => [name, counted(name)])) }, freeId: (kind) => kind, passing: true, starters: { [FIRST]: JSON.stringify({ flow: empty, agents: [] }) }, untouched: [], connect: () => ({ account: "user_1", exchange: (...asked) => hub.exchange("user_1", ...asked) }) });
  return { records, sync, count };
}
const sending = (hub, things) => hub.exchange("user_1", 0, things.map(([kind, id, body, base = 0, at]) => ({ kind, id, base, body: body && JSON.stringify(body), at })));

test("a teammate is read as many times for one agent as for hundreds", async () => {
  const readsWith = async (flows, agents) => {
    const hub = createHub(newDrive()), ids = Array.from({ length: agents }, (_, at) => `a${1000 + at}`), { records, sync, count } = counting(hub, "member", "ana");
    await sending(hub, [["member", "ana", { name: "Ana" }], ...Array.from({ length: flows }, (_, at) => ["flow", `f${at}`, { flow: { name: "F", steps: [], bench: ids }, agents: ids.map((id) => ({ id, name: "Ana", member: "ana" })) }])]);
    await sync.now();
    assert.equal(records.list("agent").length, flows * agents);
    return count.reads;
  };
  assert.equal(await readsWith(3, 100), await readsWith(1, 1));
});

test("things are read as many times when one thing comes back as when many do, each needed by the one before", async () => {
  const readsWith = async (length, ...one) => {
    const hub = createHub(newDrive()), { records, sync, count } = counting(hub, ...one), flow = (project) => ({ flow: { name: "F", steps: [], bench: [], project }, agents: [] });
    const project = (at, name) => ["project", `p${at}`, { name, flow: `f${at}`, base: { name: "F", steps: [], bench: [] }, changes: { agents: {}, added: [] } }];
    const chain = Array.from({ length }, (_, at) => [project(at, "P"), ["flow", `f${at}`, flow(at + 1 < length ? `p${at + 1}` : "")]]).flat();
    await sending(hub, [...chain, ["flow", "other", flow("")]]);
    await sync.now(); count.reads = 0;
    // All of it is deleted elsewhere, and the first project is edited there too.
    await sending(hub, chain.map(([kind, id], at) => (at ? [kind, id, null, at + 1] : [...project(0, "Edited"), 1])));
    await sync.now();
    assert.deepEqual([records.list("project").length, records.list("flow").length], [length, length + 1]);
    return count.reads;
  };
  // One flow, and all the flows and all the projects.
  for (const one of [["agent", "other"], ["flow"], ["project"]]) assert.equal(await readsWith(8, ...one), await readsWith(2, ...one), one.join(" "));
});

test("what was deleted at one moment is read once, however many projects come back", async () => {
  const at = "2026-01-01T00:00:00.000Z", readsWith = async (length) => {
    const hub = createHub(newDrive()), { records, sync, count } = counting(hub, "flow", at), many = (make) => Array.from({ length }, (_, one) => make(one)), empty = { name: "F", steps: [], bench: [] };
    const things = [...many((one) => ["project", `p${one}`, { name: "P", flow: "keep", base: empty, changes: { agents: {}, added: [] } }]), ...many((one) => ["flow", `f${one}`, { flow: { ...empty, project: `p${one}` }, agents: [] }])];
    await sending(hub, [...things, ["flow", "keep", { flow: empty, agents: [] }], ["member", "ana", { name: "Ana" }]]);
    await sync.now(); count.reads = 0;
    // All of it is deleted elsewhere, and each project has a new lesson there.
    await sending(hub, [...things.map(([kind, id], place) => [kind, id, null, place + 1, at]), ...many((one) => ["lesson", `l${one}`, { member: "ana", lesson: { text: "L", project: `p${one}`, addedAt: at } }])]);
    await sync.now();
    assert.deepEqual([records.list("project").length, records.list("flow").length], [length, length + 1]);
    return count.reads;
  };
  assert.deepEqual([await readsWith(2), await readsWith(8)], [1, 1]);
});

test("each agent and step counts in the size of an account, also in its pace, and what was saved before can stay, change and go", async () => {
  const drive = newDrive(), hub = createHub(drive, { mostBytes: 60_000 }), send = async (id, base, body, kind = "flow") => (await hub.exchange("user_1", 1e9, [{ kind, id, base, body: body && JSON.stringify(body) }]));
  const agents = (count) => Array.from({ length: count }, (_, at) => ({ id: `a${at}`, name: "" })), flow = (count, name = "F") => ({ flow: { name, steps: [{ id: "s", name: "", agents: [] }], bench: agents(count).map(({ id }) => id) }, agents: agents(count) });
  const bytes = async () => (await drive.read(["accounts/user_1"]))[0].bytes, sizes = (body, parts) => JSON.stringify(body).length + 500 * parts;
  // The first one is from before agents counted, in an account that is full.
  const old = JSON.stringify(flow(150));
  await drive.write([["accounts/user_1", { seq: 1, things: 1, gone: 0, bytes: 60_000, copy: "c" }], ["accounts/user_1/things/flow:old", { kind: "flow", id: "old", seq: 1, body: old }]]);
  assert.equal((await send("old", 1, flow(150, "G"))).done.length, 1);
  assert.equal((await send("old", 2, flow(151, "G"))).full.length, 1);
  assert.equal((await send("old", 2, null)).done.length, 1);
  assert.equal(await bytes(), 0);
  assert.equal((await send("new", 0, flow(120))).full.length, 1);
  const [a] = agents(1), project = { name: "P", flow: "new", base: { name: "F", steps: [{ id: "s", name: "", agents: [a] }], bench: [{ ...a, id: "b" }] }, changes: { agents: { a0: {} }, added: [{ ...a, id: "c" }], layout: { steps: [{ id: "s", name: "", agents: [] }], bench: [], seen: [] } } };
  await send("new", 0, flow(50)); await send("p", 0, project, "project"); await send("ana", 0, { name: "Ana" }, "member");
  assert.equal(await bytes(), sizes(flow(50), 51) + sizes(project, 6) + sizes({ name: "Ana" }, 0));
  const { sync } = counting(hub); await sync.now();
  assert.equal(sync.size(), await bytes());
});

test("a project counts the same whichever way its empty parts are written", () => {
  const agent = { id: "a", name: "" }, base = { name: "F", steps: [{ id: "s", name: "", agents: [agent] }] }, parts = (project) => { const text = JSON.stringify({ name: "P", flow: "f", ...project }); assert.equal(faultIn("project", text), "", text); return (sizeOf("project", text) - text.length) / 500; };
  for (const empty of [undefined, null]) for (const changes of [empty, { agents: empty }, { added: empty }, { layout: empty }, { agents: empty, added: empty, layout: empty }]) assert.equal(parts({ base: { ...base, bench: empty }, changes }), 2);
  for (const layout of [undefined, null, false, 0, ""]) for (const agents of [undefined, null]) assert.equal(parts({ base, changes: { agents, layout, added: [{ ...agent, id: "b" }, { ...agent, id: "c" }] } }), 4);
  for (const added of [undefined, null]) assert.equal(parts({ base, changes: { agents: { a: {} }, added } }), 3);
});

test("what was deleted for another reason stays deleted when a teammate comes back", async () => {
  const place = account(), mac = place(), pro = place(), base = mac.store.flows().items[0], ana = mac.store.createMember({ name: "Ana" }), old = mac.store.useProject({ path: temporary("old") });
  const flow = mac.store.createFlow({ ...base, name: "Uses", bench: [{ id: "ana", name: "Ana", member: ana.id }] }), [wrong] = ["Wrong", "Good"].map((text) => mac.store.addLesson({ member: ana.id, text }));
  mac.store.addLesson({ member: ana.id, text: "Of the project", project: old.id });
  await mac.sync.now(); await pro.sync.now(); const wait = () => new Promise((done) => setTimeout(done, 5));
  pro.store.removeLesson(wrong.id); await pro.sync.now(); await wait();
  pro.store.removeProject(old.id); await pro.sync.now(); await wait();
  pro.store.removeMember(ana.id); await pro.sync.now();
  rename(mac.store, flow.id, "Edited"); await mac.sync.now(); await pro.sync.now(); await mac.sync.now();
  for (const { store } of [mac, pro]) assert.deepEqual([store.team().items.map(({ name }) => name), store.lessons().map(({ text }) => text), store.projects().items.length], [["Ana"], ["Good"], 0]);
});

test("on the web a teammate with very many lessons can be removed", async () => {
  const place = account(), mac = place(), web = place({ passing: true, whole: true }), ana = mac.store.createMember({ name: "Ana" });
  for (let at = 0; at < 1000; at += 1) mac.store.addLesson({ member: ana.id, text: `L${at}` });
  await mac.sync.now(); await web.sync.now();
  web.store.removeMember(ana.id); await web.sync.now(); await mac.sync.now();
  assert.deepEqual([mac.store.team().items.length, mac.store.lessons().length], [0, 0]);
});

test("a big removal the account has no room for takes no lesson with it", async () => {
  const hub = createHub(newDrive(), { mostBytes: 700_000 }), place = (passing) => {
    const store = openStore(temporary("home"), ONE); closing.push(() => store.close());
    return { store, sync: store.sync({ passing, connect: () => ({ account: "user_1", exchange: (since, changes) => hub.exchange("user_1", since, changes, { whole: passing }) }) }) };
  };
  const mac = place(false), base = mac.store.flows().items[0], ana = mac.store.createMember({ name: "Ana", instructions: "z".repeat(15_000) });
  // Each flow takes over what she knew, so removing her makes them all bigger.
  for (let at = 0; at < 8; at += 1) mac.store.createFlow({ ...base, name: `F${at}`, bench: Array.from({ length: 6 }, (_, one) => ({ id: `a${one}`, name: "Ana", member: ana.id })) });
  for (let at = 0; at < 600; at += 1) mac.store.addLesson({ member: ana.id, text: `L${at}` });
  await mac.sync.now(); assert.equal(mac.sync.status().problem, "");
  const web = place(true); await web.sync.now(); web.store.removeMember(ana.id);
  await assert.rejects(web.sync.now(), /does not fit/);
  const again = place(true); await again.sync.now(); await mac.sync.now();
  for (const { store } of [again, mac]) assert.deepEqual([store.team().items.length, store.lessons().length], [1, 600]);
});

test("a teammate stays deleted when a flow that let them go before could not go up", async () => {
  const hub = createHub(newDrive(), { mostBytes: 200_000 }), place = () => {
    const store = openStore(temporary("home"), ONE); closing.push(() => store.close());
    return { store, sync: store.sync({ connect: () => ({ account: "user_1", exchange: (...asked) => hub.exchange("user_1", ...asked) }) }) };
  };
  const mac = place(), pro = place(), base = mac.store.flows().items[0], ana = mac.store.createMember({ name: "Ana" });
  const flow = mac.store.createFlow({ ...base, name: "Uses", bench: [{ id: "ana", name: "Ana", member: ana.id }] });
  await mac.sync.now(); await pro.sync.now();
  const now = mac.store.flows().items.find(({ id }) => id === flow.id); mac.store.saveFlow(flow.id, { ...now, bench: Array.from({ length: 12 }, (_, at) => ({ id: `b${at}`, name: "Big", instructions: "y".repeat(19_000) })) }, now.rev);
  await mac.sync.now(); assert.match(mac.sync.status().problem, /does not fit/);
  mac.store.removeMember(ana.id);
  for (const { sync } of [mac, pro, pro, mac]) await sync.now();
  assert.equal(mac.store.team().items.length, 0);
});

test("a lesson comes back when its teammate and its project were deleted one after the other", async () => {
  const place = account(), mac = place(), pro = place(), ana = mac.store.createMember({ name: "Ana" }), project = mac.store.useProject({ path: temporary("project") });
  const [, edited] = ["One", "Two"].map((text) => mac.store.addLesson({ member: ana.id, text, project: project.id }));
  await mac.sync.now(); await pro.sync.now();
  mac.store.removeMember(ana.id); await new Promise((done) => setTimeout(done, 5)); mac.store.removeProject(project.id); await mac.sync.now();
  const there = pro.store.lessons().find(({ id }) => id === edited.id); pro.store.saveLesson(edited.id, { ...there, text: "Two, better" }, there.rev); await pro.sync.now();
  assert.deepEqual([pro.store.lessons().map(({ text }) => text).sort(), pro.store.projects().items.length], [["One", "Two, better"], 1]);
});

test("a computer that was disconnected on the web can connect again", async () => {
  const home = temporary("home"), link = (secret) => writeFileSync(join(home, "account.json"), JSON.stringify({ url: "https://studio.example", secret, account: "user_1", email: "me@example.com" }));
  const answer = (status) => async () => ({ ok: status === 200, status, json: async () => ({}) });
  link("a"); assert.equal((await stillConnected(home, { fetcher: answer(200) })).email, "me@example.com");
  assert.equal(await stillConnected(home, { fetcher: answer(401) }), null); assert.equal(readLink(home), null);
  link("a"); assert.ok(await stillConnected(home, { fetcher: answer(503) }), "a bad moment disconnects nobody");
});

test("a big deletion stays a deletion, also for a place that looks in the middle of it", async () => {
  const hub = createHub(newDrive()), stores = [0, 1].map(() => openStore(temporary("home"), ONE)), trips = { after: null };
  closing.push(...stores.map((store) => () => store.close()));
  const [one, two] = stores.map((store, at) => store.sync({ connect: () => ({ account: "user_1", exchange: async (...asked) => { const answer = await hub.exchange("user_1", ...asked); if (!at) await trips.after?.(); return answer; } }) }));
  const ana = stores[0].createMember({ name: "Ana" });
  for (let at = 0; at < 250; at += 1) stores[0].addLesson({ member: ana.id, text: `L${at}` });
  await one.now(); await two.now(); assert.equal(stores[1].lessons().length, 250);
  stores[0].removeMember(ana.id); trips.after = () => two.now(); await one.now(); trips.after = null;
  await two.now(); await one.now();
  for (const store of stores) assert.deepEqual([store.team().items.length, store.lessons().length], [0, 0]);
});

test("a teammate of a flow the project left behind can be removed, and a starter flow deleted before the login stays deleted", async () => {
  const place = account(), mac = place(), late = place(), base = mac.store.flows().items[0], ana = mac.store.createMember({ name: "Ana" });
  const shared = mac.store.createFlow({ ...base, name: "Shared", bench: [{ id: "ana", name: "Ana", member: ana.id }] }), project = mac.store.useProject({ path: temporary("project"), flow: shared.id });
  const own = mac.store.createFlow({ ...base, name: "Own" }, project.id); mac.store.saveProject(project.id, { ...project, flow: own.id }, project.rev);
  mac.store.removeMember(ana.id); mac.store.removeFlow(FIRST);
  await mac.sync.now(); await late.sync.now(); await mac.sync.now();
  for (const { store, names } of [mac, late]) assert.deepEqual([store.team().items.length, names()], [0, ["Own", "Shared"]]);
});

test("an agent removed from a flow is removed everywhere, and the same save twice is one", async () => {
  const place = account(), mac = place(), pro = place(), project = mac.store.useProject({ path: temporary("project") }), ana = mac.store.createMember({ name: "Ana" });
  await mac.sync.now(); await pro.sync.now();
  const flow = mac.store.flows().items[0], [gone] = flow.steps[0].agents;
  mac.store.saveFlow(FIRST, { ...flow, steps: flow.steps.slice(1) }, flow.rev); await mac.sync.now(); await pro.sync.now();
  assert.doesNotMatch(JSON.stringify(pro.store.flows().items), new RegExp(`"id":"${gone.id}"`));
  const now = mac.store.readProject(project.id), change = { ...now, name: "New" };
  assert.equal(mac.store.saveProject(project.id, change, now.rev).rev, mac.store.saveProject(project.id, change, now.rev).rev);
  assert.throws(() => mac.store.saveProject(project.id, { ...now, name: "Other" }, now.rev), /another window/);
  assert.equal(mac.store.saveMember(ana.id, { ...ana, about: "x" }, ana.rev).rev, mac.store.saveMember(ana.id, { ...ana, about: "x" }, ana.rev).rev);
  assert.throws(() => mac.store.saveMember(ana.id, { ...ana, about: "y" }, ana.rev), /another window/);
});

test("an account that is deleted takes nothing that was on its way, and never what comes after", async () => {
  const drive = newDrive(), hub = createHub(drive), body = JSON.stringify({ name: "Ana" }), change = (id, base = 0, text = body) => ({ kind: "member", id, base, body: text });
  const left = async (account = "user_1") => (await drive.after(`accounts/${account}/things`, 0)).map(({ id }) => id).sort(), born = Date.now() - 1000;
  await hub.exchange("user_1", 0, Array.from({ length: 450 }, (_, at) => change(`m${at}`)), { born }); await hub.exchange("user_1", 0, Array.from({ length: 450 }, (_, at) => change(`n${at}`)), { born });
  await hub.exchange("user_2", 0, [change("ana")], { born });
  for (const [mark, account] of [["a", "user_1"], ["b", "user_2"]]) await hub.addComputer(mark, { account, email: "me@example.com", name: "Mac", at: new Date(born).toISOString() }, born);
  await hub.close("user_1", born); const closed = await hub.closed("user_1");
  for (const whole of [true, false]) await assert.rejects(hub.exchange("user_1", 0, [change("late")], { whole, born }), /was deleted/);
  await assert.rejects(hub.exchange("user_1", 900, [], { born }), /was deleted/);
  assert.match(await hub.addComputer("c", { account: "user_1", email: "me@example.com", name: "", at: new Date().toISOString() }, born), /was deleted/);
  assert.equal((await left()).length, 900);

  // Another server goes on from where this one stopped, and two at the same time do no harm.
  await Promise.all([createHub(drive).clearAll(), hub.clear("user_1")]);
  assert.deepEqual([await left(), await left("user_2"), await hub.computers("user_1"), (await hub.computers("user_2")).length], [[], ["ana"], [], 1]);

  // The same id comes back in the new account. What is late to delete the old one leaves it alone.
  const after = closed + 1, [counter] = await drive.read(["accounts/user_1"]);
  assert.equal((await hub.exchange("user_1", 0, [change("m1")], { born: after })).done.length, 1);
  const [now] = await drive.read(["accounts/user_1"]);
  await drive.write([["accounts/user_1", { ...counter, seq: now.seq, left: "yes", upTo: 900 }]]); await hub.clearAll();
  assert.deepEqual(await left(), ["m1"]);
  // Asked again by a visit from before, it deletes nothing of the new one.
  await hub.close("user_1", born); await hub.clear("user_1"); assert.deepEqual([await left(), await hub.closed("user_1")], [["m1"], closed]);
  await assert.rejects(hub.exchange("user_1", 0, [change("late")], { born }), /was deleted/);
});

test("deleting an account goes on after Firestore fails, whatever failed, and one that fails stops no other", async () => {
  const real = memoryDrive(), broken = { write: "", after: "" }, body = JSON.stringify({ name: "Ana" }), born = Date.now() - 1000;
  const drive = { ...real, async write(writes) { const done = await real.write(writes); if (broken.write && writes[0][0] === broken.write) { broken.write = ""; throw new Error("no answer"); } return done; }, after: async (folder, since) => { if (broken.after && folder.includes(broken.after)) throw new Error("not now"); return real.after(folder, since); } };
  const hub = createHub(drive), left = async (account) => (await real.after(`accounts/${account}/things`, 0)).length;
  for (const account of ["a", "b"]) await hub.exchange(account, 0, [{ kind: "member", id: "ana", base: 0, body }], { born });
  // The closing went in and only its answer was lost.
  broken.write = "accounts/a"; await hub.close("a", born); await hub.close("b", born);
  assert.deepEqual([hub.wasClosed("a", born), hub.wasClosed("a", Date.now() + 1000)], [true, false]);
  broken.after = "accounts/a/"; await hub.clearAll(); assert.deepEqual([await left("a"), await left("b")], [1, 0]);
  // A computer that was being connected meanwhile, and could not be looked at again.
  await real.write([["computers/late", { account: "a", email: "", name: "", at: new Date(Date.now() + 1000).toISOString(), born }]]);
  broken.after = ""; await hub.clearAll(); assert.deepEqual([await left("a"), (await hub.computers("a")).length], [0, 0]);
});

test("a deletion waits for a clean-up that looked too early, and the listener goes when its pass is over", async () => {
  const real = memoryDrive(), forgotten = [], born = Date.now() - 1000; let slow = null, fails = true;
  const drive = { ...real, async read(paths) { const found = await real.read(paths); if (slow) { const wait = slow; slow = null; await wait; } return found; }, async forget(account) { if (fails) throw new Error("not now"); forgotten.push(account); } };
  const hub = createHub(drive), left = async () => (await real.after("accounts/a/things", 0)).length;
  await hub.exchange("a", 0, [{ kind: "member", id: "ana", base: 0, body: JSON.stringify({ name: "Ana" }) }], { born });
  let go; slow = new Promise((done) => { go = done; }); const early = hub.clear("a"); await new Promise((done) => setImmediate(done));
  await hub.close("a", born); const mine = hub.clear("a"), other = hub.clear("a"); go(); await Promise.all([early, mine, other]); assert.equal(await left(), 0);
  await hub.clearAll(); const [counter] = await real.read(["accounts/a"]); assert.equal(counter.heard, "yes");
  await real.write([["accounts/a", { ...counter, closed: Date.now() - 2 * 60 * 60_000 }]]);
  await hub.clearAll(); assert.deepEqual(forgotten, []); fails = false; await hub.clearAll(); await hub.clearAll();
  assert.deepEqual([forgotten, (await real.read(["accounts/a"]))[0].heard], [["a"], undefined]);
});

test("a computer that connects again to a deleted account brings its things back, and the web never does", async () => {
  const drive = newDrive(), hub = createHub(drive), when = { born: Date.now() - 1000 }, place = (passing) => {
    const store = openStore(temporary("home"), ONE); closing.push(() => store.close());
    return { store, sync: store.sync({ passing, connect: () => ({ account: "user_1", exchange: (since, changes) => hub.exchange("user_1", since, changes, { whole: passing, born: when.born }) }) }) };
  };
  const mac = place(false), web = place(true); mac.store.createMember({ name: "Ana" });
  await mac.sync.now(); await web.sync.now();
  await hub.close("user_1", when.born); when.born = await hub.closed("user_1") + 1; await hub.clear("user_1");
  await assert.rejects(web.sync.now(), (error) => error.stale); assert.equal((await drive.after("accounts/user_1/things", 0)).length, 0);
  await mac.sync.now(); const fresh = place(true); await fresh.sync.now();
  assert.deepEqual([mac.sync.status().problem, mac.store.team().items.length, fresh.store.team().items.length], ["", 1, 1]);
});

test("the computers of an account are only its own, also in Firestore", async () => {
  const drive = newDrive(), hub = createHub(drive);
  for (const [mark, account] of [["a", "user_1"], ["b", "user_2"], ["c", "user_1"]]) await hub.addComputer(mark, { account, email: "", name: mark, at: "" });
  await hub.removeComputer("c", "user_1");
  assert.deepEqual([(await hub.computers("user_1")).map(({ id, name }) => [id, name]), await hub.computer("c"), (await hub.addComputer("c", { account: "user_2", email: "", name: "", at: "" }))], [[["a", "a"]], null, "This link was already used. Run toscanini login again."]);
  const asked = [], fake = firestoreDrive({ project: "p", emulator: "x", fetcher: async (url, { body }) => { asked.push(JSON.parse(body)); return { ok: true, json: async () => [] }; } });
  await fake.where("computers", "account", "user_1");
  assert.deepEqual(asked[0].structuredQuery.where.fieldFilter, { field: { fieldPath: "account" }, op: "EQUAL", value: { stringValue: "user_1" } });
  const paths = [], inside = firestoreDrive({ project: "p", emulator: "x", fetcher: async (url, { body }) => { paths.push([url.split("/documents")[1], JSON.parse(body).structuredQuery.from]); return { ok: true, json: async () => [] }; } });
  await inside.where("computers", "account", "user_1"); await inside.where("accounts/user_1/things", "kind", "project"); await inside.after("accounts/user_1/things", 0);
  assert.deepEqual(paths, [[":runQuery", [{ collectionId: "computers" }]], ...Array(2).fill(["/accounts/user_1:runQuery", [{ collectionId: "things" }]])]);
});

test("the projects of an account are only its own, without the ones that are gone", async () => {
  const hub = createHub(newDrive()), put = (account, id, base, body) => hub.exchange(account, 0, [{ kind: "project", id, base, body }]);
  await put("user_1", "b", 0, '{"name":"Shop"}'); await put("user_1", "a", 0, '{"name":"Blog"}'); await put("user_1", "c", 0, '{"name":"Old"}'); await put("user_1", "c", 3, null); await put("user_2", "d", 0, '{"name":"Theirs"}');
  assert.deepEqual(await hub.projects("user_1"), [{ id: "a", name: "Blog" }, { id: "b", name: "Shop" }]);
});

test("two places never lose something written between the numbers", async () => {
  const drive = memoryDrive(), write = drive.write, hub = createHub(drive), put = (id) => hub.exchange("user_1", 0, [{ kind: "member", id, base: 0, body: "1" }]);
  let open, first = true; const gate = new Promise((done) => (open = done));
  drive.write = async (writes) => { if (first) { first = false; await gate; } return write(writes); };
  const slow = put("a"); const { things } = await put("b"); open(); await slow;
  assert.deepEqual((await hub.exchange("user_1", things.at(-1).seq, [])).things.map(({ id }) => id), ["a"]);
});

test("login waits when the server is busy, and only talks over https without following anyone", async () => {
  await assert.rejects(login(temporary("home"), { url: "http://studio.example" }), /https/);
  const answers = [429, 503, 401, 200], asked = [], notes = [], home = temporary("home");
  const fetcher = async (url, options) => { asked.push(options.redirect); const status = answers.shift(); return { ok: status === 200, status, json: async () => (status === 200 ? { account: "user_1", email: "me@example.com" } : { error: "wait" }) }; };
  assert.equal((await login(home, { url: "https://studio.example", wait: 0, fetcher, note: (text) => notes.push(text) })).email, "me@example.com");
  assert.deepEqual([asked, notes], [Array(4).fill("error"), ["wait"]]);
  await assert.rejects(login(home, { url: "https://studio.example", wait: 0, tries: 2, fetcher: async () => { throw new Error("no"); } }), /could not be reached/);
});

test("the Firebase key signs in to Google and is never repeated in a message", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  const text = (value) => Buffer.from(JSON.stringify(value)).toString("base64"), good = { project_id: "p", client_email: "a@p.example", private_key: privateKey };
  for (const bad of ["not base64 of json: secret-thing", text({ ...good, private_key: "" })]) assert.throws(() => readCredentials(bad), (error) => !error.message.includes("secret-thing") && /credentials/.test(error.message));
  const asked = [], fetcher = async (url, { headers, body }) => { asked.push([url, headers?.Authorization, body]); return url.includes("oauth2") ? { ok: true, json: async () => ({ access_token: "t", expires_in: 3600 }) } : { ok: true, json: async () => [] }; };
  const drive = firestoreDrive({ ...readCredentials(text(good)), fetcher });
  await drive.read(["a/b"]); await drive.read(["a/b"]);
  assert.deepEqual(asked.map(([url]) => new URL(url).host), ["oauth2.googleapis.com", "firestore.googleapis.com", "firestore.googleapis.com"]);
  assert.equal(asked[1][1], "Bearer t");
  const claim = JSON.parse(Buffer.from(new URLSearchParams(asked[0][2]).get("assertion").split(".")[1], "base64url"));
  assert.deepEqual([claim.iss, claim.scope], ["a@p.example", "https://www.googleapis.com/auth/datastore"]);
});

test("a page hears its own account with a short token, and asks again only for what it does not have", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const given = { project: "p", email: "a@p.example", key: privateKey.export({ type: "pkcs8", format: "pem" }) };
  assert.equal(createHub(firestoreDrive(given)).pass("user_1"), null);
  const { token, ...pass } = createHub(firestoreDrive({ ...given, apiKey: "public" })).pass("user_1"), [head, body, mark] = token.split(".");
  assert.deepEqual(pass, { project: "p", apiKey: "public", path: "accounts/user_1" });
  assert.ok(verify("RSA-SHA256", Buffer.from(`${head}.${body}`), publicKey, Buffer.from(mark, "base64url")));
  const { uid, iss, sub, iat, exp } = JSON.parse(Buffer.from(body, "base64url"));
  assert.deepEqual([uid, iss, sub, exp - iat], ["user_1", given.email, given.email, 3600]);

  let trips = 0;
  const hub = createHub(memoryDrive()), store = openStore(temporary("home"), ONE);
  closing.push(() => store.close());
  const sync = store.sync({ connect: () => ({ account: "user_1", exchange: (...asked) => { trips += 1; return hub.exchange("user_1", ...asked); } }) });
  store.createMember({ name: "Ana" });
  await sync.now();
  const before = trips;
  await sync.upTo(1); assert.equal(trips, before);
  await sync.upTo(99); assert.equal(trips, before + 1);
});

test("the rules let an account follow its own number, and nothing else", { skip: !emulator && "needs the Firestore emulator" }, async () => {
  const project = `demo-${randomBytes(4).toString("hex")}`, root = `http://${emulator}/v1/projects/${project}/databases/(default)/documents`;
  const rules = await fetch(`http://${emulator}/emulator/v1/projects/${project}:securityRules`, { method: "PUT", body: JSON.stringify({ rules: { files: [{ name: "firestore.rules", content: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8") }] } }) });
  assert.equal(rules.status, 200);
  const drive = firestoreDrive({ project, emulator }), hub = createHub(drive), body = JSON.stringify({ name: "Ana" });
  for (const account of ["user_1", "user_2"]) await hub.exchange(account, 0, [{ kind: "member", id: "ana", base: 0, body }]);
  await hub.addComputer("mark", { account: "user_1", email: "me@example.com", name: "", at: "" });
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url"), now = Math.floor(Date.now() / 1000);
  const tokenOf = (uid) => `${part({ alg: "none", typ: "JWT" })}.${part({ iss: `https://securetoken.google.com/${project}`, aud: project, sub: uid, user_id: uid, iat: now, exp: now + 3600, auth_time: now, firebase: { sign_in_provider: "custom", identities: {} } })}.`;
  const as = async (uid, path, options = {}) => (await fetch(`${root}${path}`, { ...options, headers: { "Content-Type": "application/json", ...(uid ? { Authorization: `Bearer ${tokenOf(uid)}` } : {}) } })).status;
  assert.equal(await as("user_1", "/accounts/user_1"), 200);
  const seq = { method: "PATCH", body: JSON.stringify({ fields: { seq: { integerValue: "9" } } }) };
  const refused = [["user_2", "/accounts/user_1"], [null, "/accounts/user_1"], ["user_1", "/accounts"], ["user_1", "/accounts/user_1/things"], ["user_1", "/accounts/user_1/things/member:ana"], ["user_1", "/accounts/user_2/things/member:ana"], ["user_1", "/computers/mark"], ["user_1", "/accounts/user_1", seq], ["user_1", "/accounts/user_2", seq], ["user_1", "/accounts/user_1", { method: "DELETE" }]];
  for (const [uid, path, options] of refused) assert.equal(await as(uid, path, options), 403, `${uid} ${options?.method ?? "GET"} ${path}`);
});

/** A version from before `around` keeps everything of a flow but that. */
const without = (value, ...keys) => JSON.parse(JSON.stringify(value, (key, inside) => (keys.includes(key) ? undefined : inside)));
const before0110 = (value) => without(value, "around", "before", "after", "blocks", "rounds"), as0110 = (value) => without(value, "blocks", "rounds");

test("the shared copy puts back what an earlier version leaves out, always from the last one", async () => {
  const hub = createHub(newDrive()), place = () => { const store = openStore(temporary("home")); closing.push(() => store.close()); return { store, sync: store.sync({ connect: () => ({ account: "a", exchange: (since, changes) => hub.exchange("a", since, changes) }) }) }; };
  const here = place(), there = place(), edit = (store, change) => { const flow = store.flows().items.find(({ id }) => id === mine); change(flow); store.saveFlow(mine, flow, flow.rev); };
  const step = (id, more = {}) => ({ id, name: id, kind: "custom", mode: "together", agents: [{ id: `${id}er`, name: id, color: "#000000", face: "plain", about: "", skill: null, skills: {}, when: {}, edits: false, onReject: "ask", instructions: "", rules: [], ...(id === "build" ? { before: { text: "Mine." } } : {}) }], ...more });
  const mine = here.store.createFlow({ schemaVersion: 1, name: "Mine", about: "", origin: "", steps: [step("build", { after: { check: "old" } }), step("qa")], bench: [] }).id;
  await here.sync.now(); await there.sync.now();
  edit(there.store, (flow) => { flow.steps[0].after = { check: "new" }; }); await there.sync.now();
  // The earlier version renames it, from the last one.
  const shared = async () => (await hub.exchange("a", 0, [])).things.find(({ kind, id }) => kind === "flow" && id === mine);
  const last = await shared(), old = before0110(JSON.parse(last.body)); old.flow.name = "Renamed";
  const answer = await hub.exchange("a", last.seq, [{ kind: "flow", id: mine, base: last.seq, body: JSON.stringify(old) }]);
  assert.ok(answer.things[0].seq > answer.done[0].seq, "whoever sent it gets it back whole");
  assert.ok(answer.done[0].seq > last.seq, "each of the two has a number of its own"); assert.equal(answer.seq, answer.things[0].seq);
  await here.sync.now(); await there.sync.now();
  for (const { store } of [here, there]) {
    const flow = store.flows().items.find(({ id }) => id === mine);
    assert.deepEqual([flow.name, flow.steps[0].after, flow.steps[0].agents[0].before], ["Renamed", { check: "new" }, { text: "Mine." }]);
  }
  assert.deepEqual(here.store.flows().items.map(({ name }) => name).sort(), ["Renamed", "Small Team", "Toscanini Flow"], "no copies");
  // Taken away on purpose, it stays away.
  edit(here.store, (flow) => { delete flow.steps[0].after; delete flow.steps[0].agents[0].before; }); await here.sync.now(); await there.sync.now();
  assert.equal(there.store.flows().items.find(({ id }) => id === mine).steps[0].after, undefined);
});

test("what is taken away in the page stays away, although the page does not know the mark", async () => {
  const hub = createHub(newDrive()), store = openStore(temporary("home")); closing.push(() => store.close());
  const sync = store.sync({ connect: () => ({ account: "a", exchange: (since, changes) => hub.exchange("a", since, changes) }) });
  const flow = store.flows().items[0], page = before0110(flow), withIt = structuredClone(page); withIt.steps[2].after = { check: "mine" };
  const first = store.saveFlow(flow.id, page, flow.rev), second = store.saveFlow(flow.id, withIt, first.rev, true); await sync.now();
  store.saveFlow(flow.id, page, second.rev, true); await sync.now(); await sync.now();
  assert.equal(store.flows().items[0].steps.some((step) => step.after), false);
  const now = store.flows().items[0], base = { ...now, steps: withIt.steps };
  store.saveFlow(flow.id, base, now.rev, true);
  const project = store.createProject({ name: "Shop", path: temporary("shop"), areas: [], types: null, flow: flow.id }); await sync.now();
  const layout = { steps: page.steps.map((step) => ({ ...step, agents: step.agents.map(({ id }) => id) })), bench: [], seen: [] };
  store.saveProject(project.id, { ...project, changes: { ...project.changes, layout } }, project.rev, true); await sync.now(); await sync.now();
  assert.equal(store.projects().items[0].changes.layout.steps.some((step) => step.after), false);
  // Undo of "Update this project" takes back a flow from before the mark.
  const saved = store.projects().items[0];
  store.saveProject(project.id, { ...saved, base: before0110(saved.base), changes: project.changes }, saved.rev, true); await sync.now(); await sync.now();
  assert.equal(store.projects().items[0].base.steps.some((step) => step.after), false);
});

test("an earlier version that moves the steps of a project does not take away what comes after them", async () => {
  const hub = createHub(newDrive()), steps = (more) => ["build", "qa"].map((id) => ({ id, name: id, kind: "custom", mode: "together", agents: [], ...(more && id === "build" ? { after: { tests: true } } : {}) }));
  const value = { name: "Shop", areas: [], types: null, flow: "one", base: { schemaVersion: 1, name: "F", about: "", origin: "", icon: "path", color: "#000000", types: [], steps: steps(true), bench: [], around: true }, changes: { agents: {}, added: [] } };
  const send = (seq, one) => hub.exchange("a", seq, [{ kind: "project", id: "shop", base: seq, body: JSON.stringify(one) }]);
  const { done: [{ seq }] } = await send(0, value), old = before0110(value); old.changes.layout = { steps: steps().reverse(), bench: [] };
  const back = JSON.parse((await send(seq, old)).things[0].body);
  assert.deepEqual(back.changes.layout.steps.map(({ id, after }) => [id, after]), [["qa", undefined], ["build", { tests: true }]]);
});

test("a flow the person already has gets nothing before or after by itself, on a new computer or on the web", async () => {
  const hub = createHub(newDrive()), old = openStore(temporary("old"), before0110(JSON.parse(readFileSync(new URL("../studio/data/default-flow.json", import.meta.url), "utf8")))); closing.push(() => old.close());
  const connect = () => ({ account: "a", exchange: (since, changes) => hub.exchange("a", since, changes) }), sync = old.sync({ connect });
  rename(old, FIRST, "My own"); await sync.now();
  for (const passing of [false, true]) {
    const store = openStore(temporary("new")), one = store.sync({ connect, passing }); closing.push(() => store.close());
    await one.now(); await one.now(); await sync.now();
    for (const place of [store, old]) assert.deepEqual(place.flows().items.map(({ name, steps }) => [name, steps.some((step) => step.after)]), [["My own", false]]);
  }
});

test("the ready-made flow of 0.10.7 to 0.10.9 gives way after an upgrade", async () => {
  const place = account(), web = place(), home = temporary("upgraded"), flow = JSON.parse(readFileSync(new URL("../studio/data/default-flow.json", import.meta.url), "utf8"));
  rename(web.store, FIRST, "Edited on the web"); await web.sync.now();
  for (const step of flow.steps) delete step.after;
  openStore(home, as0110(flow)).close();
  const mac = place({ home }); await mac.sync.now();
  assert.deepEqual(mac.names(), ["Edited on the web"]);
});

test("a project that goes to another flow takes nothing from the first one", async () => {
  const hub = createHub(newDrive()), base = (tests) => ({ schemaVersion: 1, name: "F", about: "", origin: "", icon: "path", color: "#000000", types: [], steps: [{ id: "build", name: "Build", kind: "build", mode: "together", agents: [], ...(tests ? { after: { tests: true } } : {}) }], bench: [], ...(tests ? { around: true } : {}) });
  const body = (flow, tests) => JSON.stringify({ name: "Shop", areas: [], types: null, flow, base: base(tests), changes: { agents: {}, added: [] } });
  const send = (seq, value) => hub.exchange("a", seq, [{ kind: "project", id: "shop", base: seq, body: value }]);
  const { done: [{ seq }] } = await send(0, body("one", true)), { things } = await send(seq, body("two", false));
  assert.equal(JSON.parse(things[0].body).base.steps[0].after, undefined);
});

test("an earlier version that saves a project does not take away how its tests run", async () => {
  const hub = createHub(newDrive()), tests = [{ dir: "/", command: "make test" }], old = { name: "Shop", areas: [], types: null, flow: "one", base: { schemaVersion: 1, name: "F", about: "", origin: "", icon: "path", color: "#000000", types: [], steps: [], bench: [] }, changes: { agents: {}, added: [] } };
  const send = (seq, value) => hub.exchange("a", seq, [{ kind: "project", id: "shop", base: seq, body: JSON.stringify(value) }]);
  const out = { areas: [], tests: [{ dir: "web", command: "x" }] }, { done: [{ seq }] } = await send(0, { ...old, tests, out }), back = JSON.parse((await send(seq, { ...old, name: "Other" })).things[0].body);
  assert.deepEqual([back.name, back.tests, back.out], ["Other", tests, out]);
  // Also in a project where nobody said how the tests run.
  const { done: [{ seq: next }] } = await hub.exchange("a", seq + 5, [{ kind: "project", id: "two", base: 0, body: JSON.stringify({ ...old, out }) }]), again = await hub.exchange("a", next, [{ kind: "project", id: "two", base: next, body: JSON.stringify(old) }]);
  assert.deepEqual(JSON.parse(again.things[0].body).out, out);
});

// ---- one flow for each type of work. The numbers are the situations of the plan

const TYPES = [["feature", "New feature"], ["small-fix", "Small fix"], ["bug-fix", "Bug fix"], ["production-bug", "Production bug"]].map(([id, name]) => ({ id, name }));
const oneAgent = (name, more = {}) => ({ schemaVersion: 1, name, about: "", origin: "", types: TYPES, steps: [{ id: "build", name: "Build", kind: "build", mode: "together", agents: [{ id: "dev", name: "Dev", color: "#000000", face: "plain", about: "", skill: null, skills: {}, when: {}, edits: true, onReject: "ask", instructions: `From ${name}.`, rules: [], ...more }] }], bench: [] });
/** Two computers of one account, with "shop" in both: a main flow, and Bug hunt for Bug fix and Production bug. `earlier` sends what a version that
    knows nothing of the other flows would, from what it has now. */
async function withFlows() {
  const hub = createHub(newDrive()), exchange = (since, changes) => hub.exchange("a", since, changes), sent = [];
  const place = () => { const store = openStore(temporary("home"), ONE); closing.push(() => store.close()); const sync = store.sync({ connect: () => ({ account: "a", exchange: (since, changes) => { sent.push(...changes); return exchange(since, changes); } }) }); return { store, sync, shop: () => store.projects().items[0] }; };
  const mac = place(), pro = place(), ana = mac.store.createMember({ name: "Ana", instructions: "Small steps" });
  const main = mac.store.createFlow(oneAgent("Main")), hunt = mac.store.createFlow(oneAgent("Bug hunt", { member: ana.id }));
  const { id } = mac.store.createProject({ name: "shop", path: temporary("shop"), areas: [], types: null, flow: main.id });
  const save = (change, { store } = mac) => { const project = store.readProject(id); return store.saveProject(id, { ...project, ...change }, project.rev, true); };
  const served = ({ store }) => store.readProject(id).others?.map(({ types, flow }) => [flow, types]);
  const both = async () => { await mac.sync.now(); await pro.sync.now(); await mac.sync.now(); };
  const shared = async (kind = "project", thing = id) => (await exchange(0, [])).things.find((one) => one.kind === kind && one.id === thing);
  const earlier = async (change) => { const last = await shared(), { others, ...body } = JSON.parse(last.body); return exchange(last.seq, [{ kind: "project", id, base: last.seq, body: JSON.stringify({ ...body, ...change }) }]); };
  const quiet = async () => { await both(); sent.length = 0; await both(); assert.deepEqual(sent, [], "both stop at one form"); assert.deepEqual(served(mac), served(pro)); };
  save({ others: [{ types: ["bug-fix", "production-bug"], flow: hunt.id, base: hunt, changes: { agents: { dev: { about: "Only here" } }, added: [] } }] });
  await both();
  return { mac, pro, ana, main, hunt, id, save, served, both, shared, earlier, quiet, exchange };
}

test("types 33: an earlier version that saves a project takes no flow of a type away, on any computer", async () => {
  const { mac, pro, hunt, id, served, earlier, quiet, save } = await withFlows();
  assert.deepEqual(served(pro), [[hunt.id, ["bug-fix", "production-bug"]]]);
  await earlier({ name: "shop 2" });
  await quiet();
  for (const { store } of [mac, pro]) { const { name, others } = store.readProject(id); assert.deepEqual([name, others[0].flow, others[0].changes.agents.dev.about], ["shop 2", hunt.id, "Only here"]); }
  // Taken away here, they stay away, also when that version saves again.
  save({ others: [] }); await quiet();
  await earlier({ name: "shop 4" }); await quiet();
  assert.deepEqual([served(pro), pro.store.readProject(id).name], [[], "shop 4"]);
});

test("types 7: one flow for everything reaches the other computer, with every type on", async () => {
  const { mac, pro, id, save, served, quiet } = await withFlows();
  save({ types: ["feature", "bug-fix"] }); await quiet();
  assert.deepEqual(served(pro).map(([, types]) => types), [["bug-fix"]]);
  save({ others: [], types: null }); await quiet();
  assert.deepEqual([served(pro), pro.store.readProject(id).types], [[], null]);
  assert.ok(pro.store.flows().items.some(({ name }) => name === "Bug hunt"), "the flow stays in Studio");
});

test("types 34: an earlier version that turns a type off, or chooses the flow of a type as the main one, leaves one form on both sides", async () => {
  for (const [change, left] of [[{ types: ["feature", "small-fix", "production-bug"] }, (hunt) => [[hunt, ["production-bug"]]]], [{ types: ["feature"] }, () => []], [null, () => []]]) {
    const { mac, hunt, served, earlier, quiet } = await withFlows();
    const answer = await earlier(change ?? { flow: hunt.id, base: oneAgent("Bug hunt"), changes: { agents: {}, added: [] } });
    const [back] = answer.things.filter(({ kind }) => kind === "project");
    assert.ok(back.seq > answer.done[0].seq, "whoever sent it gets it back whole");
    assert.deepEqual(JSON.parse(back.body).others.map(({ flow, types }) => [flow, types]), left(hunt.id), "nothing that is not used stays in the account");
    await quiet();
    assert.deepEqual(served(mac), left(hunt.id));
  }
});

test("types 35: what only the flow of a type needs comes back when an earlier version deletes it", async () => {
  const { mac, pro, ana, hunt, id, save, served, shared, exchange, quiet } = await withFlows();
  // Here it is edited, before this computer hears that the other one deleted the flow and who is in it.
  save({ name: "shop 2" });
  for (const [kind, thing] of [["flow", hunt.id], ["member", ana.id]]) { const last = await shared(kind, thing); await exchange(last.seq, [{ kind, id: thing, base: last.seq, body: null }]); }
  await quiet();
  for (const { store } of [mac, pro]) assert.deepEqual([store.flows().items.some((flow) => flow.id === hunt.id), store.team().items.map(({ name }) => name), store.readProject(id).others[0].base.steps[0].agents[0].member], [true, ["Ana"], ana.id]);
  assert.throws(() => mac.store.removeFlow(hunt.id), /shop 2 still follows this flow/);
  assert.deepEqual(served(pro), [[hunt.id, ["bug-fix", "production-bug"]]]);
});

test("types 37: a project changed in two places at once waits for one choice, for all its flows together", async () => {
  const { mac, pro, hunt, main, id, save, served, both } = await withFlows();
  save({ others: [] }, pro); save({ name: "shop, here" });
  await pro.sync.now(); await both();
  assert.deepEqual([served(mac), mac.store.kept().length], [[], 1]);
  mac.store.settleKept(mac.store.kept()[0].id, true); await both();
  for (const { store } of [mac, pro]) { const { name, flow, others } = store.readProject(id); assert.deepEqual([name, flow, others.map((place) => place.flow)], ["shop, here", main.id, [hunt.id]]); }
});

test("types 11: the flows of a project have only one form, and cleaning it again changes nothing", () => {
  const base = oneAgent("Main"), other = (flow, types, about = "") => ({ types, flow, base: oneAgent(flow), changes: { agents: { dev: { about } }, added: [] } });
  for (const [others, types, wanted] of [
    [undefined, null, undefined],
    [[], null, []],
    [[other("hunt", ["production-bug", "bug-fix"])], null, [["hunt", ["bug-fix", "production-bug"]]]],
    [[other("main", ["bug-fix"])], null, []],
    [[other("main", ["bug-fix"]), other("hunt", ["bug-fix"])], null, []],
    [[other("hunt", ["bug-fix", "bug-fix", "nobody"]), other("small", ["bug-fix", "feature"])], null, [["small", ["feature"]], ["hunt", ["bug-fix"]]]],
    [[other("hunt", ["production-bug"], "first"), other("small", ["small-fix"]), other("hunt", ["feature"], "second")], null, [["hunt", ["feature", "production-bug"]], ["small", ["small-fix"]]]],
    [[other("hunt", ["bug-fix"])], ["feature"], []],
    [[other("hunt", ["feature", "small-fix", "bug-fix", "production-bug"])], null, [["hunt", ["feature", "small-fix", "bug-fix", "production-bug"]]]],
    [[other("hunt", [])], null, []],
  ]) {
    const clean = cleanProject({ name: "shop", areas: [], types, flow: "main", base, changes: {}, others });
    assert.deepEqual(clean.others?.map(({ flow, types }) => [flow, types]), wanted);
    assert.deepEqual(cleanProject(clean), clean); assert.deepEqual(tidyPlaces(clean), clean);
  }
  const merged = cleanProject({ name: "shop", flow: "main", base, others: [other("hunt", ["production-bug"], "first"), other("hunt", ["feature"], "second")] });
  assert.equal(merged.others[0].changes.agents.dev.about, "first", "the first one keeps its changes");
  for (const [others, why] of [[[{ ...other("hunt", ["Bug Fix"]) }], /type of work must use/], [[{ ...other("../x", ["bug-fix"]) }], /flow must use/], [[{ types: ["bug-fix"], flow: "hunt" }], /not a flow/], [Array(41).fill(other("hunt", ["bug-fix"])), /more than 40/]]) assert.throws(() => cleanProject({ name: "shop", flow: "main", base, others }), why);
});

test("the flows of a type count in the size of the project, and one of another project cannot serve a type", async () => {
  const { mac, id, save } = await withFlows(), body = ({ others, ...project }) => JSON.stringify({ ...project, ...(others ? { others } : {}) }), project = mac.store.readProject(id);
  const without = body({ ...project, others: undefined }), whole = body(project);
  assert.equal(sizeOf("project", whole) - sizeOf("project", without) - (Buffer.byteLength(whole) - Buffer.byteLength(without)), 500 * 3, "a step, an agent and a change");
  const other = mac.store.createProject({ name: "blog", path: temporary("blog"), areas: [], types: null }), own = mac.store.createFlow(oneAgent("Of the blog"), other.id);
  assert.throws(() => save({ others: [{ types: ["bug-fix"], flow: own.id, base: own, changes: { agents: {}, added: [] } }] }), /belongs to another project/);
  // A page that was open before the upgrade says nothing of them.
  const { others, ...page } = mac.store.readProject(id);
  assert.equal(mac.store.saveProject(id, { ...page, name: "shop 5" }, page.rev, true).others.length, 1);
  assert.equal(mac.store.saveProject(id, { ...page, name: "shop 5" }, page.rev, true).name, "shop 5", "the same save again, when its answer was lost");
  // Own flows are always as they are now, and whoever leaves the team leaves the flows of the types too.
  const mine = mac.store.createFlow(oneAgent("Hunt here"), id); save({ others: [{ ...others[0], types: ["small-fix"] }, { types: ["bug-fix"], flow: mine.id, base: mine, changes: { agents: { dev: { about: "x" } }, added: [] } }] });
  mac.store.saveFlow(mine.id, { ...mine, about: "Edited" }, mine.rev);
  assert.deepEqual(mac.store.readProject(id).others.map((place) => [place.base.about, Object.keys(place.changes.agents)]), [["", ["dev"]], ["Edited", []]]);
  assert.equal(mac.store.projectFlows(id)[1].flow.steps[0].agents[0].instructions, "Small steps\n\nFrom Bug hunt.");
  mac.store.removeMember(mac.store.team().items[0].id);
  const [, hunt] = mac.store.projectFlows(id);
  assert.deepEqual([hunt.types, hunt.flow.steps[0].agents[0].member, hunt.flow.steps[0].agents[0].instructions, hunt.flow.steps[0].agents[0].about], [["small-fix"], "", "Small steps\n\nFrom Bug hunt.", ""]);
  // Shared, the project goes on with the text it had. Nothing saved the project since the last edit.
  mac.store.saveFlow(mine.id, { ...mine, about: "Edited again" }, mac.store.flows([]).items.find((flow) => flow.id === mine.id).rev);
  mac.store.shareFlow(mine.id);
  assert.equal(mac.store.readProject(id).others[1].base.about, "Edited again");
  // A new project starts with one flow, whatever is sent.
  const fresh = mac.store.createProject({ name: "new", path: temporary("new"), areas: [], types: null, others: [others[0]] });
  assert.equal(fresh.others, undefined);
});

test("someone of the team who changes is the same in the flow of a type, also in what the project changed there", async () => {
  const { mac, ana, id } = await withFlows(), { member, ...changes } = mac.store.readProject(id).others[0].changes.agents.dev;
  const project = mac.store.readProject(id);
  mac.store.saveProject(id, { ...project, others: [{ ...project.others[0], changes: { agents: { dev: { ...changes, member: ana.id, name: "Ana" } }, added: [] } }] }, project.rev);
  mac.store.saveMember(ana.id, { ...mac.store.team().items[0], name: "Ana Maria" }, mac.store.team().items[0].rev);
  const [place] = mac.store.readProject(id).others;
  assert.deepEqual([place.base.steps[0].agents[0].name, place.changes.agents.dev.name, mac.store.projectFlows(id)[1].flow.steps[0].agents[0].name], ["Ana Maria", "Ana Maria", "Ana Maria"]);
});

// ---- the main flow loses a type

const less = (...ids) => ({ ...oneAgent("Main"), types: TYPES.filter(({ id }) => !ids.includes(id)) });
test("types 10: what a project changed in the flow of a type waits when the main flow loses that type, and is back with it", async () => {
  const { mac, pro, main, hunt, id, save, served, quiet } = await withFlows(), about = ({ store }) => store.readProject(id).others.map((place) => place.changes.agents.dev?.about);
  save({ base: less("bug-fix") }); await quiet();
  assert.deepEqual(served(pro), [[hunt.id, ["production-bug"]]], "with one type left there is nothing to wait for");
  save({ base: less("bug-fix", "production-bug") }); await quiet();
  for (const one of [mac, pro]) {
    assert.deepEqual([served(one), about(one)], [[[hunt.id, ["production-bug"]]], ["Only here"]]);
    // It runs nowhere, and another save keeps it.
    assert.deepEqual([one.store.projectFlows(id).length, waitingIn(one.store.readProject(id)).length], [1, 1]);
  }
  save({ name: "shop 2" }, pro); await quiet();
  assert.deepEqual(about(mac), ["Only here"]);
  assert.throws(() => mac.store.removeFlow(hunt.id), /^Error: shop 2 still has changes of its own in this flow, for a type of work that its main flow does not have now$/);
  save({ base: oneAgent("Main") }); await quiet();
  assert.deepEqual([served(pro), about(pro), pro.store.projectFlows(id).map(({ types }) => types)], [[[hunt.id, ["production-bug"]]], ["Only here"], [["feature", "small-fix", "bug-fix"], ["production-bug"]]]);
  // The person takes it out, with every type there or not.
  save({ base: less("bug-fix", "production-bug") }); save({ others: [] }); await quiet();
  save({ base: oneAgent("Main") }); await quiet();
  assert.deepEqual([served(mac), served(pro)], [[], []]);
  assert.equal(mac.store.readProject(id).flow, main.id);
});

test("types 10: without changes only here, or with another type for the flow, nothing waits", async () => {
  const { mac, hunt, id, save, served } = await withFlows(), [place] = mac.store.readProject(id).others;
  save({ others: [{ ...place, changes: { agents: {}, added: [] } }] }); save({ base: less("bug-fix", "production-bug") });
  assert.deepEqual(served(mac), []);
  mac.store.removeFlow(hunt.id);
  const other = await withFlows(); other.save({ base: less("bug-fix", "production-bug") });
  const waits = other.mac.store.readProject(other.id).others;
  other.save({ others: [{ ...waits[0], types: ["feature"] }] });
  assert.deepEqual([other.served(other.mac), other.mac.store.readProject(other.id).others[0].changes.agents.dev.about], [[[other.hunt.id, ["feature"]]], "Only here"]);
  // A list with it twice has it once, and the main flow is not also one that waits.
  const project = other.mac.store.readProject(other.id), lost = { ...waits[0], types: ["production-bug", "production-bug"] };
  assert.deepEqual(tidyPlaces({ ...project, others: [lost, lost] }).others.map(({ types }) => types), [["production-bug"]]);
  assert.deepEqual(tidyPlaces({ ...project, flow: other.hunt.id, others: [lost] }).others, []);
});

test("types 10: no path without a question erases them: a page from before, an earlier version, and a main flow of the project itself", async () => {
  const about = ({ store }, id) => store.readProject(id).others.map((place) => place.changes.agents.dev?.about);
  // A page from before says nothing of the other flows.
  const page = await withFlows(), { others: _, ...old } = page.mac.store.readProject(page.id);
  page.mac.store.saveProject(page.id, { ...old, base: less("bug-fix", "production-bug") }, old.rev); await page.quiet();
  assert.deepEqual([about(page.mac, page.id), about(page.pro, page.id)], [["Only here"], ["Only here"]]);
  // The same from an earlier version on another computer.
  const before = await withFlows();
  await before.earlier({ base: less("bug-fix", "production-bug") }); await before.quiet();
  await before.earlier({ name: "shop 2" }); await before.quiet();
  assert.deepEqual([about(before.mac, before.id), about(before.pro, before.id)], [["Only here"], ["Only here"]]);
  // There the type is deleted in the flow, and nobody saves the project until something else does.
  const own = await withFlows(), mine = own.mac.store.createFlow(oneAgent("Mine"), own.id);
  own.save({ flow: mine.id, base: mine }); await own.quiet();
  const flow = () => own.pro.store.flows([]).items.find(({ id }) => id === mine.id);
  own.pro.store.saveFlow(mine.id, { ...flow(), types: less("bug-fix", "production-bug").types }, flow().rev); await own.quiet();
  own.save({ name: "shop 3" }); await own.quiet();
  own.pro.store.saveFlow(mine.id, { ...flow(), types: TYPES }, flow().rev); await own.quiet();
  for (const one of [own.mac, own.pro]) assert.deepEqual([own.served(one), about(one, own.id)], [[[own.hunt.id, ["bug-fix", "production-bug"]]], ["Only here"]]);
});

/** Every way in which the main flow, the types that are on, or the other flows change. Bug fix has a flow with a change only there, and `ways` are
    what happens to the project while it waits. Then Bug fix is back, and it runs that flow with its change, unless `gone`. */
const CHANGED = { agents: { dev: { instructions: "Only here." } }, added: [] }, ALL = TYPES.map(({ id }) => id);
/** What a page does that knows only the types of the main flow: it makes the list again from them. */
const turn = (project, type, on) => { const order = project.base.types.map(({ id }) => id), left = order.filter((id) => (id === type ? on : !project.types || project.types.includes(id))); return { types: left.length === order.length ? null : left }; };
const WAYS = {
  "nothing": [],
  "another type is turned off": [(at) => at.save(turn(at.read(), "small-fix", false))],
  "another type is turned off and on": [(at) => at.save(turn(at.read(), "small-fix", false)), (at) => at.save(turn(at.read(), "small-fix", true))],
  "two are turned off, one after the other": [(at) => at.save(turn(at.read(), "small-fix", false)), (at) => at.save(turn(at.read(), "feature", false))],
  "another type gets another flow": [(at) => at.save({ ...turn(at.read(), "production-bug", true), others: [...at.read().others, { types: ["production-bug"], flow: at.main.id, base: at.main, changes: { agents: {}, added: [] } }] })],
  "a page from before turns one off, and says nothing of the other flows": [(at) => { const { others, ...page } = at.read(); at.mac.store.saveProject(at.id, { ...page, ...turn(page, "small-fix", false) }, page.rev); }],
  "an earlier version on another computer turns one off": [(at) => at.quiet(), (at) => at.earlier({ ...turn(at.read(), "small-fix", false), base: at.read().base }), (at) => at.quiet()],
  "another computer turns one off": [(at) => at.quiet(), (at) => at.save(turn(at.read(at.pro), "small-fix", false), at.pro), (at) => at.quiet()],
  "the main flow gets a new type": [(at) => at.save({ base: { ...at.read().base, types: [...at.read().base.types, { id: "chore", name: "Chore" }] } }), (at) => at.save(turn(at.read(), "small-fix", false))],
  "the main flow loses one more": [(at) => at.save(turn(at.read(), "small-fix", false)), (at) => at.save({ base: less("bug-fix", "production-bug") }), (at) => at.save(turn(at.read(), "feature", true))],
};
for (const [way, steps] of Object.entries(WAYS)) test(`types 10: a type that something waits for was not turned off by the person: ${way}`, async () => {
  for (const types of [null, ALL.filter((id) => id !== "production-bug"), ["feature", "bug-fix"]]) for (const how of ["update", "another main flow", "own main flow"]) {
    const all = await withFlows(), { mac, pro, id, save, quiet, served } = all, which = `${way}, ${how}, ${types}`, read = (one = mac) => one.store.readProject(id), at = { ...all, read };
    const [place] = read().others, own = how === "own main flow" ? mac.store.createFlow(oneAgent("Mine"), id) : null;
    const typesOfOwn = (types) => { const flow = mac.store.flows([]).items.find((one) => one.id === own.id); mac.store.saveFlow(own.id, { ...flow, types }, flow.rev); };
    if (own) at.save = (change, one) => { if (change.base) { typesOfOwn(change.base.types); return; } save(change, one); };
    save({ types, ...(own ? { flow: own.id, base: own } : {}), others: [{ ...place, types: ["bug-fix"], changes: CHANGED }] });
    if (own) typesOfOwn(less("bug-fix").types);
    else if (how === "update") save({ base: less("bug-fix") });
    else { const third = mac.store.createFlow({ ...less("bug-fix"), name: "Third" }); save({ flow: third.id, base: third }); }
    assert.equal(waitingIn(read()).length, 1, which);
    for (const step of steps) { await step(at); assert.deepEqual([mac.store.projectFlows(id).flatMap(({ types }) => types).includes("bug-fix"), waitingIn(read()).map(({ changes }) => changes)], [false, [CHANGED]], `${which}: it waits, and runs nowhere`); }
    // Only the flow is saved, or the main one is the first one again.
    if (own) typesOfOwn(TYPES); else save({ flow: all.main.id, base: oneAgent("Main") });
    await quiet();
    for (const one of [mac, pro]) {
      const back = one.store.projectFlows(id).find(({ types }) => types.includes("bug-fix"));
      assert.deepEqual([back?.flow.name, back?.flow.steps[0].agents[0].instructions, waitingIn(read(one))], ["Bug hunt", "Small steps\n\nOnly here.", []], which);
      assert.ok(served(one).some(([flow, types]) => flow === place.flow && types.join() === "bug-fix"), which);
    }
  }
});

test("types 10: what waits goes only when the person says so, and a type that is really off stays off", async () => {
  const start = async (more = {}) => { const all = await withFlows(), read = () => all.mac.store.readProject(all.id); all.save({ others: [{ ...read().others[0], types: ["bug-fix"], changes: CHANGED }], ...more }); all.save({ base: less("bug-fix") }); return { ...all, read, back: () => { all.save({ base: oneAgent("Main") }); return [read().types, all.served(all.mac), all.mac.store.projectFlows(all.id).map(({ types }) => types)]; } }; };
  // Discard: the type was never off, so it uses the main flow when it is back.
  const discard = await start(); discard.save(turn(discard.read(), "small-fix", false)); discard.save({ others: [] });
  assert.deepEqual(discard.back(), [["feature", "production-bug", "bug-fix"], [], [["feature", "bug-fix", "production-bug"]]]);
  // One flow for everything.
  const one = await start({ types: ["feature", "bug-fix"] }); one.save({ others: [], types: null });
  assert.deepEqual(one.back(), [null, [], [ALL]]);
  // The flow that waits as the main one has the project without its changes, which the page asks about.
  const main = await start(); main.save({ flow: main.hunt.id, base: oneAgent("Bug hunt"), changes: { agents: {}, added: [] } });
  assert.deepEqual([main.served(main.mac), main.mac.store.projectFlows(main.id).map(({ types }) => types)], [[], [ALL]]);
  // The same flow for another type keeps the changes in use.
  const given = await start(); given.save({ others: [{ ...given.read().others[0], types: ["bug-fix", "small-fix"] }] });
  assert.deepEqual([given.served(given.mac), given.read().others[0].changes], [[[given.hunt.id, ["small-fix"]]], CHANGED]);
  // Off before, with nothing that waits for it: it is off when it comes back, and turned off after it came back too.
  const off = await start({ types: ["feature", "small-fix", "production-bug"] });
  assert.deepEqual(off.back(), [["feature", "small-fix", "production-bug"], [], [["feature", "small-fix", "production-bug"]]]);
  const later = await start(); later.save(turn(later.read(), "small-fix", false)); later.back(); later.save(turn(later.read(), "bug-fix", false));
  assert.deepEqual([later.served(later.mac), later.read().types], [[], ["feature", "production-bug"]]);
});

test("types 10: any kind of change makes a flow wait, and none at all does not", () => {
  const dev = oneAgent("Bug hunt").steps[0].agents[0], [step] = oneAgent("Bug hunt").steps, layout = { steps: [{ ...step, name: "Hunt", agents: ["dev"] }], bench: [], seen: ["dev"] };
  const project = (changes) => cleanProject({ name: "shop", areas: [], types: null, flow: "main", base: less("bug-fix"), changes: {}, others: [{ types: ["bug-fix"], flow: "hunt", base: oneAgent("Bug hunt"), changes }] });
  for (const [changes, many] of [[{ agents: { dev: { about: "x" } }, added: [] }, 1], [{ agents: {}, added: [{ ...dev, id: "more" }] }, 1], [{ agents: {}, added: [], layout }, 1], [{ agents: {}, added: [] }, 0]]) {
    const kept = project(changes);
    assert.equal(isChanged({ changes }), many === 1);
    assert.deepEqual([kept.others.length, waitingIn(kept).length], [many, many], JSON.stringify(changes).slice(0, 60));
  }
});

test("types 10, 35: the flow that waits, and who is in it, come back when an earlier version deletes them", async () => {
  const { mac, pro, ana, hunt, save, shared, exchange, quiet } = await withFlows();
  save({ base: less("bug-fix", "production-bug") });
  for (const [kind, thing] of [["flow", hunt.id], ["member", ana.id]]) { const last = await shared(kind, thing); await exchange(last.seq, [{ kind, id: thing, base: last.seq, body: null }]); }
  await quiet();
  for (const { store } of [mac, pro]) assert.deepEqual([store.flows().items.some((flow) => flow.id === hunt.id), store.team().items.map(({ name }) => name)], [true, ["Ana"]]);
});

// ---- what sends a task back, and how often

const levelsOf = ({ blocks, rounds }) => [blocks, rounds];
test("levels 10: a computer with 0.11.0 and an old page do not take away what sends a task back", async () => {
  const hub = createHub(newDrive()), store = openStore(temporary("home")); closing.push(() => store.close());
  const sync = store.sync({ connect: () => ({ account: "a", exchange: (since, changes) => hub.exchange("a", since, changes) }) }), flowOf = (id) => store.flows().items.find((flow) => flow.id === id);
  const [first, second] = store.flows().items; store.saveFlow(first.id, { ...first, blocks: "P1", rounds: 5 }, first.rev);
  const made = store.createProject({ name: "Shop", path: temporary("shop"), areas: [], types: null, flow: first.id }), { id, rev, project, ...base } = second;
  store.saveProject(made.id, { ...made, others: [{ types: ["bug-fix"], flow: second.id, base, changes: { agents: {}, added: [] } }] }, made.rev); await sync.now();
  const { things } = await hub.exchange("a", 0, []), sent = things.filter(({ kind, id }) => kind === "project" || (kind === "flow" && id === first.id));
  assert.equal(sent.length, 2);
  await hub.exchange("a", Math.max(...things.map(({ seq }) => seq)), sent.map(({ kind, id, seq, body }) => { const old = as0110(JSON.parse(body)); (old.flow.name ? old.flow : old).name = "Renamed"; return { kind, id, base: seq, body: JSON.stringify(old) }; }));
  await sync.now();
  const shows = () => { const [shop] = store.projects().items; return [levelsOf(flowOf(first.id)), ...[shop, ...shop.others].map((place) => levelsOf(place.base))]; }, all = [["P1", 5], ["P1", 5], ["P2", 3]];
  assert.deepEqual([flowOf(first.id).name, store.projects().items[0].name], ["Renamed", "Renamed"]); assert.deepEqual(shows(), all);
  // A page of 0.11.0 that is still open, which says nothing of the flows for some types either.
  for (const sides of [true, undefined]) {
    const flow = flowOf(first.id), [shop] = store.projects().items; store.saveFlow(flow.id, as0110({ ...flow, name: "By the page" }), flow.rev, sides); assert.deepEqual(shows(), all);
    store.saveProject(shop.id, as0110({ ...shop, name: "By the page" }), shop.rev, sides); assert.deepEqual(shows(), all);
    const [now] = store.projects().items; store.saveProject(now.id, { ...as0110(now), others: undefined }, now.rev, sides); assert.deepEqual(shows(), all);
  }
  // One that never had the choice gets none.
  const own = store.createFlow(as0110(base)); store.saveFlow(own.id, { ...own, name: "Own" }, own.rev); assert.deepEqual(levelsOf(flowOf(own.id)), [undefined, undefined]);
});

test("levels 10: the account puts back one choice alone, in a flow or a project with nothing else to keep", async () => {
  const flow = { schemaVersion: 1, name: "Bare", about: "", origin: "", steps: [], bench: [] }, bodies = (more) => [["flow", { flow: { ...flow, ...more }, agents: [] }], ["project", { name: "Shop", areas: [], types: null, flow: "bare", base: { ...flow, ...more }, changes: { agents: {}, added: [] } }]];
  for (const more of [{ blocks: "P1" }, { rounds: 0 }]) for (const [kind, body] of bodies(more)) {
    const hub = createHub(newDrive()), send = async (base, value) => (await hub.exchange("a", base, [{ kind, id: "bare", base, body: JSON.stringify(value) }])).done[0].seq;
    const seq = await send(0, body); await send(seq, as0110(body));
    const [{ body: kept }] = (await hub.exchange("a", 0, [])).things; assert.deepEqual(JSON.parse(kept), body, `${kind} ${Object.keys(more)}`);
  }
});

test("levels 12: the ready-made flows of 0.11.0 give way after an upgrade", async () => {
  const place = account(), web = place(), home = temporary("upgraded"), ready = readyFlows(); assert.deepEqual(Object.values(ready).map(levelsOf), [["P2", 3], ["P2", 3]]);
  rename(web.store, FIRST, "Mine"); await web.sync.now(); openStore(home, as0110(ready)).close();
  const mac = place({ home, ready }); assert.deepEqual(mac.store.flows().items.map(levelsOf), [[undefined, undefined], [undefined, undefined]], "an upgrade changes no flow");
  await mac.sync.now(); assert.deepEqual(mac.names(), ["Mine"]);
});
