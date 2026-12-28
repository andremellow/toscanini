import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import Database from "libsql";
import { joining, whyOut } from "../scripts/flow/join.mjs";
import { projectConfig } from "../scripts/flow/project.mjs";
import { openStore } from "../scripts/studio/store.mjs";

const cli = resolve("scripts/toscanini.mjs");
const read = (...path) => readFileSync(join(...path), "utf8");

function place(files = { "app.js": "one\n" }) {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "toscanini-flow-"))), root = join(top, "shop"), home = join(top, "home");
  mkdirSync(root); mkdirSync(join(home, ".codex"), { recursive: true });
  const env = { ...process.env, HOME: home, TOSCANINI_HOME: join(home, ".toscanini"), CODEX_HOME: join(home, ".codex"), CLAUDE_CONFIG_DIR: join(home, ".claude"), CLAUDE_CODE_SESSION_ID: "", CODEX_THREAD_ID: "", CLAUDE_PROJECT_DIR: "" };
  const git = (...args) => { const out = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: root, encoding: "utf8" }); assert.equal(out.status, 0, out.stderr); return out.stdout; };
  const put = (path, text) => { mkdirSync(join(root, path, ".."), { recursive: true }); writeFileSync(join(root, path), text); };
  const run = (args, { input, cwd = root } = {}) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8", input: input ?? "", env });
  const ok = (...args) => { const out = run(args); assert.equal(out.status, 0, out.stderr + out.stdout); return out.stdout; };
  const no = (...args) => { const out = run(args); assert.notEqual(out.status, 0, out.stdout); return out.stderr; };
  const hook = (event, more = {}, tool = "claude") => { const out = run(["hook", tool], { input: JSON.stringify({ hook_event_name: event, session_id: "s1", cwd: root, ...more }) }); assert.equal(out.status, 0, out.stderr); return out.stdout ? JSON.parse(out.stdout) : null; };
  const edit = (path, agent) => hook("PreToolUse", { tool_name: "Edit", tool_input: { file_path: join(root, path) }, ...(agent ? { agent_type: `toscanini-${agent}` } : {}) })?.hookSpecificOutput.permissionDecisionReason ?? "";
  const says = (agent, text) => { hook("SubagentStart", { agent_type: `toscanini-${agent}`, agent_id: agent }); return hook("SubagentStop", { agent_type: `toscanini-${agent}`, agent_id: agent, last_assistant_message: text }); };
  const studio = (work) => { const store = openStore(env.TOSCANINI_HOME, JSON.parse(read("studio/data/default-flow.json"))); try { return work(store); } finally { store.close(); } };
  git("init", "-q", "-b", "main");
  for (const [path, text] of Object.entries(files)) put(path, text);
  git("add", "."); git("commit", "-qm", "first");
  return { top, root, home, env, git, put, run, ok, no, hook, edit, says, studio };
}
const agent = (id, more = {}) => ({ id, name: id, color: "#000000", face: "plain", about: "", skill: null, skills: {}, when: {}, edits: false, onReject: "ask", instructions: `Do ${id}.`, rules: [], ...more });
const step = (id, agents, mode = "together") => ({ id, name: id, kind: "custom", mode, agents });
const small = (steps = [step("spec", [agent("clerk")]), step("build", [agent("dev", { edits: true })]), step("review", [agent("rev", { onReject: "step:build" }), agent("hunter", { onReject: "step:build" })])]) => ({ schemaVersion: 1, name: "Small", about: "", origin: "", steps, bench: [] });
function started(flow = small(), files) {
  const here = place(files);
  here.studio((store) => store.createFlow(flow));
  here.ok("init", "--flow", "Small", "--yes");
  here.git("add", "."); here.git("commit", "-qm", "toscanini");
  here.hook("SessionStart", { source: "startup" });
  return here;
}

