import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync, lstatSync, openSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import Database from "libsql";
import { joining, whyOut } from "../scripts/flow/join.mjs";
import { inside, write } from "../scripts/flow/common.mjs";
import { flowDigest, projectConfig } from "../scripts/flow/project.mjs";
import { openStore } from "../scripts/studio/store.mjs";

const cli = resolve("scripts/toscanini.mjs");
const read = (...path) => readFileSync(join(...path), "utf8");
const noTerminal = process.platform === "win32" ? "needs a Unix terminal" : spawnSync("python3", ["-c", "import pty"]).status !== 0 ? "needs python3" : false;

const TERMINAL = `
import os, pty, sys, time
asked, go, answer, *command = sys.argv[1:]
pid, terminal = pty.fork()
if pid == 0: os.execv(command[0], command)
said, answered = b"", False
while True:
    try: part = os.read(terminal, 4096)
    except OSError: break
    if not part: break
    said += part
    if not answered and (b"[Y/n]" in said or b"[y/N]" in said):
        open(asked, "w").close()
        while not os.path.exists(go): time.sleep(0.02)
        os.write(terminal, answer.encode() + b"\\n")
        answered = True
os.waitpid(pid, 0)
sys.stdout.write(said.decode().replace("\\r\\n", "\\n") + "<end>")
`;

function place(files = { "app.js": "one\n" }) {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "toscanini-flow-"))), root = join(top, "shop"), home = join(top, "home");
  mkdirSync(root); mkdirSync(join(home, ".codex"), { recursive: true });
  const env = { ...process.env, HOME: home, TOSCANINI_HOME: join(home, ".toscanini"), CODEX_HOME: join(home, ".codex"), CLAUDE_CONFIG_DIR: join(home, ".claude"), CLAUDE_CODE_SESSION_ID: "", CODEX_THREAD_ID: "", CLAUDE_PROJECT_DIR: "" };
  const git = (...args) => { const out = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: root, encoding: "utf8" }); assert.equal(out.status, 0, out.stderr); return out.stdout; };
  const put = (path, text) => { mkdirSync(join(root, path, ".."), { recursive: true }); writeFileSync(join(root, path), text); };
  const run = (args, { input, cwd = root } = {}) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8", input: input ?? "", env });
  const ok = (...args) => { const out = run(args); assert.equal(out.status, 0, out.stderr + out.stdout); return out.stdout; };
  const no = (...args) => { const out = run(args); assert.notEqual(out.status, 0, out.stdout); return out.stderr; };
  // A real terminal, because the questions are only asked there. `meanwhile` runs while the question waits. `piped` sends only the output elsewhere.
  const terminal = (args, answer = "", meanwhile, piped = false) => {
    const asked = join(top, "asked"), go = join(top, "go");
    for (const file of [asked, go]) rmSync(file, { force: true });
    if (!meanwhile) writeFileSync(go, "");
    const child = spawn("python3", ["-c", TERMINAL, asked, go, answer, ...(piped ? ["/bin/sh", "-c", '"$@" | cat', "sh"] : []), process.execPath, cli, ...args], { cwd: root, env, stdio: ["ignore", openSync(join(top, "said"), "w"), "inherit"] });
    const wait = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    if (meanwhile) { for (let n = 0; n < 3000 && !existsSync(asked); n += 1) wait(); meanwhile(); writeFileSync(go, ""); }
    for (let n = 0; n < 3000 && !read(top, "said").endsWith("<end>"); n += 1) wait();
    child.unref();
    const said = read(top, "said");
    assert.ok(said.endsWith("<end>"), said);
    return said.slice(0, -5);
  };
  const hook = (event, more = {}, tool = "claude") => { const out = run(["hook", tool], { input: JSON.stringify({ hook_event_name: event, session_id: "s1", cwd: root, ...more }) }); assert.equal(out.status, 0, out.stderr); return out.stdout ? JSON.parse(out.stdout) : null; };
  const edit = (path, agent) => hook("PreToolUse", { tool_name: "Edit", tool_input: { file_path: join(root, path) }, ...(agent ? { agent_type: `toscanini-${agent}` } : {}) })?.hookSpecificOutput.permissionDecisionReason ?? "";
  const says = (agent, text) => { hook("SubagentStart", { agent_type: `toscanini-${agent}`, agent_id: agent }); return hook("SubagentStop", { agent_type: `toscanini-${agent}`, agent_id: agent, last_assistant_message: text }); };
  const studio = (work) => { const store = openStore(env.TOSCANINI_HOME, JSON.parse(read("studio/data/default-flow.json"))); try { return work(store); } finally { store.close(); } };
  git("init", "-q", "-b", "main");
  for (const [path, text] of Object.entries(files)) put(path, text);
  git("add", "."); git("commit", "-qm", "first");
  return { top, root, home, env, git, put, run, terminal, ok, no, hook, edit, says, studio };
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

