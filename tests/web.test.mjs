import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fingerprint, wordsOf } from "../scripts/studio/computers.mjs";
import { createAccount } from "../scripts/studio/account.mjs";
import { createHub, memoryDrive } from "../scripts/studio/hub.mjs";
import { createLimit, createOutbox, createTurns, placeOf, sizeOf } from "../scripts/studio/limits.mjs";
import { createSite } from "../scripts/studio/site.mjs";
import { cleanFlow } from "../scripts/studio/flow.mjs";
import { bare, cleanRun, markFor } from "../scripts/studio/runs.mjs";
import { faultIn } from "../scripts/studio/sync.mjs";
import { openStore } from "../scripts/studio/store.mjs";
import { createStudio } from "../scripts/studio.mjs";
import { addresses, createWeb } from "../scripts/web.mjs";

const URL_HERE = "https://studio.example", HOST = "studio.example", secret = "s".repeat(32);
const token = (claims) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.x`;
/** The email of a visit, as the page that it opened says it. */
const emailIn = (cookie) => { try { return JSON.parse(Buffer.from(cookie.split("=")[1].split(".")[0], "base64url")).email; } catch { return ""; } };
const SURE = "sure=delete&email=me@example.com", SURE_1 = "sure=delete&email=user_1@example.com";
const servers = [];
after(() => servers.forEach((server) => server.close()));

/** Studio on the web with a made-up WorkOS, which checks what it gets like the real one. */
async function web(user = { id: "user_1", email: "Me@Example.com", email_verified: true }, options = {}) {
  const asked = [];
  let challenge = "";
  const fetcher = async (url, { body }) => {
    const sent = JSON.parse(body);
    asked.push({ url, ...sent });
    const ok = sent.code === "good" && createHash("sha256").update(sent.code_verifier).digest("base64url") === challenge;
    return { ok, status: ok ? 200 : 400, json: async () => ({ user, access_token: token({ sid: "session_1" }) }) };
  };
  const server = createWeb({ url: URL_HERE, clientId: "client_1", emails: ["me@example.com", ""], secret, fetcher, ...options });
  servers.push(server);
  await new Promise((done) => server.listen(0, done));
  const call = (method, path, { cookie, headers = {}, body, raw } = {}) => new Promise((done, fail) => {
    // A connection of its own: one kept open is closed by the server after five seconds, which a busy computer can take between two calls.
    const sent = request({ agent: false, port: server.address().port, host: "127.0.0.1", method, path, headers: { host: HOST, ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/json", "content-length": Buffer.byteLength(JSON.stringify(body)) } : {}), ...headers } }, (response) => {
      let text = "";
      response.on("data", (chunk) => (text += chunk)).on("end", () => done({ status: response.statusCode, headers: response.headers, cookies: response.headers["set-cookie"] ?? [], text }));
    });
    sent.on("error", fail);
    sent.end(raw ?? (body && JSON.stringify(body)));
  });
  const start = async (from = "/auth/login") => {
    const answer = await call("GET", from), to = new URL(answer.headers.location);
    challenge = to.searchParams.get("code_challenge");
    return { to, state: to.searchParams.get("state"), cookie: answer.cookies[0].split(";")[0], given: answer.cookies[0] };
  };
  // A visit from the same millisecond as a deletion counts as from before it. A real one takes longer than that to sign in.
  const later = async () => { const now = Date.now(); while (Date.now() <= now) await new Promise((done) => setTimeout(done, 1)); };
  const signIn = async () => { await later(); const { state, cookie } = await start(); return call("GET", `/auth/callback?code=good&state=${state}`, { cookie }); };
  /** Where a person who signs in there ends. */
  const arriveFrom = async (from) => { const { state, cookie } = await start(from); return (await call("GET", `/auth/callback?code=good&state=${state}`, { cookie })).headers.location; };
  const json = async (...given) => { const { status, text } = await call(...given); return { status, body: JSON.parse(text) }; };
  return { port: () => server.address().port, call, json, start, signIn, arriveFrom, asked, session: async () => (await signIn()).cookies.find((item) => item.includes("toscanini_session")).split(";")[0] };
}

test("nobody sees Studio on the web before signing in", async () => {
  const { call } = await web();
  assert.equal((await call("GET", "/up", { headers: { host: "10.0.0.1:3000" } })).text, "ok");
  for (const path of ["/", "/index.html", "/anything"]) { const answer = await call("GET", path); assert.deepEqual([answer.status, answer.headers.location], [302, "/auth/login"]); }
  for (const [method, path] of [["GET", "/api/state"], ["POST", "/api/flows"], ["GET", "/assets/index.js"], ["POST", "/auth/login"], ["GET", "//x/api/state"]]) assert.equal((await call(method, path, { body: method === "POST" ? {} : undefined })).status, 401, path);
  assert.equal((await call("GET", "/api/state", { cookie: "__Host-toscanini_session=e30.bad" })).status, 401);
  assert.equal((await call("GET", "/", { headers: { host: "other.example" } })).status, 403);
});

test("signing in goes through WorkOS and opens Studio, without this computer's folders", async () => {
  const { call, start, signIn, asked, session } = await web();
  const { to, given } = await start();
  assert.deepEqual([to.origin + to.pathname, to.searchParams.get("client_id"), to.searchParams.get("redirect_uri"), to.searchParams.get("code_challenge_method")], ["https://api.workos.com/user_management/authorize", "client_1", `${URL_HERE}/auth/callback`, "S256"]);
  assert.match(given, /^__Host-toscanini_sign_in=.*; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/);
  const arrived = await signIn();
  assert.deepEqual([arrived.status, arrived.headers.location, asked[0].url, asked[0].client_secret], [302, "/#/flows", "https://api.workos.com/user_management/authenticate", undefined]);
  const cookie = await session(), answer = await call("GET", "/api/state", { cookie }), state = JSON.parse(answer.text);
  assert.deepEqual([answer.status, state.web, state.folder, state.flows.length, state.projects], [200, true, "", 2, []]);
  assert.ok(state.skills.every(({ source }) => source === "toscanini"));
  assert.match(answer.headers["strict-transport-security"], /max-age/);
  assert.equal((await call("GET", "/", { cookie })).status, 200);
  assert.equal(JSON.parse((await call("GET", "/api/found", { cookie })).text).error, "Not found", "there is no such address");
  assert.deepEqual(JSON.parse((await call("GET", "/api/history", { cookie })).text), { tasks: [], misses: [], shared: 0, suggestions: [] });
  const decision = await call("PUT", "/api/suggestions/x", { cookie, body: { action: "discard" } });
  assert.deepEqual([decision.status, JSON.parse(decision.text).error], [404, "Not found"], "there is no such address: suggestions are only on the computer");
  assert.match(JSON.parse((await call("GET", "/api/history/x?project=y", { cookie })).text).error, /not kept/);
  for (const path of ["/api/found", "/api/activity", "/api/inspect?path=/etc"]) assert.equal((await call("GET", path, { cookie })).status, 404, path);
  assert.equal((await call("POST", "/api/projects", { cookie, body: { project: { name: "x", path: "/tmp" } } })).status, 404);
  const [flow] = state.flows;
  assert.equal((await call("PUT", `/api/flows/${flow.id}`, { cookie, body: { rev: flow.rev, flow: { ...flow, name: "Mine" } } })).status, 200);
  assert.equal((await call("PUT", `/api/flows/${flow.id}`, { cookie, headers: { origin: "https://other.example" }, body: { rev: 2, flow } })).status, 403);
  const left = await call("GET", "/auth/logout", { cookie });
  assert.match(left.headers.location, /sessions\/logout\?session_id=session_1&return_to=https%3A%2F%2Fstudio\.example$/);
  assert.match(left.cookies[0], /toscanini_session=; .*Max-Age=0/);
});

test("an account of another product, or an email nobody confirmed, does not come in", async () => {
  for (const user of [{ id: "user_2", email: "other@example.com", email_verified: true }, { email: "me@example.com", email_verified: false }, { email: "me@example.com" }, undefined, {}]) {
    const answer = await (await web(user ?? null)).signIn();
    assert.equal(answer.status, 403);
    assert.ok(!answer.cookies.length && answer.text.includes("Use another account"));
  }
});

test("a sign-in only finishes in the window where it started, and in time", async (context) => {
  const { call, start, asked, session } = await web(), first = await start(), second = await start();
  for (const [query, cookie] of [[`code=good&state=${first.state}`], [`code=good&state=${first.state}`, second.cookie], ["error=access_denied"], [`code=bad&state=${second.state}`, second.cookie], [`code=good&state=${second.state}`, second.cookie.replace("sign_in", "session")]]) {
    const answer = await call("GET", `/auth/callback?${query}`, { cookie });
    assert.deepEqual([answer.status, answer.cookies], [400, []], query);
  }
  assert.equal(asked.length, 1);
  const cookie = await session(), day = 24 * 60 * 60 * 1000;
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() + 8 * day });
  assert.equal((await call("GET", "/api/state", { cookie })).status, 401);
});

test("the server does not start open by mistake", () => {
  const right = { url: URL_HERE, clientId: "client_1", emails: ["me@example.com"], secret };
  for (const [wrong, why] of [[{ clientId: "" }, /client id/], [{ secret: "short" }, /32/], [{ secret: undefined }, /32/], [{ url: "http://studio.example" }, /https/]]) assert.throws(() => createAccount({ ...right, ...wrong }), why);
  assert.ok(createAccount({ ...right, url: "http://localhost:3000" }));
});

test("the site is open to everyone at its own address, and Studio cannot be reached there", async () => {
  const folder = mkdtempSync(join(tmpdir(), "toscanini-site-")), site = { url: "https://site.example", folder };
  assert.throws(() => createWeb({ url: URL_HERE, clientId: "client_1", emails: ["me@example.com"], secret, site }), /index\.html/);
  mkdirSync(join(folder, "skills"));
  for (const [name, text] of [["index.html", "home"], ["guide.html", "guide"], ["skills/index.html", "skills"], ["404.html", "lost"], ["style.css", "a{}"], ["ident.mp3", "la"], [".env", "no"]]) writeFileSync(join(folder, name), text);
  assert.throws(() => createWeb({ url: URL_HERE, clientId: "client_1", emails: ["me@example.com"], secret, site: { url: URL_HERE, folder } }), /different addresses/);
  const { call, session } = await web(undefined, { site }), cookie = await session(), headers = { host: "site.example" };
  for (const [path, text] of [["/", "home"], ["/?from=x", "home"], ["/guide", "guide"], ["/skills/", "skills"], ["/style.css", "a{}"]]) { const answer = await call("GET", path, { headers }); assert.deepEqual([answer.status, answer.text], [200, text], path); }
  assert.equal((await call("GET", "/ident.mp3", { headers })).headers["content-type"], "audio/mpeg");
  for (const path of ["/api/state", "/auth/login", "/up", "/.env", "/../package.json", "/%2e%2e/package.json", "//studio.example/api/state"]) { const answer = await call("GET", path, { headers, cookie }); assert.deepEqual([answer.status, answer.text, answer.cookies], [404, "lost", []], path); }
  assert.equal((await call("POST", "/api/flows", { headers, cookie, body: {} })).status, 405);
  assert.equal((await call("GET", "/")).headers.location, "/auth/login");
});

test("a page of the site opens with or without slashes at the end, and an address of any length is answered soon", () => {
  const folder = mkdtempSync(join(tmpdir(), "toscanini-site-"));
  mkdirSync(join(folder, "skills"));
  for (const [name, text] of [["index.html", "home"], ["guide.html", "guide"], ["skills/index.html", "skills"], ["404.html", "lost"]]) writeFileSync(join(folder, name), text);
  const site = createSite({ url: "https://site.example", folder }), open = (path) => { const { status, body } = site({ method: "GET", url: path, headers: { host: "site.example" } }); return [status, String(body)]; };
  for (const [path, text] of [["/", "home"], ["/?a=/", "home"], ["/guide", "guide"], ["/guide/", "guide"], ["/guide///", "guide"], ["/guide.html/", "guide"], ["/skills", "skills"], ["/skills/", "skills"], ["/skills//?a", "skills"]]) assert.deepEqual(open(path), [200, text], path);
  for (const path of ["/none/", "/skills//index.html", "/guide/x"]) assert.deepEqual(open(path), [404, "lost"], path);
  // Work that grows with the square of the length takes far more than this at this size.
  for (const [path, status] of [[`/a${"/".repeat(200_000)}x`, 404], [`/guide${"/".repeat(200_000)}`, 200]]) {
    const start = performance.now();
    assert.equal(open(path)[0], status);
    assert.ok(performance.now() - start < 2000);
  }
});

test("the addresses come from web.json, and the environment can replace them", () => {
  const folder = mkdtempSync(join(tmpdir(), "toscanini-site-"));
  assert.deepEqual(addresses({}, folder), { url: "https://studio.toscanini.dev", site: { url: "https://toscanini.dev", folder } });
  assert.deepEqual(addresses({ TOSCANINI_URL: "http://localhost:3000", TOSCANINI_SITE_URL: "https://site.example" }, folder), { url: "http://localhost:3000", site: { url: "https://site.example", folder } });
  assert.equal(addresses({}, join(folder, "none")).site, undefined);
});

test("anyone with a confirmed email comes in, and no route reaches what is of someone else", async () => {
  const drive = memoryDrive(), people = [];
  // One server for both, so they really share everything it shares.
  const user = {}, { json: call, session, signIn } = await web(user, { drive, emails: [] });
  for (const id of ["user_1", "user_2"]) { Object.assign(user, { id, email: `${id}@example.com`, email_verified: true }); people.push(await session()); }
  Object.assign(user, { id: "user_3", email: "three@example.com", email_verified: false });
  assert.equal((await signIn()).status, 403);
  const [mine, other] = people, make = async (path, body) => (await call("POST", path, { cookie: mine, body })).body;
  const [first] = (await call("GET", "/api/state", { cookie: mine })).body.flows;
  const flow = await make("/api/flows", { flow: { ...first, name: "Secret plan" } }), member = await make("/api/members", { member: { name: "Ana" } });
  const lesson = await make("/api/lessons", { lesson: { member: member.id, text: "Secret lesson" } });
  const things = [["flows", flow, { flow }], ["members", member, { member }], ["lessons", lesson, { lesson }]];
  for (const [group, { id, rev }, body] of things) for (const method of ["PUT", "DELETE"]) assert.equal((await call(method, `/api/${group}/${id}`, { cookie: other, body: { rev, ...body } })).status, 404, `${method} ${group}`);
  assert.equal((await call("POST", "/api/lessons", { cookie: other, body: { lesson: { member: member.id, text: "x" } } })).status, 404);
  assert.doesNotMatch(JSON.stringify((await call("GET", "/api/state", { cookie: other })).body), /Secret|"Ana"/);
  const { body: still } = await call("GET", "/api/state", { cookie: mine });
  assert.deepEqual([still.flows.some(({ name }) => name === "Secret plan"), still.members[0].name, still.lessons[0].text], [true, "Ana", "Secret lesson"]);
});

test("when the server starts again an open window goes on, but never over something newer", async () => {
  const drive = memoryDrive(), before = await web(undefined, { drive }), cookie = await before.session();
  const [flow] = (await before.json("GET", "/api/state", { cookie })).body.flows;
  const save = async (server, rev, name) => server.json("PUT", `/api/flows/${flow.id}`, { cookie, body: { rev, flow: { ...flow, name } } });
  const { body: { rev } } = await save(before, flow.rev, "One");
  const again = await web(undefined, { drive }), two = await save(again, rev, "Two");
  assert.equal(two.status, 200);
  const last = await web(undefined, { drive });
  assert.equal((await save(last, rev, "From the old window")).status, 409);
  assert.equal((await save(last, two.body.rev, "Three")).status, 200);
});

test("each account has a size, a pace and a daily amount, and a refusal leaves the rest working", async () => {
  const hub = createHub(memoryDrive(), { mostThings: 2, mostBytes: 100 }), put = (id, body, base = 0) => hub.exchange("user_1", 0, [{ kind: "member", id, base, body }]);
  const full = async (trip) => (await trip).full.map(({ id }) => id);
  await put("a", "1".repeat(50)); await put("b", "2".repeat(50));
  assert.deepEqual([await full(put("c", "3")), await full(put("a", "1".repeat(60), 1))], [["c"], ["a"]]);
  // What was deleted gives its place back, and what does not fit does not hold what comes with it.
  await put("a", null, 1); await put("b", "2".repeat(80), 2);
  const mixed = await hub.exchange("user_1", 0, [["c", "3".repeat(30)], ["d", "4"]].map(([id, body]) => ({ kind: "member", id, base: 0, body })));
  assert.deepEqual([mixed.full.map(({ id }) => id), mixed.done.map(({ id }) => id)], [["c"], ["d"]]);
  assert.deepEqual(await full(put("e", "5")), ["e"]);

  const busy = createHub(memoryDrive(), { writes: 3 }), day = (account, id) => busy.exchange(account, 0, [{ kind: "member", id, base: 0, body: "1" }]);
  await day("user_1", "a"); await day("user_1", "b");
  await assert.rejects(day("user_1", "c"), /too much today/);
  assert.equal((await day("user_2", "a")).done.length, 1);

  const drive = memoryDrive(), { json: call, session } = await web(undefined, { drive, perMinute: 40 }), cookie = await session();
  const write = drive.write;
  drive.write = async () => { throw new Error("Firestore did not answer"); };
  assert.equal((await call("POST", "/api/members", { cookie, body: { member: { name: "Ana" } } })).status, 400);
  drive.write = write;
  const { status, body } = await call("GET", "/api/state", { cookie });
  assert.deepEqual([status, body.members.length], [200, 0]);
  const answers = [];
  for (let at = 0; at < 45; at += 1) answers.push((await call("GET", "/api/news?seq=0", { cookie })).status);
  assert.deepEqual([answers[0], answers.at(-1)], [200, 429]);
});

test("what an account cannot keep is refused by name, and nobody is told it was saved", async () => {
  const { json: call, session } = await web(undefined, { drive: memoryDrive() }), cookie = await session();
  const { body: { flows: [flow] } } = await call("GET", "/api/state", { cookie }), agent = flow.steps[0].agents[0];
  const big = { ...flow, name: "Big one", bench: Array.from({ length: 5 }, (_, at) => ({ ...agent, id: `big-${at}`, instructions: "x".repeat(190_000) })) };
  const { status, body } = await call("POST", "/api/flows", { cookie, body: { flow: big } });
  assert.equal(status, 400);
  assert.match(body.error, /"Big one" is too big/);
  assert.equal((await call("GET", "/api/state", { cookie })).body.flows.length, 2);
  assert.match((await call("POST", "/api/flows", { cookie, body: { flow: { ...big, about: "x".repeat(2_000_000) } } })).body.error, /too large/);
});

test("a teammate with many skills in many places does not stop the server", async () => {
  const { json: call, session } = await web(undefined, { drive: memoryDrive() }), cookie = await session();
  const skill = () => ({ id: "x".repeat(500), title: "x".repeat(200), source: "github", repo: "x".repeat(500), path: "x".repeat(500), sha: "x".repeat(500) }), skills = (count) => Object.fromEntries(Array.from({ length: count }, (_, at) => [`tech-${at}`, skill()]));
  assert.match((await call("POST", "/api/members", { cookie, body: { member: { name: "Ana", skills: skills(41) } } })).body.error, /at most 40/);
  const ana = (await call("POST", "/api/members", { cookie, body: { member: { name: "Ana", skills: skills(40) } } })).body, [flow] = (await call("GET", "/api/state", { cookie })).body.flows;
  const bench = Array.from({ length: 150 }, (_, at) => ({ id: `ana-${at}`, name: "Ana", member: ana.id }));
  for (const name of ["One", "Two", "Three"]) assert.equal((await call("POST", "/api/flows", { cookie, body: { flow: { ...flow, name, bench } } })).status, 200);
  const { status, body } = await call("GET", "/api/state", { cookie }), text = JSON.stringify(body);
  assert.equal(status, 200);
  assert.ok(text.length < 1_000_000, `${text.length} characters`);
});

test("signing out ends the visit for good, also on a server that started again", async () => {
  const drive = memoryDrive(), { call, session } = await web(undefined, { drive }), cookie = await session(), other = await session();
  assert.equal((await call("GET", "/api/state", { cookie })).status, 200);
  await call("GET", "/auth/logout", { cookie });
  const again = await web(undefined, { drive });
  for (const server of [call, again.call]) assert.deepEqual([(await server("GET", "/api/state", { cookie })).status, (await server("GET", "/api/state", { cookie: other })).status], [401, 200]);
});

test("a cookie counts only with our mark, for its own use, and only while the email may enter", async () => {
  const { call, start, signIn } = await web(undefined, { emails: [] }), { cookie, state } = await start();
  const made = Buffer.from(JSON.stringify({ account: "user_1", email: "me@example.com", visit: "x", until: Date.now() })).toString("base64url");
  for (const wrong of [`__Host-toscanini_session=${made}.bad`, `__Host-toscanini_session=${made}.${"a".repeat(43)}`, cookie.replace("sign_in", "session")]) assert.equal((await call("GET", "/api/state", { cookie: wrong })).status, 401);
  assert.equal((await call("GET", "/auth/callback?code=good", { cookie })).status, 400, "without a state");
  // A sign-in counts once.
  assert.deepEqual([(await call("GET", `/auth/callback?code=good&state=${state}`, { cookie })).status, (await call("GET", `/auth/callback?code=good&state=${state}`, { cookie })).status], [302, 400]);
  const given = (await signIn()).cookies.at(-1);
  assert.match(given, /^__Host-toscanini_session=.*; Path=\/; HttpOnly; SameSite=Lax; Max-Age=604800; Secure$/);
  const closed = await web(undefined, { emails: ["other@example.com"] });
  assert.equal((await closed.call("GET", "/api/state", { cookie: given.split(";")[0] })).status, 401);
  assert.equal((await call("POST", "/api/members", { cookie: given.split(";")[0], headers: { host: "other.example" }, body: {} })).status, 403);
});

test("a link connects one computer to one account, once, and the person can see and end it", async () => {
  const drive = memoryDrive(), user = {}, { call, session } = await web(user, { drive, emails: [] }), people = [];
  for (const id of ["user_1", "user_2"]) { Object.assign(user, { id, email: `${id}@example.com`, email_verified: true }); people.push(await session()); }
  const [mine, other] = people, secret = "k".repeat(43), id = fingerprint(secret), form = { "content-type": "application/x-www-form-urlencoded", origin: URL_HERE };
  const say = (path, cookie, headers = form) => new Promise((done) => { const text = `id=${id}&name=Mac&email=${emailIn(cookie)}`; call("POST", path, { cookie, headers: { ...headers, "content-length": text.length }, raw: text }).then(done); });
  const asks = await call("GET", `/auth/link?id=${id}&name=Mac`, { cookie: mine }); assert.equal(asks.status, 200); assert.match(asks.text, /Titles, links and texts stay on that computer until you turn them on there/);
  const here = async () => { const answer = await call("GET", "/auth/computer", { headers: { authorization: `Bearer ${secret}` } }); return answer.status === 200 ? JSON.parse(answer.text).account : answer.status; };
  assert.equal(await here(), 401, "opening the page connects nothing");
  assert.equal((await say("/auth/link", mine)).status, 200);
  assert.equal((await say("/auth/link", mine)).status, 200);
  assert.equal((await say("/auth/link", other)).status, 409);
  assert.equal(await here(), "user_1");
  const names = async (cookie) => JSON.parse((await call("GET", "/api/account", { cookie })).text).computers.map(({ name }) => name), end = async (cookie, headers = { origin: URL_HERE }) => (await call("DELETE", "/api/account", { cookie, headers, body: { id, email: emailIn(cookie) } })).status;
  assert.deepEqual([await names(mine), await names(other)], [["Mac"], []]);
  assert.equal(await end(other), 200); assert.equal(await here(), "user_1", "of someone else");
  for (const headers of [{ origin: "https://other.example" }, {}]) assert.equal(await end(mine, headers), 403);
  // A form of the page that was there before, in an old window.
  const old = await say("/auth/computers", mine); assert.deepEqual([old.status, old.headers.location, await here()], [303, "/#/account", "user_1"]);
  for (let at = 0; at < 2; at += 1) assert.equal(await end(mine), 200);
  assert.deepEqual(await names(mine), []);
  assert.equal(await here(), 401);
  assert.equal((await say("/auth/link", other)).status, 409, "a used link never works again");
  assert.equal(await here(), 401);
  for (let at = 0; at < 20; at += 1) assert.equal(await createHub(drive).addComputer(`m${at}`, { account: "user_1", email: "", name: "", at: "" }), "");
  assert.match((await say("/auth/link", mine)).text, /too many computers/);
  const together = memoryDrive(), many = createHub(together);
  await Promise.all(Array.from({ length: 30 }, (_, at) => many.addComputer(`n${at}`, { account: "user_1", email: "", name: "", at: "" })));
  assert.ok((await many.computers("user_1")).length <= 20);
});

test("the web shows what ran on a computer, right after it opens, and forgets it with the account", async () => {
  const drive = memoryDrive(), user = { id: "user_1", email: "me@example.com", email_verified: true }, options = { drive }, { call, session } = await web(user, options);
  const cookie = await session(), key = "k".repeat(43), form = { "content-type": "application/x-www-form-urlencoded", origin: URL_HERE }, link = `id=${fingerprint(key)}&name=Mac&email=me@example.com`;
  await call("POST", "/auth/link", { cookie, headers: { ...form, "content-length": link.length }, raw: link });
  const store = openStore(mkdtempSync(join(tmpdir(), "toscanini-mac-"))), project = store.useProject({ path: mkdtempSync(join(tmpdir(), "toscanini-shop-")), name: "Shop" }), at = "2026-01-01T10:00:00.000Z";
  const flow = cleanFlow({ schemaVersion: 1, name: "Flow", types: [], steps: [{ id: "build", name: "Build", agents: [{ id: "dev", name: "Dev", color: "#112233", face: "plain", about: "", skill: null, when: { technologies: null, globs: null, skips: [] }, onReject: "ask", edits: true, instructions: "", rules: [] }] }], bench: [] });
  store.keepRun({ task: "login", project: project.id, title: "Login", type: "Feature", status: "finished", started: at, finished: at, flow, notes: [], reason: "", visits: [{ step: "build", state: "passed", worked: 5, waited: 0, agents: [{ id: "dev", verdict: "approve", accepted: false, seen: true, text: "Done", took: 5, tokens: 1500 }], out: [], answers: [] }] });
  store.keepMiss({ run: "login", project: project.id, task: "Login", title: "Two windows", level: "P2", by: "Codex", link: "", at, why: "Nobody tried", agents: [{ id: "dev", name: "Dev", why: "One only" }], learned: [] });
  const sync = store.sync({ connect: () => ({ account: "user_1", exchange: async (since, changes) => { const body = { since, changes, account: "user_1" }, answer = await call("POST", "/api/sync", { headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "content-length": Buffer.byteLength(JSON.stringify(body)) }, raw: JSON.stringify(body) }); assert.equal(answer.status, 200, answer.text); return JSON.parse(answer.text); } }) });
  sync.texts(true); await sync.now();
  store.close();
  // Each time another server, which starts with an empty room: the first thing asked is the history.
  for (const [path, see] of [
    ["/api/history", ({ tasks, misses }) => assert.deepEqual([tasks.map(({ title }) => title), misses.map(({ title }) => title)], [["Login"], ["Two windows"]])],
    ["/api/eval", ({ tasks, agents }) => assert.deepEqual([tasks, agents[0].name, agents[0].ran, agents[0].missed, agents[0].tokens], [1, "Dev", 1, 1, 1500])],
    [`/api/history/login?project=${project.id}`, ({ visits, flow }) => assert.deepEqual([visits[0].agents[0].text, visits[0].agents[0].tokens, flow.steps[0].name], ["Done", 1500, "Build"])],
  ]) { const other = await web(user, options), answer = await other.json("GET", path, { cookie: await other.session() }); assert.equal(answer.status, 200, path); see(answer.body); }
  // The texts are taken out there and then, also for a server that starts after it. The rest stays.
  const page = await web(user, options), its = await page.session();
  assert.equal((await page.json("PUT", "/api/texts", { cookie: its, body: { on: true } })).status, 400);
  // For one project it is chosen where the tasks run, so here it is not taken for all.
  assert.equal((await page.json("PUT", "/api/texts", { cookie: its, body: { on: false, project: project.id } })).status, 400);
  assert.match(JSON.stringify(await drive.after("accounts/user_1/things", 0)), /Nobody tried/);
  assert.equal((await page.json("PUT", "/api/texts", { cookie: its, body: { on: false } })).status, 200);
  assert.doesNotMatch(JSON.stringify(await drive.after("accounts/user_1/things", 0)), /Login|Done|Nobody tried|Two windows|One only/);
  const after = await web(user, options), { body: { tasks: [task], misses: [problem], shared } } = await after.json("GET", "/api/history", { cookie: await after.session() });
  assert.deepEqual([task.bare, task.status, problem.level, problem.run === task.id, shared], [true, "finished", "P2", true, 0]);
  await call("POST", "/auth/delete", { cookie: await session(), headers: { ...form, "content-length": SURE.length }, raw: SURE });
  assert.deepEqual(await drive.after("accounts/user_1/things", 0), []);
});

test("a person deletes their account: all of it goes, everywhere, and nobody else loses anything", async () => {
  const drive = memoryDrive(), user = {}, options = { drive, emails: [] }, { call, json, session } = await web(user, options);
  const enter = async (id) => { Object.assign(user, { id, email: `${id}@example.com`, email_verified: true }); return session(); };
  const mine = await enter("user_1"), phone = await enter("user_1"), other = await enter("user_2"), key = "k".repeat(43), form = { "content-type": "application/x-www-form-urlencoded", origin: URL_HERE };
  const say = (path, cookie, given, headers = form) => { const text = `${given}&email=${emailIn(cookie)}`; return call("POST", path, { cookie, headers: { ...headers, "content-length": text.length }, raw: text }); };
  const team = async (cookie) => (await json("GET", "/api/state", { cookie })).body.members?.map(({ name }) => name);
  for (const cookie of [mine, other]) assert.equal((await call("POST", "/api/members", { cookie, body: { member: { name: "Ana" } } })).status, 200);
  for (const [cookie, secret] of [[mine, key], [other, "o".repeat(43)]]) await say("/auth/link", cookie, `id=${fingerprint(secret)}&name=Mac`);
  const computer = async (secret) => (await call("GET", "/auth/computer", { headers: { authorization: `Bearer ${secret}` } })).status;

  assert.equal((await call("GET", "/auth/delete")).status, 302);
  assert.equal((await say("/auth/delete", undefined, "sure=delete")).status, 401);
  assert.equal((await say("/auth/delete", mine, "sure=delete", { ...form, origin: "https://other.example" })).status, 403);
  const { origin, ...quiet } = form; assert.equal((await say("/auth/delete", mine, "sure=delete", quiet)).status, 403);
  assert.match((await call("GET", "/auth/delete", { cookie: mine })).text, /Everything of user_1@example\.com on the web is deleted for good/);
  assert.equal((await say("/auth/delete", mine, "sure=")).status, 400);
  assert.deepEqual([await team(mine), await computer(key)], [["Ana"], 200], "asking deletes nothing");

  const gone = await say("/auth/delete", mine, "sure=Delete");
  assert.deepEqual([gone.status, /Everything of user_1@example\.com on the web is gone\./.test(gone.text)], [200, true]); assert.match(gone.cookies[0], /session=; .*Max-Age=0/);
  const again = await web(user, options);
  for (const server of [call, again.call]) for (const cookie of [mine, phone]) assert.equal((await server("GET", "/api/state", { cookie })).status, 401);
  assert.deepEqual([await computer(key), await computer("o".repeat(43)), await team(other)], [401, 200, ["Ana"]]);
  assert.deepEqual([(await drive.after("accounts/user_1/things", 0)).length, (await drive.where("computers", "account", "user_1")).length], [0, 0]);
  assert.doesNotMatch(JSON.stringify(await drive.read(["accounts/user_1", `computers/${fingerprint(key)}`])), /example|Mac|left/);

  assert.match((await say("/auth/delete", mine, "sure=delete")).text, /is deleted<.*The account of user_1@example\.com is closed, and what is left of it is being deleted now\./s, "pressed twice");

  const back = await enter("user_1"); assert.deepEqual(await team(back), []);
  assert.equal((await call("POST", "/api/members", { cookie: back, body: { member: { name: "Bia" } } })).status, 200);
  assert.deepEqual([await team(back), (await call("GET", "/api/state", { cookie: phone })).status], [["Bia"], 401]);

  // Another server that knew the old visit and still has its room, as when one takes the place of the other.
  assert.deepEqual(await team((await again.session())), ["Bia"]);
  await say("/auth/delete", back, "sure=delete"); const third = await enter("user_1");
  assert.deepEqual([(await again.json("GET", "/api/state", { cookie: third })).body.members, (await again.call("GET", "/api/state", { cookie: back })).status], [[], 401]);
});

test("a save that was still arriving stays out of the account that started after it, also on another server", async () => {
  const drive = memoryDrive(), one = await web(undefined, { drive }), two = await web(undefined, { drive }), old = await one.session(), text = JSON.stringify({ member: { name: "Old" } });
  assert.equal((await two.call("GET", "/api/state", { cookie: old })).status, 200);
  const late = connect(two.port(), "127.0.0.1"); let heard = ""; late.on("data", (part) => { heard += part; });
  late.write(`POST /api/members HTTP/1.1\r\nHost: ${HOST}\r\nCookie: ${old}\r\nContent-Type: application/json\r\nContent-Length: ${text.length}\r\nConnection: close\r\n\r\n${text.slice(0, 5)}`);
  await new Promise((done) => setTimeout(done, 50));
  await one.call("POST", "/auth/delete", { cookie: old, headers: { origin: URL_HERE, "content-type": "application/x-www-form-urlencoded", "content-length": SURE.length }, raw: SURE });
  const cookie = await one.session(); assert.equal((await two.call("POST", "/api/members", { cookie, body: { member: { name: "New" } } })).status, 200);
  late.write(text.slice(5)); await new Promise((done) => late.on("close", done)); assert.match(heard, /401/);
  for (const { json } of [one, two]) assert.deepEqual((await json("GET", "/api/state", { cookie })).body.members.map(({ name }) => name), ["New"]);
});

test("a save that waited for Firestore while its account was deleted stays out of the new one", async () => {
  const real = memoryDrive(); let slow = null;
  const drive = { ...real, async after(...asked) { if (slow) { const wait = slow; slow = null; await wait; } return real.after(...asked); } }, { call, json, session } = await web(undefined, { drive }), old = await session();
  assert.equal((await call("GET", "/api/state", { cookie: old })).status, 200);
  let go; slow = new Promise((done) => { go = done; });
  const late = call("POST", "/api/members", { cookie: old, body: { member: { name: "Old" } } }); while (slow) await new Promise((done) => setTimeout(done, 5));
  await call("POST", "/auth/delete", { cookie: old, headers: { origin: URL_HERE, "content-type": "application/x-www-form-urlencoded", "content-length": SURE.length }, raw: SURE });
  const cookie = await session(), members = async () => (await json("GET", "/api/state", { cookie })).body.members.length;
  assert.equal(await members(), 0); go(); assert.equal((await late).status, 401); assert.equal(await members(), 0);
});

test("a deletion that was still arriving takes nothing of the account that started after it", async () => {
  const drive = memoryDrive(), { port, call, json, session } = await web(undefined, { drive }), old = await session(), late = connect(port(), "127.0.0.1"), text = SURE;
  let heard = ""; late.on("data", (part) => { heard += part; });
  late.write(`POST /auth/delete HTTP/1.1\r\nHost: ${HOST}\r\nOrigin: ${URL_HERE}\r\nCookie: ${old}\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: ${text.length}\r\nConnection: close\r\n\r\nsure`);
  await new Promise((done) => setTimeout(done, 50));
  await call("POST", "/auth/delete", { cookie: old, headers: { origin: URL_HERE, "content-type": "application/x-www-form-urlencoded", "content-length": text.length }, raw: text });
  const cookie = await session(); assert.equal((await call("POST", "/api/members", { cookie, body: { member: { name: "New" } } })).status, 200);
  late.write(text.slice(4)); await new Promise((done) => late.on("close", done)); assert.match(heard, /200 OK/);
  assert.deepEqual((await json("GET", "/api/state", { cookie })).body.members.map(({ name }) => name), ["New"]);
});

test("a stranger who keeps trying waits, and does not keep anyone else out", async () => {
  const { call } = await web(undefined, { drive: memoryDrive() }), ask = async (from) => (await call("GET", "/auth/computer", { headers: { authorization: `Bearer ${"z".repeat(43)}`, "cf-connecting-ip": from } })).status;
  let last; for (let at = 0; at < 125; at += 1) last = await ask("1.1.1.1");
  assert.deepEqual([last, await ask("2.2.2.2")], [429, 401]);
});

test("a list of changes with something broken, repeated or empty does not hold the account", async () => {
  const drive = memoryDrive(), { json: call } = await web(undefined, { drive }), secret = "k".repeat(43), headers = { authorization: `Bearer ${secret}` };
  await createHub(drive).addComputer(fingerprint(secret), { account: "user_1", email: "me@example.com", name: "", at: "" });
  const change = (kind, id, body) => ({ kind, id, base: 0, body }), send = (...changes) => call("POST", "/api/sync", { headers, body: { since: 0, account: "user_1", changes } });
  const good = change("member", "ana", JSON.stringify({ name: "Ana" })), deep = `{"name":"x","base":${"[".repeat(50_000)}${"]".repeat(50_000)}}`;
  const broken = [["member", "{}"], ["member", "null"], ["flow", "{}"], ["flow", '{"flow":{"name":"x","steps":[null],"bench":[]},"agents":[]}'], ["lesson", '{"member":"ana","lesson":null}'], ["project", "{}"], ["project", deep], ["member", "not json"]].map(([kind, body], at) => change(kind, `bad-${at}`, body));
  const { status, body } = await send(...broken, good);
  assert.deepEqual([status, body.wrong.length, body.done.map(({ id }) => id), body.things.map(({ id }) => id)], [200, broken.length, ["ana"], ["ana"]]);
  assert.equal((await send(good, good)).status, 400);
  assert.equal((await send(...Array.from({ length: 201 }, (_, at) => change("member", `m${at}`, good.body)))).status, 400);
  // The first version does not know what came back, so it gets a reason and stops.
  assert.match((await call("POST", "/api/sync", { headers, body: { since: 0, changes: [broken[0]] } })).body.error, /could not be kept/);
  // What a computer thinks is of another account is not even written.
  assert.equal((await call("POST", "/api/sync", { headers, body: { since: 0, account: "user_2", changes: [change("member", "bia", good.body)] } })).status, 401);
  assert.equal((await send()).body.things.length, 1);
});

test("no more than a few requests of one person run at the same time, and a failure inside says nothing about the server", async () => {
  const drive = memoryDrive(), { json: call, session } = await web(undefined, { drive }), cookie = await session(), read = drive.after;
  let open; const gate = new Promise((done) => (open = done));
  drive.after = async (...given) => { await gate; return read(...given); };
  const many = Array.from({ length: 12 }, () => call("GET", "/api/state", { cookie }));
  // The refused ones answer while the others still wait: on a slow computer a fixed time was over before all of them had arrived.
  let refused = 0; for (const one of many) one.then(() => { refused += 1; }, () => {});
  for (let wait = 0; refused < 9 && wait < 500; wait += 1) await new Promise((done) => setTimeout(done, 10));
  open();
  const answers = (await Promise.all(many)).map(({ status }) => status).sort();
  assert.deepEqual([answers.filter((status) => status === 200).length, answers.filter((status) => status === 429).length], [3, 9]);
  assert.equal((await call("GET", "/api/state", { cookie })).status, 200);
  drive.after = async () => { throw Object.assign(new Error("ENOENT: /srv/secret"), { code: "ENOENT" }); };
  assert.doesNotMatch((await call("GET", "/api/state", { cookie })).body.error, /srv/);
});

test("what costs more than what is left goes through once, and leaves a debt", (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: 1 });
  const may = createLimit(10, 1000);
  assert.deepEqual([may("a", 25), may("a"), may("b")], [true, false, true]);
  context.mock.timers.tick(1400); assert.equal(may("a"), false);
  context.mock.timers.tick(200); assert.equal(may("a"), true);
});

test("one flow cannot name the same agents again and again", async () => {
  const { json: call, session } = await web(undefined, { drive: memoryDrive() }), cookie = await session(), agent = { id: "a", name: "A", instructions: "x".repeat(100_000) };
  const { status, body } = await call("POST", "/api/check-flow", { cookie, body: { flow: { name: "x", steps: Array.from({ length: 5 }, (_, at) => ({ id: `s${at}`, name: "S", agents: Array(50).fill({ id: "a", name: "A" }) })), bench: [] } } });
  assert.deepEqual([status, body.error], [400, "A flow can have at most 200 agents"]);
  const steps = Array.from({ length: 200 }, (_, at) => ({ id: `s${at}`, name: "S", agents: Array(200).fill("a") })), began = Date.now();
  assert.match(faultIn("flow", JSON.stringify({ flow: { name: "x", steps, bench: [] }, agents: [agent] })), /too many agents/);
  assert.ok(Date.now() - began < 500);
});

test("a thousand things open without reading the team for each one", () => {
  const store = openStore(mkdtempSync(join(tmpdir(), "toscanini-many-")));
  for (let at = 0; at < 600; at += 1) { store.createMember({ name: `M${at}` }); store.createFlow({ name: `F${at}`, steps: [], bench: [{ id: "a", name: "A" }] }); }
  const began = Date.now();
  assert.equal(store.flows().items.length, 602);
  assert.ok(Date.now() - began < 1500, `${Date.now() - began} ms`);
  store.close();
});

test("turns, pace and addresses", async () => {
  const take = createTurns(2, 3), [one, two] = [take("a"), take("a")];
  assert.deepEqual([!!one, !!two, take("a"), !!take("b"), take("c")], [true, true, null, true, null]);
  one(); one();
  assert.deepEqual([!!take("a"), take("a"), take("c")], [true, null, null]);
  assert.equal(placeOf("2001:db8::1"), placeOf("2001:0db8:0:0:ffff::2"));
  assert.notEqual(placeOf("2001:db8::1"), placeOf("2001:db8:0:1::1"));
  assert.equal(placeOf("::ffff:1.2.3.4"), "1.2.3.4");
  const { call } = await web(undefined, { drive: memoryDrive() }), ask = async (path, from, more = {}) => (await call("GET", path, { headers: { "x-forwarded-for": from, ...more } })).status;
  const last = async (count, ...given) => { let status; for (let at = 0; at < count; at += 1) status = await ask(...given); return status; };
  const stranger = { authorization: `Bearer ${"z".repeat(43)}` };
  // A visitor can write the first address, and not the last one.
  assert.deepEqual([await last(125, "/auth/computer", "6.6.6.6, 1.1.1.1", stranger), await ask("/auth/computer", "7.7.7.7, 1.1.1.1", stranger), await ask("/auth/computer", "6.6.6.6, 2.2.2.2", stranger)], [429, 429, 401]);
  assert.deepEqual([await last(32, "/auth/callback?code=x", "1.1.1.1"), await ask("/auth/callback?code=x", "2.2.2.2")], [429, 400]);
});

test("what is read counts in the day of the account, and a disconnected computer stops costing", async () => {
  const hub = createHub(memoryDrive(), { reads: 30 });
  await hub.exchange("user_1", 0, Array.from({ length: 20 }, (_, at) => ({ kind: "member", id: `m${at}`, base: 0, body: "1" })));
  await assert.rejects(hub.exchange("user_1", 0, []), /too much today/);
  await hub.exchange("user_2", 0, []);

  const drive = memoryDrive(), { call } = await web(undefined, { drive, perMinute: 20 }), secret = "k".repeat(43), ask = async () => (await call("GET", "/auth/computer", { headers: { authorization: `Bearer ${secret}` } })).status, read = drive.read;
  await createHub(drive).addComputer(fingerprint(secret), { account: "user_1", email: "me@example.com", name: "", at: "" });
  let reads = 0; drive.read = (paths) => { reads += 1; return read(paths); };
  for (let at = 0; at < 60; at += 1) await ask();
  assert.ok(reads <= 22, `${reads} reads`);
});

test("links to GitHub have a limit for each account", async () => {
  const { call, session } = await web(undefined, { drive: memoryDrive() }), cookie = await session(), ask = () => call("POST", "/api/github/skills", { cookie, body: { link: "not a link" } });
  let last; for (let at = 0; at < 13; at += 1) last = await ask();
  assert.deepEqual([last.status, /GitHub/.test(last.text)], [429, true]);
  assert.equal((await call("GET", "/api/state", { cookie })).status, 200);
});

test("a computer and a page each listen only to their own account", async () => {
  const drive = Object.assign(memoryDrive(), { pass: (account) => ({ account }) }), user = {}, { json: call, session } = await web(user, { drive, emails: [] }), secret = "k".repeat(43);
  await createHub(drive).addComputer(fingerprint(secret), { account: "user_2", email: "b@example.com", name: "", at: "" });
  for (const id of ["user_1", "user_2"]) { Object.assign(user, { id, email: `${id}@example.com`, email_verified: true }); assert.equal((await call("GET", "/api/listen", { cookie: await session() })).body.pass.account, id); }
  assert.equal((await call("GET", "/api/listen", { headers: { authorization: `Bearer ${secret}` } })).body.pass.account, "user_2");
});

test("answers nobody reads are dropped, and never keep anyone waiting", async () => {
  const out = [], hold = createOutbox(100, 150), item = (name, size) => hold(name, size, () => out.push(`${name}${size}`));
  item("a", 60); const read = item("a", 30); item("a", 50); assert.deepEqual(out, ["a60"]);
  read(); item("b", 90); assert.deepEqual(out, ["a60"]);
  item("c", 40); assert.deepEqual(out, ["a60", "a50"]);

  const drive = memoryDrive(), given = await web(undefined, { drive }), cookie = await given.session(), big = Array.from({ length: 50 }, (_, at) => ({ kind: "member", id: `m${at}`, base: 0, body: JSON.stringify({ name: "M", instructions: "x".repeat(195_000) }) }));
  await createHub(drive).exchange("user_1", 0, big);
  let closed = 0;
  const sockets = Array.from({ length: 8 }, () => { const socket = connect(given.port(), "127.0.0.1"); socket.pause(); socket.on("error", () => {}); socket.on("close", () => { closed += 1; }); return socket; });
  for (const socket of sockets) { socket.write(`GET /api/state HTTP/1.1\r\nHost: ${HOST}\r\nCookie: ${cookie}\r\n\r\n`); await new Promise((done) => setTimeout(done, 150)); }
  assert.equal((await given.call("GET", "/api/news?seq=0", { cookie })).status, 200);
  assert.equal((await given.call("GET", "/api/state", { cookie })).status, 200);
  for (const socket of sockets) socket.destroy();
});

test("signing out counts even without the database", async () => {
  const drive = memoryDrive(), { call, session } = await web(undefined, { drive }), cookie = await session(), { write } = drive;
  drive.write = async () => { throw new Error("down"); };
  const left = await call("GET", "/auth/logout", { cookie });
  drive.write = write;
  assert.deepEqual([left.status, (await call("GET", "/api/state", { cookie })).status], [302, 401]);
  assert.match(left.cookies[0], /Max-Age=0/);
});

test("a save says which number is its own, and says nothing when someone else saved meanwhile", async () => {
  const drive = memoryDrive(), { call, session } = await web(undefined, { drive }), cookie = await session(), add = (name) => call("POST", "/api/members", { cookie, body: { member: { name } } }), mark = ({ headers }) => (headers["toscanini-changed"] ?? "").split(" ").map(Number);
  const state = async () => JSON.parse((await call("GET", "/api/state", { cookie })).text).sync.changed, start = await state();
  // Two windows: the first saves, and the second one sees another number than it has.
  const first = mark(await add("Ana"));
  assert.deepEqual([first[0], await state()], [start, first[1]]);
  assert.notEqual(first[1], start);
  assert.equal(mark(await add("Bia"))[0], first[1]);
  const together = await Promise.all([add("C"), add("D")]), now = await state();
  for (const answer of together) { const [before, after] = mark(answer); assert.ok(!before || after !== now || before !== first[1] + 1 || after === before + 1, `${before} ${after}`); }
});

test("strangers share an amount for the day, and never stand in the way of a computer this server knows", async () => {
  const drive = memoryDrive(), hub = createHub(drive, { strangersADay: 5 });
  await hub.addComputer("mine", { account: "user_1", email: "", name: "", at: "" });
  assert.equal((await hub.computer("mine")).account, "user_1");
  for (let at = 0; at < 5; at += 1) assert.equal(await hub.computer(`x${at}`), null);
  await assert.rejects(hub.computer("x9"), /Try again later/);
  assert.equal((await hub.computer("mine", true)).account, "user_1");
  // The page with the computers opens also when the day of the account is over.
  const spent = createHub(drive, { reads: 1, writes: 1 }); await spent.exchange("user_1", 0, []).catch(() => {});
  await assert.rejects(spent.exchange("user_1", 0, []), /too much today/);
  assert.equal((await spent.computers("user_1")).length, 1);
  await spent.removeComputer("mine", "user_1"); assert.equal((await spent.computers("user_1")).length, 0);
});

test("what only looks like a list is not one", () => {
  const steps = [...Array.from({ length: 199 }, (_, at) => ({ id: `s${at}`, name: "S", agents: Array(199).fill({ id: "a", name: "A" }) }))], base = { name: "x", steps, bench: [] };
  for (const agents of [{ length: -1_000_000 }, { length: "x" }]) for (const flow of [{ ...base, steps: [...steps, { id: "last", name: "S", agents }] }, { ...base, bench: agents }]) {
    const began = Date.now();
    assert.throws(() => cleanFlow(flow), /must be a list/);
    assert.ok(Date.now() - began < 100);
  }
});

// ---- a key for the history, for a machine in the cloud

const FORM = { "content-type": "application/x-www-form-urlencoded", origin: URL_HERE }, AT = "2026-01-01T10:00:00.000Z";
const agentNamed = (id) => ({ id, name: `The ${id}`, color: "#112233", face: "plain", about: "", skill: null, when: { technologies: null, globs: null, skips: [] }, onReject: "ask", edits: true, instructions: "Secret way", rules: [] });
const FLOW = cleanFlow({ schemaVersion: 1, name: "Flow", types: [], steps: [{ id: "build", name: "Build", agents: [agentNamed("dev")] }], bench: [] });
const ranVisit = (state = "passed") => ({ step: "build", state, worked: 5, waited: 0, agents: [{ id: "dev", verdict: state === "passed" ? "approve" : "", accepted: false, seen: true, text: "Maria said so", took: 5 }], out: [], answers: [] });
const ranTask = (at, more = {}) => ({ task: `20260101-${String(100000 + at)}-login`, project: "another", title: "Login of Maria", type: "Feature", status: "finished", started: new Date(Date.parse(AT) + at * 60_000).toISOString(), finished: AT, flow: FLOW, notes: ["Maria"], reason: "Maria", visits: [ranVisit()], ...more });
const gotThrough = (more = {}) => ({ run: "20260101-100000-login", project: "another", task: "Login of Maria", title: "Maria saw it", level: "P1", by: "Maria", link: "", at: AT, why: "Maria", agents: [], learned: [], ...more });
/** Studio on the web with a computer that has the project Shop, and what is needed to make a key and use it. */
async function cloud(options = {}) {
  const drive = options.drive ?? memoryDrive(), user = { id: "user_1", email: "user_1@example.com", email_verified: true }, site = await web(user, { emails: [], ...options, drive }), hub = createHub(drive), { call, session } = site;
  const enter = (id) => { Object.assign(user, { id, email: `${id}@example.com` }); return session(); };
  const cookie = await session(), store = openStore(mkdtempSync(join(tmpdir(), "toscanini-mac-"))), sync = store.sync({ connect: () => ({ account: "user_1", exchange: (since, changes) => hub.exchange("user_1", since, changes) }) });
  const project = store.useProject({ path: mkdtempSync(join(tmpdir(), "toscanini-shop-")), name: "Shop" });
  await sync.now();
  const change = async (method, body, by = cookie, headers = { origin: URL_HERE }) => { const answer = await call(method, "/api/account", { cookie: by, headers, body: body && { email: emailIn(by), ...body } }); return { status: answer.status, ...JSON.parse(answer.text) }; };
  const look = (by = cookie) => change("GET", undefined, by);
  const fresh = () => randomBytes(32).toString("base64url");
  const make = async (projects = [project.id]) => { const secret = fresh(), answer = await change("POST", { secret, projects }); assert.equal(answer.status, 200, answer.error); return { secret, id: `key-${fingerprint(secret)}`, ...answer }; };
  const send = async (secret, body, method = "POST", path = "/api/history") => { const raw = body && JSON.stringify(path === "/api/history" ? { repository: "shop", ...body } : body), answer = await call(method, path, { headers: { authorization: `Bearer ${secret}`, ...(raw ? { "content-type": "application/json", "content-length": Buffer.byteLength(raw) } : {}) }, raw }); return { status: answer.status, body: JSON.parse(answer.text) }; };
  const things = async (kind = "run") => (await drive.after("accounts/user_1/things", 0)).filter((item) => item.kind === kind && item.body !== null).map((item) => ({ ...item, body: JSON.parse(item.body) }));
  const counter = async () => (await drive.read(["accounts/user_1"]))[0];
  return { ...site, drive, hub, cookie, enter, store, sync, project, change, look, fresh, make, send, things, counter };
}
const only = (...runs) => ({ runs, misses: [] });
/** Limits give back a little with every millisecond, so what counts them has a clock that moves only when told: `pass(ms)`. */
async function still(work) {
  const real = Date.now; let now = real();
  Date.now = () => now;
  try { return await work((ms) => { now += ms; }); } finally { Date.now = real; }
}
/** A record as big as this, for the hub alone. */
const bulk = (n, size, more = {}) => ({ kind: "run", name: `r-${n}`, date: n, body: JSON.stringify({ started: AT, status: "finished", visits: [], flow: { steps: [] }, n, fill: "x".repeat(size), ...more }) });
const KEY = { account: "user_1", email: "", name: "Shop", at: AT, projects: '["shop"]', kept: "[]" };
const withKeys = async (hub, ...names) => { await hub.exchange("user_1", 0, [{ kind: "project", id: "shop", base: 0, body: '{"name":"Shop"}' }]); for (const name of names) assert.equal(await hub.addComputer(name, KEY), ""); };
/** Adds with a key of the hub alone, to its project "shop". */
const adding = (hub, name, items) => hub.add(name, "user_1", "shop", () => items);

/** Another project of the same computer, in the account. */
const another = async ({ store, sync }, name) => { const { id } = store.useProject({ path: mkdtempSync(join(tmpdir(), "toscanini-more-")), name }); await sync.now(); return id; };

test("a person makes one key for the projects they choose, sees it once, and can disconnect it", async () => {
  const site = await cloud(), { look, change, fresh, make, project, drive, enter, send, cookie } = site, api = await another(site, "api"), ids = [project.id, api];
  assert.deepEqual(await look(), { status: 200, email: "user_1@example.com", computers: [], keys: [], projects: [{ id: api, name: "api", twin: false }, { id: project.id, name: "Shop", twin: false }] });
  const made = await make(ids), { secret, id, key, line, host } = made;
  assert.deepEqual([line, host, key], [`TOSCANINI_HISTORY_KEY=${secret}`, HOST, { id, name: "Shop and api", at: key.at, code: wordsOf(id), projects: ids }]);
  const after = await look(); assert.deepEqual([after.keys, after.computers], [[key], []]);
  assert.ok(!JSON.stringify([after, await drive.where("computers", "account", "user_1")]).includes(secret), "it is shown once and not kept");
  // The same secret again is the same key, as the server has it, also with other projects.
  for (const projects of [ids, [api], ["gone"]]) assert.deepEqual(await change("POST", { secret, projects }), { status: 200, key, line, host });
  assert.equal((await look()).keys.length, 1);

  const other = await enter("user_2"), mine = (given) => ({ secret: fresh(), projects: [project.id], ...given });
  assert.deepEqual((await look(other)).projects, []);
  for (const [given, by, status] of [[mine(), other, 409], [mine({ secret }), other, 409], [mine({ projects: ["none"] }), cookie, 409], [mine({ projects: [project.id, "none"] }), cookie, 409], [mine({ secret: "short" }), cookie, 400], ...[[], undefined, "shop", [project.id, project.id], [1], Array.from({ length: 21 }, (_, at) => `p-${at}`)].map((projects) => [mine({ projects }), cookie, 400])]) { const answer = await change("POST", given, by); assert.equal(answer.status, status, JSON.stringify(given)); assert.ok(answer.error); }
  assert.equal((await change("PUT", { id, projects: [api], was: ids }, other)).status, 409);
  assert.equal((await change("DELETE", { id }, other)).status, 200);
  assert.deepEqual([(await look()).keys, (await look(other)).keys], [[key], []], "nobody else changes or ends it");

  assert.equal((await send(secret, only(ranTask(1)))).status, 200);
  for (let at = 0; at < 2; at += 1) assert.deepEqual(await change("DELETE", { id }), { status: 200 });
  assert.equal((await send(secret, only(ranTask(2)))).status, 401);
  for (const answer of [await change("POST", { secret, projects: ids }), await change("PUT", { id, projects: [api], was: ids })]) assert.equal(answer.status, 409, "it does not come back");
  assert.equal((await change("POST", { secret, projects: ids })).error, "This key was disconnected. Make a new one.");
  assert.equal((await send(secret, only(ranTask(2)))).status, 401);
});

test("the page of the account changes only from Studio itself, with JSON, and needs a visit", async () => {
  const { look, change, make, call, cookie, project, fresh } = await cloud(), { id, key } = await make(), bodies = { POST: { secret: fresh(), projects: [project.id] }, PUT: { id, projects: [project.id], was: [project.id] }, DELETE: { id } };
  for (const [method, body] of Object.entries(bodies)) {
    for (const headers of [{}, { origin: "https://other.example" }, { origin: "null" }]) assert.equal((await change(method, body, cookie, headers)).status, 403, method);
    assert.equal((await change(method, body, cookie, { origin: URL_HERE, "content-type": "text/plain" })).status, 415);
    assert.equal((await change(method, body, "")).status, 401);
    for (const raw of ["{", "", `"${"x".repeat(4000)}"`]) assert.equal((await call(method, "/api/account", { cookie, raw, headers: { origin: URL_HERE, "content-type": "application/json", "content-length": raw.length } })).status, 400, `${method} ${raw.slice(0, 9)}`);
  }
  const send = async (method, value) => { const raw = JSON.stringify(value), { status, text } = await call(method, "/api/account", { cookie, raw, headers: { origin: URL_HERE, "content-type": "application/json", "content-length": raw.length } }); return [status, JSON.parse(text).error]; };
  for (const method of Object.keys(bodies)) for (const body of [null, 1, "x", [], {}, { ...bodies[method] }, { ...bodies[method], email: ["user_1@example.com"] }]) assert.deepEqual(await send(method, body), [400, "This does not say which account it is for. Reload the page."], `${method} ${JSON.stringify(body)}`);
  // What is not a text is not right, and never a fault of the server.
  const text = key.id.slice(4), list = [project.id], wrong = { POST: [[{ secret: [bodies.POST.secret] }, /not complete/], [{ secret: 5 }, /not complete/], [{ projects: [list] }, /from 1 to 20/]], PUT: [[{ id: [id] }, /not a key/], [{ id: text }, /not a key/], [{ projects: [list] }, /from 1 to 20/], [{ was: [list] }, /which projects/], [{ was: project.id }, /which projects/]], DELETE: [[{ id: [id] }, /not a computer or a key/], [{ id: null }, /not a computer or a key/], [{ id: "x" }, /not a computer or a key/]] };
  for (const [method, all] of Object.entries(wrong)) for (const [more, says] of all) { const { status, error } = await change(method, { ...bodies[method], ...more }); assert.equal(status, 400, method); assert.match(error, says); }
  assert.equal((await change("PATCH", {})).status, 405);
  assert.deepEqual((await look()).keys, [key]);
  // Where this was before.
  const to = async (by) => { const { status, headers } = await call("GET", "/auth/computers", by ? { cookie: by } : {}); return [status, headers.location]; };
  assert.deepEqual(await to(cookie), [302, "/#/account"]); assert.match((await to())[1], /^https:\/\/api\.workos\.com\//);
});

test("what a browser asks for by itself starts no sign-in, so the one on its way is not lost", async () => {
  const { call } = await web();
  for (const path of ["/icon.svg?v=2", "/icon.svg", "/favicon.ico", "/licenses.txt", "/assets/index.js"]) { const answer = await call("GET", path); assert.deepEqual([answer.status, answer.cookies, answer.headers.location], [401, [], undefined], path); }
  for (const path of ["/", "/?a=b.svg", "/index.html", "/anything"]) assert.equal((await call("GET", path)).headers.location, "/auth/login", path);
});

test("a page that shows one account changes nothing in another one that was opened meanwhile in the same browser", async () => {
  const site = await cloud(), { look, change, make, enter, fresh, project, cookie } = site, { id, key } = await make(), other = await enter("user_2"), email = "user_1@example.com", says = { status: 409, error: "Another account is open in this browser now. Reload the page." };
  for (const [method, body] of [["POST", { secret: fresh(), projects: [project.id] }], ["PUT", { id, projects: [project.id], was: [project.id] }], ["DELETE", { id }]]) assert.deepEqual(await change(method, { ...body, email }, other), says);
  assert.deepEqual([(await look()).keys, (await look(other)).keys], [[key], []]);
  for (let at = 0; at < 2; at += 1) assert.equal((await change("DELETE", { id, email }, cookie)).status, 200, "the same account, twice");
});

test("nobody changes the key of another person, also with projects of their own", async () => {
  const site = await cloud(), { look, change, make, enter, hub, project } = site, { id, key } = await make(), other = await enter("user_2");
  await hub.exchange("user_2", 0, [{ kind: "project", id: "theirs", base: 0, body: '{"name":"Theirs"}' }, { kind: "project", id: project.id, base: 0, body: '{"name":"Shop"}' }]);
  for (const projects of [["theirs"], [project.id]]) assert.equal((await change("PUT", { id, projects, was: [project.id] }, other)).status, 409);
  assert.deepEqual((await look()).keys, [key]);
  assert.equal(await hub.changeKey(id, "user_2", [{ id: "theirs", name: "Theirs" }], [project.id]), null);
});

test("Account shows each connected computer with its code, the oldest first", async () => {
  const { look, hub } = await cloud(), ids = ["b", "a"].map((letter) => fingerprint(letter.repeat(43))), at = ["2026-02-01T10:00:00.000Z", "2026-01-01T10:00:00.000Z"];
  for (const [n, name] of ["Newer", "<b>x</b>"].entries()) await hub.addComputer(ids[n], { account: "user_1", email: "user_1@example.com", name, at: at[n] });
  assert.deepEqual((await look()).computers, [1, 0].map((n) => ({ id: ids[n], name: ["Newer", "<b>x</b>"][n], at: at[n], code: wordsOf(ids[n]) })));
});

test("a computer whose fingerprint begins like the name of a key is still a computer", async () => {
  const { look, hub, drive } = await cloud(), id = `key-${"x".repeat(39)}`; assert.equal(id.length, 43);
  assert.equal(await hub.addComputer(id, { account: "user_1", email: "", name: "Mac", at: AT }), "");
  for (let at = 0; at < 5; at += 1) assert.equal(await hub.addComputer(`key-${at}`, KEY), "", "it is none of the 5 keys");
  const { computers, keys } = await look(); assert.deepEqual([computers.map((one) => one.id), keys.length], [[id], 5]);
  const tired = createHub(drive, { keysADay: 1 }); for (let at = 0; at < 3; at += 1) await tired.computer(id, true); assert.equal(tired.keysOpen("user_1"), true, "and costs the keys nothing");
});

test("a key can have 20 projects, and its name says the first ones and how many more", async () => {
  const { change, fresh, hub, make, project } = await cloud(), ids = Array.from({ length: 21 }, (_, at) => `p-${at}`);
  await hub.exchange("user_1", 1e9, ids.map((id) => ({ kind: "project", id, base: 0, body: JSON.stringify({ name: id.toUpperCase() }) })));
  const made = await change("POST", { secret: fresh(), projects: ids.slice(0, 20) }); assert.deepEqual([made.status, made.key.name, made.key.projects.length], [200, "P-0, P-1, P-2 and 17 more", 20]);
  const { id } = await make(), names = []; let was = [project.id];
  for (const many of [1, 2, 4, 5, 20]) { const answer = await change("PUT", { id, projects: ids.slice(0, many), was }); was = answer.projects; names.push(answer.name); }
  assert.deepEqual(names, ["P-0", "P-0 and P-1", "P-0, P-1, P-2 and P-3", "P-0, P-1, P-2 and 2 more", "P-0, P-1, P-2 and 17 more"]);
  assert.match((await change("PUT", { id, projects: ids, was })).error, /^Choose from 1 to 20 projects for a key\.$/);
});

test("looking up keys costs the person who asks, found or not, has an end each day, and leaves the day of the keys and of Studio alone", async () => {
  const drive2 = memoryDrive(), alone = createHub(drive2); await withKeys(alone, "key-a");
  await still(async () => {
    for (let at = 0; at < 300; at += 1) await alone.look("user_1", at % 2 ? "nothing" : "key-a");
    await assert.rejects(alone.look("user_1", "key-a"), (error) => error.status === 429);
    assert.equal((await alone.look("user_2", "key-a")).found, null, "another person has their own");
    assert.equal(alone.keysOpen("user_1"), true); assert.equal((await alone.projects("user_1")).length, 1);
  });
  // Nothing of it was taken from the day of the keys.
  const tired = createHub(drive2, { keysADay: 1, reads: 1 }); for (let at = 0; at < 5; at += 1) assert.ok((await tired.look("user_1", "key-a")).found); assert.equal(tired.keysOpen("user_1"), true);
});

test("the same key asked again and again ends with a message, and it can still be used", async () => {
  const { change, make, project, send } = await cloud({ perMinute: 1e6 }), { secret, id } = await make();
  await still(async (pass) => {
    let status = 200, many = 0, error; while (status === 200 && many < 400) { ({ status, error } = await change("POST", { secret, projects: [project.id] })); many += 1; }
    assert.deepEqual([status, error], [429, "This account did too much today. It goes on by itself in a while."]); assert.ok(many > 250, String(many));
    assert.equal((await change("DELETE", { id })).status, 429); assert.equal((await send(secret, only())).status, 200);
    pass(10 * 60_000); assert.equal((await change("DELETE", { id })).status, 200, "some minutes later it goes on");
  });
});

test("changing a key has an end each day too, and then nothing changes", async () => {
  const drive = memoryDrive(), hub = createHub(drive); await withKeys(hub, "key-a"); const both = [["shop"], ["api"]]; let went = 0;
  await still(async () => { await assert.rejects(async () => { for (; went < 400; went += 1) await hub.changeKey("key-a", "user_1", both[(went + 1) % 2].map((id) => ({ id, name: id })), both[went % 2]); }, (error) => error.status === 429); });
  assert.ok(went > 250 && went < 300, String(went)); assert.equal((await drive.read(["computers/key-a"]))[0].projects, JSON.stringify(both[went % 2]));
});

test("what a key added to a project that was taken out stays when the key is full, and goes on when it is marked again", async () => {
  const site = await cloud(), { make, send, things, change, project, drive } = site, api = await another(site, "api"), { secret, id } = await make([project.id, api]);
  const many = (from, count, visits = 1) => Array.from({ length: count }, (_, n) => ranTask(from + n, { visits: Array(visits).fill(ranVisit()) })), told = (from, count) => Array.from({ length: count }, (_, n) => gotThrough({ link: `https://x.yy/${from + n}`, at: new Date(Date.parse(AT) + (from + n) * 1000).toISOString() }));
  const add = async (repository, runs, misses = []) => { for (let at = 0; at < Math.max(runs.length, misses.length); at += 10) { const { status, body } = await send(secret, { repository, runs: runs.slice(at, at + 10), misses: misses.slice(at, at + 10) }); assert.equal(status, 200); assert.deepEqual([...new Set([...body.runs, ...body.misses])], ["kept"]); } };
  const count = async () => { const all = [...await things(), ...await things("miss")]; return ["run", "miss"].flatMap((kind) => [project.id, api].map((wanted) => all.filter((one) => one.kind === kind && one.body.project === wanted).length)); };
  await add("api", many(1, 20), told(1, 20));
  await change("PUT", { id, projects: [project.id], was: [project.id, api] });
  await add("shop", many(100, 70), told(100, 110)); assert.deepEqual(await count(), [60, 20, 100, 20]);
  // Marked again: it goes on with the same records, and from now on they make room as any other.
  await change("PUT", { id, projects: [project.id, api], was: [project.id] });
  await add("api", many(1, 20, 2)); assert.deepEqual(await count(), [60, 20, 100, 20]);
  await add("shop", many(300, 5)); assert.deepEqual(await count(), [65, 15, 100, 20]);
  // The key knows each record it still has, and no other.
  assert.equal(JSON.parse((await drive.read([`computers/${id}`]))[0].kept).length, 200);
});

