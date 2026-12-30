// One flow for each type of work: what a person sees when some types of a project use another flow.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { flowDigest, projectConfig, readFlow, readLock } from "../scripts/flow/project.mjs";
import { agent, computer, flowOf, known, read } from "./computer.mjs";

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
const BEFORE = "dee24db", old = before(BEFORE), skip = old ? false : `the commit ${BEFORE} is not here`;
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
  const names = others(here.root);
  assert.ok(names.every(([, ...types]) => types.length), JSON.stringify(names));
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
  assert.match(says("[]"), /\.toscanini\/flows\/types\.json cannot be used: .*Restore it from Git and run this again/);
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
  here.ok(here.root, "remove");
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
  assert.doesNotMatch(said, /Note:|choose/);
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
  assert.match(bug.start("bug-fix"), /^Type of work: Bug fix\. Flow: Bug hunt\.\nTell the person both in one line, and go on\. If they say it is another type and no code was written yet: toscanini task cancel "<their words>" --session a, and start it again with --type <type>\.\n\nStep 1 of 2[\s\S]*- toscanini-bug-fix--dev /);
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
    assert.equal(here.ok(here.root, "task", "done", name, "approve", "Good.", "--session", `n${at}`), "Recorded. Run 'toscanini task next'.\n");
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
  here.ok(here.root, "history", "missed", record().id, "--title", "It broke again", "--why", "Nobody looked", "--agent", "toscanini-bug-fix--rev=did not run it", "--proposed", "bug-fix--rev=Run it.");
  assert.deepEqual(here.studio((store) => store.suggestions().filter(({ text }) => text === "Run it.").map(({ type, agent }) => [type, agent])), [["bug-fix", "rev"]]);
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
