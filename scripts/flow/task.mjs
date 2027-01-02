// One task going through the flow. This file decides what runs next; the coding agent does not.
//
//   .toscanini/runtime/tasks/<id>/task.json   the task, with the flow as it was when it started
//   .toscanini/runtime/tasks/<id>/briefs/     what each agent reads before it starts
//   .toscanini/runtime/tasks/<id>/agents/     the files of its agents as they were then, for when the project changes its flow
//   .toscanini/runtime/tasks/<id>/report.md   who ran, who stayed out and why
//   .toscanini/runtime/sessions/<id>.json     which task a session of the coding agent works on

import { appendFileSync, existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, posix, relative as between, resolve, sep } from "node:path";
import { mapAgents } from "../studio/changes.mjs";
import { isId, slugify } from "../studio/flow.mjs";
import { goodLinks, linkAddress, linkName, MOST_LINKS, sameAddress } from "../studio/runs.mjs";
import { allow, asNow, checksFor, LIMIT_WORDS, notAllowed, remember, remembered, resultsIn, sameCheck, startRun, stopRun } from "./checks.mjs";
import { question, testLines } from "./tests.mjs";
import { about, agentsIn, callOf, canBlock, clause, fits, fitsType, folder, joining, saidNo as answeredNo, shares, subjectOf, technologiesOf, touched, whyIn, whyOut } from "./join.mjs";
import { calledAs, digest, DOCUMENT, git, idFrom, inside, isHere, json, locked, otherCopies, readJson, real, TEST, toward, write } from "./common.mjs";
import { checkRuntime, flowDigest, OWN, readFlow, RUNTIME, typesOf } from "./project.mjs";
import { fixLevels, leftBefore, leftIn, levelOf } from "./levels.mjs";
import { codexName, inTurn as oneByOne } from "./render.mjs";
import { answerLines, answerSubject, askedOf, callAgent, callLines, clean, decided, forgetChecks, gone, heardYes, hearAnswers, mustAnswer, owed, questions, unchecked } from "./subjects.mjs";

const ROUNDS = 3;
/** Who found what a check found. No agent can have this id. */
const CHECK = "toscanini:check";
const runtime = (root, name) => inside(root, `${RUNTIME}/${name}`);
const relative = (id, name) => `${RUNTIME}/tasks/${id}/${name}`;
const fileOf = (root, id, name) => inside(root, relative(id, name));
const now = () => new Date().toISOString();
const isObject = (value) => value == null || /^[0-9a-f]{40,64}$/.test(value);
const safe = (value) => String(value).replace(/[^\w.-]/g, "_").slice(0, 120);

/** Whether a task is the one of its folder, with ids and Git objects that can be used and, while it is open, a step to be in. */
export function usable(task, id) {
  try {
    const agents = (task.flow?.steps ?? []).flatMap((step) => step.agents);
    return task.id === id && (task.slot === undefined || isId(task.slot)) && agents.every((agent) => isId(agent.id)) && [task.base, task.tree, task.entry, ...(task.history ?? []).map((entry) => entry.tree)].every(isObject)
      && (!["open", "waiting"].includes(task.status) || Boolean(currentStep(task)));
  } catch { return false; }
}

/** A task can come with the repository too, so it is checked like a flow. */
export function readTask(root, id) {
  if (!isId(id)) return null;
  for (const name of ["briefs", OWN, "report.md"]) fileOf(root, id, name);
  const task = readJson(fileOf(root, id, "task.json"));
  if (!task) return null;
  if (!usable(task, id)) throw new Error(`${relative(id, "task.json")} cannot be used: it is not the task of its folder. Move that file out of .toscanini/runtime, keep it, and start the task again.`);
  return task;
}
export const save = (root, task) => write(fileOf(root, task.id, "task.json"), json(task));
const sessionFile = (root, id) => runtime(root, `sessions/${safe(id)}.json`);
export const readSession = (root, id) => (id && readJson(sessionFile(root, id))) || {};
export const saveSession = (root, id, value) => write(sessionFile(root, id), json(value));
/** What the hooks noted of a conversation. They note it where it was opened, and its task can be in another working copy. */
export function sighting(root, id) {
  const here = readSession(root, id);
  if (!id || here.seen) return here;
  return otherCopies(root).map((copy) => { try { return readSession(copy, id); } catch { return {}; } }).find(({ seen }) => seen) ?? here;
}
const isOpen = (task) => ["open", "waiting"].includes(task?.status);
/** What a working copy knows of a conversation: its record, and its task when that is open. `broken` is the file of a record that is there and
    cannot be read, so nobody knows what it says. Where Toscanini keeps no record at all, as through a link to another place, there is none to read. */
export function standing(copy, session) {
  let file, task = null;
  try { file = sessionFile(copy, session); } catch { return { copy, known: {}, task }; }
  const known = readJson(file);
  if (known) file = isId(known.task) && join(copy, relative(known.task, "task.json"));
  const there = Boolean(file) && existsSync(file);
  if (known && there) try { task = readTask(copy, known.task); } catch { /* it is there, and broken */ }
  return { copy, known: known ?? {}, task: isOpen(task) ? task : null, broken: there && !task && file };
}
/** Where a record of a conversation cannot be read, in the other working copies. While there is one, an agent that nothing else places counts for no task. */
const damaged = (root, session) => otherCopies(root).map((copy) => standing(copy, session)).filter(({ broken }) => broken);
/** What to do when an agent ended and its verdict is not here. */
function again(root, { session }) {
  const bad = damaged(root, session);
  return `${bad.length ? `move ${bad.map(({ broken }) => `"${broken}"`).join(" and ")}, which cannot be read, out of .toscanini/runtime and keep it. Then ` : ""}start it as a new subagent that reads its brief first. One that already worked for another task may not count.${bad.map(({ copy }) => ` ${leftOpen(copy, session, ` ${toward(copy)}`)}`.trimEnd()).join("")}`;
}
/** The open tasks of a conversation in the other working copies. */
export const openAway = (root, session) => otherCopies(root).map((copy) => standing(copy, session)).filter(({ task }) => task);
export function inTurn(root, work) {
  checkRuntime(root);
  return locked(join(root, RUNTIME), work);
}

/** One that cannot be read is not among them: it must not stop the others. Who works on it still gets the error from readTask. */
export function openTasks(root) {
  const dir = runtime(root, "tasks");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).map((id) => { try { return readTask(root, id); } catch { return null; } }).filter((task) => task && ["open", "waiting"].includes(task.status));
}

/** The task of a session. One started without saying its session is taken by the first session that asks, but one that was
    already there when the person asked this session to work without the flow is not. Without `free` only its own counts. */
export function sessionTask(root, session, free = true) {
  const known = readSession(root, session);
  if (known.task) return readTask(root, known.task);
  const waiting = session && free ? openTasks(root).filter((task) => !task.session && !(known.skip && task.started <= known.skip.at)) : [];
  if (waiting.length !== 1) return null;
  const [task] = waiting;
  task.session = session;
  save(root, task);
  saveSession(root, session, { ...known, task: task.id, skip: null });
  return task;
}

/** The open tasks of a session that are not its task now. `more` is for the command that takes one. A folder whose tasks
    cannot be listed names none, because this can be about another one than the folder of the command. */
function leftOpen(root, session, more = "") {
  let tasks = [];
  try { const known = readSession(root, session); tasks = openTasks(root).filter((task) => task.session === session && task.id !== known.task); } catch { /* none is named */ }
  const mine = tasks.slice(-5).map((task) => `"${task.title}" (toscanini task take ${task.id} --session ${session}${more})`);
  return mine.length ? `This conversation left open: ${mine.join("; ")}. Go on with it only if the person asks. ` : "";
}
/** For a refusal: the open tasks this session left with skip and the ones under other sessions, and when one of them may be taken.
    While the skip goes on, nothing here says to start or take a task without the person. */
export function openElsewhere(root, session) {
  const known = readSession(root, session), others = openTasks(root).filter((task) => task.session !== session);
  const away = openAway(root, session).map(({ copy, task }) => `"${task.title}" (toscanini task next --session ${session} ${toward(copy)})`);
  const left = `${away.length ? `Open in another working copy of this project, by this conversation: ${away.join("; ")}. ${known.skip ? "Go on with it only if the person asks" : "Start another task here only for other work"}. ` : ""}${leftOpen(root, session)}`;
  if (!others.length) return left;
  const whose = ({ session: other }) => (!other ? "no session" : sighting(root, other).seen ? `another conversation, session ${other}` : `session ${other}, which is not a conversation Toscanini has seen`);
  const named = `Open here, but not in this conversation: ${others.slice(-5).map((task) => `"${task.title}" (${task.id}, ${whose(task)})`).join("; ")}${others.length > 5 ? `; and ${others.length - 5} more in 'toscanini task list'` : ""}. `;
  if (known.skip) return `${left}${named}Leave them, unless the person asks to go on with one of them here: toscanini task take <id> --session ${session}. `;
  return `${left}${named}Only if one of them is this conversation's own work, started under a wrong session or before the conversation was cleared, go on with it: toscanini task take <id> --session ${session}. Otherwise somebody else may be working on it: leave it, and start a new task. `;
}

/** Gives an open task to the session that asks, also one it left with skip. Only a command does this, never Toscanini by itself. */
export function take(root, id, session, tool) {
  if (!id) throw new Error("Say which task: toscanini task take <id>. 'toscanini task list' shows them.");
  if (!session) throw new Error("Say which session this is, with --session");
  const task = readTask(root, id), known = readSession(root, session), current = known.task && known.task !== id && readTask(root, known.task);
  if (!task) throw new Error(`There is no task ${id}. 'toscanini task list' shows the open ones.`);
  if (!["open", "waiting"].includes(task.status)) throw new Error(`"${task.title}" is over. Start a new task.`);
  if (current && ["open", "waiting"].includes(current.status)) throw new Error(`"${current.title}" is still open in this session. Finish it first, or close it with 'toscanini task cancel "<reason>"' if the person asks.`);
  const from = task.session, next = `Run 'toscanini task next --session ${session}' to go on.`;
  if (from === session && known.task === id && !known.skip) return `"${task.title}" is already the task of this session. ${next}`;
  const old = readSession(root, from);
  if (from !== session && old.task === id) saveSession(root, from, { ...old, task: null });
  // The agents the old session started report to it, so nobody waits for them here. What the person was asked or said before is no answer now.
  Object.assign(task, { session, tool: known.tool ?? tool ?? task.tool, running: {}, stops: 0, asking: null, heard: null });
  if (from !== session) task.taken = [...(task.taken ?? []), { from, to: session, step: currentStep(task).name, at: now() }];
  save(root, task);
  saveSession(root, session, { ...known, task: id, skip: null });
  if (from === session) return `"${task.title}" is the task of this session again, and the flow applies. ${next}`;
  return `"${task.title}" is now the task of this session. Before, it was of ${from ? `session ${from}, which cannot act on it anymore` : "no session"}. The report says so. ${next}`;
}

function log(root, task, agent, state, summary) {
  const event = { timestamp: now(), runId: task.id, agent, role: agent, event: state === "active" ? "started" : "completed", state, summary: summary.replace(/\s+/g, " ").slice(0, 240) };
  appendFileSync(runtime(root, "events.jsonl"), `${JSON.stringify(event)}\n`);
}

// ---- what changed in the project

const OURS = /^(\.toscanini\/|\.claude\/(agents\/toscanini-|settings\.json$)|\.codex\/(agents\/toscanini-|hooks\.json$))/;
/** A link that leads out of the project is only where it leads: nothing is read through it, and what was in a folder that is such a link now is gone. */
function hashOf(root, path) {
  const full = join(root, path);
  try {
    // Git writes the folder of another repository with a "/" at the end.
    const folder = posix.dirname(path);
    if (folder !== ".") inside(root, folder);
    if (lstatSync(full).isSymbolicLink()) try { inside(root, path); } catch { return `link to ${readlinkSync(full)}`; }
    return statSync(full).isFile() ? digest(readFileSync(full)) : "folder";
  } catch { return "gone"; }
}
const listed = (out) => (out ?? "").split("\0").filter(Boolean);

function dirty(root, base, prefix = "") {
  const changed = git(root, ["diff", "--name-only", "--relative", "--no-renames", "-z", base ?? "4b825dc642cb6eb9a060e54bf8d69288fbee4904", "--"]);
  if (changed === null) return null;
  const files = [...new Set([...listed(changed), ...listed(git(root, ["ls-files", "--others", "--exclude-standard", "-z"]))])].filter((path) => !OURS.test(path.startsWith(prefix) ? path.slice(prefix.length) : path)).sort();
  return Object.fromEntries(files.map((path) => [path, hashOf(root, path)]));
}
/** What others put in the main branch came into this one during the task, by a merge, a pull or a rebase. These files are as they left them,
    so the task did not change them. A commit made here counts as the task's, also after it was pushed there. */