test("a key goes on knowing only the newest of what it added to projects it does not have", async () => {
  const drive = memoryDrive(), hub = createHub(drive), entry = (n, project) => ({ kind: "run", name: `r-${n}`, project, id: `run-${n}`, seq: n, date: n });
  await hub.addComputer("key-a", { ...KEY, projects: '["shop","api"]', kept: JSON.stringify([...Array.from({ length: 1200 }, (_, n) => entry(n, "api")), entry(0, "shop")]) });
  await hub.changeKey("key-a", "user_1", [{ id: "shop", name: "Shop" }], ["shop", "api"]);
  const kept = JSON.parse((await drive.read(["computers/key-a"]))[0].kept); assert.deepEqual([kept.length, kept[0], kept.at(-1)], [1001, entry(200, "api"), entry(0, "shop")]);
});

test("a name that only looks like an id finds its project, and the id of one that is not marked never finds another", async () => {
  const site = await cloud(), { make, send, things } = site, long = "a-very-long-name-for-a-project-that-nobody-would-ever-write", ids = [await another(site, "my--shop"), await another(site, long)], spaced = await another(site, long.replaceAll("-", " ")), { secret } = await make(ids);
  const to = async (repository) => { const { status, body } = await send(secret, { repository, ...only(ranTask(1)) }); return [status, body.why]; };
  for (const word of ["my--shop", "my-shop", long, long.slice(0, 48).replace(/-$/, "")]) assert.deepEqual(await to(word), [200, undefined], word);
  assert.deepEqual((await things()).map(({ body }) => body.project).sort(), [...ids].sort());
  for (const word of [spaced, `${long.slice(0, 48)}-abc123`, `${long}-too`]) assert.deepEqual(await to(word), [403, "project"], word);
});

