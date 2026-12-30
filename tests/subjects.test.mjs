import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { hearAnswers, owed } from "../scripts/flow/subjects.mjs";
import { joining, SUBJECTS, touched, whyIn, whyOut } from "../scripts/flow/join.mjs";
import { agent, flowOf, read, started, step } from "./checks-place.mjs";

const lists = Object.fromEntries(SUBJECTS.map(({ id, globs }) => [id, globs])), SCREENS = { globs: lists.screens }, PHP = { technologies: ["laravel"] }, SWIFT = { technologies: ["swift"] };
const back = { onReject: "step:build" }, OK = "\nVERDICT: APPROVE";
/** The shape of the flow of a real project: a spec, somebody of design in three steps, and a specialist for each technology. */
const full = () => flowOf(
  step("spec", [agent("clerk")]),
  step("plan", [agent("architect"), agent("designer", { when: SCREENS })]),
  step("build", [agent("dev", { edits: true })]),
  step("review", [agent("coder", back), agent("look", { ...back, when: SCREENS }), agent("php", { ...back, when: PHP }), agent("swift", { ...back, when: SWIFT }), agent("guard", back)], { kind: "review" }),
  step("journeys", [agent("app", { when: SWIFT, onReject: "warn" }), agent("web", { when: SCREENS, onReject: "warn" })], { kind: "qa", mode: "pick-one" }),
);
const AREAS = [{ dir: "relay/", technology: "laravel" }, { dir: "ios/", technology: "swift" }];
function begun(flow = full(), type = "feature", areas = AREAS) {
  const here = started(flow), config = JSON.parse(read(here.root, ".toscanini/flow.json"));
  here.put(".toscanini/flow.json", `${JSON.stringify({ ...config, areas }, null, 2)}\n`);
  here.ok("update"); here.git("add", "."); here.git("commit", "-qm", "areas", "--allow-empty");
  here.first = here.ok("task", "start", "Work", "--type", type, "--session", "s1");
  here.files = (...paths) => here.ok("task", "files", ...paths, "--session", "s1");
  here.tell = (...words) => here.ok("task", "says", ...words, "--session", "s1");
  here.brief = (id) => read(here.root, ".toscanini/runtime/tasks", here.task().id, `briefs/${id}.md`);
  return here;
}
const called = (said) => [...said.matchAll(/^- toscanini-(\S+)(?: \(\S+ in Codex\))? —/gm)].map(([, id]) => id);
/** Up to the review of a change in one file. */
function built(here, spec, file = "relay/app/Livewire/ServicePage.php") {
  here.says("clerk", `${spec}${OK}`); here.next();
  here.says("architect"); if (here.task().joined.includes("designer")) here.says("designer");
  here.next(); here.files(file);
  if (here.now() === "plan") { here.says("architect"); here.next(); }
  here.put(file, "x"); here.says("dev");
  return here.next();
}