const arrived = new WeakMap();
function fromOthers(root, task) {
  const head = git(root, ["rev-parse", "--verify", "-q", "HEAD"])?.trim();
  if (!task.base || !head || head === task.base) return new Set();
  if (arrived.get(task)?.head !== head) arrived.set(task, { head, files: findArrived(root, task) });
  const { files } = arrived.get(task);
  if (!files.names.length) return new Set();
  const differs = new Set(listed(git(root, ["diff", "--name-only", "--relative", "--no-renames", "-z", files.main, "--"])));
  return new Set(files.names.filter((path) => !differs.has(path)));
}
/** What Git writes in its log for a commit made here. The words after ":" are the person's, so only the part before says what it was. */
const MADE = /^(commit|cherry-pick|revert|am)\b|^(rebase|pull)\b.*?\((pick|reword|edit|squash|fixup|continue|amend)\)(:|$)/;
function findArrived(root, { base, started }) {
  const nothing = { names: [] }, names = (...args) => listed(git(root, [...args, "--name-only", "--relative", "--no-renames", "-z"]));
  const current = git(root, ["symbolic-ref", "-q", "HEAD"])?.trim(), local = ["refs/heads/main", "refs/heads/master"].filter((ref) => ref !== current);
  const remote = [git(root, ["symbolic-ref", "-q", "refs/remotes/origin/HEAD"])?.trim(), "refs/remotes/origin/main", "refs/remotes/origin/master", ...local].find((ref) => ref && git(root, ["rev-parse", "--verify", "-q", `${ref}^{commit}`]));
  const main = remote && git(root, ["merge-base", "HEAD", remote])?.trim(), since = main && git(root, ["merge-base", base, main])?.trim();
  if (!since || since === main) return nothing;
  // `-c` also shows what a merge changed by itself, such as a conflict solved here, and not what it only brought.
  // The log of this working copy has what was committed here, also when the main branch has it as another commit, after a rebase or a squash.
  const from = Math.floor(Date.parse(started) / 1000);
  const log = (git(root, ["log", "-g", "--date=unix", "--format=%H%x09%gd%x09%gs", "HEAD"]) ?? "").split("\n").map((line) => line.split("\t")).filter(([, at]) => Number(at?.match(/\{(\d+)\}/)?.[1]) >= from);
  // The branch moved and the log does not say how, so nobody can tell whose the files are.
  if (!log.length) return nothing;
  // From the top of the repository, because for a merge Git does not listen to --relative.
  const [, prefix = ""] = repository(root), made = [...new Set(log.filter(([, , how]) => MADE.test(how)).map(([commit]) => commit))];
  const own = new Set(made.length ? listed(git(root, ["log", "--no-walk", "-c", "--format=", "--name-only", "--no-relative", "--no-renames", "-z", ...made])).filter((path) => path.startsWith(prefix)).map((path) => path.slice(prefix.length)) : []);
  return { main, names: names("diff", since, main).filter((path) => !own.has(path)) };
}

/** The files this task changed, with their content now. Null outside Git, where nobody can tell. */
function changed(root, task) {
  const all = task.git ? dirty(root, task.base) : null;
  if (!all) return null;
  // What was already changed before the task and is not anymore: put back, deleted, or only ignored now, and then it is the same.
  for (const path of Object.keys(task.before)) if (!(path in all)) {
    // Without the "/" that Git writes after the folder of another repository, so a link in its place is seen.
    all[path] = hashOf(root, path.replace(/\/$/, ""));
  }
  const others = fromOthers(root, task);
  return Object.fromEntries(Object.entries(all).filter(([path, hash]) => task.before[path] !== hash && !others.has(path)));
}

/** What one look at the files may add to the person's repository. With more than this nothing is added. */
const MOST = { files: 2000, bytes: 50 * 1024 * 1024, file: 5 * 1024 * 1024 };
// Hooks do not run for the temporary index, nothing of it is left in Git's folder, and line endings are only converted, never refused.
const QUIET = ["core.hooksPath=/dev/null", "core.splitIndex=false", "core.fsmonitor=false", "core.safecrlf=false"].flatMap((setting) => ["-c", setting]);

/** What is at a path, as Git sees it: below what is now a file or a link there is nothing. */
function there(top, path) {
  let full = top, stat;
  for (const name of path.split("/")) {
    if (stat && !stat.isDirectory()) return undefined;
    stat = lstatSync(full = join(full, name), { throwIfNoEntry: false });
    if (!stat) return undefined;
  }
  return stat;
}

/** The top of the Git repository, and the folder of the project in it: "" or, for example, "apps/shop/". */
const repository = (root) => (git(root, ["rev-parse", "--show-toplevel", "--show-prefix"]) ?? "").split("\n");

/** The repositories inside this one. Git follows only the commit of some of them, and never the files. */
const repositories = (top, tree) => [
  ...listed(git(top, ["ls-files", "--others", "--exclude-standard", "-z"])).filter((path) => path.endsWith("/")),
  ...listed(git(top, ["ls-tree", "-r", "-z", tree])).filter((line) => line.startsWith("160000 ")).map((line) => line.slice(line.indexOf("\t") + 1)).filter((path) => existsSync(join(top, path, ".git"))),
];

/** The files as they are now, new ones too, as a tree in Git, to compare with later. It adds loose objects that no branch
    names, which Git deletes by itself after some weeks. The person's index is not used. Null when it cannot be done. */
function takePicture(root, task) {
  // The project can be a folder of the repository, and a fix can change something outside it.
  const [top, prefix] = task.git ? repository(root) : [];
  const files = top ? dirty(top, task.base, prefix) : null;
  // A repository inside this one that Git does not follow ends in "/".
  const names = Object.keys(files ?? {}).filter((path) => !path.endsWith("/"));
  if (!files || names.length > MOST.files) return null;
  const add = [], big = [], gone = [], note = (what) => `Toscanini kept no copy of this file: ${what}\n`;
  let bytes = 0, temporary;
  try {
    for (const path of names) {
      const full = join(top, path), stat = there(top, path);
      if (stat?.isFile() && stat.size > MOST.file) big.push([path, note(`${stat.size} bytes, sha256 ${files[path]}`)]);
      else if (stat?.isFile() || stat?.isSymbolicLink() || (stat && existsSync(join(full, ".git")))) { add.push(path); bytes += stat.isFile() ? stat.size : 0; }
      else gone.push(path);
    }
    if (bytes > MOST.bytes) return null;
    temporary = mkdtempSync(join(tmpdir(), "toscanini-"));
    const run = (args, input = "") => {
      const out = git(top, [...QUIET, ...args], { input, timeout: 8000, env: { ...process.env, GIT_INDEX_FILE: join(temporary, "index") } });
      if (out === null) throw new Error(`git ${args[0]} failed`);
      return out.trim();
    };
    // A big file that was committed gets a note before it changes too, or the difference would print all of it.
    const heavy = (path) => { const stat = there(top, path); return stat?.isFile() && stat.size > MOST.file; };
    const same = task.base ? listed(run(["ls-tree", "-r", "--name-only", "-z", task.base])).filter((path) => !(path in files) && heavy(path)) : [];
    const blob = (text) => run(["hash-object", "-w", "--stdin"], text), kept = same.length && blob(note("as it was committed"));
    const list = (lines) => lines.map((line) => `${line}\0`).join("");
    run(["read-tree", task.base ?? "--empty"]);
    run(["update-index", "--add", "--replace", "-z", "--index-info"], list([
      ...gone.map((path) => `0 ${"0".repeat(task.base?.length ?? 40)}\t${path}`),
      ...big.map(([path, text]) => `100644 ${blob(text)}\t${path}`),
      ...same.map((path) => `100644 ${kept}\t${path}`),
    ]));
    run(["update-index", "--add", "--remove", "--replace", "-z", "--stdin"], list(add));
    return run(["write-tree", "--missing-ok"]);
  } catch { return null; } finally { if (temporary) rmSync(temporary, { recursive: true, force: true }); }
}

/** A command reads the files once, also when a step ends and the next one starts in it. */
const pictures = new WeakMap();
function picture(root, task) {
  if (!pictures.has(task)) pictures.set(task, takePicture(root, task));
  return pictures.get(task);
}

/** The files that differ between two pictures, from the top of the repository. Null when it is not known. */
function differ(root, old, tree) {
  const names = old && tree ? git(root, ["diff-tree", "-r", "--no-renames", "--name-only", "-z", old, tree]) : null;
  return names === null ? null : listed(names);
}

/** The product code of the project among some files, which is what the edit hook protects. */
const productCode = (files, prefix) => files.filter((path) => path.startsWith(prefix)).map((path) => path.slice(prefix.length)).filter((path) => !DOCUMENT.test(path) && !TEST.test(path));
function codeChanged(root, old, tree) {
  const files = old && old === tree ? [] : differ(root, old, tree);
  return files?.length ? productCode(files, repository(root)[1]) : files;
}

/** The repositories inside the project that can have product code. What changes in them does not show in a picture. */
function innerCode(root, tree) {
  if (!tree) return [];
  const [top, prefix] = repository(root);
  return productCode(repositories(top, tree).map((path) => path.replace(/\/?$/, "/")), prefix);
}

// ---- moving through the steps

const buildAt = (flow) => { const at = flow.steps.findIndex((step) => step.agents.some((agent) => agent.edits)); return at < 0 ? 0 : at; };
export const currentStep = (task) => task.flow.steps[task.at];
export const findAgent = (task, id) => (id === CHECK ? { id, name: "Toscanini's check", onReject: "", when: {} } : agentsIn(task.flow).find((agent) => agent.id === id));
/** The name of the subagent of an agent, and of its file. The ones of a flow that only some types of work use have the `slot` of the task in it. */
export const calledIn = (task, id) => calledAs(task.slot, id);
const agentFiles = (task, id) => [`.claude/agents/${calledIn(task, id)}.md`, `.codex/agents/${calledIn(task, id)}.toml`];
const ownFile = (task, path) => relative(task.id, `${OWN}/${basename(path)}`);
/** The files of the agents have one name for each type of work, so another flow for that type writes over them, and a task that started later needs
    those. This one keeps a copy of its own, for its briefs. The text of the same flow still comes from the project, always the newest. */
function keepAgents(root, task) {
  for (const path of agentsIn(task.flow).flatMap(({ id }) => agentFiles(task, id))) { const from = inside(root, path); if (existsSync(from)) write(inside(root, ownFile(task, path)), readFileSync(from)); }
}
export const pending = (task) => (task.joined ?? []).filter((id) => !task.results[id]);
/** Why such an agent stayed out: heard from the person, or only said by the main agent. */
export const LEFT_OUT = ["left out by the person", "as the main agent says that the person decided"];
const leftWhy = (task, id) => LEFT_OUT[heardYes(task, id) ? 0 : 1];
/** The same two for one that writes code and ran itself after the main agent got its work. */
export const MIXED = ["the person let the main agent do its work too", "the main agent says that the person let it do this work too"];
export const mixedWhy = (task, { agent: id, at }) => { const left = leftOut(task, id); return left?.edits && Date.parse(at) >= Date.parse(left.at) ? MIXED[heardYes(task, id) ? 0 : 1] : ""; };
/** The person said that the task goes on without this agent, for as long as it lasts. */
export const leftOut = (task, id) => task.left?.find(({ agent }) => agent === id);
/** Who joins a step. Of who was left out, only one that writes code still counts: the main agent does its work. Nobody takes the place of the others. */
const joinsNow = (task, step, facts) => joining(step, facts).filter((agent) => agent.edits || !leftOut(task, agent.id));
const whyNot = (task, step, agent, facts) => (gone(task, agent) ? leftWhy(task, agent.id) : whyOut(task.flow, step, agent, facts));
/** Nobody joined, so the step is passed by. Where the person left somebody out it is not: its checks and its OK still count. */
const passedBy = (task, step, joined) => !joined.length && step.agents.length > 0 && !step.agents.some((agent) => gone(task, agent));
const stepNamed = (task, onReject) => task.flow.steps.findIndex((step) => `step:${step.id}` === onReject);

/** What is not there yet is a file only when its name ends like one: "v2.0", "Shop.Api" and "[...slug]" are folders. */
function isFolder(root, path) {
  try { return statSync(inside(root, path)).isDirectory(); } catch { return !/^\.[a-z][a-z0-9]*$/.test(extname(path)); }
}

/** A planned path as Git writes it, also by the name of where it leads when it goes through a link. A folder, there or not yet,
    is there with its last slash too, and then it stands for any file in it. "src/**" is the folder "src". */
function planned(root, named) {
  const path = folder(named.replace(/(^|\/)\*\*?(\/\*\*?)*\/?$/, "/")).slice(0, -1) || ".";
  const leads = between(real(root), real(join(root, path))).split(sep).join("/"), names = new Set([path, ...(leads && leads.split("/")[0] !== ".." && !isAbsolute(leads) ? [leads] : [])]);
  return [...names].flatMap((name) => (path === "." || /[\\/]$/.test(named) || isFolder(root, name) ? [name, `${name}/`] : [name]));
}

/** A path as a person or an agent types it, from the top of the project. In a folder inside the project it can be meant from there
    or from the top. The one with more of it there counts, and when it can be both, also as a new file beside others, both count. */
function typed(root, path, cwd) {
  // Toscanini itself calls the whole project "/".
  if (path === "/") return ["."];
  const top = realpathSync.native(root);
  const read = (base) => {
    const full = resolve(base, path);
    let there = full;
    while (!existsSync(there) && dirname(there) !== there) there = dirname(there);
    const rest = between(there, full);
    // A link inside the project keeps its own name, as in Git. One that leads to the project is followed.
    const name = [between(root, full), between(top, join(realpathSync.native(there), rest))].find((name) => !isAbsolute(name) && name.split(sep)[0] !== "..");
    return name === undefined ? null : { name: name && `${name.split(sep).join("/")}${/[\\/]$/.test(path) ? "/" : ""}`, missing: rest ? rest.split(sep).length : 0 };
  };
  const here = read(cwd), above = read(root);
  if (!here && !above) throw new Error(`"${path}" is outside the project. Name files or folders inside ${root}`);
  const found = !here ? [above] : !above?.name ? [here] : [...(here.missing <= Math.max(1, above.missing) ? [here] : []), ...(above.missing <= here.missing ? [above] : [])];
  return [...new Set(found.map(({ name }) => name || "."))];
}

