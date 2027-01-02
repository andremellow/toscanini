// A conversation opened in one working copy of a project, with its task in another one: a git worktree of the same repository.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openStore } from "../scripts/studio/store.mjs";
import { agent, cli } from "./computer.mjs";

const flow = { schemaVersion: 1, name: "Small", about: "", origin: "", bench: [], steps: [["spec", agent("clerk")], ["build", agent("dev", { edits: true })], ["review", agent("rev")]].map(([id, one]) => ({ id, name: id, kind: "custom", mode: "together", agents: [one] })) };
/** A project whose conversations open in `root`, in the folder `sub` of its repository. `tree` makes a worktree and gives the project in it. */
function place({ sub = "", session = "s1" } = {}) {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "toscanini-tree-"))), main = join(top, "shop"), home = join(top, "home"), root = join(main, sub); mkdirSync(root, { recursive: true }); mkdirSync(home);
  const env = { PATH: process.env.PATH, HOME: home, TOSCANINI_HOME: join(home, ".toscanini"), CODEX_HOME: join(home, ".codex"), CLAUDE_CONFIG_DIR: join(home, ".claude") };
  const git = (...args) => { const out = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: main, encoding: "utf8" }); assert.equal(out.status, 0, out.stderr); };
  const run = (cwd, args, input = "", more = {}) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8", input, env: { ...env, ...more } });
  const ok = (...args) => { const out = run(...args); assert.equal(out.status, 0, out.stderr); return out.stdout; };
  git("init", "-q", "-b", "main"); writeFileSync(join(root, "app.js"), "1"); git("add", "."); git("commit", "-qm", "first"); git("branch", "bare");
  const store = openStore(env.TOSCANINI_HOME, JSON.parse(readFileSync("studio/data/default-flow.json", "utf8"))); store.createFlow(flow); store.close();
  ok(main, ["init", "--flow", "Small", "--yes"]);
  if (sub) for (const name of [".toscanini", ".claude", ".codex", "AGENTS.md"]) spawnSync("mv", [join(main, name), root]);
  git("add", "."); git("commit", "-qm", "flow");
  const here = { top, root, git, run, opened: root, tool: "claude" };
  here.tree = (name, { at = join(top, name), from = "main" } = {}) => { git("worktree", "add", "-q", "-b", name, at, from); return join(at, sub); };
  here.hook = (event, more = {}) => { const out = ok(here.opened, ["hook", here.tool], JSON.stringify({ hook_event_name: event, session_id: session, cwd: here.opened, ...more }), here.tool === "claude" ? { CLAUDE_PROJECT_DIR: here.opened } : {}); return out ? JSON.parse(out) : null; };
  here.begin = (source = "startup", more = {}) => here.hook("SessionStart", { source, ...more }).hookSpecificOutput.additionalContext;
  here.task = (at, ...args) => ok(at, ["task", ...args], "", { CLAUDE_CODE_SESSION_ID: session });
  here.no = (at, ...args) => { const out = run(at, ["task", ...args], "", { CLAUDE_CODE_SESSION_ID: session }); assert.notEqual(out.status, 0, out.stdout); return out.stderr; };
  here.start = (at, title, own = session) => { here.said = ok(at, ["task", "start", title, "--type", "feature"], "", { CLAUDE_CODE_SESSION_ID: own }); return readdirSync(join(at, ".toscanini/runtime/tasks")).find((id) => id.endsWith(title)); };
  here.read = (at, id) => JSON.parse(readFileSync(join(at, ".toscanini/runtime/tasks", id, "task.json"), "utf8"));
  here.edit = (file, who, more = {}) => here.hook("PreToolUse", { tool_name: "Edit", tool_input: { file_path: file }, ...(who ? { agent_type: `toscanini-${who}`, agent_id: who } : {}), ...more })?.hookSpecificOutput.permissionDecisionReason ?? "";
  // `brief` is the task whose brief the agent was given. Without it there is no transcript. `noise` is a task that only the result of a tool names,
  // and `then` are more messages that name one, each with its role.
  here.says = (who, brief, { noise, then = [], by = "stop", session_id = session, from = ["start", "end"], id: agent_id = who } = {}) => {
    const path = join(home, "talk", "subagents", `agent-${agent_id}.jsonl`), one = { session_id, agent_type: `toscanini-${who}`, agent_id, ...(brief ? { transcript_path: join(home, "talk.jsonl") } : {}) };
    const line = (content, role = "user") => JSON.stringify({ type: role, message: { role, content } }), names = (id) => `Read .toscanini/runtime/tasks/${id}/briefs/${who}.md first`;
    if (brief) { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, [line(names(brief)), ...(noise ? [line([{ type: "tool_result", content: names(noise) }])] : []), ...then.map(([role, id]) => line([{ type: "text", text: names(id) }], role)), ""].join("\n")); }
    if (from.includes("start")) here.hook("SubagentStart", one);
    if (by === "handback" && from.includes("end")) here.hook("PostToolUse", { ...one, tool_name: "SubagentHandback", tool_input: { message: "VERDICT: APPROVE" } });
    else if (from.includes("end")) here.hook("SubagentStop", { ...one, last_assistant_message: "VERDICT: APPROVE", ...(brief ? { agent_transcript_path: path } : {}) });
  };
  here.seen = (at, id) => { const task = here.read(at, id); return [...new Set([...task.history.flatMap(({ results }) => results), ...Object.entries(task.results).map(([name, result]) => ({ agent: name, ...result }))].map(({ agent: name, witnessed }) => `${name}${witnessed ? "" : " not seen"}`))].join(); };
  return here;
}
const only = /only toscanini-dev changes code/;