test("--target chooses the project, written with a space or with =", () => {
  for (const to of [(path) => ["--target", path], (path) => [`--target=${path}`]]) {
    const here = place(), other = join(here.top, "other"), flow = join(other, ".toscanini/flow.md");
    mkdirSync(other); writeFileSync(join(other, "AGENTS.md"), "# Mine\n");
    here.ok("init", "--yes"); here.ok("init", "--yes", ...to(other));
    rmSync(flow);
    assert.match(here.run(["doctor", ...to(other)]).stdout, /flow\.md is missing/);
    here.ok("update", ...to(other));
    assert.ok(existsSync(flow));
    assert.match(here.ok("remove", "--dry-run", ...to(other)), /update AGENTS\.md/, "only the other project has its own AGENTS.md to keep");
    assert.ok(existsSync(flow));
    here.ok("remove", ...to(other));
    assert.ok(!existsSync(join(other, ".toscanini/flow.json")));
    assert.match(here.no("remove", ...to(other)), /no Toscanini flow/);
    assert.match(here.no("remove", ...to(join(here.top, "nowhere"))), /no Toscanini flow/);
    assert.match(here.ok("doctor"), /Everything is in place/, "the current project keeps its flow");
  }
});

test("the last --target wins when it is given twice", () => {
  for (const to of [(path) => ["--target", path], (path) => [`--target=${path}`]]) {
    const here = place(), other = join(here.top, "other");
    mkdirSync(other);
    here.ok("init", "--yes"); here.ok("init", "--yes", ...to(other));
    here.ok("remove", ...to(here.root), ...to(other));
    assert.ok(!existsSync(join(other, ".toscanini/flow.json")));
    assert.match(here.ok("doctor"), /Everything is in place/, "the project named first keeps its flow");
  }
});

test("--target=PATH also reaches a project with the earlier version", () => {
  const here = place(), other = join(here.top, "other");
  mkdirSync(other);
  here.ok("init", "--yes"); here.ok("init", "--classic", "--yes", `--target=${other}`);
  assert.ok(existsSync(join(other, ".toscanini/manifest.json")));
  const file = join(other, ".toscanini/bin/toscanini-gate.py");
  rmSync(file);
  here.ok("update", `--target=${other}`);
  assert.ok(existsSync(file));
});

test("an empty --target is refused instead of meaning the current folder", () => {
  const here = place({ "a.md": "# A\n", "report.json": JSON.stringify({ schemaVersion: 1, project: "p", title: "t", reportId: "r", version: 1, documents: [{ id: "a", title: "A", path: "a.md" }] }) });
  const empty = [["--target="], ["--target", ""]];
  for (const target of empty) assert.match(here.no("init", "--yes", ...target), /--target requires a path/);
  assert.ok(!existsSync(join(here.root, ".toscanini")));
  here.ok("init", "--yes");
  for (const target of [...empty, ["--target"]]) for (const command of [["remove"], ["update"], ["doctor"]]) assert.match(here.no(...command, ...target), /--target requires a path/);
  for (const target of empty) for (const command of [["task", "list"], ["report", "--manifest", "report.json"]]) assert.match(here.no(...command, ...target), /--target requires a path/);
  assert.ok(!existsSync(join(here.root, ".toscanini/reports")));
  assert.match(here.ok("doctor"), /Everything is in place/);
});

test("a CLAUDE.md that imports AGENTS.md does not get the rules twice", () => {
  const here = place({ "CLAUDE.md": "@AGENTS.md\n" });
  here.ok("init", "--yes");
  assert.equal(read(here.root, "CLAUDE.md"), "@AGENTS.md\n");
});

test("a repository inside another one never uses the flow of the outer one", () => {
  const here = started(), inner = join(here.root, "inner"), tree = join(here.root, "tree"), sub = join(here.root, "sub"), deep = join(here.root, "src/deep");
  for (const folder of [inner, deep, join(inner, "src")]) mkdirSync(folder, { recursive: true });
  assert.equal(spawnSync("git", ["init", "-q", inner]).status, 0);
  here.git("worktree", "add", "-q", "--detach", tree, "HEAD~1");
  mkdirSync(join(here.root, ".git/modules"));
  here.git("-c", "protocol.file.allow=always", "clone", "-q", "--separate-git-dir", join(here.root, ".git/modules/sub"), here.root, sub);
  rmSync(join(sub, ".toscanini"), { recursive: true });
  for (const cwd of [inner, join(inner, "src"), tree, sub]) {
    for (const command of ["remove", "update"]) {
      const out = here.run([command], { cwd });
      assert.equal(out.status, 1, `${command} in ${cwd}: ${out.stdout}`);
      assert.match(out.stderr, /no Toscanini flow/);
    }
    assert.match(here.run(["doctor"], { cwd }).stdout, /not installed/);
    assert.ok(!existsSync(join(cwd, ".toscanini")), "nothing is installed there");
  }
  assert.match(here.run(["doctor"], { cwd: deep }).stdout, /Everything is in place/, "a subfolder finds its own project");
  renameSync(join(here.root, ".git"), join(here.top, "git"));
  assert.match(here.run(["doctor"], { cwd: deep }).stdout, /Everything is in place/, "also outside Git");
});

