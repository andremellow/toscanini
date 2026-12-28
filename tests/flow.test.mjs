import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync, lstatSync, openSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import Database from "libsql";
import { pathToFileURL } from "node:url";
import { digest } from "../scripts/flow/common.mjs";
import { joining, whyOut } from "../scripts/flow/join.mjs";
import { inside, write } from "../scripts/flow/common.mjs";
import { apply, flowDigest, plan, projectConfig, readFlow, readLock } from "../scripts/flow/project.mjs";
import { agentText } from "../scripts/flow/render.mjs";
import { collectSkills } from "../scripts/flow/skills.mjs";
import { REST, skillKey, withSkills } from "../scripts/studio/changes.mjs";
import { openStore } from "../scripts/studio/store.mjs";

const cli = resolve("scripts/toscanini.mjs"), offline = pathToFileURL(resolve("tests/offline.mjs")).href;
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
  const run = (args, { input, cwd = root } = {}) => spawnSync(process.execPath, ["--import", offline, cli, ...args], { cwd, encoding: "utf8", input: input ?? "", env });
  const ok = (...args) => { const out = run(args); assert.equal(out.status, 0, out.stderr + out.stdout); return out.stdout; };
  const no = (...args) => { const out = run(args); assert.notEqual(out.status, 0, out.stdout); return out.stderr; };
  // A real terminal, because the questions are only asked there. `meanwhile` runs while the question waits. `piped` sends only the output elsewhere.
  const terminal = (args, answer = "", meanwhile, piped = false) => {
    const asked = join(top, "asked"), go = join(top, "go");
    for (const file of [asked, go]) rmSync(file, { force: true });
    if (!meanwhile) writeFileSync(go, "");
    const child = spawn("python3", ["-c", TERMINAL, asked, go, answer, ...(piped ? ["/bin/sh", "-c", '"$@" | cat', "sh"] : []), process.execPath, "--import", offline, cli, ...args], { cwd: root, env, stdio: ["ignore", openSync(join(top, "said"), "w"), "inherit"] });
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

test("an agent reads all of its skills, and the same teammate works in two steps with its own words", () => {
  const skill = (name) => ({ id: `toscanini:${name}`, title: name, source: "toscanini" });
  const here = place({ "package.json": "{}" });
  let id;
  here.studio((store) => {
    ({ id } = store.createMember({ name: "Principal", color: "#000000", face: "plain", about: "", skill: skill("toscanini-architecture"), skills: {}, more: [skill("toscanini-verification"), { ...skill("toscanini-design-review"), for: "swift" }], instructions: "Be strict.", rules: [] }));
    store.createFlow(small([step("build", [agent("writer", { member: id, instructions: "Write.", edits: true })]), step("review", [agent("judge", { member: id, instructions: "Judge." })])]));
  });
  here.ok("init", "--flow", "Small", "--yes");
  const [writer, judge] = ["writer", "judge"].map((name) => read(here.root, `.claude/agents/toscanini-${name}.md`));
  for (const text of [writer, judge]) {
    assert.match(text, /read your skills completely and follow all of them:\n\n- `\.toscanini\/skills\/toscanini-architecture\/SKILL\.md`\n- `\.toscanini\/skills\/toscanini-verification\/SKILL\.md`\n/);
    assert.doesNotMatch(text, /design-review/, "the project has no Swift");
  }
  assert.match(writer, /Be strict\.\n\nWrite\./);
  assert.match(judge, /Be strict\.\n\nJudge\./);
  assert.ok(existsSync(join(here.root, ".toscanini/skills/toscanini-verification/SKILL.md")));
  assert.equal(existsSync(join(here.root, ".toscanini/skills/toscanini-design-review")), false, "nobody here would read it");
  assert.equal(JSON.parse(read(here.root, ".toscanini/flow.json")).flow.steps[0].agents[0].more.length, 2);
});

test("a skill that could not be copied is said again, until it can", () => {
  const here = place(), skill = { id: "github:nobody/nothing/x", title: "Gone", source: "github", repo: "nobody/nothing", path: "x", sha: "a".repeat(40) };
  here.studio((store) => store.createFlow(small([step("build", [agent("dev", { more: [skill] })])])));
  assert.match(here.ok("init", "--flow", "Small", "--yes"), /"Gone" was not copied/);
  assert.doesNotMatch(read(here.root, ".claude/agents/toscanini-dev.md"), /read your skill/);
  const again = here.ok("update");
  assert.match(again, /"Gone" was not copied/);
  assert.doesNotMatch(again, /up to date/);
});

/** GitHub for the tests: `down` is the answer to everything, and `asked` has each address. */
function gitHub(paths) {
  const web = { asked: [], down: 0 };
  web.fetcher = async (url) => {
    web.asked.push(url);
    if (web.down === "off") throw new TypeError("fetch failed");
    if (web.down) return new Response("", { status: web.down });
    if (url.endsWith("/commits/HEAD")) return Response.json({ sha: "b".repeat(40) });
    return url.startsWith("https://api.") ? Response.json({ tree: paths.map((path) => ({ type: "blob", mode: "100644", size: 5, path })) }) : new Response(`Text of ${url.split("/").slice(6).join("/")}`);
  };
  web.lists = () => web.asked.filter((url) => url.startsWith("https://api.")).length;
  return web;
}
const onGitHub = (path, sha = "a".repeat(40)) => ({ id: `catalog:a/b/${path}`, title: path, source: "catalog", repo: "a/b", path, ...(sha ? { sha } : {}) });
/** Puts a flow where one agent has these skills in a folder, the way init and update do. */
async function put(root, skills, web, { areas = [], force = false, agents } = {}) {
  const [skill = null, ...more] = skills, config = projectConfig({ flow: small([step("build", agents ?? [agent("dev", { skill, more })])]), areas });
  const next = await plan(root, config, { tools: ["claude"], projects: [], fetcher: web.fetcher, force });
  apply(root, next);
  return { ...next, text: read(root, `.claude/agents/toscanini-${agents?.[0].id ?? "dev"}.md`) };
}
const apart = (work) => async () => { const before = process.env.TOSCANINI_HOME; process.env.TOSCANINI_HOME = mkdtempSync(join(tmpdir(), "home-")); try { await work(mkdtempSync(join(tmpdir(), "copy-"))); } finally { if (before === undefined) delete process.env.TOSCANINI_HOME; else process.env.TOSCANINI_HOME = before; } };

test("skills of one repository share one look at it, also when it fails", apart(async (root) => {
  const names = ["one", "two", "three"], web = gitHub(names.map((name) => `${name}/SKILL.md`));
  for (const down of ["off", 403]) {
    Object.assign(web, { down, asked: [] });
    const { problems, text } = await put(root, names.map((name) => onGitHub(name)), web);
    assert.equal(problems.length, 3);
    assert.ok(problems.every((problem) => /toscanini update/.test(problem)));
    assert.equal(web.asked.length, 1, `${down}: the others do not ask, or wait, again`);
    assert.doesNotMatch(text, /read your skill/);
  }
  Object.assign(web, { down: 0, asked: [] });
  const { problems, text } = await put(root, names.map((name) => onGitHub(name)), web);
  assert.deepEqual([problems, web.lists()], [[], 1]);
  for (const name of names) assert.match(text, new RegExp(`skills/${name}/SKILL\\.md`));
  const latest = mkdtempSync(join(tmpdir(), "copy-"));
  web.asked = [];
  await put(latest, names.map((name) => onGitHub(name, "")), web);
  assert.equal(web.lists(), 2, "without a fixed version: which one is the latest, and its files");
}));

test("two skills with the same folder name both stay whole, and a folder nobody uses goes away", apart(async (root) => {
  const web = gitHub(["x/review/SKILL.md", "y/review/SKILL.md", "y/review/more.md"]), [x, y] = ["x/review", "y/review"].map((path) => onGitHub(path));
  const copy = (...path) => read(root, ".toscanini/skills", ...path);
  await put(root, [x, y], web);
  assert.match(copy("review", "SKILL.md"), /x\/review/);
  assert.match(copy("review-2", "SKILL.md"), /y\/review/);
  Object.assign(web, { down: "off", asked: [] });
  // Someone clones the project: all is there, so nothing is asked, in any order.
  assert.deepEqual((await put(root, [y, x], web)).problems, []);
  assert.match(copy("review", "SKILL.md"), /y\/review/);
  assert.match(copy("review-2", "SKILL.md"), /x\/review/);
  assert.equal(existsSync(join(root, ".toscanini/skills/review-2/more.md")), false);
  await put(root, [y], web);
  assert.equal(existsSync(join(root, ".toscanini/skills/review-2")), false);
  assert.ok(existsSync(join(root, ".toscanini/skills/review/more.md")));
  await put(root, [], web);
  assert.equal(existsSync(join(root, ".toscanini/skills")), false);
  assert.deepEqual(web.asked, []);
}));

test("a project that took away the additional skills of a shared flow keeps it that way", () => {
  const skill = (name) => ({ id: `toscanini:${name}`, title: name, source: "toscanini" }), here = place(), path = ".toscanini/skills/toscanini-verification";
  here.studio((store) => store.createFlow(small([step("build", [agent("dev", { skill: skill("toscanini-architecture"), more: [skill("toscanini-verification")] })])])));
  here.ok("init", "--flow", "Small", "--yes");
  assert.ok(existsSync(join(here.root, path)));
  here.studio((store) => { const [project] = store.projects().items; store.saveProject(project.id, { ...project, changes: { agents: { dev: { more: [] } }, added: [] } }, project.rev); });
  for (const again of [1, 2]) {
    here.ok("update");
    assert.equal(existsSync(join(here.root, path)), false, `update ${again}`);
    assert.doesNotMatch(read(here.root, ".claude/agents/toscanini-dev.md"), /verification/);
    assert.equal("more" in JSON.parse(read(here.root, ".toscanini/flow.json")).flow.steps[0].agents[0], false);
  }
  here.ok("init", "--yes");
  assert.equal(existsSync(join(here.root, path)), false);
});

test("a flow.json broken by hand says what is wrong", () => {
  const here = started(), path = ".toscanini/flow.json", good = read(here.root, path), saved = JSON.parse(good);
  for (const [more, says] of [["x", /flow\.json[^\n]*more skills must be a list/], [[{ id: "toscanini:x", title: "X", source: "toscanini", for: "Bad one" }], /flow\.json[^\n]*technology must use/]]) {
    saved.flow.steps[0].agents[0].more = more;
    here.put(path, JSON.stringify(saved));
    assert.match(here.no("update", "--from", "project"), says);
  }
  here.put(path, good);
  assert.match(here.ok("doctor"), /Everything is in place/);
});

const using = (...technologies) => technologies.map((technology) => ({ dir: "/", technology }));
const changed = (root, name, text = "Mine.\n") => writeFileSync(join(root, ".toscanini/skills", name), text);

/** GitHub with one skill, "ui", whose files have their version in them. */
function versions(names = ["ui/SKILL.md", "ui/more.md", "ui/other.md"]) {
  const web = gitHub(names), before = web.fetcher;
  web.fetcher = async (url) => { const answer = await before(url); return url.startsWith("https://raw.") && answer.ok ? new Response(`${url.split("/").at(-1)} ${url.split("/")[5][0]}`) : answer; };
  return web;
}
const at = (letter, path = "ui") => onGitHub(path, letter.repeat(40));
const reader = (id, skill) => agent(id, { skill });
const folderOf = (root, id) => read(root, `.claude/agents/toscanini-${id}.md`).match(/skills\/([^/]+)\/SKILL\.md/)?.[1];
const within = (root, name) => Object.fromEntries(readdirSync(join(root, ".toscanini/skills", name)).sort().map((file) => [file, read(root, ".toscanini/skills", name, file)]));
const whole = (letter, more = {}) => ({ "SKILL.md": `SKILL.md ${letter}`, "more.md": `more.md ${letter}`, "other.md": `other.md ${letter}`, ...more });
const update = (root, web, agents, more) => put(root, [], web, { agents, ...more });
/** What is on disk is what lock.json says, except for these files. */
const honest = (root, ...except) => { for (const [path, hash] of Object.entries(readLock(root).files)) if (!except.includes(path.split("skills/")[1])) assert.equal(digest(readFileSync(join(root, path))), hash, path); };

test("a skill copy changed by hand is said each time and never taken for Toscanini's own", apart(async (root) => {
  const web = versions(), path = ".toscanini/skills/ui/SKILL.md";
  await update(root, web, [reader("one", at("a"))]);
  const first = read(root, ".toscanini/lock.json");
  changed(root, "ui/SKILL.md");
  web.asked = [];
  for (const again of [1, 2, 3]) {
    assert.deepEqual((await update(root, web, [reader("one", at("a"))])).conflicts, [path], `update ${again}`);
    assert.equal(read(root, ".toscanini/lock.json"), first);
    assert.equal(folderOf(root, "one"), "ui");
  }
  assert.deepEqual(web.asked, []);
}));

test("with one file changed by hand the whole folder stays at its version, until the change is taken back", apart(async (root) => {
  for (const [file, last] of [["more.md", "a"], ["more.md", "b"], ["SKILL.md", "b"]]) {
    const web = versions();
    await update(root, web, [reader("one", at("a"))], { force: true });
    changed(root, `ui/${file}`);
    web.asked = [];
    for (const letter of ["b", "a", "b", "b", last]) {
      assert.deepEqual((await update(root, web, [reader("one", at(letter))])).conflicts, [`.toscanini/skills/ui/${file}`]);
      assert.deepEqual([within(root, "ui"), folderOf(root, "one"), readLock(root).skills[at("a").id].sha], [whole("a", { [file]: "Mine.\n" }), "ui", "a".repeat(40)]);
      honest(root, `ui/${file}`);
    }
    assert.deepEqual(web.asked, [], "nothing is downloaded for it");
    changed(root, `ui/${file}`, `${file} a`);
    assert.deepEqual((await update(root, web, [reader("one", at(last))])).conflicts, []);
    assert.deepEqual([within(root, "ui"), "serves" in readLock(root).skills[at("a").id]], [whole(last), false]);
    honest(root);
  }
}));

test("a changed copy waits whole while its technology is away, also without a connection", apart(async (root) => {
  const web = versions(), go = (technology) => update(root, web, [agent("one", { more: [{ ...at("a"), for: "react" }] })], { areas: using(technology) });
  await go("react");
  const first = read(root, ".toscanini/lock.json"), mine = whole("a", { "SKILL.md": "Mine.\n" });
  changed(root, "ui/SKILL.md");
  for (const down of [0, "off"]) {
    Object.assign(web, { down, asked: [] });
    for (const technology of ["laravel", "laravel", "react", "react"]) {
      const { conflicts, problems } = await go(technology);
      assert.deepEqual([conflicts, problems, within(root, "ui")], [[".toscanini/skills/ui/SKILL.md"], [], mine]);
      assert.deepEqual([readdirSync(join(root, ".toscanini/skills")), folderOf(root, "one")], [["ui"], technology === "react" ? "ui" : undefined]);
    }
    assert.deepEqual([web.asked, read(root, ".toscanini/lock.json")], [[], first]);
  }
  await go("laravel");
  await update(root, web, [agent("one")], { force: true });
  assert.deepEqual([existsSync(join(root, ".toscanini/skills")), readLock(root).skills], [false, {}], "with --force nothing unused stays");
}));

test("an agent that moves to a new version keeps the person's text while others come and go", apart(async (root) => {
  const web = versions(), mine = whole("a", { "SKILL.md": "Mine.\n" }), one = reader("one", at("b"));
  await update(root, web, [reader("one", at("a"))]);
  changed(root, "ui/SKILL.md");
  const others = [[], [reader("two", at("c"))], [], [reader("two", at("a"))], [reader("two", at("c")), reader("three", at("a"))], []];
  for (const more of others) for (const agents of [[one, ...more], [...more, one]]) {
    await update(root, web, agents);
    assert.deepEqual([folderOf(root, "one"), within(root, "ui")], ["ui", mine]);
    for (const { id, skill } of more) assert.deepEqual(within(root, folderOf(root, id)), whole(skill.sha[0]), `${id} has a clean folder`);
    assert.equal(readdirSync(join(root, ".toscanini/skills")).length, more.length + 1);
    honest(root, "ui/SKILL.md");
  }
  changed(root, "ui/SKILL.md", "SKILL.md a");
  await update(root, web, [one]);
  assert.deepEqual([within(root, "ui"), readdirSync(join(root, ".toscanini/skills"))], [whole("b"), ["ui"]]);
}));

test("the agent on the version that was changed keeps it when another one moves", apart(async (root) => {
  const web = versions(), last = reader("last", at("a"));
  await update(root, web, [reader("first", at("a")), last]);
  changed(root, "ui/SKILL.md");
  for (const letter of ["b", "b", "c"]) {
    await update(root, web, [reader("first", at(letter)), last]);
    assert.deepEqual([folderOf(root, "last"), within(root, "ui")["SKILL.md"], within(root, folderOf(root, "first"))], ["ui", "Mine.\n", whole(letter)]);
  }
  // The one with a clean folder of its own does not take the changed one when that is free.
  await update(root, web, [reader("first", at("c"))]);
  assert.deepEqual(within(root, folderOf(root, "first")), whole("c"));
}));

test("a skill from a repository, with its version in its id, keeps the changed copy too", apart(async (root) => {
  const web = versions(), from = (letter) => ({ ...at(letter), source: "github", id: `github:a/b/ui@${letter.repeat(12)}` });
  await update(root, web, [reader("one", from("a"))]);
  changed(root, "ui/SKILL.md");
  for (const letter of ["b", "b", "a", "b"]) {
    await update(root, web, [reader("one", from(letter))]);
    assert.deepEqual([folderOf(root, "one"), within(root, "ui"), Object.keys(readLock(root).skills)], ["ui", whole("a", { "SKILL.md": "Mine.\n" }), [from("a").id]]);
  }
}));

test("a changed folder without SKILL.md serves nobody and stays, and a missing file comes back with the change taken back", apart(async (root) => {
  const web = versions(), one = [reader("one", at("a"))], gone = (file) => rmSync(join(root, ".toscanini/skills/ui", file));
  await update(root, web, one);
  changed(root, "ui/more.md"); gone("SKILL.md");
  for (const again of [1, 2]) {
    await update(root, web, one);
    assert.deepEqual([folderOf(root, "one"), within(root, "ui-2"), within(root, "ui")], ["ui-2", whole("a"), { "more.md": "Mine.\n", "other.md": "other.md a" }], `update ${again}`);
  }
  await update(root, web, one, { force: true });
  assert.deepEqual([within(root, "ui"), readdirSync(join(root, ".toscanini/skills"))], [whole("a"), ["ui"]]);
  changed(root, "ui/more.md"); gone("other.md");
  await update(root, web, one);
  changed(root, "ui/more.md", "more.md a");
  await update(root, web, one);
  assert.deepEqual(within(root, "ui"), whole("a"));
  // Without any change by hand, a folder with a file missing is never taken for whole.
  gone("other.md");
  web.down = "off";
  for (const again of [1, 2]) assert.match((await update(root, web, one)).problems[0], /stays at the version/, `update ${again}`);
  web.down = 0;
  await update(root, web, one);
  assert.deepEqual(within(root, "ui"), whole("a"));
}));

test("a folder in lock.json outside the skills is refused", apart(async (root) => {
  const web = versions(), path = join(root, ".toscanini/lock.json"), one = [reader("one", at("a"))];
  mkdirSync(join(root, "src")); writeFileSync(join(root, "src/SKILL.md"), "Not a skill.");
  for (const dir of ["src", "../out", ".toscanini/skills/..", ".toscanini/skills/../../src", ".toscanini/skills/a/b", ".toscanini/skills", ".toscanini/skills/", null, undefined]) {
    await update(root, web, one, { force: true });
    const lock = readLock(root);
    lock.skills[at("a").id].dir = dir;
    writeFileSync(path, JSON.stringify(lock));
    await assert.rejects(update(root, web, one), /is not a folder of a skill in the project/, String(dir));
    assert.deepEqual([within(root, "ui"), read(root, "src/SKILL.md")], [whole("a"), "Not a skill."], String(dir));
    writeFileSync(path, JSON.stringify({ ...lock, skills: { ...lock.skills, [at("a").id]: { ...lock.skills[at("a").id], dir: ".toscanini/skills/ui" } } }));
  }
}));

test("a file the person put beside a skill is theirs", apart(async (root) => {
  const web = gitHub(["ui/SKILL.md"]);
  await put(root, [onGitHub("ui")], web);
  changed(root, "ui/notes.md");
  await put(root, [onGitHub("ui")], web, { areas: using("go") });
  assert.equal(".toscanini/skills/ui/notes.md" in readLock(root).files, false);
  await put(root, [], web);
  assert.equal(read(root, ".toscanini/skills/ui/notes.md"), "Mine.\n");
}));

test("--force brings the original back, and without a connection the folder stays whole", apart(async (root) => {
  for (const [file, letter] of [["SKILL.md", "a"], ["more.md", "a"], ["SKILL.md", "b"]]) {
    const web = versions(), one = [reader("one", at(letter))], mine = whole("a", { [file]: "Mine.\n" });
    await update(root, web, [reader("one", at("a"))], { force: true });
    changed(root, `ui/${file}`); changed(root, "ui/notes.md");
    web.down = "off";
    for (const again of [1, 2]) {
      const { problems, conflicts } = await update(root, web, one, { force: true });
      assert.match(problems[0], /stays at the version already in the project/);
      assert.deepEqual([conflicts, within(root, "ui"), folderOf(root, "one"), readLock(root).skills[at("a").id].sha], [[`.toscanini/skills/ui/${file}`], { ...mine, "notes.md": "Mine.\n" }, "ui", "a".repeat(40)], `update ${again}`);
    }
    web.down = 0;
    assert.deepEqual((await update(root, web, one, { force: true })).conflicts, []);
    assert.deepEqual(within(root, "ui"), { ...whole(letter), "notes.md": "Mine.\n" }, "a file the person added stays");
    honest(root);
  }
}));

test("a skill never gets the text a person wrote for another one with the same folder name", apart(async (root) => {
  const web = gitHub(["x/review/SKILL.md", "y/review/SKILL.md", "z/review/SKILL.md"]), [x, y, z] = ["x", "y", "z"].map((name) => onGitHub(`${name}/review`));
  const folder = (skill) => readLock(root).skills[skill.id].dir;
  await put(root, [x, y], web);
  changed(root, "review/SKILL.md", "Mine for x.\n");
  for (const order of [[y, x], [x, y], [y, x]]) {
    assert.deepEqual((await put(root, order, web)).conflicts, [".toscanini/skills/review/SKILL.md"]);
    assert.equal(read(root, folder(x), "SKILL.md"), "Mine for x.\n");
    assert.match(read(root, folder(y), "SKILL.md"), /y\/review/);
  }
  for (const list of [[y], [z, y], [z]]) {
    assert.deepEqual((await put(root, list, web)).conflicts, [".toscanini/skills/review/SKILL.md"]);
    for (const skill of list) assert.match(read(root, folder(skill), "SKILL.md"), new RegExp(skill.path));
    assert.equal(read(root, ".toscanini/skills/review/SKILL.md"), "Mine for x.\n");
  }
}));

test("with no known technology, the skills of an agent for one are copied and named", apart(async (root) => {
  const web = gitHub(["php/SKILL.md", "any/SKILL.md", "ui/SKILL.md"]), when = { technologies: ["laravel"] };
  const php = agent("php", { when, ...withSkills([{ skill: onGitHub("php"), for: "laravel" }, { skill: onGitHub("any"), for: "" }]) });
  const agents = [php, agent("front", { when: { technologies: ["react"] }, skill: onGitHub("ui") })];
  const copied = () => Object.values(readLock(root).skills).map(({ dir }) => dir.split("/").at(-1)).sort();
  const lines = (text) => text.match(/^- .*SKILL\.md`$/gm);
  const { text } = await put(root, [], web, { agents });
  assert.deepEqual(copied(), ["any", "php", "ui"]);
  assert.deepEqual(lines(text), ["- For laravel: `.toscanini/skills/php/SKILL.md`", "- `.toscanini/skills/any/SKILL.md`"]);
  assert.match(read(root, ".claude/agents/toscanini-front.md"), /skills\/ui\/SKILL\.md/);
  // Where the technologies are known, an agent for others never joins, so nothing is copied for it.
  await put(root, [], web, { agents, areas: using("react") });
  assert.deepEqual(copied(), ["ui"]);
}));

test("two versions of one skill go to the agents that follow them", apart(async (root) => {
  const web = gitHub(["ui/SKILL.md"]), old = onGitHub("ui"), next = onGitHub("ui", "c".repeat(40)), latest = onGitHub("ui", "");
  web.fetcher = ((before) => async (url) => (url.startsWith("https://raw.") ? web.asked.push(url) && new Response(`Version ${url.split("/")[5][0]}`) : before(url)))(web.fetcher);
  await put(root, [], web, { agents: [agent("one", { skill: old })] });
  const single = read(root, ".toscanini/lock.json");
  assert.deepEqual(Object.keys(JSON.parse(single).skills), [old.id], "one version is recorded as before");
  web.asked = [];
  const agents = [agent("one", { skill: old }), agent("two", { skill: next }), agent("three", { skill: latest }), agent("all", withSkills([old, next].map((skill) => ({ skill, for: "" }))))];
  const reads = (id) => [...read(root, `.claude/agents/toscanini-${id}.md`).matchAll(/`(\.toscanini\/skills\/[^`]+)`/g)].map(([, path]) => read(root, path));
  for (const again of [1, 2]) {
    assert.deepEqual((await put(root, [], web, { agents })).problems, []);
    assert.deepEqual(["one", "two", "three", "all"].map(reads), [["Version a"], ["Version c"], ["Version a"], ["Version a", "Version c"]], `update ${again}`);
  }
  assert.equal(web.asked.filter((url) => url.includes("a".repeat(40))).length, 0, "the one already here is not asked for again");
  assert.equal(web.asked.length, 2, "and the new one only once");
  await put(root, [], web, { agents: [agent("one", { skill: old })] });
  assert.equal(read(root, ".toscanini/lock.json"), single, "back to one, back to the same text");
  assert.equal(web.asked.length, 2);
  assert.equal(skillKey({ id: `github:a/b/x@${"a".repeat(12)}`, sha: "a".repeat(40) }), `github:a/b/x@${"a".repeat(12)}`);
}));

test("an agent's file says when each skill counts", () => {
  const skill = (id) => ({ id, title: id, source: "toscanini" }), who = agent("dev", withSkills([{ skill: skill("php"), for: "laravel" }, { skill: skill("any"), for: REST }, { skill: skill("always"), for: "" }, { skill: skill("forms"), for: "laravel" }]));
  const at = step("build", [who]), flow = small([at]);
  const lines = (technologies, names = ["php", "any", "always", "forms"], one = who) => agentText(flow, at, one, { areas: using(...technologies), skills: Object.fromEntries(names.map((name) => [name, { dir: name }])) }).match(/^- .*SKILL\.md`$/gm) ?? [];
  assert.deepEqual(lines(["laravel", "go"]), ["- For laravel: `php/SKILL.md`", "- For everything else: `any/SKILL.md`", "- `always/SKILL.md`", "- For laravel: `forms/SKILL.md`"]);
  assert.deepEqual(lines(["laravel"]), ["- For laravel: `php/SKILL.md`", "- `always/SKILL.md`", "- For laravel: `forms/SKILL.md`"]);
  assert.deepEqual(lines(["go"]), ["- `any/SKILL.md`", "- `always/SKILL.md`"]);
  assert.deepEqual(lines([]), ["- `any/SKILL.md`", "- `always/SKILL.md`"]);
  assert.deepEqual(lines(["laravel", "go"], ["any"]), ["- `any/SKILL.md`"], "only the ones that could be copied");
  assert.deepEqual(lines(["go"], ["any"], agent("dev", withSkills(["any", "any"].map((id) => ({ skill: skill(id), for: "" }))))), ["- `any/SKILL.md`"], "each once");
});

test("a flow.json with parts left out by hand works, and update writes the whole of it", () => {
  const here = started(), path = ".toscanini/flow.json", saved = JSON.parse(read(here.root, path)), [dev] = saved.flow.steps[1].agents;
  assert.equal(flowDigest(readFlow(here.root)), readLock(here.root).digest);
  delete dev.when; delete dev.skills; delete dev.rules; delete saved.flow.types; dev.more = [null];
  here.put(path, `${JSON.stringify(saved, null, 2)}\n`);
  here.ok("update", "--from", "project");
  const text = read(here.root, path);
  assert.deepEqual(JSON.parse(text), readFlow(here.root));
  assert.equal(JSON.parse(text).flow.steps[1].agents[0].more, undefined);
  here.ok("update", "--from", "project");
  assert.equal(read(here.root, path), text, "the second update has nothing to do");
  assert.match(here.ok("doctor"), /Everything is in place/);
  assert.match(here.ok("task", "start", "Go", "--type", "feature", "--session", "s1"), /Step 1 of 3/);
  here.says("clerk", "VERDICT: APPROVE");
  assert.match(here.ok("task", "next", "--session", "s1"), /toscanini-dev/);
  delete saved.flow.steps;
  here.put(path, JSON.stringify(saved));
  assert.match(here.no("update", "--from", "project"), /flow\.json[^\n]*steps must be a list/);
});

test("the automatic refresh says what was kept and what was not copied", () => {
  const here = place(), gone = { id: "github:nobody/nothing/x", title: "Gone", source: "github", repo: "nobody/nothing", path: "x" };
  here.studio((store) => store.createFlow(small([step("build", [agent("dev", { skill: gone })])])));
  here.ok("init", "--flow", "Small", "--yes");
  const older = () => { const lock = readLock(here.root); here.put(".toscanini/lock.json", JSON.stringify({ ...lock, toscanini: "0.0.1" })); };
  const start = (session) => here.hook("SessionStart", { source: "startup", session_id: session })?.hookSpecificOutput.additionalContext ?? "";
  older();
  here.put(".claude/agents/toscanini-dev.md", "by hand");
  const said = start("s1");
  assert.match(said, /changed by hand and stayed: \.claude\/agents\/toscanini-dev\.md/);
  assert.match(said, /"Gone" was not copied/);
  assert.doesNotMatch(start("s2"), /by hand|not copied/, "only when something was written");
  here.studio((store) => { const project = store.projectAt(here.root); store.saveProject(project.id, { ...project, changes: { agents: { dev: { instructions: "New." } }, added: [] } }, project.rev); });
  assert.match(start("s3"), /updated from Toscanini Studio[\s\S]*toscanini-dev\.md[\s\S]*"Gone" was not copied/);
});

test("a removed skill is named by the automatic refresh, and --force names each skill file it replaces or removes", () => {
  const here = place(), skill = { id: "toscanini:toscanini-verification", title: "Checks", source: "toscanini" }, folder = ".toscanini/skills/toscanini-verification";
  here.studio((store) => store.createFlow(small([step("build", [agent("dev", { skill })])])));
  here.ok("init", "--flow", "Small", "--yes");
  const lock = readLock(here.root);
  here.put(`${folder}/more.md`, "By hand.");
  here.put(".toscanini/lock.json", JSON.stringify({ ...lock, files: { ...lock.files, [`${folder}/more.md`]: digest("Before.") } }));
  assert.match(here.ok("update"), /kept {3}\S+more\.md/);
  assert.match(here.ok("update", "--dry-run", "--force"), /remove \S+toscanini-verification\/more\.md/);
  assert.match(here.ok("update", "--force"), /remove \S+toscanini-verification\/more\.md/);
  here.studio((store) => { const project = store.projectAt(here.root); store.saveProject(project.id, { ...project, changes: { agents: { dev: { skill: null } }, added: [] } }, project.rev); });
  assert.match(here.hook("SessionStart", { source: "startup" }).hookSpecificOutput.additionalContext, /not used here anymore and were removed: Checks\./);
  assert.equal(existsSync(join(here.root, folder)), false);
});

test("an empty file of a skill is written, and the next update has nothing to do", apart(async (root) => {
  const web = versions(["ui/SKILL.md", "ui/scripts/__init__.py"]), before = web.fetcher, one = [reader("one", at("a"))];
  web.fetcher = async (url) => { const answer = await before(url); return url.endsWith("__init__.py") ? new Response("") : answer; };
  await update(root, web, one);
  assert.equal(read(root, ".toscanini/skills/ui/scripts/__init__.py"), "");
  for (const down of [0, "off"]) {
    Object.assign(web, { down, asked: [] });
    const { changes, conflicts, problems } = await update(root, web, one);
    assert.deepEqual([changes, conflicts, problems, web.asked, readLock(root).skills[at("a").id].sha], [[], [], [], [], "a".repeat(40)]);
  }
  await update(root, web, [agent("one")]);
  assert.equal(existsSync(join(root, ".toscanini/skills")), false);
}));

test("a shared file with nothing left in it goes away", () => {
  const here = place();
  here.ok("init", "--yes");
  assert.match(here.ok("init", "--for", "codex", "--yes"), /remove \.claude\/settings\.json/);
  assert.equal(existsSync(join(here.root, ".claude")), false);
});

test("the automatic refresh does not call a skill unused when it only could not be copied", () => {
  const here = place(), gone = { id: "github:nobody/nothing/x", title: "Gone", source: "github", repo: "nobody/nothing", path: "x" };
  here.studio((store) => store.createFlow(small([step("build", [agent("dev", { skill: gone })])])));
  here.ok("init", "--flow", "Small", "--yes");
  const entry = (title) => ({ title, dir: ".toscanini/skills/x", repo: gone.repo, sha: "a".repeat(40) });
  // Three were copied before. The files of two are not there anymore, and the third was changed by hand, so it stays.
  here.put(".toscanini/lock.json", JSON.stringify({ ...readLock(here.root), toscanini: "0.0.1", skills: { [gone.id]: entry("Gone"), "github:nobody/nothing/y": entry("Old"), "github:nobody/nothing/z": { ...entry("Changed"), dir: ".toscanini/skills/z" } }, files: { ...readLock(here.root).files, ".toscanini/skills/z/SKILL.md": digest("Before.") } }));
  here.put(".toscanini/skills/z/SKILL.md", "By hand.");
  const said = here.hook("SessionStart", { source: "startup" }).hookSpecificOutput.additionalContext;
  assert.match(said, /not used here anymore and were removed: Old\./);
  assert.match(said, /stayed: \.toscanini\/skills\/z\/SKILL\.md/);
  assert.match(said, /"Gone" was not copied/);
});

test("--force is only offered where it replaces a file", () => {
  const here = started(), path = ".claude/agents/toscanini-dev.md";
  here.put(path, "by hand");
  assert.match(here.ok("update"), /kept {3}\S+toscanini-dev\.md \(changed by hand; --force replaces it\)/);
  assert.match(here.ok("remove"), /kept {3}\S+toscanini-dev\.md \(changed by hand\)/);
  assert.equal(read(here.root, path), "by hand");
});

test("--force without a connection keeps the person's text also where SKILL.md is missing", apart(async (root) => {
  const web = versions(), one = [reader("one", at("a"))];
  await update(root, web, one);
  changed(root, "ui/more.md"); rmSync(join(root, ".toscanini/skills/ui/SKILL.md"));
  web.down = "off";
  for (const again of [1, 2]) {
    await update(root, web, one, { force: true });
    assert.deepEqual([within(root, "ui"), folderOf(root, "one"), readLock(root).skills[at("a").id]?.dir], [{ "more.md": "Mine.\n", "other.md": "other.md a" }, undefined, ".toscanini/skills/ui"], `update ${again}`);
  }
}));

test("without a connection, a folder whose SKILL.md is missing is not given to the agent", apart(async (root) => {
  const web = versions(), one = [reader("one", at("a"))];
  await update(root, web, one);
  rmSync(join(root, ".toscanini/skills/ui/SKILL.md"));
  web.down = "off";
  assert.match((await update(root, web, one)).problems[0], /was not copied/);
  assert.equal(folderOf(root, "one"), undefined);
}));

test("when nobody is on the version a changed copy served last, it goes to the agent on its own version", apart(async (root) => {
  const web = versions();
  await update(root, web, [reader("one", at("a"))]);
  changed(root, "ui/SKILL.md");
  await update(root, web, [reader("one", at("b"))]);
  await update(root, web, [reader("two", at("c")), reader("one", at("a"))]);
  assert.deepEqual([folderOf(root, "one"), within(root, "ui"), within(root, folderOf(root, "two"))], ["ui", whole("a", { "SKILL.md": "Mine.\n" }), whole("c")]);
}));

test("of two versions already here, the one that is still used stays without asking for it", apart(async (root) => {
  const web = versions();
  await update(root, web, [reader("one", at("a")), reader("two", at("b"))]);
  Object.assign(web, { down: "off", asked: [] });
  assert.deepEqual((await update(root, web, [reader("two", at("b"))])).problems, []);
  assert.deepEqual([web.asked, within(root, folderOf(root, "two"))], [[], whole("b")]);
}));

test("a changed copy and a clean one of the same version both stay in lock.json", apart(async (root) => {
  const web = versions(), from = (letter) => ({ ...at(letter), source: "github", id: `github:a/b/ui@${letter.repeat(12)}` });
  await update(root, web, [reader("one", from("a"))]);
  changed(root, "ui/SKILL.md");
  await update(root, web, [reader("one", from("b"))]);
  for (const again of [1, 2]) {
    await update(root, web, [reader("one", from("b")), reader("two", from("a"))]);
    assert.deepEqual([folderOf(root, "one"), within(root, "ui")["SKILL.md"], within(root, folderOf(root, "two"))], ["ui", "Mine.\n", whole("a")], `update ${again}`);
    assert.deepEqual(Object.values(readLock(root).skills).map(({ dir }) => dir.split("/").at(-1)).sort(), ["ui", "ui-2"], `update ${again}`);
  }
}));

test("a copy that stayed behind without a connection, and is then changed, stays with the agent that read it", apart(async (root) => {
  const web = versions();
  await update(root, web, [reader("one", at("a"))]);
  web.down = "off";
  assert.match((await update(root, web, [reader("one", at("b"))])).problems[0], /stays at the version/);
  changed(root, "ui/SKILL.md");
  web.down = 0;
  await update(root, web, [reader("two", at("a")), reader("one", at("b"))]);
  assert.deepEqual([folderOf(root, "one"), within(root, "ui"), within(root, folderOf(root, "two"))], ["ui", whole("a", { "SKILL.md": "Mine.\n" }), whole("a")]);
}));

test("agents that change code run one after the other, and the others at the same time", () => {
  const here = place(), pair = (step, edits) => ({ ...step, agents: step.agents.map((item) => ({ ...item, edits })) });
  here.studio((store) => store.createFlow(small([pair(step("build", [agent("one"), agent("two")]), true), pair(step("review", [agent("three"), agent("four")]), false)])));
  here.ok("init", "--flow", "Small", "--yes");
  assert.match(read(here.root, ".toscanini/flow.md"), /build\n\nThese agents run one after the other\.[\s\S]*review\n\nThese agents run at the same time\./);
  assert.match(here.ok("task", "start", "Go", "--type", "feature", "--session", "s1"), /Start these agents now, one after the other in this order/);
  here.says("one", "VERDICT: APPROVE"); here.says("two", "VERDICT: APPROVE");
  assert.match(here.ok("task", "next", "--session", "s1"), /Start these agents now, at the same time/);
});

const CHECKS = { id: "toscanini:toscanini-verification", title: "Checks", source: "toscanini" }, CHECKER = ".claude/agents/toscanini-checker.md", READS = ".toscanini/skills/toscanini-verification/SKILL.md";
const build = () => step("build", [agent("dev", { edits: true })]);
const withChecker = () => small([build(), step("review", [agent("checker", { skill: CHECKS, onReject: "step:build" })])]);
/** The project follows another flow from now on, as when it is chosen in Studio. */
const follow = (here, steps) => here.studio((store) => { const flow = store.createFlow({ ...small(steps), name: "Next" }), project = store.projectAt(here.root); store.saveProject(project.id, { ...project, flow: flow.id, base: flow, changes: {} }, project.rev); });
const there = (here, ...paths) => paths.map((path) => existsSync(join(here.root, path)));
const begin = (here, session) => here.ok("task", "start", `Task ${session}`, "--type", "feature", "--session", session);

test("an agent that a running task needs stays with its skill, and goes away after the task", () => {
  const here = started(withChecker());
  begin(here, "s1");
  follow(here, [build()]);
  const said = begin(here, "s2");
  assert.match(said, /updated from Toscanini Studio/);
  assert.doesNotMatch(said, /by hand|removed/);
  for (const again of [["update"], ["update"], ["update", "--force"], ["update", "--dry-run"]]) {
    assert.match(here.ok(...again), /up to date/);
    assert.deepEqual(there(here, CHECKER, READS, ".codex/agents/toscanini-checker.toml"), [true, true, false], "only for the coding agent of the task");
    assert.match(here.ok("doctor"), /Everything is in place/);
  }
  here.says("dev", "VERDICT: APPROVE");
  assert.match(here.ok("task", "next", "--session", "s1"), /toscanini-checker/);
  here.says("checker", "Broken.\nVERDICT: REJECT");
  assert.match(here.ok("task", "next", "--session", "s1"), /toscanini-dev/);
  begin(here, "s3");
  assert.deepEqual(there(here, CHECKER, READS), [true, true], "a rejection brings the task back to a step before");
  here.ok("task", "cancel", "enough", "--session", "s1");
  assert.match(begin(here, "s4"), /not used here anymore and were removed: Checks\./);
  assert.deepEqual(there(here, CHECKER, READS), [false, false]);
  assert.deepEqual([Object.keys(readLock(here.root).files).filter((path) => /checker|skills/.test(path)), readLock(here.root).skills], [[], {}]);
  assert.match(here.ok("update"), /up to date/);
});

test("a task that waits for the person keeps its agents, one never finished does not stop updates, and remove takes all", () => {
  const here = started(small([step("plan", [agent("checker", { skill: CHECKS })]), build()])), dev = ".claude/agents/toscanini-dev.md";
  begin(here, "s1");
  here.says("checker", "Which one?\nVERDICT: REJECT");
  assert.match(here.ok("task", "next", "--session", "s1"), /until the person decides/);
  // A record that cannot be read does not stop anything either.
  here.put(".toscanini/runtime/tasks/broken/task.json", '{"id":"other","status":"open","flow":{"steps":3}}');
  for (const words of ["Second words.", "Third words."]) {
    follow(here, [step("build", [agent("dev", { edits: true, instructions: words })])]);
    here.ok("update");
    assert.match(read(here.root, dev), new RegExp(words));
    assert.deepEqual(there(here, CHECKER, READS), [true, true]);
  }
  here.put(READS, "Mine.");
  assert.match(here.ok("update", "--force"), /kept {3}\S+toscanini-verification\/SKILL\.md \(changed by hand\)/);
  assert.equal(read(here.root, READS), "Mine.");
  here.put(READS, read("skills/toscanini-verification/SKILL.md"));
  assert.match(here.ok("remove", "--dry-run"), /remove \S+toscanini-checker\.md/);
  here.ok("remove");
  assert.deepEqual(there(here, CHECKER, READS, dev), [false, false, false]);
});

test("a coding agent left out by init keeps the files of its running task until it ends", () => {
  const here = started(withChecker()), dev = ".claude/agents/toscanini-dev.md";
  begin(here, "s1");
  assert.doesNotMatch(here.ok("init", "--for", "codex", "--dry-run"), /remove \.claude\/agents/);
  here.ok("init", "--for", "codex", "--yes");
  assert.deepEqual(there(here, dev, CHECKER), [true, true]);
  assert.match(here.ok("doctor"), /Everything is in place/);
  here.ok("task", "cancel", "enough", "--session", "s1");
  begin(here, "s2");
  assert.deepEqual(there(here, dev, CHECKER, ".codex/agents/toscanini-checker.toml"), [false, false, true]);
});

test("init writes nothing when a task that needs an agent ends before the yes", { skip: noTerminal }, () => {
  const here = started(withChecker());
  begin(here, "s1");
  assert.match(here.terminal(["init", "--for", "codex"], "y", () => here.ok("task", "cancel", "enough", "--session", "s1")), /changed before your answer, so nothing was written/);
  assert.deepEqual(there(here, CHECKER), [true]);
});

test("an agent file changed by hand stays after its task too, and the next tasks do not write again for it", () => {
  const here = started(withChecker());
  begin(here, "s1");
  here.put(CHECKER, "by hand");
  follow(here, [build()]);
  here.ok("update", "--force");
  assert.equal(read(here.root, CHECKER), "by hand");
  here.ok("task", "cancel", "enough", "--session", "s1");
  assert.match(here.ok("update"), /kept {3}\S+toscanini-checker\.md/);
  assert.doesNotMatch(begin(here, "s2"), /by hand/);
  assert.match(here.ok("update", "--force"), /remove \S+toscanini-checker\.md/);
});

test("the skill of an agent that waits for its task is never replaced by another one with the same folder name", apart(async (root) => {
  const names = ["x", "y"].flatMap((top) => ["SKILL.md", "more.md"].map((file) => `${top}/ui/${file}`)), web = gitHub(names), text = (top) => `Text of ${top}/ui/SKILL.md`;
  const task = (status) => write(join(root, ".toscanini/runtime/tasks/one/task.json"), JSON.stringify({ id: "one", status, tool: "claude", flow: small([step("review", [agent("old")])]) }));
  const skill = (id) => read(root, ".toscanini/skills", folderOf(root, id), "SKILL.md");
  await update(root, web, [reader("old", onGitHub("x/ui"))]);
  task("open");
  for (const force of [false, true]) for (const again of [1, 2]) {
    const { conflicts } = await update(root, web, [reader("new", onGitHub("y/ui"))], { force });
    assert.deepEqual([conflicts, skill("old"), skill("new"), Object.keys(readLock(root).skills).length], [[], text("x"), text("y"), 2], `${force} ${again}`);
    honest(root);
  }
  // The flow uses both again, in the other order. The one that waits still finds its own.
  await update(root, web, [reader("new", onGitHub("y/ui")), reader("more", onGitHub("x/ui"))]);
  assert.deepEqual([skill("old"), skill("new"), skill("more")], [text("x"), text("y"), text("x")]);
  changed(root, `${folderOf(root, "old")}/more.md`);
  const mine = `.toscanini/skills/${folderOf(root, "old")}/more.md`;
  assert.deepEqual((await update(root, web, [reader("new", onGitHub("y/ui"))], { force: true })).conflicts, [mine]);
  assert.deepEqual([skill("old"), read(root, ".toscanini/skills", folderOf(root, "old"), "more.md")], [text("x"), "Mine.\n"]);
  task("finished");
  await update(root, web, [reader("new", onGitHub("y/ui"))], { force: true });
  assert.deepEqual([existsSync(join(root, CHECKER.replace("checker", "old"))), readdirSync(join(root, ".toscanini/skills")), skill("new")], [false, ["ui"], text("y")]);
  honest(root);
}));

test("a skill in lock.json without files does not stop an update", apart(async (root) => {
  const dir = ".toscanini/skills/ui", { files, saved } = await collectSkills(small(), { root, previous: { [at("a").id]: { title: "ui", dir } }, reading: [dir] });
  assert.deepEqual([files, saved], [{}, {}]);
}));

test("the skill of an agent that waits gets the new versions the flow gets", apart(async (root) => {
  const web = versions();
  await update(root, web, [reader("one", at("a")), reader("old", at("b"))]);
  write(join(root, ".toscanini/runtime/tasks/one/task.json"), JSON.stringify({ id: "one", status: "open", tool: null, flow: small([step("review", [agent("old")])]) }));
  for (const letter of ["a", "c", "c"]) {
    await update(root, web, [reader("one", at(letter))]);
    assert.deepEqual([within(root, folderOf(root, "one")), "SKILL.md" in within(root, folderOf(root, "old"))], [whole(letter), true]);
    assert.equal(new Set(Object.values(readLock(root).skills).map(({ dir }) => dir)).size, Object.keys(readLock(root).skills).length);
    honest(root);
  }
}));

test("an agent that waits and the flow read the same folder, or each has its own entry in lock.json", apart(async (root) => {
  const waits = (id) => write(join(root, ".toscanini/runtime/tasks/one/task.json"), JSON.stringify({ id: "one", status: "open", tool: null, flow: small([step("review", [agent(id)])]) }));
  await update(root, versions(), [reader("one", at("a")), reader("old", at("a"))]);
  waits("old");
  await update(root, versions(), [reader("one", at("c"))]);
  assert.deepEqual([folderOf(root, "one"), folderOf(root, "old"), within(root, "ui"), Object.keys(readLock(root).skills)], ["ui", "ui", whole("c"), [at("c").id]]);
  waits("nobody");
  const web = gitHub(["x/ui/SKILL.md", "y/ui/SKILL.md"]), [x, y] = ["x/ui", "y/ui"].map((path) => onGitHub(path));
  await update(root, web, [reader("one", x), reader("last", y)], { force: true });
  waits("last");
  for (const again of [1, 2]) {
    await update(root, web, [reader("one", y)]);
    assert.deepEqual([folderOf(root, "one"), folderOf(root, "last"), Object.values(readLock(root).skills).map(({ dir }) => dir.split("/").at(-1)).sort()], ["ui", "ui-2", ["ui", "ui-2"]], `update ${again}`);
    honest(root);
  }
}));

test("a file that is a link stays a link, and its text is written once", () => {
  for (const tools of ["codex", "claude", "claude,codex"]) for (const [link, target] of [["CLAUDE.md", "AGENTS.md"], ["AGENTS.md", "CLAUDE.md"]]) for (const mine of ["# Mine\n", ""]) {
    const here = place({ [target]: mine || "\n" });
    symlinkSync(target, join(here.root, link));
    here.ok("init", "--yes", "--for", tools);
    const first = read(here.root, target);
    for (const again of [["update"], ["init", "--yes"], ["update", "--force"]]) {
      here.ok(...again);
      assert.equal(read(here.root, target), first, `${tools} ${link} ${again}`);
      assert.match(here.ok("doctor"), /Everything is in place/);
    }
    assert.match(here.ok("update"), /up to date/);
    assert.deepEqual([first.split("<!-- toscanini:flow:start -->").length, lstatSync(join(here.root, link)).isSymbolicLink()], [2, true]);
    here.ok("remove");
    if (mine) assert.deepEqual([read(here.root, target), lstatSync(join(here.root, link)).isSymbolicLink()], [mine, true]);
    else assert.deepEqual([lstatSync(join(here.root, link), { throwIfNoEntry: false }), read(here.root, target)], [undefined, ""], "what the link led to stays");
    here.ok("init", "--yes");
  }
});

test("init --replace works where CLAUDE.md is a link to an AGENTS.md with only the earlier version's text", () => {
  const here = place();
  symlinkSync("AGENTS.md", join(here.root, "CLAUDE.md"));
  here.ok("init", "--classic", "--yes");
  here.ok("init", "--replace", "--yes");
  assert.ok(lstatSync(join(here.root, "CLAUDE.md")).isSymbolicLink());
  assert.match(read(here.root, "AGENTS.md"), /^<!-- toscanini:flow:start -->/);
  assert.match(here.ok("doctor"), /Everything is in place/);
});

test("linked settings are written and removed where they are, and an agent file that is a link only loses the link", () => {
  const here = place({ "config/claude.json": '{\n  "model": "x"\n}\n' });
  mkdirSync(join(here.root, ".claude")); mkdirSync(join(here.root, ".codex"));
  symlinkSync("../config/claude.json", join(here.root, ".claude/settings.json"));
  here.put("config/codex.json", ""); symlinkSync("../config/codex.json", join(here.root, ".codex/hooks.json"));
  here.ok("init", "--yes");
  assert.match(read(here.root, "config/claude.json"), /toscanini/);
  const qa = ".claude/agents/toscanini-qa.md";
  renameSync(join(here.root, qa), join(here.root, "config/qa.md")); symlinkSync("../../config/qa.md", join(here.root, qa));
  for (const path of [".claude/settings.json", ".codex/hooks.json", qa]) assert.ok(lstatSync(join(here.root, path)).isSymbolicLink(), path);
  assert.match(here.ok("update"), /up to date/);
  here.put("config/qa.md", "by hand"); here.ok("update", "--force");
  assert.deepEqual([lstatSync(join(here.root, qa)).isSymbolicLink(), read(here.root, "config/qa.md")], [false, "by hand"]);
  assert.match(read(here.root, qa), /You are /);
  here.ok("remove");
  assert.deepEqual([JSON.parse(read(here.root, "config/claude.json")), lstatSync(join(here.root, ".claude/settings.json")).isSymbolicLink()], [{ model: "x" }, true]);
  assert.deepEqual([readdirSync(join(here.root, "config")), existsSync(join(here.root, ".codex"))], [["claude.json", "codex.json", "qa.md"], false]);
});

test("a skill copy that is a link to the person's own file never changes or removes that file", () => {
  const mine = ".claude/skills/mine/SKILL.md", text = read(READS.replace(".toscanini/", ""));
  const linked = (words) => { const here = started(withChecker()); here.put(mine, words); rmSync(join(here.root, READS)); symlinkSync(`../../../${mine}`, join(here.root, READS)); return here; };
  const after = (here) => [read(here.root, mine), Boolean(lstatSync(join(here.root, READS), { throwIfNoEntry: false }))];
  const task = linked(text), away = linked(text), forced = linked("Newer.");
  assert.match(task.ok("update"), /up to date/);
  follow(task, [build()]); begin(task, "s1");
  assert.deepEqual(after(task), [text, false]);
  away.ok("remove");
  assert.deepEqual(after(away), [text, false]);
  assert.match(forced.ok("update"), /kept {3}\S+SKILL\.md/);
  forced.ok("update", "--force");
  assert.deepEqual([...after(forced), read(forced.root, READS)], ["Newer.", true, text]);
});

const HOOK_FILES = { claude: ".claude/settings.json", codex: ".codex/hooks.json" }, linkOf = (here, path) => lstatSync(join(here.root, path), { throwIfNoEntry: false })?.isSymbolicLink();
const hooksIn = (here, path) => [...new Set([...read(here.root, path).matchAll(/ hook (claude|codex)"/g)].map(([, tool]) => tool))].join();
/** A project where one of the two files is a link to the other. */
const oneFile = (link, start) => { const file = Object.values(HOOK_FILES).find((path) => path !== link), here = place({ [file]: start }); mkdirSync(join(here.root, link, "..")); symlinkSync(`../${file}`, join(here.root, link)); return { here, file }; };
const steady = (here, why) => { assert.match(here.ok("doctor"), /Everything is in place/, why); assert.match(here.ok("update"), /up to date/, why); };
const MODEL = '{\n  "model": "x"\n}\n';

test("with one coding agent, a hooks file that is a link to the other one stays a link", () => {
  for (const link of Object.values(HOOK_FILES)) for (const [tool, start] of [["claude", MODEL], ["codex", ""]]) {
    const { here, file } = oneFile(link, start);
    here.ok("init", "--yes", "--for", tool);
    assert.deepEqual([hooksIn(here, file), linkOf(here, link)], [tool, true], `${link} ${tool}`);
    assert.equal(read(here.root, file).includes("Bash(toscanini task:*)"), tool === "claude");
    steady(here);
    const other = tool === "claude" ? "codex" : "claude";
    here.ok("init", "--yes", "--for", other);
    assert.deepEqual([hooksIn(here, file), linkOf(here, link)], [other, true], "after a change of coding agent");
    steady(here);
    here.ok("remove");
    assert.deepEqual([read(here.root, file), linkOf(here, link)], [start, start ? true : undefined]);
  }
});

test("Claude Code and Codex together never share one hooks file, and both keep what the person had", () => {
  for (const link of Object.values(HOOK_FILES)) for (const [start, first] of [["", ""], [MODEL, "claude"], ["{}", "codex"]]) {
    const { here, file } = oneFile(link, start), why = `${link} ${start} ${first}`;
    if (first) here.ok("init", "--yes", "--for", first);
    here.ok("init", "--yes", "--for", "claude,codex");
    for (const [tool, path] of Object.entries(HOOK_FILES)) assert.deepEqual([hooksIn(here, path), linkOf(here, path), read(here.root, path).includes('"model": "x"'), read(here.root, path).includes("Bash(toscanini")], [tool, false, start === MODEL, tool === "claude"], why);
    steady(here, why);
    if (first) { here.ok("init", "--yes", "--for", first); steady(here, why); here.ok("init", "--yes", "--for", "claude,codex"); }
    // Linked again by hand: doctor says it and update makes two files again.
    rmSync(join(here.root, link)); symlinkSync(`../${file}`, join(here.root, link));
    assert.match(here.run(["doctor"]).stdout, /Toscanini's part of \S+ is missing or was changed/);
    here.ok("update"); steady(here, why);
    here.ok("remove");
    for (const path of Object.values(HOOK_FILES)) if (start === MODEL) assert.equal(read(here.root, path), MODEL, why); else assert.deepEqual(there(here, path), [false], why);
  }
});

test("when both hooks files are links, the one that leads to the other becomes a file", () => {
  for (const [settings, hooks, cut] of [["../config/a.json", "../config/a.json", "codex"], ["../config/a.json", "../.claude/settings.json", "codex"], ["../.codex/hooks.json", "../config/a.json", "claude"]]) {
    const here = place({ "config/a.json": MODEL });
    for (const [tool, to] of [["claude", settings], ["codex", hooks]]) { mkdirSync(join(here.root, `.${tool}`)); symlinkSync(to, join(here.root, HOOK_FILES[tool])); }
    here.ok("init", "--yes");
    for (const [tool, path] of Object.entries(HOOK_FILES)) assert.deepEqual([hooksIn(here, path), linkOf(here, path)], [tool, tool !== cut], cut);
    steady(here);
  }
});

test("two hooks files separated by hand each lose what belongs to the other", () => {
  for (const link of Object.values(HOOK_FILES)) for (const away of [false, true]) {
    const { here, file } = oneFile(link, MODEL);
    here.ok("init", "--yes", "--for", "claude");
    const text = read(here.root, file); rmSync(join(here.root, link)); here.put(link, text);
    if (!away) { here.ok("update"); steady(here); assert.deepEqual([hooksIn(here, HOOK_FILES.claude), read(here.root, HOOK_FILES.codex)], ["claude", MODEL]); }
    here.ok("remove");
    for (const path of Object.values(HOOK_FILES)) assert.equal(read(here.root, path), MODEL);
  }
});

test("what a shared link leads to stays, empty, when remove leaves nothing", () => {
  for (const [link, start] of [[HOOK_FILES.claude, ""], [HOOK_FILES.claude, "{}"], [HOOK_FILES.codex, ""], ["AGENTS.md", ""]]) {
    const here = place({ "config/mine": start });
    mkdirSync(join(here.root, link, ".."), { recursive: true }); symlinkSync(link.includes("/") ? "../config/mine" : "config/mine", join(here.root, link));
    here.ok("init", "--yes"); steady(here); here.ok("remove");
    assert.deepEqual([read(here.root, "config/mine"), linkOf(here, link)], ["", undefined], link);
  }
});

test("a skill whose folder is a link loses only the link, and becomes a whole folder when it is written", () => {
  const dir = ".toscanini/skills/toscanini-verification", original = read("skills/toscanini-verification/SKILL.md");
  const linked = () => {
    const here = started(withChecker());
    mkdirSync(join(here.root, "mine")); renameSync(join(here.root, dir), join(here.root, "mine/skill")); symlinkSync("../../mine/skill", join(here.root, dir));
    here.put("mine/skill/later.md", "Later."); steady(here);
    return here;
  };
  const kept = (here) => [read(here.root, "mine/skill/SKILL.md"), read(here.root, "mine/skill/later.md"), linkOf(here, dir)];
  const task = linked(), away = linked(), forced = linked(), edited = linked();
  begin(task, "s1"); follow(task, [build()]); begin(task, "s2");
  assert.deepEqual(kept(task), [original, "Later.", true], "a task needs it");
  task.ok("task", "cancel", "enough", "--session", "s1"); begin(task, "s3");
  assert.deepEqual(kept(task), [original, "Later.", undefined]);
  steady(task);
  away.ok("remove");
  assert.deepEqual([...kept(away), ...there(away, ".toscanini/skills")], [original, "Later.", undefined, false]);
  forced.put("mine/skill/SKILL.md", "Mine."); assert.match(forced.ok("update"), /kept/);
  assert.deepEqual(kept(forced), ["Mine.", "Later.", true]);
  forced.ok("update", "--force"); steady(forced);
  assert.deepEqual([...kept(forced), read(forced.root, READS), readdirSync(join(forced.root, dir)).includes("later.md")], ["Mine.", "Later.", false, original, false]);
  edited.put("mine/skill/SKILL.md", "Mine.");
  assert.doesNotMatch(edited.ok("remove"), /kept/);
  assert.deepEqual(kept(edited), ["Mine.", "Later.", undefined]);
});

test("a new version of a skill behind a link comes whole and leaves the folder it led to as it was", apart(async (root) => {
  for (const inner of ["", "/docs"]) {
    const dir = `.toscanini/skills/ui${inner}`, web = gitHub(["SKILL.md", "docs/a.md", "docs/b.md"].map((file) => `ui/${file}`)), skill = (...files) => gitHub(files.map((file) => `ui/${file}`));
    const out = join(root, "mine"), all = () => readdirSync(out, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => [entry.name, read(entry.parentPath ?? entry.path, entry.name)]).sort();
    await update(root, web, [reader("one", { ...onGitHub("ui"), id: "github:ui" })]);
    renameSync(join(root, dir), out); symlinkSync(join(root, "mine"), join(root, dir));
    writeFileSync(join(out, "later.md"), "Later.");
    const before = all();
    // Only one file is new, and one is gone.
    const { conflicts } = await update(root, skill("SKILL.md", "docs/a.md", "docs/later.md"), [reader("one", { ...onGitHub("ui"), id: "github:ui", sha: "f".repeat(40) })]);
    assert.deepEqual([conflicts, all(), lstatSync(join(root, dir)).isSymbolicLink()], [[], before, false], inner);
    assert.deepEqual(readdirSync(join(root, ".toscanini/skills/ui"), { recursive: true }).sort(), ["SKILL.md", "docs", "docs/a.md", "docs/later.md"]);
    assert.deepEqual(Object.keys(readLock(root).files).filter((path) => /skills/.test(path)).sort(), ["SKILL.md", "docs/a.md", "docs/later.md"].map((file) => `.toscanini/skills/ui/${file}`));
    honest(root);
    rmSync(root, { recursive: true }); mkdirSync(root);
  }
}));

test("where the folder of all skills is a link, a skill that was there before stays the person's", () => {
  const here = started(withChecker());
  const first = () => { rmSync(join(here.root, ".toscanini/skills"), { recursive: true, force: true }); here.put("shared/toscanini-verification/SKILL.md", read("skills/toscanini-verification/SKILL.md")); here.put("shared/other/SKILL.md", "Other."); symlinkSync("../shared", join(here.root, ".toscanini/skills")); };
  here.ok("remove"); mkdirSync(join(here.root, ".toscanini"), { recursive: true }); first();
  here.ok("init", "--yes"); steady(here);
  follow(here, [build()]); here.ok("update"); steady(here); here.ok("remove");
  assert.deepEqual([read(here.root, "shared/toscanini-verification/SKILL.md"), read(here.root, "shared/other/SKILL.md")], [read("skills/toscanini-verification/SKILL.md"), "Other."]);
  // A link for only this skill goes with it.
  rmSync(join(here.root, ".toscanini/skills")); mkdirSync(join(here.root, ".toscanini/skills")); symlinkSync("../../shared/toscanini-verification", join(here.root, ".toscanini/skills/toscanini-verification"));
  here.ok("init", "--yes", "--flow", "Small"); steady(here); here.ok("remove");
  assert.deepEqual(there(here, "shared/toscanini-verification/SKILL.md", ".toscanini/skills"), [true, false]);
  // What Toscanini wrote there itself is still taken away.
  const mine = started(withChecker()); renameSync(join(mine.root, ".toscanini/skills"), join(mine.root, "shared")); symlinkSync("../shared", join(mine.root, ".toscanini/skills"));
  steady(mine); follow(mine, [build()]); mine.ok("update");
  assert.deepEqual([...there(mine, "shared/toscanini-verification"), linkOf(mine, ".toscanini/skills")], [false, true]);
});

test("a task that starts after the last look of init stops it, with nothing written", () => {
  const here = started(withChecker()), args = ["task", "start", "First", "--type", "feature", "--session", "s1"];
  // The first lock of the project that init takes is the one to write.
  const late = `data:text/javascript,${encodeURIComponent(`import fs from "node:fs"; import { spawnSync } from "node:child_process"; import { syncBuiltinESMExports } from "node:module"; const usual = fs.mkdirSync; fs.mkdirSync = (path, ...more) => { if (String(path).endsWith("runtime/.lock")) { fs.mkdirSync = usual; syncBuiltinESMExports(); const out = spawnSync(process.execPath, ${JSON.stringify(["--import", offline, cli, ...args])}, { encoding: "utf8" }); if (out.status) throw new Error(out.stderr); } return usual(path, ...more); }; syncBuiltinESMExports();`)}`;
  const { status, stderr } = spawnSync(process.execPath, ["--import", offline, "--import", late, cli, "init", "--for", "codex", "--yes"], { cwd: here.root, encoding: "utf8", env: here.env });
  assert.match(stderr, /changed before your answer, so nothing was written/); assert.notEqual(status, 0);
  assert.deepEqual([...there(here, CHECKER), readLock(here.root).tools], [true, ["claude", "codex"]]);
  here.ok("init", "--for", "codex", "--yes");
  assert.deepEqual(there(here, CHECKER), [true]);
});

test("of a skill whose SKILL.md is a link only the skill is copied, and a linked folder comes whole", async () => {
  const home = mkdtempSync(join(tmpdir(), "user-")), root = mkdtempSync(join(tmpdir(), "copy-")), file = (path, text) => write(join(home, path), text), link = (to, path) => symlinkSync(to, join(home, ".claude/skills", path));
  file("notes/text.md", "One."); file("notes/private.txt", "x"); file("whole/SKILL.md", "Three."); file("whole/references/a.md", "a"); file("other/SKILL.md", "Two."); file("other/references/b.md", "b");
  for (const name of ["one", "two"]) file(`.claude/skills/${name}/references/own.md`, "own");
  link("../../../notes/text.md", "one/SKILL.md"); link("../../../other/SKILL.md", "two/SKILL.md"); link("../../whole", "three");
  const ref = (name) => ({ id: `computer:${name}`, title: name, source: "computer" });
  const { files, problems } = await collectSkills(small([step("build", ["one", "two", "three"].map((name) => agent(name, { skill: ref(name) })))]), { root, home });
  assert.deepEqual(problems, []);
  assert.deepEqual(Object.fromEntries(Object.entries(files).map(([path, text]) => [path.slice(".toscanini/skills/".length), String(text)])), {
    "one/SKILL.md": "One.", "one/references/own.md": "own", "two/SKILL.md": "Two.", "two/references/own.md": "own", "three/SKILL.md": "Three.", "three/references/a.md": "a",
  });
});

test("naming a folder leaves out nobody who would join for a file in it", () => {
  const globs = { screens: ["**/*.tsx"], styles: ["src/components/*.css"], deep: ["src/**/forms/*.ts"], server: ["server/**"], docs: ["*.md"] };
  const here = started(small([step("plan", Object.entries(globs).map(([id, list]) => agent(id, { when: { globs: list } }))), build()]), { "src/components/a.ts": "a", "src/v1.2/a.ts": "a", "Makefile": "all:" });
  const joins = (...paths) => {
    here.ok("task", "start", "Look", "--type", "feature", "--session", "s1");
    const next = here.ok("task", "files", ...paths, "--session", "s1");
    here.ok("task", "cancel", "enough", "--session", "s1");
    return Object.keys(globs).filter((id) => next.includes(`- toscanini-${id} `));
  };
  for (const path of ["src/components", "./src/components", "src/components/", "src//components", join(here.root, "src/components")]) assert.deepEqual(joins(path), ["screens", "styles", "deep"], path);
  for (const path of [".", "./", here.root]) assert.deepEqual(joins(path), Object.keys(globs), path);
  assert.deepEqual(joins("src/new"), ["screens", "deep"], "a folder that is not there yet");
  assert.deepEqual(joins("src/v1.2"), ["screens", "deep"], "a folder with a dot in its name");
  assert.deepEqual(joins("server/new.d/"), ["screens", "server"]);
  assert.deepEqual(joins("./README.md"), ["docs"]);
  assert.deepEqual(joins("src/components/b.css"), ["styles"], "a file is only that file");
  assert.deepEqual(joins("Makefile"), []);
  symlinkSync("server", join(here.root, "api")); mkdirSync(join(here.root, "server")); symlinkSync("shop", join(here.top, "again"));
  assert.deepEqual(joins("api"), ["screens", "server"], "a link is also what it leads to");
  for (const path of [join(here.top, "again/src/components"), "../shop/src/components"]) assert.deepEqual(joins(path), ["screens", "styles", "deep"], path);
  assert.deepEqual(joins("../elsewhere"), ["screens"], "in doubt the agent joins");
});

test("where one agent runs, a folder brings only the most specific one", () => {
  const here = started(small([step("build", [agent("dev", { edits: true }), agent("painter", { edits: true, when: { globs: ["**/*.tsx"] } })], "pick-one")]), { "src/a.ts": "a" });
  begin(here, "s1");
  const next = here.ok("task", "files", "src", "--session", "s1");
  assert.match(next, /- toscanini-painter /);
  assert.doesNotMatch(next, /- toscanini-dev /);
});

test("a change from before the task that is undone during it counts as changed", () => {
  const steps = () => small([build(), step("review", [["screens", "tsx"], ["styles", "css"], ["texts", "md"], ["same", "txt"]].map(([id, end]) => agent(id, { when: { globs: [`**/*.${end}`] } })))]);
  const here = started(steps(), { "page.tsx": "one\n", "read.md": "one\n", "left.txt": "one\n" });
  here.put("page.tsx", "two\n"); here.put("new.css", "x"); rmSync(join(here.root, "read.md"));
  // These two were there before too, and the task does nothing to them.
  here.put("left.txt", "two\n"); here.put("draft.txt", "x");
  begin(here, "s1"); here.ok("task", "files", "a.js", "--session", "s1");
  here.git("checkout", "--", "page.tsx", "read.md"); rmSync(join(here.root, "new.css"));
  here.put(".git/info/exclude", "draft.txt\n");
  here.says("dev", "VERDICT: APPROVE");
  const next = here.ok("task", "next", "--session", "s1");
  for (const id of ["screens", "styles", "texts"]) { assert.match(next, new RegExp(`- toscanini-${id} `)); here.says(id, "VERDICT: APPROVE"); }
  assert.match(next, /Staying out: same/);
  here.put("page.tsx", "two\n");
  assert.match(here.ok("task", "next", "--session", "s1"), /finished[\s\S]*Changed after the last step that edits code[^\n]*: page\.tsx\./);
});

test("a task that starts while another command waits for a skill keeps its agents", async () => {
  // GitHub answers only when the file GO is there.
  const slow = `data:text/javascript,${encodeURIComponent('import { existsSync, writeFileSync } from "node:fs"; const usual = fetch; globalThis.fetch = async (...given) => { writeFileSync(process.env.ASKED, ""); while (!existsSync(process.env.GO)) await new Promise((done) => setTimeout(done, 20)); return usual(...given); };')}`;
  const flow = JSON.parse(read("studio/data/default-flow.json")), far = flow.steps.flatMap((item) => item.agents).find((item) => item.skill?.repo).skill;
  for (const args of [["task", "start", "Second", "--type", "feature", "--session", "s2"], ["update"], ["update", "--from", "studio"]]) {
    const here = started(withChecker()), env = { ...here.env, ASKED: join(here.top, "asked"), GO: join(here.top, "go") };
    follow(here, [step("build", [agent("dev", { edits: true, skill: far })])]);
    const child = spawn(process.execPath, ["--import", offline, "--import", slow, cli, ...args], { cwd: here.root, env });
    let said = "";
    for (const out of [child.stdout, child.stderr]) out.on("data", (part) => { said += part; });
    const ended = new Promise((done) => child.on("close", done));
    while (!existsSync(env.ASKED) && child.exitCode === null) await new Promise((done) => setTimeout(done, 20));
    // This conversation cannot see Studio, so its task starts with the flow of the repository.
    const first = spawnSync(process.execPath, ["--import", offline, cli, "task", "start", "First", "--type", "feature", "--session", "s1"], { cwd: here.root, encoding: "utf8", env: { ...here.env, TOSCANINI_HOME: join(here.top, "empty") } });
    writeFileSync(env.GO, "");
    assert.deepEqual([first.status, await ended], [0, 0], first.stderr + said);
    assert.doesNotMatch(said, /removed|remove \.claude\/agents/);
    assert.deepEqual(there(here, CHECKER, READS), [true, true], args.join(" "));
    assert.match(here.ok("doctor"), /Everything is in place/);
    assert.match(here.ok("update"), /up to date/);
    here.ok("task", "cancel", "enough", "--session", "s1"); here.ok("update");
    assert.deepEqual(there(here, CHECKER, READS), [false, false]);
  }
});

test("an agent of a step already passed stays, with every skill it has", () => {
  const second = { id: "toscanini:toscanini-architecture", title: "Shape", source: "toscanini" }, dev = ".claude/agents/toscanini-dev.md";
  const here = started(small([build(), step("review", [agent("checker", { skill: CHECKS, more: [second], onReject: "step:build" })])]));
  begin(here, "s1"); here.says("dev", "VERDICT: APPROVE");
  assert.match(here.ok("task", "next", "--session", "s1"), /toscanini-checker/);
  follow(here, [step("build", [agent("maker", { edits: true })])]);
  here.ok("update");
  assert.deepEqual(there(here, dev, CHECKER, READS, ".toscanini/skills/toscanini-architecture/SKILL.md"), [true, true, true, true]);
  here.says("checker", "Broken.\nVERDICT: REJECT");
  assert.match(here.ok("task", "next", "--session", "s1"), /toscanini-dev/);
});

test("a task that does not know its coding agent keeps the files of both, and a record from outside the project keeps none", () => {
  for (const outside of [false, true]) {
    const here = started(withChecker()), dir = join(here.root, ".toscanini/runtime/tasks");
    begin(here, "s1");
    const [id] = readdirSync(dir);
    writeFileSync(join(dir, id, "task.json"), JSON.stringify({ ...JSON.parse(read(dir, id, "task.json")), tool: null }));
    if (outside) { renameSync(join(dir, id), join(here.top, "record")); symlinkSync(join(here.top, "record"), join(dir, id)); }
    follow(here, [build()]); here.ok("update");
    assert.deepEqual(there(here, CHECKER, ".codex/agents/toscanini-checker.toml"), [!outside, !outside]);
  }
});

test("an agent that stayed for a task and was deleted by hand leaves lock.json with the next task", () => {
  const here = started(withChecker());
  begin(here, "s1"); follow(here, [build()]); here.ok("update");
  here.ok("task", "cancel", "enough", "--session", "s1"); rmSync(join(here.root, CHECKER));
  begin(here, "s2");
  assert.deepEqual([CHECKER in readLock(here.root).files, ...there(here, READS)], [false, false]);
});

test("a .claude/CLAUDE.md that is a link to AGENTS.md is one text with it", () => {
  for (const tools of ["codex", "claude"]) {
    const here = place({ "AGENTS.md": "# Mine\n" });
    mkdirSync(join(here.root, ".claude")); symlinkSync("../AGENTS.md", join(here.root, ".claude/CLAUDE.md"));
    here.ok("init", "--yes", "--for", tools);
    const first = read(here.root, "AGENTS.md");
    assert.match(first, /flow:start/);
    steady(here);
    assert.deepEqual([read(here.root, "AGENTS.md"), linkOf(here, ".claude/CLAUDE.md")], [first, true]);
  }
});

test("a linked .toscanini/.gitignore stays a link", () => {
  const here = place({ "config/ignore": "mine\n" });
  mkdirSync(join(here.root, ".toscanini")); symlinkSync("../config/ignore", join(here.root, ".toscanini/.gitignore"));
  here.ok("init", "--yes"); steady(here);
  assert.deepEqual([read(here.root, "config/ignore"), linkOf(here, ".toscanini/.gitignore")], ["mine\nruntime/\nreports/\n", true]);
});

test("outside Git a folder counts after the build too", () => {
  const here = started(small([build(), step("review", [agent("screens", { when: { globs: ["**/*.tsx"] } })])]), { "src/a.ts": "a" });
  renameSync(join(here.root, ".git"), join(here.top, "git"));
  begin(here, "s1"); here.ok("task", "files", "src", "--session", "s1");
  here.says("dev", "VERDICT: APPROVE");
  assert.match(here.ok("task", "next", "--session", "s1"), /- toscanini-screens /);
});

/** Who joins when a task names one path, from a folder of the project. */
const joinsFor = (here, path, cwd = ".") => {
  begin(here, "s1");
  const { status, stdout, stderr } = here.run(["task", "files", path, "--session", "s1"], { cwd: join(here.root, cwd) });
  assert.equal(status, 0, stderr);
  here.ok("task", "cancel", "enough", "--session", "s1");
  return [...stdout.matchAll(/^- toscanini-(\w+) /gm)].map(([, id]) => id).filter((id) => id !== "dev");
};
const watching = (globs, files) => started(small([step("plan", Object.entries(globs).map(([id, glob]) => agent(id, { when: { globs: [glob] } }))), build()]), files);

test("a folder that is not there yet can have a dot in its name", () => {
  const here = watching({ screens: "**/*.tsx" }, { "src/a.ts": "a" });
  for (const path of ["src/v2.0", "app/[...slug]", "src/Shop.Api", ".github", "src/ui.kit/"]) assert.deepEqual(joinsFor(here, path), ["screens"], path);
  for (const path of ["src/new.ts", "src/new.test.js", "song.mp3"]) assert.deepEqual(joinsFor(here, path), [], path);
  assert.match(here.ok("task", "start", "Look", "--type", "feature", "--session", "s1"), /End a new folder with "\/"/);
});

test("the typed name of a linked folder counts too", () => {
  const here = watching({ api: "api/**" }, { "server/a.ts": "a" });
  symlinkSync("server", join(here.root, "api"));
  assert.deepEqual(joinsFor(here, "api"), ["api"]);
});

test("task files reads a path from the folder where it runs, or from the top when it only exists there", () => {
  const here = watching({ styles: "src/components/*.css", texts: "*.md" }, { "src/components/a.css": "a", "read.md": "a" });
  for (const path of ["components", "components/", "components/a.css", "components/new.css", ".", "../src/components", "src/components", "src/components/new.css"]) assert.deepEqual(joinsFor(here, path, "src"), ["styles"], path);
  for (const path of ["read.md", "../read.md"]) assert.deepEqual(joinsFor(here, path, "src"), ["texts"], path);
  assert.deepEqual(joinsFor(here, "../..", "src/components"), ["styles", "texts"]);
  const deep = watching({ all: "src/**", screens: "src/**/*.tsx" }, { "src/components/a.css": "a" });
  writeFileSync(join(deep.top, "lib.ts"), "x");
  assert.deepEqual(joinsFor(deep, "../lib.ts", "src/components"), ["all"], "not the file beside the project");
  assert.deepEqual(joinsFor(deep, "ui.kit/", "src"), ["all", "screens"], "a folder that is not there yet");
});

test("a name that is at the top and can be new in the subfolder counts both ways, and outside the project only the top counts", () => {
  const here = watching({ web: "apps/web/**", odd: "apps/web/src/src/**", top: "*.json", parts: "components/**", loose: "*.ts", outside: "else/**" }, { "components/a.css": "a", "package.json": "{}", "src/a.ts": "a", "src/deep/b.ts": "b", "apps/web/src/a.ts": "a" });
  assert.deepEqual(joinsFor(here, "components/", "apps/web/src"), ["web", "parts"]);
  assert.deepEqual(joinsFor(here, "package.json", "apps/web"), ["web", "top"]);
  assert.deepEqual(joinsFor(here, "src/a.ts", "apps/web"), ["web"], "at both places");
  assert.deepEqual(joinsFor(here, "src/deep/b.ts", "apps/web/src"), [], "only at the top");
  assert.deepEqual(joinsFor(here, "a.ts", "apps/web/src"), ["web"], "only in the subfolder");
  assert.deepEqual(joinsFor(here, ".", "apps/web"), ["web", "odd"], "this folder, not the project");
  mkdirSync(join(here.top, "else/components"), { recursive: true });
  begin(here, "s1");
  const { stdout } = here.run(["task", "files", "components/a.css", "--session", "s1", "--target", here.root], { cwd: join(here.top, "else") });
  assert.match(stdout, /- toscanini-parts /); assert.doesNotMatch(stdout, /- toscanini-outside /);
});

test("a link inside the project counts as changed when what it leads to changes", () => {
  const here = started(small([build(), step("review", [agent("styles", { when: { globs: ["*.css"] } })])]), { "data.txt": "one" });
  symlinkSync("data.txt", join(here.root, "new.css"));
  begin(here, "s1"); here.ok("task", "files", "a.js", "--session", "s1");
  here.put("data.txt", "two"); here.says("dev", "VERDICT: APPROVE");
  assert.match(here.ok("task", "next", "--session", "s1"), /- toscanini-styles /);
});

test("what is only ignored now did not change, and what left or leads elsewhere did", () => {
  const here = started(), out = join(here.top, "out"), names = ["kept", "left", "swapped", "same", "moved", "gone"];
  mkdirSync(out); writeFileSync(join(out, "new.css"), "x");
  for (const name of ["kept", "left", "swapped"]) { here.git("init", "-q", name); here.put(`${name}/a.txt`, "a"); }
  for (const name of ["same", "moved", "gone"]) symlinkSync(out, join(here.root, name));
  here.put("css/new.css", "x");
  begin(here, "s1");
  for (const name of ["left", "swapped", "moved", "gone", "css"]) rmSync(join(here.root, name), { recursive: true });
  symlinkSync(here.home, join(here.root, "moved")); for (const name of ["css", "swapped"]) symlinkSync(out, join(here.root, name));
  here.put(".git/info/exclude", [...names, "css"].join("\n"));
  here.says("clerk", "VERDICT: APPROVE"); here.ok("task", "next", "--session", "s1");
  const dir = join(here.root, ".toscanini/runtime/tasks"), brief = read(dir, readdirSync(dir)[0], "briefs/dev.md");
  assert.deepEqual([...brief.split("## Files this task changed so far")[1].matchAll(/^- (.+)$/gm)].map(([, path]) => path).sort(), ["css/new.css", "gone", "left/", "moved", "swapped/"]);
});

test("a path that is at the top and in the subfolder counts for the agents of both", () => {
  const here = watching({ web: "apps/web/**", top: "src/**" }, { "src/a.ts": "a", "apps/web/src/a.ts": "a" });
  assert.deepEqual(joinsFor(here, "src/a.ts", "apps/web"), ["web", "top"]);
});

test("a new file in a new folder counts from the subfolder and from the top", () => {
  const here = watching({ web: "apps/web/**", top: "fresh/**" }, { "apps/web/a.ts": "a" });
  assert.deepEqual(joinsFor(here, "fresh/a.css", "apps/web"), ["web", "top"]);
});

test("each tool gets its own hooks when its settings lead to the other file through a second link", () => {
  const here = place({ ".codex/hooks.json": MODEL, "config/x": "" });
  mkdirSync(join(here.root, ".claude"));
  symlinkSync("../.codex/hooks.json", join(here.root, "config/l.json"));
  symlinkSync("../config/l.json", join(here.root, ".claude/settings.json"));
  here.ok("init", "--yes");
  assert.deepEqual([hooksIn(here, HOOK_FILES.claude), hooksIn(here, HOOK_FILES.codex)], ["claude", "codex"]);
  steady(here);
});

test("each tool gets its own hooks when the folder of its settings is a link", () => {
  const here = place({ ".codex/hooks.json": MODEL });
  mkdirSync(join(here.root, "deep/er"), { recursive: true });
  symlinkSync("deep/er", join(here.root, ".claude"));
  symlinkSync("../../.codex/hooks.json", join(here.root, "deep/er/settings.json"));
  here.ok("init", "--yes");
  assert.deepEqual([hooksIn(here, HOOK_FILES.claude), hooksIn(here, HOOK_FILES.codex)], ["claude", "codex"]);
  steady(here);
});