test("init writes the flow as text for both agents and keeps what the person had", () => {
  const here = place({ "app.js": "1", "AGENTS.md": "# Mine\n", "CLAUDE.md": "Own rules.\n", ".claude/settings.json": '{\n    "model": "x",\n    "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "mine.sh" }] }] }\n}\n' });
  assert.match(here.ok("init", "--dry-run"), /Nothing was written/);
  assert.equal(here.git("status", "--porcelain"), "");
  here.ok("init", "--yes");
  assert.match(read(here.root, "AGENTS.md"), /^# Mine\n\n<!-- toscanini:flow:start -->/);
  assert.match(read(here.root, "CLAUDE.md"), /^Own rules\.\n\n<!-- toscanini:flow:start -->/);
  const settings = JSON.parse(read(here.root, ".claude/settings.json"));
  assert.equal(settings.model, "x");
  assert.equal(settings.hooks.Stop.length, 2);
  assert.match(read(here.root, ".codex/agents/toscanini-qa.toml"), /^name = "toscanini_qa"\n/);
  assert.match(read(here.root, ".claude/agents/toscanini-qa.md"), /\.toscanini\/skills\/toscanini-verification\/SKILL\.md/);
  assert.ok(existsSync(join(here.root, ".toscanini/skills/toscanini-verification/SKILL.md")));
  assert.match(here.ok("doctor"), /Everything is in place/);
  here.git("add", "."); here.ok("init", "--yes");
  assert.equal(here.git("diff", "--name-only"), "", "a second init changes nothing");
  here.studio((store) => assert.equal(store.projectAt(here.root).name, "shop"));
  here.ok("remove");
  assert.equal(read(here.root, "AGENTS.md"), "# Mine\n");
  assert.equal(read(here.root, "CLAUDE.md"), "Own rules.\n");
  assert.deepEqual(JSON.parse(read(here.root, ".claude/settings.json")), { model: "x", hooks: { Stop: [{ hooks: [{ type: "command", command: "mine.sh" }] }] } });
  assert.ok(!existsSync(join(here.root, ".claude/agents")) && !existsSync(join(here.root, ".codex")));
});

test("a CLAUDE.md that imports AGENTS.md does not get the rules twice", () => {
  const here = place({ "CLAUDE.md": "@AGENTS.md\n" });
  here.ok("init", "--yes");
  assert.equal(read(here.root, "CLAUDE.md"), "@AGENTS.md\n");
});

test("the earlier Toscanini is replaced only when asked, and files changed by hand stay", () => {
  const here = place();
  here.ok("init", "--classic", "--yes");
  here.put(".toscanini/bin/toscanini-gate.py", "mine");
  assert.match(here.no("init", "--yes"), /earlier Toscanini/);
  assert.match(here.ok("init", "--replace", "--yes"), /kept\s+\.toscanini\/bin\/toscanini-gate\.py/);
  assert.equal(read(here.root, ".toscanini/bin/toscanini-gate.py"), "mine");
  assert.ok(!existsSync(join(here.root, ".codex/agents/qa.toml")) && !existsSync(join(here.root, ".toscanini/manifest.json")));
  assert.ok(!read(here.root, "AGENTS.md").includes("<!-- toscanini:start -->"));
  assert.match(here.ok("doctor"), /Everything is in place/);
});

test("a flow changed in Studio reaches the next task, and one changed in the repository stays", () => {
  const here = started();
  const change = (text) => here.studio((store) => { const project = store.projectAt(here.root); store.saveProject(project.id, { ...project, changes: { ...project.changes, agents: { dev: { instructions: text } } } }, project.rev); });
  change("New words.");
  const said = here.ok("task", "start", "First", "--type", "feature", "--session", "s1");
  assert.match(said, /updated from Toscanini Studio/);
  change("Between conversations.");
  assert.match(here.hook("SessionStart", { source: "startup", session_id: "s9" }).hookSpecificOutput.additionalContext, /updated from Toscanini Studio/);
  assert.match(read(here.root, ".claude/agents/toscanini-dev.md"), /Between conversations\./);
  // Another developer's version arrives through Git.
  const theirs = JSON.parse(read(here.root, ".toscanini/flow.json"));
  theirs.flow.steps[1].agents[0].instructions = "Theirs.";
  here.put(".toscanini/flow.json", `${JSON.stringify(theirs, null, 2)}\n`);
  assert.match(here.ok("update", "--from", "project", "--force"), /update/);
  assert.equal(here.hook("SessionStart", { source: "startup", session_id: "s8" }).hookSpecificOutput.additionalContext.includes("updated from"), false, "the choice holds");
  here.ok("update");
  assert.doesNotMatch(here.ok("task", "start", "Second", "--type", "feature", "--session", "s7"), /updated from Toscanini Studio/);
  assert.match(read(here.root, ".claude/agents/toscanini-dev.md"), /Theirs\./);
  change("Newer in Studio.");
  assert.match(here.hook("SessionStart", { source: "startup", session_id: "s6" }).hookSpecificOutput.additionalContext, /updated from Toscanini Studio/);
  assert.match(read(here.root, ".claude/agents/toscanini-dev.md"), /Newer in Studio\./);
  change("Mine again.");
  here.put(".toscanini/flow.json", `${JSON.stringify({ ...theirs, areas: [{ dir: "/", technology: "go" }] }, null, 2)}\n`);
  assert.match(here.no("update"), /cannot tell which one is newer/);
  assert.match(here.ok("update", "--from", "studio", "--force"), /update/);
  assert.match(read(here.root, ".codex/agents/toscanini-dev.toml"), /Mine again\./);
});

test("an agent file changed by hand is kept until --force", () => {
  const here = started();
  here.put(".claude/agents/toscanini-dev.md", "by hand");
  assert.match(here.ok("update"), /kept\s+\.claude\/agents\/toscanini-dev\.md/);
  assert.equal(read(here.root, ".claude/agents/toscanini-dev.md"), "by hand");
  assert.match(here.run(["doctor"]).stdout, /changed by hand/);
  here.ok("update", "--force");
  assert.match(here.ok("doctor"), /Everything is in place/);
});

test("the steps run in order, edits are refused outside their step, and verdicts come from the subagents", () => {
  const here = started();
  assert.match(here.edit("app.js"), /no open task/);
  assert.equal(here.edit("notes.md"), "");
  assert.match(here.ok("task", "start", "Add a thing", "--type", "feature", "--session", "s1"), /Step 1 of 3: spec[\s\S]*toscanini-clerk/);
  assert.match(here.edit("app.js", "clerk"), /nobody changes product code/);
  assert.equal(here.edit("tests/app.test.js", "clerk"), "");
  assert.match(here.no("task", "done", "clerk", "approve", "fine", "--session", "s1"), /reads the verdict .* by itself/);
  assert.match(here.says("clerk", "Looks good").reason, /VERDICT/);
  assert.match(here.ok("task", "next", "--session", "s1"), /toscanini-clerk/, "no verdict, no next step");
  here.says("clerk", "All clear.\n\nVERDICT: APPROVE");
  assert.match(here.ok("task", "next", "--session", "s1"), /Step 2 of 3: build[\s\S]*toscanini-dev/);
  assert.match(here.edit("app.js"), /only toscanini-dev changes code/);
  assert.match(here.edit(".toscanini/runtime/tasks/x/task.json", "dev"), /record of the task/);
  assert.equal(here.edit("app.js", "dev"), "");
  assert.match(here.hook("Stop").reason, /is not finished/);
  here.put("app.js", "two\n");
  here.says("dev", "Done.\nVERDICT: APPROVE");
  assert.match(here.ok("task", "next", "--session", "s1"), /Step 3 of 3: review[\s\S]*toscanini-rev[\s\S]*toscanini-hunter/);
  here.says("rev", "Fine.\n**VERDICT: APPROVE**");
  here.says("hunter", "Leaks at app.js:1.\nVERDICT: REJECT");
  const back = here.ok("task", "next", "--session", "s1");
  assert.match(back, /Step 2 of 3: build[\s\S]*must be fixed/);
  const id = back.match(/tasks\/([^/]+)\/briefs/)[1];
  assert.match(read(here.root, `.toscanini/runtime/tasks/${id}/briefs/dev.md`), /Leaks at app\.js:1[\s\S]*- app\.js/);
  here.put("app.js", "three\n");
  here.says("dev", "Fixed.\nVERDICT: APPROVE");
  here.ok("task", "next", "--session", "s1");
  assert.ok(!read(here.root, `.toscanini/runtime/tasks/${id}/briefs/rev.md`).includes("Leaks"), "a reviewer does not read what the other one said");
  here.says("rev", "VERDICT: APPROVE"); here.says("hunter", "VERDICT: APPROVE");
  here.put("app.js", "four\n");
  const end = here.ok("task", "next", "--session", "s1");
  assert.match(end, /The task is finished/);
  assert.match(end, /Changed after the last step that edits code.*app\.js/);
  assert.ok(!end.includes("declared"));
  assert.equal(here.hook("Stop"), null);
  assert.match(here.edit("app.js"), /last one is finished/);
  assert.equal(here.git("status", "--porcelain").includes("runtime"), false);
});

test("a rejection that needs the person stops the task until their words are recorded", () => {
  const here = started();
  here.ok("task", "start", "Unclear", "--type", "bug-fix", "--session", "s1");
  here.says("clerk", "Which currency?\nVERDICT: REJECT");
  assert.match(here.ok("task", "next", "--session", "s1"), /Which currency\?[\s\S]*Ask the person/);
  assert.equal(here.hook("Stop"), null);
  assert.match(here.edit("app.js", "dev"), /waiting for the person/);
  assert.match(here.no("task", "answer", "Euro", "--again", "--session", "s1"), /has not answered yet/);
  here.hook("UserPromptSubmit", { prompt: "Euro" });
  assert.match(here.no("task", "answer", "Euro", "--session", "s1"), /Choose one/);
  here.ok("task", "answer", "Euro", "--again", "--session", "s1");
  here.says("clerk", "VERDICT: APPROVE");
  assert.match(here.ok("task", "next", "--session", "s1"), /Step 2/);
});

test("a step can wait for the person's approval, which only a message from them gives", () => {
  const flow = small();
  flow.steps[0].approval = true;
  flow.steps.splice(1, 0, { ...step("look", []), approval: true });
  const here = started(flow);
  assert.match(read(here.root, ".toscanini/flow.md"), /Then the task stops until the person approves/);
  here.ok("task", "start", "Plan it", "--type", "feature", "--session", "s1");
  here.hook("UserPromptSubmit", { prompt: "ok ok" });
  here.says("clerk", "Plan A.\nVERDICT: APPROVE");
  assert.match(here.ok("task", "next", "--session", "s1"), /Plan A\.[\s\S]*ask if they approve/);
  assert.match(here.edit("app.js", "dev"), /waiting for the person/);
  assert.match(here.no("task", "answer", "yes", "--go-on", "--session", "s1"), /has not answered yet/, "an earlier ok does not count");
  here.hook("UserPromptSubmit", { prompt: "<task-notification>done</task-notification>" });
  assert.match(here.no("task", "answer", "yes", "--go-on", "--session", "s1"), /has not answered yet/);
  here.hook("UserPromptSubmit", { prompt: "Prefer plan B" });
  assert.match(here.ok("task", "answer", "B", "--again", "--session", "s1"), /toscanini-clerk/);
  here.says("clerk", "Plan B.\nVERDICT: APPROVE");
  assert.match(here.ok("task", "next", "--session", "s1"), /Plan B\.[\s\S]*ask if they approve/);
  here.hook("PostToolUse", { tool_name: "AskUserQuestion", tool_response: { answers: { "Approve the plan?": "Yes, go" } } });
  assert.match(here.ok("task", "answer", "yes", "--go-on", "--session", "s1"), /Step 2 of 4: look[\s\S]*no agents/);
  here.hook("UserPromptSubmit", { prompt: "Looks right" });
  assert.match(here.ok("task", "answer", "yes", "--go-on", "--session", "s1"), /Step 3 of 4: build/);
  assert.match(here.ok("task", "status", "--session", "s1"), /Prefer plan B[\s\S]*Approved spec: Approve the plan\? Yes, go[\s\S]*Approved look: Looks right/);
});

test("three rejections in a step go to the person", () => {
  const here = started();
  here.ok("task", "start", "Loop", "--type", "feature", "--session", "s1");
  here.says("clerk", "VERDICT: APPROVE");
  let said = "";
  for (let round = 0; round < 3; round += 1) {
    here.ok("task", "next", "--session", "s1"); here.says("dev", "VERDICT: APPROVE");
    here.ok("task", "next", "--session", "s1"); here.says("rev", "VERDICT: APPROVE"); here.says("hunter", "Still bad.\nVERDICT: REJECT");
    said = here.ok("task", "next", "--session", "s1");
  }
  assert.match(said, /rejected 3 times/);
  here.hook("UserPromptSubmit", { prompt: "Ship it" });
  assert.match(here.ok("task", "answer", "Ship it", "--go-on", "--session", "s1"), /finished[\s\S]*the person accepted it[\s\S]*Ship it/);
});

test("who joins follows the type of work, the planned files and then the real ones", () => {
  const screens = { when: { globs: ["**/*.tsx"] } };
  const here = started(small([step("plan", [agent("designer", screens), agent("architect", { when: { skips: ["small-fix"] }, rules: [{ level: "block", text: "x" }] })]), step("build", [agent("dev", { edits: true })]), step("review", [agent("look", { ...screens, onReject: "warn" })])]));
  assert.match(here.ok("task", "start", "Tiny", "--type", "small-fix", "--session", "s1"), /toscanini task files/);
  const next = here.ok("task", "files", "api.js", "--session", "s1");
  assert.match(next, /Step 2 of 3: build/);
  assert.match(next, /leaves out architect|Step 2/);
  here.put("page.tsx", "x");
  here.says("dev", "VERDICT: APPROVE");
  assert.match(here.ok("task", "next", "--session", "s1"), /toscanini-look/);
  here.says("look", "Ugly.\nVERDICT: REJECT");
  assert.match(here.ok("task", "next", "--session", "s1"), /finished[\s\S]*Rejected but not blocking[\s\S]*Ugly[\s\S]*designer stayed out of plan/);
});

test("without hooks the verdicts are declared, and the report says so", () => {
  const here = place();
  here.studio((store) => store.createFlow(small()));
  here.ok("init", "--flow", "Small", "--yes");
  here.ok("task", "start", "Quiet", "--type", "feature");
  assert.match(here.ok("task", "next"), /toscanini task done clerk/);
  for (const id of ["clerk", "dev", "rev", "hunter"]) { here.ok("task", "done", id, "approve", "ok"); here.ok("task", "status"); if (id !== "rev") here.ok("task", "status"); if (["clerk", "dev"].includes(id)) here.ok("task", "next"); }
  assert.match(here.ok("task", "next"), /4 of 4 verdicts were declared/);
});

test("the person can ask to work without the flow, only in that conversation", () => {
  const here = started();
  here.ok("task", "skip", "quick look", "--session", "s1");
  assert.equal(here.edit("app.js"), "");
  assert.ok(here.hook("PreToolUse", { session_id: "s2", tool_name: "Edit", tool_input: { file_path: join(here.root, "app.js") } }));
});

test("Codex patches are checked by step, because Codex does not name the subagent", () => {
  const here = started();
  here.hook("SessionStart", { source: "startup" }, "codex");
  const patch = (path) => here.hook("PreToolUse", { tool_name: "apply_patch", tool_input: { command: `*** Begin Patch\n*** Update File: ${path}\n@@\n*** End Patch` } }, "codex");
  assert.ok(patch("app.js"));
  here.ok("task", "start", "X", "--type", "feature", "--session", "s1");
  assert.ok(patch("app.js"));
  assert.match(here.ok("task", "next", "--session", "s1"), /toscanini_clerk/);
  assert.equal(patch("tests/a.js"), null);
  here.says("clerk", "VERDICT: APPROVE"); here.ok("task", "next", "--session", "s1");
  assert.equal(patch("app.js"), null);
});

test("two agents that finish together both count", async () => {
  const here = started(small([step("review", ["a", "b", "c", "d"].map((id) => agent(id)))]));
  here.ok("task", "start", "Many", "--type", "feature", "--session", "s1");
  const { spawn } = await import("node:child_process");
  await Promise.all(["a", "b", "c", "d"].map((id) => new Promise((done) => {
    const child = spawn(process.execPath, [cli, "hook", "claude"], { cwd: here.root, env: here.env });
    child.on("close", done);
    child.stdin.end(JSON.stringify({ hook_event_name: "SubagentStop", session_id: "s1", cwd: here.root, agent_type: `toscanini-${id}`, agent_id: id, last_assistant_message: "VERDICT: APPROVE" }));
  })));
  assert.match(here.ok("task", "next", "--session", "s1"), /finished/);
});

test("what a person of the team learned reaches the brief, and only this computer", () => {
  const here = place();
  here.studio((store) => {
    const { id } = store.createMember({ name: "Clerk", color: "#000000", face: "plain", about: "", skill: null, skills: {}, instructions: "Be the clerk.", rules: [] });
    const flow = small();
    flow.steps[0].agents[0].member = id;
    store.createFlow(flow);
    store.addLesson({ member: id, text: "Prices are in cents.", project: "" });
  });
  here.ok("init", "--flow", "Small", "--yes");
  assert.match(read(here.root, ".claude/agents/toscanini-clerk.md"), /Be the clerk\./);
  const said = here.ok("task", "start", "X", "--type", "feature");
  const id = said.match(/tasks\/([^/]+)\/briefs/)[1];
  assert.match(read(here.root, `.toscanini/runtime/tasks/${id}/briefs/clerk.md`), /What you have learned\n\n- Prices are in cents\./);
  here.git("add", ".");
  assert.ok(!here.git("diff", "--cached").includes("Prices are in cents"));
});

test("a project cloned on another computer keeps its flow and enters that Studio", () => {
  const flow = small();
  flow.steps[0].agents[0].member = "someone-elsewhere";
  for (const [value, own] of [[flow, true], [JSON.parse(read("studio/data/default-flow.json")), false]]) {
    const here = started();
    here.put(".toscanini/flow.json", `${JSON.stringify(projectConfig({ flow: value, areas: [{ dir: "/", technology: "go" }], types: ["bug-fix"] }), null, 2)}\n`);
    here.ok("update", "--from", "project", "--force");
    const text = read(here.root, ".toscanini/flow.json");
    rmSync(here.env.TOSCANINI_HOME, { recursive: true });
    here.ok("init", "--dry-run");
    here.studio((store) => assert.equal(store.projectAt(here.root), null));
    here.ok("init", "--yes");
    assert.equal(read(here.root, ".toscanini/flow.json"), text);
    const change = here.studio((store) => {
      const project = store.projectAt(here.root), used = store.flows().items.find((item) => item.id === project.flow);
      assert.deepEqual([project.types, project.areas, used.name, used.project], [["bug-fix"], [{ dir: "/", technology: "go" }], value.name, own ? project.id : ""]);
      return () => here.studio((again) => again.saveProject(project.id, { ...project, areas: [] }, project.rev));
    });
    here.ok("init", "--yes"); here.ok("update");
    assert.equal(read(here.root, ".toscanini/flow.json"), text);
    change();
    here.ok("update");
    assert.deepEqual(JSON.parse(read(here.root, ".toscanini/flow.json")).areas, []);
  }
});

test("a worktree follows the project of its main checkout", () => {
  const here = started(), tree = join(here.top, "tree");
  here.git("worktree", "add", "-q", tree);
  const out = here.run(["update"], { cwd: tree });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /up to date/);
});