test("remove shows the folder, and in a terminal it asks first", { skip: noTerminal }, () => {
  const here = started(), flow = join(here.root, ".toscanini/flow.json");
  assert.ok(here.ok("remove", "--dry-run").includes(here.root));
  for (const answer of ["n", ""]) {
    const said = here.terminal(["remove"], answer);
    assert.match(said, /\[y\/N\]/);
    assert.ok(said.includes(here.root));
    assert.ok(existsSync(flow));
  }
  assert.doesNotMatch(here.terminal(["remove", "--dry-run"]), /\[y\/N\]/);
  assert.ok(existsSync(flow));
  here.terminal(["remove"], "y");
  assert.ok(!existsSync(flow));
  for (const [args, piped] of [[["--yes"]], [["-y"]], [[], true]]) {
    here.ok("init", "--yes");
    assert.doesNotMatch(here.terminal(["remove", ...args], "", undefined, piped), /\[y\/N\]/);
    assert.ok(!existsSync(flow));
  }
});

test("what a person writes while a question waits is never lost", { skip: noTerminal }, () => {
  const here = place({ "AGENTS.md": "# Mine\n" }), agentFile = ".claude/agents/toscanini-spec.md";
  const add = (path, text) => writeFileSync(join(here.root, path), `${read(here.root, path)}${text}\n`);
  const waits = (args, work) => {
    let after;
    assert.match(here.terminal(args, "y", () => { work(); after = all(here.root); }), /changed before your answer, so nothing was (written|removed)\. Run this again\./);
    assert.deepEqual(all(here.root), after);
  };
  waits(["init"], () => add("AGENTS.md", "One more rule."));
  here.studio((store) => assert.equal(store.projectAt(here.root), null));
  here.ok("init", "--yes");
  waits(["remove"], () => add("AGENTS.md", "Another rule."));
  waits(["remove"], () => add(agentFile, "Mine too."));
  here.terminal(["remove"], "y");
  assert.match(read(here.root, "AGENTS.md"), /^# Mine\nOne more rule\.\n+Another rule\.\n$/);
  assert.match(read(here.root, agentFile), /Mine too\./);
});

test("a path is used only when it stays inside the project", () => {
  const here = place({ "docs/a.md": "a", "..foo/b.md": "b" }), out = join(here.top, "out");
  mkdirSync(out);
  symlinkSync("docs", join(here.root, "near")); symlinkSync(out, join(here.root, "far")); symlinkSync("nowhere", join(here.root, "broken")); symlinkSync(".git", join(here.root, "data"));
  for (const path of ["docs/a.md", "docs/new/file.md", "..foo/b.md", "near/a.md", ".github/x.yml"]) assert.equal(inside(here.root, path), join(here.root, path));
  for (const path of ["../out", "docs/../../out", "docs\\..\\..\\out", join(here.root, "docs"), "", ".", null, "far", "far/x.md", "broken", "broken/x", ".git/config", ".GIT/config", "data/config"]) assert.throws(() => inside(here.root, path), /inside the project/, String(path));
  writeFileSync(join(out, "note.md"), "theirs");
  symlinkSync(join(out, "note.md"), join(here.root, `x.md.${process.pid}.tmp`));
  write(join(here.root, "x.md"), "new");
  assert.deepEqual([read(out, "note.md"), read(here.root, "x.md")], ["theirs", "new"], "writing starts from a new file");
});

/** Everything in a folder, to see that nothing changed. */
const all = (folder) => Object.fromEntries(readdirSync(folder, { recursive: true }).sort().map((path) => { const full = join(folder, path), stat = lstatSync(full); return [path, stat.isFile() ? read(full) : stat.isSymbolicLink() ? "link" : "folder"]; }));
const sha = (text) => createHash("sha256").update(text).digest("hex");
function elsewhere(here) {
  const out = join(here.top, "out");
  mkdirSync(join(out, "old"), { recursive: true });
  writeFileSync(join(out, "note.md"), "theirs"); writeFileSync(join(out, "SKILL.md"), "theirs"); writeFileSync(join(out, "old/keep.md"), "theirs");
  utimesSync(join(out, "old"), 1, 1);
  return out;
}
/** Runs each command, and nothing may change in the project or beside it. */
function refuses(here, commands, why) {
  const out = join(here.top, "out"), before = [all(here.root), all(out)];
  for (const [args, input] of commands) {
    const done = here.run(args, { input });
    assert.notEqual(done.status, 0, `${args.join(" ")}: ${done.stdout}`);
    assert.match(done.stderr, why);
    assert.doesNotMatch(done.stderr, /\n\s+at |Traceback/);
    assert.deepEqual([all(here.root), all(out)], before, args.join(" "));
  }
}
const EVERY = [["remove"], ["update"], ["update", "--force"], ["doctor"], ["init", "--yes"]].map((args) => [args]);
const START = [["task", "start", "X", "--type", "feature", "--session", "s2"]];
const SESSION = (here) => [["hook", "claude"], JSON.stringify({ hook_event_name: "SessionStart", session_id: "s3", cwd: here.root })];

test("the lock that comes with a project only names files inside it", () => {
  for (const change of [
    (lock) => { lock.files["../out/note.md"] = sha("theirs"); },
    (lock, out) => { lock.files[join(out, "note.md")] = sha("theirs"); },
    (lock) => { lock.skills["computer:gone"] = { title: "gone", dir: "../out" }; },
    (lock) => { lock.skills["computer:gone"] = { title: "gone", dir: "." }; },
    (lock) => { lock.skills["computer:gone"] = { title: "gone", dir: "private" }; },
    (lock, out, root) => { lock.skills["computer:gone"] = { title: "gone", dir: ".toscanini/skills/other" }; mkdirSync(join(root, ".toscanini/skills"), { recursive: true }); symlinkSync(out, join(root, ".toscanini/skills/other")); },
  ]) {
    const here = started(), out = elsewhere(here), lock = JSON.parse(read(here.root, ".toscanini/lock.json"));
    change(lock, out, here.root);
    here.put(".toscanini/lock.json", JSON.stringify(lock));
    refuses(here, EVERY, /\.toscanini\/lock\.json/);
  }
});

test("the flow that comes with a project passes the same checks as one saved in Studio", () => {
  for (const change of [
    (saved) => { saved.flow.steps[0].agents[0].id = "../../../out/agent"; },
    (saved) => { saved.flow.steps[0].agents[0].rules = "none"; },
    (saved) => { saved.areas = [{ dir: "/", technology: "../x" }]; },
    (saved) => { saved.types = ["../x"]; },
  ]) {
    const here = started(), saved = JSON.parse(read(here.root, ".toscanini/flow.json"));
    elsewhere(here); change(saved);
    here.put(".toscanini/flow.json", JSON.stringify(saved));
    refuses(here, [...EVERY.slice(1), START], /\.toscanini\/flow\.json cannot be used: .*Git/);
    here.ok("remove");
    assert.ok(!existsSync(join(here.root, ".claude/agents")), "it can still be taken out");
  }
});

test("a link in the project does not lead Toscanini out of it", () => {
  for (const path of [".claude", ".codex/agents", ".toscanini/skills", "AGENTS.md", ".toscanini/flow.json"]) {
    const here = place(), out = elsewhere(here), file = /\.\w+$/.test(path) && path !== ".claude";
    here.ok("init", "--yes");
    renameSync(join(here.root, path), join(out, "moved"));
    symlinkSync(join(out, "moved"), join(here.root, path));
    refuses(here, path === ".toscanini/flow.json" ? [...EVERY, START] : EVERY, /is a link to a place outside/);
    if (file) continue;
    const fresh = place();
    elsewhere(fresh); mkdirSync(join(fresh.root, path, ".."), { recursive: true }); symlinkSync("../".repeat(path.split("/").length) + "out", join(fresh.root, path));
    refuses(fresh, [[["init", "--yes"]], [["init", "--dry-run"]]], /is a link to a place outside/);
    fresh.studio((store) => assert.equal(store.projectAt(fresh.root), null));
  }
});

test("the record of the tasks stays inside the project", () => {
  for (const [path, to] of [["", "out"], ["/tasks", "out"], ["/sessions", "out"], ["/events.jsonl", "out/note.md"], ["/lessons.json", "out/note.md"]]) {
    const here = started();
    elsewhere(here);
    rmSync(join(here.root, `.toscanini/runtime${path}`), { recursive: true, force: true });
    symlinkSync(join(here.top, to), join(here.root, `.toscanini/runtime${path}`));
    refuses(here, [...(path ? [[["doctor"]]] : [...EVERY, [["remove", "--dry-run"]], [["update", "--dry-run"]]]), START, SESSION(here), [["task", "skip", "because", "--session", "s2"]]], /is a link to a place outside/);
  }
});

test("a task is used only when it is the one of its folder", () => {
  for (const change of [
    (task) => { task.id = "../../../../out/moved"; },
    (task) => { task.flow.steps[0].agents[0].id = "../../../../../out/agent"; },
    (task) => { task.base = `--output=${task.out_}`; },
  ]) {
    const here = started(), out = elsewhere(here);
    here.ok("task", "start", "X", "--type", "feature", "--session", "s1");
    const [id] = readdirSync(join(here.root, ".toscanini/runtime/tasks")), path = `.toscanini/runtime/tasks/${id}/task.json`, task = JSON.parse(read(here.root, path));
    change(Object.defineProperty(task, "out_", { value: join(out, "note.md") }));
    here.put(path, JSON.stringify(task));
    refuses(here, [[["task", "next", "--session", "s1"]], [["task", "status", "--session", "s1"]]], /task\.json cannot be used/);
  }
  for (const name of ["", "/briefs"]) {
    const here = started(), out = elsewhere(here);
    here.ok("task", "start", "X", "--type", "feature", "--session", "s1");
    const [id] = readdirSync(join(here.root, ".toscanini/runtime/tasks")), path = join(here.root, `.toscanini/runtime/tasks/${id}${name}`);
    mkdirSync(path, { recursive: true });
    renameSync(path, join(out, "moved")); symlinkSync(join(out, "moved"), path);
    refuses(here, [[["task", "next", "--session", "s1"]], [["task", "files", "app.js", "--session", "s1"]]], /is a link to a place outside/);
  }
});

test("the manifest of the earlier version only names files inside the project", () => {
  for (const change of [(here) => ({ "../out/note.md": { sha256: sha("theirs") } }), (here) => ({ [join(here.top, "out/note.md")]: { sha256: sha("theirs") } })]) {
    const here = place();
    elsewhere(here);
    here.ok("init", "--classic", "--yes");
    const manifest = JSON.parse(read(here.root, ".toscanini/manifest.json"));
    Object.assign(manifest.files, change(here));
    here.put(".toscanini/manifest.json", JSON.stringify(manifest));
    refuses(here, [[["init", "--replace", "--yes"]], [["update"]], [["doctor"]], [["adapter", "add", "terminal-ui"]]], /outside the project/);
  }
});

test("a link in a project with the earlier version does not lead Toscanini out of it", () => {
  const RETIRED = ".codex/agents/architecture-reviewer.toml", INSTALL = [[["init", "--classic", "--yes"]]];
  for (const [path, to] of [[".agents", "."], [".toscanini/gaps.md", "note.md"], [".toscanini/legacy", "."], [".toscanini/manifest.json", "note.md"], [RETIRED, "note.md"], [`.toscanini/legacy/${sha("old")}-architecture-reviewer.toml`, "note.md"]]) {
    const here = place(), out = elsewhere(here);
    if (path.includes("/legacy/")) here.put(RETIRED, "old");
    mkdirSync(join(here.root, path, ".."), { recursive: true });
    symlinkSync(join(out, to), join(here.root, path));
    refuses(here, INSTALL, /outside the project/);
  }
  const here = place(), out = elsewhere(here), manifest = join(here.root, ".toscanini/manifest.json");
  here.ok("init", "--classic", "--yes"); here.ok("adapter", "add", "terminal-ui");
  for (const name of ["events.jsonl", "state.json"]) {
    here.put(`.toscanini/runtime/${name}`, "");
    rmSync(join(here.root, ".toscanini/runtime", name)); symlinkSync(join(out, "note.md"), join(here.root, ".toscanini/runtime", name));
    refuses(here, [[["ui"]]], /outside the project/);
    rmSync(join(here.root, ".toscanini/runtime", name));
  }
  const contract = join(here.root, ".toscanini/bin/toscanini_contract.py");
  renameSync(contract, join(out, "contract.py")); symlinkSync(join(out, "contract.py"), contract);
  refuses(here, [[["verify", "--run-id", "x"]]], /outside the project/);
  renameSync(manifest, join(out, "manifest.json")); symlinkSync(join(out, "manifest.json"), manifest);
  refuses(here, [["version"], ["ui"], ["analyze"], ["verify"], ["agent", "list"], ["adapter", "list"]].map((args) => [args]), /outside the project/);
});

test("the earlier version leaves Git's own folder alone, and takes extensions and adapters only from their place", () => {
  const change = (here, work) => { const manifest = JSON.parse(read(here.root, ".toscanini/manifest.json")); work(manifest); here.put(".toscanini/manifest.json", JSON.stringify(manifest)); };
  const here = place({ "pack/toscanini-extension.json": '{"name":"pack"}', "pack/agents/config": "new" }), out = elsewhere(here);
  here.ok("init", "--classic", "--yes");
  const installed = read(here.root, ".toscanini/manifest.json");
  for (const path of [".git/HEAD", ".GIT/HEAD"]) {
    if (!existsSync(join(here.root, path))) mkdirSync(join(here.root, ".GIT")), here.put(path, read(here.root, ".git/HEAD"));
    change(here, (manifest) => { manifest.files[path] = { sha256: sha(read(here.root, path)) }; });
    refuses(here, [[["update"]], [["doctor"]]], /Git's own folder/);
    here.put(".toscanini/manifest.json", installed);
  }
  change(here, (manifest) => { manifest.configuration.adapters = [join(out, "def")]; });
  writeFileSync(join(out, "def.json"), '{"name":"theirs"}');
  assert.doesNotMatch(here.ok("analyze"), /theirs/);
  here.put(".toscanini/manifest.json", installed);
  change(here, (manifest) => { manifest.configuration.extensions = [join(here.root, "pack")]; });
  symlinkSync(join(out, "note.md"), join(here.root, "pack/agents/note.toml"));
  refuses(here, [[["update"]]], /outside the project/);
  rmSync(join(here.root, "pack/agents/note.toml"));
  rmSync(join(here.root, ".codex/agents"), { recursive: true }); symlinkSync("../.git", join(here.root, ".codex/agents"));
  refuses(here, [[["update"]]], /Git's own folder/);
});

test("links that stay inside, and a personal CLAUDE.local.md, go on working", () => {
  const here = place({ "AGENTS.md": "# Mine\n", "tools/claude/x.md": "x" });
  writeFileSync(join(here.top, "personal.md"), "personal");
  symlinkSync("../personal.md", join(here.root, "CLAUDE.local.md")); symlinkSync("AGENTS.md", join(here.root, "CLAUDE.md")); symlinkSync("tools/claude", join(here.root, ".claude"));
  here.ok("init", "--yes");
  assert.ok(existsSync(join(here.root, "tools/claude/agents/toscanini-qa.md")));
  assert.match(here.ok("doctor"), /Everything is in place/);
  here.ok("remove");
  assert.ok(!existsSync(join(here.root, "tools/claude/agents")));
  assert.equal(read(here.top, "personal.md"), "personal");
  assert.ok(lstatSync(join(here.root, "CLAUDE.local.md")).isSymbolicLink());
});

test("a flow and a lock written by an older version go on working", () => {
  const here = started(), saved = JSON.parse(read(here.root, ".toscanini/flow.json")), lock = JSON.parse(read(here.root, ".toscanini/lock.json"));
  assert.equal(flowDigest(saved), lock.digest, "the digest of a valid flow does not change");
  delete saved.flow.icon; for (const place_ of saved.flow.steps) for (const one of place_.agents) delete one.member;
  const text = `${JSON.stringify(saved, null, 2)}\n`;
  here.put(".toscanini/flow.json", text);
  lock.files[".toscanini/flow.json"] = sha(text);
  delete lock.tools; delete lock.skills;
  here.put(".toscanini/lock.json", JSON.stringify(lock));
  const memory = join(here.env.TOSCANINI_HOME, "applied.json"), applied = JSON.parse(read(memory));
  applied[here.root].project = flowDigest(saved);
  writeFileSync(memory, JSON.stringify(applied));
  here.studio((store) => { const project = store.projectAt(here.root); store.saveProject(project.id, { ...project, changes: { agents: { dev: { instructions: "Newer." } }, added: [] } }, project.rev); });
  here.ok("update");
  assert.match(read(here.root, ".claude/agents/toscanini-dev.md"), /Newer\./);
  here.put(".toscanini/lock.json", JSON.stringify({ schemaVersion: 1 }));
  here.ok("remove", "--dry-run");
});

test("a valid flow.json edited by hand is accepted by update", () => {
  const here = started(), saved = JSON.parse(read(here.root, ".toscanini/flow.json"));
  saved.flow.about = "Mine"; delete saved.flow.icon;
  here.put(".toscanini/flow.json", `${JSON.stringify(saved, null, 2)}\n`);
  assert.doesNotMatch(here.ok("update"), /changed by hand/);
  assert.match(here.ok("update"), /up to date/);
  assert.match(here.ok("doctor"), /Everything is in place/);
  assert.equal(JSON.parse(read(here.root, ".toscanini/flow.json")).flow.about, "Mine");
});

test("init changes Studio only after the yes", { skip: noTerminal }, () => {
  const here = place(), projects = () => here.studio((store) => JSON.stringify(store.projects().items));
  here.studio((store) => { store.createFlow({ ...small(), name: "One" }); store.createFlow({ ...small(), name: "Two" }); });
  assert.match(here.terminal(["init", "--flow", "One"], "n"), /Nothing was written/);
  assert.equal(projects(), "[]");
  assert.equal(here.git("status", "--porcelain"), "");
  here.ok("init", "--flow", "One", "--yes");
  here.studio((store) => { const project = store.projectAt(here.root); store.saveProject(project.id, { ...project, changes: { agents: { dev: { instructions: "Only here." } }, added: [] } }, project.rev); });
  here.ok("update");
  const before = projects(), files = all(here.root);
  assert.match(here.terminal(["init", "--flow", "Two"], "n"), /Nothing was written/);
  assert.equal(projects(), before);
  // The same flow again keeps what the project changed in it, and says so in the preview.
  assert.doesNotMatch(here.ok("init", "--flow", "One", "--dry-run"), /update/);
  here.put(".claude/settings.json", "{ broken");
  assert.match(here.no("init", "--flow", "Two", "--yes"), /not valid JSON/);
  assert.equal(projects(), before, "a failure before the yes changes nothing");
  here.put(".claude/settings.json", files[".claude/settings.json"]);
  here.ok("init", "--flow", "Two", "--yes");
  here.studio((store) => { const project = store.projectAt(here.root); assert.equal(project.base.name, "Two"); assert.deepEqual(project.changes.agents, {}); });
  assert.match(here.ok("update"), /up to date/);
  // The project changes, and then leaves Studio, while the question waits.
  const written = all(here.root);
  assert.match(here.terminal(["init", "--flow", "One"], "y", () => here.studio((store) => { const project = store.projectAt(here.root); store.saveProject(project.id, { ...project, changes: { agents: { dev: { instructions: "Later." } }, added: [] } }, project.rev); })), /Run this again/);
  here.ok("update");
  assert.match(here.terminal(["init"], "y", () => here.studio((store) => store.removeProject(store.projectAt(here.root).id))), /Run this again/);
  assert.deepEqual(Object.keys(all(here.root)), Object.keys(written));
  // The files cannot be written after the yes.
  const other = place();
  other.studio((store) => store.createFlow(small()));
  assert.match(other.terminal(["init", "--flow", "Small"], "y", () => other.put(".toscanini/runtime", "")), /toscanini: /);
  other.studio((store) => assert.equal(store.projectAt(other.root), null));
});

test("init stops when the flow changes in Studio before the yes", { skip: noTerminal }, () => {
  const here = place();
  const id = here.studio((store) => store.createFlow(small()).id);
  const said = here.terminal(["init", "--flow", "Small"], "y", () => here.studio((store) => { const flow = store.flows().items.find((item) => item.id === id); store.saveFlow(id, { ...flow, about: "Newer" }, flow.rev); }));
  assert.match(said, /changed before your answer/);
  assert.equal(here.git("status", "--porcelain"), "");
  here.studio((store) => assert.equal(store.projectAt(here.root), null));
});

test("init refuses a flow made for another project before writing anything", () => {
  const here = place(), other = join(here.top, "other");
  mkdirSync(other);
  here.ok("init", "--yes", "--target", other);
  here.studio((store) => store.createFlow({ ...small(), name: "Theirs" }, store.projectAt(other).id));
  assert.match(here.no("init", "--flow", "Theirs", "--yes"), /belongs to another project/);
  assert.equal(here.git("status", "--porcelain"), "");
  here.studio((store) => assert.equal(store.projectAt(here.root), null));
});

test("the files shown before the question are the ones written, with what a teammate brings", { skip: noTerminal }, () => {
  const here = place();
  here.studio((store) => {
    const { id } = store.createMember({ name: "Clerk", skill: null, instructions: "Be the clerk.", rules: [{ level: "block", text: "No guesses." }] });
    const flow = small();
    flow.steps[0].agents[0].member = id;
    store.createFlow(flow);
  });
  const listed = (text) => text.split(/\r?\n/).filter((line) => /^ {2}(create|update|remove) /.test(line));
  const shown = listed(here.ok("init", "--flow", "Small", "--dry-run"));
  assert.deepEqual(listed(here.terminal(["init", "--flow", "Small"], "y")), shown);
  assert.match(read(here.root, ".claude/agents/toscanini-clerk.md"), /Be the clerk\.[\s\S]*No guesses\./);
  assert.match(here.ok("init", "--flow", "Small", "--dry-run"), /Codex\n\n\nNothing was written/, "nothing is left to write");
  assert.match(here.ok("update"), /up to date/);
});

test("the earlier Toscanini is replaced only when asked, and files changed by hand stay", () => {
  const here = place();
  here.ok("init", "--classic", "--yes");
  here.put(".toscanini/bin/toscanini-gate.py", "mine");
  assert.match(here.no("init", "--yes"), /earlier Toscanini/);
  assert.doesNotMatch(here.ok("init", "--replace", "--dry-run"), /remove +\.toscanini\/\.gitignore/, "the flow uses it too");
  assert.match(here.ok("init", "--replace", "--yes"), /kept\s+\.toscanini\/bin\/toscanini-gate\.py/);
  assert.equal(read(here.root, ".toscanini/bin/toscanini-gate.py"), "mine");
  assert.ok(!existsSync(join(here.root, ".codex/agents/qa.toml")) && !existsSync(join(here.root, ".toscanini/manifest.json")));
  assert.ok(!read(here.root, "AGENTS.md").includes("<!-- toscanini:start -->"));
  assert.match(here.ok("doctor"), /Everything is in place/);
});

test("init --replace writes what it showed, also when files or a skill change before the yes", { skip: noTerminal }, () => {
  const here = place(), skill = join(here.home, ".claude/skills/mine/SKILL.md"), text = (body) => `---\nname: mine\ndescription: d\n---\n${body}`;
  mkdirSync(join(skill, ".."), { recursive: true }); writeFileSync(skill, text("shown"));
  here.ok("init", "--classic", "--yes");
  here.studio((store) => { const flow = small(); flow.steps[0].agents[0].skill = { id: "computer:mine", source: "computer", title: "mine" }; store.createFlow(flow); });
  const replace = ["init", "--replace", "--flow", "Small"], tool = ".codex/agents/qa.toml";
  let after;
  assert.match(here.terminal(replace, "y", () => { here.put(tool, "mine"); after = all(here.root); }), /Run this again/);
  assert.deepEqual(all(here.root), after);
  here.terminal(replace, "y", () => writeFileSync(skill, text("newer")));
  assert.match(read(here.root, ".toscanini/skills/mine/SKILL.md"), /shown/);
  assert.equal(read(here.root, tool), "mine");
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

test("upgrade uses npm unless another place was given, remembers it, and says where from", { skip: process.platform === "win32" }, () => {
  const here = place(), bin = join(here.top, "bin"), log = join(here.top, "npm.log"), settings = join(here.env.TOSCANINI_HOME, "install.json");
  const asked = () => { const lines = read(log).trim().split("\n"); writeFileSync(log, ""); return lines; };
  mkdirSync(bin);
  writeFileSync(join(bin, "npm"), `#!/bin/sh\nif [ "$1" = root ]; then echo "${here.top}"; else echo "$*" >> "${log}"; exit \${NPM_FAILS:-0}; fi\n`, { mode: 0o755 });
  here.env.PATH = `${bin}:${here.env.PATH}`;
  const npm = "install --global --prefer-online maestro-toscanini@latest", next = "install --global --allow-git=root github:andremellow/toscanini#next";
  assert.doesNotMatch(here.ok("upgrade"), /To use npm instead/);
  here.ok("upgrade");
  assert.deepEqual(asked(), [npm, npm]);
  assert.match(here.ok("upgrade", "--from", "github#next"), /from github#next.*--from npm/);
  assert.match(here.ok("upgrade"), /from github#next.*--from npm/);
  assert.deepEqual(asked(), [next, next]);
  assert.match(here.no("upgrade", "--from", "gone.tgz"), /not there anymore.*--from npm/);
  here.env.NPM_FAILS = "1";
  const before = read(settings);
  assert.match(here.no("upgrade", "--from", "npm"), /still there/);
  assert.equal(read(settings), before, "a failure does not change the place");
  delete here.env.NPM_FAILS;
  here.ok("upgrade", "--from", "npm");
  here.ok("upgrade");
  assert.deepEqual(asked(), [npm, npm, npm]);
  here.put("a copy.tgz", "");
  here.ok("upgrade", "--from", "a copy.tgz");
  here.ok("upgrade");
  assert.deepEqual(asked(), Array(2).fill(`install --global ${join(here.root, "a copy.tgz")}`));
});

test("installing by hand counts more than the place chosen before it", { skip: process.platform === "win32" }, () => {
  const here = place(), bin = join(here.top, "bin"), log = join(here.top, "npm.log"), settings = join(here.env.TOSCANINI_HOME, "install.json");
  mkdirSync(bin); mkdirSync(here.env.TOSCANINI_HOME);
  writeFileSync(join(bin, "npm"), `#!/bin/sh\n[ "$1" = root ] && echo "${here.top}" || echo "$*" >> "${log}"\n`, { mode: 0o755 });
  here.env.PATH = `${bin}:${here.env.PATH}`;
  writeFileSync(settings, '{ "source": "github#next" }');
  utimesSync(settings, 1, 1);
  assert.match(here.ok("upgrade"), /installed again after github#next was chosen.*--from "github#next"\n.*from npm/);
  assert.doesNotMatch(here.ok("upgrade"), /github/, "said once");
  assert.doesNotMatch(read(log), /github/);
  utimesSync(settings, 1, 1);
  const again = here.ok("upgrade");
  assert.match(again, /from npm/);
  assert.doesNotMatch(again, /installed again/, "npm was already the place");
  writeFileSync(settings, '{ "source": "github#next" }');
  utimesSync(settings, 1, 1);
  assert.doesNotMatch(here.ok("upgrade", "--from", "github"), /installed again/, "the new place was just given");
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