for (const sub of ["", "apps/shop"]) test(`a task in a worktree is recorded and locked in a conversation opened in the main folder${sub && ", also of a project in a folder of its repository"}`, () => {
  const here = place({ sub }), tree = here.tree("w"), code = join(tree, "app.js"); here.begin();
  const id = here.start(tree, "login");
  assert.doesNotMatch(here.said, /Warning|hooks do not see/);
  assert.match(here.edit(code), /The task is in the spec step/);
  assert.match(here.no(tree, "done", "clerk", "approve", "ok", "--run", "a1"), /by itself/, "the hooks see this conversation");
  here.says("clerk", id); assert.equal(here.seen(tree, id), "clerk");
  here.task(tree, "next");
  assert.match(here.edit(code), only); assert.match(here.edit("app.js", null, { cwd: tree }), only, "the file counts, and not the folder of the conversation");
  assert.equal(here.edit(code, "dev"), ""); assert.equal(here.edit(join(tree, "new/deep.js"), "dev"), "");
  assert.match(here.edit(join(tree, ".toscanini/runtime/tasks", id, "task.json")), /keeps the record/);
  assert.match(here.edit(join(here.root, "app.js")), /no open task/);
  here.says("dev", id, { by: "handback" }); assert.equal(here.seen(tree, id), "clerk,dev");
});