test("the screen and the project agree about who joins", { skip: Number(process.versions.node.split(".")[0]) < 23 && !process.features.typescript }, async () => {
  const model = await import("../studio/src/model.ts");
  const flows = [JSON.parse(read("studio/data/default-flow.json")), ...JSON.parse(read("studio/data/community-flows.json")).map((item) => item.flow ?? item)];
  for (const flow of flows) for (const place_ of flow.steps) for (const type of [null, "small-fix"]) for (const technologies of [null, ["swift"], ["laravel", "react"]]) for (const files of [null, ["a/b.tsx"], ["database/migrations/x.sql", "readme.md"]]) {
    const task = { type, technologies, files };
    assert.deepEqual(joining(place_, task).map((item) => item.id), model.joining(place_, task).map((item) => item.id));
    for (const item of place_.agents) if (!joining(place_, task).includes(item)) assert.ok(whyOut(flow, place_, item, task));
  }
});

test("upgrade uses GitHub unless another place was given, and remembers it", { skip: process.platform === "win32" }, () => {
  const here = place(), bin = join(here.top, "bin"), log = join(here.top, "npm.log");
  mkdirSync(bin);
  writeFileSync(join(bin, "npm"), `#!/bin/sh\n[ "$1" = root ] && echo "${here.top}" || echo "$4" >> "${log}"\n`, { mode: 0o755 });
  here.env.PATH = `${bin}:${here.env.PATH}`;
  here.ok("upgrade");
  here.ok("upgrade", "--from", "github#next");
  here.ok("upgrade");
  assert.match(here.no("upgrade", "--from", "gone.tgz"), /not there anymore/);
  assert.deepEqual(read(log).trim().split("\n"), ["github:andremellow/toscanini", "github:andremellow/toscanini#next", "github:andremellow/toscanini#next"]);
});