test("a screen written in PHP brings who is for screens when the spec says so", () => {
  const here = begun();
  assert.deepEqual(called(here.first), ["clerk"]);
  assert.match(here.brief("clerk"), /SCREENS: YES, NO or NOT SURE - <why/);
  assert.match(here.brief("clerk"), /It decides designer, look, web\./);
  here.says("clerk", `The page gets a button.\nSCREENS: YES - New button on the service page.${OK}`);
  const plan = here.next();
  assert.deepEqual(called(plan), ["architect", "designer"]);
  assert.match(plan, /Why they join: designer \(clerk said that screens change: New button on the service page\)/);
  here.work("architect", "designer"); here.files("relay/app/Livewire/ServicePage.php");
  here.put("relay/app/Livewire/ServicePage.php", "x");
  const review = here.work("dev");
  assert.deepEqual(called(review), ["coder", "look", "php", "guard"]);
  assert.doesNotMatch(here.brief("coder"), /Check this in the code too/);
  assert.deepEqual(called(here.work("coder", "look", "php", "guard")), ["web"]);
  assert.match(here.work("web"), /finished[\s\S]*look joined, clerk said that screens change[\s\S]*php joined, for laravel: relay\/app\/Livewire\/ServicePage\.php[\s\S]*## What was said about this task\n\n- screens: yes, said clerk/);
});

test("a no that the reviewer agrees with keeps them out, with both reasons, whatever the file is called", () => {
  const here = begun(), review = built(here, "SCREENS: NO - It is a text for coding agents.", "relay/guidelines/core.blade.php");
  assert.deepEqual(called(review), ["coder", "php", "guard"]);
  assert.match(review, /look \(clerk said no to "screens change": It is a text for coding agents\)/);
  assert.match(here.brief("coder"), /Check this in the code too[\s\S]*clerk said no: It is a text for coding agents\./);
  assert.doesNotMatch(here.brief("guard"), /Check this in the code too/);
  here.says("coder", `Fine.\nSCREENS: NO - Only instructions changed.${OK}`);
  const done = here.work("php", "guard");
  assert.match(done, /finished/);
  assert.match(done, /web stayed out, clerk said no to "screens change": It is a text for coding agents\. coder read the code and agreed: Only instructions changed/);
  assert.doesNotMatch(done, /Nobody who read the code/);
});

test("a reviewer who sees a screen brings who is for it into the same review, and nobody else runs again", () => {
  const here = begun();
  built(here, "SCREENS: NO - Only a rule.");
  here.says("coder", `SCREENS: YES - There is a new button.${OK}`); here.says("php"); here.says("guard");
  const late = here.next();
  assert.equal(here.now(), "review");
  assert.deepEqual(called(late), ["look"]);
  assert.match(late, /look \(coder said that screens change: There is a new button\)/);
  assert.deepEqual(called(here.work("look")), ["web"]);
  const done = here.work("web");
  assert.match(done, /designer stayed out of plan, but later it was for it: coder said that screens change/);
  const review = here.task().history.find((entry) => entry.step === "review");
  assert.deepEqual(review.results.map((item) => item.agent), ["coder", "look", "php", "guard"]);
  assert.ok(review.out.every((item) => item.agent !== "look"));
  assert.equal(here.task().history.filter((entry) => entry.step === "review").length, 1);
});

test("who comes late can reject too, and the no is checked again after the fix", () => {
  const here = begun();
  built(here, "SCREENS: NO - Only a rule.");
  here.says("coder", `SCREENS: NO - Right.\nBroken.\nVERDICT: REJECT`); here.says("php"); here.says("guard");
  assert.deepEqual(called(here.next()), ["dev"]);
  here.put("relay/a.php", "y");
  assert.deepEqual(called(here.work("dev")), ["coder", "php", "guard"]);
  assert.match(here.brief("coder"), /Check this in the code too/);
  here.says("coder", `SCREENS: NOT SURE - It may show in the list.${OK}`); here.says("php"); here.says("guard");
  assert.deepEqual(called(here.next()), ["look"]);
  here.says("look", "Ugly.\nVERDICT: REJECT");
  assert.deepEqual(called(here.next()), ["dev"]);
  assert.deepEqual(called(here.work("dev")), ["coder", "look", "php", "guard"], "a yes stays for the whole task");
});

test("an agent is asked once for a missing answer, and a reviewer who still says nothing counts as not sure", () => {
  const here = begun(), stop = (id, text, more = {}) => here.hook("SubagentStop", { agent_type: `toscanini-${id}`, agent_id: id, last_assistant_message: text, ...more });
  here.hook("SubagentStart", { agent_type: "toscanini-clerk", agent_id: "clerk" });
  const asked = stop("clerk", `Screens: no change there.\nSCREENS: NO${OK}`);
  assert.equal(asked.decision, "block");
  assert.match(asked.reason, /SCREENS: YES, NO or NOT SURE - <why>/);
  assert.equal(here.task().results.clerk, undefined);
  assert.equal(stop("clerk", `SCREENS: NO - Only a rule.${OK}`, { stop_hook_active: true }), null);
  assert.equal(here.task().subjects.screens.says, "no");
  here.next(); here.work("architect"); here.files("relay/a.php"); here.put("relay/a.php", "x"); here.work("dev");
  here.hook("SubagentStart", { agent_type: "toscanini-coder", agent_id: "coder" });
  assert.equal(stop("coder", `Good.${OK}`).decision, "block");
  assert.equal(stop("coder", `Good.${OK}`, { stop_hook_active: true }), null);
  here.says("php"); here.says("guard");
  const late = here.next();
  assert.deepEqual(called(late), ["look"]);
  assert.match(late, /coder was not sure if screens change: it was asked and did not answer/);
});

test("when the spec never says it, the main agent is asked before anybody who waits for it, and an empty answer is refused", () => {
  const here = begun();
  here.hook("SubagentStart", { agent_type: "toscanini-clerk", agent_id: "clerk" });
  here.hook("SubagentStop", { agent_type: "toscanini-clerk", agent_id: "clerk", last_assistant_message: `x${OK}` });
  here.hook("SubagentStop", { agent_type: "toscanini-clerk", agent_id: "clerk", last_assistant_message: `x${OK}`, stop_hook_active: true });
  assert.match(here.next(), /Step 2 of 5: plan[\s\S]*toscanini task says screens yes\|no\|unsure/);
  assert.match(here.no("task", "says", "screens", "no", "--session", "s1"), /Say why/);
  assert.match(here.no("task", "says", "colors", "no", "x", "--session", "s1"), /Say one of: screens/);
  assert.match(here.no("task", "says", "screens", "maybe", "x", "--session", "s1"), /yes, no or unsure/);
  const plan = here.tell("screens", "no", "Only a rule.");
  assert.deepEqual(called(plan), ["architect"]);
  assert.match(plan, /designer \(the coding agent said no/);
});

test("without a spec, or with one that is off for the type of work, the main agent answers at the start", () => {
  const two = begun(flowOf(step("build", [agent("dev", { edits: true })]), step("review", [agent("coder", back), agent("look", { ...back, when: SCREENS })], { kind: "review" })));
  assert.match(two.first, /Step 1 of 2: build[\s\S]*task says screens/);
  assert.doesNotMatch(two.first, /task says database/, "nobody waits for it");
  const off = full();
  for (const one of off.steps[0].agents) one.when = { skips: ["small-fix"] };
  assert.match(begun(off, "small-fix").first, /Step 2 of 5: plan[\s\S]*task says screens/);
  const none = begun(flowOf(step("build", [agent("dev", { edits: true })]), step("review", [agent("coder", back)])));
  assert.deepEqual(called(none.first), ["dev"], "a flow where nobody waits for a subject asks nothing");
});

test("the main agent can bring somebody in, and takes back no answer", () => {
  const here = begun();
  built(here, "SCREENS: NO - Only a rule.");
  assert.match(here.no("task", "says", "screens", "no", "Still no.", "--session", "s1"), /clerk already answered "no"/);
  assert.deepEqual(called(here.tell("screens", "yes", "The person asked for a label.")), ["coder", "look", "php", "guard"]);
  assert.match(here.no("task", "says", "screens", "no", "I was wrong.", "--session", "s1"), /already answered/);
  assert.equal(here.task().subjects.screens.check.says, "yes");
});

test("a specialist can be called for what depends on the change, never one that changes code or is off for the type", () => {
  const flow = full(), builds = agent("swiftdev", { name: "Swift Principal", edits: true, when: SWIFT });
  flow.steps[2].agents.push(builds); flow.steps[3].agents.find((one) => one.id === "swift").name = "Swift Principal";
  const here = begun(flow);
  assert.match(here.brief("clerk"), /## Who else must look\n\nphp, Swift Principal, app: each joins/);
  const review = built(here, "SCREENS: NO - Only the API.\nCALL: Swift Principal - The iPhone app uses this API.\nCALL: guard - not one that waits\nCALL: Nobody - x", "relay/a.php");
  assert.deepEqual(called(review), ["coder", "php", "swift", "guard"]);
  assert.match(review, /Swift Principal \(clerk called it: The iPhone app uses this API\)/);
  assert.ok(here.task().history.find((entry) => entry.step === "build").out.some((item) => item.agent === "swiftdev"));
  assert.match(here.no("task", "call", "dev", "x", "--session", "s1"), /cannot be called/);
  assert.match(here.no("task", "call", "app", "--session", "s1"), /Say why/);
  const off = { type: "small-fix", calls: [{ agents: ["swift"], why: "x", by: "y" }], ...touched(AREAS, ["relay/a.php"]) }, skipped = agent("swift", { when: { ...SWIFT, skips: ["small-fix"] } });
  assert.deepEqual(joining(step("review", [skipped]), off), []);
});

test("no answer takes out an agent with no condition", () => {
  const here = begun();
  const review = built(here, "SCREENS: NO - x.\nGUARD: NO - not needed", "relay/a.php");
  assert.ok(called(review).includes("guard"));
});

test("a flow with no reviewer to check a no says so at the end", () => {
  const here = begun(flowOf(step("build", [agent("dev", { edits: true })]), step("review", [agent("look", { ...back, when: SCREENS })], { kind: "review" })), "feature", []);
  here.tell("screens", "no", "Only a rule."); here.put("app.js", "x");
  assert.match(here.work("dev"), /finished[\s\S]*Nobody who read the code confirmed that no screens change\. The coding agent said it before: Only a rule/);
});

test("the approval shows what was answered and who stays out", () => {
  const flow = full(); flow.steps[1].approval = true;
  const here = begun(flow);
  here.says("clerk", `SCREENS: NO - Only a rule.${OK}`); here.next();
  const asks = here.work("architect");
  assert.match(asks, /What was said about this task, which decides who joins:\n- screens: no, said clerk: Only a rule\. This leaves out designer, look, web\./);
  assert.match(here.no("task", "says", "screens", "yes", "x", "--session", "s1"), /waiting for the person/);
  assert.deepEqual(called(here.answers("There is a button too", "--again")), ["architect"]);
  assert.deepEqual(called(here.tell("screens", "yes", "The person wants a button.")), ["architect", "designer"]);
});

test("a spec made again answers each no again, and a yes stays for the whole task", () => {
  const flow = full(); flow.steps[0].approval = true;
  const here = begun(flow);
  here.says("clerk", `SCREENS: NO - Only a rule.${OK}`); here.next();
  here.answers("It needs a button too", "--again");
  assert.match(here.brief("clerk"), /SCREENS: YES, NO or NOT SURE/);
  here.says("clerk", `SCREENS: YES - A button.${OK}`); here.next();
  here.answers("Smaller", "--again");
  assert.doesNotMatch(here.brief("clerk"), /SCREENS: YES, NO or NOT SURE/);
  here.says("clerk", `SCREENS: NO - Only a colour.${OK}`); here.next(); here.answers("Yes", "--go-on");
  here.files("relay/a.php");
  assert.ok(here.task().joined.includes("designer"));
});

test("a task of an earlier version ends by the names of the files", () => {
  const here = begun(), task = here.task(), file = join(here.root, ".toscanini/runtime/tasks", task.id, "task.json");
  delete task.subjects; delete task.calls; delete task.in; writeFileSync(file, JSON.stringify(task));
  assert.doesNotMatch((here.next(), here.brief("clerk")), /SCREENS/);
  assert.match(here.work("clerk"), /task files/);
  assert.deepEqual(called(here.files("relay/views/a.blade.php")), ["architect", "designer"]);
  assert.match(here.no("task", "says", "screens", "no", "x", "--session", "s1"), /earlier version/);
});

test("a task with only a document brings a specialist only to a step that edits code", () => {
  const flow = full(), task = { type: null, subjects: { screens: { says: "no", why: "x", by: "clerk" } }, ...touched(AREAS, ["docs/protocol.md"]) };
  assert.deepEqual(joining(flow.steps[4], task), []);
  assert.equal(whyOut(flow, flow.steps[4], flow.steps[4].agents[0], task), "only for swift");
  const only = step("review", [agent("php", { when: PHP }), agent("swift", { when: SWIFT })], { kind: "review" });
  assert.deepEqual(joining(only, task), []);
  assert.equal(whyOut(flow, only, only.agents[0], task), "only for laravel");
  const build = step("build", [agent("php", { edits: true, when: PHP }), agent("swift", { edits: true, when: SWIFT })], { mode: "pick-one" });
  assert.deepEqual(joining(build, task).map(({ id }) => id), ["php"]);
  assert.match(whyIn(build, build.agents[0], task), /nobody else could join/);
  // A task that was open before the upgrade ends as it began.
  assert.deepEqual(joining(only, { type: null, old: true, ...touched(AREAS, ["docs/protocol.md"]) }).map(({ id }) => id), ["php", "swift"]);
  assert.deepEqual(joining(flow.steps[4], { type: null, old: true, ...touched(AREAS, ["docs/protocol.md"]) }).map(({ id }) => id), ["app"]);
});

test("where one agent is picked for each folder, the file names say in which folder the screen is, when they can", () => {
  const build = step("build", [agent("ui", { edits: true, when: SCREENS }), agent("dev", { edits: true })], { mode: "pick-one" }), yes = { screens: { says: "yes", why: "x", by: "clerk" } };
  const who = (...files) => joining(build, { type: null, subjects: yes, ...touched(AREAS, files) }).map(({ id }) => id);
  assert.deepEqual(who("relay/views/a.blade.php", "ios/a.swift"), ["ui", "dev"]);
  assert.deepEqual(who("relay/Page.php"), ["ui"]);
  // The screen of the first folder is of somebody else, so the other folder is not left with nobody.
  const use = step("journeys", [agent("app", { when: SWIFT }), agent("web", { when: SCREENS })], { mode: "pick-one", kind: "qa" });
  const users = (...files) => joining(use, { type: null, subjects: yes, ...touched(AREAS, files) }).map(({ id }) => id);
  assert.deepEqual([users("relay/Page.php", "ios/Api.swift"), users("relay/Page.php", "ios/HomeView.swift")], [["app", "web"], ["app", "web"]]);
  use.agents.push(agent("anyone"));
  assert.deepEqual(users("relay/Page.php", "ios/HomeView.swift"), ["app", "web"], "who is for screens goes before anyone");
});

test("the lists of Studio and of the project are the same, and own patterns still go by the file", { skip: !process.features.typescript }, async () => {
  const { FILE_KINDS } = await import("../studio/src/model.ts");
  assert.deepEqual(SUBJECTS.map(({ id, globs }) => ({ id, globs })), FILE_KINDS.map(({ id, globs }) => ({ id, globs })));
  const own = step("review", [agent("mine", { when: { globs: ["relay/**"] } })]), task = (file) => ({ type: null, subjects: {}, ...touched([], [file]) });
  assert.equal(joining(own, task("relay/a")).length, 1);
  assert.equal(joining(own, task("b")).length, 0);
  assert.equal(whyIn(own, own.agents[0], task("relay/a")), "relay/a matches its files");
});

test("what came from the main branch during the task is not changed by it, by merge, pull or rebase, and what the task did is", () => {
  const flow = () => flowOf(step("build", [agent("dev", { edits: true })]), step("review", [agent("coder", back), agent("php", { ...back, when: PHP }), agent("swift", { ...back, when: SWIFT })], { kind: "review" }));
  for (const how of ["merge", "pull", "rebase"]) {
    const here = started(flow()), config = JSON.parse(read(here.root, ".toscanini/flow.json"));
    here.put(".toscanini/flow.json", `${JSON.stringify({ ...config, areas: AREAS }, null, 2)}\n`); here.ok("update"); here.put("relay/both.php", "1\n2\n3\n4\n5\n"); here.git("add", "."); here.git("commit", "-qm", "areas");
    const branch = (name) => here.git("update-ref", `refs/remotes/origin/${name}`, "HEAD");
    branch("main"); here.git("checkout", "-qb", "other"); here.put("ios/a.swift", "theirs"); here.put("relay/both.php", "one\n2\n3\n4\n5\n"); here.git("add", "."); here.git("commit", "-qm", "theirs"); branch("main");
    // Made in another working copy, so it is not in the log of this one.
    here.git("checkout", "-q", "main"); here.git("branch", "-qD", "other"); here.git("reflog", "expire", "--expire=all", "--all");
    here.begin(); here.ok("task", "files", "relay/a.php", "--session", "s1");
    if (how !== "pull") { here.put("relay/a.php", "ours"); here.put("relay/both.php", "1\n2\n3\n4\nfive\n"); here.git("add", "."); here.git("commit", "-qm", "ours"); }
    here.git(...(how === "rebase" ? ["rebase", "-q", "origin/main"] : ["merge", "-q", ...(how === "pull" ? ["--ff-only"] : ["--no-edit"]), "origin/main"]));
    if (how === "pull") here.put("relay/a.php", "ours");
    const review = here.work("dev");
    assert.deepEqual([...review.matchAll(/^- toscanini-(\S+)(?: \(\S+ in Codex\))? —/gm)].map(([, id]) => id), ["coder", "php"], how);
    const brief = read(here.root, ".toscanini/runtime/tasks", here.task().id, "briefs/coder.md");
    assert.match(brief, /- relay\/a\.php/);
    assert.equal(/- relay\/both\.php/.test(brief), how !== "pull", how);
    assert.doesNotMatch(brief, /ios\/a\.swift/);
    assert.match(brief, /came from the main branch/);
    // Changed here after it came: now it is of the task too.
    here.put("ios/a.swift", "ours"); here.says("coder", "Broken.\nVERDICT: REJECT"); here.says("php"); here.next();
    assert.ok(called(here.work("dev")).includes("swift"), how);
  }
});

test("a commit of the task that is already in the main branch still counts as its change", () => {
  const here = begun(flowOf(step("build", [agent("dev", { edits: true })]), step("review", [agent("coder", back), agent("swift", { ...back, when: SWIFT })], { kind: "review" })));
  here.files("ios/a.swift"); here.put("ios/a.swift", "ours"); here.git("add", "."); here.git("commit", "-qm", "ours"); here.git("update-ref", "refs/remotes/origin/main", "HEAD");
  assert.deepEqual(called(here.work("dev")), ["coder", "swift"]);
});

test("what comes from the main branch in the middle of a review is no notice and not part of a fix", () => {
  const here = begun(flowOf(step("build", [agent("dev", { edits: true })]), step("review", [agent("coder", back)], { kind: "review" })));
  const arrives = (file) => {
    here.git("checkout", "-qb", "other", "origin/main"); here.put(file, "theirs"); here.git("add", file); here.git("commit", "-qm", "theirs"); here.git("update-ref", "refs/remotes/origin/main", "HEAD");
    here.git("checkout", "-q", "main"); here.git("branch", "-qD", "other"); here.git("reflog", "expire", "--expire=all", "--all"); here.git("merge", "-q", "--no-edit", "origin/main");
  };
  here.git("update-ref", "refs/remotes/origin/main", "HEAD");
  here.files("relay/a.php"); here.put("relay/a.php", "1"); here.git("add", "."); here.git("commit", "-qm", "ours"); here.work("dev");
  arrives("ios/a.swift");
  here.says("coder", "Broken.\nVERDICT: REJECT");
  assert.doesNotMatch(here.next(), /Product code changed/);
  arrives("ios/b.swift"); here.put("relay/a.php", "2"); here.work("dev");
  const brief = here.brief("coder"), fixed = brief.slice(brief.indexOf("What changed since then"));
  assert.match(fixed, /- relay\/a\.php/);
  assert.doesNotMatch(brief, /- ios\//);
  here.says("coder");
  assert.match(here.next(), /finished/i);
});

test("not sure before the code counts as a yes, and only the exact form is an answer", () => {
  const here = begun();
  here.says("clerk", `SCREENS: YES - A draft.\nSCREENS: NOT SURE - Maybe the list.${OK}`); here.next(); here.files("relay/a.php");
  assert.ok(here.task().joined.includes("designer"));
  assert.equal(here.task().subjects.screens.why, "Maybe the list.");
  const flow = flowOf(step("spec", [agent("clerk")]), step("build", [agent("dev", { edits: true })]), step("review", [agent("look", { when: SCREENS })]));
  const task = () => ({ type: "feature", flow: { ...flow, types: [] }, at: 0, joined: ["clerk"], subjects: {}, calls: [], history: [] });
  for (const line of ["NO IDEA, I could not open the files", "NO or NOT SURE - hard to tell", "NO, NOT SURE", "YES (a new button)", "NO - Only a rule.\nThat is wrong.\nSCREENS: YES (a new button)", "YES, NO or NOT SURE - <why, in one sentence>", "NO", "No - lower case"]) {
    const one = task();
    assert.equal(owed(one, "clerk", `SCREENS: ${line}`).length, 1, line);
    hearAnswers(one, flow.steps[0].agents[0], `SCREENS: ${line}`, "now");
    assert.deepEqual(one.subjects, {}, line);
  }
  // Any mark around the label, and small letters, still take the place of a quote before it.
  for (const last of ["**SCREENS**: YES - A button.", "`SCREENS`: YES - A button.", "Screens: YES - A button.", "1. SCREENS: YES - A button.", "| SCREENS : YES - A button.", "\u2022 SCREENS: YES - A button. YES, NO or NOT SURE is asked."]) {
    const one = task();
    hearAnswers(one, flow.steps[0].agents[0], `> SCREENS: NO - Only a rule.\n\nI do not agree.\n${last}\nScreens: these are few.`, "now");
    assert.equal(one.subjects.screens?.says, "yes", last);
  }
  assert.equal(owed(task(), "clerk", "> SCREENS: NO - Only a rule.\nScreens: yes, one").length, 1);
  for (const [line, says, why] of [["YES, a new button", "yes", "a new button"], ["YES", "yes", "no reason given"], ["NO - only a rule\n> SCREENS: YES, NO or NOT SURE - <why>", "no", "only a rule"], ["**NO** - only a rule", "no", "only a rule"], ["NOT SURE: maybe", "unsure", "maybe"]]) {
    const one = task();
    hearAnswers(one, flow.steps[0].agents[0], `SCREENS: ${line}`, "now");
    assert.deepEqual([one.subjects.screens.says, one.subjects.screens.why], [says, why], line);
  }
});

test("of two reviewers, one who sees the screen is enough, and only one with no condition checks", () => {
  const flow = full(); flow.steps[3].agents = ["php", "coder", "guard", "look", "swift"].map((id) => flow.steps[3].agents.find((one) => one.id === id));
  for (const order of [["coder", "guard"], ["guard", "coder"]]) {
    const here = begun(structuredClone(flow));
    built(here, "SCREENS: NO - Only a rule.");
    assert.doesNotMatch(here.brief("php"), /Check this in the code too/);
    assert.match(here.brief("coder"), /Check this in the code too/);
    const words = { coder: `SCREENS: NO - Right.${OK}`, guard: `SCREENS: YES - A button.${OK}` };
    for (const id of order) here.says(id, words[id]);
    here.says("php");
    assert.deepEqual(called(here.next()), ["look"], order.join());
  }
});

test("the main agent brings somebody in during a review by name or with a not sure, and never who changes code", () => {
  const flow = full(); flow.steps[3].agents.push(agent("fixer", { edits: true, when: SCREENS }));
  const here = begun(flow);
  here.says("clerk", `SCREENS: NO - Only a rule.${OK}`); here.next(); here.files("relay/a.php"); here.work("architect"); here.put("relay/a.php", "x"); here.work("dev");
  assert.match(here.ok("task", "call", "swift", "The app uses it.", "--session", "s1"), /^swift joins in review\.\n\n/);
  assert.deepEqual(here.task().joined.toSorted(), ["coder", "guard", "php", "swift"]);
  here.tell("screens", "unsure", "It may show");
  assert.deepEqual(here.task().joined.toSorted(), ["coder", "guard", "look", "php", "swift"]);
  assert.match(here.next(), /swift \(the coding agent called it: The app uses it\)/);
  here.work("coder", "guard", "look", "php", "swift");
  // Its step is over, so a call would be a promise nobody keeps.
  assert.match(here.no("task", "call", "php", "Again", "--session", "s1"), /php works in review, which already ended/);
  here.work(...here.task().joined);
  assert.match(here.report(), /The coding agent called swift: The app uses it\./);
});

test("a yes stays after there is code or a rejection for it, also when the spec is made again", () => {
  for (const seen of ["coder", "look", "designer"]) {
    const flow = full(); for (const one of flow.steps.flatMap((each) => each.agents)) if (["coder", "look", "designer"].includes(one.id)) one.onReject = "step:spec";
    const here = begun(flow);
    if (seen === "designer") { here.says("clerk", `SCREENS: YES - A button.${OK}`); here.next(); here.files("relay/a.php"); here.says("architect"); here.says("designer", "Unreadable.\nVERDICT: REJECT"); }
    else { built(here, seen === "coder" ? "SCREENS: NO - Only a rule." : "SCREENS: YES - A button."); here.says("coder", seen === "coder" ? "SCREENS: YES - A button.\nBroken.\nVERDICT: REJECT" : undefined); here.says("php"); here.says("guard"); if (seen === "look") here.says("look", "Unreadable.\nVERDICT: REJECT"); }
    here.next();
    if (here.now() === "review") { here.says("look"); here.next(); }
    assert.equal(here.now(), "spec", seen);
    here.says("clerk", `SCREENS: NO - Only a colour.${OK}`); here.next();
    assert.ok(here.task().joined.includes("designer"), seen);
  }
});

test("the report names who was missed in every step that had ended, and a no is checked also when only the plan waited for it", () => {
  const here = begun(flowOf(step("spec", [agent("clerk")]), step("plan", [agent("architect"), agent("designer", { when: SCREENS })]), step("build", [agent("dev", { edits: true })]), step("design", [agent("look", { when: SCREENS }), agent("php", { when: PHP })]), step("review", [agent("coder")], { kind: "review" })));
  here.says("clerk", `SCREENS: NO - Only a rule.${OK}`); here.next(); here.files("relay/a.php"); here.work("architect"); here.put("relay/a.php", "x"); here.work("dev");
  assert.deepEqual(here.task().joined, ["php"]);
  here.work("php");
  assert.match(here.brief("coder"), /Check this in the code too/);
  here.says("coder", `SCREENS: YES - A button.${OK}`); here.next();
  assert.match(here.report(), /designer stayed out of plan, but later it was for it: coder said/);
  assert.match(here.report(), /look stayed out of design, but later it was for it: coder said/);
});

test("where one agent is picked for each folder, the files are asked before a yes about screens shares them", () => {
  const here = begun(flowOf(step("spec", [agent("clerk")]), step("build", [agent("ui", { edits: true, when: SCREENS }), agent("dev", { edits: true })], { mode: "pick-one" })));
  here.says("clerk", `SCREENS: YES - A button.${OK}`);
  assert.match(here.next(), /task files/);
  assert.deepEqual(called(here.files("relay/views/a.blade.php", "ios/a.swift")), ["ui", "dev"]);
});

/** Another working copy, where somebody else works, or where GitHub merges. */
function remote(here, name = "main") {
  const git = (cwd, ...args) => { const out = spawnSync("git", ["-c", "user.name=o", "-c", "user.email=o@example.com", ...args], { cwd, encoding: "utf8" }); assert.equal(out.status, 0, out.stderr); };
  const bare = join(here.top, "hub.git"), other = join(here.top, "other");
  git(here.top, "init", "-q", "--bare", "-b", name, bare); here.git("remote", "add", "origin", bare); here.git("push", "-q", "-u", "origin", `HEAD:${name}`); git(here.top, "clone", "-q", bare, other);
  return { git: (...args) => git(other, ...args), push(file, text = "theirs", branch = name) { mkdirSync(join(other, file, ".."), { recursive: true }); writeFileSync(join(other, file), text); git(other, "add", "."); git(other, "commit", "-qm", "theirs"); git(other, "push", "-q", "origin", branch); } };
}
const reviewed = () => flowOf(step("build", [agent("dev", { edits: true })]), step("review", [agent("coder", back), agent("php", { ...back, when: PHP }), agent("swift", { ...back, when: SWIFT })], { kind: "review" }));
const committed = (here, file, words = "ours") => { here.put(file, "ours"); here.git("add", file); here.git("commit", "-qm", words); };

test("the work of the task stays its own after a pull that rebases and a push, a squash on GitHub, or words that look like Git's", () => {
  for (const how of ["pull --rebase", "squash", "cherry-pick"]) {
    const here = begun(reviewed()), hub = remote(here);
    here.files("ios/a.swift");
    if (how === "pull --rebase") {
      committed(here, "ios/a.swift", "Timer (start) button"); hub.push("relay/theirs.php");
      here.git("pull", "-q", "--rebase", "origin", "main"); here.git("push", "-q", "origin", "HEAD:main");
    } else {
      here.git("checkout", "-qb", "feat"); committed(here, "ios/a.swift");
      if (how === "squash") {
        here.git("push", "-q", "origin", "feat"); hub.git("fetch", "-q"); hub.git("merge", "-q", "--squash", "origin/feat"); hub.git("commit", "-qm", "ours (#1)"); hub.git("push", "-q", "origin", "main"); hub.push("relay/theirs.php");
        here.git("checkout", "-q", "main"); here.git("pull", "-q", "--ff-only", "origin", "main");
      } else {
        hub.push("relay/theirs.php"); here.git("checkout", "-q", "main"); here.git("pull", "-q", "--ff-only", "origin", "main"); here.git("cherry-pick", "feat"); here.git("push", "-q", "origin", "HEAD:main");
      }
    }
    here.put("notes.md", "x");
    assert.deepEqual(called(here.work("dev")), ["coder", "swift"], how);
    assert.match(here.brief("coder"), /- ios\/a\.swift/, how);
    assert.doesNotMatch(here.brief("coder"), /- relay\/theirs/, how);
  }
});

test("the main branch is found by any name, and also without a remote", () => {
  for (const name of ["master", "trunk"]) {
    const here = begun(reviewed()), hub = remote(here, name);
    if (name === "trunk") here.git("remote", "set-head", "origin", "trunk");
    here.files("ios/a.swift"); committed(here, "ios/a.swift"); hub.push("relay/theirs.php"); here.git("pull", "-q", "--no-rebase", "--no-edit", "origin", name); here.git("fetch", "-q", "origin");
    assert.deepEqual(called(here.work("dev")), ["coder", "swift"], name);
  }
  // Made by somebody else and brought here one by one is of the task, and so is what a merge changed by itself.
  for (const how of ["cherry-pick", "conflict", "adapted"]) {
    const here = begun(reviewed()), hub = remote(here), merge = (...args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "merge", ...args, "origin/main"], { cwd: here.root });
    here.files("ios/a.swift");
    if (how === "cherry-pick") { hub.git("checkout", "-qb", "feat"); hub.push("ios/a.swift", "x", "feat"); here.git("fetch", "-q"); here.git("cherry-pick", "origin/feat"); }
    else {
      if (how === "conflict") committed(here, "both.txt");
      hub.push("both.txt"); here.git("fetch", "-q"); merge("--no-commit", "--no-ff"); here.put("both.txt", how === "conflict" ? "solved" : "theirs"); here.put("ios/a.swift", "adapted"); here.git("add", "."); here.git("commit", "-qm", "merged");
    }
    here.git("push", "-q", "origin", "HEAD:main"); here.put("notes.md", "x");
    assert.deepEqual(called(here.work("dev")), ["coder", "swift"], how);
    assert.match(here.brief("coder"), /- ios\/a\.swift/, how);
    assert.equal(/- both\.txt/.test(here.brief("coder")), how === "conflict", how);
  }
  const here = begun(reviewed()), other = join(here.top, "beside");
  here.git("checkout", "-qb", "feat"); here.files("ios/a.swift"); committed(here, "ios/a.swift");
  here.git("worktree", "add", "-q", other, "main"); mkdirSync(join(other, "relay"), { recursive: true }); writeFileSync(join(other, "relay/theirs.php"), "x"); here.git("-C", other, "add", "."); here.git("-C", other, "commit", "-qm", "theirs");
  here.git("merge", "-q", "--no-edit", "main");
  assert.deepEqual(called(here.work("dev")), ["coder", "swift"]);
});

test("with one technology, a plan of only specialists asks for the files, because a document brings nobody to it", () => {
  const flow = () => flowOf(step("plan", [agent("app", { when: SWIFT })]), step("build", [agent("dev", { edits: true })])), areas = [{ dir: "ios/", technology: "swift" }];
  for (const [file, who] of [["docs/a.md", "dev"], ["ios/a.swift", "app"]]) {
    const here = begun(flow(), "feature", areas);
    assert.match(here.first, /toscanini task files[\s\S]*leaves a step that edits code with nobody/);
    assert.deepEqual(called(here.files(file)), [who]);
  }
  assert.deepEqual(called(begun(flow(), "feature", [{ dir: "/", technology: "swift" }]).first), ["app"]);
});

test("a reviewer checks a no also in a step where who could edit did not join", () => {
  const flow = full(); flow.steps[3].agents.unshift(agent("fixer", { edits: true, when: SCREENS }));
  const here = begun(flow);
  built(here, "SCREENS: NO - Only a rule.");
  assert.match(here.brief("coder"), /Check this in the code too/);
  assert.doesNotMatch(here.brief("guard"), /Check this in the code too/);
});

test("going back to Build forgets who agreed with a no, and a call after Build is only the main agent's", () => {
  const here = begun();
  built(here, "SCREENS: NO - Only a rule.", "relay/a.php");
  here.says("coder", "SCREENS: NO - Right.\nCALL: swift - The app uses it.\nBroken.\nVERDICT: REJECT"); here.says("php"); here.says("guard");
  assert.equal(here.task().subjects.screens.check.says, "no");
  assert.deepEqual(called(here.next()), ["dev"]);
  assert.equal(here.task().subjects.screens.check, undefined);
  assert.deepEqual(here.task().calls, []);
  assert.deepEqual(called(here.work("dev")), ["coder", "php", "guard"]);
});

test("a no that was checked is checked again after a later step edits code, also when the task goes back to that step", () => {
  const here = begun(flowOf(
    step("build", [agent("dev", { edits: true })]),
    step("review", [agent("coder", back), agent("look", { ...back, when: SCREENS })], { kind: "review" }),
    step("polish", [agent("finisher", { edits: true })]),
    step("final", [agent("last", { onReject: "step:polish" }), agent("eyes", { when: SCREENS })], { kind: "review" }),
  ));
  here.tell("screens", "no", "Only a rule."); here.next(); here.files("relay/a.php"); here.put("relay/a.php", "x"); here.work("dev");
  here.says("coder", `SCREENS: NO - Right.${OK}`);
  assert.equal(here.task().subjects.screens.check.says, "no");
  assert.deepEqual(called(here.next()), ["finisher"]);
  assert.equal(here.task().subjects.screens.check, undefined);
  here.put("relay/a.php", "polished");
  assert.deepEqual(called(here.work("finisher")), ["last"]);
  assert.match(here.brief("last"), /Check this in the code too/);
  here.says("last", "SCREENS: NO - Right.\nBroken.\nVERDICT: REJECT");
  assert.deepEqual(called(here.next()), ["finisher"]);
  here.put("relay/a.php", "a page");
  assert.deepEqual(called(here.work("finisher")), ["last"]);
  here.says("last", `SCREENS: YES - Now it is a page.${OK}`);
  assert.deepEqual(called(here.next()), ["eyes"]);
});

test("a call takes the longest name that fits, and the flow of the project says that a subject is answered", () => {
  const flow = full(), review = flow.steps[3].agents;
  review.find(({ id }) => id === "php").name = "Mobile"; review.find(({ id }) => id === "swift").name = "Mobile Principal";
  const here = begun(flow), text = read(here.root, ".toscanini/flow.md");
  assert.match(text, /Joins: only when screens change, which is answered in each task and checked after the code/);
  assert.doesNotMatch(text, /blade\.php/);
  here.says("clerk", `SCREENS: NO - Only the API.\nCALL: Mobile Principal - It uses this API.${OK}`);
  assert.deepEqual(here.task().calls.map(({ agents, why }) => [agents, why]), [[["swift"], "It uses this API."]]);
});

test("in a project that is a folder of its repository, what came from the main branch is not of the task either", () => {
  const here = begun(reviewed()), top = join(here.top, "mono"), root = join(top, "shop"), git = (cwd, ...args) => { const out = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "maintenance.auto=false", ...args], { cwd, encoding: "utf8" }); assert.equal(out.status, 0, out.stderr); };
  const put = (dir, file, text) => { mkdirSync(join(dir, file, ".."), { recursive: true }); writeFileSync(join(dir, file), text); };
  rmSync(join(here.root, ".git"), { recursive: true }); rmSync(join(here.root, ".toscanini/runtime"), { recursive: true });
  mkdirSync(top); renameSync(here.root, root); symlinkSync(root, here.root);
  git(top, "init", "-q", "-b", "main"); git(top, "add", "."); git(top, "commit", "-qm", "first"); git(top, "init", "-q", "--bare", "-b", "main", join(here.top, "hub.git"));
  git(top, "remote", "add", "origin", join(here.top, "hub.git")); git(top, "push", "-q", "origin", "main"); git(here.top, "clone", "-q", "hub.git", "other");
  const run = (args, input = "") => { const out = spawnSync(process.execPath, [resolve("scripts/toscanini.mjs"), ...args], { cwd: root, encoding: "utf8", input, env: here.env }); assert.equal(out.status, 0, out.stderr + out.stdout); return out.stdout; };
  const says = (id, text) => { for (const event of ["SubagentStart", "SubagentStop"]) run(["hook", "claude"], JSON.stringify({ hook_event_name: event, session_id: "s1", cwd: root, agent_type: `toscanini-${id}`, agent_id: id, last_assistant_message: text })); return run(["task", "next", "--session", "s1"]); };
  run(["task", "start", "Work", "--type", "feature", "--session", "s1"]); run(["task", "files", "relay/a.php", "--session", "s1"]);
  const other = join(here.top, "other"); put(other, "shop/ios/a.swift", "theirs"); git(other, "add", "."); git(other, "commit", "-qm", "theirs"); git(other, "push", "-q", "origin", "main");
  put(root, "relay/a.php", "ours"); git(top, "add", "."); git(top, "commit", "-qm", "ours"); git(top, "pull", "-q", "--rebase", "origin", "main"); git(top, "push", "-q", "origin", "main");
  assert.deepEqual(called(says("dev", OK)), ["coder", "php"]);
  const brief = () => { const all = join(root, ".toscanini/runtime/tasks"); return read(all, readdirSync(all).at(-1), "briefs/coder.md"); };
  assert.match(brief(), /- relay\/a\.php/); assert.doesNotMatch(brief(), /- (shop\/)?ios\/a\.swift/);
  // What arrives while the fix is made is not in the list of the fix, whose paths are from the top of the repository.
  says("coder", "Broken.\nVERDICT: REJECT"); says("php", OK);
  put(other, "shop/ios/b.swift", "theirs"); git(other, "add", "."); git(other, "commit", "-qm", "theirs"); git(other, "pull", "-q", "--rebase", "origin", "main"); git(other, "push", "-q", "origin", "main");
  git(top, "pull", "-q", "--rebase", "origin", "main"); put(root, "relay/a.php", "fixed"); says("dev", OK);
  assert.match(brief(), /What changed since then[\s\S]*- shop\/relay\/a\.php/); assert.doesNotMatch(brief(), /- (shop\/)?ios\//);
  // What a merge made here changes by itself is.
  says("coder", "Broken.\nVERDICT: REJECT"); says("php", OK);
  git(top, "add", "."); git(top, "commit", "-qm", "ours again"); put(other, "shop/ios/c.swift", "theirs"); git(other, "add", "."); git(other, "commit", "-qm", "theirs"); git(other, "push", "-q", "origin", "main");
  git(top, "fetch", "-q"); git(top, "merge", "-q", "--no-commit", "--no-ff", "origin/main"); put(root, "ios/c.swift", "adapted"); git(top, "add", "."); git(top, "commit", "-qm", "merged"); git(top, "push", "-q", "origin", "main");
  assert.deepEqual(called(says("dev", OK)), ["coder", "php", "swift"]); assert.match(brief(), /- ios\/c\.swift/);
});

test("when the log of Git does not say who made something, it is of the task", () => {
  const here = begun(reviewed()), hub = remote(here);
  here.files("ios/a.swift"); committed(here, "ios/a.swift"); here.git("push", "-q", "origin", "HEAD:main"); here.git("reflog", "expire", "--expire=all", "--all"); here.put("notes.md", "x");
  assert.ok(hub);
  here.work("dev");
  assert.match(here.brief("coder"), /- ios\/a\.swift/);
});

test("the report names who was missed without Git too, by a call too, and not for files that only changed later", () => {
  const flow = () => flowOf(step("spec", [agent("clerk")]), step("plan", [agent("architect"), agent("early", { name: "Reader", when: SWIFT }), agent("designer", { when: SCREENS })]), step("build", [agent("dev", { edits: true })]), step("review", [agent("coder"), agent("late", { name: "Reader", when: SWIFT }), agent("other", { when: SWIFT })], { kind: "review" }));
  for (const later of [false, true]) {
    const here = begun(flow());
    here.says("clerk", `SCREENS: NO - Only a rule.${OK}`); here.next(); here.files("relay/a.php"); here.work("architect"); here.put("relay/a.php", "x"); here.work("dev");
    here.ok("task", "call", "Reader", "The app uses it.", "--session", "s1");
    assert.deepEqual(here.task().joined, ["coder", "late"]);
    if (later) here.put("ios/a.swift", "x");
    here.says("late"); here.says("coder", `SCREENS: YES - A button.${OK}`); here.next();
    assert.match(here.report(), /Reader stayed out of plan, but later it was for it: (the coding agent called it|for swift: ios)/);
    assert.equal(here.report().includes("the coding agent called it: The app uses it.\n"), !later);
    assert.doesNotMatch(here.report(), /other stayed out of review, but/);
  }
  // The same after Build: a step that had ended without who is called in a later one.
  const two = begun(flowOf(step("build", [agent("dev", { edits: true })]), step("review", [agent("coder"), agent("early", { name: "Reader", when: SWIFT })], { kind: "review" }), step("again", [agent("guard"), agent("late", { name: "Reader", when: SWIFT })], { kind: "review" })));
  two.files("relay/a.php"); two.put("relay/a.php", "x"); two.work("dev"); two.work("coder"); two.ok("task", "call", "Reader", "The app uses it", "--session", "s1"); two.work("guard", "late");
  assert.match(two.report(), /Reader stayed out of review, but later it was for it: the coding agent called it: The app uses it\./);
  const plain = begun(flow()), file = join(plain.root, ".toscanini/runtime/tasks", plain.task().id, "task.json"), task = plain.task();
  writeFileSync(file, JSON.stringify({ ...task, git: false, base: null, before: {} }));
  plain.says("clerk", `SCREENS: NO - Only a rule.${OK}`); plain.next(); plain.files("relay/a.php"); plain.work("architect"); plain.work("dev"); plain.says("coder", `SCREENS: YES - A button.${OK}`); plain.next();
  assert.match(plain.report(), /designer stayed out of plan, but later it was for it: coder said/);
  assert.doesNotMatch(plain.report(), /Reader stayed out of (plan|review), but/, "its technology did not change");
});

test("a no that was checked is shown with both reasons, and who joins reads why", () => {
  const here = begun();
  built(here, "SCREENS: NO - Only a rule");
  here.says("coder", `SCREENS: NO - Right, a rule${OK}`);
  assert.equal(here.task().out.find((item) => item.agent === "look").why, 'clerk said no to "screens change": Only a rule. coder read the code and agreed: Right, a rule');
  here.work("php", "guard");
  assert.match(here.report(), /said clerk: Only a rule\. Then coder said no: Right, a rule\. This leaves out designer, look, web\./);
  const late = begun();
  built(late, "SCREENS: NO - Only a rule"); late.says("coder", `SCREENS: YES - A button${OK}`); late.says("php"); late.says("guard"); late.next();
  assert.match(late.brief("look"), /## Why you join\n\nCoder said that screens change: A button\./i);
});

test("nobody beside who writes the code is asked to check a no, and an open task of an earlier version keeps its reviewers", () => {
  const here = begun(flowOf(step("spec", [agent("clerk")]), step("build", [agent("dev", { edits: true }), agent("beside")]), step("review", [agent("coder"), agent("look", { when: SCREENS })], { kind: "review" })));
  here.says("clerk", `SCREENS: NO - Only a rule.${OK}`); here.next();
  assert.doesNotMatch(here.brief("beside"), /Check this in the code too/);
  const old = begun(flowOf(step("build", [agent("dev", { edits: true })]), step("review", [agent("php", { when: PHP }), agent("swift", { when: SWIFT })], { kind: "review" }))), task = old.task();
  delete task.subjects; writeFileSync(join(old.root, ".toscanini/runtime/tasks", task.id, "task.json"), JSON.stringify(task));
  old.files("README.md"); old.put("README.md", "x");
  assert.deepEqual(called(old.work("dev")), ["php", "swift"]);
});

test("when the person leaves out who is asked, the next one is, or nobody confirmed it", () => {
  const flow = () => { const all = full(); all.steps[0].agents.push(agent("second")); all.steps[3].agents.push(agent("other", back)); return all; };
  const without = (here, id) => { here.ok("task", "without", id, "cannot start", "--session", "s1"); return here.answers("yes", "--go-on"); };
  const here = begun(flow()); without(here, "clerk");
  assert.match(here.brief("second"), /SCREENS: YES, NO or NOT SURE/);
  here.says("second", `SCREENS: NO - only a text.${OK}`); here.next(); here.says("architect"); here.next(); here.files("relay/app/A.php"); here.put("relay/app/A.php", "x"); here.says("dev"); here.next();
  without(here, "coder");
  assert.match(here.brief("guard"), /Check this in the code too/);
  // The ones that are left had already ended, so nobody was asked.
  here.says("guard", `SCREENS: YES - a page.${OK}`); here.next();
  assert.ok(here.task().joined.includes("look")); without(here, "look");
  assert.ok(!here.task().joined.includes("look"));
  here.tell("screens", "yes", "really");
  assert.ok(!here.task().joined.includes("look"), "a yes to the subject does not bring back who the person left out");
  for (let n = 0; n < 4 && here.now() !== "finished"; n += 1) here.work(...here.task().joined);
  assert.match(here.report(), /look stayed out, left out by the person/); assert.doesNotMatch(here.report(), /look stayed out of review, but/);
  const late = begun(flow()); late.says("clerk", `SCREENS: NO - only a text.${OK}`); late.says("second"); late.next(); late.says("architect"); late.next(); late.files("relay/app/A.php"); late.put("relay/app/A.php", "x"); late.says("dev"); late.next();
  for (const id of ["guard", "other", "php"]) late.says(id);
  late.next(); without(late, "coder");
  for (let n = 0; n < 3 && late.task().status === "open"; n += 1) late.work(...late.task().joined);
  assert.match(late.report(), /Nobody who read the code confirmed that no screens change/);
});

test("who the person left out stays out for that reason, also when somebody then says no to the subject", () => {
  const flow = full(); flow.steps[1].agents[0].onReject = "step:spec"; const here = begun(flow);
  here.says("clerk", `SCREENS: NO - only a text.\nCALL: designer - the text is long.${OK}`); assert.deepEqual(called(here.next()), ["architect", "designer"]);
  here.ok("task", "without", "designer", "cannot start", "--session", "s1"); here.answers("yes", "--go-on");
  here.says("architect", "Not clear.\nVERDICT: REJECT"); here.next();
  assert.match(here.brief("clerk"), /It decides look, web\./, "and not who was left out");
  // This time nobody calls it.
  here.says("clerk", `SCREENS: NO - only a text.${OK}`); here.next(); here.says("architect");
  assert.deepEqual(here.task().out, [{ agent: "designer", why: "left out by the person" }]);
});

test("without hooks, a reviewer that is asked only after it started is not blamed for a question it never got", () => {
  const flow = flowOf(step("spec", [agent("clerk")]), step("build", [agent("dev", { edits: true })]), step("review", [agent("rev", back), agent("hunter", back), agent("look", { when: SCREENS })], { kind: "review" }));
  const quiet = (out = "rev") => {
    const here = begun(flow), file = join(here.root, ".toscanini/runtime/tasks", here.task().id, "task.json");
    // The hooks never saw this conversation.
    writeFileSync(file, JSON.stringify({ ...here.task(), session: "quiet" })); writeFileSync(join(here.root, ".toscanini/runtime/sessions/quiet.json"), JSON.stringify({ task: here.task().id }));
    const run = (...args) => here.ok("task", ...args, "--session", "quiet"), done = (who, words, id) => run("done", who, "approve", words, "--run", id);
    done("clerk", "SCREENS: NO - only a text.", "c1"); run("next"); if (here.task().needs === "files") run("files", "app.js"); here.put("app.js", "x"); done("dev", "ok", "d1"); run("next");
    assert.match(here.brief("rev"), /Check this in the code too/); assert.doesNotMatch(here.brief("hunter"), /Check this in the code too/);
    run("without", out, "cannot start"); if (out === "rev") run("answer", "yes", "--go-on");
    return { ...here, run, done, refuse: (...args) => here.no("task", ...args, "--session", "quiet") };
  };
  const here = quiet(), before = here.task();
  assert.match(here.refuse("done", "hunter", "approve", "fine", "--run", "h1"), /hunter also has to answer this[\s\S]*SCREENS: YES, NO or NOT SURE[\s\S]*Continue it[\s\S]*briefs\/hunter\.md/);
  assert.deepEqual([here.task().results, here.task().subjects], [before.results, before.subjects], "nothing was recorded");
  here.done("hunter", "fine\nSCREENS: NO - only a text.", "h1"); assert.match(here.run("next"), /finished/);
  assert.doesNotMatch(here.report(), /did not answer|Nobody who read/);
  // One that was asked and still says nothing counts as not sure, as where the hooks see it.
  const silent = quiet(); silent.refuse("done", "hunter", "approve", "fine", "--run", "h1"); silent.done("hunter", "fine", "h1"); silent.run("next");
  assert.deepEqual([silent.task().subjects.screens.check.says, silent.task().subjects.screens.check.why], ["unsure", "it was asked and did not answer"]); assert.ok(silent.task().joined.includes("look"));
  // While the person decides about another one too.
  const waits = quiet("hunter"); assert.equal(waits.task().status, "waiting");
  assert.match(waits.refuse("done", "rev", "approve", "fine", "--run", "r1"), /rev also has to answer this[\s\S]*SCREENS: YES, NO or NOT SURE/); assert.equal(waits.task().results.rev, undefined);
  waits.done("rev", "fine\nSCREENS: NO - only a text.", "r1"); assert.equal(waits.task().subjects.screens.check.says, "no");
  // When the task comes back the no is checked again, so it is asked again.
  const twice = quiet(), asks = () => twice.refuse("done", "hunter", "approve", "fine", "--run", "h1"); asks(); twice.run("done", "hunter", "reject", "Leaks.\nSCREENS: NO - only a text.", "--run", "h1"); twice.run("next"); twice.done("dev", "ok", "d1"); twice.run("next");
  assert.match(asks(), /Nothing was recorded\. hunter also has to answer this/); assert.equal(twice.task().results.hunter, undefined);
});

test("where everybody who waits for a subject was left out, nobody is asked about it and nobody is blamed", () => {
  const flow = flowOf(step("spec", [agent("clerk")]), step("build", [agent("dev", { edits: true })]), step("review", [agent("rev", back), agent("look", { ...back, when: SCREENS })], { kind: "review" })), here = begun(flow);
  here.says("clerk", `SCREENS: NO - only a text.\nCALL: look - the text is long.${OK}`); here.next(); here.files("relay/app/A.php"); here.put("relay/app/A.php", "x"); here.work("dev");
  assert.match(here.brief("rev"), /Check this in the code too/, "look can still come");
  assert.match(here.no("task", "call", "bogus", "x", "--session", "s1"), /Who can be called: look$/m);
  here.ok("task", "without", "look", "cannot start", "--session", "s1"); here.answers("yes", "--go-on");
  assert.match(here.no("task", "call", "bogus", "x", "--session", "s1"), /Who can be called: nobody$/m);
  assert.match(here.no("task", "says", "screens", "yes", "a page", "--session", "s1"), /No agent waits for "screens" in this task\. There is nothing to answer/);
  here.says("rev", "Broken.\nVERDICT: REJECT"); here.next(); here.work("dev");
  assert.doesNotMatch(here.brief("rev"), /Check this in the code too|brings those agents/);
  assert.match(here.work("rev"), /The task is finished/);
  assert.match(here.report(), /- screens: no, said clerk: only a text\.\n/); assert.doesNotMatch(here.report(), /did not answer|Nobody who read the code|This leaves out/);
});

test("who works in a step that ended is not named among who can be called", () => {
  const here = begun(); assert.match(here.no("task", "call", "bogus", "x", "--session", "s1"), /Who can be called: designer, look, php, swift, app, web$/m);
  built(here, "SCREENS: NO - only a text."); assert.match(here.no("task", "call", "bogus", "x", "--session", "s1"), /Who can be called: look, php, swift, app, web$/m);
});

test("who works in a step that ended is not offered to who is asked later", () => {
  const here = begun(flowOf(step("spec", [agent("clerk"), agent("php", { when: PHP })]), step("plan", [agent("architect")]), step("build", [agent("dev", { edits: true })]), step("review", [agent("swift", { ...back, when: SWIFT })])));
  for (let n = 0; n < 3 && here.now() !== "plan"; n += 1) { if (here.task().needs === "files") here.files("relay/app/A.php"); here.work(...here.task().joined ?? []); }
  assert.match(here.brief("architect"), /## Who else must look\n\nswift: joins when/);
});

test("an agent that writes code is still waited for after the person gave its work to the main agent", () => {
  const here = begun(flowOf(step("spec", [agent("clerk")]), step("build", [agent("dev", { edits: true }), agent("pages", { edits: true, when: SCREENS })])));
  here.says("clerk", `SCREENS: YES - a page.${OK}`); here.next(); if (here.task().needs === "files") here.files("relay/app/A.php");
  here.ok("task", "without", "pages", "cannot start", "--session", "s1"); here.answers("yes", "--go-on");
  here.tell("screens", "yes", "really"); assert.ok(here.task().joined.includes("pages"));
});

test("who the person left out is offered to nobody, and brings no question", () => {
  const flow = () => { const all = full(); all.steps[3].agents.find(({ id }) => id === "guard").onReject = "step:spec"; return all; };
  const here = begun(flow()), can = here.brief("clerk"); assert.match(can, /CALL: <name>/);
  here.says("clerk", `SCREENS: NO - only a text.${OK}`); here.next(); here.says("architect"); here.next(); here.files("relay/app/A.php"); here.put("relay/app/A.php", "x"); here.says("dev"); here.next();
  here.ok("task", "without", "php", "cannot start", "--session", "s1"); here.answers("yes", "--go-on");
  here.says("coder", `SCREENS: YES - a page.${OK}`); here.next(); here.ok("task", "without", "look", "cannot start", "--session", "s1"); here.answers("yes", "--go-on");
  here.says("guard", "Broken.\nVERDICT: REJECT"); for (const id of here.task().joined.filter((id) => !here.task().results[id])) here.says(id); here.next();
  const brief = here.brief("clerk"), offered = (text) => text.match(/## Who else must look\n\n([^:]+):/)?.[1] ?? "";
  assert.ok(offered(can).includes("Reader") || offered(can).includes("php"), offered(can)); assert.doesNotMatch(offered(brief), /php/);
  here.says("clerk", `CALL: php - it must look.${OK}`); assert.deepEqual(here.task().calls, [], "a call for who was left out brings nobody");
  // Where nobody else waits for the answer, there is no question.
  const one = begun(flowOf(step("spec", [agent("clerk")]), step("plan", [agent("architect", { onReject: "step:spec" }), agent("designer", { when: SCREENS })]), step("build", [agent("dev", { edits: true })])));
  one.says("clerk", `SCREENS: NO - only a text.\nCALL: designer - the text is long.${OK}`); one.next(); one.ok("task", "without", "designer", "cannot start", "--session", "s1"); one.answers("yes", "--go-on");
  one.says("architect", "Not clear.\nVERDICT: REJECT"); one.next(); assert.equal(one.now(), "spec"); assert.doesNotMatch(one.brief("clerk"), /Also answer this/);
});
