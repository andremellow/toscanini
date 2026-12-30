// One flow for each type of work: what a person sees when some types of a project use another flow.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { lookout } from "../scripts/flow/arrive.mjs";
import { parsed } from "../scripts/flow/common.mjs";
import { apply, flowDigest, plan, projectConfig, readFlow, readLock, unusedIn } from "../scripts/flow/project.mjs";
import { account, agent, computer, flowOf, known, opened, read, UNSEEN } from "./computer.mjs";

const TYPES = [["feature", "New feature"], ["small-fix", "Small fix"], ["bug-fix", "Bug fix"], ["production-bug", "Production bug"]].map(([id, name]) => ({ id, name }));
const typed = (flow, types = TYPES) => ({ ...flow, types });
const MAIN = typed(flowOf("Mine", "Do dev.")), HUNT = typed(flowOf("Bug hunt", "Hunt it."));

/** Every file under a folder with its text, without what a task writes and what Git keeps. */
function filesIn(root, at = "") {
  return Object.fromEntries(readdirSync(join(root, at)).flatMap((name) => {
    const path = at ? `${at}/${name}` : name;
    if ([".git", ".toscanini/runtime"].includes(path)) return [];
    return statSync(join(root, path)).isDirectory() ? Object.entries(filesIn(root, path)) : [[path, read(root, path)]];
  }));
}
const second = (root) => Object.keys(filesIn(root)).filter((path) => path.startsWith(".toscanini/flows/") || /toscanini-[a-z-]+--/.test(path)).sort();
/** The person chooses flows for some types, by the name of each flow, as the page of the project saves it. */
function choose(here, root, others, more = {}) {
  here.studio((store) => {
    const project = store.projectAt(root), flows = store.flows([]).items;
    store.saveProject(project.id, { ...project, others: others.map(([flow, ...types]) => { const { id, rev, project: _, ...base } = flows.find(({ name }) => name === flow); return project.others?.find((other) => other.flow === id) ? { ...project.others.find((other) => other.flow === id), types } : { types, flow: id, base, changes: { agents: {}, added: [] } }; }), ...more }, project.rev);
  });
}
/** A project of Studio where Bug fix and Production bug use another flow, with its files written. */
function hunting(main = MAIN, hunt = HUNT, ...types) {
  const here = known(main);
  here.studio((store) => store.createFlow(hunt));
  choose(here, here.root, [[hunt.name, ...(types.length ? types : ["bug-fix", "production-bug"])]]);
  here.ok(here.root, "update");
  return here;
}
const others = (root) => (readFlow(root).others ?? []).map(({ types, flow }) => [flow.name, ...types]);

// ---- with one flow

/** The version before the flows for a type, or null where Git does not have it. */
function before(commit) {
  if (spawnSync("git", ["cat-file", "-e", `${commit}^{commit}`]).status) return null;
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "toscanini-before-")));
  const packed = spawnSync("git", ["archive", "--format=tar", commit], { maxBuffer: 200_000_000 });
  assert.equal(spawnSync("tar", ["-xf", "-", "-C", folder], { input: packed.stdout }).status, 0);
  if (existsSync("node_modules")) symlinkSync(resolve("node_modules"), join(folder, "node_modules"));
  // The next release has another number, and this is how a computer knows that the files are of an earlier one.
  writeFileSync(join(folder, "VERSION"), "0.10.0\n");
  return join(folder, "scripts/toscanini.mjs");
}
const BEFORE = "af0fda2", old = before(BEFORE), skip = old ? false : `the commit ${BEFORE} is not here`;
/** Runs the version before, with the data of this computer. */
const byOld = (here, cwd, ...args) => { const out = spawnSync(process.execPath, ["--import", resolve("tests/offline.mjs"), old, ...args], { cwd, encoding: "utf8", env: here.env }); assert.equal(out.status, 0, out.stderr + out.stdout); return out.stdout; };
const skill = { source: "catalog", id: "catalog:addyosmani/agent-skills/skills/spec-driven-development", title: "Spec-driven development", repo: "addyosmani/agent-skills", path: "skills/spec-driven-development", sha: "702dac3bb2282d8c88c003acb15070e21331cd08" };
const RICH = typed({ ...flowOf("Mine"), about: "How we work.", bench: [agent("spare")], steps: [
  { id: "build", name: "Build", kind: "build", mode: "together", after: { text: "Look again.", check: "npm run lint" }, agents: [agent("dev", { edits: true, skill })] },
  { id: "review", name: "Review", kind: "review", mode: "together", approval: true, agents: [agent("rev", { when: { skips: ["small-fix"] }, rules: [{ level: "block", text: "Be fair." }] }), agent("api-security")] },
] });