const factsOf = (task, files) => ({ type: task.type, old: !task.subjects, subjects: task.subjects, calls: task.calls, ...touched(task.areas, files) });
function facts(root, task) {
  // Before code is written there is no diff, so the files are the ones the task says it will change. When it comes back, both count.
  const build = buildAt(task.flow), before = task.at <= build, back = task.history.some((entry) => entry.step === task.flow.steps[build].id);
  const real = task.git && (!before || back) ? Object.keys(changed(root, task)) : [];
  const expected = before || !task.git ? task.planned?.flatMap((file) => planned(root, file)) : [];
  const files = expected || real.length ? [...new Set([...(expected ?? []), ...real])] : null;
  return factsOf(task, files);
}

/** Whether who joins a step cannot be known without the files. */
function needsFiles(root, task, step) {
  // The tests of the folders that will change run once before the code does.
  if (step.agents.some((agent) => agent.edits) && (testsOf(root, task) ?? []).filter(({ command }) => command).length > 1 && ([step, ...step.agents].some((one) => withTests(one, "before")) || task.flow.steps.slice(task.at).some((next) => [next, ...next.agents].some((one) => withTests(one, "after"))))) return true;
  const known = technologiesOf(task.areas), on = step.agents.filter((agent) => fitsType(agent, task));
  if (task.git && on.some((agent) => agent.when.globs && !(task.subjects && subjectOf(agent)))) return true;
  // To say which folder is for whom.
  if (step.mode === "pick-one" && on.length > 1 && new Set(task.areas.map((area) => folder(area.dir))).size > 1 && on.some((agent) => task.subjects && subjectOf(agent) && !answeredNo(task.subjects[subjectOf(agent).id]))) return true;
  if (known.length !== 1) return known.length > 1 && on.some((agent) => agent.when.technologies);
  // With one technology, only a file outside its folders can change who joins: where somebody else could, or where it brings nobody.
  return task.areas.every((area) => folder(area.dir)) && on.some((agent) => agent.when.technologies?.includes(known[0])) && (on.some((agent) => !agent.when.technologies) || Boolean(task.subjects && !step.agents.some((agent) => agent.edits)));
}

/** What belongs to one time in a step: the files when it started and when it ended, the code that changed between, and the repositories inside where nobody can tell. */
function leave(task) {
  for (const key of ["entry", "tree", "changed", "inner", "runs", "rejoin", "reminded"]) delete task[key];
}

// ---- what Toscanini runs by itself

const edits = (step) => step.agents.some((agent) => agent.edits);
const withTests = (one, side) => Boolean(one[side]?.tests);
const usesTests = (flow) => flow.steps.some((step) => [step, ...step.agents].some((one) => withTests(one, "before") || withTests(one, "after")));
/** As the project says now: the answer of the agent, or a change of the person, can come while the task goes on. */
function testsOf(root, task) { try { return readFlow(root).tests; } catch { return task.tests; } }
/** The paths a check is about, inside the folders of one agent when it has its own. */
function inFolders(files, dirs, all = dirs) {
  const paths = files.length ? files.map(about) : ["."];
  if (!dirs) return paths;
  return dirs.flatMap((dir) => { const top = folder(dir), mine = paths.filter((path) => folder(path).startsWith(top) && !all.some((other) => folder(other).length > top.length && folder(path).startsWith(folder(other)))); return mine.length ? mine : [dir]; });
}
/** Asks the coding agent how the tests run, when nobody said it yet: once for the project, and once more for places the answer left out.
    It never holds the task. Without an answer nothing runs there, and the report says so. */
function asksHow(root, task, none) {
  const known = testsOf(root, task), places = none.flatMap(({ unknown }) => unknown ?? []);
  if (!places.length || task.asked?.[known ? "places" : "all"] || (task.asked?.all && !known)) return false;
  task.asked = { ...task.asked, [known ? "places" : "all"]: known ? [...new Set(places)] : true };
  task.needs = "tests";
  return true;
}
/** The step that must solve what a check found: this one when someone in it edits code, or else the closest one before where someone did. */
function fixer(task) {
  const changes = (ids) => ids.some((id) => findAgent(task, id).edits);
  return changes(task.joined) ? task.at : task.flow.steps.findLastIndex((step, at) => at < task.at && changes(task.history.findLast((entry) => entry.step === step.id)?.results.map(({ agent }) => agent) ?? []));
}

/** What the flow runs on one side of a step, for the step and for each agent that joined. */
function checksOf(root, task, step, joined, side, own = task.folders) {
  const real = task.git ? Object.keys(changed(root, task) ?? {}) : [], files = side === "after" && real.length ? real : [...(task.planned ?? []).flatMap((file) => planned(root, file)), ...real];
  // The closest agent runs the tests of a folder, among the ones that ask for tests.
  const claimed = joined.filter((id) => withTests(findAgent(task, id), side)).flatMap((id) => own?.[id] ?? []);
  const agents = joined.map((id) => findAgent(task, id)).map((agent) => { const dirs = own?.[agent.id] ?? null; return { around: agent[side], from: agent.name, dirs: { tests: inFolders(files, dirs, claimed), check: dirs ?? [""] } }; });
  return checksFor(root, [...agents, { around: step[side], from: step.name, dirs: { tests: inFolders(files), check: [""] } }], testsOf(root, task));
}
/** The checks that come after this step and after the next ones, as far as it can be known who will join them. */
function checksAhead(root, task, step) {
  const seen = facts(root, task), all = new Map(), none = [];
  for (const next of task.flow.steps.slice(task.at)) {
    const here = next === step, joined = here ? task.joined : joinsNow(task, next, seen).map((agent) => agent.id);
    if (passedBy(task, next, joined)) continue;
    const found = checksOf(root, task, next, joined, "after", here ? task.folders : shares(next, seen));
    none.push(...found.none);
    for (const check of found.checks) if (!all.has(sameCheck(check))) all.set(sameCheck(check), check);
  }
  return { checks: [...all.values()], none };
}
/** What passed with these same files does not run again. What failed does: a missing package may be there now, and Git does not see it. */
const passed = (root, task, checks) => Object.fromEntries(checks.flatMap((check) => { const before = remembered(root, picture(root, task), check); return before?.code === 0 ? [[sameCheck(check), before]] : []; }));

/** Runs what is in `checks`, each time this is asked a bit further, and gives how each one ended. Null while that is not known:
    then the task waits for the person, who did not allow a command here yet, or for the run that goes on. */
function runChecks(root, task, when, find) {
  const run = ((task.runs ??= {})[when] ??= { results: {}, seen: picture(root, task), ...find() });
  const left = () => run.checks.filter((check) => !run.results[sameCheck(check)] && !task.refused?.includes(sameCheck(check)));
  if (run.file) {
    const file = fileOf(root, task.id, run.file), waited = left(), results = resultsIn(file, waited.length);
    if (results) {
      waited.forEach((check, at) => { run.results[sameCheck(check)] = results[at]; });
      // Files that changed while it ran may be in the answer or not.
      if (run.tree === picture(root, task)) remember(root, run.tree, waited, results);
      delete run.file;
    } else if (run.gone) {
      // Started again once. A second time it may be the computer that stops it, and then the person decides.
      stopRun(file); delete run.file; delete run.gone;
      if (run.tries) for (const check of waited) run.results[sameCheck(check)] = { code: null, stopped: true, seconds: 0, output: "" };
      run.tries = 1;
    } else { task.needs = "checks"; return null; }
  }
  if (left().length) {
    // Read again each time, so the person sees what will really run, and what they allowed is what runs.
    run.checks = asNow(root, run.checks);
    const fresh = left(), ask = notAllowed(root, fresh);
    if (ask.length) { wait(task, { step: currentStep(task).id, allow: ask, findings: [] }); return null; }
    begin(root, task, run, fresh);
    task.needs = "checks";
    return null;
  }
  return run.checks.map((check) => ({ ...check, ...(run.results[sameCheck(check)] ?? { code: null, refused: true, seconds: 0, output: "" }) }));
}
function begin(root, task, run, checks) {
  task.checkRuns = (task.checkRuns ?? 0) + 1;
  Object.assign(run, { file: `checks-${task.checkRuns}.json`, count: checks.length, at: now(), tree: picture(root, task) });
  startRun(root, fileOf(root, task.id, run.file), checks);
}
/** The run a task waits for. */
export const goingOn = (root, task) => { const run = Object.values(task.runs ?? {}).find(({ file }) => file); return run && { file: fileOf(root, task.id, run.file), count: run.count, run }; };

/** It ran to its end and said no. Without the program itself, such as Xcode on another system, nothing was checked. */
const saidNo = (result) => Number.isInteger(result?.code) && result.code !== 0 && ![126, 127].includes(result.code);
const before = (task, result) => task.usual?.[sameCheck(result)];
/** When the program was there before the task and is not anymore, it is a failure. */
const could = (task, result) => ![126, 127].includes(result.code) || before(task, result)?.code === 0;
const failed = (task, result) => !result.refused && result.code !== 0 && could(task, result);
/** It failed in the same place before this task changed anything. Nobody can tell from the outside if it is for the same reason. */
const usual = (task, result) => saidNo(before(task, result));
/** The person took it as it is. That holds for the whole task, until it passes. */
const sideOf = (when, check) => `${when === "start" ? "start" : "end"} ${sameCheck(check)}`;
const accepted = (task, when, check) => Boolean(task.accepted?.includes(sideOf(when, check)));
const stops = (task, when, result) => failed(task, result) && !accepted(task, when, result) && (when === "start" || !usual(task, result));
const whereOf = ({ dir }) => (dir ? ` in \`${dir}/\`` : "");
const nameOf = (check) => `\`${check.command}\`${whereOf(check)}`;
const endOf = (result) => (result.late ? `did not end in ${LIMIT_WORDS}` : result.stopped ? "was stopped before its end" : `ended with code ${result.code}`);
const tail = (text, most) => { const clean = String(text ?? "").replaceAll("```", "'''"); return `\`\`\`text\n${clean.length > most ? `…${clean.slice(-most)}` : clean || "(no output)"}\n\`\`\``; };
const foundBy = (task, step, when, result, words) => ({ agent: CHECK, step: step.id, ...(when === "start" ? { start: true } : {}), check: sideOf(when, result), folders: [result.dir ? `${result.dir}/` : "/"], text: `Toscanini ran ${nameOf(result)}${words}, and it ${endOf(result)}.${when !== "start" && before(task, result)?.code !== 0 ? " How it ended before this task is not known, so part of it may be older. Solve what belongs to this task, and say what does not." : ""} The end of what it said:\n\n${tail(result.output, 6000)}` });

/** For the report and for who reviews: how each check ended, without all it said. */
function keepRun(task, step, when, results, none = []) {
  (task.checks ??= []).push(...results.map((result) => ({ step: step.id, name: step.name, when, command: result.command, dir: result.dir, code: result.code, seconds: result.seconds, ...(result.late ? { late: true } : {}), ...(result.stopped ? { stopped: true } : {}), ...(result.refused ? { refused: true } : {}), ...(result.before ? { before: true } : {}), ...(failed(task, result) && accepted(task, when, result) ? { accepted: true } : {}), ...(when !== "start" && failed(task, result) && usual(task, result) ? { usual: true } : {}), ...(could(task, result) ? {} : { missing: true }), output: String(result.output ?? "").slice(-3000) })), ...none.map(({ dir, unknown }) => ({ step: step.id, name: step.name, when, dir, none: true, ...(unknown ? { unknown } : {}) })));
  // A yes to a failure ends when the check passes.
  const good = results.filter(({ code }) => code === 0).map((result) => sideOf(when, result));
  if (task.accepted) task.accepted = task.accepted.filter((one) => !good.includes(one));
  // It works now, so if it fails later it is not for what was wrong before the task.
  if (task.usual) for (const result of results) if (result.code === 0) task.usual[sameCheck(result)] = { code: 0, output: "" };
}

/** Before a step: its checks, and, once in a task, how the checks after this step and the next ones end without any change. */
function startsWell(root, task, step) {
  if (passedBy(task, step, task.joined)) return true;
  // Sent back to solve something, by an agent, a check or the person, so it may be broken now. Not when it never began because of its own check.
  const returned = task.history.at(-1)?.back === step.id && !task.findings.some((finding) => finding.start && finding.step === step.id);
  const find = (measure) => () => {
    const own = returned ? { checks: [], none: [] } : checksOf(root, task, step, task.joined, "before"), { checks: later, none: ahead } = measure ? checksAhead(root, task, step) : { checks: [], none: [] };
    const checks = [...own.checks, ...later.filter((check) => !own.checks.some((other) => sameCheck(other) === sameCheck(check)))];
    return { checks, none: own.none, asks: [...own.none, ...ahead], own: own.checks.map(sameCheck), later: later.map(sameCheck), measure, results: passed(root, task, later.filter((check) => !own.checks.some((other) => sameCheck(other) === sameCheck(check)))) };
  };
  let run = task.runs?.start;
  // More files were planned, and somebody else may be in. While nothing changed, what comes after can still be measured. What comes before runs anyway.
  if (run?.again && !run.file) {
    const same = Boolean(run.seen) && run.seen === picture(root, task), next = find(same && run.measure)(), here = next.checks.map(sameCheck);
    run = task.runs.start = { ...next, ...(same ? {} : { checks: [...next.checks, ...run.checks.filter((check) => !here.includes(sameCheck(check)))], later: run.later, measure: run.measure }), began: run.began || run.over, seen: run.seen, results: { ...next.results, ...run.results }, told: run.told };
  }
  if (run?.over) return true;
  if (!run) { const { asks } = find(!task.usual && task.joined.some((id) => findAgent(task, id).edits))(); if (asksHow(root, task, asks)) return false; }
  const results = runChecks(root, task, "start", find(!task.usual && task.joined.some((id) => findAgent(task, id).edits)));
  if (!results) return false;
  run = task.runs.start;
  if (run.again) return startsWell(root, task, step);
  keepRun(task, step, "start", results.filter((result) => !run.told?.includes(sameCheck(result))), run.told ? [] : run.none);
  run.told = results.map(sameCheck);
  if (run.measure) task.usual = Object.fromEntries(results.filter((result) => run.later.includes(sameCheck(result))).map((result) => [sameCheck(result), { code: result.refused ? null : result.code, output: String(result.output ?? "").slice(-3000) }]));
  const broken = results.filter((result) => run.own.includes(sameCheck(result)) && stops(task, "start", result));
  if (broken.length) { wait(task, { step: step.id, check: "start", findings: broken.map((result) => foundBy(task, step, "start", result, ` before ${step.name}`)) }); return false; }
  task.findings = task.findings.filter((finding) => !(finding.start && finding.step === step.id));
  run.over = true;
  return true;
}

