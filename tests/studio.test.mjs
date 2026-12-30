import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { request } from "node:http";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createStudio } from "../scripts/studio.mjs";
import { activity, inspectFolder, installedIn } from "../scripts/studio/projects.mjs";
import { applyChanges } from "../scripts/studio/changes.mjs";
import { slugify } from "../scripts/studio/flow.mjs";
import { answer, cancel, move, record, save, start } from "../scripts/flow/task.mjs";
import { history, pastTask } from "../scripts/studio/history.mjs";
import { check, isPrivate } from "../scripts/studio/network.mjs";
import { openRecords } from "../scripts/studio/records.mjs";
import { openStore, readyFlows } from "../scripts/studio/store.mjs";
import { dress, dressProject, skillsFor, skillsOf, suggestions, withSuggestion } from "../scripts/studio/changes.mjs";
import { cleanFlow } from "../scripts/studio/flow.mjs";
import { flowOnGitHub, frontMatter, parseLink, skillsOnGitHub } from "../scripts/studio/skills.mjs";

/** The complete flow, which has every kind of step and agent. */
const complete = (state) => state.flows.find(({ id }) => id === "toscanini-flow");
const servers = [];
after(() => servers.forEach((server) => server.close()));
async function studio(options = {}) {
  const home = mkdtempSync(join(tmpdir(), "studio-")), userHome = mkdtempSync(join(tmpdir(), "user-"));
  const server = createStudio({ home, userHome, ...options });
  servers.push(server);
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address();
  const call = (method, path, body, headers = {}) => new Promise((done, fail) => {
    const text = body ? JSON.stringify(body) : "";
    // A connection of its own: one kept open is closed by the server after five seconds, which a busy computer can take between two calls.
    const sent = request({ agent: false, port, host: "127.0.0.1", method, path, headers: { host: `localhost:${port}`, ...(body ? { "content-type": "application/json", "content-length": Buffer.byteLength(text) } : {}), ...headers } }, (response) => {
      let answer = "";
      response.on("data", (chunk) => (answer += chunk)).on("end", () => done({ status: response.statusCode, body: answer.startsWith("{") ? JSON.parse(answer) : answer }));
    });
    sent.on("error", fail);
    sent.end(text);
  });
  return { home, userHome, call };
}
const project = (files) => {
  const path = mkdtempSync(join(tmpdir(), "project-"));
  for (const [name, text] of Object.entries(files)) { mkdirSync(join(path, name, ".."), { recursive: true }); writeFileSync(join(path, name), text); }
  return path;
};

test("a flow is saved with its agents, and an old version cannot overwrite a new one", async () => {
  const { home, call } = await studio();
  const flow = complete((await call("GET", "/api/state")).body);
  flow.steps[0].agents[0].instructions = "Só pergunte uma vez.";
  assert.equal((await call("PUT", `/api/flows/${flow.id}`, { rev: 1, flow })).body.rev, 2);
  assert.equal(complete((await call("GET", "/api/state")).body).steps[0].agents[0].instructions, "Só pergunte uma vez.");
  // The answer of a save may be lost. Sending the same again is fine, and something else on an old version is not.
  assert.deepEqual([await call("PUT", `/api/flows/${flow.id}`, { rev: 1, flow })].map(({ status, body }) => [status, body.rev]), [[200, 2]]);
  assert.equal((await call("PUT", `/api/flows/${flow.id}`, { rev: 1, flow: { ...flow, name: "Old window" } })).status, 409);
  const [gone] = flow.steps.shift().agents;
  await call("PUT", `/api/flows/${flow.id}`, { rev: 2, flow });
  const records = openRecords(join(home, "toscanini.db"));
  assert.equal(records.get("agent", `${flow.id}/${gone.id}`), null);
  assert.equal(records.known("agent", `${flow.id}/${gone.id}`), true, "a deleted agent leaves a mark, so a sync can tell the others");
  assert.equal(records.get("agent", `${flow.id}/qa`).rev, 1, "an agent that did not change is not written again");
  records.close();
});

test("flows and projects saved as files come into the database once, and the files are kept", async () => {
  const home = mkdtempSync(join(tmpdir(), "studio-")), old = join(home, "studio"), folder = project({ "composer.json": "{}" });
  const flow = JSON.parse(readFileSync(new URL("../studio/data/default-flow.json", import.meta.url), "utf8"));
  mkdirSync(join(old, "flows", "iphone", "agents"), { recursive: true });
  mkdirSync(join(old, "flows", "broken"));
  mkdirSync(join(old, "projects"));
  writeFileSync(join(old, "flows", "broken", "flow.json"), "{");
  writeFileSync(join(old, "flows", "iphone", "flow.json"), JSON.stringify({ ...flow, name: "iPhone", rev: 7 }));
  writeFileSync(join(old, "flows", "iphone", "agents", "qa.md"), "Open the simulator.\n");
  const changes = { agents: { qa: { when: { type: "technology", technologies: ["swift"] } } }, added: [] };
  writeFileSync(join(old, "projects", "shop.json"), JSON.stringify({ name: "Shop", path: folder, areas: [], flow: "iphone", base: flow, changes, rev: 3 }));
  const store = openStore(home);
  const [saved] = store.flows().items;
  assert.deepEqual([store.flows().items.length, saved.id, saved.name, saved.rev], [1, "iphone", "iPhone", 7]);
  assert.equal(saved.steps[4].agents[0].instructions, "Open the simulator.");
  assert.deepEqual(store.flows().problems.map(({ name }) => name), ["broken"]);
  const shop = store.projectAt(folder);
  assert.deepEqual([shop.id, shop.name, shop.types], ["shop", "Shop", null]);
  assert.deepEqual(store.projectFlow("shop").steps[4].agents[0].when, { technologies: ["swift"] });
  store.close();
  assert.ok(existsSync(join(old, "before-database", "flows", "iphone", "agents", "qa.md")));
  assert.ok(!existsSync(join(old, "flows")));
  const again = openStore(home);
  assert.deepEqual([again.flows().items.length, again.flows().problems.length], [1, 0]);
  again.close();
});

test("a project uses a shared flow, or one of its own that no other project can follow", async () => {
  const home = mkdtempSync(join(tmpdir(), "studio-")), store = openStore(home, readyFlows()["toscanini-flow"]), folder = project({ "Package.swift": "" });
  const mine = store.useProject({ path: folder });
  assert.deepEqual([mine.areas, mine.flow], [[{ dir: "/", technology: "swift" }], "toscanini-flow"]);
  assert.equal(store.useProject({ path: folder, name: "Other" }).id, mine.id);
  const own = store.createFlow({ ...store.projectFlow(mine.id), name: "Only here" }, mine.id);
  assert.equal(store.saveProject(mine.id, { ...mine, flow: own.id }, mine.rev).flow, own.id);
  own.steps[0].name = "Interview";
  store.saveFlow(own.id, own, 1);
  assert.equal(store.projectFlow(mine.id).steps[0].name, "Interview");
  assert.throws(() => store.useProject({ path: project({}), flow: own.id }), /another project/);
  assert.throws(() => store.removeFlow("toscanini-flow"), /Keep at least one/);
  const chosen = store.saveProject(mine.id, { ...store.readProject(mine.id), types: ["bug-fix"] }, store.readProject(mine.id).rev);
  assert.deepEqual(chosen.types, ["bug-fix"]);
  store.removeProject(mine.id);
  assert.deepEqual([store.projects().items.length, store.flows().items.length], [0, 1]);
  store.close();
});

test("the page says that it knows what comes before and after, so what it leaves out was taken away", async () => {
  const { call } = await studio(), flow = (await call("GET", "/api/state")).body.flows[0], bare = structuredClone(flow);
  delete bare.around; for (const step of bare.steps) delete step.after;
  const shop = (await call("POST", "/api/projects", { project: { name: "Shop", path: project({}), areas: [] } })).body;
  const put = async (path, body) => (await call("PUT", path, body)).body;
  const one = await put(`/api/flows/${flow.id}`, { rev: flow.rev, flow: bare, sides: true });
  assert.deepEqual([one.around, one.steps.some((step) => step.after)], [true, false]);
  const saved = await put(`/api/projects/${shop.id}`, { rev: shop.rev, project: { ...shop, base: bare }, sides: true });
  assert.deepEqual([saved.around, saved.base.around, saved.base.steps.some((step) => step.after)], [true, true, false]);
});