test("what the hooks say about a task in another working copy works as it is written, from where the conversation is", () => {
  const here = place(), tree = here.tree("w", { at: join(realpathSync(mkdtempSync(join(tmpdir(), "toscanini-tree-"))), 'my "b" $HOME') }); here.begin(); here.start(tree, "login");
  const does = (text) => { const command = text.match(/toscanini (task next [^\n]*?--target "(?:\\.|[^"\\])*")/)[1], out = spawnSync("sh", ["-c", `"$NODE" "$CLI" ${command}`], { cwd: here.root, encoding: "utf8", env: { PATH: process.env.PATH, HOME: join(here.top, "home"), TOSCANINI_HOME: join(here.top, "home/.toscanini"), NODE: process.execPath, CLI: cli } }); assert.equal(out.status, 0, out.stderr); return out.stdout; };
  const wanted = `This is about ${tree}.`;
  for (const text of [here.edit(join(tree, "app.js")), here.hook("Stop").reason, here.begin("resume"), here.edit(join(here.root, "app.js")), here.no(here.root, "next")]) { const said = does(text); assert.match(said, /Step 1 of 3/); assert.ok(said.includes(wanted), said); }
  assert.ok(here.no(here.root, "done", "clerk", "approve", "ok", "--target", tree).includes(wanted));
  assert.doesNotMatch(here.task(tree, "next", "--target", "."), /This is about/);
});

test("the person is heard for a task in a worktree, and the conversation is sent back to it", () => {
  const here = place(), tree = here.tree("w"); here.begin(); const id = here.start(tree, "login");
  assert.deepEqual([1, 2, 3, 4].map(() => here.hook("Stop")?.decision ?? "ends"), ["block", "block", "block", "ends"]);
  here.task(tree, "without", "clerk", "cannot start");
  assert.equal(here.hook("Stop"), null, "it waits for the person");
  assert.match(here.no(tree, "answer", "yes", "--go-on"), /has not answered yet/);
  here.hook("PostToolUse", { tool_name: "AskUserQuestion", tool_response: { answers: { "Go on?": "Yes, go on" } } });
  assert.match(here.task(tree, "answer", "yes", "--go-on"), /Step 2 of 3/);
  assert.deepEqual(here.read(tree, id).answers.map(({ heard, wordsHere }) => [heard, wordsHere]), [[true, "Go on? Yes, go on"]]);
});

test("the task in the folder of the conversation says alone if the turn may end", () => {
  const here = place(), tree = here.tree("w"); here.begin(); here.start(tree, "two"); here.start(here.root, "one");
  here.task(tree, "ask", "Which one?"); assert.match(here.hook("Stop").reason, /"one"/);
  here.task(here.root, "ask", "Which one?"); here.task(tree, "next"); assert.equal(here.hook("Stop"), null);
});

test("with the same agent pending in two working copies, a verdict goes only to the task of its brief", () => {
  for (const both of [false, true]) {
    const here = place(), tree = here.tree("w"), other = both ? here.tree("v") : here.root; here.begin();
    const one = here.start(other, "one"), two = here.start(tree, "two");
    here.says("clerk", two, { noise: one });
    assert.deepEqual([here.seen(other, one), here.seen(tree, two)], ["", "clerk"]);
    here.says("clerk", two, { from: ["end"] });
    assert.equal(here.seen(other, one), "", "the same agent ends again");
    here.says("clerk", one, { by: "handback" });
    assert.deepEqual([here.seen(other, one), here.seen(tree, two)], ["clerk", "clerk"]);
  }
});

test("when nothing tells whose a verdict is, no task gets it, and the person decides", () => {
  const here = place(), trees = ["a", "b"].map((name) => here.tree(name)); here.begin(); const ids = trees.map((at, n) => here.start(at, `t${n}`)), now = (of) => trees.map((at, n) => of(here.read(at, ids[n])));
  here.says("clerk", null, { from: ["start"] });
  assert.deepEqual(now(({ running }) => Object.values(running).map(({ agent: who }) => who)), [[null], [null]]); assert.equal(here.hook("Stop"), null, "somebody works");
  here.says("clerk", null, { from: ["end"] });
  assert.deepEqual(now(({ results, running }) => [results, running]), [[{}, {}], [{}, {}]]);
  assert.match(here.hook("Stop").reason, /is not finished/);
  assert.match(here.task(trees[0], "without", "clerk", "it ran and was not seen"), /goes on without clerk/);
  assert.equal(here.hook("Stop"), null, "one question is enough to end the turn");
  here.says("clerk", ids[1], { from: ["start"] }); here.says("clerk", null, { from: ["end"] });
  assert.deepEqual(trees.map((at, n) => here.seen(at, ids[n])), ["", "clerk"], "its start told whose it is"); assert.deepEqual(now(({ running }) => running), [{}, {}]);
});

test("the verdict of an agent whose worktree is gone stays out of the task of the main folder", () => {
  const here = place(), tree = here.tree("w"); here.begin(); const one = here.start(here.root, "one"), two = here.start(tree, "two");
  rmSync(tree, { recursive: true }); here.says("clerk", two);
  const { results, running } = here.read(here.root, one); assert.deepEqual([results, running], [{}, {}]);
  here.says("clerk", one); assert.equal(here.seen(here.root, one), "clerk");
});

test("two conversations have each their own task, and one does not stop the other", () => {
  const here = place(), [a, b] = ["a", "b"].map((name) => here.tree(name)); for (const session_id of ["s1", "s2"]) here.begin("startup", { session_id });
  const one = here.start(a, "one"), two = here.start(b, "two", "s2");
  here.says("clerk", two, { session_id: "s2" });
  assert.deepEqual([here.seen(a, one), here.seen(b, two)], ["", "clerk"]);
  assert.equal(here.edit(join(b, "app.js")), ""); assert.match(here.edit(join(b, "app.js"), null, { session_id: "s2" }), /spec step/);
  assert.match(here.no(b, "next"), /another conversation, session s2/);
});

test("a task that is over in one working copy leaves the one in the other alone", () => {
  const here = place(), tree = here.tree("w"); here.begin(); const one = here.start(here.root, "one"); here.task(here.root, "cancel", "no");
  const two = here.start(tree, "two"); here.says("clerk", two); here.task(tree, "next");
  assert.equal(here.seen(tree, two), "clerk"); assert.match(here.edit(join(tree, "app.js")), only); assert.equal(here.read(here.root, one).status, "cancelled");
  here.task(tree, "cancel", "no");
  assert.match(here.edit(join(tree, "app.js")), /no open task \(the last one is finished\)/, "as in the main folder");
  const said = here.task(tree, "skip", "small"); assert.match(said, /works without the flow/); assert.equal(here.edit(join(tree, "app.js")), "");
});

test("a skip is for one working copy, and says what is still open in another", () => {
  const here = place(), tree = here.tree("w"); here.begin(); here.start(tree, "login");
  assert.match(here.task(here.root, "skip", "small"), /"login", in [^\n]*w, is still open[^\n]*toscanini task skip "<their reason>" --session s1 --target "[^"\n]*w"/);
  assert.equal(here.edit(join(here.root, "app.js")), ""); assert.match(here.edit(join(tree, "app.js")), /spec step/);
  assert.match(here.no(here.root, "next"), /by this conversation: "login"[^\n]*only if the person asks/);
});

test("a worktree inside the main folder is judged by its own task, and without one by the main folder", () => {
  const here = place(), tree = here.tree("w", { at: join(here.root, ".claude/worktrees/w") }), code = join(tree, "app.js"); here.begin();
  assert.match(here.edit(code), /no open task/);
  here.task(tree, "skip", "small"); assert.equal(here.edit(code), ""); assert.match(here.edit(join(here.root, "app.js")), /no open task/);
  const id = here.start(tree, "login"); here.says("clerk", id); here.task(tree, "next");
  assert.match(here.edit(code), only); assert.equal(here.edit(code, "dev"), "");
});

test("one edit with files of two working copies is refused when one of them refuses", () => {
  const here = place(), tree = here.tree("w"); here.begin(); const id = here.start(tree, "login"); here.says("clerk", id); here.task(tree, "next");
  const patch = (...files) => here.edit(undefined, "dev", { tool_input: { command: files.map((file) => `*** Update File: ${file}`).join("\n") } });
  assert.equal(patch(join(tree, "app.js")), ""); assert.match(patch(join(tree, "app.js"), join(here.root, "app.js")), /no open task/);
});

test("a record that cannot be read in one working copy stops only what is there", () => {
  const here = place(), tree = here.tree("w"); here.begin(); const one = here.start(here.root, "one"), two = here.start(tree, "two");
  writeFileSync(join(tree, ".toscanini/runtime/tasks", two, "task.json"), '{"id":"other"}');
  here.says("clerk", one); assert.equal(here.seen(here.root, one), "clerk");
  assert.match(here.edit(join(tree, "app.js")), /cannot tell which task/); assert.match(here.hook("Stop").reason, /"one"/);
});

test("a conversation opened in one worktree works on a task in another, or in the main folder", () => {
  const here = place(), tree = here.tree("w"), other = here.tree("v"); here.opened = other; here.begin();
  for (const [at, title] of [[tree, "one"], [here.root, "two"]]) { const id = here.start(at, title); here.says("clerk", id); assert.equal(here.seen(at, id), "clerk"); assert.match(here.edit(join(at, "app.js")), /spec step|only toscanini-dev/); here.task(at, "cancel", "no"); }
});

test("a task with no session is taken only in the folder of the conversation, and not while it has one of its own", () => {
  const here = place(), tree = here.tree("w"); here.begin(); const free = here.start(tree, "free", "");
  here.says("clerk", free); here.hook("UserPromptSubmit", { prompt: "hi" }); here.hook("Stop");
  assert.equal(here.read(tree, free).session, null); assert.equal(here.edit(join(tree, "app.js")), "");
  const own = here.start(here.root, "own", ""), mine = here.start(here.tree("v"), "mine"); here.hook("UserPromptSubmit", { prompt: "hi" }); here.says("clerk", mine); here.hook("Stop");
  assert.equal(here.read(here.root, own).session, null);
});

test("a clone, or a worktree without a flow, is not a working copy of the project", () => {
  const here = place(), clone = join(here.top, "clone"), bare = here.tree("old", { from: "bare" }); mkdirSync(join(bare, ".toscanini/runtime/sessions"), { recursive: true }); writeFileSync(join(bare, ".toscanini/runtime/sessions/s1.json"), '{"task":"20270101-100000-old","seen":"2027-01-01T10:00:00.000Z"}'); here.git("clone", "-q", here.root, clone); here.begin();
  const id = here.start(clone, "login"); assert.match(here.said, /hooks do not see this conversation/);
  here.says("clerk", id); assert.equal(here.seen(clone, id), ""); assert.equal(here.edit(join(clone, "app.js")), ""); assert.equal(here.edit(join(bare, "app.js")), "");
  const unknown = here.start(here.root, "own", "s9"); assert.match(here.said, /hooks do not see this conversation/); assert.equal(here.seen(here.root, unknown), "");
  here.task(clone, "done", "clerk", "approve", "ok", "--run", "a1"); assert.equal(here.seen(clone, id), "clerk not seen");
});

test("in Codex too, where nothing says whose brief an agent has", () => {
  const here = place(), tree = here.tree("w"); here.tool = "codex"; here.begin(); const id = here.start(tree, "login");
  here.says("clerk"); assert.equal(here.seen(tree, id), "clerk");
});

/** Every way the clerk of a task can end: with what it was told or without, by its stop or by handing back. */
const WAYS = [["the order", "stop"], ["the order", "handback"], ["no order", "stop"], ["no order", "handback"]];
for (const [known, by] of WAYS) test(`an agent of a task that is over gives no verdict to the next one, with ${known} and a ${by}`, () => {
  for (const [first, second, over] of [["w", "w", "cancel"], ["root", "w", "cancel"], ["root", "w", "skip"], ["root", "root", "cancel"], ["w", "root", "cancel"]]) {
    const here = place(), at = { root: here.root, w: here.tree("w") }; here.begin();
    const one = here.start(at[first], "one"), brief = known === "the order" ? one : null; here.says("clerk", brief, { from: ["start"] }); here.task(at[first], over, "no");
    const before = here.read(at[first], one), two = here.start(at[second], "two"); here.says("clerk", brief, { by, from: ["end"] });
    assert.deepEqual([here.seen(at[second], two), here.read(at[first], one)], ["", before], `${first}, ${second}, ${over}`);
    // The one of the new task counts.
    here.says("clerk", brief && two, { by, id: "c2" }); assert.equal(here.seen(at[second], two), "clerk", `${first}, ${second}, ${over}`);
  }
});

test("an agent that started while its task was the only one open counts for it, also when another one starts meanwhile", () => {
  const here = place(), tree = here.tree("w"); here.begin(); const one = here.start(here.root, "one"); here.says("clerk", null, { from: ["start"] });
  const two = here.start(tree, "two"); here.says("clerk", null, { from: ["end"] });
  assert.deepEqual([here.seen(here.root, one), here.seen(tree, two)], ["clerk", ""]);
});

test("an agent that started when two tasks were open is of neither, also when only one is left at its end", () => {
  const here = place(), tree = here.tree("w"); here.begin(); here.start(here.root, "one"); const two = here.start(tree, "two"); here.says("clerk", null, { from: ["start"] });
  here.task(here.root, "cancel", "no"); here.says("clerk", null, { from: ["end"] }); assert.equal(here.seen(tree, two), "");
});

test("an agent that started before the task was of this conversation counts after it is taken", () => {
  const here = place(), tree = here.tree("w"); here.begin(); const one = here.start(tree, "one", "other"); here.says("clerk", null, { from: ["start"] });
  here.task(tree, "take", one); here.says("clerk", null, { from: ["end"] }); assert.equal(here.seen(tree, one), "clerk");
});

test("with a record that cannot be read in one folder, an agent that nothing places is not of the other one", () => {
  for (const [broken, good] of [["root", "w"], ["w", "root"]]) for (const what of ["task", "session"]) {
    const here = place(), at = { root: here.root, w: here.tree("w") }; here.begin(); const one = here.start(at[broken], "one"), two = here.start(at[good], "two");
    writeFileSync(join(at[broken], ".toscanini/runtime", what === "task" ? `tasks/${one}/task.json` : "sessions/s1.json"), "{");
    here.says("clerk"); assert.equal(here.seen(at[good], two), "", `${broken}, ${what}`);
    here.says("clerk", two); assert.equal(here.seen(at[good], two), "clerk", `${broken}, ${what}`);
  }
});

test("an agent that nobody can place changes nothing in a task that is over", () => {
  const here = place(), tree = here.tree("w"); here.begin(); const one = here.start(here.root, "one"); here.task(here.root, "cancel", "no"); const two = here.start(tree, "two"); here.task(tree, "cancel", "no");
  const before = [here.read(here.root, one), here.read(tree, two)]; here.says("clerk", two, { from: ["start"] }); here.says("clerk", null, { from: ["start"], id: "c2" });
  assert.deepEqual([here.read(here.root, one), here.read(tree, two)], before);
});

test("the last order of an agent counts, only an order does, and one with the briefs of two open tasks tells nothing", () => {
  const here = place(), tree = here.tree("w"); here.begin(); const one = here.start(here.root, "one"), two = here.start(tree, "two"), got = () => [here.seen(here.root, one), here.seen(tree, two)];
  here.says("clerk", [one, two].join("/briefs/clerk.md and .toscanini/runtime/tasks/")); assert.deepEqual(got(), ["", ""]);
  here.says("clerk", one, { then: [["user", two], ["assistant", one]] }); assert.deepEqual(got(), ["", "clerk"]);
});

test("where the conversation only has a skip, a task with no session is not taken", () => {
  const here = place(), tree = here.tree("w"); here.begin(); here.task(tree, "skip", "small"); const free = here.start(tree, "free", "");
  assert.equal(here.edit(join(tree, "app.js")), ""); assert.equal(here.read(tree, free).session, null);
});

test("a record of the conversation that cannot be read in a worktree refuses the edit there, and the refusal repairs it", () => {
  const here = place(), tree = here.tree("w"), file = join(tree, "app.js"); here.begin(); const id = here.start(tree, "login"), one = here.start(here.root, "one"); writeFileSync(join(tree, ".toscanini/runtime/sessions/s1.json"), "{");
  const said = here.edit(file), [, command] = said.match(/left open: "login" \((toscanini task take [^)]*)\)/); assert.ok(command.endsWith(`--target "${tree}"`), said);
  assert.match(here.begin("resume"), /"one" is open/); assert.match(here.no(here.root, "start", "x", "--type", "feature"), /still open/);
  here.task(here.root, "take", id, "--target", tree); assert.match(here.edit(file), /spec step/); assert.equal(here.read(here.root, one).status, "open");
});