/** How many times the last checks run again because files changed meanwhile. */
const REPEATS = 2;
/** After a step: its checks. In the last one, also again the ones that ran with other files, here or after a step that edits code.
    True when the task goes on, false when it waits or is not over, and otherwise what was found. */
function endsWell(root, task, step) {
  const known = (found) => ({ ...found, results: passed(root, task, found.checks) });
  const own = () => (!passedBy(task, step, task.joined) ? known(checksOf(root, task, step, task.joined, "after")) : { checks: [], none: [] });
  const again = () => {
    const fresh = picture(root, task), all = new Map(), last = task.at === task.flow.steps.length - 1;
    // Outside Git nobody can tell, so only the ones from before run again.
    const old = last ? [...(task.checked ?? []).filter(({ at }) => at < task.at), { at: task.at, tree: task.runs.end.tree ?? task.runs.end.seen, checks: task.runs.end.checks }].filter(({ at, tree }) => (tree && fresh ? tree !== fresh : at < task.at)) : [];
    const mine = old.some(({ at }) => at === task.at) ? [] : task.runs.end.checks.map(sameCheck);
    for (const { checks } of old) for (const check of checks) if (!mine.includes(sameCheck(check)) && !accepted(task, "end", check) && isHere(root, check.dir)) all.set(sameCheck(check), check);
    return known({ checks: [...all.values()], none: [] });
  };
  if (!task.runs?.end && asksHow(root, task, own().none)) return false;
  for (const [when, find] of [["end", own], ["last", again]]) {
    let results = runChecks(root, task, when, find), run = task.runs[when];
    if (results && when === "last") delete task.moving;
    // After the last one nothing looks again, so a pass counts only for the files that are there now. A command that writes in the project
    // itself changes them each time, so it has a limit.
    while (results && when === "last" && run.tree && run.tree !== picture(root, task) && !results.some((result) => stops(task, when, result))) {
      if (run.repeats === REPEATS) { task.moving = true; break; }
      const repeats = (run.repeats ?? 0) + 1;
      delete task.runs.last;
      results = runChecks(root, task, when, () => ({ ...again(), repeats }));
      run = task.runs.last;
    }
    if (!results) return false;
    if (!run.kept) {
      keepRun(task, step, when, results, run.none); run.kept = true;
      // The files it was about are the ones from when it started.
      if (when === "end" && task.joined.some((id) => findAgent(task, id).edits)) task.checked = [...(task.checked ?? []).filter(({ at }) => at < task.at), { at: task.at, tree: run.tree ?? run.seen, checks: run.checks }];
    }
    const found = results.filter((result) => stops(task, when, result));
    if (found.length) return found;
  }
  return true;
}

function pass(root, task, step) {
  task.history.push({ step: step.id, name: step.name, at: now(), results: task.joined.map((id) => ({ agent: id, ...task.results[id] })), in: task.in, out: task.out, tree: task.tree, changed: task.changed, inner: task.inner });
  leave(task);
  task.findings = task.findings.filter((finding) => finding.step !== step.id);
  task.at += 1;
  task.joined = null;
}

/** Somebody said that a subject does change, or called an agent, while the step goes on. Who waited for that joins now, and nobody who works leaves. */
function joinsLate(root, task, step) {
  delete task.turned;
  const known = facts(root, task), late = joinsNow(task, step, known).filter((agent) => !task.joined.includes(agent.id) && !agent.edits && (subjectOf(agent) || callOf(agent, known)));
  if (!late.length) return;
  const ids = late.map((agent) => agent.id), own = shares(step, known);
  for (const id of ids) { delete task.results[id]; if (own[id]) task.folders[id] = own[id]; }
  task.joined = step.agents.map((agent) => agent.id).filter((id) => task.joined.includes(id) || ids.includes(id));
  task.out = task.out.filter(({ agent }) => !ids.includes(agent));
  task.in = [...(task.in ?? []), ...late.map((agent) => ({ agent: agent.id, why: whyIn(step, agent, known) }))];
  // What must be right before they start.
  if (task.runs?.start) task.runs.start.again = true;
}

/** Goes as far as it can without an agent or a person, and leaves the task saying what it needs. */
function advance(root, task) {
  task.needs = null;
  while (task.status === "open") {
    const step = currentStep(task);
    if (!step) return finish(root, task);
    // To know at its end what changed. After an answer this is a new look, so what the person did meanwhile does not count.
    if (!("entry" in task) && !("tree" in task) && step.agents.some((agent) => !agent.edits)) {
      task.entry = picture(root, task);
      task.inner = innerCode(root, task.entry);
    }
    if (task.rejoin) {
      delete task.rejoin;
      task.joined = null;
      if (task.runs?.start) task.runs.start.again = true;
    }
    if (!task.joined) {
      if (mustAnswer(task).length) { task.needs = "subjects"; return; }
      const facts_ = facts(root, task);
      if (!facts_.files && needsFiles(root, task, step)) { task.needs = "files"; return; }
      const joined = joinsNow(task, step, facts_);
      task.joined = joined.map((agent) => agent.id);
      forgetChecks(task, joined);
      task.folders = shares(step, facts_);
      task.shares = Object.keys(task.folders).length > 1 ? task.folders : null;
      task.out = step.agents.filter((agent) => !joined.includes(agent)).map((agent) => ({ agent: agent.id, why: whyNot(task, step, agent, facts_) }));
      task.in = joined.map((agent) => ({ agent: agent.id, why: whyIn(step, agent, facts_) }));
      delete task.turned;
      for (const id of task.joined) delete task.results[id];
    }
    if (task.turned) joinsLate(root, task, step);
    if (!startsWell(root, task, step)) return;
    if (pending(task).length) return;
    // What they looked at, kept before the person is asked, who may change files while deciding.
    if (!("tree" in task) && (task.joined.length || step.approval || task.entry)) {
      task.tree = picture(root, task);
      if ("entry" in task && !task.joined.some((id) => findAgent(task, id).edits)) {
        const others = fromOthers(root, task);
        task.changed = codeChanged(root, task.entry, task.tree)?.filter((path) => !others.has(path)) ?? null;
        task.inner = [...new Set([...(task.inner ?? []), ...innerCode(root, task.tree)])];
      } else delete task.inner;
      if (task.changed?.length) task.notices = [...(task.notices ?? []), shellNote(step.name, task.changed)];
    }
    const rejected = task.joined.map((id) => findAgent(task, id)).filter((agent) => task.results[agent.id].verdict === "reject" && !task.results[agent.id].accepted);
    const blocking = rejected.filter((agent) => agent.onReject !== "warn" && !task.results[agent.id].below);
    if (!blocking.length) {
      const checked = endsWell(root, task, step);
      if (!checked) return;
      if (checked !== true) {
        const to = fixer(task), findings = checked.map((result) => foundBy(task, step, "end", result, ` after ${step.name}`));
        const tired = enough(task, step);
        // Nobody can fix a command that never ends, or one with no step that edits code before it.
        if (to < 0 || checked.some((result) => result.late || result.stopped) || tired) { wait(task, { step: step.id, check: "end", findings, tired }); return; }
        task.returns = (task.returns ?? 0) + 1;
        goBack(task, to, findings);
        continue;
      }
      // Where nobody joined there is nothing to approve. A step with no agents at all is a stop made only for the person.
      if (step.approval && !task.approved?.[step.id] && !passedBy(task, step, task.joined)) {
        wait(task, { step: step.id, approval: true, findings: [] });
        return;
      }
      if (step.agents.some((agent) => agent.edits)) task.built = task.git ? changed(root, task) : null;
      pass(root, task, step);
      continue;
    }
    const targets = blocking.map((agent) => stepNamed(task, agent.onReject));
    const findings = blocking.map((agent) => ({ agent: agent.id, step: step.id, text: task.results[agent.id].text, folders: task.folders?.[agent.id], ...(task.results[agent.id].main ? { main: true } : {}) }));
    const tired = enough(task, step);
    // A question is for the person, and another round would not answer it.
    if (targets.some((at) => at < 0 || at >= task.at) || tired || blocking.some((agent) => task.results[agent.id].asks)) {
      wait(task, { step: step.id, findings, tired });
      return;
    }
    task.returns = (task.returns ?? 0) + 1;
    goBack(task, Math.min(...targets), findings);
  }
}

/** Whether the task went back by itself as often as it may: in all, when its flow says how often, or else from this step. */
function enough(task, step) {
  if (task.flow.rounds !== undefined) return (task.returns ?? 0) >= task.flow.rounds;
  task.rounds[step.id] = (task.rounds[step.id] ?? 0) + 1;
  return task.rounds[step.id] >= ROUNDS;
}

function wait(task, question) {
  Object.assign(task, { status: "waiting", question: { ...question, at: now() }, heard: null });
}

/** What a check found, for who looks at the task later. An agent has it in its own verdict. */
const checksFound = (findings) => { const found = findings.filter(({ agent }) => agent === CHECK); return found.length ? { checked: true, found: found.map(({ text }) => text) } : {}; };

function goBack(task, to, findings) {
  const from = currentStep(task), first = task.runs?.start;
  // The person may solve now what failed before anyone started, so it is measured again.
  if (first?.measure && !first.over && !first.began) delete task.usual;
  task.history.push({ step: from.id, name: from.name, at: now(), back: task.flow.steps[to].id, ...checksFound(findings), results: task.joined.filter((id) => task.results[id]).map((id) => ({ agent: id, ...task.results[id] })), in: task.in, out: task.out, tree: task.tree, changed: task.changed, inner: task.inner });
  leave(task);
  // What another step found stays until that step passes.
  task.findings = [...task.findings.filter((finding) => finding.step !== from.id), ...findings.map((finding) => ({ ...finding, to: task.flow.steps[to].id }))];
  for (const step of task.flow.steps.slice(to)) delete task.approved?.[step.id];
  for (const step of task.flow.steps.slice(to)) for (const agent of step.agents) delete task.results[agent.id];
  forgetChecks(task, task.flow.steps.slice(to, task.at + 1).flatMap((step) => step.agents));
  task.at = to;
  task.joined = null;
}

function finish(root, task) {
  task.status = "finished";
  task.finished = now();
  const files = task.git ? changed(root, task) : null, notes = [];
  if (files && task.built) {
    const after = [...new Set([...Object.keys(files), ...Object.keys(task.built)])].filter((path) => files[path] !== task.built[path]);
    if (after.length) notes.push(`Changed after the last step that edits code, so the agents may not have seen it: ${after.slice(0, 8).join(", ")}${after.length > 8 ? ` and ${after.length - 8} more` : ""}.`);
  }
  // Without Git the files are not known, and what somebody answered or asked for still is.
  if (!files || Object.keys(files).length) {
    const real = factsOf(task, files ? Object.keys(files) : task.planned?.flatMap((file) => planned(root, file)) ?? null);
    for (const [at, step] of task.flow.steps.entries()) {
      const last = task.history.findLast((entry) => entry.step === step.id);
      // Who would join only because nobody else could is not who the files are for.
      const missed = joinsNow(task, step, real).filter((agent) => (fits(agent, real) || callOf(agent, real)) && last?.out.some((entry) => entry.agent === agent.id) && ((files && at <= buildAt(task.flow)) || (task.subjects && subjectOf(agent)) || callOf(agent, real)));
      for (const agent of missed) notes.push(`${agent.name} stayed out of ${step.name}, but ${(task.subjects && subjectOf(agent)) || callOf(agent, real) ? `later it was for it: ${whyIn(step, agent, real)}` : "the files that changed are ones it is for"}.`);
    }
  }
  // What was accepted before a step is not here: the step may have solved it.
  const taken = [...new Set((task.checks ?? []).filter((check) => check.when !== "start" && accepted(task, check.when, check)).map(nameOf))];
  if (taken.length) notes.push(`The person accepted that ${taken.join(" and ")} fail${taken.length > 1 ? "" : "s"}.`);
  notes.push(...unchecked(task));
  if (task.moving) notes.push("Files changed each time the last checks ran, so nobody knows if those checks pass with the files as they are now. The commands may write in the project themselves.");
  if (!task.git) notes.push("This project is not in Git, so Toscanini could not see which files changed.");
  task.notes = notes;
  write(fileOf(root, task.id, "report.md"), report(task));
  log(root, task, "toscanini", "completed", `Finished: ${task.title}`);
}