test("someone of the team is the same everywhere, with one memory", async () => {
  const { home, call } = await studio(), folder = project({ "composer.json": "{}" });
  const send = async (method, path, body) => { const answer = await call(method, path, body); assert.equal(answer.status, 200, answer.body.error); return answer.body; };
  const flow = complete((await call("GET", "/api/state")).body), step = flow.steps.findIndex(({ agents }) => agents.some(({ id }) => id === "developer"));
  const place = flow.steps[step].agents[0];
  const ana = await send("POST", "/api/members", { member: { ...place, name: "Ana", instructions: "Small steps.", rules: [{ level: "block", text: "Has a test" }] } });
  Object.assign(place, { member: ana.id, instructions: "Only here.", rules: [] });
  await send("PUT", `/api/flows/${flow.id}`, { rev: 1, flow });
  const shop = await send("POST", "/api/projects", { project: { name: "Shop", path: folder, areas: [], flow: flow.id } });
  const other = await send("POST", "/api/projects", { project: { name: "Other", path: project({}), areas: [], flow: flow.id } });
  assert.equal(shop.flow, "toscanini-flow");
  await send("PUT", `/api/projects/${shop.id}`, { rev: shop.rev, project: { ...shop, changes: { agents: { developer: { instructions: "In the shop." } }, added: [] } } });
  await send("PUT", `/api/members/${ana.id}`, { rev: ana.rev, member: { ...ana, name: "Ana Paula" } });
  assert.equal((await call("PUT", `/api/members/${ana.id}`, { rev: ana.rev, member: ana })).status, 409);
  const everywhere = await send("POST", "/api/lessons", { lesson: { member: ana.id, text: " Use Form Requests " } });
  const local = await send("POST", "/api/lessons", { lesson: { member: ana.id, text: "Texts in English", project: shop.id } });
  assert.equal((await call("POST", "/api/lessons", { lesson: { member: ana.id, text: " " } })).status, 400);

  const store = openStore(home), who = (id) => store.projectFlow(id).steps[step].agents[0];
  assert.deepEqual([who(shop.id).name, who(shop.id).instructions, who(shop.id).rules.length], ["Ana Paula", "Small steps.\n\nIn the shop.", 1]);
  assert.deepEqual(who(shop.id).lessons.map(({ text }) => text), ["Use Form Requests", "Texts in English"]);
  assert.deepEqual([who(other.id).instructions, who(other.id).lessons.map(({ text }) => text)], ["Small steps.\n\nOnly here.", ["Use Form Requests"]]);
  await send("PUT", `/api/lessons/${local.id}`, { rev: local.rev, lesson: { text: "Texts in English", project: "" } });
  assert.equal(who(other.id).lessons.length, 2);
  await send("DELETE", `/api/lessons/${everywhere.id}`, {});
  assert.equal(who(other.id).lessons.length, 1);

  await send("DELETE", `/api/members/${ana.id}`, {});
  assert.deepEqual([who(shop.id).member, who(shop.id).name, who(shop.id).instructions, who(shop.id).rules.length], ["", "Ana Paula", "Small steps.\n\nIn the shop.", 1]);
  assert.deepEqual([who(other.id).instructions, who(other.id).lessons, store.lessons()], ["Small steps.\n\nOnly here.", [], []]);
  assert.equal(complete((await call("GET", "/api/state")).body).steps[step].agents[0].instructions, "Small steps.\n\nOnly here.");
  assert.equal((await send("POST", "/api/check-flow", { flow })).flow.steps[step].agents[0].member, "");
  store.close();
});

test("folders where Toscanini is installed are found without writing there", () => {
  const home = mkdtempSync(join(tmpdir(), "user-"));
  for (const name of ["Code/shop", "Code/group/api", "Code/repo/inside", "Code/shop-fix"]) mkdirSync(join(home, name, ".toscanini"), { recursive: true });
  for (const name of ["Code/shop", "Code/group/api", "Code/repo/inside"]) writeFileSync(join(home, name, ".toscanini", "manifest.json"), "{}");
  writeFileSync(join(home, "Code/shop-fix/.toscanini/flow.json"), "{}");
  writeFileSync(join(home, "Code/shop-fix/.git"), "gitdir: ../shop/.git/worktrees/shop-fix");
  mkdirSync(join(home, "Code/repo/.git"));
  const real = realpathSync(home);
  assert.deepEqual(installedIn([join(real, "Code/shop")], home).map(({ name }) => name), ["api"]);
});

test("the page gets no folder of this computer with the skills", async () => {
  const { userHome, call } = await studio(), folder = join(userHome, ".claude/skills/mine");
  mkdirSync(folder, { recursive: true }); writeFileSync(join(folder, "SKILL.md"), "Mine.");
  const { skills } = (await call("GET", "/api/state")).body;
  assert.ok(skills.some(({ id }) => id === "computer:mine"));
  assert.doesNotMatch(JSON.stringify(skills), new RegExp(realpathSync(userHome)));
});

test("a bad flow is refused and leaves the saved one alone", async () => {
  const { call } = await studio();
  const flow = complete((await call("GET", "/api/state")).body);
  for (const id of ["../../escape", flow.steps[1].agents[0].id]) {
    const bad = structuredClone(flow);
    bad.steps[0].agents[0].id = id;
    assert.equal((await call("PUT", `/api/flows/${flow.id}`, { rev: 1, flow: bad })).status, 400);
  }
  assert.equal(complete((await call("GET", "/api/state")).body).rev, 1);
});

test("a flow from the first version keeps where rejected work goes", async () => {
  const { call } = await studio();
  const flow = complete((await call("GET", "/api/state")).body);
  for (const agent of flow.steps.flatMap((step) => step.agents)) agent.onReject = "build";
  assert.equal((await call("PUT", `/api/flows/${flow.id}`, { rev: 1, flow })).status, 200);
  const saved = complete((await call("GET", "/api/state")).body);
  assert.ok(saved.steps.flatMap((step) => step.agents).every((agent) => agent.onReject === "step:build"));
  saved.steps[0].agents[0].onReject = "step:../x";
  assert.equal((await call("PUT", `/api/flows/${flow.id}`, { rev: 2, flow: saved })).status, 400);
});

test("a step can wait for the person, and one from before that does not", async () => {
  const { home, call } = await studio();
  const flow = complete((await call("GET", "/api/state")).body);
  assert.deepEqual(flow.steps.filter(({ approval }) => approval).map(({ name }) => name), ["Plan"]);
  for (const step of flow.steps) delete step.approval;
  flow.steps[0].approval = true;
  await call("PUT", `/api/flows/${flow.id}`, { rev: 1, flow });
  const store = openStore(home), shop = store.useProject({ path: project({}), flow: flow.id });
  assert.deepEqual(store.projectFlow(shop.id).steps.map(({ approval }) => approval), [true, ...Array(5).fill(undefined)]);
  store.close();
});

test("a flow from before the types of work opens with the usual ones and the same conditions", async () => {
  const { call } = await studio();
  const flow = complete((await call("GET", "/api/state")).body);
  const now = flow.steps.flatMap((step) => step.agents).map((agent) => agent.when), types = flow.types;
  delete flow.types;
  for (const agent of flow.steps.flatMap((step) => step.agents)) agent.when = { type: agent.when.technologies ? "technology" : agent.when.globs ? "files" : "always", ...agent.when };
  assert.equal((await call("PUT", `/api/flows/${flow.id}`, { rev: 1, flow })).status, 200);
  const saved = complete((await call("GET", "/api/state")).body);
  assert.deepEqual(saved.types, types);
  assert.deepEqual(saved.steps.flatMap((step) => step.agents).map((agent) => agent.when), now);
});

