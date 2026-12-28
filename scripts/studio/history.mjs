// What already ran in the projects of this computer, read from the record each task leaves. Nothing here writes, and nothing goes to the web.

import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { agentsIn } from "../flow/join.mjs";
import { git, inside } from "../flow/common.mjs";
import { inTurn } from "../flow/render.mjs";
import { readTask } from "../flow/task.mjs";
import { cleanFlow } from "./flow.mjs";

const TASKS = ".toscanini/runtime/tasks", LARGEST = 10_000_000, MOST = 1000;
const STATUS = ["open", "waiting", "finished", "cancelled"];
const time = (at) => Date.parse(at) || 0;
const said = (text) => String(text ?? "").replace(/^[ \t*_`>#-]*VERDICT:.*$/gim, "").trim();

const known = new Map(), read = new Map();
/** The working copies of the repository a folder is in, the main one first, always with the folder itself. */
function copiesOf(path) {
  const before = known.get(path);
  if (before && Date.now() - before.at < 30_000) return before.folders;
  const prefix = git(path, ["rev-parse", "--show-prefix"])?.trim() ?? "";
  const copies = (git(path, ["worktree", "list", "--porcelain"]) ?? "").split("\n").filter((line) => line.startsWith("worktree ")).map((line) => join(line.slice(9), prefix));
  const folders = [...new Set([...copies, path].flatMap((folder) => { try { return [realpathSync.native(folder)]; } catch { return []; } }))];
  known.set(path, { at: Date.now(), folders });
  return folders;
}
/** Where the tasks of each project are: a task leaves its record in the copy where it ran. Each copy counts for one project only:
    itself, when it is one in Studio, or else the main copy, or else the first project of that repository. */
function rootsOf(projects) {
  const real = projects.map(({ path }) => { try { return realpathSync.native(path); } catch { return null; } }), owner = new Map();
  real.forEach((folder, at) => { if (folder && !owner.has(folder)) owner.set(folder, projects[at].id); });
  const own = new Map(owner);
  for (const { id, path } of projects) for (const folder of copiesOf(path)) if (!owner.has(folder)) owner.set(folder, own.get(copiesOf(path)[0]) ?? id);
  return [...owner].map(([folder, project]) => ({ folder, project }));
}

/** A record can come with a repository, so what the page uses is checked before it gets there. */
function readRecord(root, id) {
  const file = join(root, TASKS, id, "task.json");
  if (statSync(file).size > LARGEST) throw new Error("The record of this task is too large to show");
  const task = readTask(root, id);
  if (!task) return null;
  // A task goes back a few times, not thousands. More than that would hold Studio while it is read.
  if (task.history.length > MOST || task.answers.length > MOST) throw new Error("The record of this task is too large to show");
  const agents = new Set(agentsIn(task.flow).map(({ id }) => id)), steps = new Set(task.flow.steps.map(({ id }) => id));
  const ids = [...task.history.flatMap((entry) => [...entry.results, ...(entry.out ?? [])].map(({ agent }) => agent)), ...(task.joined ?? []), ...(task.out ?? []).map(({ agent }) => agent)];
  // In one visit each agent speaks once.
  if (task.history.some(({ results }) => new Set(results.map(({ agent }) => agent)).size !== results.length)) throw new Error("The record of this task cannot be read");
  if (!STATUS.includes(task.status) || !time(task.started) || typeof task.started !== "string" || !ids.every((id) => agents.has(id)) || !task.history.every((entry) => steps.has(entry.step) && (!entry.back || steps.has(entry.back)))) throw new Error("The record of this task cannot be read");
  return task;
}

/** Each time the task was in a step, in order: who ran, what they said, how long it took and where the task went from there. */
function visitsOf(task) {
  let start = time(task.started);
  const told = new Set();
  const visit = (step, results, out, end, state, more = {}) => {
    // An answer and the start of the next visit are often in the same millisecond, so each answer counts only once.
    const heard = task.answers.filter((answer) => answer.step === step && time(answer.at) <= end && !told.has(answer));
    for (const answer of heard) told.add(answer);
    // Who stops a task that waits leaves the question there.
    const waiting = state === "waiting" || (state === "cancelled" && Boolean(task.question)), last = Math.max(start, ...results.map((result) => time(result.at)));
    // Between the last agent and the answer the task was only waiting for the person.
    const worked = (heard.length || waiting ? last : end) - start, waited = heard.length || waiting ? end - last : 0;
    // Agents that change code run one after the other, so each one starts when the one before ended.
    const ran = new Set(results.map((result) => result.agent)), ordered = inTurn(agentsIn(task.flow).filter((agent) => ran.has(agent.id)));
    const begin = (at) => (ordered ? Math.max(start, ...results.map((other) => time(other.at)).filter((end) => end < at)) : start);
    const agents = results.map(({ agent, verdict, accepted, witnessed, text, at }) => ({ id: agent, verdict, accepted: Boolean(accepted), seen: Boolean(witnessed), text: said(text), took: Math.max(0, time(at) - begin(time(at))) }));
    start = end;
    return { step, state, worked: Math.max(0, worked), waited: Math.max(0, waited), agents, out: (out ?? []).map(({ agent, why }) => ({ id: agent, why: String(why) })), answers: heard.map(({ words, go }) => ({ words: String(words), go: String(go) })), ...more };
  };
  const visits = task.history.map((entry) => visit(entry.step, entry.results, entry.out, time(entry.at), entry.back ? "back" : "passed", entry.back ? { to: entry.back } : {}));
  const step = task.flow.steps[task.at];
  if (step && task.status !== "finished") {
    const joined = task.joined ?? [], working = Object.values(task.running ?? {}).map(({ agent }) => agent);
    const done = joined.filter((id) => task.results[id]).map((id) => ({ agent: id, ...task.results[id] }));
    const now = visit(step.id, done, task.joined ? task.out : [], task.status === "cancelled" ? time(task.finished) : Date.now(), task.status);
    now.agents.push(...joined.filter((id) => !task.results[id]).map((id) => ({ id, verdict: task.status === "open" && working.includes(id) ? "working" : "", accepted: false, seen: true, text: "", took: 0 })));
    if (task.status === "waiting") now.question = task.question?.approval ? "approval" : "rejected";
    visits.push(now);
  }
  return visits;
}

const headOf = (project, task, visits) => ({
  id: task.id, project, title: String(task.title).slice(0, 300), type: String(task.flow.types.find((type) => type.id === task.type)?.name ?? ""), status: task.status,
  started: task.started, finished: time(task.finished) ? String(task.finished) : null,
  marks: visits.filter((visit) => visit.agents.length || visit.waited || visit.state === "cancelled").map((visit) => visit.state),
});

/** Every task the projects still keep, the newest first. */
export function history(projects) {
  const tasks = [];
  for (const { folder: root, project } of rootsOf(projects)) {
    let ids = [];
    try { ids = readdirSync(inside(root, TASKS)); } catch { continue; }
    for (const id of ids) {
      try {
        const file = join(root, TASKS, id, "task.json"), { mtimeMs } = statSync(file), key = `${project} ${file}`;
        if (read.get(key)?.mtimeMs !== mtimeMs) {
          read.set(key, { mtimeMs, head: null }); // one that cannot be read is not tried again until it changes
          const task = readRecord(root, id);
          if (task) read.get(key).head = headOf(project, task, visitsOf(task));
        }
        if (read.get(key).head) tasks.push(read.get(key).head);
      } catch { /* one record that cannot be read does not hide the others */ }
    }
  }
  return tasks.sort((a, b) => time(b.started) - time(a.started));
}

/** One task, with the flow as it was when it started. The flow of today may be another. */
export function pastTask({ id: project }, id, projects) {
  for (const { folder: root, project: owner } of rootsOf(projects)) {
    if (owner !== project || !existsSync(join(root, TASKS, String(id)))) continue;
    const task = readRecord(root, id);
    if (task) { const visits = visitsOf(task); return { ...headOf(project, task, visits), flow: cleanFlow(task.flow), visits, notes: (task.notes ?? []).map(String), reason: String(task.reason ?? "") }; }
  }
  return null;
}