// ---- commands

/** The flow of a type of work, with the `slot` that its agents are known by when it is not the main one. The types are the ones of the main flow,
    so another flow gets the name of this one, and leaves out nobody for a type it does not have. */
function flowFor({ flow, others = [] }, type) {
  const other = others.find(({ types }) => types.includes(type)), named = flow.types.find(({ id }) => id === type);
  if (!other) return { flow };
  if (other.flow.types.some(({ id }) => id === type)) return { slot: other.types[0], flow: { ...other.flow, types: other.flow.types.map((item) => (item.id === type ? named : item)) } };
  const anyType = (agent) => { const { skips, ...when } = agent.when, left = skips?.filter((id) => id !== type) ?? []; return { ...agent, when: left.length ? { ...when, skips: left } : when }; };
  return { slot: other.types[0], flow: { ...mapAgents(other.flow, anyType), types: [...other.flow.types, named] } };
}

export function start(root, { title, type, session, tool, lessons = {} }) {
  const saved = readFlow(root), types = typesOf(saved), off = saved.flow.types.find((item) => item.id === type && !types.includes(item));
  if (!title?.trim()) throw new Error('Give the task a short title: toscanini task start "<title>" --type <type>');
  // Without this it would look like a flow without types, and a type that is off would run the main flow.
  if (saved.flow.types.length && !types.length) throw new Error(`No type of work is on in this project: its main flow, "${saved.flow.name}", does not have the ones that were chosen. It has: ${saved.flow.types.map((item) => item.name).join(", ")}. Do not start a task or choose for the person. Ask them to open Projects in Toscanini Studio and choose a flow for each type of work they want here, with "Different flow for a type". Then start the task again. If it says this again, the choice is not in the files of this project yet. Ask them to open 'toscanini studio' on a computer where it shows the choice, run 'toscanini update' in this project there, in a terminal, and do what it says. If that is another computer, they also commit and push there, and pull here.`);
  if (off) throw new Error(`"${off.name}" is not used in this project. Ask the person which one to use: ${types.map((item) => `${item.id} (${item.name})`).join(", ")}`);
  if (types.length && !types.some((item) => item.id === type)) throw new Error(`Say the type of work with --type: ${types.map((item) => item.id).join(", ")}`);
  const { flow, slot } = flowFor(saved, type);
  if (!flow.steps.some((step) => step.agents.length)) throw new Error("This flow has no agents yet. Add some in Toscanini Studio.");
  const known = readSession(root, session), current = known.task && readTask(root, known.task);
  if (current && ["open", "waiting"].includes(current.status)) throw new Error(`"${current.title}" is still open in this session. Finish it, or close it with 'toscanini task cancel "<reason>"' if the person asks.`);
  const inGit = git(root, ["rev-parse", "--is-inside-work-tree"]) !== null;
  const base = inGit ? git(root, ["rev-parse", "--verify", "HEAD"])?.trim() ?? null : null;
  const stamp = now().replace(/[-:]/g, "").slice(0, 15).replace("T", "-");
  let id = `${stamp}-${slugify(title, "task").slice(0, 32).replace(/-+$/, "")}`;
  while (existsSync(runtime(root, `tasks/${id}`))) id += "x";
  const task = {
    schemaVersion: 1, id, title: title.trim(), type: types.length ? type : null, status: "open", started: now(), session: session ?? null, tool: known.tool ?? tool ?? null, lessons,
    flowDigest: flowDigest(saved), flow, ...(slot ? { slot } : {}), areas: saved.areas, ...(saved.tests ? { tests: saved.tests } : {}), git: inGit, base, before: (inGit && dirty(root, base)) || {},
    planned: null, at: 0, joined: null, out: [], results: {}, rounds: {}, findings: [], answers: [], history: [], running: {}, notes: [], stops: 0, subjects: {}, calls: [],
  };
  keepAgents(root, task);
  advance(root, task);
  save(root, task);
  if (session) saveSession(root, session, { ...known, task: id, skip: null });
  log(root, task, "toscanini", "active", `Started: ${task.title}`);
  return task;
}

export function planFiles(root, task, files, cwd = root) {
  // The step would start again, and forget who ends while the person decides.
  if (task.status === "waiting" && task.question.leave) throw new Error(waits(task));
  if (!files.length || files.some((file) => !file.trim())) throw new Error("Name the files or folders you expect to change");
  task.planned = [...new Set([...(task.planned ?? []), ...files.flatMap((file) => typed(root, file, cwd))])];
  // Somebody left out for the files may join now, if the step has not moved on.
  if (task.joined && task.at <= buildAt(task.flow) && !Object.keys(task.running).length && !task.joined.some((id) => task.results[id])) {
    task.rejoin = true;
  }
  return move(root, task);
}

/** Which question is open, for a command that has to wait for its answer. */
const waits = (task) => { const { leave: gone, approval, allow } = task.question; return `The task is waiting for the person${gone ? ` to say if it goes on without ${findAgent(task, gone).name}` : approval ? ` to approve ${currentStep(task).name}` : allow ? " to say if Toscanini may run a command" : ""}. Record what they decided first.`; };
const notNow = (task, id) => `${id || "Nobody"} is not expected now. ${pending(task).length ? `Waiting for: ${pending(task).map((other) => (task.slot ? calledIn(task, other) : other)).join(", ")}` : `Run 'toscanini task next${task.session ? ` --session ${task.session}` : ""}' first, and do what it says.`}`;
/** What the main agent says about the task itself. While the person decides, their answer comes first. */
function tell(root, task, work) {
  if (task.status === "waiting" && task.question.leave) throw new Error(waits(task));
  if (task.status === "waiting") throw new Error("The task is waiting for the person. Record what they decided first: with --again this step runs again, and then say this.");
  const said = work();
  return { going: move(root, task), said };
}
export const says = (root, task, name, answer, why) => tell(root, task, () => answerSubject(task, name, answer, why, now()));
export const call = (root, task, name, why) => tell(root, task, () => callAgent(task, name, why));

export function move(root, task, notices = []) {
  task.asking = null;
  task.notices = notices;
  if (task.status === "open") advance(root, task);
  save(root, task);
  return task;
}

/** The coding agent reports by itself when its subagents run, so nobody has to be believed. */
export const watched = (root, task) => Boolean(sighting(root, task.session).seen);

/** The main agent needs a word from the person in the middle of a step, so it may end its turn. */
export function ask(root, task, question) {
  if (!question?.trim()) throw new Error("Write the question for the person");
  task.asking = question.trim();
  save(root, task);
}

/** The id in the name of an agent of any flow of the project. */
const plainName = (name) => idFrom(name.toLowerCase()).replace(/^[a-z0-9][a-z0-9-]*?--/, "");
/** The id of a run can only be checked against what this task knows. It says who the main agent started, and does not prove it. */
function checkRun(task, id, run, own) {
  const where = "--run needs the id that your coding agent shows for the run of this subagent, such as the agentId in Claude Code or the thread in Codex";
  if (!/^[\w.:@/+=-]{1,200}$/.test(run)) throw new Error(`${where}.`);
  if (agentsIn(task.flow).some((agent) => [agent.id, agent.name.toLowerCase()].includes(plainName(run))) || [task.session, ...own].includes(run)) throw new Error(`"${run}" is not the id of a run. ${where}.`);
  const other = [...task.history.flatMap((entry) => entry.results), ...Object.entries(task.results).map(([agent, result]) => ({ agent, ...result }))].find((result) => result.run === run && result.agent !== id);
  if (other) throw new Error(`The run ${run} is already the one of ${findAgent(task, other.agent).name}. One run cannot stand for two agents: start ${findAgent(task, id).name} as its own subagent.`);
}

/** The main agent says how an agent ended. It counts only where no hook could see it, or for the work that the person let the main agent do. `own` are the ids of the conversation. */
export function declare(root, task, id, verdict, text, { run, own = [] }) {
  if (!["approve", "reject"].includes(verdict)) throw new Error("The verdict is approve or reject");
  if (!text?.trim()) throw new Error("Add the agent's final message");
  const waiting = task.status === "waiting";
  if (waiting && !task.question.leave) throw new Error(waits(task));
  if (!pending(task).includes(id)) throw new Error(notNow(task, id));
  const flag = task.session ? ` --session ${task.session}` : "", ask = `toscanini task without ${id} "<why>"${flag}`, main = run === undefined && Boolean(leftOut(task, id)?.edits);
  if (!main && leftOut(task, id)?.edits && watched(root, task)) throw new Error(`You do the work of ${findAgent(task, id).name} yourself, ${decided(task, id, "you say")}, so record it without --run. If ${calledIn(task, id)} ran after all, Toscanini reads its verdict by itself when it finishes.`);
  if (!main && waiting && watched(root, task)) throw new Error(`${waits(task)} Toscanini reads the verdict of ${calledIn(task, id)} by itself when that subagent finishes.`);
  if (!main && watched(root, task)) throw new Error(`Toscanini reads the verdict of ${calledIn(task, id)} by itself when that subagent finishes, and it has not seen one that counts here. If it did not run yet, start it. If it ended, ${again(root, task)} If it cannot run, or that does not help, ask the person: ${ask}. In Codex the hooks may need to be trusted again, with /hooks.`);
  if (!main && run === undefined) throw new Error(`Say which run of ${calledIn(task, id)} this is, with --run <id>. Start it as a subagent: your coding agent shows an id for it, such as the agentId in Claude Code or the thread in Codex. ${waiting ? waits(task) : `If it cannot run, ask the person: ${ask}`}`);
  if (!main) checkRun(task, id, run, own);
  // As the hooks do, it is asked once more. An agent can have started before it was the one to ask, and then nobody may say that it did not answer.
  const missing = (task.status === "open" || task.question?.leave) && askedOf(task, id).kind === "check" ? owed(task, id, text) : [];
  if (missing.length && !task.reminded?.includes(id)) {
    task.reminded = [...(task.reminded ?? []), id];
    write(fileOf(root, task.id, `briefs/${id}.md`), brief(root, task, findAgent(task, id)));
    save(root, task);
    throw new Error(`Nothing was recorded. ${findAgent(task, id).name} also has to answer this, just before the verdict:\n\n${missing.join("\n")}\n\nIts brief has the question now. Continue it, tell it to read ${relative(task.id, `briefs/${id}.md`)} again, and record its whole new message. If it still does not answer, record what it said, and it counts as not sure.`);
  }
  if (!record(root, task, id, { verdict, text, witnessed: false, run, main })) throw new Error(waits(task));
}

/** An agent cannot run, or ran and was not seen. Only the person lets the task go on without it, so it waits for them. */
export function leaveOut(root, task, id, why) {
  if (task.status === "waiting") throw new Error(waits(task));
  if (task.needs) throw new Error(`Run 'toscanini task next${task.session ? ` --session ${task.session}` : ""}' first, and do what it says.`);
  if (!pending(task).includes(id)) throw new Error(notNow(task, id));
  if (leftOut(task, id)) throw new Error(`You already do the work of ${findAgent(task, id).name} yourself, ${decided(task, id, "you say")}.`);
  if (!clause(clean(why))) throw new Error(`Say why ${id} cannot run: toscanini task without ${id} "<why>"`);
  wait(task, { step: currentStep(task).id, leave: id, why: clean(why), findings: [] });
  return move(root, task);
}

/** Adds what an agent used to the verdict it gave. Between the verdict and the end of the agent the task may already be in the next step. */
export function addTokens(task, id, key, total) {
  const verdict = task.results[id] ?? task.history.at(-1)?.results.find(({ agent }) => agent === id), before = task.spent?.[key] ?? 0;
  if (!verdict || !(total > before)) return;
  // An agent that is continued goes on in the same transcript, so only what is new counts.
  verdict.tokens = (verdict.tokens ?? 0) + total - before;
  task.spent = { ...task.spent, [key]: total };
}

/** Keeps a verdict. `witnessed` means the coding agent itself reported that the subagent ran and what it said. */
export function record(root, task, id, { verdict, text, witnessed, run, main }) {
  // While the person decides about one agent, the others of the step go on.
  const asked = task.status === "waiting" && task.question.leave;
  if ((task.status !== "open" && !asked) || !pending(task).includes(id)) return false;
  if (asked === id) {
    // It did run, so there is nothing left to ask. What the person already wrote can say more than yes or no.
    if (task.heard) task.answers.push({ step: currentStep(task).id, without: id, why: task.question.why, words: "", wordsHere: [task.heard].flat().join("\n"), go: "ran", heard: true, approval: false, asked: task.question.at, at: now() });
    Object.assign(task, { status: "open", question: null, heard: null });
  }
  awaitNoMore(task, id);
  task.results[id] = { verdict, text: text.trim().slice(0, 20_000), witnessed, at: now(), ...(run ? { run } : {}), ...(main ? { main } : {}) };
  Object.assign(task.results[id], levelOf(task.flow, findAgent(task, id), verdict, text));
  hearAnswers(task, findAgent(task, id), text, now());
  // Who stays out because of a "no" now stays out for the reason of who checked it too.
  if (task.subjects && task.out) { const known = facts(root, task), step = currentStep(task); task.out = task.out.map((item) => { const other = findAgent(task, item.agent); return subjectOf(other) && !callOf(other, known) && !fits(other, known) ? { ...item, why: whyNot(task, step, other, known) } : item; }); }
  task.stops = 0;
  log(root, task, main ? "main-agent" : id, verdict === "approve" ? "completed" : "blocked", `${verdict === "approve" ? "Approved" : "Rejected"}: ${text}`);
  save(root, task);
  return true;
}