test("a project is added without writing in its folder, and removing it keeps the folder", async () => {
  const { call } = await studio();
  const path = project({ "composer.json": '{"require":{"laravel/framework":"^12"}}' });
  const found = (await call("GET", `/api/inspect?path=${encodeURIComponent(path)}`)).body;
  assert.deepEqual(found.areas, [{ dir: "/", technology: "laravel" }]);
  const made = await call("POST", "/api/projects", { project: { ...found, flow: "toscanini-flow" } });
  assert.equal(made.status, 200);
  assert.equal(made.body.base.steps.length, 6);
  assert.equal((await call("POST", "/api/projects", { project: { ...found, flow: "toscanini-flow" } })).status, 400);
  assert.equal((await call("DELETE", "/api/flows/toscanini-flow", {})).status, 400);
  assert.equal((await call("DELETE", `/api/projects/${made.body.id}`, {})).status, 200);
  assert.deepEqual(readdirSync(path), ["composer.json"]);
});

test("other sites cannot use the server", async () => {
  const { call } = await studio();
  assert.equal((await call("GET", "/api/state", null, { host: "evil.example:80" })).status, 403);
  assert.equal((await call("POST", "/api/flows", { flow: {} }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await call("POST", "/api/flows", { flow: {} }, { "content-type": "text/plain" })).status, 415);
  assert.notEqual((await call("GET", "/..%2f..%2fpackage.json")).body.name, "maestro-toscanini");
});

test("the network link needs the key, a private address and our own name", () => {
  const own = hostname();
  const ask = (options = {}, key = "secret") => check({ method: "GET", url: options.url ?? "/api/state", headers: { host: `${options.host ?? own}:4400`, cookie: options.cookie, origin: options.origin }, socket: { remoteAddress: options.from ?? "::ffff:192.168.0.9" } }, key);
  assert.deepEqual([isPrivate("172.16.0.1"), isPrivate("172.32.0.1"), isPrivate("8.8.8.8"), isPrivate("2001:db8::1")], [true, false, false, false]);
  assert.deepEqual(ask({ host: "localhost", from: "127.0.0.1" }, null), {});
  assert.ok(ask({ host: "localhost" }, null).refuse);
  assert.ok(ask().refuse);
  assert.ok(ask({ url: "/?key=wrong" }).refuse);
  assert.match(ask({ url: "/?key=secret" }).cookie, /^toscanini_studio=secret;.*HttpOnly/);
  assert.deepEqual(ask({ cookie: "a=b; toscanini_studio=secret" }), {});
  assert.ok(ask({ cookie: "toscanini_studio=secret", host: "evil.example" }).refuse);
  assert.ok(ask({ cookie: "toscanini_studio=secret", from: "8.8.8.8" }).refuse);
  assert.ok(ask({ cookie: "toscanini_studio=secret", origin: "https://evil.example" }).refuse);
});

test("technologies come from each folder, not only the top one", () => {
  const native = inspectFolder(project({ "ios/App.xcodeproj/x": "", "android/build.gradle.kts": 'plugins { kotlin("android") }', "node_modules/a/package.json": "{}" }));
  assert.deepEqual(native.areas, [{ dir: "android/", technology: "kotlin" }, { dir: "ios/", technology: "swift" }]);
  const flutter = inspectFolder(project({ "pubspec.yaml": "name: a", "ios/Runner.xcodeproj/x": "", "android/build.gradle": "kotlin" }));
  assert.deepEqual(flutter.areas, [{ dir: "/", technology: "flutter" }]);
  const seen = (files) => inspectFolder(project(files)).areas.map(({ dir, technology }) => `${dir} ${technology}`);
  const apps = { "odkey/ios/App.xcodeproj/project.xcworkspace/x": "", "odkey/android/app/build.gradle.kts": 'plugins { kotlin("android") }' };
  assert.deepEqual(seen({ ...apps, "odkey/package.json": "{}" }), ["odkey/ node", "odkey/android/ kotlin", "odkey/ios/ swift"]);
  for (const [whole, files] of [["flutter", { "odkey/pubspec.yaml": "name: a" }], ["react-native", { "odkey/package.json": '{"dependencies":{"react-native":"1"}}' }]]) assert.deepEqual(seen({ ...apps, ...files }), [`odkey/ ${whole}`]);
  assert.deepEqual(seen({ "ios/App.xcodeproj/project.xcworkspace/x": "", "android/app/build.gradle.kts": "kotlin" }), ["android/ kotlin", "ios/ swift"], "a part with the same technology is not another folder");
  const kotlin = 'plugins { kotlin("android") }', module = 'plugins { id("our.library") }', laravel = '{"require":{"laravel/framework":"^12"}}';
  assert.deepEqual(seen({ "android/build.gradle.kts": kotlin, "android/core/build.gradle.kts": module }), ["android/ kotlin"], "a module of a Kotlin app that does not say its language");
  assert.deepEqual(seen({ "build.gradle.kts": kotlin, "core/build.gradle.kts": module, "libs/data/build.gradle": module }), ["/ kotlin", "core/ kotlin", "libs/data/ kotlin"]);
  assert.deepEqual(seen({ "android/build.gradle": kotlin, "android/web/package.json": "{}", "android/web/build.gradle": module }), ["android/ kotlin", "android/web/ node", "android/web/ kotlin"]);
  assert.deepEqual(seen({ "build.gradle.kts": kotlin, "api/pom.xml": "<project/>", "tool/build.gradle": module, "tool/settings.gradle": "" }), ["/ kotlin", "api/ java", "tool/ java"], "a build of its own keeps its language");
  assert.deepEqual(seen({ "server/build.gradle": module, "server/core/build.gradle": module }), ["server/ java"]);
  assert.deepEqual(seen({ "ios/App.xcodeproj/project.xcworkspace/x": "", "ios/Gemfile": "" }), ["ios/ swift", "ios/ ruby"], "an Xcode project is not a folder to work in");
  assert.deepEqual(seen({ "composer.json": laravel, "relay/composer.json": laravel, "sdk/laravel/composer.json": laravel }), ["/ laravel", "relay/ laravel", "sdk/laravel/ laravel"]);
  const modules = Object.fromEntries(Array.from({ length: 25 }, (_, at) => [`android/m${at}/build.gradle`, kotlin]));
  assert.ok(seen({ ...modules, "android/build.gradle": kotlin, "android/Gemfile": "", "ios/Package.swift": "" }).includes("ios/ swift"), "many parts of one folder do not hide the next one");
});

test("technologies are found three folders down, without the parts and samples of a package", () => {
  const seen = (files) => inspectFolder(project(files)).areas.map(({ dir, technology }) => `${dir} ${technology}`);
  const swift = { "Package.swift": "", "App.xcodeproj/project.xcworkspace/x": "" }, inside = (dir, files) => Object.fromEntries(Object.entries(files).map(([name, text]) => [`${dir}/${name}`, text]));
  const kotlin = 'plugins { kotlin("android") }', module = 'plugins { id("our.library") }', laravel = '{"require":{"laravel/framework":"^12"}}', react = '{"dependencies":{"react":"19"}}';
  assert.deepEqual(seen({ ...inside("odkey/ios/Odkey", swift), "odkey/sdk/laravel/composer.json": '{"require":{"illuminate/support":"^12"}}', "odkey/relay/composer.json": laravel }), ["odkey/relay/ laravel", "odkey/ios/Odkey/ swift", "odkey/sdk/laravel/ laravel"]);
  assert.deepEqual(seen({ "a/b/c/d/package.json": "{}" }), [], "four down is too far");
  assert.deepEqual(seen({ "a/b/vendor/package.json": "{}", "a/node_modules/c/package.json": "{}" }), []);
  assert.deepEqual(seen({ "packages/a/package.json": react, "packages/a/examples/b/package.json": "{}", "packages/a/server/package.json": "{}" }), ["packages/a/ react"]);
  assert.deepEqual(seen({ "examples/react/basic/package.json": react, "sdk/samples/shop/package.json": react }), [], "samples");
  assert.deepEqual(seen({ "android/build.gradle": kotlin, "android/feature/login/build.gradle": module }), ["android/ kotlin"]);
  assert.deepEqual(seen({ "build.gradle": kotlin, "feature/login/api/build.gradle": module, "tools/web/page/package.json": react }), ["/ kotlin", "tools/web/page/ react"], "the same as the top folder");
  assert.deepEqual(seen({ "apps/mobile/shop/pubspec.yaml": "name: a", "apps/mobile/shop/ios/Package.swift": "" }), ["apps/mobile/shop/ flutter"]);
  const many = Object.fromEntries(Array.from({ length: 25 }, (_, at) => [`a/b/m${at}/package.json`, "{}"]));
  const found = seen({ ...many, "z/ios/Package.swift": "" });
  assert.deepEqual([found.length, found[0]], [20, "z/ios/ swift"], "what is near comes first");
});

test("a package made for Laravel is Laravel, and other PHP is not", () => {
  const seen = (composer) => inspectFolder(project({ "composer.json": JSON.stringify(composer) })).areas.map(({ technology }) => technology).join();
  for (const composer of [{ require: { "illuminate/support": "^12" } }, { "require-dev": { "orchestra/testbench": "^10" } }, { "require-dev": { "laravel/framework": "^12" } }]) assert.equal(seen(composer), "laravel");
  for (const composer of [{}, { require: { "symfony/console": "^7" }, "require-dev": { "illuminate/support": "^12" } }]) assert.equal(seen(composer), "php");
});

test("the last event of a project is read from its log", () => {
  const path = project({ ".toscanini/runtime/events.jsonl": '{"role":"qa","state":"started","summary":"a","timestamp":"2026-01-01T00:00:00Z"}\n{"role":"architect","state":"completed","summary":"b"}\nbroken\n' });
  assert.equal(activity(path).last.role, "architect");
  assert.equal(activity(join(path, "gone")).missing, true);
});

test("skills on this computer are listed and read, and nothing else is", async () => {
  const { userHome, call } = await studio();
  mkdirSync(join(userHome, ".claude", "skills", "my-skill"), { recursive: true });
  writeFileSync(join(userHome, ".claude", "skills", "my-skill", "SKILL.md"), "---\nname: my-skill\ndescription: >\n  Two\n  lines\n---\nHello");
  const { skills } = (await call("GET", "/api/state")).body;
  const mine = skills.find((skill) => skill.source === "computer");
  assert.equal(mine.about, "Two lines");
  assert.equal(mine.file, undefined);
  assert.equal(skills.filter((skill) => skill.source === "toscanini").length, 6);
  assert.equal((await call("POST", "/api/skill-text", { skill: mine })).body.text, "Hello");
  assert.equal((await call("POST", "/api/skill-text", { skill: { id: "computer:../../etc", source: "computer" } })).status, 400);
});

test("links to GitHub", async () => {
  assert.deepEqual(parseLink("https://github.com/a/b.git"), { repo: "a/b", ref: "HEAD", path: "" });
  assert.deepEqual(parseLink("github.com/a/b/tree/main/skills/x/SKILL.md"), { repo: "a/b", ref: "main", path: "skills/x" });
  assert.throws(() => parseLink("https://example.com/a/b"));
  assert.deepEqual(frontMatter("no header"), { name: "", description: "", body: "no header" });
  const flow = JSON.parse(readFileSync(new URL("../studio/data/default-flow.json", import.meta.url), "utf8"));
  const files = { "skills/x/SKILL.md": "---\nname: x-ray\ndescription: Looks inside\n---\nBody", "flow.json": JSON.stringify(flow), "agents/qa.md": "From the file", "run.sh": "" };
  const asked = [];
  const fetcher = async (url) => {
    asked.push(url);
    const text = url.includes("/commits/") ? JSON.stringify({ sha: "c".repeat(40), commit: { tree: { sha: "t" } } }) : url.includes("/git/trees/") ? JSON.stringify({ tree: Object.keys(files).map((path) => ({ type: "blob", path })) }) : files[url.split("c".repeat(40) + "/")[1]];
    return { ok: true, status: 200, text: async () => text };
  };
  const { skills: [skill] } = await skillsOnGitHub("github.com/a/b", fetcher);
  assert.deepEqual([skill.title, skill.repo, skill.path, skill.sha], ["X ray", "a/b", "skills/x", "c".repeat(40)]);
  const shared = await flowOnGitHub("github.com/a/b", fetcher);
  assert.equal(shared.flow.steps[4].agents[0].instructions, "From the file");
  assert.deepEqual(shared.scripts, ["run.sh"]);
  assert.ok(asked.every((url) => /^https:\/\/(api\.github|raw\.githubusercontent)\.com\//.test(url)));
});

test("every form of a link to GitHub opens the same place", () => {
  for (const start of ["", "http://", "https://", "https://www.", "www.", "HTTPS://"]) for (const git of ["", ".git"]) for (const [end, ref, path] of [
    ["", "HEAD", ""], ["/", "HEAD", ""], ["?tab=readme", "HEAD", ""], ["/?a=/b#c", "HEAD", ""], ["#read/me", "HEAD", ""],
    ["/tree/main", "main", ""], ["/tree/main/", "main", ""], ["/tree/fix#12", "fix#12", ""], ["/tree/v1.2/skills/x", "v1.2", "skills/x"], ["/tree/main/skills/x/", "main", "skills/x"],
    ["/blob/main/SKILL.md", "main", ""], ["/blob/main/a/skill.md?plain=1#L3", "main", "a"], ["/blob/main/a/flow.json#x", "main", "a"], ["/tree/main/a?b=c", "main", "a"],
  ]) assert.deepEqual(parseLink(` ${start}github.com/some-one/my.repo${git}${end}\n`), { repo: "some-one/my.repo", ref, path }, start + git + end);
  for (const link of [undefined, "", "github.com/a", "github.com/a/b/issues/1", "github.com/a/b/tree/", "github.com/a/b c", "github.com/a/b/tree/main/a b", "github.com/a/b?x y", "x github.com/a/b"]) assert.throws(() => parseLink(link), /Use a GitHub link/, link);
  const long = (size) => "github.com/a/b/tree/main/".padEnd(size, "x");
  assert.equal(parseLink(long(2000)).path.length, 1975);
  assert.throws(() => parseLink(long(2001)), /Use a GitHub link/);
});

// Work that grows with the square of the length takes far more than this at this size, and work that does not takes a few milliseconds.
const LONG = 200_000, soon = (work) => { const start = performance.now(); work(); const took = performance.now() - start; assert.ok(took < 2000, `${Math.round(took)} ms`); };
const accents = (pair) => `a${pair.repeat(LONG / 2)}`;

test("a link of any length is answered soon", () => {
  soon(() => assert.throws(() => parseLink(`github.com/a/b/tree/${"?".repeat(LONG)} x`), /Use a GitHub link/));
});

test("a name of any length gets its id soon, and the usual ones get the same as before", () => {
  soon(() => assert.equal(slugify(accents("\u0301\u0316")), "a"));
  assert.deepEqual(["  Revisão de código! ", "--a--", "", "x".repeat(300)].map((name) => slugify(name)), ["revisao-de-codigo", "a", "item", "x".repeat(48)]);
});

test("lessons come in the order they were written, soon with any date", () => {
  const store = openStore(mkdtempSync(join(tmpdir(), "studio-"))), { id } = store.createMember({ name: "Ana" }), records = openRecords(store.database);
  const dates = { a: "2026-03-01T00:00:00.000Z", b: accents("\u0301\u0316"), c: accents("\u0316\u0301"), d: "2026-01-01T00:00:00.000Z" };
  for (const [name, addedAt] of Object.entries(dates)) records.put("lesson", name, { text: name, project: "", addedAt }, id);
  soon(() => assert.deepEqual(store.lessons().map(({ text }) => text), ["d", "a", "b", "c"]));
  records.close(); store.close();
});

test("lessons written at the same moment keep the order they were written in", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-01-01T00:00:00.000Z") });
  const store = openStore(mkdtempSync(join(tmpdir(), "studio-"))), { id: member } = store.createMember({ name: "Ana" });
  const texts = Array.from({ length: 12 }, (_, at) => `Lesson ${at}`);
  for (const text of texts) store.addLesson({ member, text });
  assert.deepEqual(store.lessons().map(({ text }) => text), texts);
  store.close();
});

test("new steps of the flow keep their place in a project, without reading all of it again for each one", () => {
  const many = (name, count) => Array.from({ length: count }, (_, at) => `${name}${at}`), step = (id, agents) => ({ id, name: id, agents }), empty = { agents: {}, added: [] };
  const base = { steps: [step("a", [{ id: "1" }]), step("b", [{ id: "2" }]), step("c", [{ id: "3" }])], bench: [] };
  const { steps } = applyChanges(base, { ...empty, layout: { steps: [step("mine", []), step("a", ["1"]), step("last", [])], bench: [], seen: ["1"] } });
  assert.deepEqual(steps.map(({ id }) => id), ["mine", "a", "b", "c", "last"]);
  let reads = 0;
  const counted = many("s", 100).map((id) => ({ ...step(id, [{ id }]), get id() { reads += 1; return id; } }));
  assert.equal(applyChanges({ steps: counted, bench: [] }, { ...empty, layout: { steps: many("mine", 100).map((id) => step(id, [])), bench: [], seen: [] } }).steps.length, 200);
  assert.ok(reads < 100_000, `${reads} reads`);
  reads = 0;
  const seen = new Proxy(many("x", 100), { get: (list, key) => { reads += 1; return list[key]; } });
  assert.equal(applyChanges({ steps: [], bench: many("a", 100).map((id) => ({ id })) }, { ...empty, layout: { steps: [], bench: [], seen } }).bench.length, 100);
  assert.ok(reads < 1000, `${reads} reads`);
});

test("a big repository on GitHub comes a few files at a time, and stops when it is too much", async () => {
  let now = 0, most = 0;
  const agents = Array.from({ length: 40 }, (_, at) => ({ id: `a${at}`, name: "A" })), github = (size) => async (url) => {
    now += 1; most = Math.max(most, now); await new Promise((done) => setTimeout(done, 1)); now -= 1;
    const value = url.includes("/commits/") ? { sha: "c".repeat(40), commit: { tree: { sha: "t" } } } : url.includes("/git/trees/") ? { tree: [{ type: "blob", path: "flow.json" }, ...agents.map(({ id }) => ({ type: "blob", path: `agents/${id}.md` }))] } : url.endsWith("flow.json") ? { name: "Big", steps: [{ id: "s", name: "S", agents }] } : null;
    return { ok: true, status: 200, text: async () => (value ? JSON.stringify(value) : "x".repeat(size)) };
  };
  const { flow } = await flowOnGitHub("github.com/a/b", github(1000));
  assert.deepEqual([flow.steps[0].agents.map(({ id }) => id), flow.steps[0].agents[39].instructions.length], [agents.map(({ id }) => id), 1000]);
  assert.ok(most <= 6, `${most} at once`);
  await assert.rejects(flowOnGitHub("github.com/a/b", github(200_000)), /too large/);
});

test("the community list and the ready-made flows only have complete skills, at a fixed version", () => {
  const data = (name) => JSON.parse(readFileSync(new URL(`../studio/data/${name}`, import.meta.url), "utf8"));
  const { checked, skills } = data("catalog.json"), flows = [data("small-team-flow.json"), data("default-flow.json"), ...data("community-flows.json").map(({ flow }) => flow)].map(cleanFlow), recommended = data("recommended.json"), model = readFileSync(new URL("../studio/src/model.ts", import.meta.url), "utf8");
  const known = (name) => [...model.match(new RegExp(`const ${name}: Record<string, string> = \\{([\\s\\S]*?)\\n\\};`))[1].matchAll(/([a-z]+|"[a-z-]+"): "/g)].map(([, id]) => id.replaceAll('"', ""));
  const technologies = known("TECHNOLOGIES"), topics = known("TOPICS");
  assert.equal(new Set(skills.map(({ id }) => id)).size, skills.length);
  for (const skill of skills) {
    assert.equal(skill.id, `catalog:${skill.repo}${skill.path && `/${skill.path}`}`);
    assert.match(skill.sha, /^[0-9a-f]{40}$/, skill.id);
    assert.ok(skill.title && skill.about && skill.by && skill.license && skill.topics.length, skill.id);
    for (const day of [skill.updated, skill.checked ?? checked]) assert.match(day, /^20\d\d-\d\d-\d\d$/, skill.id);
    assert.ok(skill.updated <= (skill.checked ?? checked), `${skill.id} changed after it was checked`);
    assert.ok(skill.files > skill.scripts && skill.inRepo >= 1, skill.id);
    assert.deepEqual([skill.technologies.filter((id) => !technologies.includes(id)), skill.topics.filter((id) => !topics.includes(id))], [[], []], skill.id);
  }
  for (const [technology, id] of Object.entries(recommended)) {
    const skill = skills.find((item) => item.id === id);
    assert.ok(technologies.includes(technology) && skill, `${technology}: ${id}`);
    assert.ok(!skill.technologies.length || skill.technologies.includes(technology), `${skill.title} is not for ${technology}`);
  }
  for (const flow of flows) for (const agent of [...flow.steps.flatMap((step) => step.agents), ...flow.bench]) {
    const all = skillsOf(agent);
    assert.ok(all.length, `${agent.name} of ${flow.name} has no skill`);
    for (const { skill } of all) if (skill.repo) assert.equal(skill.sha, skills.find(({ id }) => id === skill.id)?.sha, `${agent.name}: ${skill.title}`);
  }
});

test("a skill is suggested only to who writes the code, for a technology without one", () => {
  const catalog = [{ id: "l", title: "Laravel best", source: "catalog", repo: "a/l", path: "", sha: "1" }, { id: "r", title: "React best", source: "catalog", repo: "a/r", path: "s", sha: "2", by: "R" }], recommended = { laravel: "l", react: "r", nextjs: "r", vue: "gone" };
  const agent = (id, more = {}) => ({ id, name: id, skill: null, skills: {}, when: {}, edits: true, ...more }), flow = (agents, mode = "together") => ({ steps: [{ mode, agents }] });
  const found = (value, ...technologies) => suggestions(value, technologies, recommended, catalog).map((offer) => `${offer.agent.id} ${offer.technology} ${offer.skill.id}`);
  assert.deepEqual(found(flow([agent("dev"), agent("rev", { edits: false })]), "laravel", "react", "laravel"), ["dev laravel l", "dev react r"]);
  assert.deepEqual(found(flow([agent("dev")]), "vue", "elixir"), [], "one that is not in the list, and a technology with none");
  assert.deepEqual(found(flow([agent("dev", { member: "ana" })]), "laravel"), [], "the skills of a teammate are chosen in the team");
  assert.deepEqual(found(flow([agent("dev", { skills: { laravel: { id: "own", title: "Own" } } })]), "laravel", "react"), ["dev react r"]);
  assert.deepEqual(found(flow([agent("dev", { skill: catalog[0] })]), "laravel"), [], "the same one, already followed for everything");
  const many = [agent("any"), agent("web", { when: { technologies: ["laravel"] } }), agent("ios", { when: { technologies: ["swift"] } })];
  assert.deepEqual([found(flow(many, "pick-one"), "laravel"), found(flow(many), "laravel"), found(flow(many, "pick-one"), "react")], [["web laravel l"], ["any laravel l", "web laravel l"], ["any react r"]]);
  assert.deepEqual(found(flow([agent("dev", { skills: { react: catalog[1] } })]), "react", "nextjs", "laravel"), ["dev nextjs r", "dev laravel l"], "the same skill, followed only for another technology");
  // The most an agent can have is 40, and each yes for one with a skill for another technology brings its general ones along.
  const lots = (count, more) => Array.from({ length: count }, (_, at) => ({ id: `s${at}`, title: "S", source: "catalog", repo: "a/s", sha: "1", ...more }));
  assert.deepEqual([39, 40].map((count) => found(flow([agent("dev", { more: lots(count) })]), "laravel").length), [1, 0]);
  const vue = { skills: { vue: { id: "v", title: "V", source: "catalog", repo: "a/v", sha: "1" } } };
  assert.deepEqual([12, 13].map((count) => found(flow([agent("dev", { ...vue, more: lots(count, { for: "rest" }) })]), "laravel", "react").length), [2, 0]);
  // After a yes, the others that fit are still there.
  const full = agent("dev", { ...vue, more: lots(12, { for: "rest" }) }), then_ = { ...full, ...withSuggestion(full, { technology: "react", skill: catalog[1] }) };
  assert.deepEqual([found(flow([then_]), "laravel", "react"), skillsOf({ ...then_, ...withSuggestion(then_, { technology: "laravel", skill: catalog[0] }) }).length], [["dev laravel l"], 39]);
  // What the agent already follows still counts, and only what a flow keeps is saved.
  const general = { id: "tdd", title: "TDD", source: "catalog", repo: "a/t", sha: "3" }, own = { ...general, id: "any" }, dev = agent("dev", { skill: own, more: [general] });
  const now = { ...dev, ...withSuggestion(dev, { technology: "react", skill: catalog[1] }) };
  assert.deepEqual(skillsFor(now, ["react"]).map(({ id }) => id).sort(), ["any", "r", "tdd"]);
  assert.deepEqual(skillsFor(now, ["laravel"]).map(({ id }) => id).sort(), ["any", "tdd"]);
  const rest = agent("dev", { skill: general, skills: { vue: own } }), then = { ...rest, ...withSuggestion(rest, { technology: "react", skill: catalog[1] }) };
  assert.deepEqual([["react"], ["laravel"], ["vue"]].map((technologies) => skillsFor(then, technologies).map(({ id }) => id).sort()), [["r", "tdd"], ["tdd"], ["any"]], "one for any other technology still counts here");
  assert.deepEqual(now.skills.react, { id: "r", title: "React best", source: "catalog", repo: "a/r", path: "s", sha: "2" });
});

test("the page gets both ready-made flows and what is recommended", async () => {
  const { call } = await studio(), { ready, recommended } = (await call("GET", "/api/state")).body;
  assert.deepEqual([ready.small.name, ready.complete.name, recommended.laravel], ["Small Team", "Toscanini Flow", "catalog:laravel/boost/.ai/laravel/skill/laravel-best-practices"]);
});

test("a Studio without flows starts with the two ready-made ones, and whoever has one gets nothing new", () => {
  const home = mkdtempSync(join(tmpdir(), "studio-")), ids = (store) => store.flows().items.map(({ id }) => id).sort(), at = (given) => { const store = openStore(home, given); try { return ids(store); } finally { store.close(); } };
  assert.deepEqual([at(), at()], [["small-team", "toscanini-flow"], ["small-team", "toscanini-flow"]]);
  const store = openStore(home);
  assert.equal(store.usualFlow(), "small-team");
  store.removeFlow("small-team");
  assert.equal(store.usualFlow(), "toscanini-flow");
  store.close();
  assert.deepEqual(at(), ["toscanini-flow"], "one that was removed does not come back");
  // From 0.10.8, where there was only the complete one.
  const old = mkdtempSync(join(tmpdir(), "studio-")), before = JSON.parse(readFileSync(new URL("fixtures/default-flow-0.10.8.json", import.meta.url), "utf8")), first = openStore(old, before), kept = first.flows();
  first.close();
  const after = openStore(old);
  assert.deepEqual(after.flows(), kept);
  after.close();
});

/** Another process that has the database for itself, and lets go 400 ms after it is told to start. */
async function holding(home, work) {
  const code = `const db = new (require("libsql"))(process.argv[1]); ${work}; console.log("ready"); setTimeout(() => process.exit(), 400);`;
  const child = spawn(process.execPath, ["-e", code, join(home, "toscanini.db")], { cwd: new URL("..", import.meta.url), stdio: ["ignore", "pipe", "inherit"] });
  const [said] = await Promise.race([once(child.stdout, "data"), once(child, "exit").then(() => ["it ended before it had the database"])]);
  assert.equal(String(said).trim(), "ready");
}

test("Studio opens while another process closes the database", async () => {
  const home = mkdtempSync(join(tmpdir(), "studio-"));
  // SQLite holds the file like this while the last one that uses it closes.
  await holding(home, 'db.pragma("journal_mode = WAL"); db.exec("CREATE TABLE z (a)"); db.pragma("locking_mode = EXCLUSIVE"); db.exec("INSERT INTO z VALUES (1)")');
  const store = openStore(home);
  assert.equal(store.usualFlow(), "small-team");
  store.close();
});

test("Studio opens while another process makes the same new database", async () => {
  const home = mkdtempSync(join(tmpdir(), "studio-"));
  await holding(home, 'db.exec("BEGIN IMMEDIATE; CREATE TABLE z (a)")');
  const store = openStore(home);
  assert.equal(store.usualFlow(), "small-team");
  store.close();
});

test("more skills that make no sense are refused, in a flow, in a teammate and in what a project changes", async () => {
  const { call } = await studio(), skill = { id: "toscanini:x", title: "X", source: "toscanini" };
  const { flows: [flow] } = (await call("GET", "/api/state")).body;
  const made = (await call("POST", "/api/projects", { project: { path: project({ "package.json": "{}" }), name: "Shop", areas: [], flow: flow.id } })).body;
  const agent = flow.steps[0].agents[0];
  for (const [more, says] of [["x", /must be a list/], [[{ ...skill, for: "Bad one" }], /technology must use/], [[{ title: "X" }], /skill id must be text/], [Array(41).fill(skill), /more than 40/]]) {
    const wrong = { ...agent, more };
    for (const answer of [
      await call("PUT", `/api/flows/${flow.id}`, { rev: flow.rev, flow: { ...flow, bench: [{ ...wrong, id: "other" }] } }),
      await call("POST", "/api/members", { member: { ...wrong, name: "Ana" } }),
      await call("PUT", `/api/projects/${made.id}`, { rev: made.rev, project: { ...made, changes: { agents: { [agent.id]: { more } }, added: [] } } }),
    ]) { assert.equal(answer.status, 400); assert.match(answer.body.error, says); }
  }
  // Taking all of them away is a choice of the project, so it is kept.
  const saved = (await call("PUT", `/api/projects/${made.id}`, { rev: made.rev, project: { ...made, changes: { agents: { [agent.id]: { more: [] } }, added: [] } } })).body;
  assert.deepEqual(saved.changes.agents[agent.id], { more: [] });
});

test("a large repository says how many skills it has, and shows the first ones", async () => {
  const sha = "c".repeat(40), tree = Array.from({ length: 75 }, (_, at) => ({ type: "blob", path: `skills/s${at}/SKILL.md` }));
  const fetcher = async (url) => ({ ok: true, status: 200, text: async () => (url.includes("/commits/") ? JSON.stringify({ sha, commit: { tree: { sha: "t" } } }) : url.includes("/git/trees/") ? JSON.stringify({ tree }) : "Hi") });
  const { skills, total } = await skillsOnGitHub("github.com/a/b", fetcher);
  assert.deepEqual([skills.length, total], [60, 75]);
});

test("joining the team and leaving it keep every skill, in a flow and in a project", async () => {
  const { call } = await studio(), skill = (name) => ({ id: `toscanini:${name}`, title: name, source: "toscanini" });
  const { flows: [flow] } = (await call("GET", "/api/state")).body, agent = flow.steps[0].agents[0], other = flow.steps[1].agents[0];
  const all = { skill: skill("a"), skills: { swift: skill("b") }, more: [skill("c"), { ...skill("d"), for: "swift" }] };
  const ana = (await call("POST", "/api/members", { member: { ...agent, ...all, name: "Ana" } })).body;
  assert.deepEqual(skillsOf(ana), skillsOf({ ...agent, ...all }));
  flow.steps[0].agents[0] = { ...agent, member: ana.id };
  await call("PUT", `/api/flows/${flow.id}`, { rev: flow.rev, flow });
  const made = (await call("POST", "/api/projects", { project: { path: project({ "package.json": "{}" }), name: "Shop", areas: [], flow: flow.id } })).body;
  // In this project another agent of the flow, which has additional skills there, is Ana too.
  await call("PUT", `/api/projects/${made.id}`, { rev: made.rev, project: { ...made, changes: { agents: { [other.id]: { member: ana.id } }, added: [] } } });
  const look = async () => { const { flows: [saved], projects: [own], members } = (await call("GET", "/api/state")).body, flows = [dress(saved, members)], projects = [dressProject(own, members)]; return [flows[0].steps[0].agents[0], projects[0].base.steps[0].agents[0], { ...other, ...projects[0].changes.agents[other.id] }]; };
  for (const found of await look()) assert.deepEqual([found.member, skillsOf(found)], [ana.id, skillsOf(ana)]);
  assert.equal((await call("DELETE", `/api/members/${ana.id}`, {})).status, 200);
  for (const found of await look()) assert.deepEqual([found.member, skillsOf(found)], ["", skillsOf(ana)]);
});

test("recognizes Angular, .NET and Elixir, beside what else is in the folder", () => {
  const seen = (files) => inspectFolder(project(files)).areas.map(({ technology }) => technology).sort();
  assert.deepEqual(seen({ "package.json": '{"dependencies":{"@angular/core":"20"}}' }), ["angular"]);
  for (const name of ["Shop.sln", "Shop.slnx", "Shop.csproj"]) assert.deepEqual(seen({ [name]: "" }), ["dotnet"], name);
  assert.deepEqual(seen({ "mix.exs": "" }), ["elixir"]);
  assert.deepEqual(seen({ "mix.exs": "", "Shop.sln": "", "package.json": '{"dependencies":{"@angular/core":"20"}}' }), ["angular", "dotnet", "elixir"]);
});

test("the page gets the skills of a repository with how many there are, and the reason when there are none", async () => {
  const sha = "c".repeat(40), tree = [{ type: "blob", path: "skills/x/SKILL.md" }];
  const fetcher = async (url) => ({ ok: true, status: 200, text: async () => (url.includes("/commits/") ? JSON.stringify({ sha, commit: { tree: { sha: "t" } } }) : url.includes("/git/trees/") ? JSON.stringify({ tree }) : "---\nname: x\ndescription: About x\n---\nHi") });
  const { call } = await studio({ fetcher });
  const { status, body } = await call("POST", "/api/github/skills", { link: "github.com/a/b" });
  assert.equal(status, 200);
  assert.deepEqual(body, { skills: [{ id: `github:a/b/skills/x@${"c".repeat(12)}`, title: "X", about: "About x", source: "github", repo: "a/b", path: "skills/x", sha }], total: 1 });
  tree.pop();
  assert.match((await call("POST", "/api/github/skills", { link: "github.com/a/b" })).body.error, /No skill in there/);
  assert.match((await call("POST", "/api/github/skills", { link: "nowhere" })).body.error, /GitHub link/);
});

test("history tells the way a task took, also in another working copy, and keeps the flow of that day", async () => {
  const { call } = await studio(), path = realpathSync(project({ "package.json": "{}", ".gitignore": ".toscanini/runtime/\n" }));
  const agent = (id, more = {}) => ({ id, name: id, color: "#112233", face: "plain", about: "", skill: null, skills: {}, when: { technologies: null, globs: null, skips: [] }, onReject: "ask", edits: false, instructions: "", rules: [], ...more });
  const flow = cleanFlow({ schemaVersion: 1, name: "Flow", types: [{ id: "feature", name: "Feature" }], steps: [
    { id: "plan", name: "Plan", approval: true, agents: [agent("planner")] },
    { id: "build", name: "Build", agents: [agent("dev", { edits: true }), agent("ios", { edits: true })] },
    { id: "review", name: "Review", agents: [agent("reviewer", { onReject: "step:build" })] },
  ], bench: [] });
  mkdirSync(join(path, ".toscanini"));
  writeFileSync(join(path, ".toscanini", "flow.json"), JSON.stringify({ schemaVersion: 1, flow, areas: [], types: null }));
  const git = (...args) => assert.equal(spawnSync("git", ["-C", path, "-c", "user.name=t", "-c", "user.email=t@t", ...args]).status, 0);
  git("init", "-q"); git("add", "."); git("commit", "-qm", "x");
  const copy = `${path}-copy`;
  git("worktree", "add", "-q", copy);
  const made = (await call("POST", "/api/projects", { project: { name: "P", path, areas: [] } })).body.id;
  assert.deepEqual((await call("GET", "/api/history")).body, { tasks: [], misses: [], shared: 0, suggestions: [] });

  let task = start(copy, { title: "Login", type: "feature" });
  const say = (id, verdict, text = "Fine") => record(copy, task, id, { verdict, text: `${text}\nVERDICT: ${verdict.toUpperCase()}`, witnessed: true });
  say("planner", "approve"); task = move(copy, task);
  assert.equal(task.status, "waiting");
  assert.equal((await call("GET", `/api/history/${task.id}?project=${made}`)).body.visits[0].question, "approval");
  task = answer(copy, task, "Go ahead", { go: "on" });
  say("dev", "approve"); say("ios", "approve"); task = move(copy, task);
  say("reviewer", "reject", "P1: broken"); task = move(copy, task);
  say("dev", "approve"); say("ios", "approve"); task = move(copy, task);
  say("reviewer", "approve"); task = move(copy, task);
  assert.equal(task.status, "finished");

  // Set the clock of the record: Plan 1 min and 2 of waiting, Build 5 and then 3, Review 4.
  const file = join(copy, ".toscanini/runtime/tasks", task.id, "task.json"), kept = JSON.parse(readFileSync(file, "utf8")), at = (minute) => new Date(Date.UTC(2026, 0, 1, 10, minute)).toISOString();
  kept.started = at(0); kept.answers[0].at = at(3); kept.finished = at(30);
  const set = (entry, end, ...results) => { entry.at = at(end); results.forEach((minute, index) => { entry.results[index].at = at(minute); }); };
  set(kept.history[0], 3, 1); set(kept.history[1], 11, 8, 11); set(kept.history[2], 15, 15); set(kept.history[3], 20, 18, 20); set(kept.history[4], 30, 30);
  writeFileSync(file, JSON.stringify(kept));

  const [head] = (await call("GET", "/api/history")).body.tasks;
  assert.deepEqual([head.title, head.type, head.project, head.status, head.marks], ["Login", "Feature", made, "finished", ["passed", "passed", "back", "passed", "passed"]]);
  const past = (await call("GET", `/api/history/${task.id}?project=${made}`)).body;
  assert.deepEqual(past.visits.map(({ step, state, to, worked, waited }) => [step, state, to, worked / 60_000, waited / 60_000]), [["plan", "passed", undefined, 1, 2], ["build", "passed", undefined, 8, 0], ["review", "back", "build", 4, 0], ["build", "passed", undefined, 5, 0], ["review", "passed", undefined, 10, 0]]);
  assert.deepEqual(past.visits[1].agents.map(({ id, took }) => [id, took / 60_000]), [["dev", 5], ["ios", 3]], "agents in turn do not count the time of each other");
  assert.deepEqual([past.visits[2].agents[0].text, past.visits[0].answers], ["P1: broken", [{ words: "Go ahead", go: "on", heard: false }]]);
  assert.equal(past.flow.steps.length, 3);

  // The flow of the project may change later. The task keeps its own.
  writeFileSync(join(copy, ".toscanini", "flow.json"), JSON.stringify({ schemaVersion: 1, flow: { ...flow, steps: flow.steps.slice(1) }, areas: [], types: null }));
  assert.deepEqual((await call("GET", `/api/history/${task.id}?project=${made}`)).body.flow, flow);

  // A working copy that is a project by itself keeps its tasks, and they are not told twice.
  const apart = (await call("POST", "/api/projects", { project: { name: "Copy", path: copy, areas: [] } })).body.id;
  assert.deepEqual((await call("GET", "/api/history")).body.tasks.map(({ project }) => project), [apart]);
  // One that is not a project belongs to the main copy only.
  const third = `${path}-third`;
  git("worktree", "add", "-q", "--detach", third);
  const projects = [{ id: "a-copy", path: copy }, { id: "main", path }];
  assert.equal(history(projects).length, 1);
  const other = start(third, { title: "Third", type: "feature" });
  await new Promise((done) => setTimeout(done, 5));
  const fresh = [{ id: "a-copy", path: `${copy}/.` }, { id: "main", path: `${path}/.` }];
  assert.deepEqual(history(fresh).map(({ title, project }) => [title, project]).sort(), [["Login", "a-copy"], ["Third", "main"]]);
  assert.equal(pastTask(fresh[0], other.id, fresh), null);
  assert.equal(pastTask(fresh[1], other.id, fresh).title, "Third");
  assert.deepEqual(history([fresh[0]]).map(({ project }) => project), ["a-copy", "a-copy"]);
  await call("DELETE", `/api/projects/${apart}`, {});

  // A record that is broken, or that points out of the project, does not hide the others or get read.
  mkdirSync(join(path, ".toscanini/runtime/tasks/broken"), { recursive: true });
  writeFileSync(join(path, ".toscanini/runtime/tasks/broken/task.json"), "{");
  assert.equal((await call("GET", "/api/history")).body.tasks.length, 1);
  for (const bad of ["broken", "nothing", "..%2f..", task.id.slice(1)]) assert.ok((await call("GET", `/api/history/${bad}?project=${made}`)).status >= 400);
  assert.equal((await call("GET", `/api/history/${task.id}?project=other`)).status, 404);
});

/** A project with one flow, whose tasks really go through the engine. */
function flowProject() {
  const agent = (id, more = {}) => ({ id, name: id, color: "#112233", face: "plain", about: "", skill: null, skills: {}, when: { technologies: null, globs: null, skips: [] }, onReject: "step:build", edits: false, instructions: "", rules: [], ...more });
  const flow = cleanFlow({ schemaVersion: 1, name: "Flow", types: [{ id: "feature", name: "Feature" }, { id: "fix", name: "Fix" }], steps: [
    { id: "plan", name: "Plan", approval: true, agents: [agent("planner", { onReject: "ask" }), agent("designer", { onReject: "ask", when: { technologies: null, globs: null, skips: ["feature"] } })] },
    { id: "build", name: "Build", agents: [agent("dev", { edits: true, onReject: "ask" })] },
    { id: "review", name: "Review", agents: [agent("reviewer"), agent("hunter")] },
  ], bench: [] });
  const path = realpathSync(project({ ".toscanini/flow.json": JSON.stringify({ schemaVersion: 1, flow, areas: [], types: null }) })), one = { id: "p", path };
  const say = (task, verdict, ...ids) => { for (const id of ids) record(path, task, id, { verdict, text: "x", witnessed: id !== "hunter" }); return move(path, task); };
  return { path, one, say, look: (task) => pastTask(one, task.id, [one]) };
}

test("each answer of the person counts once, and a rejection after it is not theirs", () => {
  const { path, say, look } = flowProject();
  let task = say(start(path, { title: "Again", type: "feature" }), "approve", "planner");
  task = answer(path, task, "Do it differently", { go: "again" });
  // Written in the same millisecond, as it nearly always is.
  task.history[0].at = task.answers[0].at; task.joined ??= ["planner"]; save(path, task);
  assert.deepEqual(look(task).visits.map(({ state, answers }) => [state, answers.map(({ go }) => go)]), [["back", ["again"]], ["open", []]]);
  assert.equal(look(task).visits[1].waited, 0);
  assert.deepEqual(look(task).visits[0].out, [{ id: "designer", why: "off for Feature" }]);
  task = answer(path, say(task, "approve", "planner"), "Yes", { go: "on" });
  task = say(task, "approve", "dev");
  record(path, task, "hunter", { verdict: "approve", text: "x", witnessed: false });
  task = say(task, "reject", "reviewer");
  const [, plan, , review] = look(task).visits;
  assert.deepEqual([plan.answers.map(({ words }) => words), review.state, review.to, review.answers], [["Yes"], "back", "build", []]);
  assert.deepEqual(review.agents.map(({ id, seen }) => [id, seen]), [["reviewer", true], ["hunter", false]]);
  for (let round = 0; round < 2; round += 1) { task = say(task, "approve", "dev"); record(path, task, "hunter", { verdict: "approve", text: "x", witnessed: true }); task = say(task, "reject", "reviewer"); }
  assert.equal(look(task).visits.at(-1).question, "rejected");
  task = answer(path, task, "Fine for now", { go: "on" });
  const last = look(task).visits.at(-1);
  assert.deepEqual([last.state, last.agents[0].verdict, last.agents[0].accepted], ["passed", "reject", true]);
});

test("a task that waits, runs or was stopped shows where it is, and the list follows it", () => {
  const { path, one, say, look } = flowProject(), list = () => history([one]);
  let task = say(start(path, { title: "First", type: "feature" }), "approve", "planner");
  assert.deepEqual(list().map(({ title, status }) => [title, status]), [["First", "waiting"]]);
  const file = join(path, ".toscanini/runtime/tasks", task.id, "task.json"), hour = 3_600_000, before = (ms) => new Date(Date.now() - ms).toISOString();
  task.started = before(3 * hour); task.results.planner.at = before(2 * hour); save(path, task); utimesSync(file, new Date(), new Date(Date.now() + 5000));
  cancel(path, task, "Changed my mind"); utimesSync(file, new Date(), new Date(Date.now() + 9000));
  assert.equal(list()[0].status, "cancelled");
  const stopped = look(task);
  assert.deepEqual([stopped.reason, stopped.visits[0].state, Math.round(stopped.visits[0].worked / hour), Math.round(stopped.visits[0].waited / hour)], ["Changed my mind", "cancelled", 1, 2], "the night it waited is not work");
  let next = start(path, { title: "Second", type: "fix" });
  next.started = new Date(Date.now() + 1000).toISOString(); next.running = { x: { agent: "planner", at: Date.now() } }; save(path, next);
  assert.deepEqual(list().map(({ title }) => title), ["Second", "First"]);
  assert.deepEqual(look(next).visits[0].agents.map(({ id, verdict }) => [id, verdict]), [["planner", "working"], ["designer", ""]]);
});

test("a step that still waits for its files does not show who stayed out of the one before", () => {
  const { path, one, say, look } = flowProject();
  let task = say(start(path, { title: "Files", type: "feature" }), "approve", "planner");
  // As the engine leaves it when it needs the files: the next step has nobody yet, and `out` is still of the last one.
  Object.assign(task, { status: "open", question: null, at: 1, joined: null, needs: "files" }); save(path, task);
  assert.equal(task.out.length, 1);
  assert.deepEqual(look(task).visits.at(-1).out, []);
  assert.equal(history([one]).length, 1);
});

test("a record that came with a repository cannot break the page or lead out of the project", { skip: process.platform === "win32" }, () => {
  const { path, one, say } = flowProject(), tasks = join(path, ".toscanini/runtime/tasks");
  const good = say(start(path, { title: "Good", type: "feature" }), "approve", "planner"), text = readFileSync(join(tasks, good.id, "task.json"), "utf8");
  const plant = (id, change) => { const task = { ...JSON.parse(text), id }; change(task); mkdirSync(join(tasks, id)); writeFileSync(join(tasks, id, "task.json"), JSON.stringify(task)); };
  plant("agent-object", (task) => { task.history = [{ step: "plan", at: task.started, results: [{ agent: { x: 1 }, verdict: "approve", text: "" }], out: [] }]; });
  plant("ghost", (task) => { task.history = [{ step: "ghost", back: "build", at: task.started, results: [], out: [] }]; });
  plant("stranger", (task) => { task.history = [{ step: "plan", at: task.started, results: [{ agent: "constructor", verdict: "approve", text: "" }], out: [] }]; });
  plant("endless", (task) => { task.answers = Array(5000).fill({ step: "plan", words: "", go: "on", at: task.started }); });
  plant("lost", (task) => { task.history = [{ step: "plan", back: "ghost", at: task.started, results: [], out: [] }]; });
  plant("rounds", (task) => { task.history = Array(1001).fill({ step: "plan", at: task.started, results: [], out: [] }); });
  plant("crowd", (task) => { task.history = [{ step: "plan", at: task.started, results: Array(2).fill({ agent: "planner", verdict: "approve", text: "", at: task.started }), out: [] }]; });
  plant("status", (task) => { task.status = "weird"; });
  plant("started", (task) => { task.started = { a: 1 }; });
  plant("large", (task) => { task.title = "x".repeat(21_000_000); });
  const outside = project({ "task.json": JSON.stringify({ ...JSON.parse(text), id: "linked" }) });
  symlinkSync(outside, join(tasks, "linked"));
  for (const _ of [1, 2]) assert.deepEqual(history([one]).map(({ id }) => id), [good.id]);
  for (const id of ["agent-object", "ghost", "stranger", "endless", "lost", "rounds", "crowd", "status", "started", "large", "linked"]) assert.throws(() => pastTask(one, id, [one]), id);
});