test("an installation from GitHub needs no build", () => {
  const { scripts } = JSON.parse(read("package.json"));
  // With any of these, npm builds in a temporary folder and leaves a global installation pointing at it.
  for (const name of ["prepare", "prepack", "build", "preinstall", "install", "postinstall"]) assert.equal(scripts[name], undefined, name);
  const page = read("studio/dist/index.html");
  for (const [, file] of page.matchAll(/(?:src|href)="\.?\/?(assets\/[^"]+)"/g)) assert.ok(existsSync(join("studio/dist", file)), file);
  assert.equal(spawnSync("git", ["check-ignore", "-q", "studio/dist/index.html"]).status, 1);
});

test("a clone on another computer connects to the project that came from the first, and is never put in twice by itself", () => {
  const here = place(), other = here.studio((store) => { const made = store.useProject({ path: mkdtempSync(join(here.top, "first-")), name: "shop" }); return made.id; });
  // What a sync leaves on the second computer: the project, without a folder.
  const db = new Database(join(here.env.TOSCANINI_HOME, "toscanini.db")); db.exec("DELETE FROM records WHERE kind = 'folder'"); db.close();
  assert.match(here.no("init", "--yes"), /--project "shop"[\s\S]*--project new/);
  here.studio((store) => assert.equal(store.projects().items.length, 1));
  assert.match(here.no("init", "--yes", "--project", "nothing"), /There is: shop/);
  assert.match(here.ok("init", "--dry-run", "--project", "shop"), /would be connected/);
  here.ok("init", "--yes", "--project", "Shop"); here.ok("init", "--yes");
  assert.match(here.no("init", "--yes", "--project", "other"), /already the project "shop"/);
  here.studio((store) => assert.deepEqual([store.projects().items.length, store.projectAt(here.root).id], [1, other]));
  const apart = place(); apart.studio((store) => store.useProject({ path: mkdtempSync(join(apart.top, "first-")), name: "shop" }));
  const again = new Database(join(apart.env.TOSCANINI_HOME, "toscanini.db")); again.exec("DELETE FROM records WHERE kind = 'folder'"); again.close();
  apart.ok("init", "--yes", "--project", "new"); apart.ok("doctor");
  apart.studio((store) => assert.equal(store.projects().items.length, 2));
});