/** Nobody waits for the runs of this agent anymore, also one that never told its end. */
function awaitNoMore(task, id) {
  for (const [key, { agent }] of Object.entries(task.running)) if (agent === id) delete task.running[key];
}

function goWithout(task, step, id, why) {
  const { edits } = findAgent(task, id);
  task.left = [...(task.left ?? []), { agent: id, step: step.id, why, at: now(), edits: Boolean(edits) }];
  // The work of one that writes code is still to be done, by the main agent.
  if (edits) return;
  task.joined = task.joined.filter((other) => other !== id);
  task.in = task.in?.filter(({ agent }) => agent !== id);
  task.out = [...task.out, { agent: id, why: leftWhy(task, id) }];
}

/** Of the messages heard, the last one with the words the main agent quoted, whole. All of them when none has these words. */
function theirAnswer(heard, quoted) {
  const messages = [heard].flat(), pattern = quoted.trim().split(/\s+/).map((word) => word.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")).join("\\s+");
  const has = new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, "iu");
  return messages.findLast((message) => has.test(message)) ?? messages.join("\n");
}

export function answer(root, task, words, { go }) {
  const asked = task.question?.allow, { leave: gone, why } = task.question ?? {};
  if (task.status === "waiting" && gone && !["on", "again"].includes(go)) throw new Error(`The person only says if the task goes on without ${findAgent(task, gone).name}: --go-on, or --again when it has to run`);
  if (task.status === "waiting" && (asked ? ["again", currentStep(task).id].includes(go) : go === "without")) throw new Error(asked ? "The person only says if Toscanini may run these commands: --go-on or --without" : "--without is only for commands that Toscanini asked to run");
  const last = task.answers.at(-1), over = last?.go === "ran" && last.step === currentStep(task)?.id;
  if (task.status !== "waiting") throw new Error(over ? `${findAgent(task, last.without).name} ran after all, so nothing is left to decide. What the person wrote is kept. Run 'toscanini task next'.` : "This task is not waiting for the person");
  if (!words?.trim()) throw new Error("Write what the person decided, in their words");
  if (watched(root, task) && !task.heard) throw new Error("The person has not answered yet. Ask them, end your turn, and record this only after they reply. If they did, ask them to answer in plain text, without pasted tags, in this conversation.");
  const step = currentStep(task), { findings, approval } = task.question;
  // Their own message is kept as it came. What the main agent understood from it is only used when no message was seen.
  // First, because it can fail, and then nothing was answered.
  if (asked && go === "on") allow(root, asked);
  const { check, at: since } = task.question;
  const said = task.heard ? theirAnswer(task.heard, words) : words.trim();
  task.answers.push({ step: step.id, ...(asked ? { allow: asked.map(nameOf) } : {}), ...(gone ? { without: gone, why, words: "", wordsHere: said } : { words: said }), go, heard: Boolean(task.heard), approval: Boolean(approval), asked: since, at: now() });
  if (gone) {
    Object.assign(task, { status: "open", question: null });
    awaitNoMore(task, gone);
    // After a no nothing else changes: the others of the step keep what they said.
    if (go === "on") goWithout(task, step, gone, why);
    return move(root, task);
  }
  if (approval && go === "on") task.approved = { ...task.approved, [step.id]: true };
  // In the last step, files that changed while the person looked are checked too.
  if (approval && go === "on") delete task.runs?.last;
  // Asked before the agents started, so the step is looked at from now on.
  if (!("tree" in task) && (asked || check === "start")) { delete task.entry; delete task.inner; }
  // Asked by an earlier version, which kept no files. Now it is too late: the person may have changed some.
  else if (!("tree" in task)) task.tree = null;
  task.status = "open";
  task.question = null;
  if (!asked) task.rounds[step.id] = 0;
  if (!asked && !approval) task.returns = 0;
  if (go === "without") task.refused = [...new Set([...(task.refused ?? []), ...asked.map(sameCheck)])];
  else if (go === "on") {
    for (const { agent } of findings) if (agent !== CHECK) task.results[agent].accepted = true;
    if (check) task.accepted = [...new Set([...(task.accepted ?? []), ...findings.map((finding) => finding.check)])];
  }
  else {
    const at = go === "again" ? task.at : task.flow.steps.findIndex((item) => item.id === go);
    if (at < 0 || at > task.at) { throw new Error(`Go back to one of: ${task.flow.steps.slice(0, task.at + 1).map((item) => item.id).join(", ")}`); }
    goBack(task, at, findings);
  }
  return move(root, task);
}

/** The messages the person really sent while the task waited for them. An earlier version kept them as one text. */
export function hear(root, task, messages) {
  const said = messages.map((words) => words.trim().slice(0, 4000)).filter(Boolean);
  if (task.status !== "waiting" || !said.length) return;
  task.heard = [task.heard ?? [], said].flat();
  save(root, task);
}

/** What somebody writes about an agent that cannot run is saved in `wordsHere` and `reasonHere`, and `words` and `reason` stay empty. 0.11.0 and
    before may read the same record, and send what is in those two. */
export const stoppedFor = (task) => task.reasonHere ?? task.reason;
export function cancel(root, task, reason) {
  if (!reason?.trim()) throw new Error("Say why the person wants to stop this task");
  const going = goingOn(root, task);
  if (going) stopRun(going.file);
  Object.assign(task, { status: "cancelled", ...(task.question?.leave ? { reason: "", reasonHere: reason.trim() } : { reason: reason.trim() }), finished: now() });
  save(root, task);
  log(root, task, "toscanini", "completed", `Cancelled: ${reason}`);
}

/** Where the person sees what became of a task, open or over: `what` is a pull request (`pr`) or the conversation. Returns what to say, and
    whether the link is new. */
export function link(root, task, text, { what = "pr", remove = false } = {}) {
  const address = linkAddress(text), title = task.title || task.id, links = goodLinks(task.links), known = links.find((one) => sameAddress(one.address, address));
  // History takes the time of the file as the last news of the task, and a link is none. A little more than a second later says that the file
  // changed, and never the same, also when a backup of the folder came back in between.
  const keep = (list) => { const file = fileOf(root, task.id, "task.json"), at = statSync(file).mtimeMs / 1000 + 1 + Math.random(); task.links = list; save(root, task); utimesSync(file, at, at); };
  if (remove) {
    if (!known) throw new Error(`"${title}" has no link to ${address}`);
    keep(links.filter((one) => one !== known));
    return { said: `Taken out of "${title}".` };
  }
  if (known?.what === what) return { said: `Already linked to "${title}".` };
  if (!known && links.length === MOST_LINKS) throw new Error(`This task has ${MOST_LINKS} links already. Take one out with --remove`);
  keep(known ? links.map((one) => (one === known ? { what, address } : one)) : [...links, { what, address }]);
  return { isNew: true, said: `Linked to "${title}": ${linkName({ what, address })}. The person opens it in Studio, in History.` };
}

export function skip(root, session, reason) {
  if (!reason?.trim()) throw new Error("Write the person's reason to work without the flow");
  if (!session) throw new Error("Say which session this is, with --session");
  saveSession(root, session, { ...readSession(root, session), task: null, skip: { reason: reason.trim(), at: now() } });
  appendFileSync(runtime(root, "events.jsonl"), `${JSON.stringify({ timestamp: now(), runId: safe(session), agent: "toscanini", role: "toscanini", event: "progress", state: "waiting", summary: `Without the flow: ${reason}`.slice(0, 240) })}\n`);
}

// ---- words for the coding agent and the person

/** For who checks a task that came back: who found what since they last looked, and what changed in the files. */
function cameBack(root, task, agent, told) {
  const step = currentStep(task), name = (id) => task.flow.steps.find((item) => item.id === id)?.name;
  const own = task.history.findLastIndex((entry) => entry.results.some((result) => result.agent === agent.id));
  const others = task.history.findLastIndex((entry) => entry.step === step.id && entry.results.length);
  const from = [own, others, task.history.findIndex((entry) => entry.back)].find((at) => at >= 0);
  const since = from === undefined ? [] : task.history.slice(from), back = since.filter((entry) => entry.back);
  if (!back.length) return "";
  const found = since.flatMap((entry) => [...entry.results.filter((result) => result.verdict === "reject"), ...(entry.found ?? []).map((text) => ({ agent: CHECK, text }))].map((result) => ({ ...result, name: entry.name })));
  const mine = own >= 0 ? task.history[own].results.find((result) => result.agent === agent.id) : null;
  const more = found.filter((item) => !(item.below && item.agent === agent.id) && !told.some((finding) => finding.agent === item.agent && finding.text === item.text));
  const how = (item) => (item.accepted ? ", accepted by the person" : item.below ? ", left for the report" : findAgent(task, item.agent).onReject === "warn" ? ", as a warning" : "");
  const old = since[0].tree, tree = old && picture(root, task), arrived = fromOthers(root, task);
  const [top, prefix] = tree ? repository(root) : [], files = differ(root, old, tree)?.filter((path) => !path.startsWith(prefix) || !arrived.has(path.slice(prefix.length))) ?? null, inner = tree ? repositories(top, tree) : [];
  return [
    `## The task came back`,
    `${own >= 0 ? "You looked at this task before." : others >= 0 ? "This step looked at this task before, without you." : "You look at this task for the first time, but it already came back."} Since then it went back to ${[...new Set(back.map((entry) => name(entry.back)))].join(" and ")}. ${told.length ? "Answer first what is above. " : ""}Check that what was found is solved, and look at what changed with the same care as the first time: a fix can bring a new problem.`,
    ...more.map((item) => `### From ${voice(task, item)}, in ${item.name}${how(item)}\n\n${item.text}`),
    leftBefore(task.flow, agent, mine),
    found.length ? "" : "No agent rejected it. The person sent it back: read what they decided.",
    files === null ? "### What changed since then is not known\n\nToscanini could not compare the files. Look again at everything this task changed."
      : `### What changed since then\n\n${files.length ? `\`git diff --no-renames --no-ext-diff --no-relative ${old.slice(0, 12)} ${tree.slice(0, 12)}\` shows it, with new and deleted files${arrived.size ? ". It also shows what came from the main branch, which is not in this list" : ""}${prefix ? ". The paths are from the top of the Git repository" : ""}:\n\n${files.slice(0, 200).map((file) => `- ${file}`).join("\n")}${files.length > 200 ? `\n\nAnd ${files.length - 200} more.` : ""}` : inner.length ? "No file that Toscanini can compare." : "No file."}${inner.length ? `\n\nChanges inside ${inner.map((path) => `\`${path}\``).join(", ")} may be missing here: each is a repository of its own.` : ""}`,
  ].filter(Boolean).join("\n\n");
}

