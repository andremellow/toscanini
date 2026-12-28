import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, verify } from "node:crypto";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createStudio } from "../scripts/studio.mjs";
import { firestoreDrive, readCredentials } from "../scripts/studio/firestore.mjs";
import { createHub, memoryDrive } from "../scripts/studio/hub.mjs";
import { login, logout, readLink } from "../scripts/studio/link.mjs";
import { openStore } from "../scripts/studio/store.mjs";
import { createWeb } from "../scripts/web.mjs";

// With FIRESTORE_EMULATOR_HOST the same tests run on Google's test server.
const emulator = process.env.FIRESTORE_EMULATOR_HOST;
const newDrive = () => (emulator ? firestoreDrive({ project: `demo-${randomBytes(4).toString("hex")}`, emulator }) : memoryDrive());
const temporary = (name) => mkdtempSync(join(tmpdir(), `toscanini-${name}-`));
const closing = [];
after(() => closing.forEach((close) => close()));

/** Places that share one account. `passing` is the server on the web, which starts empty. */
function account(drive = newDrive()) {
  const hub = createHub(drive);
  return (options = {}) => {
    const store = openStore(temporary("home")), trip = { before: null };
    const sync = store.sync({ connect: () => ({ account: options.account ?? "user_1", exchange: async (since, changes) => { const answer = await hub.exchange(options.account ?? "user_1", since, changes); await trip.before?.(); trip.before = null; return answer; } }), ...options });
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
  const store = openStore(temporary("home")), sync = store.sync({ connect: () => ({ account: "user_1", exchange: async () => { throw new Error("studio.example could not be reached"); } }) });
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
  assert.equal((await call(url, "POST", "/auth/link", { cookie, origin: url, form: { id, name: "Mac" } })).status, 200);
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
  await new Promise((done) => setTimeout(done, 300));
  assert.deepEqual((await state(url, cookie)).members.map(({ name }) => name), ["Bia"]);

  const secret = `Bearer ${readLink(home).secret}`;
  for (const [body, why] of [[{ since: 0, changes: [{ kind: "folder", id: "x", base: 0, body: "{}" }] }, "kind"], [{ since: 0, changes: [{ kind: "flow", id: "../x", base: 0, body: "{}" }] }, "id"], [{ changes: [] }, "since"]]) assert.equal((await call(url, "POST", "/api/sync", { authorization: secret, body })).status, 400, why);
  assert.equal((await call(url, "GET", "/api/state", { authorization: secret })).status, 404);
  assert.equal((await call(url, "POST", "/api/sync", { authorization: `Bearer ${"x".repeat(43)}`, body: { since: 0, changes: [] } })).status, 401);
  assert.equal(await logout(home), true);
  assert.equal((await call(url, "GET", "/auth/computer", { authorization: secret })).status, 401);
  assert.equal((await state(here)).sync.on, false);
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
  const hub = createHub(memoryDrive()), store = openStore(temporary("home"));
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