test("what the person writes while two tasks wait is kept in both, also when one of them cannot keep it", () => {
  const here = place(), tree = here.tree("w"); here.begin(); const ids = [[here.root, here.start(here.root, "one")], [tree, here.start(tree, "two")]], heard = () => ids.map(([at, id]) => here.read(at, id).heard);
  for (const [at] of ids) here.task(at, "without", "clerk", "cannot start");
  here.hook("UserPromptSubmit", { prompt: "yes, both" }); assert.deepEqual(heard(), [["yes, both"], ["yes, both"]]);
  const log = join(here.root, ".toscanini/runtime/events.jsonl"); renameSync(log, `${log}.old`); symlinkSync(join(here.top, "away"), log);
  const out = here.run(here.root, ["hook", "claude"], JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: "s1", cwd: here.root, prompt: "again" }), { CLAUDE_PROJECT_DIR: here.root });
  assert.notEqual(out.status, 0); assert.match(out.stderr, /events\.jsonl" is a link/); assert.deepEqual(heard(), [["yes, both"], ["yes, both", "again"]]);
});

test("with tasks in two worktrees, the conversation is sent back three times in a row and not six", () => {
  const here = place(), [a, b] = ["a", "b"].map((name) => here.tree(name)); here.begin(); here.start(a, "one"); const two = here.start(b, "two");
  // The newest, whatever the order of the folders.
  const file = join(b, ".toscanini/runtime/tasks", two, "task.json"); writeFileSync(file, JSON.stringify({ ...here.read(b, two), started: "2099-01-01T00:00:00.000Z" }));
  assert.deepEqual([1, 2, 3, 4, 5].map(() => here.hook("Stop")?.reason.match(/"(\w+)"/)[1] ?? "ends"), ["two", "two", "two", "ends", "ends"]);
});

