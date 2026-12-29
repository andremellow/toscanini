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
import { createLimit, createOutbox, createTurns, placeOf } from "../scripts/studio/limits.mjs";
import { createSite } from "../scripts/studio/site.mjs";
import { cleanFlow } from "../scripts/studio/flow.mjs";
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
    const sent = request({ port: server.address().port, host: "127.0.0.1", method, path, headers: { host: HOST, ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/json", "content-length": Buffer.byteLength(JSON.stringify(body)) } : {}), ...headers } }, (response) => {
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
  assert.equal((await call("GET", `/auth/link?id=${id}&name=Mac`, { cookie: mine })).status, 200);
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
