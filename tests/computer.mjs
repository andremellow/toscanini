// A computer with its own Toscanini, for the tests that use the product as a person does.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after } from "node:test";
import { pathToFileURL } from "node:url";
import { projectConfig } from "../scripts/flow/project.mjs";
import { createStudio } from "../scripts/studio.mjs";
import { createHub, memoryDrive } from "../scripts/studio/hub.mjs";
import { openStore, readyFlows } from "../scripts/studio/store.mjs";

// The tests may run on a machine that has a key of its own.
delete process.env.TOSCANINI_HISTORY_KEY; delete process.env.TOSCANINI_PROJECT;
export const cli = resolve("scripts/toscanini.mjs"), offline = pathToFileURL(resolve("tests/offline.mjs")).href;
export const agent = (id, more = {}) => ({ id, name: id, color: "#000000", face: "plain", about: "", skill: null, skills: {}, when: {}, edits: false, onReject: "ask", instructions: `Do ${id}.`, rules: [], ...more });
export const flowOf = (name, instructions = "Do dev.") => ({ schemaVersion: 1, name, about: "", origin: "", steps: [{ id: "build", name: "Build", kind: "build", mode: "together", agents: [agent("dev", { edits: true, instructions })] }, { id: "review", name: "Review", kind: "review", mode: "together", agents: [agent("rev")] }], bench: [] });
export const read = (...path) => readFileSync(join(...path), "utf8");
export const UNSEEN = "Note: Toscanini's hooks do not see this conversation, so nothing here can prove that an agent ran, and the report will say so. Tell the person.\nTo have proof, open the conversation in the project's folder; in Codex, trust the project and then /hooks.\n\n";
export const closing = [];
after(() => closing.forEach((close) => close()));