/** What a browser sends from the only form of a page: where, and each field as the page has it, with what the person wrote. */
function formIn(text, written = {}) {
  const plain = (value) => value.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(code)), [, to] = /<form method="post" action="([^"]+)">/.exec(text), fields = new URLSearchParams();
  for (const [input] of text.matchAll(/<input[^>]*>/g)) { const name = / name="([^"]*)"/.exec(input)[1]; fields.set(name, written[name] ?? plain(/ value="([^"]*)"/.exec(input)?.[1] ?? "")); }
  return { to, raw: fields.toString() };
}
test("the small pages work as a browser uses them: their own form, no script, and a name is only text", async () => {
  const { call, cookie, look, enter } = await cloud(), name = `<b>x</b>"'&`, mark = fingerprint("m".repeat(43)), get = (path, by = cookie) => call("GET", path, { cookie: by });
  const press = (text, written, headers = FORM, by = cookie) => { const { to, raw } = formIn(text, written); return call("POST", to, { cookie: by, raw, headers: { ...headers, "content-length": Buffer.byteLength(raw) } }); };
  const small = ({ headers, text }, title) => { assert.ok(text.includes(`<h1>${title}</h1>`) && text.includes(`<title>${title}</title>`), text); assert.match(headers["content-security-policy"], /^default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'$/); assert.equal(headers["referrer-policy"], "same-origin"); assert.doesNotMatch(text, /<script|<b>x| on\w+=|javascript:/i); assert.match(text, /class="brand"/); };
  const asks = await get(`/auth/link?${new URLSearchParams({ id: mark, name })}`); assert.equal(asks.status, 200); small(asks, "Connect &#60;b&#62;x&#60;/b&#62;&#34;&#39;&#38;?");
  assert.ok(asks.text.includes(`<strong>${wordsOf(mark)}</strong>`)); assert.equal(formIn(asks.text).to, "/auth/link");
  assert.match(asks.text, /connected to the account of <strong>user_1@example\.com<\/strong>/); assert.match(asks.text, /<form .*<button class="solid">Connect<\/button>.*<\/form>/s);
  for (const headers of [{ "content-type": FORM["content-type"] }, { ...FORM, origin: "https://other.example" }]) assert.equal((await press(asks.text, {}, headers)).status, 403);
  assert.deepEqual((await look()).computers, []);
  const done = await press(asks.text); assert.equal(done.status, 200); small(done, "Connected");
  assert.deepEqual((await look()).computers.map((one) => [one.id, one.name, one.code]), [[mark, name, wordsOf(mark)]]);
  const other = await enter("user_2"), theirs = await get(`/auth/link?${new URLSearchParams({ id: mark, name })}`, other), used = await press(theirs.text, {}, FORM, other); assert.equal(used.status, 409); small(used, "This computer was not connected"); assert.match(used.text, /already used.*href="\/#\/account"/s);
  const broken = await get("/auth/link?id=x"); assert.equal(broken.status, 400); small(broken, "This link is not complete");

  const sure = await get("/auth/delete"); assert.equal(sure.status, 200); small(sure, "Delete your account?"); assert.equal(formIn(sure.text).to, "/auth/delete"); assert.doesNotMatch(sure.text, /role="alert"/); assert.match(sure.text, /<form .*<button class="solid danger">Delete my account<\/button>.*<\/form>/s);
  for (const text of ["", "remove"]) { const no = await press(sure.text, { sure: text }); assert.equal(no.status, 400); small(no, "Delete your account?"); assert.match(no.text, /<p class="problem" role="alert">Write the word delete first\.<\/p>/); }
  assert.equal((await look()).computers.length, 1, "nothing went");
  const gone = await press(sure.text, { sure: " Delete " }); assert.equal(gone.status, 200); small(gone, "Your account is deleted"); assert.equal((await look()).status, 401);
});

test("a small page acts only on the account it names, also when another one is open in the browser by now", async () => {
  const { call, cookie, enter, look, things } = await cloud(), other = await enter("user_2"), mark = fingerprint("m".repeat(43)), path = `/auth/link?id=${mark}&name=Mac+%26+more`;
  const press = (to, fields, by) => { const raw = new URLSearchParams(fields).toString(); return call("POST", to, { cookie: by, raw, headers: { ...FORM, "content-length": raw.length } }); }, fields = (text, written) => new URLSearchParams(formIn(text, written).raw), without = (given) => { given.delete("email"); return given; };
  const [link, sure] = [(await call("GET", path, { cookie })).text, (await call("GET", "/auth/delete", { cookie })).text], untouched = async () => { assert.deepEqual([(await look()).status, (await look()).computers, (await look(other)).status, (await look(other)).computers, (await things("project")).length], [200, [], 200, [], 1]); };
  // The page was opened by the first one, and the form goes with the visit of the second one.
  for (const [to, given, nothing, again] of [["/auth/link", fields(link), "The computer was not connected.", `/auth/link?id=${mark}&amp;name=Mac+%26+more`], ["/auth/delete", fields(sure, { sure: "delete" }), "Nothing was deleted.", "/auth/delete"]]) {
    const { status, text, cookies } = await press(to, given, other); assert.deepEqual([status, cookies], [409, []]);
    for (const part of ["<h1>Another account is open in this browser now</h1>", "for user_1@example.com", "signed in as user_2@example.com", nothing, `href="${again}">Open the page again`]) assert.ok(text.includes(part), part);
    await untouched();
    const next = await call("GET", again.replace("&amp;", "&"), { cookie: other }); assert.equal(next.status, 200); assert.equal(fields(next.text).get("email"), "user_2@example.com");
  }
  const wild = await press("/auth/delete", { sure: "delete", email: "<b>x</b>" }, other); assert.equal(wild.status, 409); assert.doesNotMatch(wild.text, /<b>x/);
  // A page from before this does not say for whom it was: it is shown again, and that one works.
  const old = await press("/auth/link", without(fields(link)), cookie); assert.deepEqual([old.status, fields(old.text).toString()], [400, fields(link).toString()]);
  const asked = await press("/auth/delete", without(fields(sure, { sure: "delete" })), cookie); assert.equal(asked.status, 400); assert.match(asked.text, /role="alert">This page was open for too long/); await untouched();
  assert.equal((await press("/auth/link", fields(old.text), cookie)).status, 200); assert.deepEqual((await look()).computers.map(({ name }) => name), ["Mac & more"]);
  assert.equal((await press("/auth/delete", fields(asked.text, { sure: "delete" }), cookie)).status, 200); assert.deepEqual([(await look()).status, (await look(other)).status], [401, 200]);
});

test("an email that is long is whole in the form", async () => {
  const email = `${"a".repeat(64)}@${"b".repeat(60)}.${"c".repeat(60)}.example.com`, { call, session } = await web({ id: "user_1", email, email_verified: true }, { emails: [] }), cookie = await session();
  const { raw } = formIn((await call("GET", "/auth/delete", { cookie })).text, { sure: "delete" }); assert.equal((await call("POST", "/auth/delete", { cookie, raw, headers: { ...FORM, "content-length": raw.length } })).status, 200);
});

test("a key opens nothing of the account, and a computer with its own Studio has no such page", async () => {
  const { make, call, project } = await cloud(), { secret, id } = await make();
  for (const method of ["GET", "POST", "PUT", "DELETE"]) assert.equal((await call(method, "/api/account", { headers: { authorization: `Bearer ${secret}`, origin: URL_HERE }, ...(method === "GET" ? {} : { body: { email: "user_1@example.com", id, secret, projects: [project.id], was: [project.id] } }) })).status, 401, method);
  const local = createStudio({ home: mkdtempSync(join(tmpdir(), "toscanini-local-")) }); servers.push(local); await new Promise((done) => local.listen(0, "127.0.0.1", done));
  const at = `http://127.0.0.1:${local.address().port}`, first = await fetch(`${at}/?key=${local.key}`, { redirect: "manual" }), cookie = first.headers.get("set-cookie")?.split(";")[0] ?? "";
  assert.equal((await fetch(`${at}/api/state`, { headers: { cookie } })).status, 200); assert.equal((await fetch(`${at}/api/account`, { headers: { cookie } })).status, 404);
});

test("after signing in at the earlier address of the account, its page in Studio opens", async () => {
  const { arriveFrom } = await web();
  assert.deepEqual([await arriveFrom("/auth/computers"), await arriveFrom("/auth/login")], ["/#/account", "/#/flows"]);
});

test("when the server cannot read or write, the account says so, and the same key can be asked again", async () => {
  const { drive, change, fresh, project, look } = await cloud(), { write } = drive, secret = fresh(), { error } = console; console.error = () => {};
  // It is written, and the answer of Firestore gets lost.
  drive.write = async (writes) => { await write(writes); drive.write = write; throw new Error("PRIVATE"); };
  const lost = await change("POST", { secret, projects: [project.id] }); console.error = error;
  assert.deepEqual([lost.status, lost.error], [503, "This did not finish. Try again in a while."]);
  assert.equal((await change("POST", { secret, projects: [project.id] })).status, 200); assert.equal((await look()).keys.length, 1);
});

test("a project called Item is told by its name, beside one that nobody can read, until another one has that name too", async () => {
  const site = await cloud(), twins = async () => Object.fromEntries((await site.look()).projects.map(({ name, twin }) => [name, twin]));
  await another(site, "Item"); assert.deepEqual(await twins(), { Shop: false, Item: false });
  await another(site, "商店"); assert.deepEqual(await twins(), { Shop: false, Item: false, 商店: true });
  await another(site, "item"); assert.deepEqual(await twins(), { Shop: false, Item: true, item: true, 商店: true });
});

test("projects whose name does not tell them apart are marked, and there are never more than 20 computers and keys", async () => {
  const site = await cloud(), { look, change, fresh, project, hub } = site;
  for (const name of ["shop", "shop!", "商店", "api"]) await another(site, name);
  assert.deepEqual((await look()).projects.map(({ name, twin }) => [name, twin]).sort(), [["Shop", true], ["api", false], ["shop", true], ["shop!", true], ["商店", true]].sort());
  for (let at = 0; at < 19; at += 1) await hub.addComputer(`m${at}`, { account: "user_1", email: "", name: "", at: "" });
  const given = { secret: fresh(), projects: [project.id] }, both = await Promise.all([change("POST", given), change("POST", given)]);
  assert.deepEqual(both.map(({ status, line }) => [status, line]), Array(2).fill([200, `TOSCANINI_HISTORY_KEY=${given.secret}`]), "pressed twice");
  assert.match((await change("POST", { ...given, secret: fresh() })).error, /too many computers/);
  assert.equal((await change("POST", given)).status, 200, "the last one can still be read again");
  const { computers, keys } = await look(); assert.deepEqual([computers.length, keys.length], [19, 1]);
});

test("a button pressed twice at once in an account that is full now makes one key, and both answers show it", async () => {
  for (const [others, name, more] of [[19, "m", {}], [4, "key-", KEY]]) {
    const { change, fresh, project, drive, hub } = await cloud(), where = drive.where;
    for (let at = 0; at < others; at += 1) assert.equal(await hub.addComputer(`${name}${at}`, { account: "user_1", email: "", name: "", at: AT, ...more }), "");
    const given = { secret: fresh(), projects: [project.id] }; let first;
    // The second one already saw that the key is not there, and the first one takes the last place before it counts them.
    drive.where = async (...asked) => { if (asked[0] === "computers") { drive.where = where; first = await change("POST", given); } return where.apply(drive, asked); };
    const second = await change("POST", given);
    assert.deepEqual([first, second].map(({ status, line }) => [status, line]), Array(2).fill([200, `TOSCANINI_HISTORY_KEY=${given.secret}`]));
    assert.equal((await hub.computers("user_1")).length, others + 1);
    assert.match((await change("POST", { ...given, secret: fresh() })).error, /too many computers|5 keys/, "another one still does not fit");
  }
});

test("a key adds to the projects it has, by their name or id, and to no other, without a word of what is in the account", async () => {
  const site = await cloud(), { make, send, things, project, change, store, sync, counter } = site, api = await another(site, "api"), web = await another(site, "website"), { secret, id } = await make([project.id, api]);
  const to = async (repository, ...runs) => { const { status, body } = await send(secret, { repository, ...only(...runs) }); return [status, body.runs ?? body.why]; };
  const where = async () => (await things()).map(({ body }) => body.project).sort(), ids = (...all) => all.sort();
  // The same task of the same second in two projects is two records.
  assert.deepEqual([await to("shop", ranTask(1)), await to("api", ranTask(1)), await to(api, ranTask(1))], [[200, ["kept"]], [200, ["kept"]], [200, ["kept"]]]);
  assert.deepEqual(await where(), ids(project.id, api));
  const before = JSON.stringify(await counter());
  for (const name of ["website", web, "nothing", "item", "item-"]) assert.deepEqual(await to(name, ranTask(1)), [403, "project"], name);
  assert.deepEqual(Object.keys((await send(secret, { repository: "website", ...only(ranTask(1)) })).body).sort(), ["error", "why"]);
  assert.doesNotMatch(JSON.stringify((await send(secret, { repository: "website", ...only(ranTask(1)) })).body), /shop|api|website/i);
  assert.equal(JSON.stringify(await counter()), before);

  // Marked now, and another one taken out. What it added there stays.
  assert.deepEqual((await change("PUT", { id, projects: [project.id, web], was: [project.id, api] })).projects, [project.id, web]);
  assert.deepEqual([await to("website", ranTask(1)), await to("api", ranTask(2)), await to("shop", ranTask(2))], [[200, ["kept"]], [403, "project"], [200, ["kept"]]]);
  assert.deepEqual(await where(), ids(project.id, project.id, api, web));
  await change("PUT", { id, projects: [project.id, web, api], was: [project.id, web] });
  assert.deepEqual(await to("api", ranTask(1, { visits: [ranVisit(), ranVisit()] }), ranTask(2)), [200, ["kept", "kept"]]);
  assert.deepEqual(await where(), ids(project.id, project.id, api, api, web), "the record it added before is still its own");

  // Another name in Studio.
  const own = store.readProject(web); store.saveProject(web, { ...own, name: "Store" }, own.rev); await sync.now();
  assert.deepEqual([await to("website", ranTask(3)), await to("store", ranTask(3))], [[403, "project"], [200, ["kept"]]]);
});

test("two projects of a key with one name add nothing until the id says which, and a name that nobody can read counts only by its id", async () => {
  const site = await cloud(), { make, send, things, project, change } = site, two = await another(site, "shop!"), [one, other] = [await another(site, "商店"), await another(site, "餐厅")];
  const { secret, id } = await make([project.id, two, one]), to = async (repository) => { const { status, body } = await send(secret, { repository, ...only(ranTask(1)) }); return [status, body.why]; };
  assert.deepEqual([await to("shop"), (await things()).length], [[409, "two"], 0]);
  for (const exact of [two, project.id]) assert.deepEqual(await to(exact), [200, undefined]);
  for (const name of ["item", "item-", "item--", other]) assert.deepEqual(await to(name), [403, "project"], name);
  assert.deepEqual([await to(one), (await things()).map(({ body }) => body.project).sort()], [[200, undefined], [project.id, two, one].sort()]);
  await change("PUT", { id, projects: [two], was: [project.id, two, one] }); assert.deepEqual(await to("shop"), [200, undefined]);
  // The id of a project that is not marked is not read as the name of one that is, however long both are.
  const long = "a very long name for a project that nobody would ever write", [first, second] = [await another(site, long), await another(site, long)];
  const next = await make([first]); assert.deepEqual([(await send(next.secret, { repository: second, ...only(ranTask(1)) })).status, (await send(next.secret, { repository: first, ...only(ranTask(1)) })).status], [403, 200]);
});

test("a key finds a project called Item by its name, and never takes one that nobody can read for it", async () => {
  const site = await cloud(), { make, send, things, change, project } = site, [item, shop] = [await another(site, "Item"), await another(site, "商店")], { secret, id } = await make([item]); let turn = 0;
  /** What the server answers, and in which projects there is something new. */
  const to = async (repository) => { const before = (await things()).map((one) => one.id), { status, body } = await send(secret, { repository, ...only(ranTask(turn += 1)) }); return [status, body.why, ...(await things()).filter((one) => !before.includes(one.id)).map((one) => one.body.project)]; };
  for (const word of ["item", "item-", "item--"]) assert.deepEqual(await to(word), [200, undefined, item], word);
  await change("PUT", { id, projects: [item, shop], was: [item] }); assert.deepEqual(await to("item"), [200, undefined, item]);
  await change("PUT", { id, projects: [shop], was: [item, shop] }); assert.deepEqual(await to("item"), [403, "project"]); assert.deepEqual(await to(shop), [200, undefined, shop]);
  const second = await another(site, "item"); await change("PUT", { id, projects: [item, second], was: [shop] });
  assert.deepEqual([await to("item"), await to(item), await to(second)], [[409, "two"], [200, undefined, item], [200, undefined, second]]);
});

test("the projects of a key change only from what the page saw, and a name from before serves while they cannot be read", async () => {
  const site = await cloud(), { make, change, look, project, drive } = site, [api, web] = [await another(site, "api"), await another(site, "website")], { id } = await make([project.id, api]);
  assert.equal((await change("PUT", { id, projects: [project.id], was: [api, project.id] })).status, 200);
  const late = await change("PUT", { id, projects: [project.id, api, web], was: [project.id, api] }); assert.equal(late.status, 409); assert.match(late.error, /somewhere else/);
  assert.deepEqual((await look()).keys.map(({ name, projects }) => [name, projects]), [["Shop", [project.id]]]);
  for (let at = 0; at < 2; at += 1) assert.deepEqual((await change("PUT", { id, projects: [web, project.id], was: [project.id] })).projects, [web, project.id], "the same Save twice");
  for (const [given, status] of [[{ was: undefined }, 400], [{ projects: [] }, 400], [{ projects: ["gone"] }, 409], [{ id: id.slice(4) }, 400], [{ id: 5 }, 400]]) assert.equal((await change("PUT", { id, projects: [project.id], was: [web, project.id], ...given })).status, status, JSON.stringify(given));
  const [kept] = await drive.where("computers", "account", "user_1"); assert.deepEqual([kept.name, kept.projects], ["website and Shop", JSON.stringify([web, project.id])]);
});

test("changing a key while a machine adds, or while it is disconnected, loses neither, in any order", async () => {
  const site = await cloud(), { make, send, things, change, look, drive, project, call, enter } = site, api = await another(site, "api"), { write } = drive, { secret, id } = await make([project.id, api]);
  /** Does `work` between the next read and its write. */
  const during = (work) => { drive.write = async (writes) => { drive.write = write; await work(); return write(writes); }; };
  const add = async (repository, at) => (await send(secret, { repository, ...only(ranTask(at)) })).status, put = (projects, was, by) => change("PUT", { id, projects, was }, by), records = async () => (await things()).length;
  const entries = async () => JSON.parse((await drive.read([`computers/${id}`]))[0].kept).length;
  during(async () => assert.equal((await put([project.id], [project.id, api])).status, 200)); assert.equal(await add("shop", 1), 200);
  assert.deepEqual([await records(), await entries(), (await look()).keys[0].projects], [1, 1, [project.id]]);
  during(async () => assert.equal(await add("shop", 2), 200)); assert.equal((await put([project.id, api], [project.id])).status, 200);
  assert.deepEqual([await records(), await entries(), (await look()).keys[0].projects], [2, 2, [project.id, api]]);
  during(() => put([project.id], [project.id, api])); assert.equal(await add("api", 3), 403, "taken out first");
  assert.equal((await send(secret, only(ranTask(2, { visits: [ranVisit(), ranVisit()] })))).body.runs[0], "kept"); assert.equal(await records(), 2, "it goes on with its own");

  during(() => change("DELETE", { id })); assert.equal((await put([project.id, api], [project.id])).status, 409);
  assert.deepEqual([await add("shop", 4), (await look()).keys], [401, []]);
  const next = await make(); drive.write = async (writes) => { drive.write = write; await call("POST", "/auth/delete", { cookie: await enter("user_1"), headers: { ...FORM, "content-length": SURE_1.length }, raw: SURE_1 }); return write(writes); };
  await change("PUT", { id: next.id, projects: [api], was: [project.id] });
  assert.deepEqual([(await send(next.secret, only(ranTask(5)))).status, (await look(await enter("user_1"))).keys], [401, []]);
});

test("the projects of a key share its 60 tasks, and a place that changes project is right on a computer too", async () => {
  const site = await cloud(), { make, send, things, store, sync, project } = site, api = await another(site, "api"), { secret } = await make([project.id, api]);
  for (let at = 0; at < 60; at += 20) assert.deepEqual(new Set((await send(secret, only(...Array.from({ length: 20 }, (_, n) => ranTask(at + n + 1))))).body.runs), new Set(["kept"]));
  await sync.now(); const many = (id) => store.runs().filter((run) => run.project === id).length; assert.deepEqual([many(project.id), many(api)], [60, 0]);
  assert.deepEqual((await send(secret, { repository: "api", ...only(ranTask(90)) })).body.runs, ["kept"]);
  const all = await things(); assert.deepEqual([all.length, all.filter(({ body }) => body.project === api).length], [60, 1]);
  await sync.now(); assert.deepEqual([many(project.id), many(api)], [59, 1]);
  store.close();
});

test("a project that is gone leaves the others of the key, and with none left the key can get another one", async () => {
  const site = await cloud(), { make, send, change, look, hub, things, project } = site, api = await another(site, "api"), web = await another(site, "website"), { secret, id } = await make([project.id, api]);
  const gone = async (wanted) => { const { seq } = (await things("project")).find((item) => item.id === wanted); await hub.exchange("user_1", 0, [{ kind: "project", id: wanted, base: seq, body: null }]); }, to = async (repository) => { const { status, body } = await send(secret, { repository, ...only(ranTask(1)) }); return [status, body.why]; };
  await gone(project.id); assert.deepEqual([await to("shop"), await to("api")], [[403, "project"], [200, undefined]]);
  assert.deepEqual((await look()).keys[0].projects, [project.id, api]);
  assert.deepEqual((await change("PUT", { id, projects: [api], was: [project.id, api] })).projects, [api]);
  await gone(api); assert.deepEqual([await to("api"), await to("shop")], [[410, "gone"], [410, "gone"]]);
  assert.equal((await change("PUT", { id, projects: [web], was: [api] })).status, 200); assert.deepEqual(await to("website"), [200, undefined]);
});

test("a key that an earlier server made is one of a single project, and can be changed and disconnected", async () => {
  const site = await cloud(), { send, things, change, look, hub, drive, project, sync } = site, api = await another(site, "api"), secret = "e".repeat(43), id = `key-${fingerprint(secret)}`;
  // It added this task, and remembered it without saying the project.
  const body = JSON.stringify(bare("run", cleanRun(ranTask(1, { project: project.id, status: "open", finished: null })))), { done: [{ seq }] } = await hub.exchange("user_1", 0, [{ kind: "run", id: "run-0123456789ab", base: 0, body }]);
  await drive.write([[`computers/${id}`, { account: "user_1", email: "user_1@example.com", name: "Shop", at: AT, project: project.id, kept: JSON.stringify([{ kind: "run", name: JSON.parse(body).task, id: "run-0123456789ab", seq, date: Date.parse(ranTask(1).started) }]) }]]);
  const { keys, computers } = await look(); assert.deepEqual([keys.map((key) => key.projects), computers], [[[project.id]], []]);
  const put = (projects, was) => change("PUT", { id, projects, was });
  assert.deepEqual((await put([project.id, api], [project.id])).projects, [project.id, api]);
  const [kept] = await drive.read([`computers/${id}`]); assert.equal("project" in kept, false);
  assert.deepEqual([(await send(secret, only(ranTask(1)))).body.runs, (await send(secret, { repository: "api", ...only(ranTask(1)) })).body.runs], [["kept"], ["kept"]]);
  assert.deepEqual((await things()).map(({ id: at, body: run }) => [at === "run-0123456789ab", run.project, run.status]).sort(), [[true, project.id, "finished"], [false, api, "finished"]].sort());
  for (let at = 0; at < 4; at += 1) await hub.addComputer(`key-${at}`, KEY);
  assert.match(await hub.addComputer("key-9", KEY), /5 keys/);
  await change("DELETE", { id }); assert.equal((await send(secret, only())).status, 401); await sync.now();
});

test("a key opens one address, and no computer opens that one", async () => {
  const { make, send, hub, counter, enter, call, look, change } = await cloud(), key = await make(), before = JSON.stringify(await counter());
  for (const [method, path, body] of [["POST", "/api/sync", { since: 0, changes: [], account: "user_1" }], ["GET", "/api/listen"], ["GET", "/auth/computer"], ["DELETE", "/auth/computer"], ["GET", "/api/history"], ["GET", "/api/state"], ["PUT", "/api/history", only()]]) assert.equal((await send(key.secret, body, method, path)).status, 401, `${method} ${path}`);
  assert.equal(JSON.stringify(await counter()), before);
  assert.equal((await send(key.secret, only())).status, 200, "it is still there");
  const computer = "c".repeat(43); await hub.addComputer(fingerprint(computer), { account: "user_1", email: "user_1@example.com", name: "Mac", at: AT });
  assert.equal((await send(computer, only(ranTask(1)))).status, 401);
  assert.equal((await send(computer, { since: 0, changes: [], account: "user_1" }, "POST", "/api/sync")).status, 200);
  for (const body of [{ repository: undefined, ...only() }, { repository: "My Shop", ...only() }, {}, { runs: [] }, { runs: {}, misses: [] }, only(...Array(21).fill(ranTask(1)))]) assert.equal((await send(key.secret, body)).status, 400);
  // The account goes, and a new one of the same person has nothing of it.
  await call("POST", "/auth/delete", { cookie: await enter("user_1"), headers: { ...FORM, "content-length": SURE_1.length }, raw: SURE_1 });
  assert.equal((await send(key.secret, only(ranTask(1)))).status, 401);
  const again = await enter("user_1"); assert.deepEqual((await look(again)).keys, []);
  assert.deepEqual([(await change("DELETE", { id: key.id }, again)).status, (await change("PUT", { id: key.id, projects: ["shop"], was: ["shop"] }, again)).status], [200, 409]);
});

test("what a key sends is kept in its project, without any text, once, and only goes forward", async () => {
  const { make, send, things, counter, project } = await cloud(), { secret } = await make();
  const wild = ranTask(1, { texts: "a-1", from: "c-1", taken: "t-1", bare: false });
  assert.deepEqual((await send(secret, { runs: [wild], misses: [gotThrough()] })).body, { runs: ["kept"], misses: ["kept"] });
  const [run] = await things(), [miss] = await things("miss");
  assert.deepEqual([run.body.project, run.body.bare, miss.body.project, miss.body.level], [project.id, true, project.id, "P1"]);
  assert.deepEqual(["texts", "from", "taken"].filter((name) => name in run.body), []);
  assert.doesNotMatch(JSON.stringify([run, miss]), /Maria|Secret way|login/);
  const { seq } = await counter();
  assert.deepEqual((await send(secret, { runs: [wild, wild], misses: [gotThrough()] })).body, { runs: ["kept", "kept"], misses: ["kept"] });
  assert.equal((await counter()).seq, seq);

  const slow = (status, visits) => ranTask(2, { status, finished: status === "finished" ? AT : null, visits: [...Array(visits - 1).fill(ranVisit()), ranVisit(status === "finished" ? "passed" : status)] });
  for (const [given, word] of [[slow("open", 1), "kept"], [slow("waiting", 1), "kept"], [slow("finished", 2), "kept"], [slow("open", 1), "left"], [slow("open", 5), "left"]]) assert.deepEqual((await send(secret, only(given))).body.runs, [word], given.status);
  assert.deepEqual((await things()).map(({ body }) => body.status), ["finished", "finished"]);
  // One that is not right does not stop the others.
  const large = ranTask(3, { visits: Array.from({ length: 700 }, () => ranVisit()) }), later = ranTask(4, { started: new Date(Date.now() + 2 * 86_400_000).toISOString() });
  assert.deepEqual((await send(secret, only({ task: "x" }, null, large, later, ranTask(5)))).body.runs, ["left", "left", "left", "left", "kept"]);
  assert.equal((await things()).length, 3);
});

test("what a computer wrote is not touched, and what a key added shows once everywhere and comes back from nobody", async () => {
  const { make, send, things, counter, store, sync, project, json, cookie, hub } = await cloud(), { secret } = await make();
  // The computer has this task open. The cloud saw it end.
  store.keepRun(ranTask(1, { project: project.id, status: "open", finished: null, visits: [ranVisit("open")] })); await sync.now();
  const [mine] = await things();
  assert.deepEqual((await send(secret, only(ranTask(1), ranTask(2)))).body.runs, ["kept", "kept"]);
  assert.deepEqual((await things()).find(({ id }) => id === mine.id), mine);
  const { body } = await json("GET", "/api/history", { cookie });
  assert.deepEqual(body.tasks.map(({ status, type }) => [status, type]), [["finished", "Feature"], ["finished", "Feature"]]);
  assert.equal((await json("GET", "/api/eval", { cookie })).body.tasks, 2);
  // Another computer takes them in and has nothing to say about it.
  const far = openStore(mkdtempSync(join(tmpdir(), "toscanini-far-"))), its = far.sync({ connect: () => ({ account: "user_1", exchange: (since, changes) => hub.exchange("user_1", since, changes) }) }), { seq } = await counter();
  await its.now(); await its.now();
  assert.deepEqual([far.runs().length, (await counter()).seq], [2, seq]);
  // Records of the same task brought to a computer are one task, with its texts there.
  await sync.now(); store.keepRun(ranTask(2, { project: project.id, visits: [ranVisit(), ranVisit()] })); await sync.now();
  assert.deepEqual(store.runs().map(({ title }) => title), ["Login of Maria", "Login of Maria"]);
  const written = (await things()).map(({ id, seq: at }) => [id, at]);
  assert.deepEqual((await send(secret, only(ranTask(2, { visits: [ranVisit(), ranVisit(), ranVisit()] })))).body.runs, ["left"], "a computer wrote over it");
  assert.deepEqual((await things()).map(({ id, seq: at }) => [id, at]), written);
  // The room of one of its records was used for another task.
  assert.deepEqual((await send(secret, only(ranTask(3, { status: "open", finished: null })))).body.runs, ["kept"]);
  const room = (await things()).at(-1), other = JSON.stringify({ ...room.body, task: "20270101-100000-r-abcd" });
  await hub.exchange("user_1", 0, [{ kind: "run", id: room.id, base: room.seq, body: other }]);
  assert.deepEqual((await send(secret, only(ranTask(3)))).body.runs, ["left"]);
  assert.equal(JSON.stringify((await things()).find(({ id }) => id === room.id).body), other);
  store.close(); far.close();
});

/** The no to the texts, said on the web by a server that just started. */
const textsOut = async ({ drive }) => {
  const user = { id: "user_1", email: "user_1@example.com", email_verified: true }, page = await web(user, { emails: [], drive }), cookie = await page.session();
  await page.json("GET", "/api/state", { cookie });
  assert.equal((await page.json("PUT", "/api/texts", { cookie, body: { on: false } })).status, 200);
};

test("a task that runs while the texts are taken out on the web still ends in History, and stays one of the key's", async () => {
  const site = await cloud(), { make, send, things, store, sync, project, hub } = site, { secret } = await make(), open = (at) => ranTask(at, { status: "open", finished: null, visits: [ranVisit("open")] });
  store.keepRun(ranTask(0, { project: project.id })); sync.texts(true); await sync.now();
  const of = async (at) => (await things()).filter(({ body }) => body.started === ranTask(at).started), marks = new Set();
  assert.deepEqual((await send(secret, { runs: [open(1), open(2), open(3)], misses: [gotThrough({ link: "https://x.yy/1" })] })).body, { runs: ["kept", "kept", "kept"], misses: ["kept"] });
  // Twice, and the key writes in between.
  for (const step of [ranTask(1, { status: "waiting", finished: null, visits: [ranVisit("waiting")] }), ranTask(1)]) {
    await textsOut(site); const [{ body: { taken } }] = await of(1); assert.ok(taken); marks.add(taken);
    assert.deepEqual((await send(secret, only(step))).body.runs, ["kept"]);
    const [run, ...rest] = await of(1); assert.deepEqual([rest.length, run.body.status, run.body.taken, run.body.bare], [0, step.status, taken, true]);
    const { seq } = await site.counter(); assert.deepEqual((await send(secret, only(step))).body.runs, ["kept"]); assert.equal((await site.counter()).seq, seq, "the same again writes nothing");
  }
  assert.equal(marks.size, 2);
  // The server keeps for itself which number the key wrote. Nobody hears it, neither as news nor when a change is refused.
  const [inside] = await of(3), { things: news } = await hub.exchange("user_1", 0, []), { things: refused } = await hub.exchange("user_1", inside.seq + 1000, [{ kind: "run", id: inside.id, base: 0, body: null }]);
  assert.ok(inside.wrote < inside.seq); assert.deepEqual([news.some(({ id }) => id === inside.id), refused.map(({ id }) => id)], [true, [inside.id]]);
  for (const thing of [...news, ...refused]) assert.deepEqual(Object.keys(thing).sort(), ["body", "id", "kind", "seq"], thing.id);
  // Taken out twice and nothing sent in between, for a task and for a problem.
  assert.deepEqual((await send(secret, { runs: [ranTask(2)], misses: [gotThrough({ link: "https://x.yy/1", at: "2026-01-01T11:00:00.000Z" })] })).body, { runs: ["kept"], misses: ["kept"] });
  assert.deepEqual((await things("miss")).map(({ body }) => [body.at, marks.has(body.taken)]), [["2026-01-01T11:00:00.000Z", true]]);
  await sync.now();
  const status = (tasks) => tasks.map((task) => task.status).sort();
  assert.deepEqual(status(store.runs()), ["finished", "finished", "finished", "open"]);
  const fresh = await web({ id: "user_1", email: "user_1@example.com", email_verified: true }, { emails: [], drive: site.drive });
  assert.deepEqual(status((await fresh.json("GET", "/api/history", { cookie: await fresh.session() })).body.tasks), ["finished", "finished", "finished", "open"]);
  // A computer wrote this one, with its texts. After a no it reads as the key left it, and is still the one of the computer.
  const [mine] = await of(3), { taken, bare: _, ...whole } = mine.body;
  const { done } = await hub.exchange("user_1", 0, [{ kind: "run", id: mine.id, base: mine.seq, body: JSON.stringify({ ...whole, title: "Login", texts: markFor("user_1"), from: "c-1" }) }]);
  assert.equal(done.length, 1); await textsOut(site); await textsOut(site);
  const [left] = await of(3); assert.deepEqual([left.body.title, { ...left.body, taken }], ["Task", mine.body]);
  assert.deepEqual((await send(secret, only(ranTask(3)))).body.runs, ["left"]); assert.deepEqual(await of(3), [left]);
  // Another key does not go on with what the first one added.
  const next = await make(); assert.deepEqual((await send(next.secret, only(ranTask(2, { visits: [ranVisit(), ranVisit()] })))).body.runs, ["kept"]);
  assert.deepEqual((await of(2)).map(({ body }) => body.visits.length).sort(), [1, 2]);
  store.close();
});

test("the tasks of a key go on counting in its 60 after the texts were taken out, and the mark stays", async () => {
  const site = await cloud(), { make, send, things, counter } = site, { secret } = await make(), add = async (from, to) => { for (let at = from; at < to; at += 20) assert.deepEqual([...new Set((await send(secret, only(...Array.from({ length: 20 }, (_, n) => ranTask(at + n + 1))))).body.runs)], ["kept"]); };
  await add(0, 60); await textsOut(site);
  const marked = new Map((await things()).map(({ id, body }) => [id, body.taken])); assert.ok([...marked.values()].every(Boolean));
  await add(60, 80);
  const kept = await things(); assert.deepEqual([kept.length, (await counter()).gone], [60, 0]);
  assert.deepEqual(new Map(kept.map(({ id, body }) => [id, body.taken])), marked);
  assert.equal(kept.filter(({ body }) => body.started === ranTask(1).started).length, 0, "the oldest left");
});

test("a key that comes back while the account closes adds nothing", async () => {
  const drive = memoryDrive(), hub = createHub(drive); await withKeys(hub, "key-a");
  await hub.close("user_1", Date.now());
  // Another server, which did not see it close.
  for (const one of [hub, createHub(drive)]) await assert.rejects(adding(one, "key-a", [bulk(1, 10)]), /deleted/);
  await hub.clear("user_1");
  assert.equal((await heldBy(drive, "run")).length, 0);
});

test("two keys made at the same moment never make more than 5", async () => {
  const drive = memoryDrive(), hub = createHub(drive); await withKeys(hub, "key-a", "key-b", "key-c", "key-d");
  const said = await Promise.all(["key-e", "key-f"].map((name) => hub.addComputer(name, KEY)));
  const { length } = await hub.computers("user_1"); assert.ok(length <= 5, `${length} keys`);
  assert.equal(said.filter((problem) => /5 keys/.test(problem)).length, 6 - length, said.join());
});

test("a save that is refused whole does not move the number of the account", async () => {
  const hub = createHub(memoryDrive()), put = (id, base, body) => ({ kind: "member", id, base, body });
  const { seq } = await hub.exchange("user_1", 0, [put("ana", 0, "{}")]);
  const answer = await hub.exchange("user_1", seq, [put("bia", 0, "{}"), put("ana", 0, '{"a":1}')], { whole: true });
  assert.deepEqual([answer.seq, answer.done.length, (await hub.exchange("user_1", 0, [])).seq], [seq, 0, seq]);
});

test("a key keeps 60 tasks, and a new one takes the place of its own oldest", async () => {
  const { make, send, things, counter, hub, drive, project } = await cloud(), { secret } = await make(), tasks = Array.from({ length: 61 }, (_, at) => ranTask(at + 1));
  const own = JSON.stringify({ ...ranTask(0), project: project.id }); await hub.exchange("user_1", 0, [{ kind: "run", id: "mine", base: 0, body: own }]);
  for (let at = 0; at < 61; at += 20) assert.deepEqual([...new Set((await send(secret, only(...tasks.slice(at, at + 20)))).body.runs)], ["kept"]);
  const kept = await things(), { things: count, gone } = await counter();
  assert.deepEqual([kept.length, gone, count], [61, 0, (await drive.after("accounts/user_1/things", 0)).length]);
  assert.deepEqual([kept.some(({ id }) => id === "mine"), kept.filter(({ body }) => body.started === tasks[0].started).length], [true, 0]);
  assert.deepEqual((await send(secret, only(ranTask(0.5)))).body.runs, ["left"], "older than all of them");
  // Several that change places in one request, in any order.
  assert.deepEqual((await send(secret, only(ranTask(1), ranTask(2.5), ranTask(90), ranTask(91)))).body.runs, ["left", "left", "kept", "kept"]);
  assert.equal((await things()).length, 61);
});

test("a full account says later, and a day that is used up stops the key and not the person", async () => {
  const tight = memoryDrive(), small = createHub(tight, { mostThings: 3 }), body = (name) => JSON.stringify({ name }), item = (n) => ({ kind: "run", name: `r-${n}`, date: n, body: JSON.stringify({ started: AT, visits: [], flow: { steps: [] } }) });
  await small.exchange("user_1", 0, [["project", "shop"], ["member", "ana"]].map(([kind, id]) => ({ kind, id, base: 0, body: body(id) })));
  await small.addComputer("key-1", KEY);
  assert.deepEqual(await adding(small, "key-1", [item(1), item(2)]), ["later", "kept"]);
  await small.exchange("user_1", 0, [{ kind: "member", id: "ana", base: 2, body: null }]);
  assert.deepEqual(await adding(small, "key-1", [item(1), item(2)]), ["kept", "kept"]);

  const tired = createHub(tight, { mostThings: 3, keysADay: 12 }), day = () => adding(tired, "key-1", [item(2)]);
  await still(async () => {
    for (let at = 0; at < 3; at += 1) await day();
    await assert.rejects(day(), (error) => error.status === 429);
    assert.equal(tired.keysOpen("user_1"), false);
  });
  assert.equal((await tired.exchange("user_1", 0, [])).things.length, 4);

  const { make, send, look, change, hub, sync, store, counter } = await cloud(), key = await make(), second = await make(), answers = [];
  await still(async () => { for (let at = 0; at < 62; at += 1) answers.push((await send(key.secret, only())).status); for (let at = 0; at < 2; at += 1) answers.push((await send(second.secret, only())).status); });
  assert.deepEqual([answers[59], answers[61], answers[62], answers[63]], [200, 429, 200, 200], "each key has its own 60, from its second request on");
  store.createMember({ name: "Ana" }); const { seq } = await counter(); await sync.now();
  assert.ok((await counter()).seq > seq);
  assert.equal((await look()).keys.length, 2);
  for (const { id } of [key, second]) await change("DELETE", { id });
  assert.equal((await hub.computers("user_1")).length, 0);
});

test("a project that goes, a key that is cancelled or another machine, in the middle, leaves nothing half done", async () => {
  const { make, send, things, hub, drive, project, change, counter } = await cloud(), one = await make(), write = drive.write;
  const during = (work) => { drive.write = async (writes) => { drive.write = write; await work(); return drive.write(writes); }; };
  during(() => change("DELETE", { id: one.id }));
  assert.equal((await send(one.secret, only(ranTask(1)))).status, 401);
  assert.equal((await things()).length, 0);

  const two = await make(), both = await Promise.all([1, 2].map((at) => send(two.secret, only(ranTask(at)))));
  assert.deepEqual(both.map(({ body }) => body.runs), [["kept"], ["kept"]]);
  const numbers = (await drive.after("accounts/user_1/things", 0)).map(({ seq }) => seq);
  assert.deepEqual([new Set(numbers).size, Math.max(...numbers)], [numbers.length, (await counter()).seq]);

  const base = (await things("project"))[0].seq;
  during(() => hub.exchange("user_1", 0, [{ kind: "project", id: project.id, base, body: null }]));
  assert.equal((await send(two.secret, only(ranTask(3)))).status, 410);
  assert.equal((await send(two.secret, only(ranTask(4)))).status, 410);
  assert.equal((await things()).length, 2);
});

const heldBy = async (drive, kind) => (await drive.after("accounts/user_1/things", 0)).filter((item) => item.kind === kind && item.body !== null);
/** One that takes exactly so much. */
const exactly = (size, make) => make(size - sizeOf("run", make(0).body));

test("five full keys with records at the limit leave the person room, and a larger record does not get in", async () => {
  const drive = memoryDrive(), hub = createHub(drive, { keysADay: 1e6, reads: 1e6, writes: 1e6 }), names = ["a", "b", "c", "d", "e"].map((name) => `key-${name}`);
  await withKeys(hub, ...names);
  assert.match(await hub.addComputer("key-f", KEY), /5 keys/);
  assert.equal(await hub.addComputer("mac", { account: "user_1", email: "", name: "Mac", at: AT }), "", "a computer still connects");
  const task = (n, size) => exactly(size, (fill) => bulk(n, fill)), problem = (n, size) => exactly(size, (fill) => ({ kind: "miss", name: `p-${n}`, date: n, body: JSON.stringify({ at: AT, n, fill: "x".repeat(fill) }) }));
  assert.deepEqual(await adding(hub, "key-a", [task(1, 25_001), problem(1, 2001)]), ["left", "left"]);
  for (const name of names) for (let at = 0; at < 100; at += 20) assert.deepEqual(new Set(await adding(hub, name, Array.from({ length: 40 }, (_, n) => (n % 2 ? task(at + n, 25_000) : problem(at * 2 + n, 2000))))), new Set(["kept"]));
  assert.deepEqual([(await heldBy(drive, "run")).length, (await heldBy(drive, "miss")).length], [300, 500]);
  const { full } = await hub.exchange("user_1", 0, [890_000, 610_000].map((size, n) => ({ kind: "member", id: `m-${n}`, base: 0, body: JSON.stringify({ fill: "x".repeat(size) }) })));
  assert.deepEqual(full, [], "1.5 MB for the person");
});

test("in a full key each new task takes the place of the oldest and grows until it finished, whatever the size of the older ones", async () => {
  const drive = memoryDrive(), hub = createHub(drive, { keysADay: 1e6 }), here = async () => (await heldBy(drive, "run")).map(({ body }) => JSON.parse(body)).sort((a, b) => a.n - b.n);
  const add = (...items) => adding(hub, "key-a", items), step = (n, part) => bulk(n, part * 6000, { status: part === 4 ? "finished" : "open", visits: Array(part).fill({ agents: [] }) });
  await withKeys(hub, "key-a");
  for (let at = 0; at < 60; at += 20) await add(...Array.from({ length: 20 }, (_, n) => bulk(at + n + 10, 100)));
  assert.deepEqual(await add(bulk(1, 100)), ["left"], "older than all of them");
  for (let n = 100; n < 110; n += 1) {
    for (let part = 1; part <= 4; part += 1) assert.deepEqual(await add(step(n, part)), ["kept"], `${n} ${part}`);
    const all = await here(); assert.deepEqual([all.length, all[0].n, all.at(-1).n, all.at(-1).status], [60, n - 89, n, "finished"]);
  }
  assert.deepEqual((await here()).slice(-10).map(({ n, status, visits }) => [n, status, visits.length]), Array.from({ length: 10 }, (_, at) => [100 + at, "finished", 4]));
  assert.equal((await drive.read(["accounts/user_1"]))[0].gone, 0, "nothing is deleted");
  // What a computer deleted or wrote over is not of the key anymore, and its place is free.
  const taken = (await heldBy(drive, "run")).find(({ body }) => JSON.parse(body).n === 20);
  await hub.exchange("user_1", 0, [{ kind: "run", id: taken.id, base: taken.seq, body: null }]);
  assert.deepEqual(await add(bulk(200, 100)), ["kept"]);
  assert.deepEqual([(await here()).length, (await here())[0].n, (await here()).at(-1).n], [60, 21, 200]);
});

test("60 normal tasks of a large flow fit in a key, and so do 100 problems", async () => {
  const { make, send, things } = await cloud(), { secret } = await make(), named = (id) => ({ ...agentNamed(id), name: `The agent called ${id}` });
  const flow = cleanFlow({ ...FLOW, steps: Array.from({ length: 5 }, (_, step) => ({ id: `s-${step}`, name: `Step ${step}`, agents: [0, 1].map((at) => named(`a-${step}-${at}`)) })) }), visits = Array.from({ length: 7 }, (_, at) => ({ ...ranVisit(), step: `s-${at % 5}`, agents: [0, 1].map((one) => ({ ...ranVisit().agents[0], id: `a-${at % 5}-${one}`, tokens: 123456 })) }));
  const told = (at) => gotThrough({ link: `https://github.com/a/b/pull/${at}`, at: new Date(Date.parse(AT) + at * 1000).toISOString(), agents: [0, 1, 2].map((one) => ({ id: `a-${one}-0`, name: "The agent called so", why: "Maria" })), learned: [{ text: "Maria", done: true }] });
  for (let at = 0; at < 60; at += 20) assert.deepEqual(new Set((await send(secret, only(...Array.from({ length: 20 }, (_, n) => ranTask(at + n, { flow, visits }))))).body.runs), new Set(["kept"]));
  assert.ok(Buffer.byteLength(JSON.stringify((await things())[0].body)) > 4000);
  for (let at = 0; at < 120; at += 20) assert.deepEqual(new Set((await send(secret, { runs: [], misses: Array.from({ length: 20 }, (_, n) => told(at + n)) })).body.misses), new Set(["kept"]));
  assert.deepEqual([(await things()).length, (await things("miss")).length], [60, 100]);
});

test("the list of projects counts in the day of the account, and Account opens without it", async () => {
  const drive = memoryDrive(), { look, change, fresh, make, hub, project, json, cookie } = await cloud({ drive }), key = await make(), { where } = drive, looked = [];
  drive.where = async (...asked) => { looked.push(asked[0]); return where(...asked); };
  assert.equal((await change("POST", { secret: fresh(), projects: [project.id] })).status, 200);
  assert.ok(!looked.some((folder) => folder.endsWith("/things")), "its projects are looked up alone");
  await drive.write(Array.from({ length: 6000 }, (_, at) => [`accounts/user_1/things/project:p-${at}`, { kind: "project", id: `p-${at}`, seq: 9, body: '{"name":"Many"}' }]));
  await still(async () => {
    for (let at = 0; at < 3; at += 1) assert.equal((await look()).projects.length, 6001);
    looked.length = 0;
    const { status, projects, keys } = await look();
    assert.deepEqual([status, projects, keys.map(({ name }) => name)], [200, null, ["Shop", "Shop"]]);
    assert.ok(!looked.some((folder) => folder.endsWith("/things")));
    assert.notEqual((await json("GET", "/api/state", { cookie })).status, 200);
    for (const [method, body] of [["POST", { secret: fresh(), projects: [project.id] }], ["PUT", { id: key.id, projects: [project.id], was: [project.id] }]]) { const answer = await change(method, body); assert.equal(answer.status, 429); assert.match(answer.error, /too much today/); }
    assert.equal((await change("DELETE", { id: key.id })).status, 200);
    assert.equal((await hub.computers("user_1")).length, 1);
  });
});

test("Account opens as many times a day as before there were keys", async () => {
  const drive = memoryDrive(), hub = createHub(drive); await withKeys(hub, "key-a");
  await still(async () => { for (let at = 0; at < 295; at += 1) { await hub.computers("user_1"); assert.equal((await hub.projects("user_1")).length, 1); } });
});

test("what a key reads and writes is not taken from the day of the person, nor the other way", async () => {
  const drive = memoryDrive(), first = createHub(drive); await withKeys(first, "key-a");
  await still(async () => {
    const hub = createHub(drive, { reads: 12, writes: 6, keysADay: 400 });
    for (let at = 0; at < 30; at += 1) { assert.ok(await hub.computer("key-a", true)); assert.deepEqual(await adding(hub, "key-a", [bulk(at, 10)]), ["kept"]); }
    const put = (id) => hub.exchange("user_1", 1e9, [{ kind: "member", id, base: 0, body: "{}" }]);
    assert.equal((await put("ana")).done.length, 1);
    await assert.rejects(async () => { for (let at = 0; at < 9; at += 1) await put(`m-${at}`); }, /too much today/);
    assert.deepEqual(await adding(hub, "key-a", [bulk(99, 10)]), ["kept"]);
    // And the writes alone: each time costs four reads and three writes.
    const other = createHub(drive, { keysADay: 20 }); let went = 0;
    await assert.rejects(async () => { for (; went < 9; went += 1) await adding(other, "key-a", [bulk(200 + went, 10)]); }, (error) => error.status === 429);
    assert.equal(went, 3);
  });
});

test("the words of an answer are in the order of what was sent, for tasks and for problems", async () => {
  const { make, send, things } = await cloud(), { secret } = await make(), ahead = new Date(Date.now() + 2 * 86_400_000).toISOString();
  assert.deepEqual((await send(secret, { runs: [ranTask(1, { finished: ahead }), ranTask(2), null], misses: [gotThrough(), gotThrough({ at: ahead, link: "https://x.yy/1" })] })).body, { runs: ["left", "kept", "left"], misses: ["kept", "left"] });
  assert.deepEqual([(await things()).length, (await things("miss")).length], [1, 1]);
  assert.equal((await send(secret, { runs: [], misses: [], more: "x".repeat(1_000_000) })).status, 400);
});

test("a key works only while the email of the person may enter, and is not one of their computers", async () => {
  const { make, drive, look, hub } = await cloud(), key = await make(), ask = async (emails) => {
    const { call } = await web(undefined, { emails, drive }), raw = JSON.stringify({ repository: "shop", ...only(ranTask(1)) });
    return (await call("POST", "/api/history", { headers: { authorization: `Bearer ${key.secret}`, "content-type": "application/json", "content-length": raw.length }, raw })).status;
  };
  assert.deepEqual([await ask(["someone@example.com"]), await ask(["user_1@example.com"])], [401, 200]);
  await hub.addComputer(fingerprint("c".repeat(43)), { account: "user_1", email: "", name: "Mac", at: AT });
  const { computers, keys } = await look(); assert.deepEqual([computers, keys].map((all) => all.map(({ name }) => name)), [["Mac"], ["Shop"]]);
});

test("whoever comes with keys nobody knows has to wait, and keys that used up the day cost nothing more", async () => {
  const one = await cloud(), { drive, make, send } = await cloud(), { secret } = await make(), answers = [];
  await still(async (pass) => {
    for (let at = 0; at < 121; at += 1) answers.push((await one.send(String(at).padStart(43, "x"), only())).status);
    assert.deepEqual([answers[119], answers[120]], [401, 429]);
    const body = only(...Array.from({ length: 20 }, (_, at) => ranTask(at))), { read } = drive;
    let status = 200, looks = 0;
    for (let at = 0; status === 200 && at < 400; at += 1) { if (at % 50 === 49) pass(60_000); ({ status } = await send(secret, body)); }
    assert.equal(status, 429);
    await send(secret, body);
    drive.read = async (paths) => { looks += 1; return read(paths); };
    assert.deepEqual([(await send(secret, body)).status, looks], [429, 0]);
    drive.read = read;
  });
});

test("the keys of an account wait for each other, and the person does not wait for them", async () => {
  const { drive, make, send, hub, port } = await cloud(), { secret } = await make(), computer = "c".repeat(43), { write } = drive, held = [];
  await hub.addComputer(fingerprint(computer), { account: "user_1", email: "user_1@example.com", name: "Mac", at: AT });
  const synced = async () => (await send(computer, { since: 0, changes: [], account: "user_1" }, "POST", "/api/sync")).status, until = async (ready) => { for (let at = 0; !ready() && at < 400; at += 1) await new Promise((done) => setTimeout(done, 5)); assert.ok(ready()); };
  assert.equal((await send(secret, only())).status, 200);
  // Two that are being written.
  drive.write = (writes) => new Promise((done) => held.push(() => done(write(writes))));
  const two = [1, 2].map((at) => send(secret, only(ranTask(at)))); await until(() => held.length === 2);
  assert.deepEqual([(await send(secret, only(ranTask(3)))).status, await synced()], [429, 200]);
  drive.write = write; for (const go of held) go();
  assert.deepEqual((await Promise.all(two)).map(({ status }) => status), [200, 200]);
  // Two that are still arriving.
  let looks = 0; const { read } = drive; drive.read = async (paths) => { looks += 1; return read(paths); };
  const slow = [1, 2].map(() => { const line = connect(port(), "127.0.0.1"); line.on("error", () => {}); line.write(`POST /api/history HTTP/1.1\r\nHost: ${HOST}\r\nAuthorization: Bearer ${secret}\r\nContent-Type: application/json\r\nContent-Length: 500\r\n\r\n{`); return line; });
  await until(() => looks >= 2); await new Promise((done) => setTimeout(done, 20));
  assert.deepEqual([(await send(secret, only(ranTask(3)))).status, await synced()], [429, 200]);
  for (const line of slow) line.destroy();
  drive.read = read;
});
