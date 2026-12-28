import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fingerprint } from "../scripts/studio/computers.mjs";
import { createAccount } from "../scripts/studio/account.mjs";
import { createHub, memoryDrive } from "../scripts/studio/hub.mjs";
import { createLimit } from "../scripts/studio/limits.mjs";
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
  const signIn = async () => { const { state, cookie } = await start(); return call("GET", `/auth/callback?code=good&state=${state}`, { cookie }); };
  const json = async (...given) => { const { status, text } = await call(...given); return { status, body: JSON.parse(text) }; };
  return { call, json, start, signIn, asked, session: async () => (await signIn()).cookies.find((item) => item.includes("toscanini_session")).split(";")[0] };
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
  assert.deepEqual([answer.status, state.web, state.folder, state.flows.length, state.projects], [200, true, "", 1, []]);
  assert.ok(state.skills.every(({ source }) => source === "toscanini"));
  assert.match(answer.headers["strict-transport-security"], /max-age/);
  assert.equal((await call("GET", "/", { cookie })).status, 200);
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
  for (const [name, text] of [["index.html", "home"], ["guide.html", "guide"], ["skills/index.html", "skills"], ["404.html", "lost"], ["style.css", "a{}"], [".env", "no"]]) writeFileSync(join(folder, name), text);
  assert.throws(() => createWeb({ url: URL_HERE, clientId: "client_1", emails: ["me@example.com"], secret, site: { url: URL_HERE, folder } }), /different addresses/);
  const { call, session } = await web(undefined, { site }), cookie = await session(), headers = { host: "site.example" };
  for (const [path, text] of [["/", "home"], ["/?from=x", "home"], ["/guide", "guide"], ["/skills/", "skills"], ["/style.css", "a{}"]]) { const answer = await call("GET", path, { headers }); assert.deepEqual([answer.status, answer.text], [200, text], path); }
  for (const path of ["/api/state", "/auth/login", "/up", "/.env", "/../package.json", "/%2e%2e/package.json", "//studio.example/api/state"]) { const answer = await call("GET", path, { headers, cookie }); assert.deepEqual([answer.status, answer.text, answer.cookies], [404, "lost", []], path); }
  assert.equal((await call("POST", "/api/flows", { headers, cookie, body: {} })).status, 405);
  assert.equal((await call("GET", "/")).headers.location, "/auth/login");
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

  const busy = createHub(memoryDrive(), { writes: 4 }), day = (account, id) => busy.exchange(account, 0, [{ kind: "member", id, base: 0, body: "1" }]);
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
  assert.equal((await call("GET", "/api/state", { cookie })).body.flows.length, 1);
  assert.equal((await call("POST", "/api/flows", { cookie, body: { flow: { ...big, about: "x".repeat(2_000_000) } } })).status, 400);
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
  for (const wrong of [`__Host-toscanini_session=${made}.bad`, cookie.replace("sign_in", "session")]) assert.equal((await call("GET", "/api/state", { cookie: wrong })).status, 401);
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
  for (let at = 0; at < 20; at += 1) assert.equal(await createHub(drive).addComputer(`m${at}`, { account: "user_1", email: "", name: "", at: "" }), "");
  assert.match((await say("/auth/link", mine)).text, /too many computers/);
});

test("a stranger who keeps trying waits, and does not keep anyone else out", async () => {
  const { call } = await web(undefined, { drive: memoryDrive() }), ask = async (from) => (await call("GET", "/auth/computer", { headers: { authorization: `Bearer ${"z".repeat(43)}`, "cf-connecting-ip": from } })).status;
  let last; for (let at = 0; at < 125; at += 1) last = await ask("1.1.1.1");
  assert.deepEqual([last, await ask("2.2.2.2")], [429, 401]);
});

test("a list of changes with something broken, repeated or empty does not hold the account", async () => {
  const drive = memoryDrive(), { json: call } = await web(undefined, { drive }), secret = "k".repeat(43), headers = { authorization: `Bearer ${secret}` };
  await createHub(drive).addComputer(fingerprint(secret), { account: "user_1", email: "me@example.com", name: "", at: "" });
  const change = (kind, id, body) => ({ kind, id, base: 0, body }), send = (...changes) => call("POST", "/api/sync", { headers, body: { since: 0, changes } });
  const good = change("member", "ana", JSON.stringify({ name: "Ana" })), deep = `{"name":"x","base":${"[".repeat(50_000)}${"]".repeat(50_000)}}`;
  const broken = [["member", "{}"], ["member", "null"], ["flow", "{}"], ["flow", '{"flow":{"name":"x","steps":[null],"bench":[]},"agents":[]}'], ["lesson", '{"member":"ana","lesson":null}'], ["project", "{}"], ["project", deep], ["member", "not json"]].map(([kind, body], at) => change(kind, `bad-${at}`, body));
  const { status, body } = await send(...broken, good);
  assert.deepEqual([status, body.wrong.length, body.done.map(({ id }) => id), body.things.map(({ id }) => id)], [200, broken.length, ["ana"], ["ana"]]);
  assert.equal((await send(good, good)).status, 400);
});

test("no more than a few requests of one person run at the same time, and a failure inside says nothing about the server", async () => {
  const drive = memoryDrive(), { json: call, session } = await web(undefined, { drive }), cookie = await session(), read = drive.after;
  let open; const gate = new Promise((done) => (open = done));
  drive.after = async (...given) => { await gate; return read(...given); };
  const many = Array.from({ length: 12 }, () => call("GET", "/api/state", { cookie }));
  await new Promise((done) => setTimeout(done, 100)); open();
  const answers = (await Promise.all(many)).map(({ status }) => status).sort();
  assert.deepEqual([answers.filter((status) => status === 200).length, answers.filter((status) => status === 429).length], [8, 4]);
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