function brief(root, task, agent) {
  const step = currentStep(task), type = task.flow.types.find((item) => item.id === task.type)?.name;
  const files = task.git ? Object.keys(changed(root, task)) : [];
  const passed = task.history.filter((entry) => !entry.back).flatMap((entry) => entry.results.map((result) => ({ ...result, step: entry.step, name: entry.name })));
  // Reviewers do not read each other's opinions, so each one looks with its own eyes. What was planned they do need.
  // A rejection that did not send the task back is for the report, and nobody agreed on it.
  const early = passed.filter((result, at) => !result.below && task.flow.steps.findIndex((item) => item.id === result.step) < buildAt(task.flow) && passed.findLastIndex((other) => other.agent === result.agent) === at);
  // After Build, only the step a finding was sent to must answer it. For the others it is something to check, in the part about the task that came back.
  const upToBuild = task.at <= buildAt(task.flow), later = (finding) => task.flow.steps.findIndex((item) => item.id === finding.step) > task.at;
  const findings = task.findings.filter((finding) => agent.edits || (upToBuild && finding.agent === agent.id) || (later(finding) && (upToBuild || finding.to === step.id)));
  // With one agent for each folder, what was found by who checks the folders of others is first for them, though it can also
  // be about these folders. One found by who checks none of the folders here is for all.
  const owners = (finding) => Object.keys(task.shares ?? {}).filter((id) => finding.folders?.some((dir) => task.shares[id].includes(dir)));
  const theirs = findings.filter((finding) => agent.edits && owners(finding).length && !owners(finding).includes(agent.id)), fix = findings.filter((finding) => !theirs.includes(finding));
  const lessons = task.lessons?.[agent.id] ?? [], own = lessons.filter((lesson) => !lesson.everywhere), general = lessons.filter((lesson) => lesson.everywhere);
  const ours = (id) => task.shares[id].map((dir) => `\`${dir}\``).join(", ");
  // The folders of who the person left out are of nobody. Of one that writes code, the main agent does the work.
  const besides = Object.keys(task.shares ?? {}).filter((id) => id !== agent.id), gone = besides.filter((id) => leftOut(task, id) && !leftOut(task, id).edits), beside = besides.filter((id) => !gone.includes(id));
  const lines = (items) => items.map((lesson) => `- ${lesson.text}`).join("\n");
  // Not every coding agent starts the one that was asked for, so the brief can turn any helper into it.
  // A task taken from the other tool can have agents that the flow lost, and then only the file of that tool is there.
  const written = agentFiles(task, agent.id);
  if (task.tool === "codex") written.reverse();
  const file = written.find((path) => existsSync(join(root, path))) ?? written[0], copy = written.map((path) => ownFile(task, path)).find((path) => existsSync(inside(root, path)));
  const why = task.in?.find((item) => item.agent === agent.id)?.why;
  return [
    `# Brief for ${agent.name}`,
    `Task: ${task.title}${type ? `\nType of work: ${type}` : ""}\nStep: ${step.name}\n\nIf your instructions do not already say that you are ${agent.name} in the ${step.name} step of the "${task.flow.name}" flow, read \`${file}\` completely first and follow it as your own.${copy ? ` If that file is not there or is of another flow, the project changed its flow after this task started: read \`${copy}\` completely and follow only that in its place.` : ""}`,
    task.shares?.[agent.id] ? `## Your folders\n\nDo only the part of the task in ${ours(agent.id)}.${beside.length ? ` The other folders are for other agents of this step:\n\n${beside.map((id) => `- ${ours(id)}: ${findAgent(task, id).name}`).join("\n")}` : ""}${gone.map((id) => `\n\nNobody checks ${ours(id)}: ${findAgent(task, id).name} is out of this task, ${decided(task, id)}.`).join("")}\n\nA folder inside another one counts apart. What is in none of these folders is for all of you: look at what the others did there and keep it.` : "",
    general.length ? `## What you have learned\n\n${lines(general)}` : "",
    own.length ? `## What you have learned in this project\n\nWhen it disagrees with anything above, this wins.\n\n${lines(own)}` : "",
    task.answers.some((item) => !item.allow) ? `## What the person decided\n\n${task.answers.filter((item) => !item.allow).map((item) => `- ${item.without ? leftLine(task, item) : item.words}`).join("\n")}` : "",
    early.length ? `## Agreed before the code\n\n${early.map((item) => `### ${voice(task, item, "The")}\n\n${item.text}`).join("\n\n")}` : "",
    fixLevels(task.flow, [...findings.filter((finding) => agent.edits || later(finding)), ...(agent.edits ? early.filter((result) => result.worst !== "NONE") : [])].map((item) => findAgent(task, item.agent))),
    fix.length ? `## Must be fixed or answered now\n\n${agent.edits && task.shares?.[agent.id] ? "Fix the part that is in your folders, and what is in none of the folders of this step.\n\n" : ""}${fix.map((item) => `### From ${voice(task, item)}\n\n${item.text}`).join("\n\n")}` : "",
    theirs.length ? `## Found by who checks the other folders\n\nWhatever it says about your folders, ${ours(agent.id)}, is yours to fix. The agent named with each one fixes the rest. Read it all for what your part must fit with.\n\n${theirs.map((item) => `### From ${voice(task, item)}, who checks ${item.folders.map((dir) => `\`${dir}\``).join(", ")}, with ${owners(item).map((id) => findAgent(task, id).name).join(" and ")} for the rest\n\n${item.text}`).join("\n\n")}` : "",
    agent.edits ? "" : cameBack(root, task, agent, fix),
    why && why !== "always" ? `## Why you join\n\n${why[0].toUpperCase()}${why.slice(1)}.` : "",
    questions(task, agent),
    checkedText(task),
    files.length ? `## Files this task changed so far\n\n${task.base ? `Compare with commit ${task.base.slice(0, 12)}: \`git diff ${task.base.slice(0, 12)}\`. New files are not in that diff.${fromOthers(root, task).size ? " It also shows what came from the main branch during the task, which is not of this task and not in this list." : ""}\n\n` : ""}${files.slice(0, 200).map((file) => `- ${file}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n") + "\n";
}

const endWords = (item) => (item.unknown ? `nobody said how the tests of ${item.unknown.slice(0, 3).map((path) => (path === "." ? "this project" : `\`${path}\``)).join(", ")}${item.unknown.length > 3 ? ` and ${item.unknown.length - 3} more` : ""} run, so nothing ran` : item.none ? `no tests in ${item.dir ? `\`${item.dir}/\`` : "this project"}, as somebody said, so nothing ran` : `${nameOf(item)} ${item.refused ? "did not run, because the person did not allow it" : item.missing ? "could not run, because a program it needs was not found" : item.code === 0 ? `passed, in ${item.seconds} s` : item.accepted ? `failed, with code ${item.code}, and the person accepted it` : item.usual ? "failed, and it already failed before this task" : item.late || item.stopped ? endOf(item) : `failed, with code ${item.code}`}${item.before ? ", known from before with these same files" : ""}`);
/** The last word on each check, for who works after it. */
function checkedText(task) {
  const last = [...new Map((task.checks ?? []).filter((item) => item.when !== "start").map((item) => [item.none ? `none ${item.unknown ? "unknown" : item.dir}` : sameCheck(item), item])).values()];
  if (!last.length) return "";
  return `## Checked by Toscanini\n\nToscanini ran these itself, after ${[...new Set(last.map(({ name }) => name))].join(" and ")}:\n\n${last.map((item) => `- ${endWords(item)}`).join("\n")}${last.filter((item) => item.usual).map((item) => `\n\n### ${nameOf(item)} failed before this task too\n\nCompare the two. A failure that is only in the second one came with this task: whoever can reject must reject it. The others are not of this task, and nobody fixes them here.\n\nBefore:\n\n${tail(task.usual?.[sameCheck(item)]?.output, 3000)}\n\nNow:\n\n${tail(item.output, 3000)}`).join("")}`;
}

const foldersOf = (areas) => [...new Set(areas.map((area) => folder(area.dir)))].map((dir) => `\`${dir || "/"}\` (${technologiesOf(areas.filter((area) => folder(area.dir) === dir)).join(", ")})`).join(", ");

const few = (names) => `${names.slice(0, 8).join(", ")}${names.length > 8 ? ` and ${names.length - 8} more` : ""}`;

/** Nobody can tell from the files who changed them, so this never says it. */
const shellNote = (name, files) => `Product code changed during ${name}, where no agent changes code: ${few(files)}. A shell command, a build, the person or another conversation can do this, and Toscanini cannot tell which.`;

export function say(root, task) {
  // At the end the report has them.
  const notices = task.status === "finished" ? [] : task.notices ?? [];
  return [...notices.map((note) => `Notice: ${note} Tell the person, and do not undo it without asking.`), next(root, task)].join("\n\n");
}

/** At the end of a task, the agent that just worked here knows best if how the tests run has changed. */
function relearn(root, task) {
  const tests = usesTests(task.flow) && testsOf(root, task);
  return tests ? `\n\nThen compare with what this task did. Toscanini runs these tests in this project:\n${testLines(tests) || "- none"}\n\nOnly if that is not right anymore, or a new folder has its own tests or another technology, say it for that folder, and tell the person: toscanini task tests "<folder> | <technologies> | <test command>"` : "";
}

function answered(task) {
  const lines = [...answerLines(task), ...callLines(task)];
  return lines.length ? `What was said about this task, which decides who joins:\n${lines.join("\n")}\n\n` : "";
}

const nameIn = (task, id) => findAgent(task, id)?.name ?? id, capital = (text) => text[0].toUpperCase() + text.slice(1);
/** Who said a verdict or a finding. For work the main agent did, the agent itself said nothing. */
export const voice = (task, { agent, main }, the = "the") => (main ? `${the} main agent, who did the work of ${nameIn(task, agent)}` : nameIn(task, agent));
const spoken = (task, item) => `${voice(task, item, "The")}${item.main ? "," : ""} says:\n${item.text}`;
/** Who the person left out and did not run, and whose choice that was. The work of one that writes code was done, by somebody. */
function goneWords(task, step) {
  const ids = (task.left ?? []).filter(({ agent, edits }) => !edits && (!step || step.agents.some(({ id }) => id === agent))).map(({ agent }) => agent);
  return ids.length ? `without ${ids.map((id) => nameIn(task, id)).join(", ")}, ${decided(task, ids)}.` : "";
}
export const BY_MAIN = "written by the main agent, ";
export const byMain = (task, id) => `${BY_MAIN}${heardYes(task, id) ? "as the person decided" : "which says that the person decided it"}`;
/** Who the task says that ran, and which of them no hook saw. Nobody says that an agent ran where the main agent did its work, so that is `main`, apart. */
function unproven(task) {
  const all = [...task.history.flatMap((entry) => entry.results), ...Object.entries(task.results).map(([agent, result]) => ({ agent, ...result }))];
  const named = (of) => [...new Set(all.filter(of).map(({ agent }) => agent))].map((id) => nameIn(task, id)), main = named((result) => result.main);
  const ran = named((result) => !result.main), hidden = named((result) => !result.main && !result.witnessed), one = hidden.length === 1, heard = all.every((result) => !result.main || heardYes(task, result.agent));
  const who = ran.length > 1 && hidden.length === ran.length ? "the agents of this task" : [hidden.slice(0, -1).join(", "), hidden.at(-1)].filter(Boolean).join(" and ");
  return { main,
    short: hidden.length ? `Toscanini's hooks did not reach ${who}, so how ${one ? "it" : "they"} ended is what the main agent says` : "",
    own: main.length ? `the main agent did the work of ${main.join(", ")}, ${heard ? "as the person decided" : "and says that the person decided it"}` : "" };
}
/** What the person must know about the verdicts of a task, before them. */
export function proof(task) {
  const { short, own } = unproven(task);
  return short ? `${short}.${own && ` ${capital(own)}.`}` : own && `**${capital(own)}.**`;
}
const heardWords = (item) => `${(item.wordsHere ?? item.words).replace(/\s+/g, " ")}${item.heard ? "" : " (written by the main agent, not seen)"}`;
/** `who` is the person, as who reads it calls them: the report tells of them, and History talks to them. Without `wordsHere` the answer is one that
    leaves this computer (`leaving` in ../studio/history.mjs), and only what was decided is told. */
function leftLine(task, item, who = "the person") {
  const name = nameIn(task, item.without), ran = item.go === "ran", away = item.wordsHere === undefined;
  const end = ran ? `${name} ran after all` : `${item.heard ? capital(who) : `The main agent says that ${who}`} said ${item.go === "on" ? "yes" : "no, it has to run"}`;
  if (away) return `Go on without ${name}? ${end}. The reason and the words stayed in the record of the task, on the computer where it ran.`;
  return `Go on without ${name}? The reason given: ${clause(item.why)}. ${end}${ran ? `. ${capital(who)} had written` : ""}: ${heardWords(item)}`;
}
/** What the person decided about agents that could not run, for the report and for History. */
export const leftLines = (task, who) => task.answers.filter((item) => item.without).map((item) => leftLine(task, item, who));

function tiredWords({ flow: { rounds }, returns = 0 }, check) {
  if (rounds === undefined) return `${check ? "A check failed" : "It was rejected"} ${ROUNDS} times in this step.`;
  return rounds ? `It already went back by itself ${returns} time${returns === 1 ? "" : "s"}, the limit of this flow.` : "This flow asks before each time it goes back.";
}

function next(root, task) {
  const flag = task.session ? ` --session ${task.session}` : "";
  const step = currentStep(task), where = step && `Step ${task.at + 1} of ${task.flow.steps.length}: ${step.name}`;
  if (task.status === "finished") {
    const gone = goneWords(task), { main, short, own } = unproven(task), given = (task.left ?? []).filter(({ agent, edits }) => edits && !main.includes(nameIn(task, agent))).map(({ agent }) => agent);
    const part = given.length ? ` ${given.every((id) => heardYes(task, id)) ? "The person let the main agent" : "The main agent says that the person let it"} do the work of ${given.map((id) => nameIn(task, id)).join(", ")} too, so part of it can be its own.` : "";
    const how = short || own ? `${short ? `. ${short}` : `, but ${own}`}. Tell the person this first.${short && own && ` ${capital(own)}.`}${gone && ` It also went on ${gone}`}${part}` : gone ? `, ${gone}${part}` : part ? `.${part}` : ": every step of the flow passed.";
    return `The task is finished${how}\n\n${report(task)}\nShow this result to the person in a few lines, and say ${leftIn(task).length ? "what was left and " : ""}what the notes say. The full report is in ${relative(task.id, "report.md")}.${relearn(root, task)}${goodLinks(task.links).some(({ what }) => what === "pr") ? "" : `\n\nWhen this work is in a pull request, also one that was already open, run: toscanini task link --task ${task.id} <address of the pull request>`}`;
  }
  if (task.status === "cancelled") return `This task was cancelled: ${stoppedFor(task)}`;
  if (task.status === "waiting") {
    const { findings, tired, approval, allow: commands, check, leave: gone, why: reason } = task.question;
    const earlier = task.flow.steps.slice(0, task.at).map((item) => item.id).join("|");
    if (commands) return `${where}. The flow asks Toscanini to run ${commands.length > 1 ? "these commands" : "this command"}, and the person has not allowed ${commands.length > 1 ? "them" : "it"} on this computer yet, or ${commands.length > 1 ? "one of them" : "it"} changed since:

${commands.map((item) => `- ${nameOf(item)}${item.detail ? `, which now does \`${item.detail}\`` : ""} (asked for by ${item.from})`).join("\n")}

Show the person every command exactly as it is here, ask if Toscanini may run ${commands.length > 1 ? "them" : "it"}, and end your turn. Do not run ${commands.length > 1 ? "them" : "it"} yourself instead. Then record what they said:
- they allow it, from now on in this project: toscanini task answer "<their words>" --go-on${flag}
- they do not: toscanini task answer "<their words>" --without${flag}. The task goes on, and the report says that this was not checked.`;
    if (gone) {
      const { name, edits } = findAgent(task, gone);
      return `${where}. The task stops here until the person decides if it goes on without ${name}. The reason given: ${clause(reason)}

Tell the person this in simple words, with the reason, ask if the task goes on without ${name}, and end your turn. Do not decide for them. Then record what they said:
- yes: toscanini task answer "<their words>" --go-on${flag}. ${edits ? `You write the code of ${name} yourself in this step, each time this task comes to it, and the report says so.` : `${name} stays out for the rest of this task, and the report says so.`}
- no: toscanini task answer "<their words>" --again${flag}. ${name} has to run, and nothing else changes.`;
    }
    const stayed = goneWords(task, step);
    if (approval) return `${where}. This step is done, and the person asked to approve it before the task goes on.

${[task.joined.map((id) => spoken(task, { agent: id, ...task.results[id] })).join("\n\n"), stayed ? `This step went on ${stayed}` : ""].filter(Boolean).join("\n\n") || "This step has no agents. It is a stop for the person to look at the work so far."}

${answered(task)}Show the person this result in simple words${answerLines(task).length ? ", with what was answered and who stays out because of it" : ""}, ask if they approve it, and end your turn. Wait for their reply: a message about something else is not an approval. Then record it:
${task.joined.length ? `- they approve: toscanini task answer "<their words>" --go-on${flag}
- they want something different: toscanini task answer "<their words>" --again${flag}` : `- they approve${task.at < task.flow.steps.length - 1 ? ", or want something different from here on, which who works next reads in their words" : ""}: toscanini task answer "<their words>" --go-on${flag}`}${earlier ? `\n- they want to go back to an earlier step: toscanini task answer "<their words>" --back <${earlier}>${flag}` : ""}`;
    return `${where}. The task stops here until the person decides.${tired ? ` ${tiredWords(task, check)}` : ""}${check === "start" ? " Something that must be right before this step is not." : ""}

${findings.map((item) => spoken(task, item)).join("\n\n")}

Ask the person, with these findings in simple words, and end your turn. Do not decide for them. Then record what they said:
- to do this step again with their answer: toscanini task answer "<their words>" --again${flag}
- to go back to an earlier step: toscanini task answer "<their words>" --back <${task.flow.steps.slice(0, task.at).map((item) => item.id).join("|") || step.id}>${flag}
- only if they accept it as it is: toscanini task answer "<their words>" --go-on${flag}`;
  }
  if (task.needs === "checks") {
    const { run } = goingOn(root, task), left = run.checks.filter((item) => !run.results[sameCheck(item)]);
    return `${where}. Toscanini is running ${left.map(nameOf).join(" and ")}, since ${Math.max(1, Math.round((Date.now() - Date.parse(run.at)) / 1000))} seconds ago. It can take up to ${LIMIT_WORDS}.

Change nothing meanwhile, and do not run it yourself. Run this again now. It waits for the end:
  toscanini task next${flag}`;
  }
  if (task.needs === "tests") {
    const { places } = task.asked, saved = { areas: task.areas, tests: testsOf(root, task) };
    return `${where}. ${places ? `Nobody said how the tests of ${few(places.map((path) => (path === "." ? "this project" : `\`${path}\``)))} run.` : "Toscanini runs the tests of this project in this flow, and nobody said yet how they run."}

${question(saved, "toscanini task tests")}

Then go on, also if you could not find out. The report will say that nothing ran:
  toscanini task next${flag}`;
  }
  if (task.needs === "subjects") return `${where}. Who joins depends on what this task changes, and the names of the files do not tell it.

Look at the project, without changing anything, and answer each one with the reason:
${mustAnswer(task).map((subject) => `- ${subject.ask}\n  toscanini task says ${subject.id} yes|no|unsure "<why>"${flag}`).join("\n")}

When you cannot tell, say unsure: the agents join. A reviewer checks each no after the code. Tell the person what you answered.`;
  if (task.needs === "files") return `${where}. Who joins depends on which files change.

Look at the project, without changing anything, and name the files or folders you expect to change, existing or new. End a new folder with "/":
  toscanini task files <path> [<path>...]${flag}${task.areas.length ? `

The folders with a technology that Toscanini knows: ${foldersOf(task.areas)}. A file outside all of them is of no known technology: it brings the agents for any technology, and one for a technology only when its own file patterns match. If the task touches only such files and that leaves a step${task.subjects ? " that edits code" : ""} with nobody, any technology counts there. If you will work in a folder with another technology, say it with toscanini task tests "<folder> | <technologies> | <test command>". It counts from the next task.` : ""}`;
  const agents = pending(task).map((id) => findAgent(task, id)), live = watched(root, task);
  for (const agent of agents) write(fileOf(root, task.id, `briefs/${agent.id}.md`), brief(root, task, agent));
  const why = (task.in ?? []).filter((item) => item.why !== "always" && agents.some((agent) => agent.id === item.agent));
  const lighter = !task.history.length && task.type ? agentsIn(task.flow).filter((agent) => agent.when.skips?.includes(task.type) && canBlock(agent)) : [];
  // The person decided that the main agent writes this.
  const mine = agents.filter((agent) => leftOut(task, agent.id)), others = agents.filter((agent) => !mine.includes(agent)), briefOf = (agent) => relative(task.id, `briefs/${agent.id}.md`);
  // Its part comes where the flow puts it, between the parts of the others.
  const parts = [];
  for (const agent of agents) { const own = mine.includes(agent), last = parts.at(-1); if (last?.own === own) last.who.push(agent); else parts.push({ own, who: [agent] }); }
  const start = (who, now) => `start ${who.length > 1 ? `these agents${now}, ${oneByOne(who) ? "one after the other in this order, waiting for each to finish before the next" : "at the same time"}, each one` : `this agent${now}`} as a subagent${task.tool === "codex" ? ', with agent_type and task_name both set to the name below and fork_turns set to "none"' : " with this exact name"}:
${who.map((agent) => `- ${task.tool === "codex" ? codexName(agent.id, task.slot) : calledIn(task, agent.id)}${task.tool ? "" : ` (${codexName(agent.id, task.slot)} in Codex)`} — tell it to read ${briefOf(agent)} first, then add the person's request in their words and any file they pointed to`).join("\n")}`;
  const doIt = (who) => `do the work of ${who.map((agent) => agent.name).join(" and ")} yourself${who.length > 1 ? ", in this order" : ""}, ${decided(task, who.map(({ id }) => id), "you say")}. Read ${who.map(briefOf).join(" and ")} completely first, and the file of the agent that it names.`;
  return `${where}. Task: ${task.title}
${lighter.length ? `\nThis type of work leaves out ${lighter.map((agent) => agent.name).join(", ")}. Tell the person that you chose this type, so they can correct it.\n` : ""}
${parts.map(({ own, who }, at) => { const text = own ? doIt(who) : start(who, at ? "" : " now"); return at ? `When that is finished, ${text}` : capital(text); }).join("\n\n")}
${why.length ? `\nWhy they join: ${why.map((item) => `${findAgent(task, item.agent).name} (${item.why})`).join("; ")}.\n` : ""}${task.out.length ? `\nStaying out: ${task.out.map((item) => `${findAgent(task, item.agent).name} (${item.why})`).join("; ")}.\n` : ""}${task.findings.length ? "\nThe task came back to this step. The brief has what must be fixed.\n" : ""}
${others.length ? `Do not add your own opinion of ${mine.length ? "their work, and do not do theirs" : "the work, and do not do it"} yourself. ` : ""}When ${agents.length > 1 ? (mine.length ? "all of it is" : "all of them have") : mine.length ? "it is" : "it has"} finished:
${agents.map((agent) => (mine.includes(agent) ? `  toscanini task done ${agent.id} approve|reject "<what you did, and the evidence>"${flag}\n` : live ? "" : `  toscanini task done ${agent.id} approve|reject "<its final message>" --run <id of its run>${flag}\n`)).join("")}  toscanini task next${flag}${others.length ? `

${live ? "" : "The id of a run is what your coding agent shows for that subagent, such as the agentId in Claude Code or the thread in Codex. It is the same one when you continue it.\n"}${live || damaged(root, task.session).length ? `If an agent ended and its verdict did not count, ${again(root, task)} ` : ""}If ${live ? "that does not help, or an agent cannot run" : "an agent cannot run"}, the person decides if the task goes on without it: toscanini task without <agent> "<why>"${flag}` : ""}`;
}

/** The first lines of a new task: the person hears which type and which flow it is, while it is easy to choose another. */
export function firstLines(task) {
  const type = task.flow.types.find((item) => item.id === task.type)?.name, flag = task.session ? ` --session ${task.session}` : "";
  if (!type) return `Flow: ${task.flow.name}.\nTell the person in one line, and go on.\n\n`;
  return `Type of work: ${type}. Flow: ${task.flow.name}.\nTell the person both in one line, and go on. If they say it is another type and no code was written yet: toscanini task cancel "<their words>"${flag}, and start it again with --type <type>.\n\n`;
}

export function report(task) {
  const name = (id) => nameIn(task, id);
  const type = task.flow.types.find((item) => item.id === task.type)?.name;
  const lines = task.history.map((entry) => {
    const ran = entry.results.map((result) => {
      const verdict = result.verdict === "approve" ? "approved" : "rejected", below = result.below && !result.accepted ? ` only for ${result.worst}, which does not send the task back` : "", accepted = result.verdict === "reject" && result.accepted ? ", and the person accepted it" : "";
      if (result.main) return `the main agent did the work of ${name(result.agent)} (${heardYes(task, result.agent) ? "as the person decided" : "it says that the person decided this"}) and ${verdict} it${below}${accepted}`;
      return `${name(result.agent)} ${verdict}${below}${accepted}${result.witnessed ? "" : ` (declared, not seen, run ${result.run ?? "not known"})`}`;
    });
    const out = entry.out.map((item) => `${name(item.agent)} stayed out, ${item.why}`);
    const why = (entry.in ?? []).filter((item) => item.why !== "always" && entry.results.some((result) => result.agent === item.agent)).map((item) => `${name(item.agent)} joined, ${item.why}`);
    return `- ${entry.name}: ${[ran.join(", ") || "nobody joined", ...why, ...out].join("; ")}.${entry.checked && entry.back ? " A check failed." : ""}${entry.back ? ` Went back to ${task.flow.steps.find((step) => step.id === entry.back)?.name}.` : ""}`;
  });
  const left = leftIn(task), warnings = task.flow.blocks ? [] : task.history.filter((entry) => !entry.back).flatMap((entry) => entry.results).filter((result) => result.verdict === "reject").map((result) => `- ${voice(task, result, "The")}: ${result.text.replace(/\s*VERDICT:.*$/s, "").replace(/\s+/g, " ").slice(0, 600)}`);
  const unknown = [...new Set(task.history.filter((entry) => task.git && entry.changed === null).map((entry) => entry.name))];
  // Only here, once: `next` would repeat it at every step, with nothing that says something changed.
  const hidden = task.history.filter((entry) => entry.changed && entry.inner?.length), inner = [...new Set(hidden.flatMap((entry) => entry.inner))];
  const notes = [...task.notes,
    ...(task.taken ?? []).map(({ from, to, step, at }) => `Session ${to} took this task from ${from ? `session ${from}` : "no session"}, in the step ${step}, at ${at}.`),
    ...task.history.filter((entry) => entry.changed?.length).map((entry) => shellNote(entry.name, entry.changed)),
    ...(unknown.length ? [`It is not known whether product code changed during ${unknown.join(", ")}: Toscanini could not compare the files.`] : []),
    ...(inner.length ? [`It is not known whether product code changed inside ${few(inner)} during ${[...new Set(hidden.map((entry) => entry.name))].join(", ")}: Toscanini does not compare the files of a repository inside the project.`] : [])];
  const told = [...answerLines(task), ...callLines(task)];
  const when = { start: "Before", end: "After", last: "Again after" }, checks = (task.checks ?? []).map((item) => `- ${when[item.when]} ${item.name}: ${endWords(item)}.`);
  const ran = checks.length ? `\n## Checked by Toscanini\n\n${checks.join("\n")}\n` : task.status === "finished" && task.flow.steps.some(edits) ? "\n## Checked by Toscanini\n\nNothing. This flow has no check before or after its steps, so whether the tests pass is only what the agents said.\n" : "";
  return `# ${task.title}\n\n${type ? `${type}, with` : "With"} the flow "${task.flow.name}".\n\n${proof(task) && `${proof(task)}\n\n`}${lines.join("\n")}\n${ran}${told.length ? `\n## What was said about this task\n\n${told.join("\n")}\n` : ""}${left.length ? `\n## What was left\n\n${left.join("\n")}\n` : ""}${warnings.length ? `\n## Rejected but not blocking\n\n${warnings.join("\n")}\n` : ""}${task.answers.length ? `\n## Decided by the person\n\n${task.answers.map((item) => (item.without ? `- ${leftLine(task, item)}` : `- ${item.allow ? `About running ${item.allow.join(" and ")}: ` : ""}${item.approval && item.go === "on" ? `After ${task.flow.steps.find((step) => step.id === item.step)?.name}: ` : ""}${heardWords(item)}`)).join("\n")}\n` : ""}${notes.length ? `\n## Notes\n\n${notes.map((note) => `- ${note}`).join("\n")}\n` : ""}`;
}

/** Old tasks and sessions are only useful for a while. */
export function sweep(root, days = 30) {
  checkRuntime(root);
  for (const name of ["sessions", "tasks"]) {
    const dir = runtime(root, name);
    if (!existsSync(dir)) continue;
    for (const item of readdirSync(dir)) {
      try { if (Date.now() - statSync(join(dir, item)).mtimeMs > days * 86_400_000) rmSync(join(dir, item), { recursive: true, force: true }); } catch {}
    }
  }
}