test("an invented session is no way around the hooks in a worktree either", () => {
  const here = place(), tree = here.tree("w"); here.begin(); here.task(tree, "start", "fake", "--type", "feature", "--session", "fake");
  for (const args of [["done", "clerk", "approve", "ok", "--run", "a1"], ["without", "clerk", "cannot start"]]) assert.match(here.no(tree, ...args, "--session", "fake"), /This conversation is s1[^\n]*toscanini task take \S+ --session s1/);
  assert.match(here.no(tree, "skip", "small", "--session", "fake2"), /This conversation is s1, not fake2/);
});

test("who saw a conversation is found in any working copy, past the ones that know it and did not", () => {
  const here = place(), [a, b, c, d] = ["a", "b", "c", "d"].map((name) => here.tree(name)), at = (tree) => join(tree, ".toscanini/runtime/sessions/s1.json"); here.opened = d; here.begin();
  for (const [tree, text] of [[a, '{"task":null}'], [b, "{"]]) { mkdirSync(join(at(tree), ".."), { recursive: true }); writeFileSync(at(tree), text); }
  // One that keeps its record in another place has none that counts.
  const away = here.tree("aa"); mkdirSync(join(here.top, "away")); symlinkSync(join(here.top, "away"), join(away, ".toscanini/runtime"));
  here.start(c, "login"); assert.doesNotMatch(here.said, /Warning|hooks do not see/); assert.match(here.no(c, "done", "clerk", "approve", "ok", "--run", "a1"), /by itself/);
  assert.equal(here.edit(join(away, "app.js")), "", "as where the conversation has nothing");
  // Started for this conversation from one that no hook saw.
  const other = here.run(here.root, ["task", "start", "x", "--type", "feature", "--session", "s1"], "", { CLAUDE_CODE_SESSION_ID: "s9" }); assert.equal(other.status, 0, other.stderr); assert.doesNotMatch(other.stdout, /Warning/);
});

