import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createAccount } from "../scripts/studio/account.mjs";
import { createHub, memoryDrive } from "../scripts/studio/hub.mjs";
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
  const call = (method, path, { cookie, headers = {}, body } = {}) => new Promise((done, fail) => {
    const sent = request({ port: server.address().port, host: "127.0.0.1", method, path, headers: { host: HOST, ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/json", "content-length": Buffer.byteLength(JSON.stringify(body)) } : {}), ...headers } }, (response) => {
      let text = "";
      response.on("data", (chunk) => (text += chunk)).on("end", () => done({ status: response.statusCode, headers: response.headers, cookies: response.headers["set-cookie"] ?? [], text }));
    });
    sent.on("error", fail);
    sent.end(body && JSON.stringify(body));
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

test("each account has a size and a pace, and a refusal leaves the rest working", async () => {
  const hub = createHub(memoryDrive(), { mostThings: 2, mostBytes: 100 }), put = (id, body, base = 0) => hub.exchange("user_1", 0, [{ kind: "member", id, base, body }]);
  await put("a", "1".repeat(50)); await put("b", "2".repeat(50));
  await assert.rejects(put("c", "3"), /full/); await assert.rejects(put("a", "1".repeat(60), 1), /full/);
  await put("a", null, 1); await put("b", "2".repeat(100), 2);

  const drive = memoryDrive(), { json: call, session } = await web(undefined, { drive, perMinute: 40 }), cookie = await session();
  const write = drive.write;
  drive.write = async () => { throw new Error("Your account is full. Remove something first"); };
  assert.equal((await call("POST", "/api/members", { cookie, body: { member: { name: "Ana" } } })).status, 400);
  drive.write = write;
  const { status, body } = await call("GET", "/api/state", { cookie });
  assert.deepEqual([status, body.members.length], [200, 0]);
  const answers = [];
  for (let at = 0; at < 45; at += 1) answers.push((await call("GET", "/api/news?seq=0", { cookie })).status);
  assert.deepEqual([answers[0], answers.at(-1)], [200, 429]);
});