test("types 1: with one flow, what the version before wrote stays as it is, and nobody is asked", { skip }, () => {
  for (const types of [null, ["feature", "bug-fix", "production-bug"]]) {
    const here = computer(), root = here.repository("shop", null);
    here.studio((store) => store.createFlow(RICH));
    byOld(here, root, "init", "--flow", "Mine", "--yes");
    if (types) { here.studio((store) => { const project = store.projectAt(root); store.saveProject(project.id, { ...project, types }, project.rev); }); byOld(here, root, "update"); }
    const files = filesIn(root), memory = read(here.home, "applied.json"), version = (list) => ({ ...list, ".toscanini/lock.json": list[".toscanini/lock.json"].replace(/"toscanini": "[^"]*"/, "") });
    assert.match(here.ok(root, "update"), /^This project is up to date\.\n$|^ {2}update \.toscanini\/lock\.json\n$/);
    const said = here.task(root);
    assert.doesNotMatch(said, /Note:|different|choose/);
    here.talk(root);
    assert.deepEqual(version(filesIn(root)), version(files));
    assert.equal(read(here.home, "applied.json"), memory);
    assert.equal(existsSync(join(root, ".toscanini/flows")), false);
    // The version before reads the same back.
    assert.equal(byOld(here, root, "update"), "  update .toscanini/lock.json\n");
    assert.deepEqual(filesIn(root), files);
    // A new project gets the same files from both.
    const other = here.repository("two", null), third = here.repository("three", null);
    byOld(here, other, "init", "--flow", "Mine", "--yes"); here.ok(third, "init", "--flow", "Mine", "--yes");
    assert.deepEqual(version(filesIn(third)), version(filesIn(other)));
  }
});

test("types 1: the mark of a project with one flow is the one of the versions before", () => {
  const config = projectConfig({ flow: RICH, areas: [{ dir: "/", technology: "go" }], types: ["feature"], tests: [{ dir: "/", command: "go test" }] });
  assert.deepEqual([flowDigest(config), "others" in config, flowDigest({ ...config, others: [] })], ["ff25bd3375fd584211640120b25ec338916a7d0b36d532ea4c23b642e2e6d56c", false, "ff25bd3375fd584211640120b25ec338916a7d0b36d532ea4c23b642e2e6d56c"]);
  assert.equal(flowDigest(projectConfig({ flow: RICH })), "21cd44618d521954c4435528227854cc2d855d1a257eaf89543b724596e8eed8");
});

test("types 2: a type that is off stays off with one flow", () => {
  const here = known(MAIN);
  choose(here, here.root, [], { types: ["feature", "bug-fix", "production-bug"] });
  here.ok(here.root, "update");
  assert.deepEqual([readFlow(here.root).types, second(here.root)], [["feature", "bug-fix", "production-bug"], []]);
  const out = here.run(here.root, ["task", "start", "X", "--type", "small-fix"]);
  assert.equal(out.status, 1);
});

// ---- two sets of files

test("types 3, 4: a flow for two types has one set of files, apart from the main one", () => {
  const here = known(MAIN), first = filesIn(here.root);
  here.studio((store) => store.createFlow(HUNT));
  choose(here, here.root, [["Bug hunt", "production-bug", "bug-fix"]]);
  assert.match(here.ok(here.root, "update"), /create \.toscanini\/flows\/types\.json/);
  assert.deepEqual(second(here.root), [".claude/agents/toscanini-bug-fix--dev.md", ".claude/agents/toscanini-bug-fix--rev.md", ".codex/agents/toscanini-bug-fix--dev.toml", ".codex/agents/toscanini-bug-fix--rev.toml", ".toscanini/flows/bug-fix.md", ".toscanini/flows/lock.json", ".toscanini/flows/types.json"]);
  assert.deepEqual(others(here.root), [["Bug hunt", "bug-fix", "production-bug"]]);
  // Of the files of the main flow only the sentence in AGENTS.md changes.
  const now = filesIn(here.root);
  assert.deepEqual(Object.keys(first).filter((path) => now[path] !== first[path]), ["AGENTS.md"]);
  assert.match(now["AGENTS.md"], /The steps are in `\.toscanini\/flow\.md`\. Another flow is used for Bug fix and Production bug: "Bug hunt", in `\.toscanini\/flows\/bug-fix\.md`\. Toscanini chooses it by the type\.\n/);
  assert.match(now[".claude/agents/toscanini-bug-fix--dev.md"], /^---\nname: toscanini-bug-fix--dev\n[\s\S]*Hunt it\./);
  assert.match(now[".codex/agents/toscanini-bug-fix--dev.toml"], /^name = "toscanini_bug_fix__dev"\n/);
  assert.match(now[".toscanini/flows/bug-fix.md"], /^# Bug hunt\n[\s\S]*Types of work: Bug fix \(`bug-fix`\), Production bug \(`production-bug`\)\.\n[\s\S]*`toscanini-bug-fix--dev`/);
  assert.match(now[".toscanini/flow.md"], /Types of work: New feature/);
  // Each says the file that it was written from.
  assert.deepEqual([".toscanini/flow.md", ".toscanini/flows/bug-fix.md"].map((path) => now[path].match(/Written by Toscanini from (\S+)\./)[1]), ["flow.json", "types.json"]);
  // An earlier version takes out what is in its lock.json and not in the main flow.
  assert.doesNotMatch(now[".toscanini/lock.json"] + now[".toscanini/flow.json"], /flows\/|--|Bug hunt/);
  assert.equal(here.ok(here.root, "update"), "This project is up to date.\n");
  assert.match(here.ok(here.root, "doctor"), /Everything is in place|ok/i);
});

test("types 5: the files stay until the last type leaves the flow, and then there is nothing of it", () => {
  const here = hunting(), clean = (() => { const one = known(MAIN); return filesIn(one.root); })();
  choose(here, here.root, [["Bug hunt", "production-bug"]]);
  here.ok(here.root, "update");
  assert.deepEqual([others(here.root), second(here.root).filter((path) => /bug-fix/.test(path)), existsSync(join(here.root, ".claude/agents/toscanini-production-bug--dev.md"))], [[["Bug hunt", "production-bug"]], [], true]);
  choose(here, here.root, []);
  here.ok(here.root, "update");
  assert.equal(existsSync(join(here.root, ".toscanini/flows")), false);
  assert.deepEqual(filesIn(here.root), clean);
});

test("types: a flow that says the same as the main one, or as another one, is not one more in the project", () => {
  const here = known(MAIN);
  here.studio((store) => { store.createFlow(HUNT); store.createFlow(HUNT); store.createFlow(MAIN); });
  here.studio((store) => {
    const project = store.projectAt(here.root), flows = store.flows([]).items, [a, b] = flows.filter(({ name }) => name.startsWith("Bug hunt")), same = flows.find(({ id, name }) => name.startsWith("Mine") && id !== project.flow);
    const place = ({ id, rev, project: _, ...base }, name, ...types) => ({ types, flow: id, base: { ...base, name }, changes: { agents: {}, added: [] } });
    store.saveProject(project.id, { ...project, others: [place(a, "Bug hunt", "production-bug"), place(b, "Bug hunt", "bug-fix"), place(same, "Mine", "small-fix")] }, project.rev);
  });
  here.ok(here.root, "update");
  assert.deepEqual(others(here.root), [["Bug hunt", "bug-fix", "production-bug"]]);
  assert.equal(here.ok(here.root, "update"), "This project is up to date.\n");
});

test("types 14: agents of two flows never share a file, and an id made by hand that would do it stops everything", () => {
  const both = typed({ ...MAIN, steps: [{ ...MAIN.steps[0], agents: [agent("dev", { edits: true }), agent("bug-fix-dev", { edits: true, name: "Bug fix dev" })] }, MAIN.steps[1]] });
  const here = hunting(both);
  assert.match(read(here.root, ".claude/agents/toscanini-bug-fix-dev.md"), /Bug fix dev/);
  assert.match(read(here.root, ".claude/agents/toscanini-bug-fix--dev.md"), /Hunt it\./);
  here.studio((store) => { const flow = store.flows([]).items.find(({ name }) => name === "Mine"); store.saveFlow(flow.id, { ...flow, steps: [{ ...flow.steps[0], agents: [...flow.steps[0].agents, agent("bug-fix--dev", { name: "By hand" })] }, flow.steps[1]] }, flow.rev); const project = store.projectAt(here.root), { id, rev, project: _, ...base } = store.flows([]).items.find(({ name }) => name === "Mine"); store.saveProject(project.id, { ...project, base }, project.rev); });
  const files = filesIn(here.root), out = here.run(here.root, ["update"]);
  assert.equal(out.status, 1);
  assert.match(out.stderr, /Two agents would have the same file, toscanini-bug-fix--dev: "By hand" \(bug-fix--dev\) of "Mine" and "dev" \(dev\) of "Bug hunt"/);
  assert.deepEqual(filesIn(here.root), files);
});

const withSkill = (flow, given) => ({ ...flow, steps: [{ ...flow.steps[0], agents: [{ ...flow.steps[0].agents[0], skill: given }] }, flow.steps[1]] });
const skillFiles = (root) => Object.keys(filesIn(root)).filter((path) => path.endsWith("/SKILL.md")).sort();
/** The person changes a shared flow, and updates the project that follows it. */
function rewrite(here, name, change) {
  here.studio((store) => {
    const flow = store.flows([]).items.find((one) => one.name === name); store.saveFlow(flow.id, change(flow), flow.rev);
    const project = store.projectAt(here.root), { id, rev, project: _, ...base } = store.flows([]).items.find((one) => one.id === flow.id);
    store.saveProject(project.id, project.flow === id ? { ...project, base } : { ...project, others: project.others.map((other) => (other.flow === id ? { ...other, base } : other)) }, project.rev);
  });
}

test("types 15: a skill that both flows use has a copy for each, and one flow that leaves it keeps the copy of the other", () => {
  for (const [name, stays] of [["Mine", ".toscanini/flows/skills/spec-driven-development/SKILL.md"], ["Bug hunt", ".toscanini/skills/spec-driven-development/SKILL.md"]]) {
    const here = hunting(withSkill(MAIN, skill), withSkill(HUNT, skill));
    assert.deepEqual(skillFiles(here.root), [".toscanini/flows/skills/spec-driven-development/SKILL.md", ".toscanini/skills/spec-driven-development/SKILL.md"]);
    assert.match(read(here.root, ".claude/agents/toscanini-bug-fix--dev.md"), /\.toscanini\/flows\/skills\/spec-driven-development/);
    assert.match(read(here.root, ".claude/agents/toscanini-dev.md"), /\.toscanini\/skills\/spec-driven-development/);
    rewrite(here, name, (flow) => withSkill(flow, null));
    here.ok(here.root, "update");
    assert.deepEqual(skillFiles(here.root), [stays]);
    assert.equal(here.ok(here.root, "update"), "This project is up to date.\n");
  }
});

test("types 16: a file of the second flow changed by hand stays until --force, and a changed skill holds only its own set", () => {
  const here = hunting(withSkill(MAIN, skill), withSkill(HUNT, skill)), path = ".claude/agents/toscanini-bug-fix--dev.md", own = ".toscanini/flows/skills/spec-driven-development/SKILL.md";
  writeFileSync(join(here.root, path), "By hand.\n"); writeFileSync(join(here.root, own), "My skill.\n");
  rewrite(here, "Bug hunt", (flow) => ({ ...flow, steps: [{ ...flow.steps[0], agents: [{ ...flow.steps[0].agents[0], instructions: "Hunt more." }] }, flow.steps[1]] }));
  const said = here.ok(here.root, "update");
  assert.match(said, new RegExp(`kept   ${path.replaceAll(".", "\\.")} \\(changed by hand; --force replaces it\\)`));
  assert.deepEqual([read(here.root, path), read(here.root, own), read(here.root, ".toscanini/skills/spec-driven-development/SKILL.md")], ["By hand.\n", "My skill.\n", "A skill.\n"]);
  assert.deepEqual([Object.keys(readLock(here.root).skills).length, here.run(here.root, ["doctor"]).stdout.match(/changed by hand/g)?.length], [1, 2]);
  here.ok(here.root, "update", "--force");
  assert.match(read(here.root, path), /Hunt more\./);
  assert.equal(read(here.root, own), "A skill.\n");
});

test("types 18: how the tests run is of the project, and the file with the other flows stays as it is", () => {
  const here = hunting(), types = read(here.root, ".toscanini/flows/types.json");
  here.ok(here.root, "tests", "/ | go | go test ./...");
  assert.deepEqual([read(here.root, ".toscanini/flows/types.json"), readFlow(here.root).tests], [types, [{ dir: "/", command: "go test ./..." }]]);
  assert.equal(here.ok(here.root, "update"), "This project is up to date.\n");
});

test("types 30: a file with the other flows that cannot be used stops the task, and says how to repair it", () => {
  const here = hunting(), path = join(here.root, ".toscanini/flows/types.json"), good = read(path), says = (text) => {
    writeFileSync(path, text); const out = here.run(here.root, ["task", "start", "X", "--type", "feature"]);
    assert.equal(out.status, 1, out.stdout); return out.stderr;
  };
  assert.match(says("{"), /types\.json/);
  assert.match(says("[]"), /\.toscanini\/flows\/types\.json cannot be used: .*Correct it, or restore it from Git, and run this again/);
  assert.match(says(good.replace('"bug-fix"', '"../bug"')), /unknown type of work/);
  assert.match(says(good.replace('"id": "dev"', '"id": "../dev"')), /types\.json cannot be used/);
  rmSync(path); const outside = join(here.top, "outside.json"); writeFileSync(outside, good); symlinkSync(outside, path);
  assert.match(here.run(here.root, ["task", "start", "X", "--type", "feature"]).stderr, /types\.json/);
  // Another project goes on.
  const other = here.repository("two", null); here.ok(other, "init", "--flow", "Mine", "--yes"); here.task(other);
});

test("types 32: remove takes out both sets, and doctor looks at both", () => {
  const here = hunting(withSkill(MAIN, skill), withSkill(HUNT, skill));
  rmSync(join(here.root, ".claude/agents/toscanini-bug-fix--rev.md"));
  assert.match(here.run(here.root, ["doctor"]).stdout, /\.claude\/agents\/toscanini-bug-fix--rev\.md is missing/);
  here.ok(here.root, "update");
  writeFileSync(join(here.root, ".gitignore"), "**/.toscanini/runtime/\n.toscanini/flows/\n");
  assert.match(here.run(here.root, ["doctor"]).stdout, /Git ignores \d+ of these files.*\.toscanini\/flows\//);
  assert.doesNotMatch(here.ok(here.root, "remove"), /Note: these files/);
  assert.deepEqual([second(here.root), existsSync(join(here.root, ".toscanini/flows")), Object.keys(filesIn(here.root)).filter((path) => path.includes("toscanini") && path !== ".toscanini/.gitignore")], [[], false, []]);
});

test("types 36: the version before runs the main flow for everything, and takes away nothing of the others", { skip }, () => {
  const here = hunting(withSkill(MAIN, skill), withSkill(HUNT, skill)), files = filesIn(here.root), own = Object.keys(files).filter((path) => second(here.root).includes(path));
  const kept = () => Object.fromEntries(own.map((path) => [path, existsSync(join(here.root, path)) ? read(here.root, path) : null]));
  here.studio((store) => { const flow = store.flows([]).items.find(({ name }) => name === "Mine"), project = store.projectAt(here.root); const next = { ...flow, steps: [{ ...flow.steps[0], agents: [{ ...flow.steps[0].agents[0], instructions: "Do more." }] }, flow.steps[1]] }; store.saveFlow(flow.id, next, flow.rev); const { id, rev, project: _, ...base } = store.flows([]).items.find(({ name }) => name === "Mine"); store.saveProject(project.id, { ...project, base }, project.rev); });
  byOld(here, here.root, "update", "--from", "studio");
  assert.match(byOld(here, here.root, "task", "start", "X", "--type", "bug-fix", "--session", "old"), /toscanini-dev/);
  assert.deepEqual(kept(), Object.fromEntries(own.map((path) => [path, files[path]])));
  assert.doesNotMatch(read(here.root, "AGENTS.md"), /Another flow/);
  const said = here.ok(here.root, "task", "start", "Y", "--type", "bug-fix", "--session", "new");
  assert.doesNotMatch(said.replace(UNSEEN, ""), /Note:|choose/);
  assert.match(read(here.root, "AGENTS.md"), /Another flow is used for Bug fix/);
  assert.match(read(here.root, ".claude/agents/toscanini-dev.md"), /Do more\./);
  assert.deepEqual(kept(), Object.fromEntries(own.map((path) => [path, files[path]])));
});

// ---- a task

/** Commands of one conversation of Claude Code, with what its hooks say. */
function talking(here, session, root = here.root) {
  const hook = (event, more = {}) => { const out = here.run(root, ["hook", "claude"], JSON.stringify({ hook_event_name: event, session_id: session, cwd: root, ...more })); assert.equal(out.status, 0, out.stderr); return out.stdout ? JSON.parse(out.stdout) : null; };
  const task = (...args) => here.ok(root, "task", ...args, "--session", session);
  /** Whether an edit goes through: "" is yes, and otherwise why not. */
  const edit = (who, path = "app.js") => hook("PreToolUse", { tool_name: "Edit", tool_input: { file_path: join(root, path) }, ...(who ? { agent_type: who, agent_id: who } : {}) })?.hookSpecificOutput?.permissionDecisionReason ?? "";
  const says = (who, text = "VERDICT: APPROVE") => { hook("SubagentStart", { agent_type: who, agent_id: who }); return hook("SubagentStop", { agent_type: who, agent_id: who, last_assistant_message: text }); };
  return { hook, task, edit, says, start: (type, title = "X") => task("start", title, "--type", type), record: () => recordOf(root, session) };
}
const recordOf = (root, session) => JSON.parse(read(root, `.toscanini/runtime/tasks/${JSON.parse(read(root, `.toscanini/runtime/sessions/${session}.json`)).task}/task.json`));
const briefOf = (root, task, id) => read(root, `.toscanini/runtime/tasks/${task.id}/briefs/${id}.md`);

test("types 3, 19: each type runs its flow, and the first lines say the type and the flow, also with one flow only", () => {
  const here = hunting(), bug = talking(here, "a"), feature = talking(here, "b");
  assert.match(bug.start("bug-fix"), /^Type of work: Bug fix\. Flow: Bug hunt\.\nTell the person both in one line, and go on\. If they say it is another type and no code was written yet: toscanini task cancel "<their words>" --session a, and start it again with --type <type>\.\n\nNote: Toscanini's hooks do not see [^\n]*\n[^\n]*\n\nStep 1 of 2[\s\S]*- toscanini-bug-fix--dev /);
  assert.match(feature.start("feature"), /^Type of work: New feature\. Flow: Mine\.\n[\s\S]*- toscanini-dev /);
  assert.deepEqual([bug.record().slot, bug.record().flow.name, "slot" in feature.record()], ["bug-fix", "Bug hunt", false]);
  assert.match(briefOf(here.root, bug.record(), "dev"), /Type of work: Bug fix\n[\s\S]*read `\.claude\/agents\/toscanini-bug-fix--dev\.md` completely/);
  const one = known(MAIN);
  assert.match(talking(one, "a").start("bug-fix"), /^Type of work: Bug fix\. Flow: Mine\.\nTell the person both in one line/);
  // A flow without types of work has nothing to choose.
  const none = known(typed(flowOf("Plain"), []));
  assert.match(none.ok(none.root, "task", "start", "X", "--session", "a"), /^Flow: Plain\.\nTell the person in one line, and go on\.\n/);
});

test("types 8: a type that is off refuses, with the ones to choose from, and back on it has the flow of its row", () => {
  const here = hunting();
  choose(here, here.root, [["Bug hunt", "bug-fix", "production-bug"]], { types: ["feature", "small-fix", "production-bug"] });
  const off = here.run(here.root, ["task", "start", "X", "--type", "bug-fix", "--session", "a"]);
  assert.match(off.stderr, /"Bug fix" is not used in this project\. Ask the person which one to use: feature \(New feature\), small-fix \(Small fix\), production-bug \(Production bug\)/);
  assert.match(talking(here, "b").start("production-bug"), /Flow: Bug hunt\./);
  assert.match(talking(here, "c").start("feature"), /Flow: Mine\./);
  choose(here, here.root, [["Bug hunt", "bug-fix", "production-bug"]], { types: null });
  assert.match(talking(here, "d").start("bug-fix"), /Flow: Bug hunt\./);
});

test("types 9: a flow that does not have the type runs for it, with everyone in it, and all say the name of the type", () => {
  const hunt = typed({ ...HUNT, steps: [HUNT.steps[0], { ...HUNT.steps[1], agents: [agent("rev", { when: { skips: ["production-bug"] } })] }] }, [{ id: "bug-fix", name: "Bug" }]);
  const here = hunting(MAIN, hunt), { start, says, task, record } = talking(here, "a");
  assert.match(start("production-bug"), /^Type of work: Production bug\. Flow: Bug hunt\./);
  assert.match(briefOf(here.root, record(), "dev"), /Type of work: Production bug\n/);
  says("toscanini-bug-fix--dev"); assert.match(task("next"), /- toscanini-bug-fix--rev /);
  says("toscanini-bug-fix--rev"); assert.match(task("next"), /Production bug, with the flow "Bug hunt"\./);
  here.studio((store) => assert.deepEqual(store.runs().map(({ type }) => type), ["Production bug"]));
  // The name is the one that the project has, also when the other flow says it in its own way.
  assert.match(talking(here, "b").start("bug-fix"), /^Type of work: Bug fix\./);
});

test("types 13: in a task only the agents of its own flow count, by their whole name", () => {
  const here = hunting(), bug = talking(here, "a"), feature = talking(here, "b");
  bug.start("bug-fix"); feature.start("feature");
  assert.equal(bug.edit("toscanini-bug-fix--dev"), "");
  assert.match(bug.edit("toscanini-dev"), /only toscanini-bug-fix--dev changes code/);
  assert.equal(feature.edit("toscanini-dev"), "");
  assert.match(feature.edit("toscanini-bug-fix--dev"), /only toscanini-dev changes code/);
  // The names as Codex writes them.
  assert.equal(bug.edit("toscanini_bug_fix__dev"), "");
  assert.match(bug.edit("toscanini_dev"), /changes code/);
  bug.says("toscanini-dev"); assert.deepEqual(bug.record().results, {});
  feature.says("toscanini-bug-fix--dev"); assert.deepEqual(feature.record().results, {});
  bug.says("toscanini_bug_fix__dev"); feature.says("toscanini-dev");
  assert.deepEqual([Object.keys(bug.record().results), Object.keys(feature.record().results)], [["dev"], ["dev"]]);
  // By hand it is the id, or the name of the subagent.
  for (const [at, name] of ["dev", "bug-fix--dev", "toscanini-bug-fix--dev", "toscanini_bug_fix__dev"].entries()) {
    const free = talking(here, `n${at}`); free.start("bug-fix");
    assert.equal(here.ok(here.root, "task", "done", name, "approve", "Good.", "--run", "a1", "--session", `n${at}`), "Recorded. Run 'toscanini task next'.\n");
  }
});

test("types 13: Codex starts the agents of the flow by their own names", () => {
  const here = hunting(), out = here.run(here.root, ["hook", "codex"], JSON.stringify({ hook_event_name: "SessionStart", session_id: "x", cwd: here.root, source: "startup" }));
  assert.equal(out.status, 0, out.stderr);
  assert.match(talking(here, "x").start("bug-fix"), /- toscanini_bug_fix__dev — tell it/);
  assert.match(briefOf(here.root, recordOf(here.root, "x"), "dev"), /read `\.codex\/agents\/toscanini-bug-fix--dev\.toml` completely/);
});

test("types 17: a command of the other flow waits for the yes of the person, once for the same command in the same folder", () => {
  const checking = (flow, check) => ({ ...flow, steps: [{ ...flow.steps[0], after: { check } }, flow.steps[1]] });
  const passes = (here, session, type, who, asks) => {
    const { start, says, task } = talking(here, session);
    start(type); says(who); const said = task("next");
    if (!asks) { assert.doesNotMatch(said, /has not allowed/); return; }
    assert.match(said, new RegExp(`has not allowed it on this computer yet[\\s\\S]*\`${asks}\``));
    const { hook } = talking(here, session); hook("UserPromptSubmit", { prompt: "yes, run it" });
    assert.doesNotMatch(here.ok(here.root, "task", "answer", "yes, run it", "--go-on", "--session", session), /has not allowed/);
  };
  const other = hunting(checking(MAIN, "echo main"), checking(HUNT, "echo hunt"));
  passes(other, "a", "feature", "toscanini-dev", "echo main");
  passes(other, "b", "bug-fix", "toscanini-bug-fix--dev", "echo hunt");
  passes(other, "c", "bug-fix", "toscanini-bug-fix--dev", "");
  const same = hunting(checking(MAIN, "echo same"), checking(HUNT, "echo same"));
  passes(same, "a", "bug-fix", "toscanini-bug-fix--dev", "echo same");
  passes(same, "b", "feature", "toscanini-dev", "");
});

test("types 20: a task of the wrong type is cancelled and starts again with the other flow, and nothing passes between them", () => {
  const here = hunting(), { start, says, task, record, edit } = talking(here, "a");
  start("bug-fix", "One");
  assert.match(task("cancel", "This is a feature"), /^Cancelled\./);
  assert.match(edit("toscanini-bug-fix--dev"), /there is no open task/);
  assert.match(start("feature", "Two"), /^Type of work: New feature\. Flow: Mine\./);
  assert.match(edit("toscanini-bug-fix--dev"), /only toscanini-dev/);
  assert.equal(edit("toscanini-dev"), "");
  says("toscanini-dev");
  assert.deepEqual([record().title, Object.keys(record().results)], ["Two", ["dev"]]);
  assert.match(here.ok(here.root, "history"), /finished|open {2}Two[\s\S]*cancelled {2}One/);
});

test("types 21: an open task ends with its own steps and agents when its type gets another flow, or its flow another name for its files", () => {
  const change = {
    "another flow": (here) => { here.studio((store) => store.createFlow(typed(flowOf("Third", "Third way.")))); choose(here, here.root, [["Third", "production-bug"]]); },
    "another first type": (here) => choose(here, here.root, [["Bug hunt", "production-bug"]]),
    "no other flow": (here) => choose(here, here.root, []),
  };
  for (const [name, now] of Object.entries(change)) {
    const here = hunting(MAIN, withSkill(HUNT, skill)), { start, says, task } = talking(here, "a");
    start("bug-fix"); now(here);
    // Another conversation brings the change.
    assert.match(talking(here, "b").start("production-bug"), name === "another flow" ? /Flow: Third/ : name === "no other flow" ? /Flow: Mine/ : /Flow: Bug hunt/);
    for (const path of [".claude/agents/toscanini-bug-fix--dev.md", ".claude/agents/toscanini-bug-fix--rev.md", ".toscanini/flows/skills/spec-driven-development/SKILL.md"]) assert.ok(existsSync(join(here.root, path)), `${name}: ${path}`);
    says("toscanini-bug-fix--dev"); assert.match(task("next"), /- toscanini-bug-fix--rev /, name);
    says("toscanini-bug-fix--rev"); assert.match(task("next"), /The task is finished[\s\S]*the flow "Bug hunt"/, name);
    here.ok(here.root, "update");
    assert.deepEqual(second(here.root).filter((path) => path.includes("toscanini-bug-fix--")), [], name);
    if (name === "no other flow") assert.equal(existsSync(join(here.root, ".toscanini/flows")), false);
  }
});

/** What an agent of an open task is told to follow: the file of the project, and the copy of the task for when that file is of another flow. */
const told = (root, task, id = "dev") => briefOf(root, task, id).match(/of the "(.+)" flow, read `(.+?)` completely first and follow it as your own\.(?: If that file is not there or is of another flow, [^`]*`(.+?)`)?/).slice(1);

test("types 21: an open task goes on with its own texts when another flow with the same agents gets its type, and a new task has the new ones", () => {
  // Bug hunt is the flow of the type, and then the main one.
  for (const [type, called, now] of [
    ["bug-fix", "toscanini-bug-fix--dev", (here) => choose(here, here.root, [["Third", "bug-fix", "production-bug"]])],
    ["feature", "toscanini-dev", (here) => here.ok(here.root, "init", "--flow", "Third", "--yes")],
  ]) for (const tool of ["claude", "codex"]) {
    const here = type === "bug-fix" ? hunting(MAIN, withSkill(HUNT, skill)) : known(typed(withSkill(flowOf("Bug hunt", "Hunt it."), skill)));
    if (tool === "codex") for (const id of ["a", "b"]) here.run(here.root, ["hook", "codex"], JSON.stringify({ hook_event_name: "SessionStart", session_id: id, cwd: here.root, source: "startup" }));
    here.studio((store) => store.createFlow(typed(flowOf("Third", "Third way."))));
    const first = talking(here, "a"), second = talking(here, "b"), file = tool === "claude" ? `.claude/agents/${called}.md` : `.codex/agents/${called}.toml`, skills = `${type === "bug-fix" ? ".toscanini/flows/skills" : ".toscanini/skills"}/spec-driven-development/SKILL.md`;
    first.start(type); now(here); second.start(type);
    const mine = told(here.root, first.record()), theirs = told(here.root, second.record());
    assert.deepEqual([mine.slice(0, 2), theirs.slice(0, 2)], [["Bug hunt", file], ["Third", file]]);
    // The file has the new flow, and says so. Each task has the texts it started with.
    assert.match(read(here.root, file), /in the Build step of the \\?"Third\\?" flow\.[\s\S]*Third way\./);
    assert.match(read(here.root, mine[2]), /in the Build step of the \\?"Bug hunt\\?" flow\.[\s\S]*Hunt it\./);
    assert.match(read(here.root, theirs[2]), /Third way\./);
    // The skill that only the first one reads stays as long as it is open, through each update.
    assert.ok(read(here.root, mine[2]).includes(skills));
    here.ok(here.root, "update"); talking(here, "c").start(type); assert.ok(existsSync(join(here.root, skills)), `${type} ${tool}`);
    first.task("cancel", "Enough"); talking(here, "d").start(type);
    assert.equal(existsSync(join(here.root, skills)), false, "the next task takes it away");
    assert.equal(here.ok(here.root, "update"), "This project is up to date.\n");
  }
});

test("types 21: the text of the same flow reaches an open task, and one that started with an earlier version goes on as it was", () => {
  const here = hunting(), { start, task, record } = talking(here, "a");
  start("bug-fix");
  rewrite(here, "Bug hunt", (flow) => sayIn(structuredClone(flow), "Hunt more."));
  here.ok(here.root, "update"); task("next");
  const [flow, file] = told(here.root, record());
  assert.match(read(here.root, file), new RegExp(`the "${flow}" flow\\.[\\s\\S]*Hunt more\\.`));
  rmSync(join(here.root, `.toscanini/runtime/tasks/${record().id}/agents`), { recursive: true });
  task("next");
  assert.deepEqual(told(here.root, record()), ["Bug hunt", file, undefined]);
});

test("types 21: a task that starts between the plan and its writing keeps the skills it reads", async () => {
  const here = hunting(MAIN, withSkill(HUNT, skill)), now = readFlow(here.root), next = { ...now, others: [{ ...now.others[0], flow: projectConfig({ flow: typed(flowOf("Third", "Third way.")) }).flow }] };
  const planned = await plan(here.root, next, { force: true });
  assert.ok(planned.changes.some(({ path, action }) => action === "remove" && path.endsWith("spec-driven-development/SKILL.md")));
  talking(here, "a").start("bug-fix");
  const home = process.env.TOSCANINI_HOME; process.env.TOSCANINI_HOME = here.home;
  try {
    assert.equal(apply(here.root, planned), false);
    assert.equal(apply(here.root, await plan(here.root, next, { force: true })), true);
  } finally { if (home === undefined) delete process.env.TOSCANINI_HOME; else process.env.TOSCANINI_HOME = home; }
  assert.match(read(here.root, ".claude/agents/toscanini-bug-fix--dev.md"), /Third way\./);
  assert.ok(existsSync(join(here.root, ".toscanini/flows/skills/spec-driven-development/SKILL.md")));
});

test("types 21: the next task takes away what stayed for a task that is over", () => {
  const here = hunting(), { start, task } = talking(here, "a");
  start("bug-fix"); choose(here, here.root, []); here.ok(here.root, "update");
  assert.ok(existsSync(join(here.root, ".claude/agents/toscanini-bug-fix--dev.md")));
  task("cancel", "Enough"); talking(here, "b").start("feature");
  assert.deepEqual(second(here.root), []);
});

test("types 22: another flow that comes or goes changes nothing for an open task of the main one", () => {
  const here = known(MAIN), { start, says, task } = talking(here, "a");
  start("feature");
  const main = () => Object.fromEntries(Object.entries(filesIn(here.root)).filter(([path]) => /agents\/toscanini-[a-z]+\.|^\.toscanini\/(flow\.|lock)/.test(path))), first = main();
  here.studio((store) => store.createFlow(HUNT)); choose(here, here.root, [["Bug hunt", "bug-fix"]]);
  here.ok(here.root, "update"); assert.deepEqual(main(), first);
  says("toscanini-dev"); assert.match(task("next"), /- toscanini-rev /);
  choose(here, here.root, []);
  here.ok(here.root, "update"); assert.deepEqual(main(), first);
  says("toscanini-rev"); assert.match(task("next"), /The task is finished/);
});

test("types 41: a lesson from a task goes to the agent of the flow of its type, and only the tasks of these types have it", () => {
  const here = hunting(), { start, says, task, record } = talking(here, "a");
  start("bug-fix"); says("toscanini-bug-fix--dev"); task("next"); says("toscanini-bug-fix--rev", "It breaks.\nVERDICT: REJECT"); task("next");
  task("cancel", "Enough");
  assert.match(here.ok(here.root, "task", "learn", "toscanini-bug-fix--dev", "Look for the cause first.", "--why", "It broke.", "--task", record().id), /Suggested for dev/);
  const [waits] = here.studio((store) => store.suggestions());
  assert.deepEqual([waits.type, waits.agent], ["bug-fix", "dev"]);
  here.studio((store) => store.decide(waits.id, { action: "use", text: "Look for the cause first.", project: waits.project }));
  const linked = () => here.studio((store) => { const project = store.projectAt(here.root), flows = store.projectFlows(project.id); return flows.map(({ flow }) => flow.steps[0].agents[0].member !== ""); });
  assert.deepEqual(linked(), [false, true]);
  assert.equal(here.studio((store) => store.suggestions()[0].now.works), true);
  const bug = talking(here, "b"), feature = talking(here, "c"), prod = talking(here, "d");
  bug.start("bug-fix"); feature.start("feature"); prod.start("production-bug");
  assert.match(briefOf(here.root, bug.record(), "dev"), /What you have learned in this project[\s\S]*Look for the cause first\./);
  assert.match(briefOf(here.root, prod.record(), "dev"), /Look for the cause first\./);
  assert.doesNotMatch(briefOf(here.root, feature.record(), "dev"), /Look for the cause first\./);
  // A problem that got through says it with the name of the subagent too.
  here.ok(here.root, "history", "missed", record().id, "--title", "It broke again", "--why", "Nobody looked", "--agent", "toscanini-bug-fix--rev=did not run it", "--proposed", "bug-fix--rev=Run it.", "--proposed", "Always use npm test --dev=true");
  assert.deepEqual(here.studio((store) => store.suggestions().filter(({ text }) => text === "Run it.").map(({ type, agent }) => [type, agent])), [["bug-fix", "rev"]]);
  assert.equal(here.studio((store) => store.suggestions().length), 2, "a text with -- and = in it is only a note");
});

test("types: the names of the subagents work in each command of a task, and a main flow without agents stops only its own types", () => {
  const hunt = { ...HUNT, steps: [HUNT.steps[0], { ...HUNT.steps[1], agents: [...HUNT.steps[1].agents, agent("ios", { name: "Phone", when: { technologies: ["swift"] } })] }] };
  const here = hunting(typed({ ...MAIN, steps: MAIN.steps.map((step) => ({ ...step, agents: [] })) }), hunt), { start, task } = talking(here, "a");
  assert.match(here.run(here.root, ["task", "start", "X", "--type", "feature", "--session", "b"]).stderr, /This flow has no agents yet/);
  assert.match(start("bug-fix"), /Flow: Bug hunt\./);
  assert.match(task("call", "toscanini-bug-fix--ios", "It changes what the phone gets"), /Phone joins in Review\./);
  // The hooks saw this conversation, so its verdicts are not taken by hand, and the answer has the name to start.
  here.ok(here.root, "task", "status", "--session", "a"); here.talk(here.root);
  const seen = talking(here, "c"); seen.hook("SessionStart", { source: "startup" }); seen.start("bug-fix");
  assert.match(here.run(here.root, ["task", "done", "dev", "approve", "Good.", "--session", "c"]).stderr, /reads the verdict of toscanini-bug-fix--dev by itself/);
});

test("types: a search for skills says who follows one in each flow of the project", () => {
  const here = hunting(MAIN, withSkill(HUNT, skill));
  assert.match(here.ok(here.root, "skills", "search", "spec", "driven", "--for", "all"), /Spec-driven development[\s\S]*dev already follows it\./);
});

test("types 44: a machine in the cloud with a key and no Studio runs the flow of the type from the repository", () => {
  const here = hunting(); here.git(here.root, "add", "."); here.git(here.root, "commit", "-qm", "flows");
  const cloud = computer(), root = join(cloud.top, "shop"); cloud.git(cloud.top, "clone", "-q", here.root, root);
  const env = { ...cloud.env, TOSCANINI_HISTORY_KEY: `shop:${"k".repeat(43)}`, TOSCANINI_URL: "http://127.0.0.1:9" };
  const out = spawnSync(process.execPath, ["--import", resolve("tests/offline.mjs"), resolve("scripts/toscanini.mjs"), "task", "start", "X", "--type", "bug-fix", "--session", "a"], { cwd: root, encoding: "utf8", env });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^Type of work: Bug fix\. Flow: Bug hunt\.\n[\s\S]*toscanini-bug-fix--dev/);
  assert.equal(cloud.git(root, "status", "--porcelain"), "");
  cloud.studio((store) => assert.deepEqual(store.projects().items, []));
});

// ---- the two sides

/** The project as its repository has it, for another developer to change and commit, with what their Toscanini says that it wrote. */
const commit = (here, root, change) => { const config = change(structuredClone(readFlow(root))), { others: more, ...main } = config; writeFileSync(join(root, ".toscanini/flow.json"), `${JSON.stringify(main, null, 2)}\n`); const file = join(root, ".toscanini/flows/types.json"); if (more?.length) { mkdirSync(join(root, ".toscanini/flows"), { recursive: true }); writeFileSync(file, `${JSON.stringify({ schemaVersion: 1, flows: more }, null, 2)}\n`); } else rmSync(file, { force: true });
  for (const [path, at] of [[".toscanini/flow.json", ".toscanini/lock.json"], [".toscanini/flows/types.json", ".toscanini/flows/lock.json"]]) if (existsSync(join(root, at)) && existsSync(join(root, path))) { const lock = JSON.parse(read(root, at)); lock.files[path] = createHash("sha256").update(read(root, path)).digest("hex"); writeFileSync(join(root, at), `${JSON.stringify(lock, null, 2)}\n`); }
  here.git(root, "add", "."); here.git(root, "commit", "-qm", "flows"); };
const sayIn = (flow, instructions) => { flow.steps[0].agents[0].instructions = instructions; return flow; };
/** What each type of the project runs in Studio, by the name of the flow and the words of its first agent. */
const runsIn = (here, root) => here.studio((store) => Object.fromEntries(store.projectFlows(store.projectAt(root).id).flatMap(({ types, flow }) => types.map((type) => [type, `${flow.name}: ${flow.steps[0].agents[0].instructions}`]))));
/** Nothing is left to do or to choose. */
const settled = (here, root) => {
  const files = filesIn(root);
  assert.equal(here.ok(root, "update"), "This project is up to date.\n");
  assert.doesNotMatch(here.task(root), /Note:/); assert.doesNotMatch(here.talk(root), /Note:/);
  assert.deepEqual(filesIn(root), files);
};
const saved = (here, root = here.root) => { here.git(root, "add", "."); here.git(root, "commit", "-qm", "files"); };

test("types 23: a change only in the project reaches the repository with the next task, and one in the shared flow waits for the person", () => {
  const here = hunting();
  here.studio((store) => { const flow = store.flows([]).items.find(({ name }) => name === "Bug hunt"); store.saveFlow(flow.id, sayIn(structuredClone(flow), "Shared words."), flow.rev); });
  here.task(here.root);
  assert.match(read(here.root, ".claude/agents/toscanini-bug-fix--dev.md"), /Hunt it\./);
  here.studio((store) => { const project = store.projectAt(here.root); project.others[0].changes = { agents: { dev: { instructions: "Only here." } }, added: [] }; store.saveProject(project.id, project, project.rev); });
  assert.match(here.task(here.root), /The flow was updated from Toscanini Studio\./);
  assert.match(read(here.root, ".claude/agents/toscanini-bug-fix--dev.md"), /Only here\./);
  rewrite(here, "Bug hunt", (flow) => flow);
  here.studio((store) => { const project = store.projectAt(here.root); project.others[0].changes = { agents: {}, added: [] }; store.saveProject(project.id, project, project.rev); });
  here.task(here.root);
  assert.match(read(here.root, ".claude/agents/toscanini-bug-fix--dev.md"), /Shared words\./);
  settled(here, here.root);
});

test("types 24: a repository that Studio does not know comes in with all its flows", () => {
  const first = hunting(), here = computer(); saved(first);
  const root = join(here.top, "shop"); here.git(here.top, "clone", "-q", first.root, root);
  const said = here.task(root);
  assert.doesNotMatch(said, /Note:/);
  assert.deepEqual(here.shows(), { flows: ["Bug hunt*", "Mine*"], projects: ["shop: Mine"] });
  assert.deepEqual(runsIn(here, root), { feature: "Mine: Do dev.", "small-fix": "Mine: Do dev.", "bug-fix": "Bug hunt: Hunt it.", "production-bug": "Bug hunt: Hunt it." });
  assert.equal(here.changed(root), "");
  settled(here, root);
  assert.deepEqual(here.shows().flows, ["Bug hunt*", "Mine*"]);
});

test("types 24, 28: a flow for a type that another developer adds shows in Studio, and Use it here takes it with its types", async () => {
  const here = known(MAIN), added = projectConfig({ flow: HUNT }).flow;
  commit(here, here.root, (config) => ({ ...config, others: [{ types: ["bug-fix"], flow: added }] }));
  const said = here.ok(here.root, "task", "start", "X", "--type", "bug-fix", "--session", "a");
  assert.match(said, /^Type of work: Bug fix\. Flow: Bug hunt\./);
  assert.match(said, /This task uses the repository's, "Bug hunt" for Bug fix\. Studio shows both\. Tell the person to choose/);
  assert.deepEqual(here.shows().flows, ["Bug hunt*", "Mine"]);
  here.task(here.root); assert.deepEqual(here.shows().flows, ["Bug hunt*", "Mine"], "a second task adds nothing");
  const call = await opened(here), { id } = here.project(here.root), { repository } = (await call("GET", "/api/activity")).body[id];
  assert.deepEqual([repository.name, repository.flows, repository.replaces], ["Mine", [{ name: "Bug hunt", types: [{ id: "bug-fix", name: "Bug fix" }], flow: here.studio((store) => store.flows([]).items.find(({ name }) => name === "Bug hunt").id), flowRev: 1 }], []]);
  assert.equal((await here.uses(call, here.root)).status, 200);
  assert.deepEqual(runsIn(here, here.root)["bug-fix"], "Bug hunt: Hunt it.");
  assert.deepEqual(here.shows(), { flows: ["Bug hunt*", "Mine"], projects: ["shop: Mine"] });
  // The files are the ones of the other developer, so only the agents that they did not commit are new.
  here.ok(here.root, "update"); settled(here, here.root);
});

test("types 25: the next version of a flow for a type takes the place of the one that came, unless the person edited it", () => {
  for (const edited of [false, true]) {
    const here = known(MAIN), given = projectConfig({ flow: HUNT }).flow, other = projectConfig({ flow: typed(flowOf("Small", "One line.")) }).flow;
    commit(here, here.root, (config) => ({ ...config, others: [{ types: ["small-fix"], flow: other }, { types: ["bug-fix"], flow: given }] }));
    here.task(here.root);
    assert.deepEqual(here.shows().flows, ["Bug hunt*", "Mine", "Small*"]);
    if (edited) here.edit("Bug hunt", "Mine now.");
    commit(here, here.root, (config) => { sayIn(config.others[1].flow, "Hunt twice."); return config; });
    here.task(here.root);
    assert.deepEqual(here.shows().flows, edited ? ["Bug hunt*", "Bug hunt*", "Mine", "Small*"] : ["Bug hunt*", "Mine", "Small*"]);
    here.studio((store) => assert.ok(store.flows([]).items.some((flow) => flow.name === "Bug hunt" && flow.steps[0].agents[0].instructions === "Hunt twice.")));
  }
});

test("types 26: a branch from before the other flows runs the main one, changes nothing in Studio, and back is as it was", () => {
  const here = known(MAIN); here.git(here.root, "branch", "before");
  here.studio((store) => store.createFlow(HUNT)); choose(here, here.root, [["Bug hunt", "bug-fix"]]); here.ok(here.root, "update"); saved(here);
  const shown = here.shows(), runs = runsIn(here, here.root), files = filesIn(here.root);
  here.git(here.root, "checkout", "-q", "before");
  const said = here.ok(here.root, "task", "start", "X", "--type", "bug-fix", "--session", "a");
  assert.match(said, /^Type of work: Bug fix\. Flow: Mine\./);
  assert.match(said, /This task uses the repository's, "Mine" for Bug fix\./);
  assert.deepEqual([here.shows(), runsIn(here, here.root), here.changed(here.root)], [shown, runs, ""]);
  here.git(here.root, "checkout", "-q", "main");
  settled(here, here.root); assert.deepEqual(filesIn(here.root), files);
  // Two working copies, one of each.
  const copy = join(here.top, "copy"); here.git(here.root, "worktree", "add", "-q", copy, "before");
  for (let turn = 0; turn < 2; turn += 1) { here.task(copy); here.task(here.root); here.talk(copy); }
  assert.deepEqual([here.changed(copy), here.changed(here.root), here.shows(), runsIn(here, here.root)], ["", "", shown, runs]);
});

test("types 27: a change in one flow on each side waits for the person, and after each choice nothing changes by itself", () => {
  for (const from of ["studio", "project"]) {
    const here = hunting(); saved(here);
    commit(here, here.root, (config) => { sayIn(config.others[0].flow, "Theirs."); return config; });
    here.edit("Mine", "Ours."); rewrite(here, "Mine", (flow) => flow);
    const files = filesIn(here.root), said = here.task(here.root);
    assert.match(said, /different\. This task uses the repository's, "Mine", and "Bug hunt" for Bug fix, Production bug\.|different\. This task uses the repository's, "Mine" and "Bug hunt" for Bug fix, Production bug\./);
    assert.deepEqual(filesIn(here.root), files);
    assert.equal(here.run(here.root, ["update"]).status, 1);
    here.ok(here.root, "update", "--from", from);
    assert.deepEqual([runsIn(here, here.root).feature, runsIn(here, here.root)["bug-fix"]], from === "studio" ? ["Mine: Ours.", "Bug hunt: Hunt it."] : ["Mine: Do dev.", "Bug hunt: Theirs."]);
    assert.match(read(here.root, ".claude/agents/toscanini-bug-fix--dev.md"), from === "studio" ? /Hunt it\./ : /Theirs\./);
    assert.match(read(here.root, ".claude/agents/toscanini-dev.md"), from === "studio" ? /Ours\./ : /Do dev\./);
    settled(here, here.root);
  }
});

test("types 28: Use it here says which flow of which types it replaces, and that flow stays in Studio", async () => {
  const here = hunting(); saved(here);
  here.studio((store) => { const project = store.projectAt(here.root); project.others[0].changes = { agents: { dev: { instructions: "Only here." } }, added: [] }; store.saveProject(project.id, project, project.rev); });
  here.ok(here.root, "update"); saved(here);
  commit(here, here.root, ({ others: _, ...config }) => config);
  const call = await opened(here), { id } = here.project(here.root), { repository } = (await call("GET", "/api/activity")).body[id];
  assert.deepEqual([repository.name, repository.flows, repository.replaces], ["Mine", [], ["flow for Bug fix, Production bug: Bug hunt"]]);
  // The person did not see this one.
  const late = await here.uses(call, here.root, { replaces: [] });
  assert.match(late.body.error, /This project changed since you looked/);
  assert.equal((await here.uses(call, here.root)).status, 200);
  assert.deepEqual([here.project(here.root).others, here.shows().flows], [[], ["Bug hunt", "Bug hunt, as shop had it*", "Mine"]]);
  here.ok(here.root, "update"); settled(here, here.root);
  assert.deepEqual(second(here.root), []);
});

test("types 28: the list of what is replaced names only the types that get another flow", () => {
  const here = hunting(); saved(here);
  commit(here, here.root, (config) => { config.others = [{ types: ["bug-fix"], flow: projectConfig({ flow: typed(flowOf("Third", "Third way.")) }).flow }, { ...config.others[0], types: ["production-bug"] }]; return config; });
  const said = here.ok(here.root, "update", "--from", "project");
  assert.match(said, /- flow for Bug fix: Bug hunt\n/); assert.doesNotMatch(said, /Production bug/);
});

test("types 28: the choice keeps each flow of its own when the one of the repository is the shared text that the main one changed", () => {
  const here = known(MAIN);
  here.studio((store) => { const project = store.projectAt(here.root); store.saveProject(project.id, { ...project, changes: { agents: { dev: { instructions: "Only here." } }, added: [] } }, project.rev); });
  here.ok(here.root, "update"); saved(here);
  commit(here, here.root, (config) => ({ ...config, others: [{ types: ["bug-fix"], flow: projectConfig({ flow: MAIN }).flow }] }));
  here.ok(here.root, "update", "--from", "project");
  assert.deepEqual([runsIn(here, here.root).feature, runsIn(here, here.root)["bug-fix"]], ["Mine: Only here.", "Mine: Do dev."]);
  assert.deepEqual(others(here.root), [["Mine", "bug-fix"]]);
  settled(here, here.root);
});

test("types 29: init keeps all the flows, and --flow changes only the main one", () => {
  const first = hunting(); saved(first);
  const here = computer(), root = join(here.top, "shop"); here.git(here.top, "clone", "-q", first.root, root);
  assert.match(here.ok(root, "init", "--yes"), /\nFlow: Mine\nFor Bug fix, Production bug: Bug hunt\nFor: /);
  const files = filesIn(root); here.ok(root, "init", "--yes"); assert.deepEqual(filesIn(root), files); settled(here, root);
  assert.match(here.ok(root, "doctor"), /^Flow: Mine \([0-9a-f]{8}\)\nFor Bug fix, Production bug: Bug hunt\n/);
  here.studio((store) => store.createFlow(typed(flowOf("Third", "Third way."), TYPES.slice(0, 3))));
  assert.match(here.ok(root, "init", "--flow", "Third", "--yes"), /Flow: Third\nFor Bug fix: Bug hunt\n/);
  assert.deepEqual([runsIn(here, root), others(root)], [{ feature: "Third: Third way.", "small-fix": "Third: Third way.", "bug-fix": "Bug hunt: Hunt it." }, [["Bug hunt", "bug-fix"]]]);
  settled(here, root);
  // The flow of a type as the main one leaves nothing for the others, and says what was changed only there.
  here.studio((store) => { const project = store.projectAt(root), hunt = store.flows([]).items.find(({ name }) => name === "Bug hunt"); store.shareFlow(hunt.id); const now = store.projectAt(root); now.others[0].changes = { agents: { dev: { instructions: "Only here." } }, added: [] }; store.saveProject(project.id, now, now.rev); });
  here.ok(root, "update");
  const said = here.ok(root, "init", "--flow", "Bug hunt", "--yes");
  assert.match(said, /Flow: Bug hunt\nFor: /);
  assert.match(said, /Note: "shop" has changes of its own in the flow it uses for Bug fix, "Bug hunt"\./);
  assert.deepEqual([here.project(root).others, second(root)], [[], []]); settled(here, root);
  // In a project Studio does not know, only the chosen flow is there after it.
  const other = computer(), away = join(other.top, "shop"); other.git(other.top, "clone", "-q", first.root, away);
  other.studio((store) => store.createFlow(typed(flowOf("Third", "Third way."))));
  assert.match(other.ok(away, "init", "--flow", "Third", "--yes"), /This is only in the repository, and goes away:\n- flow for Bug fix, Production bug: Bug hunt\n/);
  assert.deepEqual(second(away), []); settled(other, away);
});

test("types 10: a type that the main flow does not have anymore leaves the project, and its flow stays in Studio", () => {
  const here = hunting(MAIN, HUNT, "production-bug");
  rewrite(here, "Mine", (flow) => ({ ...flow, types: TYPES.slice(0, 3) }));
  here.ok(here.root, "update");
  assert.deepEqual([here.project(here.root).others, second(here.root), here.shows().flows], [[], [], ["Bug hunt", "Mine"]]);
  settled(here, here.root);
});

test("types 31, 45: in the flow of a type, a teammate of somebody else stays as they are, and one of this Studio stays linked", () => {
  const here = hunting(), ana = { name: "Ana", face: "plain", color: "#112233", about: "Reads.", skill: null, skills: {}, instructions: "Read twice.", rules: [] };
  commit(here, here.root, (config) => { config.others[0].flow.steps[1].agents[0].member = "somebody-abc123"; return config; });
  assert.doesNotMatch(here.task(here.root), /Note:/);
  here.studio((store) => { const project = store.projectAt(here.root); project.others[0].changes = { agents: { dev: { instructions: "Only here." } }, added: [] }; store.saveProject(project.id, project, project.rev); });
  here.task(here.root);
  assert.deepEqual([readFlow(here.root).others[0].flow.steps.map((step) => step.agents[0].member), readFlow(here.root).others[0].flow.steps[0].agents[0].instructions], [["", "somebody-abc123"], "Only here."]);
  settled(here, here.root);
  const team = hunting();
  const { id } = team.studio((store) => store.createMember(ana));
  rewrite(team, "Bug hunt", (flow) => ({ ...flow, steps: [flow.steps[0], { ...flow.steps[1], agents: [{ ...flow.steps[1].agents[0], ...ana, member: id, instructions: "" }] }] }));
  team.ok(team.root, "update"); saved(team);
  commit(team, team.root, (config) => { sayIn(config.others[0].flow, "Theirs."); return config; });
  assert.doesNotMatch(team.ok(team.root, "update", "--from", "project"), /teammate:/);
  team.studio((store) => { const member = store.team().items[0]; store.saveMember(member.id, { ...member, instructions: "Read three times." }, member.rev); });
  team.task(team.root);
  assert.match(read(team.root, ".claude/agents/toscanini-bug-fix--rev.md"), /Read three times\./);
  commit(team, team.root, (config) => { config.others[0].flow.steps[1].agents[0].instructions = "Read once."; return config; });
  assert.match(team.ok(team.root, "update", "--from", "project"), /- teammate: Ana \(this agent is not the one of your team/);
});

test("types 7: one flow for everything on one computer takes the files away on another one too", async () => {
  const here = hunting(), { web, meet } = await account(here); await here.later(here.root, "task", "start", "X", "--type", "feature", "--session", "b"); await meet();
  const [project] = web.projects().items; assert.deepEqual(project.others.map(({ types }) => types), [["bug-fix", "production-bug"]]);
  web.saveProject(project.id, { ...project, others: [], types: null }, project.rev); await meet();
  await here.later(here.root, "task", "start", "X", "--type", "bug-fix", "--session", "a");
  assert.deepEqual([second(here.root), readFlow(here.root).others], [[], undefined]);
});

test("types 39: a flow that serves only some types cannot be deleted while the project uses it", () => {
  const here = hunting();
  here.studio((store) => { const { id } = store.flows([]).items.find(({ name }) => name === "Bug hunt"); assert.throws(() => store.removeFlow(id), /shop still follows this flow/); });
});

// ---- what a person changed or lost in the files

test("types 3: a list of flows changed by hand that stays keeps the agents it names, and init says what really goes away", () => {
  const here = hunting(), path = join(here.root, ".toscanini/flows/types.json"), byHand = read(path).replace("Hunt it.", "By hand.").replace('"production-bug"', '"small-fix"');
  writeFileSync(path, byHand); choose(here, here.root, []);
  assert.match(here.ok(here.root, "update", "--from", "studio"), /kept {3}\.toscanini\/flows\/types\.json \(changed by hand; --force replaces it\)/);
  const good = () => {
    assert.equal(read(path), byHand);
    const { start, record } = talking(here, `s${Math.random()}`.replace(".", "")); assert.match(start("small-fix"), /Flow: Bug hunt\.[\s\S]*- toscanini-small-fix--dev /);
    assert.match(read(here.root, ".claude/agents/toscanini-small-fix--dev.md"), /By hand\./);
    assert.match(read(here.root, "AGENTS.md"), /Another flow is used for Small fix and Bug fix/);
    assert.ok(record().slot);
  };
  good();
  // Another main flow, from the command line, changes nothing of it, and says so.
  here.studio((store) => store.createFlow(typed(flowOf("Third", "Third way."))));
  const said = here.ok(here.root, "init", "--flow", "Third", "--yes");
  assert.match(said, /Flow: Third\nFor Small fix, Bug fix: Bug hunt\n/); assert.doesNotMatch(said, /goes away/);
  good();
  // What changes in Studio after that is a reason to ask, and not to write over it.
  here.edit("Third", "More."); rewrite(here, "Third", (flow) => flow);
  assert.equal(here.run(here.root, ["update"]).status, 1); good();
  assert.match(here.ok(here.root, "init", "--flow", "Third", "--force", "--yes"), /goes away:\n- flow for Small fix, Bug fix: Bug hunt\n/);
  assert.equal(existsSync(join(here.root, ".toscanini/flows/types.json")), false);
});

test("types 3: a list changed by hand in the form that Toscanini writes is not taken for one that it wrote", () => {
  const here = hunting(), path = join(here.root, ".toscanini/flows/types.json"), byHand = read(path).replace("Hunt it.", "By hand.");
  writeFileSync(path, byHand); choose(here, here.root, []);
  for (let turn = 0; turn < 2; turn += 1) assert.match(here.ok(here.root, "update", "--from", "studio"), /kept {3}\.toscanini\/flows\/types\.json \(changed by hand/);
  assert.equal(read(path), byHand);
});

test("types 5: without the record of the other flows, remove asks for an update first, doctor says it, and both work after it", () => {
  const here = hunting(withSkill(MAIN, skill), withSkill(HUNT, skill)), lock = join(here.root, ".toscanini/flows/lock.json"), mine = ".claude/agents/toscanini-bug-fix--rev.md";
  rmSync(lock); writeFileSync(join(here.root, mine), "By hand.\n");
  const files = filesIn(here.root), out = here.run(here.root, ["remove"]);
  assert.equal(out.status, 1); assert.match(out.stderr, /\.toscanini\/flows\/lock\.json is missing.*Run 'toscanini update'/);
  assert.deepEqual(filesIn(here.root), files);
  assert.match(here.run(here.root, ["doctor"]).stdout, /- \.toscanini\/flows\/lock\.json is missing\. Run 'toscanini update'\./);
  here.ok(here.root, "update"); here.ok(here.root, "remove");
  assert.deepEqual(second(here.root), [mine], "only what the person changed stays");
});

test("types: a list of flows without its record goes when the project has no other flow", () => {
  const here = hunting();
  rmSync(join(here.root, ".toscanini/flows/lock.json")); choose(here, here.root, []);
  here.ok(here.root, "update");
  assert.equal(existsSync(join(here.root, ".toscanini/flows/types.json")), false);
  assert.match(here.ok(here.root, "task", "start", "X", "--type", "bug-fix", "--session", "a"), /Flow: Mine\./);
});

test("types: what a version before remembers of a project is not all, so the flows of another developer are not written over", () => {
  const here = hunting(); saved(here);
  commit(here, here.root, (config) => { sayIn(config.others[0].flow, "Theirs."); return config; });
  // It wrote the main flow last, and knows nothing of the others.
  const file = join(here.home, "applied.json"), memory = JSON.parse(read(file)), { others: _, ...main } = readFlow(here.root);
  writeFileSync(file, JSON.stringify({ [here.root]: { ...memory[here.root], project: flowDigest(main), studio: "older" } }));
  const files = filesIn(here.root);
  assert.match(here.task(here.root), /Note: the flow in Studio and the one in this repository are different/);
  assert.deepEqual(filesIn(here.root), files);
});

test("types 18: how the tests run is kept in the main file alone, also when Studio cannot be reached", () => {
  const here = hunting(), types = read(here.root, ".toscanini/flows/types.json"), out = spawnSync(process.execPath, ["--import", resolve("tests/offline.mjs"), resolve("scripts/toscanini.mjs"), "tests", "/ | go | go test ./..."], { cwd: here.root, encoding: "utf8", env: { ...here.env, TOSCANINI_HOME: join(here.root, "app.js") } });
  assert.match(out.stdout, /only in this repository for now/, out.stderr);
  assert.deepEqual([read(here.root, ".toscanini/flows/types.json"), "others" in JSON.parse(read(here.root, ".toscanini/flow.json"))], [types, false]);
  assert.deepEqual([readFlow(here.root).tests, others(here.root)], [[{ dir: "/", command: "go test ./..." }], [["Bug hunt", "bug-fix", "production-bug"]]]);
});

test("types 15: the copy of a skill for the flow of a type is used again, without asking GitHub", () => {
  const here = hunting(MAIN, withSkill(HUNT, skill)), own = join(here.root, ".toscanini/flows/skills/spec-driven-development");
  rewrite(here, "Bug hunt", (flow) => sayIn(structuredClone(flow), "Hunt more."));
  // Nothing answers in this one.
  const out = spawnSync(process.execPath, ["--import", "data:text/javascript,globalThis.fetch=async()=>{throw new Error('no network')}", resolve("scripts/toscanini.mjs"), "update"], { cwd: here.root, encoding: "utf8", env: here.env });
  assert.equal(out.status, 0, out.stderr); assert.doesNotMatch(out.stdout, /no network|was not copied|stays at the version/);
  assert.equal(read(own, "SKILL.md"), "A skill.\n");
  assert.match(read(here.root, ".claude/agents/toscanini-bug-fix--dev.md"), /Hunt more\.|flows\/skills\/spec-driven-development\/SKILL\.md/);
  // When the flow leaves it, the task says that it went.
  rewrite(here, "Bug hunt", (flow) => withSkill(flow, null));
  assert.match(here.task(here.root), /These skills are not used here anymore and were removed: Spec-driven development\./);
});

test("types 31: a teammate of somebody else stays when the flow goes to other types, or becomes the main one", () => {
  const stranger = (flow) => flow.steps[1].agents[0].member;
  const given = () => { const here = hunting(); commit(here, here.root, (config) => { config.others[0].flow.steps[1].agents[0].member = "somebody-abc123"; return config; }); here.task(here.root); return here; };
  const moved = given(); choose(moved, moved.root, [["Bug hunt", "small-fix"]]); moved.ok(moved.root, "update");
  assert.deepEqual([others(moved.root), stranger(readFlow(moved.root).others[0].flow)], [[["Bug hunt", "small-fix"]], "somebody-abc123"]);
  settled(moved, moved.root);
  const main = given(); main.ok(main.root, "init", "--flow", "Bug hunt", "--yes");
  assert.deepEqual([others(main.root), stranger(readFlow(main.root).flow)], [[], "somebody-abc123"]);
  // With two of that name nobody can tell, so only the one in the same place has them.
  const two = given(); two.studio((store) => store.createFlow(typed({ ...flowOf("Bug hunt", "Another hunt."), about: "Second" })));
  two.studio((store) => { const project = store.projectAt(two.root), { id, rev, project: _, ...base } = store.flows([]).items.find(({ about }) => about === "Second"); store.saveProject(project.id, { ...project, others: [...project.others, { types: ["small-fix"], flow: id, base, changes: { agents: {}, added: [] } }] }, project.rev); });
  two.ok(two.root, "update");
  assert.deepEqual(readFlow(two.root).others.map(({ types, flow }) => [types[0], stranger(flow)]), [["small-fix", ""], ["bug-fix", "somebody-abc123"]]);
});

// ---- what comes and goes between Studio and the repository

test("types 28: Use it here keeps the flow of a type that says the same, with what was changed only here", () => {
  const here = hunting();
  here.studio((store) => { const project = store.projectAt(here.root); project.others[0].changes = { agents: { dev: { instructions: "Only here." } }, added: [] }; store.saveProject(project.id, project, project.rev); });
  here.ok(here.root, "update"); saved(here);
  commit(here, here.root, (config) => { sayIn(config.flow, "Theirs."); return config; });
  const [before] = here.project(here.root).others;
  here.ok(here.root, "update", "--from", "project");
  const [now] = here.project(here.root).others;
  assert.deepEqual([now.flow, now.changes, now.types], [before.flow, before.changes, before.types]);
  assert.deepEqual([runsIn(here, here.root).feature, runsIn(here, here.root)["bug-fix"]], ["Mine: Theirs.", "Bug hunt: Only here."]);
  assert.deepEqual(here.shows().flows, ["Bug hunt", "Mine", "Mine*"]);
  settled(here, here.root);
});

test("types 10, 28: what waits for a type is not lost when the person chooses the flows of the repository", () => {
  const here = hunting(); saved(here);
  here.studio((store) => { const project = store.projectAt(here.root); project.others[0].changes = { agents: { dev: { instructions: "Only here." } }, added: [] }; store.saveProject(project.id, project, project.rev); });
  rewrite(here, "Mine", (flow) => ({ ...flow, types: TYPES.slice(0, 2) }));
  assert.equal(here.project(here.root).others.length, 1);
  here.ok(here.root, "update"); assert.deepEqual(second(here.root), []); settled(here, here.root); saved(here);
  commit(here, here.root, (config) => { config.flow.types = TYPES; config.others = [{ types: ["bug-fix"], flow: projectConfig({ flow: typed(flowOf("Other hunt")) }).flow }]; return config; });
  assert.match(here.ok(here.root, "update", "--from", "project"), /What it had there stays in Studio as .*"Bug hunt, as shop had it"/);
  assert.equal(here.studio((store) => store.flows([]).items.find(({ name }) => name === "Bug hunt, as shop had it").steps[0].agents[0].instructions), "Only here.");
  assert.equal(runsIn(here, here.root)["bug-fix"], "Other hunt: Do dev.");
});

test("types 10, 29: init with a main flow that does not have the type says that the changes wait", () => {
  const here = hunting();
  here.studio((store) => { store.createFlow(typed(flowOf("Third", "Third way."), TYPES.slice(0, 2))); store.createFlow(typed(flowOf("Fourth", "Fourth way."))); const project = store.projectAt(here.root); project.others[0].changes = { agents: { dev: { instructions: "Only here." } }, added: [] }; store.saveProject(project.id, project, project.rev); });
  const said = here.ok(here.root, "init", "--flow", "Third", "--yes");
  assert.match(said, /Note: "shop" has changes of its own in the flow it uses for Bug fix, Production bug, "Bug hunt"\. "Third" does not have these types of work, so they wait in Studio and count again when it does\./);
  assert.doesNotMatch(said, /gone from Studio/); settled(here, here.root);
  assert.doesNotMatch(here.ok(here.root, "init", "--flow", "Fourth", "--yes"), /Note: "shop"/);
  assert.equal(runsIn(here, here.root)["bug-fix"], "Bug hunt: Only here.");
});

/** A flow of Studio changed only in this project, for Bug fix, and main flows without that type and with it. */
function waits(types = ["bug-fix"]) {
  const here = hunting(MAIN, HUNT, ...types);
  here.studio((store) => { store.createFlow(typed(flowOf("Third", "Third way."), TYPES.slice(0, 2))); store.createFlow(typed(flowOf("Fourth", "Fourth way."))); const project = store.projectAt(here.root); project.others[0].changes = { agents: { dev: { instructions: "Only here." } }, added: [] }; store.saveProject(project.id, project, project.rev); });
  here.ok(here.root, "update");
  return here;
}
test("types 10, 29: a type turned off while the changes for another one wait does not lose them, and the files say only the types of the main flow", () => {
  const here = waits(), root = here.root, types = () => JSON.parse(read(root, ".toscanini/flow.json")).types;
  here.studio((store) => { const project = store.projectAt(root); store.saveProject(project.id, { ...project, types: ["feature", "bug-fix"] }, project.rev); });
  here.ok(root, "init", "--flow", "Third", "--yes"); assert.deepEqual(types(), ["feature"]); settled(here, root);
  // A page that makes the list from the types of the main flow.
  here.studio((store) => { const project = store.projectAt(root); store.saveProject(project.id, { ...project, types: ["feature", "small-fix"] }, project.rev); });
  here.ok(root, "update"); assert.deepEqual(types(), ["feature", "small-fix"]);
  here.studio((store) => { const project = store.projectAt(root); store.saveProject(project.id, { ...project, types: ["feature"] }, project.rev); });
  assert.match(here.ok(root, "update"), /flow\.json/); assert.deepEqual(types(), ["feature"]); settled(here, root); saved(here);
  // Another developer says the same types, and the choice of the repository leaves nothing to choose.
  here.studio((store) => { const project = store.projectAt(root); store.saveProject(project.id, { ...project, types: null }, project.rev); }); here.ok(root, "update"); saved(here);
  commit(here, root, (config) => { config.types = ["feature"]; return config; });
  here.ok(root, "update", "--from", "project"); assert.deepEqual(types(), ["feature"]); settled(here, root);
  assert.equal(here.project(root).others.length, 1);
  assert.match(here.ok(root, "init", "--flow", "Fourth", "--yes"), /Flow: Fourth\nFor Bug fix: Bug hunt\n/);
  assert.deepEqual([runsIn(here, root), types()], [{ feature: "Fourth: Fourth way.", "bug-fix": "Bug hunt: Only here." }, ["feature", "bug-fix"]]);
  settled(here, root);
});

test("types 10, 29: init with the flow that waits as the main one names the types it waited for", () => {
  const here = waits(["bug-fix", "production-bug"]);
  here.ok(here.root, "init", "--flow", "Third", "--yes");
  const said = here.ok(here.root, "init", "--flow", "Bug hunt", "--yes");
  assert.match(said, /Note: "shop" has changes of its own in the flow it uses for Bug fix, Production bug, "Bug hunt"\. It becomes the main flow without them, and they are gone from Studio after this\./);
  assert.deepEqual([here.project(here.root).others, runsIn(here, here.root)["bug-fix"]], [[], "Bug hunt: Hunt it."]); settled(here, here.root);
});

/** Two changes in Studio, each with a task after it: both are in the project, and nobody is asked or needs --force. Only the first task can have
    something to say, `first`, of what it takes out of types.json. */
const reaches = (here, change, first = "") => {
  for (const words of ["From Studio.", "From Studio, again."]) {
    change(words); for (const session of ["a", "b"]) { assert.deepEqual(notesIn(here.ok(here.root, "task", "start", "X", "--type", "bug-fix", "--session", `${session} ${words}`.replace(/\W+/g, "-"))), first ? [first] : []); first = ""; }
    assert.match(read(here.root, ".claude/agents/toscanini-bug-fix--dev.md"), new RegExp(words.replaceAll(".", "\\."))); assert.equal(readFlow(here.root).others[0].flow.steps[0].agents[0].instructions, words);
  }
  settled(here, here.root);
};
/** What a command, a task or a conversation says in its notes, each once. That no hook sees a conversation is only for who starts a task in it. */
const notesIn = (said) => [...said.replace(UNSEEN, "").matchAll(/^Note: (.*)$/gm)].map(([, note]) => note);
/** The person writes in types.json, here and nowhere else. */
const byHand = (here, change) => { const path = join(here.root, ".toscanini/flows/types.json"), saved = JSON.parse(read(path)); change(saved.flows); writeFileSync(path, `${JSON.stringify(saved, null, 2)}\n`); };

const COPY = ".toscanini/runtime/types.json", LIST = ".toscanini/flows/types.json";
const stays = (...why) => `${LIST} was changed by hand, and a part of it does not count. ${why.join(" ")} Correct it there, or run 'toscanini update', which takes that part out and keeps a copy of the file.`;
const goesOut = (...why) => `A part of ${LIST}, changed by hand, does not count, so it goes out of the file. ${why.join(" ")} A copy of the whole file, as it was, goes to ${COPY}.`;

test("types 45: each thing by hand in types.json that does not count is named with its reason, and what counts is not", () => {
  const twice = (flow) => ({ ...flow, name: "Twice" }), gone = (id) => `the main flow, "Mine", has no such type of work`;
  for (const [name, change, why] of [
    ["a type that does not exist", (flows) => { flows[0].types.push("bugfx"); }, [`"Bug hunt" does not count for "bugfx": ${gone()}.`]],
    ["one that only the other flow has", (flows) => { flows[0].types.push("docs"); flows[0].flow.types.push({ id: "docs", name: "Bug fix" }); }, [`"Bug hunt" does not count for Bug fix ("docs"): ${gone()}.`]],
    ["a type that is off", (flows) => { flows[0].types.push("small-fix"); }, ['"Bug hunt" does not count for Small fix: turned off in this project.']],
    ["a type that an entry before it has", (flows) => { flows.push({ types: ["bug-fix"], flow: twice(flows[0].flow) }); }, ['"Twice" does not count for Bug fix: already given to "Bug hunt", earlier in the file.']],
    ["an entry before the one of Studio", (flows) => { flows.unshift({ types: ["bug-fix"], flow: twice(flows[0].flow) }); }, ['"Bug hunt" does not count for Bug fix: already given to "Twice", earlier in the file.']],
    ["the main flow again", (flows, main) => { flows.push({ types: ["production-bug"], flow: main }); }, ['"Mine" does not count for Production bug: it says the same as the main flow.']],
    ["no type", (flows) => { flows.push({ types: [], flow: twice(flows[0].flow) }); }, ['"Twice" does not count: it has no type of work.']],
    ["more than one, with a name in two lines", (flows) => { flows.push({ types: ["docs", "bug-fix", "small-fix", "chore"], flow: { ...flows[0].flow, name: "Two\nlines" } }); }, [`"Two lines" does not count for "docs", "chore": ${gone()}.`, '"Two lines" does not count for Bug fix: already given to "Bug hunt", earlier in the file.', '"Two lines" does not count for Small fix: turned off in this project.']],
    ["a type twice in one entry", (flows) => { flows[0].types.push("bug-fix"); }, []],
    ["one flow in two entries, and other words", (flows) => { flows[0].flow.about = "By hand."; flows.push({ types: ["production-bug"], flow: flows[0].flow }); }, []],
  ]) {
    const here = hunting(MAIN, HUNT, "bug-fix"); choose(here, here.root, [["Bug hunt", "bug-fix"]], { types: ["feature", "bug-fix", "production-bug"] }); here.ok(here.root, "update"); saved(here);
    byHand(here, (flows) => change(flows, readFlow(here.root).flow));
    const wrote = read(here.root, LIST), lines = here.run(here.root, ["doctor"]).stdout.split("\n");
    assert.deepEqual(unusedIn(here.root), why, name);
    assert.deepEqual(lines.filter((line) => line.startsWith(`- ${LIST}: `)), why.map((text) => `- ${LIST}: ${text}`), name);
    // The list is the one of what readFlow leaves out: without it, the project runs the same, and there is nothing to say.
    const runs = others(here.root); here.ok(here.root, "update", "--from", "project"); assert.deepEqual([others(here.root), unusedIn(here.root)], [runs, []], name);
    assert.equal(existsSync(join(here.root, COPY)) && read(here.root, COPY), why.length ? wrote : false, name);
  }
});

test("types 45: a task and a conversation say it each time, an update takes it out once and keeps a copy, and the rest by hand stays", () => {
  const here = hunting(MAIN, HUNT, "bug-fix"), why = '"Bug hunt" does not count for "bugfx": the main flow, "Mine", has no such type of work.', tell = `${stays(why)} Tell the person.`;
  saved(here); byHand(here, (flows) => { flows[0].types.push("bugfx"); });
  const wrote = read(here.root, LIST), files = filesIn(here.root), talk = talking(here, "a");
  for (let turn = 0; turn < 2; turn += 1) { assert.deepEqual(notesIn(here.task(here.root)), [tell]); assert.ok(here.talk(here.root).endsWith(` command. Note: ${tell}`)); }
  assert.deepEqual(notesIn(talk.start("bug-fix")), [tell]); assert.doesNotMatch(talk.task("next"), /does not count/);
  assert.doesNotMatch(talk.hook("SessionStart", { source: "compact" }).hookSpecificOutput.additionalContext, /does not count/);
  assert.deepEqual([filesIn(here.root), existsSync(join(here.root, COPY))], [files, false]);
  assert.deepEqual(notesIn(here.ok(here.root, "update", "--dry-run")), [goesOut(why)]); assert.equal(existsSync(join(here.root, COPY)), false);
  assert.equal(here.ok(here.root, "update"), `  create ${COPY}\n  update ${LIST}\n\nNote: ${goesOut(why)}\n`);
  assert.deepEqual([read(here.root, COPY), here.changed(here.root), others(here.root)], [wrote, "", [["Bug hunt", "bug-fix"]]]);
  settled(here, here.root);
  // The next copy takes the place of this one. What counts in it goes on being used.
  byHand(here, (flows) => { sayIn(flows[0].flow, "By hand."); flows[0].types.push("again"); });
  const [note, choice, ...more] = notesIn(here.task(here.root)); assert.match(note, /in Studio and the one in this repository are different/); assert.match(choice, /"again"/); assert.deepEqual(more, []);
  assert.match(here.ok(here.root, "update"), new RegExp(`^ {2}update ${COPY.replaceAll(".", "\\.")}\n`));
  assert.match(read(here.root, COPY), /"again"/); assert.match(read(here.root, ".claude/agents/toscanini-bug-fix--dev.md"), /By hand\./); assert.doesNotMatch(read(here.root, LIST), /again/);
});

test("types 45: correcting the file ends it, with no copy", () => {
  const here = hunting(MAIN, HUNT, "bug-fix"), was = read(here.root, LIST);
  byHand(here, (flows) => { flows[0].types.push("bugfx"); }); assert.equal(notesIn(here.task(here.root)).length, 1);
  writeFileSync(join(here.root, LIST), was); settled(here, here.root); assert.equal(existsSync(join(here.root, COPY)), false);
});

test("types 45: what Toscanini wrote is not named when the main flow loses its type, and what a person wrote is", () => {
  const less = (here) => { const path = join(here.root, ".toscanini/flow.json"), saved = JSON.parse(read(path)); saved.flow.types = TYPES.slice(0, 3); writeFileSync(path, JSON.stringify(saved)); };
  const two = () => { const here = hunting(MAIN, HUNT, "bug-fix"); here.studio((store) => store.createFlow(typed(flowOf("Other", "Other way.")))); choose(here, here.root, [["Bug hunt", "bug-fix"], ["Other", "production-bug"]]); here.ok(here.root, "update"); return here; };
  const clean = two(); less(clean); assert.deepEqual(unusedIn(clean.root), []);
  const beside = two(); byHand(beside, (flows) => sayIn(flows[0].flow, "By hand.")); less(beside); assert.deepEqual(unusedIn(beside.root), []);
  // An update that leaves the file as it is does not take what the person wrote for its own.
  const mine = two(); byHand(mine, (flows) => sayIn(flows[1].flow, "By hand.")); const wrote = read(mine.root, LIST), why = '"Other" does not count for Production bug ("production-bug"): the main flow, "Mine", has no such type of work.';
  rewrite(mine, "Mine", (flow) => ({ ...flow, types: TYPES.slice(0, 3) }));
  assert.deepEqual(notesIn(mine.ok(mine.root, "update", "--from", "studio")), [stays(why)]); assert.equal(read(mine.root, LIST), wrote);
  assert.deepEqual(notesIn(mine.task(mine.root)).filter((note) => note.includes("does not count")), [`${stays(why)} Tell the person.`]);
  assert.deepEqual(notesIn(mine.ok(mine.root, "update")), [goesOut(why)]); assert.equal(read(mine.root, COPY), wrote);
  settled(mine, mine.root);
  // The same with --force, which writes what Studio has at once.
  const forced = two(); byHand(forced, (flows) => sayIn(flows[1].flow, "By hand.")); rewrite(forced, "Mine", (flow) => ({ ...flow, types: TYPES.slice(0, 3) }));
  assert.deepEqual(notesIn(forced.ok(forced.root, "update", "--from", "studio", "--force")), [goesOut(why)]); assert.equal(read(forced.root, COPY), wrote); settled(forced, forced.root);
});

test("types 45: init, the tests of the project and a second clone say it too, and remove leaves the file", () => {
  const why = '"Bug hunt" does not count for "bugfx": the main flow, "Mine", has no such type of work.', wrong = () => { const here = hunting(MAIN, HUNT, "bug-fix"); byHand(here, (flows) => { flows[0].types.push("bugfx"); }); return here; };
  const again = wrong(); const said = again.ok(again.root, "init", "--yes"); assert.ok(notesIn(said).includes(goesOut(why))); assert.doesNotMatch(said, /Git ignores/); assert.ok(existsSync(join(again.root, COPY)));
  const other = wrong(); other.studio((store) => store.createFlow(typed(flowOf("Third", "Third way.")))); assert.ok(notesIn(other.ok(other.root, "init", "--flow", "Third", "--yes")).includes(goesOut(why.replace("Mine", "Third"))));
  const asked = wrong(); assert.ok(notesIn(asked.ok(asked.root, "tests", "/ | go | go test")).includes(`${goesOut(why)} Tell the person.`)); assert.ok(existsSync(join(asked.root, COPY)));
  const first = wrong(); saved(first); const clone = join(first.top, "clone"); first.git(first.top, "clone", "-q", first.root, clone);
  assert.ok(notesIn(first.task(clone)).includes(`${stays(why)} Tell the person.`));
  const out = wrong(); assert.match(out.ok(out.root, "remove"), /kept {3}\.toscanini\/flows\/types\.json \(changed by hand\)/); assert.match(read(out.root, LIST), /bugfx/);
});

test("types 45: the version before takes nothing out of the file, and what it takes from the main flow is not called an error", { skip }, () => {
  const here = hunting(MAIN, HUNT, "bug-fix"), file = read(here.root, LIST);
  rewrite(here, "Mine", (flow) => ({ ...flow, types: TYPES.slice(0, 2) })); byOld(here, here.root, "update", "--from", "studio");
  assert.equal(read(here.root, LIST), file); assert.deepEqual([unusedIn(here.root), notesIn(here.ok(here.root, "update"))], [[], []]); settled(here, here.root);
});

test("types 45: Studio's page gets the reasons while the file is like that, and Studio's choices go on reaching the project", async () => {
  const here = hunting(MAIN, HUNT, "bug-fix"), call = await opened(here), id = here.project(here.root).id, now = async () => (await call("GET", "/api/activity")).body[id];
  assert.equal("unused" in await now(), false);
  byHand(here, (flows) => { flows[0].types.push("bugfx"); });
  const why = '"Bug hunt" does not count for "bugfx": the main flow, "Mine", has no such type of work.';
  assert.deepEqual([(await now()).unused, "repository" in await now()], [[why], false]);
  // The same file, once it is what Toscanini wrote.
  const at = join(here.root, ".toscanini/flows/lock.json"), lock = read(at), more = JSON.parse(lock); more.files[LIST] = createHash("sha256").update(read(here.root, LIST)).digest("hex");
  writeFileSync(at, `${JSON.stringify(more)}\n`); assert.equal("unused" in await now(), false); writeFileSync(at, lock);
  reaches(here, (words) => rewrite(here, "Bug hunt", (flow) => sayIn(structuredClone(flow), words)), `${goesOut(why)} Tell the person.`);
  assert.equal("unused" in await now(), false);
});

test("types 46: a file that is not JSON says what is wrong and in which line, without the words of Node", () => {
  const good = JSON.stringify({ flows: [{ types: ["a", "b"], n: [-1.5e3, true, null, {}, []], text: "say \\ \"hi\" \u0007" }, { types: [] }] }, null, 2), line = (text) => good.split("\n").findIndex((one) => one.includes(text)) + 1;
  assert.deepEqual(parsed(good), JSON.parse(good));
  for (const [text, why] of [
    [good.replace('"a",', '"a"'), `a comma is missing in line ${line('"a"')}`],
    [good.replace("},\n", "}\n"), `a comma is missing in line ${line("},")}`],
    [good.replace('"b"', '"b",').replaceAll("\n", "\r\n"), `there is a comma too many in line ${line('"b"')}`],
    [`${good.slice(0, -2)},\n}`, `there is a comma too many in line ${good.split("\n").length - 1}`],
    [good.replace('"a"', '"a'), `it stops being valid JSON in line ${line('"a"')}`],
    [good.replace("true", "True"), `it stops being valid JSON in line ${line("true")}`],
    [`${good}\n}`, `it stops being valid JSON in line ${good.split("\n").length + 1}`],
    [good.replace('    {\n', '<<<<<<< HEAD\n    {\n'), "a merge conflict was left in it, in line 3"],
    [good.replace('"a",\n', '"a",\n=======\r\n'), `a merge conflict was left in it, in line ${line('"a"') + 1}`],
    [good.slice(0, -2), 'its end is missing, for example a "}"'], ["{", 'its end is missing, for example a "}"'],
    ["", "it is empty"], [" \n", "it is empty"],
    [`\ufeff${good}`, "it starts with a hidden mark, a BOM, so save it as UTF-8 without BOM"],
    [`${"[".repeat(200_000)}x`, "it is not valid JSON"],
  ]) assert.throws(() => parsed(text), (error) => { assert.equal(error.message, why); return true; });
});

test("types 46: a types.json that cannot be used says why in each place, stays as it is, and hides nothing of the other projects", async () => {
  const here = hunting(MAIN, HUNT, "bug-fix"), path = join(here.root, LIST), good = read(path), other = here.repository("two", null); here.ok(other, "init", "--flow", "Mine", "--yes");
  const call = await opened(here), id = here.project(here.root).id, next = here.project(other).id, now = async () => { const { status, body } = await call("GET", "/api/activity"); assert.equal(status, 200); assert.ok(body[next]); assert.equal("unused" in body[next], false); return body[id]; };
  const change = (work) => { const saved = JSON.parse(good); work(saved.flows); return JSON.stringify(saved); };
  for (const [text, why] of [
    [good.replace(",\n", "\n"), "a comma is missing in line 2"],
    [`<<<<<<< HEAD\n${good}`, "a merge conflict was left in it, in line 1"],
    ["[]", 'it has no list of flows, "flows"'], ["null", 'it has no list of flows, "flows"'],
    [change((flows) => { flows.push(null); }), 'flow 2 has no list of types of work, "types"'],
    [change((flows) => { delete flows[0].types; }), '"Bug hunt" has no list of types of work, "types"'],
    [change((flows) => { flows[0].types.push("Bug Fix"); }), '"Bug hunt" has an unknown type of work, "Bug Fix"'],
    [change((flows) => { flows[0].flow.steps[0].agents[0].more = "x"; }), 'in "Bug hunt", more skills must be a list'],
    [change((flows) => { flows[0].flow.types = [null]; }), 'in "Bug hunt", a part of it is missing or has another form'],
  ]) {
    writeFileSync(path, text);
    const says = `${LIST} cannot be used: ${why}. Correct it, or restore it from Git, and run this again.`;
    for (const args of [["task", "start", "X", "--type", "feature"], ["update"], ["update", "--from", "studio"], ["init", "--yes"], ["doctor"]]) {
      const out = here.run(here.root, args); assert.deepEqual([out.status, out.stdout, out.stderr], [1, "", `toscanini: ${says}\n`], args.join(" "));
    }
    // Also when the conversation before said it a moment ago.
    for (let turn = 0; turn < 2; turn += 1) assert.ok(here.talk(here.root).endsWith(` command. Note: ${says} Tell the person.`), why);
    assert.deepEqual((await now()).unused, [`It cannot be used: ${why}. No new task starts here until it is corrected.`]);
    assert.equal(read(path), text);
  }
  const main = join(here.root, ".toscanini/flow.json"), flow = read(main); rmSync(main); assert.equal("unused" in await now(), false, "without a flow there is nothing to say"); writeFileSync(main, flow);
  writeFileSync(path, good); assert.equal("unused" in await now(), false); settled(here, here.root);
  // flow.json has the same words, in the task. It is not the file that the page speaks of.
  writeFileSync(main, flow.replace(",\n", "\n"));
  assert.equal(here.run(here.root, ["task", "start", "X", "--type", "feature"]).stderr, "toscanini: .toscanini/flow.json cannot be used: a comma is missing in line 2. Correct it, or restore it from Git, and run this again.\n");
  assert.equal("unused" in await now(), false);
});

/** The person has another flow, Other, in Studio, and it is the one for Production bug. */
const two = (hunt = "bug-fix") => { const here = hunting(MAIN, HUNT, hunt); here.studio((store) => store.createFlow(typed(flowOf("Other", "Other way.")))); choose(here, here.root, [["Bug hunt", hunt], ["Other", "production-bug"]]); here.ok(here.root, "update"); saved(here); return here; };
const mine = (type, words = "Mine only.") => ({ types: [type], flow: typed(flowOf("Mine too", words)) });
const turn = (here, more) => choose(here, here.root, [["Bug hunt", "bug-fix"]], more);

test("types 47: what a person wrote goes with its name and a copy when the change in Studio makes it count, and that change arrives", () => {
  const uses = (type, flow) => `"Mine too" does not count for ${type}: this project uses "${flow}".`;
  for (const [name, start, wrote, change, why, arrived] of [
    ["the main flow gets the type", () => hunting(typed(flowOf("Mine"), TYPES.filter(({ id }) => id !== "small-fix")), HUNT, "bug-fix"), (flows) => flows.push(mine("small-fix")),
      (here) => rewrite(here, "Mine", (flow) => ({ ...flow, types: TYPES })), uses("Small fix", "Mine"), (here) => readFlow(here.root).flow.types.length === 4],
    ["the type is turned on", () => { const here = hunting(MAIN, HUNT, "bug-fix"); turn(here, { types: ["feature", "bug-fix"] }); here.ok(here.root, "update"); return here; }, (flows) => flows.push(mine("small-fix")),
      (here) => turn(here, { types: null }), uses("Small fix", "Mine"), (here) => readFlow(here.root).types === null],
    ["an entry like the main flow, and the main flow changes", () => hunting(MAIN, HUNT, "bug-fix"), (flows, main) => flows.push({ types: ["production-bug"], flow: main }),
      (here) => rewrite(here, "Mine", (flow) => sayIn(structuredClone(flow), "New words.")), '"Mine" does not count for Production bug: this project uses another version of it.', (here) => readFlow(here.root).flow.steps[0].agents[0].instructions === "New words."],
    ["the type gets another flow", () => { const here = two(); turn(here, { types: ["feature", "bug-fix"] }); here.ok(here.root, "update"); return here; }, (flows) => flows.push(mine("production-bug")),
      (here) => choose(here, here.root, [["Bug hunt", "bug-fix"], ["Other", "production-bug"]], { types: null }), uses("Production bug", "Other"), (here) => others(here.root).length === 2],
  ]) for (const command of ["task", "update", "init"]) {
    const here = start(); saved(here); byHand(here, (flows) => wrote(flows, readFlow(here.root).flow)); const file = read(here.root, LIST);
    assert.equal(unusedIn(here.root).length, 1, name); change(here);
    assert.deepEqual(notesIn(here.ok(here.root, "update", "--dry-run")), [goesOut(why)], name); assert.deepEqual([read(here.root, LIST), existsSync(join(here.root, COPY))], [file, false], name);
    const said = command === "task" ? here.task(here.root) : command === "init" ? here.ok(here.root, "init", "--yes") : here.ok(here.root, "update");
    assert.deepEqual(notesIn(said).filter((note) => note.includes("does not count")), [command === "task" ? `${goesOut(why)} Tell the person.` : goesOut(why)], `${name}, ${command}`);
    assert.deepEqual([read(here.root, COPY), arrived(here)], [file, true], `${name}, ${command}`); settled(here, here.root);
  }
});

test("types 47: init with a main flow that has the type of an entry by hand names it and keeps a copy", () => {
  const here = hunting(typed(flowOf("Mine"), TYPES.slice(0, 3)), HUNT, "bug-fix"); here.studio((store) => store.createFlow(typed(flowOf("Third", "Third way."))));
  byHand(here, (flows) => flows.push(mine("production-bug"))); const file = read(here.root, LIST), why = '"Mine too" does not count for Production bug: this project uses "Third".', init = ["init", "--flow", "Third", "--yes"];
  assert.deepEqual(notesIn(here.ok(here.root, ...init, "--dry-run")), [goesOut(why)]); assert.equal(read(here.root, LIST), file);
  assert.ok(notesIn(here.ok(here.root, ...init)).includes(goesOut(why)));
  assert.deepEqual([read(here.root, COPY), readFlow(here.root).flow.name, others(here.root)], [file, "Third", [["Bug hunt", "bug-fix"]]]); settled(here, here.root);
});

test("types 47: with --force what counted by hand is named and copied too, and an update before it does not make it Toscanini's", () => {
  const change = (here, words) => rewrite(here, "Bug hunt", (flow) => sayIn(structuredClone(flow), words)), why = '"Bug hunt" does not count for Bug fix: this project uses another version of it.';
  const forced = hunting(MAIN, HUNT, "bug-fix"); byHand(forced, (flows) => sayIn(flows[0].flow, "By hand.")); const file = read(forced.root, LIST); change(forced, "Studio.");
  assert.deepEqual(notesIn(forced.ok(forced.root, "update", "--from", "studio", "--force")), [goesOut(why)]); assert.equal(read(forced.root, COPY), file); settled(forced, forced.root);
  // The update writes the file as it is, and the next change in Studio is what takes the words out.
  const later = hunting(MAIN, HUNT, "bug-fix"); byHand(later, (flows) => sayIn(flows[0].flow, "By hand.")); later.ok(later.root, "update"); const again = read(later.root, LIST); change(later, "Studio.");
  assert.deepEqual(notesIn(later.task(later.root)), [`${goesOut(why)} Tell the person.`]); assert.equal(read(later.root, COPY), again); assert.equal(readFlow(later.root).others[0].flow.steps[0].agents[0].instructions, "Studio."); settled(later, later.root);
  const out = hunting(MAIN, HUNT, "bug-fix"); byHand(out, (flows) => sayIn(flows[0].flow, "By hand.")); out.ok(out.root, "update");
  assert.match(out.ok(out.root, "remove"), /kept {3}\.toscanini\/flows\/types\.json \(changed by hand\)/); assert.match(read(out.root, LIST), /By hand\./);
});

test("types 47: what Studio took is not of the person anymore, from the command line and from Studio", async () => {
  const here = hunting(MAIN, HUNT, "bug-fix"), call = await opened(here); byHand(here, (flows) => flows.push({ types: ["production-bug"], flow: { ...flows[0].flow, name: "Twice" } }));
  assert.equal((await here.uses(call, here.root)).status, 200); choose(here, here.root, [["Bug hunt", "bug-fix"]]);
  assert.deepEqual(notesIn(here.task(here.root)), []); assert.deepEqual([others(here.root), existsSync(join(here.root, COPY))], [[["Bug hunt", "bug-fix"]], false]); settled(here, here.root);
});

test("types 47: a field that Toscanini does not know, and a name written twice, are named and copied", () => {
  const here = hunting(MAIN, HUNT, "bug-fix"), path = join(here.root, LIST);
  byHand(here, (flows) => { flows[0].why = "Because."; flows[0].flow.color = "red"; flows[0].flow.steps[0].agents[0].note = "Ask Ana."; });
  writeFileSync(path, read(path).replace('"schemaVersion": 1,', '"schemaVersion": 1,\n  "about": "Ours.",').replace('"instructions": ', '"instructions": "Lost.", "instructions": '));
  const file = read(path), why = ['"Bug hunt" has something that Toscanini does not use: "color", "note", "why".', 'The file has something that Toscanini does not use: "about".', "The same name is written twice in one part of the file, and only the last one counts."];
  assert.deepEqual(unusedIn(here.root), why); assert.deepEqual(notesIn(here.ok(here.root, "update")), [goesOut(...why)]);
  assert.equal(read(here.root, COPY), file); settled(here, here.root);
});

test("types 47: the copy has the same bytes", () => {
  const here = hunting(MAIN, HUNT, "bug-fix"), path = join(here.root, LIST); byHand(here, (flows) => flows[0].types.push("bugfx"));
  const file = JSON.stringify(JSON.parse(read(path)), null, 4).replaceAll("\n", "\r\n"); writeFileSync(path, file);
  here.ok(here.root, "update"); assert.equal(read(here.root, COPY), file); settled(here, here.root);
});

test("types 47: a file that cannot be used, without the main one, goes only with --force, with the reason and a copy", () => {
  const here = hunting(MAIN, HUNT, "bug-fix"), path = join(here.root, LIST), file = read(path).replace(",\n", "\n"), init = ["init", "--flow", "Mine", "--yes"];
  writeFileSync(path, file); rmSync(join(here.root, ".toscanini/flow.json"));
  assert.ok(notesIn(here.run(here.root, init).stdout).includes(`${LIST} cannot be used: a comma is missing in line 2. Correct it, or restore it from Git, and run this again.`)); assert.equal(read(path), file);
  rmSync(join(here.root, ".toscanini/flow.json"));
  assert.ok(notesIn(here.ok(here.root, ...init, "--force")).includes(`${LIST} cannot be used: a comma is missing in line 2. What is in it goes out of the project, and a copy of the whole file, as it was, goes to ${COPY}.`));
  assert.deepEqual([read(here.root, COPY), others(here.root)], [file, [["Bug hunt", "bug-fix"]]]); settled(here, here.root);
});

test("types 48: what Toscanini wrote is not called an error when its type is turned off, or when it is the same as the main flow", () => {
  for (const change of [(here) => choose(here, here.root, [["Bug hunt", "bug-fix"], ["Other", "production-bug"]], { types: ["feature", "small-fix", "bug-fix"] }), (here) => rewrite(here, "Mine", (flow) => ({ ...flow, name: "Other", steps: typed(flowOf("Other", "Other way.")).steps }))]) {
    const here = two(); byHand(here, (flows) => sayIn(flows[0].flow, "By hand.")); assert.deepEqual(unusedIn(here.root), []);
    change(here); assert.match(here.ok(here.root, "update", "--from", "studio"), /kept {3}\.toscanini\/flows\/types\.json/);
    assert.deepEqual([JSON.parse(read(here.root, LIST)).flows.length, others(here.root), unusedIn(here.root)], [2, [["Bug hunt", "bug-fix"]], []]);
  }
});

test("types 48: while the file stays, what a person wrote stays of the person", () => {
  const here = two(); byHand(here, (flows) => sayIn(flows[1].flow, "By hand.")); const file = read(here.root, LIST), record = () => JSON.parse(read(here.root, ".toscanini/flows/lock.json")).entries, entries = record();
  here.ok(here.root, "update", "--from", "studio"); assert.deepEqual([read(here.root, LIST), record()], [file, entries]);
  rewrite(here, "Mine", (flow) => ({ ...flow, types: TYPES.slice(0, 3) })); const why = '"Other" does not count for Production bug ("production-bug"): the main flow, "Mine", has no such type of work.';
  assert.deepEqual(notesIn(here.ok(here.root, "update", "--from", "studio", "--force")), [goesOut(why)]); assert.equal(read(here.root, COPY), file); settled(here, here.root);
});

test("types 48: 'toscanini update' is only advised where it works", () => {
  const here = hunting(MAIN, HUNT, "bug-fix"); byHand(here, (flows) => { sayIn(flows[0].flow, "By hand."); flows[0].types.push("bugfx"); }); rewrite(here, "Bug hunt", (flow) => sayIn(structuredClone(flow), "Studio."));
  assert.equal(here.run(here.root, ["update"]).status, 1);
  const why = '"Bug hunt" does not count for "bugfx": the main flow, "Mine", has no such type of work.', text = `${LIST} was changed by hand, and a part of it does not count. ${why} Correct it there.`;
  const [choice, note, ...more] = notesIn(here.task(here.root)); assert.match(choice, /are different/); assert.deepEqual([note, more], [`${text} Tell the person.`, []]);
  assert.deepEqual(notesIn(here.ok(here.root, "update", "--from", "studio", "--dry-run")), [text]);
});

test("types 48: an answer about the tests does not keep Studio's flows out, and without the project in Studio it says what goes", () => {
  const here = two(); byHand(here, (flows) => flows[0].types.push("bugfx")); const file = read(here.root, LIST), why = '"Bug hunt" does not count for "bugfx": the main flow, "Mine", has no such type of work.';
  choose(here, here.root, [["Other", "bug-fix"]]);
  assert.ok(notesIn(here.ok(here.root, "tests", "/ | go | go test")).includes(`${goesOut(why)} Tell the person.`)); assert.deepEqual([read(here.root, COPY), others(here.root)], [file, [["Other", "bug-fix"]]]); settled(here, here.root);
  const away = two(); byHand(away, (flows) => flows[0].types.push("bugfx")); away.studio((store) => store.removeProject(store.projectAt(away.root).id)); const wrote = read(away.root, LIST), said = away.ok(away.root, "tests", "/ | go | go test");
  assert.match(said, /this project is not in Studio on this computer/); assert.ok(notesIn(said).includes(`${goesOut(why)} Tell the person.`)); assert.equal(read(away.root, COPY), wrote);
});

test("types 46: a long type that is not known is cut inside its quotes", () => {
  const here = hunting(MAIN, HUNT, "bug-fix"); byHand(here, (flows) => flows[0].types.push(`B${"x".repeat(200)}`));
  assert.throws(() => readFlow(here.root), (error) => error.why === `"Bug hunt" has an unknown type of work, "B${"x".repeat(79)}"`);
});

test("types 3: an entry by hand that says the same as the main flow does not keep Studio's next changes out", () => {
  const here = hunting(MAIN, HUNT, "bug-fix");
  byHand(here, (flows) => flows.push({ types: ["production-bug"], flow: readFlow(here.root).flow }));
  reaches(here, (words) => rewrite(here, "Bug hunt", (flow) => sayIn(structuredClone(flow), words)), `${goesOut('"Mine" does not count for Production bug: it says the same as the main flow.')} Tell the person.`);
  assert.deepEqual(others(here.root), [["Bug hunt", "bug-fix"]]);
});

test("types 3: after the person takes a list changed by hand into Studio, another flow for the type reaches the project", () => {
  const here = hunting(MAIN, HUNT, "bug-fix");
  byHand(here, (flows) => flows.push({ types: ["bug-fix"], flow: { ...flows[0].flow, name: "Twice" } }));
  here.ok(here.root, "update", "--from", "project");
  reaches(here, (words) => { here.studio((store) => store.createFlow(typed(flowOf(words, words)))); choose(here, here.root, [[words, "bug-fix"]]); });
});

test("types 10: when the only type that is on waits, the files say it, and not that all are on", () => {
  const here = waits(); choose(here, here.root, [["Bug hunt", "bug-fix"]], { types: ["bug-fix"] });
  here.ok(here.root, "init", "--flow", "Third", "--yes"); here.ok(here.root, "update");
  assert.deepEqual(JSON.parse(read(here.root, ".toscanini/flow.json")).types, ["bug-fix"]);
});

/** The only type that is on, Bug fix, is not in the new main flow: with a changed flow that waits for it, or with one flow only. */
function noneOn(waiting) {
  const here = waiting ? waits() : known(MAIN);
  if (!waiting) here.studio((store) => store.createFlow(typed(flowOf("Third", "Third way."), TYPES.slice(0, 2))));
  choose(here, here.root, waiting ? [["Bug hunt", "bug-fix"]] : [], { types: ["bug-fix"] });
  here.ok(here.root, "init", "--flow", "Third", "--yes"); here.ok(here.root, "update");
  return here;
}
const tasksIn = (root) => { const path = join(root, ".toscanini/runtime/tasks"); return existsSync(path) ? readdirSync(path) : []; };

const NONE_ON = `No type of work is on in this project: its main flow, "Third", does not have the ones that were chosen. It has: New feature, Small fix. Do not start a task or choose for the person. Ask them to open Projects in Toscanini Studio and choose a flow for each type of work they want here, with "Different flow for a type". Then start the task again. If it says this again, the choice is not in the files of this project yet. Ask them to open 'toscanini studio' on a computer where it shows the choice, run 'toscanini update' in this project there, in a terminal, and do what it says. If that is another computer, they also commit and push there, and pull here.`;

test("types 8, 10: with no type that is on in the main flow no task starts, whatever type is said, and it says the way out", () => {
  for (const waiting of [true, false]) {
    const here = noneOn(waiting);
    for (const type of [["--type", "bug-fix"], ["--type", "feature"], []]) {
      const out = here.run(here.root, ["task", "start", "X", ...type, "--session", "a"]);
      assert.equal(out.status, 1, `${waiting} ${type}: ${out.stdout}`);
      assert.equal(out.stderr, `toscanini: ${NONE_ON}\n`);
      assert.deepEqual(tasksIn(here.root), []);
    }
  }
});

test("types 8, 10: a type turned on starts again, and the one that waited has its flow when the main flow gets it back", () => {
  const here = noneOn(true);
  here.studio((store) => { const project = store.projectAt(here.root); store.saveProject(project.id, { ...project, types: ["feature", "bug-fix"] }, project.rev); });
  assert.match(talking(here, "a").start("feature"), /^Type of work: New feature\. Flow: Third\./);
  rewrite(here, "Third", (flow) => ({ ...flow, types: TYPES.slice(0, 3) }));
  const bug = talking(here, "b"); assert.match(bug.start("bug-fix"), /^Type of work: Bug fix\. Flow: Bug hunt\./);
  assert.equal(bug.record().flow.steps[0].agents[0].instructions, "Only here.");
});

test("types 8, 10: a main flow without types starts as before, also with an old list, and a list that is right in part keeps the types it has", () => {
  for (const types of [null, ["bug-fix"]]) {
    const here = computer(), root = here.repository("shop", typed(flowOf("Plain"), []), { types }), talk = talking(here, "a", root);
    assert.match(talk.task("start", "X"), /^Flow: Plain\./); assert.equal(talk.record().type, null);
  }
  const here = computer(), root = here.repository("shop", typed(flowOf("Third"), TYPES.slice(0, 2)), { types: ["bug-fix", "feature"] });
  assert.match(here.run(root, ["task", "start", "X", "--type", "bug-fix", "--session", "a"]).stderr, /Say the type of work with --type: feature\n/); assert.deepEqual(tasksIn(root), []);
  const talk = talking(here, "a", root); assert.match(talk.start("feature"), /^Type of work: New feature\. Flow: Third\./); assert.equal(talk.record().type, "feature");
});

/** What a start that is refused says, all of it. */
const refused = (here, ...args) => { const out = here.run(here.root, ["task", "start", ...args]); assert.deepEqual([out.status, out.stdout], [1, ""]); return out.stderr; };

test("types 8, 10: when the repository came with another main flow, the refusal says first to choose a side, and doing it lets a task start", () => {
  for (const [from, flow] of [["project", "Third"], ["studio", "Mine"]]) {
    const here = known(MAIN); choose(here, here.root, [], { types: ["bug-fix"] }); here.ok(here.root, "update"); saved(here);
    commit(here, here.root, (config) => ({ ...config, flow: projectConfig({ flow: typed(flowOf("Third", "Third way."), TYPES.slice(0, 2)) }).flow }));
    const note = (more) => `toscanini: Note: the flow in Studio and the one in this repository are different. This task uses the repository's, "Third".${more} Tell the person to choose with 'toscanini update --from studio' or '--from project', or in Studio, in Projects.\n\n${NONE_ON}\n`;
    assert.equal(refused(here, "X", "--type", "feature", "--session", "a"), note(" Studio shows both."));
    assert.equal(refused(here, "X", "--type", "feature", "--session", "a"), note(" Studio shows both."), "it says it each time");
    assert.deepEqual(tasksIn(here.root), []);
    here.ok(here.root, "update", "--from", from); choose(here, here.root, [], { types: ["feature", "bug-fix"] });
    assert.ok(talking(here, "a").start("feature").startsWith(`Type of work: New feature. Flow: ${flow}.`), from);
  }
});

test("types 8, 45: a refusal says too what does not count in a types.json changed by hand", () => {
  const here = hunting(MAIN, HUNT, "bug-fix"); choose(here, here.root, [["Bug hunt", "bug-fix"]], { types: ["feature", "bug-fix"] }); here.ok(here.root, "update"); saved(here);
  byHand(here, (flows) => { flows[0].types.push("bugfx"); });
  const note = `toscanini: Note: ${stays('"Bug hunt" does not count for "bugfx": the main flow, "Mine", has no such type of work.')} Tell the person.\n\n`;
  assert.equal(refused(here, "X", "--type", "small-fix", "--session", "a"), `${note}"Small fix" is not used in this project. Ask the person which one to use: feature (New feature), bug-fix (Bug fix)\n`);
  const none = noneOn(false); mkdirSync(join(none.root, ".toscanini/flows"), { recursive: true }); writeFileSync(join(none.root, LIST), JSON.stringify({ schemaVersion: 1, flows: [mine("bug-fix")] }));
  const said = refused(none, "X", "--type", "feature", "--session", "a");
  assert.ok(said.startsWith("toscanini: Note: ") && said.endsWith(`\n\n${NONE_ON}\n`), said); assert.equal(said.split(`${LIST} was changed by hand`).length, 2, said);
});

test("types 8, 10: a refusal says that Studio could not be read", () => {
  const here = noneOn(false); for (const name of readdirSync(here.home).filter((one) => one.startsWith("toscanini.db"))) rmSync(join(here.home, name)); writeFileSync(join(here.home, "toscanini.db"), "not a database, ".repeat(100));
  const said = refused(here, "X", "--type", "feature", "--session", "a");
  assert.match(said, /^toscanini: Note: Toscanini could not check Studio for changes \([^\n]+\)\. This task uses the flow in the repository\.\n\nNo type of work/); assert.ok(said.endsWith(`\n\n${NONE_ON}\n`), said);
});

test("types 8, 10: when a command cannot read Studio and a conversation just did, a type turned on is refused again, and what the refusal asks for lets the task start", () => {
  const here = noneOn(false), { TOSCANINI_HOME: home } = here.env, closed = join(here.top, "closed"); writeFileSync(closed, "");
  /** A command of the coding agent, which is kept away from the home folder. */
  const away = (work) => { here.env.TOSCANINI_HOME = join(closed, ".toscanini"); try { return work(); } finally { here.env.TOSCANINI_HOME = home; } };
  const start = () => refused(here, "X", "--type", "feature", "--session", "a");
  here.talk(here.root); assert.equal(away(start), `toscanini: ${NONE_ON}\n`);
  choose(here, here.root, [], { types: ["feature", "bug-fix"] }); assert.equal(away(start), `toscanini: ${NONE_ON}\n`); assert.deepEqual(tasksIn(here.root), []);
  here.ok(here.root, "update");
  assert.match(away(() => talking(here, "a").start("feature")), /^Type of work: New feature\. Flow: Third\./);
});

const DIFFERENT = "\nNote: the repository has a different flow from your Studio, because it was changed there. The repository's stays. To use Studio's here, first make sure that .toscanini is committed, or keep a copy of it, because the repository's flow is replaced. Then run 'toscanini update --from studio'.\n";
const OTHER = `This project is up to date.\n${DIFFERENT}`;

test("types 8, 10: where the files do not have the choice that Studio has, what the refusal and then the update say lets a task start", () => {
  const ways = {
    "a branch made before the choice": (here) => {
      here.git(here.root, "branch", "older"); choose(here, here.root, [], { types: ["feature", "bug-fix"] }); here.ok(here.root, "update"); saved(here);
      here.git(here.root, "checkout", "-q", "older");
    },
    "a teammate's commit with only another list of types": (here) => {
      choose(here, here.root, [], { types: ["feature", "bug-fix"] }); here.ok(here.root, "update"); saved(here);
      const mate = computer(), theirs = join(mate.top, "shop"); mate.git(mate.top, "clone", "-q", here.root, theirs); mate.ok(theirs, "init", "--yes");
      choose(mate, theirs, [], { types: ["bug-fix"] }); mate.ok(theirs, "update"); saved(mate, theirs); here.git(here.root, "pull", "-q", theirs, "main");
    },
  };
  for (const [name, arrange] of Object.entries(ways)) {
    const here = noneOn(false); saved(here); arrange(here);
    const start = () => refused(here, "X", "--type", "feature", "--session", "a");
    assert.equal(start(), `toscanini: ${NONE_ON}\n`, name); assert.deepEqual(tasksIn(here.root), []);
    // To the letter: the refusal says to run the update and to do what it says, and the command is the one in its text.
    const said = here.ok(here.root, "update"), command = said.match(/run 'toscanini ([^']+)'/)?.[1];
    assert.equal(said, OTHER, name);
    here.ok(here.root, ...command.split(" "));
    assert.match(talking(here, "a").start("feature"), /^Type of work: New feature\. Flow: Third\./, name);
    assert.equal(here.ok(here.root, "update"), "This project is up to date.\n", name);
  }
});

test("types 8, 10: an agent changed by hand can be read back after doing what the note of the update says, with Git and without", () => {
  const FLOW = ".toscanini/flow.json", AGENT = ".claude/agents/toscanini-dev.md", words = (text) => JSON.parse(text).flow.steps[0].agents[0].instructions;
  for (const way of ["commit", "committed before", "copy, without Git"]) {
    const here = known(MAIN), { root } = here, copy = join(here.top, "copy"); assert.equal(here.changed(root), "");
    if (way === "copy, without Git") rmSync(join(root, ".git"), { recursive: true });
    const config = JSON.parse(read(root, FLOW)); sayIn(config.flow, "By hand."); writeFileSync(join(root, FLOW), `${JSON.stringify(config, null, 2)}\n`);
    // A dry run writes nothing, so the command would not work yet: it says only what is so, and the real update says the way.
    const dry = here.ok(root, "update", "--dry-run"); assert.ok(dry.endsWith(DIFFERENT.replace(/ To use Studio's here.*/, "")), `${way}: ${dry}`); assert.doesNotMatch(dry, /--from/, way);
    if (way === "committed before") { here.ok(root, "update"); saved(here); }
    if (way !== "copy, without Git") assert.equal(here.git(root, "status", "--porcelain", FLOW), way === "commit" ? ` M ${FLOW}\n` : "", way);
    const said = here.ok(root, "update"), command = said.match(/run 'toscanini ([^']+)'/)?.[1];
    assert.ok(said.endsWith(DIFFERENT), `${way}: ${said}`); assert.equal(words(read(root, FLOW)), "By hand.", way); assert.match(read(root, AGENT), /By hand\./, way);
    // To the letter: only .toscanini, and then the command in the text.
    if (way === "commit") { here.git(root, "add", ".toscanini"); here.git(root, "commit", "-qm", "by hand"); }
    if (way === "copy, without Git") cpSync(join(root, ".toscanini"), copy, { recursive: true });
    else assert.equal(here.git(root, "status", "--porcelain", ".toscanini"), "", way);
    here.ok(root, ...command.split(" "));
    assert.equal(words(read(root, FLOW)), "Do dev.", way); assert.match(read(root, AGENT), /Do dev\./, way); assert.doesNotMatch(read(root, AGENT), /By hand\./, way);
    assert.equal(words(way === "copy, without Git" ? read(copy, "flow.json") : here.git(root, "show", `HEAD:${FLOW}`)), "By hand.", way);
    assert.equal(here.ok(root, "update"), "This project is up to date.\n", way);
  }
});

test("types 8: a refusal with nothing to note says only why", () => {
  const here = hunting(); choose(here, here.root, [["Bug hunt", "bug-fix"]], { types: ["feature", "bug-fix"] }); here.ok(here.root, "update"); talking(here, "a").start("feature");
  for (const [args, why] of [
    [["", "--type", "feature"], 'Give the task a short title: toscanini task start "<title>" --type <type>'],
    [["X", "--type", "small-fix"], '"Small fix" is not used in this project. Ask the person which one to use: feature (New feature), bug-fix (Bug fix)'],
    [["X"], "Say the type of work with --type: feature, bug-fix"],
    [["X", "--type", "feature"], '"X" is still open in this session. Finish it, or close it with \'toscanini task cancel "<reason>"\' if the person asks.'],
  ]) assert.equal(refused(here, ...args, "--session", "a"), `toscanini: ${why}\n`);
});

test("types 5: remove names what stays when the record was lost after a list was changed by hand", () => {
  for (const lost of [false, true]) {
    const here = hunting(MAIN, HUNT, "bug-fix"), path = join(here.root, ".toscanini/flows/types.json"), byHand = read(path).replace("Hunt it.", "By hand.");
    writeFileSync(path, byHand); rmSync(join(here.root, ".toscanini/flows/lock.json"));
    if (lost) rewrite(here, "Mine", (flow) => ({ ...flow, types: TYPES.slice(0, 2) }));
    here.ok(here.root, "update", "--from", "studio"); assert.equal(read(path), byHand);
    // With its types gone from the main flow the list counts for nothing, so remove asks for an update, and that one ends it.
    if (lost) assert.match(here.run(here.root, ["remove"]).stderr, /Run 'toscanini update'/);
    here.ok(here.root, "update"); assert.equal(existsSync(path), !lost);
    const said = here.ok(here.root, "remove"), left = second(here.root);
    assert.ok(left.includes(".claude/agents/toscanini-bug-fix--dev.md") && left.includes(".codex/agents/toscanini-bug-fix--dev.toml"));
    for (const file of left) assert.ok(said.includes(file), `${file} stays, and is named`);
    assert.match(said, /Note: these files of the other flows stay, because lock\.json does not say who wrote them/);
  }
});

test("types 5: remove names the agents of the other flows also when their list and its record are both gone", () => {
  const here = hunting(MAIN, HUNT, "bug-fix"); for (const name of ["types.json", "lock.json"]) rmSync(join(here.root, ".toscanini/flows", name));
  const said = here.ok(here.root, "remove"), left = second(here.root);
  assert.deepEqual(left, [".claude/agents/toscanini-bug-fix--dev.md", ".claude/agents/toscanini-bug-fix--rev.md", ".codex/agents/toscanini-bug-fix--dev.toml", ".codex/agents/toscanini-bug-fix--rev.toml", ".toscanini/flows/bug-fix.md"]);
  for (const file of left) assert.ok(said.includes(file), `${file} stays, and is named`);
});

test("types 21: a task that waits for the person keeps the files and the skills of its agents, as an open one", () => {
  const here = hunting(MAIN, withSkill(HUNT, skill)), { start, says, task, record } = talking(here, "a"), kept = [".claude/agents/toscanini-bug-fix--dev.md", ".claude/agents/toscanini-bug-fix--rev.md", ".toscanini/flows/skills/spec-driven-development/SKILL.md"];
  start("bug-fix"); says("toscanini-bug-fix--dev"); task("next"); says("toscanini-bug-fix--rev", "VERDICT: REJECT"); task("next");
  assert.equal(record().status, "waiting");
  choose(here, here.root, []); here.ok(here.root, "update"); here.ok(here.root, "update");
  for (const path of kept) assert.ok(existsSync(join(here.root, path)), path);
  task("cancel", "Enough"); here.ok(here.root, "update");
  assert.deepEqual(second(here.root), []);
});

test("types 25: a flow that came is not written over while the project uses it for a type, or another copy of the repository runs it", () => {
  const given = projectConfig({ flow: HUNT }).flow, words = (here) => here.studio((store) => store.flows([]).items.filter(({ name }) => name === "Bug hunt").map((flow) => flow.steps[0].agents[0].instructions).sort());
  const adds = () => { const here = known(MAIN); commit(here, here.root, (config) => ({ ...config, others: [{ types: ["bug-fix"], flow: given }] })); return here; };
  const next = (here) => { commit(here, here.root, (config) => { sayIn(config.others[0].flow, "Hunt twice."); return config; }); here.task(here.root); };
  const used = adds(); used.task(used.root); choose(used, used.root, [["Bug hunt", "small-fix"]]); next(used);
  assert.deepEqual([words(used), runsIn(used, used.root)["small-fix"]], [["Hunt it.", "Hunt twice."], "Bug hunt: Hunt it."]);
  const two = adds(), copy = join(two.top, "copy"); two.git(two.root, "worktree", "add", "-q", copy, "-b", "other");
  two.task(two.root); two.task(copy); next(two);
  assert.deepEqual(words(two), ["Hunt it.", "Hunt twice."]);
  // When that copy is gone, the next version takes the place of the last one again.
  const free = adds(); free.task(free.root); next(free); assert.deepEqual(words(free), ["Hunt twice."]);
});

test("types 25: an older commit brings back no flow of a type that this computer wrote", () => {
  const here = hunting(); saved(here); here.git(here.root, "branch", "old");
  rewrite(here, "Bug hunt", (flow) => sayIn(structuredClone(flow), "Hunt more.")); here.ok(here.root, "update"); saved(here);
  here.git(here.root, "checkout", "-q", "old"); here.task(here.root);
  assert.deepEqual(here.shows().flows, ["Bug hunt", "Mine"]);
});

test("types 24, 41: a project that comes in with its first task has the lessons of its team at once, for each flow", () => {
  const first = hunting(); saved(first);
  const here = computer(), root = join(here.top, "shop"); here.git(here.top, "clone", "-q", first.root, root);
  const talk = talking(here, "a", root); talk.start("bug-fix");
  assert.deepEqual(Object.keys(JSON.parse(read(root, ".toscanini/runtime/lessons.json")).types), ["bug-fix", "production-bug"]);
});

test("types 24: while Studio is open, a change only in the list of the other flows shows", () => {
  const here = known(MAIN);
  here.studio((store) => {
    const look = lookout(store), shows = () => store.flows([]).items.filter(({ name }) => name === "Bug hunt").length;
    look.look(look.fresh()); assert.deepEqual([look.fresh(), shows()], [[], 0]);
    mkdirSync(join(here.root, ".toscanini/flows")); writeFileSync(join(here.root, ".toscanini/flows/types.json"), JSON.stringify({ schemaVersion: 1, flows: [{ types: ["bug-fix"], flow: projectConfig({ flow: HUNT }).flow }] }));
    assert.deepEqual(look.fresh(), [here.root]);
    assert.deepEqual([look.look(look.fresh()), shows(), look.fresh()], [true, 1, []]);
  });
});

// ---- agents that really run, in the flow of a type

/** Which subagents a text says to start, and which work it gives the main agent, in order. */
const calls = (said) => [...said.matchAll(/^- (toscanini[-_]\S+) |work of (\w+) yourself/gm)].map(([, name, own]) => name ?? `me: ${own}`);
/** A task for a bug in a conversation that the hooks see, unless it is said otherwise. */
function working({ main = MAIN, hunt = HUNT, session = "a", type = "bug-fix", seen = "claude" } = {}) {
  const here = hunting(main, hunt), talk = talking(here, session);
  // The tests may run inside a coding agent, which a script does not.
  here.env.CLAUDECODE = "";
  const hook = (event, more = {}) => { const out = here.run(here.root, ["hook", seen || "claude"], JSON.stringify({ hook_event_name: event, session_id: session, cwd: here.root, ...more })); assert.equal(out.status, 0, out.stderr); return out.stdout ? JSON.parse(out.stdout) : null; };
  if (seen) hook("SessionStart", { source: "startup" });
  const said = talk.start(type), no = (...args) => { const was = talk.record(), out = here.run(here.root, ["task", ...args, "--session", session]); assert.notEqual(out.status, 0, out.stdout); assert.deepEqual(talk.record(), was, "a refusal changes nothing"); return out.stderr; };
  /** The person answers in the conversation. */
  const person = (words, ...how) => { if (seen) hook("UserPromptSubmit", { prompt: words }); return talk.task("answer", words, ...how); };
  return { ...here, ...talk, hook, said, no, person, report: () => read(here.root, `.toscanini/runtime/tasks/${talk.record().id}/report.md`), brief: (id) => briefOf(here.root, talk.record(), id) };
}
const PASSED = /every step of the flow passed/;

test("types 49: the hooks see an agent of the flow of the type run, and the one of the main flow with the same id proves nothing", () => {
  const { said, hook, says, task, no, record, report } = working();
  assert.doesNotMatch(said, /Note:|--run/);
  // Its start, its end and what it hands back: none of them is of this task.
  says("toscanini-dev"); hook("SubagentStart", { agent_type: "toscanini-dev", agent_id: "m1" });
  hook("PostToolUse", { tool_name: "SubagentHandback", agent_type: "toscanini-dev", agent_id: "m1", tool_input: { message: "VERDICT: APPROVE" } });
  hook("SubagentStop", { agent_type: "toscanini-dev", agent_id: "m1", last_assistant_message: "VERDICT: APPROVE" });
  assert.deepEqual([record().results, record().running], [{}, {}]);
  assert.match(task("next"), /- toscanini-bug-fix--dev /);
  const why = no("done", "dev", "approve", "It ran.");
  assert.match(why, /reads the verdict of toscanini-bug-fix--dev by itself[\s\S]*toscanini task without dev "<why>" --session a/); assert.doesNotMatch(why, /toscanini-dev/);
  hook("SubagentStart", { agent_type: "toscanini-bug-fix--dev", agent_id: "d1" });
  assert.equal(record().running.d1.agent, "dev");
  hook("PostToolUse", { tool_name: "SubagentHandback", agent_type: "toscanini-bug-fix--dev", agent_id: "d1", tool_input: { message: "Done.\nVERDICT: APPROVE" } });
  hook("SubagentStop", { agent_type: "toscanini-bug-fix--dev", agent_id: "d1", last_assistant_message: "" });
  assert.deepEqual([record().results.dev.witnessed, record().results.dev.run], [true, "d1"]);
  assert.match(task("next"), /- toscanini-bug-fix--rev /); says("toscanini-bug-fix--rev");
  assert.match(task("next"), PASSED); assert.doesNotMatch(report(), /proof|not seen/);
});

test("types 49: a command about an agent takes its short id and its whole name, and never the one of another flow of the project", () => {
  for (const name of ["dev", "bug-fix--dev", "toscanini-bug-fix--dev", "toscanini_bug_fix__dev"]) {
    const { task, record } = working();
    assert.match(task("without", name, "it does not start"), /decides if it goes on without dev\. The reason given: it does not start/, name);
    assert.equal(record().question.leave, "dev");
  }
  const bug = working({ seen: "" });
  for (const name of ["toscanini-dev", "toscanini_dev", "toscanini-feature--dev"]) {
    for (const args of [["without", name, "it does not start"], ["done", name, "approve", "Good.", "--run", "r1"]]) assert.match(bug.no(...args), new RegExp(`${name.replaceAll("_", "-")} is not expected now\\. Waiting for: toscanini-bug-fix--dev`));
  }
  const feature = working({ seen: "", type: "feature" });
  for (const args of [["without", "toscanini-bug-fix--dev", "it does not start"], ["done", "toscanini-bug-fix--dev", "approve", "Good.", "--run", "r1"]]) assert.match(feature.no(...args), /bug-fix--dev is not expected now\. Waiting for: dev/);
  assert.match(feature.task("without", "toscanini-dev", "it does not start"), /goes on without dev/);
});

test("types 49: the person leaves out a reviewer of the flow of a type for the whole task, and nobody calls it back", () => {
  const hunt = typed({ ...flowOf("Bug hunt", "Hunt it."), steps: [HUNT.steps[0], { ...HUNT.steps[1], agents: [agent("rev", { onReject: "step:build" }), agent("ios", { name: "Phone", onReject: "step:build" })] }] });
  const { says, task, person, no, record, report, studio } = working({ hunt });
  says("toscanini-bug-fix--dev"); assert.deepEqual(calls(task("next")), ["toscanini-bug-fix--rev", "toscanini-bug-fix--ios"]);
  task("without", "toscanini-bug-fix--ios", "it stops at once");
  // The one of the main flow with the id of who still works changes nothing, and who does work goes on.
  says("toscanini-rev"); assert.equal(record().status, "waiting"); assert.equal(record().results.rev, undefined);
  says("toscanini-bug-fix--rev", "It breaks.\nVERDICT: REJECT"); assert.equal(record().results.rev.verdict, "reject");
  assert.deepEqual(calls(person("Go on", "--go-on")), ["toscanini-bug-fix--dev"]);
  assert.match(no("call", "toscanini-bug-fix--ios", "it matters"), /Phone is out of this task, as the person decided, so it cannot be called/);
  says("toscanini-bug-fix--dev"); assert.deepEqual(calls(task("next")), ["toscanini-bug-fix--rev"]);
  says("toscanini-bug-fix--rev"); assert.match(task("next"), /^The task is finished, without Phone, as the person decided\./);
  assert.match(report(), /Bug fix, with the flow "Bug hunt"\.[\s\S]*Phone stayed out, left out by the person/);
  assert.deepEqual(studio((store) => store.runs().map(({ type, status, flow }) => [type, status, flow.name])), [["Bug fix", "finished", "Bug hunt"]]);
});

test("types 49: when the person lets the main agent write the code, only it and the agent of this flow can", () => {
  const { edit, says, task, person, no, record, report, brief, hook } = working();
  assert.match(edit(""), /only toscanini-bug-fix--dev changes code\. Start it as a subagent/);
  task("without", "toscanini-bug-fix--dev", "it does not start");
  assert.match(edit(""), /waiting for the person/); assert.match(edit("toscanini-dev"), /waiting for the person/);
  const said = person("Write it yourself", "--go-on");
  assert.deepEqual(calls(said), ["me: dev"]); assert.match(said, /toscanini task done dev approve\|reject "<what you did, and the evidence>" --session a/); assert.doesNotMatch(said, /--run/);
  assert.match(brief("dev"), /read `\.claude\/agents\/toscanini-bug-fix--dev\.md` completely/);
  assert.equal(edit(""), ""); assert.equal(edit("toscanini-bug-fix--dev"), "");
  assert.match(edit("toscanini-dev"), /only toscanini-bug-fix--dev changes code, or the main agent itself, as the person decided\./);
  assert.match(no("done", "dev", "approve", "Mine.", "--run", "r1"), /If toscanini-bug-fix--dev ran after all, Toscanini reads its verdict/);
  // Someone of the main flow that ends now does not end this work.
  says("toscanini-dev"); assert.deepEqual(record().results, {});
  task("done", "toscanini-bug-fix--dev", "approve", "Wrote it.");
  assert.equal(record().results.dev.main, true);
  assert.deepEqual(calls(task("next")), ["toscanini-bug-fix--rev"]); says("toscanini-bug-fix--rev");
  assert.match(task("next"), /^The task is finished, but the main agent did the work of dev, as the person decided\./);
  assert.match(report(), /the main agent did the work of dev \(as the person decided\) and approved it/);
  assert.equal(hook("Stop"), null);
});

test("types 49: an agent of the flow of the type that runs after all ends the question about it, and one of the main flow does not", () => {
  const { says, task, record } = working();
  task("without", "dev", "it does not start");
  says("toscanini-dev"); assert.deepEqual([record().status, record().question.leave], ["waiting", "dev"]);
  says("toscanini-bug-fix--dev"); assert.deepEqual([record().status, record().results.dev.witnessed], ["open", true]);
  assert.deepEqual(calls(task("next")), ["toscanini-bug-fix--rev"]);
});

test("types 49: where no hook sees the agents, each verdict in the flow of a type needs a run, and no name of an agent is one", () => {
  const { said, no, task, report } = working({ seen: "" });
  assert.match(said, /- toscanini-bug-fix--dev \(toscanini_bug_fix__dev in Codex\) — tell it[\s\S]*toscanini task done dev approve\|reject "<its final message>" --run <id of its run> --session a/);
  assert.match(no("done", "dev", "approve", "Good."), /Say which run of toscanini-bug-fix--dev this is, with --run <id>/);
  for (const run of ["dev", "toscanini-bug-fix--dev", "toscanini_bug_fix__dev", "Toscanini-Bug-Fix--Rev", "bug-fix--rev", "toscanini-dev", "toscanini_rev", "toscanini-feature--dev", "a"]) assert.match(no("done", "dev", "approve", "Good.", "--run", run), /is not the id of a run/, run);
  task("done", "toscanini-bug-fix--dev", "approve", "Good.", "--run", "r1"); task("next");
  assert.match(no("done", "toscanini-bug-fix--rev", "approve", "Good.", "--run", "r1"), /already the one of dev/);
  task("done", "toscanini_bug_fix__rev", "approve", "Good.", "--run", "r2");
  assert.match(task("next"), /^The task is finished, but 2 of 2 agents have no proof that they ran: dev, rev\./);
  assert.match(report(), /dev approved \(declared, not seen, run r1\)/);
});

test("types 49: in Codex the names with underscores are the ones to start, that count, and that a command takes", () => {
  const { said, hook, record, task, person } = working({ seen: "codex" });
  assert.deepEqual(calls(said), ["toscanini_bug_fix__dev"]); assert.match(said, /agent_type and task_name both set to the name below/);
  const ends = (name, id) => { hook("SubagentStart", { agent_type: name, agent_id: id }); hook("SubagentStop", { agent_type: name, agent_id: id, last_assistant_message: "VERDICT: APPROVE" }); };
  ends("toscanini_dev", "m1"); assert.deepEqual(record().results, {});
  ends("toscanini_bug_fix__dev", "d1"); assert.deepEqual([record().results.dev.witnessed, record().results.dev.run], [true, "d1"]);
  assert.deepEqual(calls(task("next")), ["toscanini_bug_fix__rev"]);
  assert.match(task("without", "toscanini_bug_fix__rev", "it does not start"), /goes on without rev/);
  assert.match(person("Go on", "--go-on"), /^The task is finished, without rev, as the person decided\./);
});

test("types 49: a task starts with the type and the flow, then that no hook sees the conversation, and then what to do", () => {
  const here = hunting(), first = (flag) => `Type of work: Bug fix. Flow: Bug hunt.\nTell the person both in one line, and go on. If they say it is another type and no code was written yet: toscanini task cancel "<their words>"${flag}, and start it again with --type <type>.\n\n`;
  assert.ok(talking(here, "a").start("bug-fix").startsWith(`${first(" --session a")}${UNSEEN}Step 1 of 2: Build.`));
  const seen = talking(here, "b"); seen.hook("SessionStart", { source: "startup" });
  assert.ok(seen.start("bug-fix").startsWith(`${first(" --session b")}Step 1 of 2: Build.`));
  // Under another session the warning says what to do, with the first lines still before it.
  const own = { ...here.env, CLAUDE_CODE_SESSION_ID: "b" }, out = spawnSync(process.execPath, ["--import", resolve("tests/offline.mjs"), resolve("scripts/toscanini.mjs"), "task", "start", "X", "--type", "bug-fix", "--session", "made-up"], { cwd: here.root, encoding: "utf8", env: own });
  assert.equal(out.status, 0, out.stderr); assert.ok(out.stdout.startsWith(`${first(" --session made-up")}Warning: this task was started with --session made-up, but this conversation is b.`), out.stdout);
  assert.doesNotMatch(out.stdout, /Note: Toscanini's hooks/);
});

test("types 49: an open task whose type gets another flow keeps its agents, for the hooks, for the person and for the main agent", () => {
  const here = working(), { says, edit, task, person, brief, record, no } = here;
  here.studio((store) => store.createFlow(typed({ ...flowOf("Third", "Third way."), steps: [{ ...HUNT.steps[0], agents: [agent("dev", { edits: true, instructions: "Third way." }), agent("extra", { edits: true })] }] })));
  choose(here, here.root, [["Third", "bug-fix", "production-bug"]]); here.ok(here.root, "update");
  assert.match(read(here.root, ".claude/agents/toscanini-bug-fix--dev.md"), /Third way\./);
  assert.deepEqual(calls(task("next")), ["toscanini-bug-fix--dev"]);
  assert.match(no("without", "toscanini-bug-fix--extra", "it is new"), /extra is not expected now/); assert.match(edit("toscanini-bug-fix--extra"), /only toscanini-bug-fix--dev/);
  task("without", "dev", "it does not start"); assert.deepEqual(calls(person("Write it yourself", "--go-on")), ["me: dev"]);
  assert.equal(edit(""), "");
  // The main agent reads what the agent would: the text this task started with.
  const copy = brief("dev").match(/is of another flow[^`]*`(.+?)`/)[1]; assert.match(read(here.root, copy), /Hunt it\./);
  task("done", "dev", "approve", "Wrote it."); task("next"); says("toscanini-bug-fix--rev");
  assert.match(task("next"), /^The task is finished, but the main agent did the work of dev/); assert.equal(record().flow.name, "Bug hunt");
  // Without hooks too, and when the project has one flow for everything meanwhile.
  const quiet = working({ seen: "" }); choose(quiet, quiet.root, []); quiet.ok(quiet.root, "update");
  assert.deepEqual(calls(quiet.task("next")), ["toscanini-bug-fix--dev"]);
  assert.match(quiet.no("done", "dev", "approve", "Good.", "--run", "toscanini-dev"), /is not the id of a run/);
  quiet.task("done", "toscanini-bug-fix--dev", "approve", "Good.", "--run", "r1"); assert.deepEqual(calls(quiet.task("next")), ["toscanini-bug-fix--rev"]);
});

test("types 49: what to start is named in order, with the part of the main agent where the flow puts it", () => {
  const hunt = typed({ ...flowOf("Bug hunt"), steps: [{ ...HUNT.steps[0], agents: ["first", "middle", "last"].map((id) => agent(id, { edits: true })) }, HUNT.steps[1]] });
  for (const [seen, name] of [["claude", (id) => `toscanini-bug-fix--${id}`], ["codex", (id) => `toscanini_bug_fix__${id}`]]) {
    const { said, task, person } = working({ hunt, seen });
    assert.deepEqual(calls(said), ["first", "middle", "last"].map(name));
    task("without", name("middle"), "it does not start");
    const then = person("Do it yourself", "--go-on"); assert.deepEqual(calls(then), [name("first"), "me: middle", name("last")]);
    assert.match(then, /When that is finished, do the work of middle yourself, as the person decided\./);
  }
});

test("types 49: a type that the other flow does not have takes the same answers, and a lesson about work of the main agent is of that flow", () => {
  const here = working({ type: "production-bug", hunt: typed(flowOf("Bug hunt", "Hunt it."), [{ id: "bug-fix", name: "Bug" }]) }), { task, person, record } = here;
  task("without", "toscanini-bug-fix--dev", "it does not start"); person("Write it yourself", "--go-on");
  task("done", "dev", "reject", "I cannot."); task("next"); task("cancel", "Enough");
  const id = record().id; assert.match(here.ok(here.root, "task", "learn", "--task", id), /The main agent, who did the work of dev \(dev\), in Build/);
  assert.match(here.run(here.root, ["task", "learn", "toscanini-dev", "Look first.", "--why", "It broke.", "--task", id]).stderr, /"toscanini-dev" is not an agent of this task/);
  here.ok(here.root, "task", "learn", "toscanini-bug-fix--dev", "Look first.", "--why", "It broke.", "--task", id);
  assert.deepEqual(here.studio((store) => store.suggestions().map(({ type, agent }) => [type, agent])), [["production-bug", "dev"]]);
});

test("types 50: each flow of a project has its own choice of what sends a task back, and how often, and a wrong one in the list is named", () => {
  const steps = [HUNT.steps[0], { ...HUNT.steps[1], agents: [agent("rev", { onReject: "step:build" })] }], minor = "P3: odd name\nWORST: P3\nVERDICT: REJECT";
  const flows = { main: { ...MAIN, steps, blocks: "P3", rounds: 0 }, hunt: { ...HUNT, steps, blocks: "P1", rounds: 4 } };
  const feature = working({ ...flows, type: "feature" }); feature.says("toscanini-dev"); feature.task("next"); feature.says("toscanini-rev", minor);
  assert.match(feature.task("next"), /This flow asks before each time it goes back\.\n\nrev says:\nP3: odd name/);
  const bug = working(flows); bug.says("toscanini-bug-fix--dev"); bug.task("next"); bug.says("toscanini-bug-fix--rev", minor);
  assert.match(bug.task("next"), PASSED); assert.match(bug.report(), /rev rejected only for P3[\s\S]*## What was left\n\n- P3, from rev:/);
  assert.match(read(bug.root, ".toscanini/flow.md"), /never goes back by itself/); assert.match(read(bug.root, ".toscanini/flows/bug-fix.md"), /up to 4 times in all[\s\S]*goes back to Build for P1, and/);
  assert.match(read(bug.root, ".claude/agents/toscanini-bug-fix--rev.md"), /In this flow P1 sends the task back/); assert.match(read(bug.root, ".claude/agents/toscanini-rev.md"), /In this flow P1, P2 and P3 send the task back/);
  const file = join(bug.root, ".toscanini/flows/types.json"), saved = JSON.parse(read(file)); saved.flows[0].flow.blocks = "P4"; writeFileSync(file, JSON.stringify(saved));
  assert.throws(() => readFlow(bug.root), /types\.json cannot be used: in "Bug hunt", blocks must be one of P1, P2, P3\./);
});