test("only what is open in another working copy is named, each command with one folder", () => {
  const here = place(), [a, b] = ["a", "b"].map((name) => here.tree(name)); here.begin(); here.start(a, "one"); here.task(a, "cancel", "no"); const two = here.start(b, "two");
  for (const said of [here.begin("resume"), here.no(here.root, "next"), here.edit(join(here.root, "app.js")), here.task(here.root, "skip", "small")]) { assert.match(said, /"two"/); assert.doesNotMatch(said, /"one"/); }
  const said = here.edit(join(a, "app.js")); assert.ok(said.includes(`toscanini task next --session s1 --target "${b}")`), said); assert.ok(said.includes(`--type <type> --session s1 --target "${a}".`), said);
  assert.doesNotMatch(said, /--target "[^"]*" --target/); assert.ok(two);
});

test("an agent told to read the brief of a task with no session counts only for that one", () => {
  const here = place(); here.begin(); const own = here.start(here.root, "own"), free = here.start(here.root, "free", ""); here.says("clerk", free);
  assert.deepEqual([here.seen(here.root, own), here.seen(here.root, free), here.read(here.root, free).session], ["", "", null]);
  const other = place(); other.begin(); const one = other.start(other.root, "one", ""); other.says("clerk", one);
  assert.deepEqual([other.seen(other.root, one), other.read(other.root, one).session], ["clerk", "s1"], "with no task of its own, the conversation takes it");
});

test("the start of an agent is for the task that the conversation took with it, and a new start takes the place of the old one", () => {
  const here = place(); here.begin(); here.start(here.root, "one", ""); here.says("clerk", null, { from: ["start"] }); here.task(here.root, "cancel", "no");
  const two = here.start(here.root, "two"); here.says("clerk", null, { from: ["end"] }); assert.equal(here.seen(here.root, two), "");
  here.task(here.root, "cancel", "no"); here.says("clerk", null, { from: ["start"] });
  const three = here.start(here.root, "three"); here.says("clerk", null, { from: ["end"] }); assert.equal(here.seen(here.root, three), "clerk", "it started again with no task open");
});

test("the start of an agent leaves a record that cannot be read as it is", () => {
  const here = place(), tree = here.tree("w"); here.begin(); here.start(here.root, "one"); const file = join(here.root, ".toscanini/runtime/sessions/s1.json"); writeFileSync(file, "{");
  const two = here.start(tree, "two"); here.says("clerk", two, { from: ["start"] }); assert.equal(readFileSync(file, "utf8"), "{");
});