/** A computer with its own Toscanini, and nothing in it. */
export function computer() {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "toscanini-arrive-"))), home = join(top, "home", ".toscanini");
  const env = { ...process.env, HOME: join(top, "home"), TOSCANINI_HOME: home, CODEX_HOME: join(top, "home", ".codex"), CLAUDE_CONFIG_DIR: join(top, "home", ".claude"), CLAUDE_CODE_SESSION_ID: "", CODEX_THREAD_ID: "", CLAUDE_PROJECT_DIR: "" };
  mkdirSync(join(top, "home"));
  const git = (cwd, ...args) => { const out = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8" }); assert.equal(out.status, 0, out.stderr); return out.stdout; };
  const run = (cwd, args, input = "") => spawnSync(process.execPath, ["--import", offline, cli, ...args], { cwd, encoding: "utf8", input, env });
  const ok = (cwd, ...args) => { const out = run(cwd, args); assert.equal(out.status, 0, out.stderr + out.stdout); return out.stdout; };
  /** The same while a server of the test answers, which waits for nobody. */
  const later = (cwd, ...args) => new Promise((done, fail) => { let out = ""; const child = spawn(process.execPath, ["--import", offline, cli, ...args], { cwd, env, stdio: ["ignore", "pipe", "pipe"] }); for (const from of [child.stdout, child.stderr]) from.on("data", (text) => { out += text; }); child.on("close", (code) => (code ? fail(new Error(out)) : done(out))); });
  const studio = (work) => { const store = openStore(home); try { return work(store); } finally { store.close(); } };
  /** Puts a flow in a repository and commits it, as another developer would. */
  const put = (root, flow, more = {}) => { mkdirSync(join(root, ".toscanini"), { recursive: true }); writeFileSync(join(root, ".toscanini/flow.json"), `${JSON.stringify(projectConfig({ flow, areas: [], ...more }), null, 2)}\n`); git(root, "add", "."); git(root, "commit", "-qm", flow.name, "--allow-empty"); };
  const repository = (name = "shop", flow = flowOf("Theirs"), more) => {
    const root = join(top, name); mkdirSync(root, { recursive: true }); git(root, "init", "-q", "-b", "main");
    writeFileSync(join(root, "app.js"), "one\n"); writeFileSync(join(root, ".gitignore"), "**/.toscanini/runtime/\n");
    if (flow) put(root, flow, more); else { git(root, "add", "."); git(root, "commit", "-qm", "first"); }
    return root;
  };
  let count = 0;
  /** What a task says when it starts, without the note that no hook sees these conversations, which is always there. Any other note stays. */
  const task = (root) => { const said = ok(root, "task", "start", "X", "--type", "feature", "--session", `s${count += 1}`); assert.ok(said.includes(UNSEEN), said); return said.replace(UNSEEN, ""); };
  const talk = (root) => { const out = run(root, ["hook", "claude"], JSON.stringify({ hook_event_name: "SessionStart", session_id: `t${count += 1}`, cwd: root, source: "startup" })); assert.equal(out.status, 0, out.stderr); return JSON.parse(out.stdout).hookSpecificOutput.additionalContext; };
  /** Each flow with a mark when it is only for one project, and each project with the name of its flow. */
  const shows = () => studio((store) => { const flows = store.flows().items; return { flows: flows.filter(({ id }) => !Object.hasOwn(readyFlows(), id)).map(({ name, project }) => `${name}${project ? "*" : ""}`).sort(), projects: store.projects().items.map((project) => `${project.name}: ${flows.find(({ id }) => id === project.flow)?.name}`).sort() }; });
  const project = (root) => studio((store) => store.projectAt(root));
  const changed = (root) => git(root, "status", "--porcelain");
  /** The person writes something in the flow that a project uses, in Studio. */
  const edit = (name, instructions) => studio((store) => { const flow = store.flows().items.find((item) => item.name === name); flow.steps[0].agents[0].instructions = instructions; store.saveFlow(flow.id, flow, flow.rev); });
  /** What "Use it here" sends: what the page shows, unless the test says something else. */
  const uses = async (call, root, more) => { const { id, rev } = project(root), { repository } = (await call("GET", "/api/activity")).body[id]; return call("PUT", `/api/repository/${id}`, { rev, ...repository, ...more }); };
  return { top, home, env, git, run, ok, later, uses, studio, put, repository, task, talk, shows, project, changed, edit };
}
/** An account on the web, for a computer. `web` is what a page there shows, and `asked` how many times somebody came. */
export async function account(here, { broken = false } = {}) {
  const hub = createHub(memoryDrive()), exchange = (since, changes) => hub.exchange("user_1", since, changes, {}), web = openStore(mkdtempSync(join(here.top, "web-")), undefined, { passing: true });
  let asked = 0;
  const server = createServer(async (request, response) => {
    asked += 1;
    let text = ""; for await (const part of request) text += part;
    const answer = !broken && request.url === "/api/sync" ? await exchange(JSON.parse(text).since, JSON.parse(text).changes) : null;
    response.writeHead(answer ? 200 : 503, { "Content-Type": "application/json" }); response.end(JSON.stringify(answer ?? { error: "not now" }));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  closing.push(() => { server.closeAllConnections(); server.close(); web.close(); });
  mkdirSync(here.home, { recursive: true });
  writeFileSync(join(here.home, "account.json"), JSON.stringify({ url: `http://127.0.0.1:${server.address().port}`, secret: "x", account: "user_1", email: "me@example.com" }));
  const meet = () => web.sync({ passing: true, connect: () => ({ account: "user_1", exchange }) }).now();
  return { web, meet, asked: () => asked, shows: async () => { await meet(); const flows = web.flows().items; return { flows: flows.filter(({ id }) => !Object.hasOwn(readyFlows(), id)).map(({ name, project }) => `${name}${project ? "*" : ""}`).sort(), projects: web.projects().items.map((project) => `${project.name}: ${flows.find(({ id }) => id === project.flow)?.name}`) }; } };
}
/** Studio, open on a computer. */
export async function opened(here, options = {}) {
  const server = createStudio({ home: here.home, userHome: here.top, every: 600_000, ...options });
  closing.push(() => server.close());
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  // A connection of its own: one kept open is closed by the server after five seconds, which the commands between two calls can take.
  return async (method, path, body) => { const answer = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { Connection: "close", ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: answer.status, body: await answer.json() }; };
}
export const until = async (look) => { for (let n = 0; n < 400; n += 1) { if (await look()) return; await new Promise((done) => setTimeout(done, 20)); } assert.fail("it never came"); };
export const using = (here, root) => read(root, ".claude/agents/toscanini-dev.md");
/** A project of Studio, with its files in the repository. */
export function known(flow = flowOf("Mine")) {
  const here = computer(), root = here.repository("shop", null);
  here.studio((store) => store.createFlow(flow));
  here.ok(root, "init", "--flow", flow.name, "--yes");
  here.git(root, "add", "."); here.git(root, "commit", "-qm", "toscanini");
  return { ...here, root };
}
