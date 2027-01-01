// What already ran in the projects of this computer, read from the record each task leaves. Those records are never written here.
// `collect` keeps a smaller copy of each one in Studio, which outlives the record and goes to the account of the person (runs.mjs).

import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { agentsIn, clause } from "../flow/join.mjs";
import { git, inside } from "../flow/common.mjs";
import { failedChecks, learnState, toKeep } from "../flow/learn.mjs";
import { inTurn } from "../flow/render.mjs";
import { BY_MAIN, byMain, LEFT_OUT, leftLines, leftOut, MIXED, mixedWhy, readTask, stoppedFor, usable } from "../flow/task.mjs";
import { decided } from "../flow/subjects.mjs";
import { cleanFlow, isId } from "./flow.mjs";
import { ASKED, DOING, ended, goodLinks, linkName, plain, refOf, runFrom, wholeText } from "./runs.mjs";

const TASKS = ".toscanini/runtime/tasks", LARGEST = 10_000_000, MOST = 1000;
const STATUS = ["open", "waiting", "finished", "cancelled"];
const time = (at) => Date.parse(at) || 0;
const said = (text) => ended(String(text ?? "")).replace(/^[ \t*_`>#-]*VERDICT:.*$/gim, "").trim();

const known = new Map(), read = new Map();
/** The working copies of the repository a folder is in, the main one first, always with the folder itself. */
export function copiesOf(path) {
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
  return task && checked(task);
}
function checked(task) {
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
function visitsOf(task, now = Date.now()) {
  const reasonIn = (list, id) => String(list?.find(({ agent }) => agent === id)?.why || "");
  let start = time(task.started);
  const told = new Set();
  const visit = (step, results, joined, out, end, state, more = {}) => {
    // An answer and the start of the next visit are often in the same millisecond, so each answer counts only once.
    const heard = task.answers.filter((answer) => answer.step === step && time(answer.at) <= end && !told.has(answer));
    for (const answer of heard) told.add(answer);
    // Who stops a task that waits leaves the question there.
    const waiting = state === "waiting" || (state === "cancelled" && Boolean(task.question)), last = Math.max(start, ...results.map((result) => time(result.at)));
    // Between the last agent and the answer the task was only waiting for the person.
    // Toscanini may ask before the agents and check after them, so where it did, only the time of the question itself is waiting.
    // The same where a question did not wait for the agents to end. One rule for the whole visit, or the same time would count twice.
    const exact = task.checks?.some((check) => check.step === step) || heard.some(({ allow, without }) => allow || without) || (waiting && Boolean(task.question?.allow || task.question?.leave));
    const from = (question) => (question.asked && exact ? Math.max(start, time(question.asked)) : last);
    const asked = [...heard.map((answer) => [from(answer), time(answer.at)]), ...(waiting ? [[from({ asked: task.question?.at }), end]] : [])];
    const waited = exact ? asked.reduce((sum, [from, to]) => sum + Math.max(0, to - from), 0) : asked.length ? end - last : 0, worked = end - start - waited;
    // Agents that change code run one after the other, so each one starts when the one before ended.
    const ran = new Set(results.map((result) => result.agent)), ordered = inTurn(agentsIn(task.flow).filter((agent) => ran.has(agent.id)));
    const begin = (at) => (ordered ? Math.max(start, ...results.map((other) => time(other.at)).filter((end) => end < at)) : start);
    const agents = results.map(({ agent, verdict, accepted, below, witnessed, text, at, tokens }) => ({ id: agent, verdict, accepted: Boolean(accepted), ...(below === true ? { below } : {}), seen: Boolean(witnessed), text: said(text), took: Math.max(0, time(at) - begin(time(at))), ...(Number.isSafeInteger(tokens) && tokens > 0 ? { tokens } : {}) }));
    const reason = (id) => { const why = reasonIn(joined, id); return why ? { why } : {}; };
    for (const agent of agents) {
      const result = results.find((result) => result.agent === agent.id), too = !result.main && mixedWhy(task, result), { why } = reason(agent.id);
      Object.assign(agent, result.main ? { why: byMain(task, agent.id) } : too ? { why: [too, ...(why && why !== "always" ? [why] : [])].join(", ") } : reason(agent.id));
    }
    start = end;
    return { step, state, worked: Math.max(0, worked), waited: Math.max(0, waited), agents, out: (out ?? []).map(({ agent, why }) => ({ id: agent, why: String(why) })), answers: heard.filter(({ allow, without }) => !allow && !without).map(({ words, go, heard: seen }) => ({ words: String(words), go: String(go), ...(typeof seen === "boolean" ? { heard: seen } : {}) })), ...more };
  };
  const visits = task.history.map((entry) => visit(entry.step, entry.results, entry.in, entry.out, time(entry.at), entry.back ? "back" : "passed", entry.back ? { to: entry.back, ...(entry.checked ? { checked: true } : {}) } : {}));
  const step = task.flow.steps[task.at];
  if (step && task.status !== "finished") {
    const joined = task.joined ?? [], working = Object.values(task.running ?? {}).map(({ agent }) => agent);
    const done = joined.filter((id) => task.results[id]).map((id) => ({ agent: id, ...task.results[id] }));
    const last = visit(step.id, done, task.joined ? task.in : [], task.joined ? task.out : [], task.status === "cancelled" ? time(task.finished) : now, task.status);
    const live = ["open", "waiting"].includes(task.status), stateOf = (id, works) => (live && id === task.question?.leave ? `${ASKED}${clause(task.question.why)}` : live && !works && leftOut(task, id)?.edits ? `${DOING}, ${decided(task, id)}` : reasonIn(task.in, id));
    last.agents.push(...joined.filter((id) => !task.results[id]).map((id) => { const works = live && id !== task.question?.leave && working.includes(id), why = stateOf(id, works); return { id, verdict: works ? "working" : "", accepted: false, seen: true, text: "", took: 0, ...(why ? { why } : {}) }; }));
    // An earlier version refuses a question it does not know, so one about an agent that cannot run is told by having none.
    if (task.status === "waiting" && !task.question?.leave) Object.assign(last, { question: task.question?.approval ? "approval" : "rejected", ...(task.question?.allow || task.question?.check ? { checked: true } : {}) });
    visits.push(last);
  }
  return visits;
}

/** With `toscanini task ask` the main agent asks the person in the middle of a step, which stays open in the record. */
const statusOf = ({ status, asking }) => (status === "open" && asking ? "waiting" : status);
/** What the page gets of a task that asks this way: its step waits too. What is kept and sent has the step as open, because an earlier
    version says that somebody rejected a step that waits, unless it was for an OK. A step that waits by itself, with no question, is about
    an agent that cannot run, so this one says that it is `asking`. */
const asked = (status, visits) => visits.map((visit, at) => (status === "waiting" && visit.state === "open" && at === visits.length - 1 ? { ...visit, state: "waiting", asking: true } : visit));
const marksOf = (status, visits) => asked(status, visits).filter((visit) => visit.agents.length || visit.waited || ["waiting", "cancelled"].includes(visit.state)).map((visit) => visit.state);
const named = (links) => links.map((link) => ({ ...link, name: linkName(link) })), LAST_DATE = 8.64e15;
/** Of a task that is not over: the step it is in, who joined it and gave no verdict yet, where it runs, and when it was last heard of. While
    the person decides if it goes on without an agent, `about` is that one, empty where it is not known, and nobody else is named beside it. The last news
    are as far as the times in its record go, so it needs no field of its own, and a task from an earlier version has it too. */
function nowOf({ status, started }, flow, visits, place) {
  if (!["open", "waiting"].includes(status)) return {};
  const last = visits.at(-1), at = flow.steps.findIndex(({ id }) => id === last?.step), called = (id) => String(agentsIn(flow).find((agent) => agent.id === id)?.name ?? id).slice(0, 200);
  const news = Math.min(LAST_DATE, time(started) + visits.reduce((sum, { worked, waited }) => sum + worked + waited, 0));
  const without = last?.state === "waiting" && !last.question;
  const about = (last?.agents ?? []).find(({ why = "" }) => why.startsWith(ASKED));
  const who = (without ? [] : last?.agents ?? []).filter(({ verdict }) => !["approve", "reject"].includes(verdict)).map(({ id, why = "" }) => (why.startsWith(DOING) ? `the main agent in place of ${called(id)}` : called(id)));
  return { now: { step: String(flow.steps[at]?.name ?? "").slice(0, 200), number: at + 1, of: flow.steps.length, who, ...(without ? { about: about ? called(about.id) : "" } : {}), news: new Date(news).toISOString(), place } };
}
/** Whether the main agent did the work of an agent, which then did not run. Only the texts tell it: without them it is one more verdict that no hook saw. */
const isMain = ({ why = "" }) => why.startsWith(BY_MAIN);
const byMainIn = (visits) => new Set(visits.flatMap(({ agents }) => agents.filter(isMain).map(({ id }) => id)));
/** How many agents gave a verdict that no hook saw. It is counted each time and never kept, so it is there for old records too, and nothing new goes to the account. */
const unseenIn = (visits) => new Set(visits.flatMap(({ agents }) => agents.filter((agent) => !agent.seen && !isMain(agent) && ["approve", "reject"].includes(agent.verdict)).map(({ id }) => id))).size;
/** Whether the person left an agent out. Without the texts nobody knows why one stayed out, but only this makes a task wait in a step where nobody worked
    and that then passes, also for its OK. It is told each time and never kept, too. */
const withoutIn = (visits) => visits.some(({ state, agents, out, waited }) => out.some(({ why }) => LEFT_OUT.includes(why)) || Boolean(state === "passed" && !agents.length && out.length && waited > 0));
/** Whether an agent ran itself after the main agent got its work, and nobody knows whose each part is. Only the texts tell it. */
const mixedIn = (visits) => { const main = byMainIn(visits); return visits.some(({ agents }) => agents.some(({ id, why = "" }) => !main.has(id) && MIXED.some((words) => why.startsWith(words)))); };
/** What the list says of who worked. */
const workedIn = (visits) => ({ unseen: unseenIn(visits), byMain: byMainIn(visits).size, without: withoutIn(visits), mixed: mixedIn(visits) });
const headOf = (project, task, visits) => ({
  id: task.id, project, title: String(task.title).slice(0, 300), type: String(task.flow.types.find((type) => type.id === task.type)?.name ?? ""), status: statusOf(task),
  started: task.started, finished: time(task.finished) ? String(task.finished) : null, marks: marksOf(statusOf(task), visits), ...workedIn(visits),
});
const detailOf = (project, task, now) => { const visits = visitsOf(task, now); return { ...headOf(project, task, visits), flow: cleanFlow(task.flow), visits, notes: [...leftLines(task, "you"), ...(task.notes ?? []).map(String)], reason: String(stoppedFor(task) ?? ""), links: named(goodLinks(task.links)) }; };

/** A task without anything that was written about an agent that cannot run. Those words never leave its record, also with the texts on. Why an agent
    joined is filtered here where Toscanini puts words of its own before it: together the filter could see it in another way. */
const leaving = (task) => {
  const here = "the reason stayed in the record of the task, on the computer where it ran";
  const reasons = (joined) => joined?.map((one) => (leftOut(task, one.agent) ? { ...one, why: plain(one.why) } : one));
  return { ...task, in: reasons(task.in), history: task.history.map((entry) => ({ ...entry, in: reasons(entry.in) })),
    // To stop the task is an answer to the question too.
    ...(task.question?.leave ? { question: { ...task.question, why: here }, reasonHere: task.status === "cancelled" ? here : "" } : {}),
    answers: task.answers.map((item) => { if (!item.without) return item; const { why, wordsHere, ...rest } = item; return rest; }) };
};
/** What is kept in Studio and sent, from a record of this computer. */
const keptOf = (project, task, now) => runFrom(detailOf(project, leaving(task), now));

/** Calls `see` for every record there is. One that cannot be read does not hide the others. */
function eachRecord(projects, see) {
  for (const { folder: root, project } of rootsOf(projects)) {
    let ids = [];
    try { ids = readdirSync(inside(root, TASKS)); } catch { continue; }
    for (const id of ids) try { const file = join(root, TASKS, id, "task.json"); see({ root, project, id, file, mtimeMs: statSync(file).mtimeMs }); } catch { /* not a task */ }
  }
}
const newestFirst = (a, b) => time(b.started) - time(a.started);

/** Every task the projects still keep, the newest first. */
export function history(projects) {
  const tasks = [];
  eachRecord(projects, ({ root, project, id, file, mtimeMs }) => {
    const key = `${project} ${file}`;
    if (read.get(key)?.mtimeMs !== mtimeMs) {
      read.set(key, { mtimeMs, head: null }); // one that cannot be read is not tried again until it changes
      const task = readRecord(root, id);
      // The record is as it was at its last change, however long ago that is.
      if (task) { const visits = visitsOf(task, mtimeMs); read.get(key).head = { ...headOf(project, task, visits), ...nowOf(task, task.flow, visits, "here") }; }
    }
    if (read.get(key).head) tasks.push(read.get(key).head);
  });
  return tasks.sort(newestFirst);
}

/** One task, with the flow as it was when it started. The flow of today may be another. */
export function pastTask({ id: project }, id, projects) {
  for (const { folder: root, project: owner } of rootsOf(projects)) {
    if (owner !== project || !existsSync(join(root, TASKS, String(id)))) continue;
    const task = readRecord(root, id);
    if (task) return { ...detailOf(project, task), ...nowOf(task, task.flow, visitsOf(task, statSync(join(root, TASKS, id, "task.json")).mtimeMs), "here"), learn: learnState(task), failedChecks: failedChecks(task) };
  }
  return null;
}

const placed = (store) => store.projects().items.filter(({ path }) => path);
const fromRun = ({ task, flow, visits, notes, reason, links, texts, from, taken, place, ...head }) => ({ id: task, ...head, marks: marksOf(head.status, visits), ...workedIn(visits), ...nowOf(head, flow, visits, place) });

/** Keeps in Studio what changed in the records since the last time. Says whether anything did. */
export function collect(store) {
  let news = false;
  eachRecord(placed(store), ({ root, project, id, mtimeMs }) => {
    // An earlier version may have kept the task, which knows nothing of what was suggested in it.
    const ran = store.hasRun(project, id, mtimeMs), learned = store.hasLearned(project, id, mtimeMs);
    if (ran && learned) return;
    const task = readRecord(root, id);
    // The task counts without its suggestions, which are tried again the next time.
    if (task && !learned) try { store.keepLearned(project, id, toKeep(project, task), mtimeMs); } catch { /* the next time */ }
    if (ran) return;
    // An open task is told as it was at its last change, so the same record always gives the same text.
    if (task && store.keepRun(keptOf(project, task, mtimeMs), mtimeMs)) news = true;
  });
  return news;
}
/** The tasks with a record here, and the ones Studio kept from before or from another computer. `shared` is how many went to the account
    with their texts. */
export function allTasks(store) {
  const projects = store.projects().items, here = history(projects.filter(({ path }) => path)), keyOf = (project, id) => `${project} ${refOf(id)}`;
  const known = new Set(here.map(({ project, id }) => keyOf(project, id))), alive = new Set(projects.map(({ id }) => id)), runs = store.placedRuns(), misses = store.misses().filter(({ project }) => alive.has(project));
  const tasks = [...here, ...runs.map(fromRun).filter(({ project, id }) => alive.has(project) && !known.has(keyOf(project, id)))].sort(newestFirst), byKey = new Map(tasks.map((task) => [keyOf(task.project, task.id), task]));
  return { tasks, misses: misses.map(({ texts, from, taken, ...miss }) => ({ ...miss, run: byKey.get(keyOf(miss.project, miss.run))?.id ?? miss.run })), shared: [...runs, ...misses].filter(({ texts }) => texts).length,
    suggestions: store.suggestions().filter(({ project }) => alive.has(project)).map((item) => { const task = byKey.get(keyOf(item.project, item.task)); return { ...item, task: task?.id ?? item.task, title: task && !task.bare ? task.title : "" }; }) };
}
export function oneTask(store, project, id) {
  const projects = placed(store), own = projects.find((item) => item.id === project), here = own && isId(id) && pastTask(own, id, projects);
  const run = store.run(project, id);
  // Studio may know a link that the record here does not have, as after a backup.
  if (here) return { ...here, visits: asked(here.status, here.visits), links: run?.links ? named(run.links) : here.links };
  return run && { ...fromRun(run), flow: run.flow, visits: asked(run.status, run.visits).map((visit) => ({ ...visit, agents: visit.agents.map(({ more, ...agent }) => ({ ...agent, text: wholeText({ ...agent, more }) })) })), notes: run.notes, reason: run.reason, links: named(run.links ?? []) };
}
/** What each agent did in all the tasks together. The same agent has another id in another flow, so its name tells who it is. */
export function agentsOver(store, project = "") {
  const agents = new Map(), alive = new Set(store.projects().items.map(({ id }) => id)), mine = (item) => alive.has(item.project) && (!project || item.project === project);
  const of = (name, look = {}) => { if (!agents.has(name)) agents.set(name, { name, face: "plain", color: "", ran: 0, unseen: 0, rejected: 0, missed: 0, took: 0, tokens: 0, counted: 0 }); const agent = agents.get(name); if (look.face) Object.assign(agent, { face: look.face, color: look.color }); return agent; };
  const runs = store.runs().filter(mine).sort((a, b) => time(a.started) - time(b.started));
  for (const { flow, visits } of runs) {
    const known = new Map(agentsIn(flow).map((agent) => [agent.id, agent]));
    for (const { agents: ran } of visits) for (const one of ran) if (!isMain(one) && (one.verdict === "approve" || one.verdict === "reject")) {
      const { id, verdict, seen, took, tokens } = one;
      const { name, face, color } = known.get(id), agent = of(name, { face, color });
      agent.ran += 1; if (!seen) agent.unseen += 1; agent.took += took; if (verdict === "reject") agent.rejected += 1; if (tokens) { agent.tokens += tokens; agent.counted += 1; }
    }
  }
  for (const miss of store.misses().filter(mine)) for (const { name } of miss.agents) of(name).missed += 1;
  return { tasks: runs.length, agents: [...agents.values()].sort((a, b) => b.missed - a.missed || b.rejected - a.rejected || b.ran - a.ran) };
}

/** The tasks that left a record in a folder, the newest first, with when each record last changed. An id starts with the date. */
export function recordedIn(root) {
  try {
    const folder = inside(root, TASKS);
    return readdirSync(folder).sort().reverse().flatMap((id) => { const file = lstatSync(join(folder, id, "task.json"), { throwIfNoEntry: false }); return file?.isFile() ? [{ id, folder: join(folder, id), mtimeMs: file.mtimeMs }] : []; });
  } catch { return []; }
}
/** Records copied from another place, such as a run in the cloud: the folder of one task, or a folder with several. No link is followed. */
export function recordsIn(folder, project) {
  const top = resolve(folder), plainFolder = (path) => lstatSync(path, { throwIfNoEntry: false })?.isDirectory(), found = [], learned = [], problems = [];
  if (!plainFolder(top)) throw new Error(`${folder} is not a folder`);
  const file = (path) => lstatSync(join(path, "task.json"), { throwIfNoEntry: false });
  for (const path of file(top) ? [top] : readdirSync(top).map((name) => join(top, name)).filter((path) => plainFolder(path) && file(path))) {
    try {
      const { size, mtimeMs } = file(path);
      if (!file(path).isFile()) throw new Error("its record is not a plain file");
      if (size > LARGEST) throw new Error("its record is too large");
      const task = JSON.parse(readFileSync(join(path, "task.json"), "utf8"));
      if (!isId(task?.id) || !usable(task, task.id)) throw new Error("it is not the record of a task");
      found.push(keptOf(project, checked(task), mtimeMs));
      learned.push(...toKeep(project, task));
    } catch (error) { problems.push(`${basename(path)}: ${error instanceof SyntaxError || error instanceof TypeError ? "it is not the record of a task" : error.message}`); }
  }
  return { runs: found, problems, learned };
}