test("a conversation keeps its newest 200 starts", () => {
  const here = place(); here.begin(); const id = here.start(here.root, "one"), file = join(here.root, ".toscanini/runtime/sessions/s1.json"), known = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...known, agents: Object.fromEntries(Array.from({ length: 200 }, (_, at) => [`a${at}`, ["old"]])) })); here.says("clerk", null, { from: ["start"] });
  const { agents, ...rest } = JSON.parse(readFileSync(file, "utf8")), names = Object.keys(agents);
  assert.deepEqual([names.length, names[0], names.at(-1), agents.clerk], [200, "a1", "clerk", [id]]); assert.deepEqual(rest, known);
});

test("a folder where nothing can be written does not stop the others from knowing that somebody works", () => {
  const here = place(), tree = here.tree("w"); here.begin(); const one = here.start(here.root, "one"), two = here.start(tree, "two"), log = join(here.root, ".toscanini/runtime/events.jsonl"); renameSync(log, `${log}.old`); symlinkSync(join(here.top, "away"), log);
  here.says("clerk", null, { from: ["start"] });
  assert.deepEqual([here.read(here.root, one).running, Object.keys(here.read(tree, two).running)], [{}, ["clerk"]]);
});

test("what `task next` and `task done` say when a verdict did not count works as it is written", () => {
  const advice = /as a new subagent that reads its brief first\. One that already worked for another task may not count\./, told = (here, at) => [here.task(at, "next"), here.no(at, "done", "clerk", "approve", "ok", "--run", "a1")];
  // The same subagent goes on, with no new start and nothing that shows its orders.
  const here = place(); here.begin(); here.start(here.root, "one"); here.says("clerk", null, { from: ["start"] }); here.task(here.root, "cancel", "no");
  const two = here.start(here.root, "two"); here.says("clerk", null, { from: ["end"] }); assert.equal(here.seen(here.root, two), "");
  for (const said of told(here, here.root)) { assert.match(said, advice); assert.match(said, /that does not help[^\n]*toscanini task without (clerk|<agent>) "<why>" --session s1/); assert.doesNotMatch(said, /cannot be read|left open/); }
  here.says("clerk", null, { id: "c2" }); assert.equal(here.seen(here.root, two), "clerk");
  // With the person, when nothing helps.
  const both = place(), tree = both.tree("w"); both.begin(); both.start(both.root, "one"); both.start(tree, "two"); both.says("clerk"); both.says("clerk", null, { id: "c2" });
  assert.match(both.task(tree, "without", "clerk", "its verdict does not count"), /goes on without clerk/);
});

/** What can be wrong in a record, and the state of the task it is about. */
const DAMAGE = { session: () => "{", task: () => "{", value: (text) => JSON.stringify({ ...JSON.parse(text), base: "main" }) };
for (const bad of ["main folder", "worktree"]) for (const [what, harm] of Object.entries(DAMAGE)) test(`a damaged record in the ${bad} (${what}) is moved away as it is written, nothing is lost, and the next agent counts`, () => {
  for (const state of ["open", "finished", "skipped"]) {
    const here = place(), tree = here.tree("w"), [there, good] = bad === "worktree" ? [tree, here.root] : [here.root, tree], why = `${what}, ${state}`; here.begin();
    const one = here.start(there, "one"), folder = join(there, ".toscanini/runtime/tasks", one), record = join(folder, "task.json");
    if (state === "finished") { for (const who of ["clerk", "dev", "rev"]) { here.says(who, one); here.task(there, "next"); } assert.equal(here.read(there, one).status, "finished"); }
    if (state === "skipped") here.task(there, "skip", "small");
    // Only what this conversation left is named, the ones of others are not.
    here.start(there, "other", "s9");
    const session = join(there, ".toscanini/runtime/sessions/s1.json"), file = what === "session" ? session : record, files = () => readdirSync(folder, { recursive: true }).filter((name) => name !== "task.json").map((name) => [name, statSync(join(folder, name)).isFile() && readFileSync(join(folder, name), "utf8")]);
    const two = here.start(good, "two"), hurt = harm(readFileSync(file, "utf8")), before = files(); writeFileSync(file, hurt); here.says("clerk");
    // A task that the conversation left is not looked at, so a damage there stops nobody.
    if (what !== "session" && state === "skipped") { assert.equal(here.seen(good, two), "clerk", why); assert.doesNotMatch(here.task(good, "next"), /cannot be read/); continue; }
    assert.equal(here.seen(good, two), "", why);
    const said = here.task(good, "next"), advice = said.match(/^If an agent ended and its verdict did not count, move "([^"]*)", which cannot be read, out of \.toscanini\/runtime and keep it\. Then start it as a new subagent that reads its brief first\.[^\n]*$/m);
    assert.equal(advice?.[1], file, said);
    const left = what === "session" && state !== "finished" ? `This conversation left open: "one" (toscanini task take ${one} --session s1 --target "${there}"). Go on with it only if the person asks.` : "";
    assert.equal(said.match(/This conversation left open[^\n]*?asks\./)?.[0] ?? "", left, why); assert.doesNotMatch(said, /delete/i);
    // Where the folder of the conversation does not say anymore that it was seen, a run can be named too.
    if (!(what === "session" && bad === "main folder")) assert.ok(here.no(good, "done", "clerk", "approve", "ok", "--run", "a1").includes(`If it did not run yet, start it. If it ended, move "${file}", which`), why);
    const kept = join(here.top, "kept.json"); renameSync(file, kept);
    assert.doesNotMatch(here.task(good, "next"), /cannot be read/); here.says("clerk", null, { id: "c2" }); assert.equal(here.seen(good, two), "clerk", why);
    assert.deepEqual(files(), before); assert.ok(before.some(([name]) => name === "briefs/clerk.md") && (state !== "finished" || before.some(([name]) => name === "report.md"))); assert.equal(readFileSync(kept, "utf8"), hurt);
    // The task that is still there can be taken, when the person asks for it.
    if (left) { here.task(good, "cancel", "no"); here.task(good, ...left.match(/task take \S+ --session s1/)[0].split(" ").slice(1), "--target", there); here.says("clerk", one, { id: "c3" }); assert.equal(here.seen(there, one), "clerk", why); }
  }
});

