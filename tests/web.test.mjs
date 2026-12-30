import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fingerprint } from "../scripts/studio/computers.mjs";
import { createAccount } from "../scripts/studio/account.mjs";
import { createHub, memoryDrive } from "../scripts/studio/hub.mjs";
import { createLimit, createOutbox, createTurns, placeOf, sizeOf } from "../scripts/studio/limits.mjs";
import { createSite } from "../scripts/studio/site.mjs";
import { cleanFlow } from "../scripts/studio/flow.mjs";
import { bare, cleanRun, markFor } from "../scripts/studio/runs.mjs";
import { faultIn } from "../scripts/studio/sync.mjs";
import { openStore } from "../scripts/studio/store.mjs";
import { addresses, createWeb } from "../scripts/web.mjs";

const URL_HERE = "https://studio.example", HOST = "studio.example", secret = "s".repeat(32);
const token = (claims) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.x`;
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
  const start = async () => {
    const answer = await call("GET", "/auth/login"), to = new URL(answer.headers.location);
    challenge = to.searchParams.get("code_challenge");
    return { to, state: to.searchParams.get("state"), cookie: answer.cookies[0].split(";")[0], given: answer.cookies[0] };
  };
  // A visit from the same millisecond as a deletion counts as from before it. A real one takes longer than that to sign in.
  const later = async () => { const now = Date.now(); while (Date.now() <= now) await new Promise((done) => setTimeout(done, 1)); };
  const signIn = async () => { await later(); const { state, cookie } = await start(); return call("GET", `/auth/callback?code=good&state=${state}`, { cookie }); };
  const json = async (...given) => { const { status, text } = await call(...given); return { status, body: JSON.parse(text) }; };
  return { port: () => server.address().port, call, json, start, signIn, asked, session: async () => (await signIn()).cookies.find((item) => item.includes("toscanini_session")).split(";")[0] };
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
  const say = (path, cookie, headers = form) => new Promise((done) => { const text = `id=${id}&name=Mac`; call("POST", path, { cookie, headers: { ...headers, "content-length": text.length }, raw: text }).then(done); });
  const asks = await call("GET", `/auth/link?id=${id}&name=Mac`, { cookie: mine }); assert.equal(asks.status, 200); assert.match(asks.text, /Titles, links and texts stay on that computer until you turn them on there/);
  const here = async () => { const answer = await call("GET", "/auth/computer", { headers: { authorization: `Bearer ${secret}` } }); return answer.status === 200 ? JSON.parse(answer.text).account : answer.status; };
  assert.equal(await here(), 401, "opening the page connects nothing");
  assert.equal((await say("/auth/link", mine)).status, 200);
  assert.equal((await say("/auth/link", mine)).status, 200);
  assert.equal((await say("/auth/link", other)).status, 409);
  assert.equal(await here(), "user_1");
  assert.match((await call("GET", "/auth/computers", { cookie: mine })).text, /Mac/);
  assert.doesNotMatch((await call("GET", "/auth/computers", { cookie: other })).text, /Mac/);
  await say("/auth/computers", other); assert.equal(await here(), "user_1", "of someone else");
  assert.equal((await say("/auth/computers", mine, { ...form, origin: "https://other.example" })).status, 403);
  assert.equal((await say("/auth/computers", mine)).status, 303);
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
  const cookie = await session(), key = "k".repeat(43), form = { "content-type": "application/x-www-form-urlencoded", origin: URL_HERE }, link = `id=${fingerprint(key)}&name=Mac`;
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
  await call("POST", "/auth/delete", { cookie: await session(), headers: { ...form, "content-length": 11 }, raw: "sure=delete" });
  assert.deepEqual(await drive.after("accounts/user_1/things", 0), []);
});

test("a person deletes their account: all of it goes, everywhere, and nobody else loses anything", async () => {
  const drive = memoryDrive(), user = {}, options = { drive, emails: [] }, { call, json, session } = await web(user, options);
  const enter = async (id) => { Object.assign(user, { id, email: `${id}@example.com`, email_verified: true }); return session(); };
  const mine = await enter("user_1"), phone = await enter("user_1"), other = await enter("user_2"), key = "k".repeat(43), form = { "content-type": "application/x-www-form-urlencoded", origin: URL_HERE };
  const say = (path, cookie, text, headers = form) => call("POST", path, { cookie, headers: { ...headers, "content-length": text.length }, raw: text });
  const team = async (cookie) => (await json("GET", "/api/state", { cookie })).body.members?.map(({ name }) => name);
  for (const cookie of [mine, other]) assert.equal((await call("POST", "/api/members", { cookie, body: { member: { name: "Ana" } } })).status, 200);
  for (const [cookie, secret] of [[mine, key], [other, "o".repeat(43)]]) await say("/auth/link", cookie, `id=${fingerprint(secret)}&name=Mac`);
  const computer = async (secret) => (await call("GET", "/auth/computer", { headers: { authorization: `Bearer ${secret}` } })).status;

  assert.equal((await call("GET", "/auth/delete")).status, 302);
  assert.equal((await say("/auth/delete", undefined, "sure=delete")).status, 401);
  assert.equal((await say("/auth/delete", mine, "sure=delete", { ...form, origin: "https://other.example" })).status, 403);
  const { origin, ...quiet } = form; assert.equal((await say("/auth/delete", mine, "sure=delete", quiet)).status, 403);
  assert.match((await call("GET", "/auth/delete", { cookie: mine })).text, /user_1@example.com/);
  assert.equal((await say("/auth/delete", mine, "sure=")).status, 400);
  assert.deepEqual([await team(mine), await computer(key)], [["Ana"], 200], "asking deletes nothing");

  const gone = await say("/auth/delete", mine, "sure=Delete");
  assert.deepEqual([gone.status, /web is gone/.test(gone.text)], [200, true]); assert.match(gone.cookies[0], /session=; .*Max-Age=0/);
  const again = await web(user, options);
  for (const server of [call, again.call]) for (const cookie of [mine, phone]) assert.equal((await server("GET", "/api/state", { cookie })).status, 401);
  assert.deepEqual([await computer(key), await computer("o".repeat(43)), await team(other)], [401, 200, ["Ana"]]);
  assert.deepEqual([(await drive.after("accounts/user_1/things", 0)).length, (await drive.where("computers", "account", "user_1")).length], [0, 0]);
  assert.doesNotMatch(JSON.stringify(await drive.read(["accounts/user_1", `computers/${fingerprint(key)}`])), /example|Mac|left/);

  assert.match((await say("/auth/delete", mine, "sure=delete")).text, /is deleted/, "pressed twice");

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
  await one.call("POST", "/auth/delete", { cookie: old, headers: { origin: URL_HERE, "content-type": "application/x-www-form-urlencoded", "content-length": 11 }, raw: "sure=delete" });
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
  await call("POST", "/auth/delete", { cookie: old, headers: { origin: URL_HERE, "content-type": "application/x-www-form-urlencoded", "content-length": 11 }, raw: "sure=delete" });
  const cookie = await session(), members = async () => (await json("GET", "/api/state", { cookie })).body.members.length;
  assert.equal(await members(), 0); go(); assert.equal((await late).status, 401); assert.equal(await members(), 0);
});

test("a deletion that was still arriving takes nothing of the account that started after it", async () => {
  const drive = memoryDrive(), { port, call, json, session } = await web(undefined, { drive }), old = await session(), late = connect(port(), "127.0.0.1"), text = "sure=delete";
  let heard = ""; late.on("data", (part) => { heard += part; });
  late.write(`POST /auth/delete HTTP/1.1\r\nHost: ${HOST}\r\nOrigin: ${URL_HERE}\r\nCookie: ${old}\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: ${text.length}\r\nConnection: close\r\n\r\nsure`);
  await new Promise((done) => setTimeout(done, 50));
  await call("POST", "/auth/delete", { cookie: old, headers: { origin: URL_HERE, "content-type": "application/x-www-form-urlencoded", "content-length": text.length }, raw: text });
  const cookie = await session(); assert.equal((await call("POST", "/api/members", { cookie, body: { member: { name: "New" } } })).status, 200);
  late.write("=delete"); await new Promise((done) => late.on("close", done)); assert.match(heard, /200 OK/);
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
  const say = (body, by = cookie, headers = FORM) => { const raw = new URLSearchParams(body).toString(); return call("POST", "/auth/computers", { cookie: by, headers: { ...headers, "content-length": raw.length }, raw }); };
  const page = async (by = cookie) => (await call("GET", "/auth/computers", { cookie: by })).text;
  const offered = async (by) => /name="secret" value="([\w-]{43})"/.exec(await page(by))?.[1];
  const lineIn = (text) => /TOSCANINI_HISTORY_KEY=([^<\s]+)/.exec(text)?.[1];
  const make = async () => { const secret = await offered(), answer = await say({ secret, project: project.id }); assert.equal(answer.status, 200, answer.text); return { secret, id: `key-${fingerprint(secret)}`, line: lineIn(answer.text), text: answer.text }; };
  const send = async (secret, body, method = "POST", path = "/api/history") => { const raw = body && JSON.stringify(body), answer = await call(method, path, { headers: { authorization: `Bearer ${secret}`, ...(raw ? { "content-type": "application/json", "content-length": Buffer.byteLength(raw) } : {}) }, raw }); return { status: answer.status, body: JSON.parse(answer.text) }; };
  const things = async (kind = "run") => (await drive.after("accounts/user_1/things", 0)).filter((item) => item.kind === kind && item.body !== null).map((item) => ({ ...item, body: JSON.parse(item.body) }));
  const counter = async () => (await drive.read(["accounts/user_1"]))[0];
  return { ...site, drive, hub, cookie, enter, store, sync, project, say, page, offered, lineIn, make, send, things, counter };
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
const withKeys = async (hub, ...names) => { await hub.exchange("user_1", 0, [{ kind: "project", id: "shop", base: 0, body: '{"name":"Shop"}' }]); for (const name of names) assert.equal(await hub.addComputer(name, { account: "user_1", email: "", name: "Shop", at: AT, project: "shop", kept: "[]" }), ""); };

test("a person makes a key for one project in Account, sees it once, and it can be cancelled there", async () => {
  const { page, offered, say, make, lineIn, project, drive, enter, send, cookie } = await cloud();
  assert.match(await page(), new RegExp(`<option value="${project.id}">Shop</option>`));
  const key = await make(); assert.match(key.text, /verdicts, times and tokens, without titles, links or texts\./);
  assert.equal(key.line, `shop:${key.secret}`);
  assert.match(key.text, /studio\.example/);
  assert.match(await page(), /Only adds to the history of Shop/);
  assert.ok(!(await page()).includes(key.secret), "it is shown once");
  assert.ok(!JSON.stringify(await drive.where("computers", "account", "user_1")).includes(key.secret), "it is not kept");
  // The answer read again is the same key, also with another project in the form.
  for (const wanted of [project.id, "none"]) assert.equal(lineIn((await say({ secret: key.secret, project: wanted })).text), key.line);
  assert.equal((await drive.where("computers", "account", "user_1")).length, 1);

  const secret = await offered();
  assert.equal((await say({ secret, project: project.id }, cookie, { ...FORM, origin: "https://other.example" })).status, 403);
  for (const body of [{ secret, project: "none" }, { secret: "short", project: project.id }]) assert.ok([400, 409].includes((await say(body)).status));
  const other = await enter("user_2");
  assert.match(await page(other), /first add a project/);
  assert.equal((await say({ secret, project: project.id }, other)).status, 409, "a project of someone else");
  assert.equal((await say({ secret: key.secret, project: project.id }, other)).status, 409, "a key of someone else");
  assert.equal((await send(secret, only(ranTask(1)))).status, 401);

  await say({ id: key.id }, other);
  assert.equal((await send(key.secret, only(ranTask(1)))).status, 200, "nobody else cancels it");
  assert.equal((await say({ id: key.id })).status, 303);
  assert.equal((await send(key.secret, only(ranTask(2)))).status, 401);
  assert.equal((await say({ secret: key.secret, project: project.id })).status, 409, "a cancelled key does not come back");
  assert.equal((await send(key.secret, only(ranTask(2)))).status, 401);
});

test("two projects with the same name can be told apart, and there are never more than 20 computers and keys", async () => {
  const { store, sync, page, offered, say, project, drive, hub, lineIn } = await cloud();
  const two = store.useProject({ path: mkdtempSync(join(tmpdir(), "toscanini-shop-")), name: "Shop" }); await sync.now();
  for (const { id } of [project, two]) assert.ok((await page()).includes(`<option value="${id}">Shop (${id})</option>`), id);
  for (let at = 0; at < 19; at += 1) await hub.addComputer(`m${at}`, { account: "user_1", email: "", name: "", at: "" });
  const secret = await offered(), form = { secret, project: project.id }, both = await Promise.all([say(form), say(form)]);
  assert.deepEqual(both.map(({ status, text }) => [status, lineIn(text)]), Array(2).fill([200, `shop:${secret}`]), "pressed twice");
  assert.equal((await drive.where("computers", "account", "user_1")).length, 20);
  assert.match((await say({ secret: await offered(), project: project.id })).text, /too many computers/);
  assert.equal((await say(form)).status, 200, "the last one can still be read again");
  assert.equal((await drive.where("computers", "account", "user_1")).length, 20);
});

test("the page of a new key shows the code Account shows for it, so two keys of one project can be told apart", async () => {
  const { make, page } = await cloud(), keys = [await make(), await make()], account = await page();
  const shown = keys.map(({ text }) => /the code <strong>([\dA-F]{4}-[\dA-F]{4})<\/strong>/.exec(text)?.[1]);
  const listed = keys.map(({ id }) => new RegExp(`the code ([\\dA-F]{4}-[\\dA-F]{4})</small></span><input type="hidden" name="id" value="${id}">`).exec(account)?.[1]);
  assert.ok(listed.every(Boolean)); assert.deepEqual(shown, listed);
  assert.notEqual(shown[0], shown[1]);
});

test("a button pressed twice at once in an account that is full now makes one key, and both answers show it", async () => {
  for (const [others, more] of [[19, {}], [4, { project: "shop", kept: "[]" }]]) {
    const { offered, say, project, drive, hub, lineIn } = await cloud(), where = drive.where;
    for (let at = 0; at < others; at += 1) assert.equal(await hub.addComputer(`m${at}`, { account: "user_1", email: "", name: "", at: AT, ...more }), "");
    const secret = await offered(), form = { secret, project: project.id }; let first;
    // The second one already saw that the key is not there, and the first one takes the last place before it counts them.
    drive.where = async (...asked) => { if (asked[0] === "computers") { drive.where = where; first = await say(form); } return where.apply(drive, asked); };
    const second = await say(form);
    assert.deepEqual([first, second].map(({ status, text }) => [status, lineIn(text)]), Array(2).fill([200, `shop:${secret}`]));
    assert.equal((await hub.computers("user_1")).length, others + 1);
    assert.match((await say({ secret: await offered(), project: project.id })).text, /too many computers|5 keys/, "another one still does not fit");
  }
});

test("a key opens one address, and no computer opens that one", async () => {
  const { make, send, hub, counter, enter, call, say } = await cloud(), key = await make(), before = JSON.stringify(await counter());
  for (const [method, path, body] of [["POST", "/api/sync", { since: 0, changes: [], account: "user_1" }], ["GET", "/api/listen"], ["GET", "/auth/computer"], ["DELETE", "/auth/computer"], ["GET", "/api/history"], ["GET", "/api/state"], ["PUT", "/api/history", only()]]) assert.equal((await send(key.secret, body, method, path)).status, 401, `${method} ${path}`);
  assert.equal(JSON.stringify(await counter()), before);
  assert.equal((await send(key.secret, only())).status, 200, "it is still there");
  const computer = "c".repeat(43); await hub.addComputer(fingerprint(computer), { account: "user_1", email: "user_1@example.com", name: "Mac", at: AT });
  assert.equal((await send(computer, only(ranTask(1)))).status, 401);
  assert.equal((await send(computer, { since: 0, changes: [], account: "user_1" }, "POST", "/api/sync")).status, 200);
  for (const body of [{}, { runs: [] }, { runs: {}, misses: [] }, only(...Array(21).fill(ranTask(1)))]) assert.equal((await send(key.secret, body)).status, 400);
  // The account goes, and a new one of the same person has nothing of it.
  await call("POST", "/auth/delete", { cookie: await enter("user_1"), headers: { ...FORM, "content-length": 11 }, raw: "sure=delete" });
  assert.equal((await send(key.secret, only(ranTask(1)))).status, 401);
  assert.doesNotMatch((await call("GET", "/auth/computers", { cookie: await enter("user_1") })).text, /Only adds/);
  assert.equal((await say({ id: key.id }, await enter("user_1"))).status, 303);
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
  for (const one of [hub, createHub(drive)]) await assert.rejects(one.add("key-a", "user_1", [bulk(1, 10)]), /deleted/);
  await hub.clear("user_1");
  assert.equal((await heldBy(drive, "run")).length, 0);
});

test("two keys made at the same moment never make more than 5", async () => {
  const drive = memoryDrive(), hub = createHub(drive); await withKeys(hub, "key-a", "key-b", "key-c", "key-d");
  const said = await Promise.all(["key-e", "key-f"].map((name) => hub.addComputer(name, { account: "user_1", email: "", name: "Shop", at: AT, project: "shop", kept: "[]" })));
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
  await small.addComputer("key-1", { account: "user_1", email: "", name: "Shop", at: AT, project: "shop", kept: "[]" });
  assert.deepEqual(await small.add("key-1", "user_1", [item(1), item(2)]), ["later", "kept"]);
  await small.exchange("user_1", 0, [{ kind: "member", id: "ana", base: 2, body: null }]);
  assert.deepEqual(await small.add("key-1", "user_1", [item(1), item(2)]), ["kept", "kept"]);

  const tired = createHub(tight, { mostThings: 3, keysADay: 12 }), day = () => tired.add("key-1", "user_1", [item(2)]);
  await still(async () => {
    for (let at = 0; at < 3; at += 1) await day();
    await assert.rejects(day(), (error) => error.status === 429);
    assert.equal(tired.keysOpen("user_1"), false);
  });
  assert.equal((await tired.exchange("user_1", 0, [])).things.length, 4);

  const { make, send, page, say, hub, sync, store, counter } = await cloud(), key = await make(), second = await make(), answers = [];
  await still(async () => { for (let at = 0; at < 62; at += 1) answers.push((await send(key.secret, only())).status); for (let at = 0; at < 2; at += 1) answers.push((await send(second.secret, only())).status); });
  assert.deepEqual([answers[59], answers[61], answers[62], answers[63]], [200, 429, 200, 200], "each key has its own 60, from its second request on");
  store.createMember({ name: "Ana" }); const { seq } = await counter(); await sync.now();
  assert.ok((await counter()).seq > seq);
  assert.match(await page(), /Only adds/);
  for (const { id } of [key, second]) await say({ id });
  assert.equal((await hub.computers("user_1")).length, 0);
});

test("a project that goes, a key that is cancelled or another machine, in the middle, leaves nothing half done", async () => {
  const { make, send, things, hub, drive, project, say, counter } = await cloud(), one = await make(), write = drive.write;
  const during = (work) => { drive.write = async (writes) => { drive.write = write; await work(); return drive.write(writes); }; };
  during(() => say({ id: one.id }));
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
  assert.match(await hub.addComputer("key-f", { account: "user_1", email: "", name: "Shop", at: AT, project: "shop", kept: "[]" }), /5 keys/);
  assert.equal(await hub.addComputer("mac", { account: "user_1", email: "", name: "Mac", at: AT }), "", "a computer still connects");
  const task = (n, size) => exactly(size, (fill) => bulk(n, fill)), problem = (n, size) => exactly(size, (fill) => ({ kind: "miss", name: `p-${n}`, date: n, body: JSON.stringify({ at: AT, n, fill: "x".repeat(fill) }) }));
  assert.deepEqual(await hub.add("key-a", "user_1", [task(1, 25_001), problem(1, 2001)]), ["left", "left"]);
  for (const name of names) for (let at = 0; at < 100; at += 20) assert.deepEqual(new Set(await hub.add(name, "user_1", Array.from({ length: 40 }, (_, n) => (n % 2 ? task(at + n, 25_000) : problem(at * 2 + n, 2000))))), new Set(["kept"]));
  assert.deepEqual([(await heldBy(drive, "run")).length, (await heldBy(drive, "miss")).length], [300, 500]);
  const { full } = await hub.exchange("user_1", 0, [890_000, 610_000].map((size, n) => ({ kind: "member", id: `m-${n}`, base: 0, body: JSON.stringify({ fill: "x".repeat(size) }) })));
  assert.deepEqual(full, [], "1.5 MB for the person");
});

test("in a full key each new task takes the place of the oldest and grows until it finished, whatever the size of the older ones", async () => {
  const drive = memoryDrive(), hub = createHub(drive, { keysADay: 1e6 }), here = async () => (await heldBy(drive, "run")).map(({ body }) => JSON.parse(body)).sort((a, b) => a.n - b.n);
  const add = (...items) => hub.add("key-a", "user_1", items), step = (n, part) => bulk(n, part * 6000, { status: part === 4 ? "finished" : "open", visits: Array(part).fill({ agents: [] }) });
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

test("the list of projects counts in the day of the account, and its page opens without it", async () => {
  const drive = memoryDrive(), { page, say, make, hub, project, offered, lineIn } = await cloud({ drive }), key = await make(), { where, read } = drive, looked = [];
  drive.where = async (...asked) => { looked.push(asked[0]); return where(...asked); };
  const secret = await offered(); looked.length = 0;
  assert.equal(lineIn((await say({ secret, project: project.id })).text), `shop:${secret}`);
  assert.ok(!looked.some((folder) => folder.endsWith("/things")), "one project is looked up alone");
  await drive.write(Array.from({ length: 6000 }, (_, at) => [`accounts/user_1/things/project:p-${at}`, { kind: "project", id: `p-${at}`, seq: 9, body: '{"name":"Many"}' }]));
  await still(async () => {
    for (let at = 0; at < 3; at += 1) assert.match(await page(), /Make a key/);
    looked.length = 0;
    const text = await page();
    assert.ok(!looked.some((folder) => folder.endsWith("/things")));
    assert.match(text, /too much today/); assert.doesNotMatch(text, /Make a key/); assert.match(text, /Only adds to the history of Shop/);
    assert.equal((await say({ id: key.id })).status, 303);
    assert.equal((await hub.computers("user_1")).length, 1);
    assert.match((await say({ secret: "z".repeat(43), project: project.id })).text, /not made.*too much today/s);
  });
  Object.assign(drive, { where, read });
});

test("Account opens as many times a day as before there were keys", async () => {
  const drive = memoryDrive(), hub = createHub(drive); await withKeys(hub, "key-a");
  await still(async () => { for (let at = 0; at < 295; at += 1) { await hub.computers("user_1"); assert.equal((await hub.projects("user_1")).length, 1); } });
});

test("what a key reads and writes is not taken from the day of the person, nor the other way", async () => {
  const drive = memoryDrive(), first = createHub(drive); await withKeys(first, "key-a");
  await still(async () => {
    const hub = createHub(drive, { reads: 12, writes: 6, keysADay: 400 });
    for (let at = 0; at < 30; at += 1) { assert.ok(await hub.computer("key-a", true)); assert.deepEqual(await hub.add("key-a", "user_1", [bulk(at, 10)]), ["kept"]); }
    const put = (id) => hub.exchange("user_1", 1e9, [{ kind: "member", id, base: 0, body: "{}" }]);
    assert.equal((await put("ana")).done.length, 1);
    await assert.rejects(async () => { for (let at = 0; at < 9; at += 1) await put(`m-${at}`); }, /too much today/);
    assert.deepEqual(await hub.add("key-a", "user_1", [bulk(99, 10)]), ["kept"]);
    // And the writes alone: each time costs four reads and three writes.
    const other = createHub(drive, { keysADay: 20 }); let went = 0;
    await assert.rejects(async () => { for (; went < 9; went += 1) await other.add("key-a", "user_1", [bulk(200 + went, 10)]); }, (error) => error.status === 429);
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
  const { make, drive, page, hub } = await cloud(), key = await make(), ask = async (emails) => {
    const { call } = await web(undefined, { emails, drive }), raw = JSON.stringify(only(ranTask(1)));
    return (await call("POST", "/api/history", { headers: { authorization: `Bearer ${key.secret}`, "content-type": "application/json", "content-length": raw.length }, raw })).status;
  };
  assert.deepEqual([await ask(["someone@example.com"]), await ask(["user_1@example.com"])], [401, 200]);
  await hub.addComputer(fingerprint("c".repeat(43)), { account: "user_1", email: "", name: "Mac", at: AT });
  const [, computers, keys] = /Your computers(.*)Keys for the cloud(.*)/s.exec(await page());
  assert.deepEqual([/Mac/.test(computers), /Shop/.test(computers), /Mac/.test(keys), /Only adds to the history of Shop/.test(keys)], [true, false, false, true]);
});

test("the name of a project is only text in the page", async () => {
  const { store, sync, project, page, say, offered } = await cloud(), name = `<b>"Shop's" & more`, text = "&#60;b&#62;&#34;Shop&#39;s&#34; &#38; more";
  const own = store.readProject(project.id); store.saveProject(own.id, { ...own, name }, own.rev); await sync.now();
  const answer = (await say({ secret: await offered(), project: project.id })).text, all = await page();
  assert.ok(answer.includes(`history of ${text}`) && answer.includes("TOSCANINI_HISTORY_KEY=b-shop"), answer);
  for (const part of [`">${text}</option>`, `Only adds to the history of ${text}`, `aria-label="Disconnect the key of ${text}"`]) assert.ok(all.includes(part), part);
  for (const html of [answer, all]) assert.doesNotMatch(html, /<b>|"Shop/);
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