test("of several tasks that a conversation left where its record is damaged, each is named, the newest last", () => {
  const here = place(), tree = here.tree("w"); here.begin(); const ids = ["one", "two"].map((title) => { const id = here.start(tree, title); here.task(tree, "skip", "small"); return id; }); here.start(here.root, "three");
  writeFileSync(join(tree, ".toscanini/runtime/sessions/s1.json"), "{"); const said = here.task(here.root, "next"), at = ids.map((id) => said.indexOf(`toscanini task take ${id} --session s1 --target "${tree}"`)); assert.ok(at[0] > 0 && at[1] > at[0], said);
});

test("a task that cannot be used says to move its file away, and then a new one starts where it was", () => {
  const here = place(); here.begin(); const id = here.start(here.root, "one"), name = `.toscanini/runtime/tasks/${id}/task.json`, file = join(here.root, name); writeFileSync(file, DAMAGE.value(readFileSync(file, "utf8")));
  for (const said of [here.edit(join(here.root, "app.js")), here.no(here.root, "next"), here.no(here.root, "start", "two", "--type", "feature")]) assert.ok(said.includes(`${name} cannot be used: it is not the task of its folder. Move that file out of .toscanini/runtime, keep it, and start the task again.`), said);
  renameSync(file, join(here.top, "kept.json")); const two = here.start(here.root, "two"); here.says("clerk", two); assert.equal(here.seen(here.root, two), "clerk"); assert.ok(readdirSync(join(here.root, ".toscanini/runtime/tasks", id)).includes("briefs"));
});

/** The folder with what Toscanini keeps, or a part of it, becomes a link out of the project. */
const linkAway = (here, at, name) => { const from = join(at, ".toscanini/runtime", name), to = join(here.top, `away-${name}`); renameSync(from, to); symlinkSync(to, from); };

test("a folder whose tasks cannot be listed stops no command and no hook in another one", () => {
  for (const name of ["tasks", "sessions"]) for (const bad of ["worktree", "main folder"]) {
    const here = place(), tree = here.tree("w"), [there, good] = bad === "worktree" ? [tree, here.root] : [here.root, tree], why = `${name}, ${bad}`; here.begin();
    here.start(there, "one"); const two = here.start(good, "two"); linkAway(here, there, name);
    const said = here.task(good, "next"); assert.match(said, /Step 1 of 3/, why); assert.doesNotMatch(said, /"one"/, why);
    // Where the folder that saw the conversation cannot be read, the run can be told.
    if (name === "tasks" || bad === "worktree") assert.match(here.no(good, "done", "clerk", "approve", "ok", "--run", "a1"), /has not seen one that counts here/, why);
    assert.match(here.edit(join(good, "app.js")), /spec step/, why); assert.match(here.hook("Stop").reason, /"two"/, why);
    // An agent told about a task that is nowhere starts and ends, and the next one counts.
    here.says("clerk", "20200101-000000-gone", { id: "c1" }); assert.deepEqual(here.read(good, two).running, {}, why);
    here.says("clerk", two, { id: "c2" }); assert.equal(here.seen(good, two), "clerk", why);
    assert.match(here.task(good, "skip", "small"), /works without the flow/, why);
  }
});

test("two damaged folders at once are both named", () => {
  const here = place(), files = ["a", "b"].map((name) => { const tree = here.tree(name); here.start(tree, name); return join(tree, ".toscanini/runtime/sessions/s1.json"); }); here.begin(); here.start(here.root, "mine");
  for (const file of files) writeFileSync(file, "{");
  const said = here.task(here.root, "next"); assert.ok(said.includes(`did not count, move "${files[0]}" and "${files[1]}", which cannot be read, out of`), said);
});

test("where no hook sees the conversation and nothing is damaged, nothing is said of a verdict that did not count", () => {
  const here = place(), tree = here.tree("w"); here.start(tree, "one"); const said = here.task(tree, "next");
  assert.match(said, /--run <id of its run>[\s\S]*If an agent cannot run, the person decides/); assert.doesNotMatch(said, /did not count/);
});
