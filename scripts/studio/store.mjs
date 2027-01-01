// Flows and projects as Studio and the command line see them, on top of the database in records.mjs.
// It never writes inside a project.
//
//   flow     name, icon, types of work, and the steps with the ids of their agents
//   agent    one agent of a flow, "<flow>/<agent>", with its skill, rules and instructions
//   project  the flow it follows, only what it changes there, its technologies and types of work
//   member   someone of the team: name, face, skills, instructions and rules, the same in every flow
//   lesson   one thing a member learned, for every project or only for one
//   run      one task that ran in a project, without any code. See runs.mjs
//   miss     a problem that got through in one of those tasks, and what was learned from it
//   suggestion  a lesson suggested from a task, which waits for the person. Only on this computer. See suggestions.mjs
//   folder   where a project is on this computer. It means nothing on another computer

import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { applyChanges, apart, dress, dressProject, follows, keepChosen, keepChosenIn, mapAgents, personOf, placesOf, tidyOthers, tidyPlaces, waitingIn, whole } from "./changes.mjs";
import { cleanAgent, cleanFlow, cleanLesson, cleanMember, cleanProject, isId, markOfFlow, slugify, takenOut } from "./flow.mjs";
import { inspectFolder } from "./projects.mjs";
import { openRecords } from "./records.mjs";
import { ASKED, cleanMiss, cleanRun, filtered, freshKey, goodLinks, keyOf, nameIn, RECORDS, refOf, wholeText, withWords } from "./runs.mjs";
import { suggestionsIn } from "./suggestions.mjs";
import { Conflict, createSync, flowBody, markOf } from "./sync.mjs";

export { Conflict };
export class NotFound extends Error {}

const MOST_AT_ONCE = 5_000_000;
const OFTEN = 60_000;
const NO_CHANGES = { agents: {}, added: [] };
const agentsOf = (flow) => [...flow.steps.flatMap((step) => step.agents), ...flow.bench];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const agentKey = (flow, agent) => `${flow}/${agent}`;
/** A mark of what a flow says. Who of the team is in it does not count, only what they bring: a repository has that as text. */
export const flowMark = (flow, members = []) => markOfFlow(mapAgents(flow, (agent) => apart(agent, members)));
/** The flows of a project or of a repository, `{ flow, others }`, in one list. */
export const allFlows = ({ flow, others = [] }) => [flow, ...others.map((other) => other.flow)];
/** The same mark for all of them together, with the types that use each one. With only the main flow, it is the mark of that flow. */
export function flowsMark({ flow, others = [] }, members = []) {
  const mark = flowMark(flow, members);
  return others.length ? createHash("sha256").update(JSON.stringify([mark, others.map((other) => [other.types, flowMark(other.flow, members)])])).digest("base64url") : mark;
}
/** What a project runs now, `{ flow, others }`, in the only form that its files have: no flow twice, nor one that says the same as the main one. */
export function runningIn(project, members = []) {
  const [{ flow }, ...others] = placesOf(project).map(({ types, base, changes }) => ({ types, flow: applyChanges(base, changes) }));
  return { flow, others: others.length ? tidyOthers(others, { order: flow.types.map(({ id }) => id), types: project.types, main: flowMark(flow, members) }, (other) => flowMark(other.flow, members)) : [] };
}
/** An agent of a repository, which has all a teammate brings as text, as Studio keeps it: it stays the one of the team when Studio has them and
    they say all that is there. With another text it is an ordinary agent, or that text would be lost. */
function inTeam(agent, members) {
  const member = members.find(({ id }) => id === agent.member), start = member?.instructions.trim() ? member.instructions : "", { instructions } = agent;
  if (member) {
    const own = { ...agent, ...personOf(member), instructions: instructions === start ? "" : start && instructions.startsWith(`${start}\n\n`) ? instructions.slice(start.length + 2) : instructions, rules: agent.rules.slice(member.rules.length) };
    if (same(cleanAgent(whole(own, [member])), cleanAgent(agent))) return own;
  }
  return { ...agent, member: "" };
}
const realPath = (path) => { try { return realpathSync.native(resolve(path)); } catch { return resolve(path); } };

// The ready-made flows of earlier versions, by their marks. Add the last one here when default-flow.json or small-team-flow.json changes.
const EARLIER = [
  "ynAWriMJHrKiQ_O8jrZmxp_okwRl3QYp6aJGI_-lyXg", // 0.10.0
  "ptrCcLCUsvBpHS7AvZIE3UqpDmJvwI8KgPFGCbWWE5g", // 0.10.1
  "LUoYz9RklMG6vPIvjH1mMcfZX5Joi63S3FJrL8zkiLg", // 0.10.2 to 0.10.6
  "5Vg_KRkM-U2p11FC8cuDF1gD52HUukmxxtB7iW8bWaI", // 0.10.7 to 0.10.9
  "jUKOw9MOICSAjtLkuGBO6BDuMTNogUscatQHfImyfn4", // Small Team, before it ran the tests
  "SjUorCWfZoe02t3f9ZcE90KwSZFtmo0lPGNOJfqKBG0", // after 0.10.9, before it ran the tests
  "-jO3uR7H0Tk_nhxPhfsSq2migYpvrsysed6Cd-J5HKE", // 0.11.0
  "eAiJyKvLGasb6cPpM8xA2EKFr2N_QhJfkoMEIGszMqc", // Small Team of 0.11.0
];
const readyMade = (name) => JSON.parse(readFileSync(new URL(`../../studio/data/${name}.json`, import.meta.url), "utf8"));
/** The flows every Studio starts with, by id. The first one is for who is starting. */
export const readyFlows = () => ({ "small-team": readyMade("small-team-flow"), "toscanini-flow": readyMade("default-flow") });

/** When a no on the web was given: a place can hear two of them in another order. A mark of 0.11.0 or before has no time, and is older. */
const timeOf = (mark) => parseInt(/^t-([0-9a-z]+)-[0-9a-f]+$/.exec(mark)?.[1] ?? "0", 36);

export function openStore(home = process.env.TOSCANINI_HOME || join(homedir(), ".toscanini"), given = readyFlows(), { passing = false } = {}) {
  // Only one flow is the complete one, as in the versions that had no other.
  const ready = given.steps ? { "toscanini-flow": given } : given;
  const root = join(resolve(home), "studio");
  mkdirSync(root, { recursive: true });
  const database = join(resolve(home), "toscanini.db");
  const records = openRecords(database);
  // On the web one request cannot write more than an account may have.
  const together = (work) => records.together(work, passing ? MOST_AT_ONCE : Infinity);
  const problems = [];

  // The random end keeps two computers from giving the same id to different things. It has 6 characters, and the one of a key 12: `ranIn`
  // tells a task of the cloud by that.
  const freeId = (kind, name) => {
    for (;;) {
      const id = `${slugify(name)}-${randomBytes(3).toString("hex")}`;
      if (!records.known(kind, id)) return id;
    }
  };
  // The server on the web starts empty again and again, so a count would start over and an old window could write over something
  // newer. There the version of a thing comes from what is in it.
  const revOf = (count, ...parts) => (passing ? parseInt(createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 12), 16) : count);
  const checkRev = (current, rev) => {
    if (rev !== current) throw new Conflict("This was also changed in another window or on another computer.");
  };
  function readAll(kind, read) {
    const items = [], broken = [];
    for (const { id } of records.list(kind)) {
      try { items.push(read(id)); } catch (error) { broken.push({ name: id, message: error.message }); }
    }
    return { items, problems: broken };
  }

  function readMember(id) {
    const saved = records.get("member", id);
    if (!saved) throw new NotFound("Unknown teammate");
    return { id, rev: revOf(saved.rev, saved.body), ...cleanMember(saved.body) };
  }
  const team = () => readAll("member", readMember).items;
  const lessonFrom = ({ id, rev, parent, body }) => ({ id, rev: revOf(rev, parent, body), member: parent, text: body.text, project: body.project, addedAt: body.addedAt });
  function readLesson(id) {
    const saved = records.get("lesson", id);
    if (!saved) throw new NotFound("Unknown lesson");
    return lessonFrom(saved);
  }
  function writeLesson(id, { member, text, project = "", addedAt }) {
    readMember(member);
    if (project && !records.get("project", project)) throw new NotFound("Unknown project");
    records.put("lesson", id, { text: cleanLesson(text), project, addedAt }, member);
    return readLesson(id);
  }

  // The dates are all written the same way, so their order as plain text is their order.
  const lessons = () => records.list("lesson").map(lessonFrom).sort((a, b) => (a.addedAt < b.addedAt ? -1 : a.addedAt > b.addedAt ? 1 : 0));

  /** Now, or the next millisecond that no lesson has: two written at the same moment keep their order. */
  function freeMoment() {
    const taken = new Set(lessons().map(({ addedAt }) => addedAt));
    let at = Date.now();
    while (taken.has(new Date(at).toISOString())) at += 1;
    return new Date(at).toISOString();
  }

  /** An earlier version has the texts only in the record itself, and may be running still. They go to their own place too, where nothing that
      arrives reaches them. A task that ran here left a note, or its folder. Without either it may be from another computer, which gave no yes
      here, so its texts stay until somebody adds that folder again. */
  function adopt(inside = false) {
    if (passing) return;
    const found = Object.keys(RECORDS).flatMap((kind) => records.list(kind).flatMap(({ body }) => {
      if (body.bare || body.texts) return [];
      const name = nameIn(kind, body), before = records.words(kind, body.project, name);
      return before && !RECORDS[kind].ahead(body, before.body) ? [] : [{ kind, name, body, before }];
    }));
    const save = () => { for (const { kind, name, body, before } of found) {
      // The links are the ones known here: that version has none, and a task that went on elsewhere may still have one that was taken out here.
      const { links = [], ...rest } = filtered(kind, body), ours = before ? before.body.links ?? [] : links;
      const task = kind === "run" ? body.task : body.run, path = records.get("folder", body.project)?.body.path;
      records.setWords(kind, body.project, name, !!before?.own || records.note(`run:${body.project}:${task}`) !== null || (!!path && existsSync(join(path, ".toscanini/runtime/tasks", task))), { ...rest, ...(ours.length ? { links: ours } : {}) });
    } };
    if (found.length) { if (inside) save(); else records.together(save); }
  }
  /** What ran, or got through, each once: two computers may have brought the same one before they heard of each other. In a tie the first id
      counts, so every place shows the same. */
  function recordsOf(kind) {
    const { ahead } = RECORDS[kind], kept = new Map();
    for (const record of records.list(kind)) {
      const key = `${record.body.project} ${nameIn(kind, record.body)}`, other = kept.get(key);
      if (!other || ahead(record.body, other.body)) kept.set(key, record);
    }
    return [...kept.values()];
  }
  /** The same, with the texts that this computer has. */
  const withOwn = (kind, record) => ({ ...record, body: withWords(kind, record.body, records.words(kind, record.body.project, nameIn(kind, record.body))?.body) }), wholeOf = (kind) => recordsOf(kind).map((record) => withOwn(kind, record));
  function keepWords(kind, value) {
    if (value.bare) return false;
    const { most, date, ahead } = RECORDS[kind], name = nameIn(kind, value), before = records.words(kind, value.project, name);
    if (before && ahead(before.body, value)) return false;
    if (before?.own && isDeepStrictEqual(before.body, value)) return false;
    records.setWords(kind, value.project, name, true, value);
    // Only words whose record is gone make room, the oldest first.
    const all = records.allWords(kind);
    if (all.length > 2 * most) {
      const alive = new Set(records.list(kind).map(({ body }) => `${body.project} ${nameIn(kind, body)}`));
      for (const old of all.filter((one) => one.name !== name && !alive.has(`${one.project} ${one.name}`)).sort((a, b) => date(a.body) - date(b.body)).slice(0, all.length - 2 * most)) records.dropWords(kind, old.project, old.name);
    }
    return true;
  }
  /** Copies that tell nothing the other one of the same task does not. When two know the same, the one with its words is not spare, and one
      that says the texts were taken out never is: another computer may still have to hear it. Nor is one that still runs: a key goes on
      writing its own copy, and could not say anymore how the task ended. */
  function spareOf(kind) {
    const { ahead } = RECORDS[kind], all = records.list(kind), best = new Map(), has = ({ bare, taken }) => (bare && !taken ? 0 : 1);
    for (const { id, body } of all) {
      const key = `${body.project} ${nameIn(kind, body)}`, other = best.get(key)?.body;
      if (!other || ahead(body, other) || (!ahead(other, body) && has(body) > has(other))) best.set(key, { id, body });
    }
    const kept = new Set([...best.values()].map(({ id }) => id));
    return new Set(all.filter(({ id, body }) => !kept.has(id) && !body.taken && !["open", "waiting"].includes(body.status)).map(({ id }) => id));
  }
  /** Keeps a record and says whether that changed anything. What is deleted leaves a mark in the account for good, so a new one takes the
      place of the oldest. Only what came together over the limit, from several computers or keys, is deleted. Spare copies go before any
      other task does, and of two copies of the oldest one, first the one that knows less. */
  function keepRecord(kind, value) {
    const { most, date, same, ahead } = RECORDS[kind], news = keepWords(kind, value), before = recordsOf(kind).find(({ body }) => same(body, value));
    // The words that somebody sent from another computer are theirs, and stay until there is something newer to say.
    if (before && (ahead(before.body, value) || (before.body.texts && !ahead(value, before.body)))) return news;
    let id = before?.id, { taken } = before?.body ?? {};
    if (!id) {
      const spare = spareOf(kind), all = records.list(kind).sort((a, b) => spare.has(b.id) - spare.has(a.id) || date(a.body) - date(b.body) || ahead(a.body, b.body) - ahead(b.body, a.body));
      const over = all.splice(0, Math.max(0, all.length - most));
      for (const { id: old } of over) records.remove(kind, old);
      const [oldest] = all;
      if (over.length) {
        // A no on the web stays while its records leave, or a computer that was away would never hear it. Of more than one, the last one.
        const heard = JSON.parse(records.note("taken") ?? "[]"), last = [oldest, ...over].flatMap(({ body }) => body.taken ?? []).sort((a, b) => timeOf(a) - timeOf(b) || heard.indexOf(a) - heard.indexOf(b)).at(-1);
        if (last !== oldest.body.taken) { oldest.body.taken = last; records.put(kind, oldest.id, oldest.body, oldest.parent); }
      }
      if (all.length === most && !spare.has(oldest.id) && date(oldest.body) >= date(value)) return false;
      id = all.length === most ? oldest.id : freeId(kind, kind);
      if (all.length === most) ({ taken } = oldest.body);
    }
    // Whole, as an earlier version on this computer expects it. What goes to the account is made when it goes.
    records.put(kind, id, taken ? { ...value, taken } : value, value.project);
    return news || records.get(kind, id).rev !== before?.rev;
  }

  /** Where each task ran, as far as its record tells: "" when its words are from here, and then only its folder says if it goes on. The id
      of a record is longer when a key made it (hub.mjs). With all the places taken, a computer may have given that one to a task of its own. */
  function ranIn() {
    const full = records.list("run").length >= RECORDS.run.most;
    return ({ id, body }) => (records.words("run", body.project, refOf(body.task))?.own ? "" : !/^run-[0-9a-f]{12}$/.test(id) || body.from ? "elsewhere" : full ? "unknown" : "cloud");
  }

  const waitsFor = ({ visits }) => { const last = visits.at(-1), about = last?.agents.find(({ why }) => why?.startsWith(ASKED)); return `${visits.length} ${last?.state} ${last?.question} ${last?.checked} ${about?.id}`; };
  /** What 0.11.0 and before tell in another way: who did the work of an agent and why, an answer about one as if it was any other, and a stop in place of that answer with no reason. */
  const whoWorked = ({ visits, reason }) => [reason, visits.map(({ agents, answers }) => [agents.map(({ id, why }) => [id, why]), answers.length])];
  /** What a version before this one cut, where a task was long. */
  const textsIn = ({ visits, notes }) => [notes, visits.map(({ agents, answers }) => [agents.map(wholeText), answers.map(({ words }) => words)])];
  const noteOf = (stamp, links) => (links ? `${stamp} ${JSON.stringify(links)}` : String(stamp)), linksIn = (note) => JSON.parse(/ (\[.*)$/.exec(note ?? "")?.[1] ?? "[]");

  function flowRev(id) {
    const { rev, ...flow } = records.get("flow", id).body;
    return revOf(rev, flow, records.list("agent", id).map(({ body }) => body));
  }
  function readFlow(id, members = team()) {
    const saved = records.get("flow", id);
    if (!saved) throw new NotFound("Unknown flow");
    const agents = new Map(records.list("agent", id).map((record) => [record.body.id, record.body]));
    const pick = (ids) => ids.flatMap((agent) => agents.get(agent) ?? []);
    const { project = "", ...body } = saved.body;
    const flow = cleanFlow({ ...body, steps: body.steps.map((step) => ({ ...step, agents: pick(step.agents) })), bench: pick(body.bench) });
    return { id, rev: flowRev(id), project, ...dress(flow, members) };
  }
  const withIds = (flow) => { const ids = (list) => list.map((agent) => agent.id); return { ...flow, steps: flow.steps.map((step) => ({ ...step, agents: ids(step.agents) })), bench: ids(flow.bench) }; };
  /** `rev` counts every save of the flow or of any agent in it. */
  function writeFlow(id, value, rev, project = "") {
    const flow = cleanFlow(value), agents = agentsOf(flow);
    records.put("flow", id, { ...withIds(flow), rev, ...(project ? { project } : {}) });
    for (const agent of agents) records.put("agent", agentKey(id, agent.id), agent, id);
    for (const { body } of records.list("agent", id)) if (!agents.some((agent) => agent.id === body.id)) records.remove("agent", agentKey(id, body.id));
    return { id, rev: flowRev(id), project, ...flow };
  }
  function dropFlow(id) {
    for (const agent of records.list("agent", id)) records.remove("agent", agent.id);
    records.remove("flow", id);
  }
  const sharedFlows = () => records.list("flow").filter(({ body }) => !body.project);
  /** For a project that did not say: a flow that comes ready, which fits any technology. */
  const usualFlow = () => { const flows = sharedFlows(); return (flows.find(({ id }) => id === "small-team") ?? flows.find(({ id }) => id === "toscanini-flow") ?? flows[0]).id; };

  const bareFlow = ({ id, rev, project, ...flow }) => flow;
  function readProject(id, members = team()) {
    const saved = records.get("project", id);
    if (!saved) throw new NotFound("Unknown project");
    const project = cleanProject(saved.body);
    // A flow made only for this project is the project's flow: there is no other version to follow or to differ from.
    for (const place of [project, ...(project.others ?? [])]) if (records.get("flow", place.flow)?.body.project === id) Object.assign(place, { base: bareFlow(readFlow(place.flow, members)), changes: NO_CHANGES });
    return dressProject({ id, rev: revOf(saved.rev, saved.body), path: records.get("folder", id)?.body.path ?? "", ...tidyPlaces(project) }, members);
  }
  function writeProject(id, value) {
    records.put("project", id, cleanProject(value));
    // A project that came from another computer has no folder here.
    if (value.path) records.put("folder", id, { path: value.path });
    return readProject(id);
  }
  const at = (path) => records.list("folder").find(({ body }) => realPath(body.path) === realPath(path))?.id;
  const canFollow = (flow, project) => { if (flow.project && flow.project !== project) throw new Error("This flow belongs to another project"); };

  // ---- the flow that comes with a repository

  // What this computer knows of the flows of a project, and never goes to the account: the marks of the ones it already had, `seen`, the ones
  // that came by themselves with the mark they had then, `came`, the ones each folder runs, `runs`, and the folders and tests that the person
  // replaced when they chose the flow of the repository, `left`, each with the mark of the flow that ran then, `flow`.
  // One that the project has again counts no more, and the next choice forgets it. In `runs` the main flow is by the folder, and each other one by
  // the folder and the first of its types, as in the names of its files.
  const runsAt = (folder, slot) => (slot ? `${folder}\0${slot}` : folder), folderOf = (key) => key.split("\0")[0];
  const arrivals = (project) => ({ seen: [], came: {}, runs: {}, left: {}, ...JSON.parse(records.note(`flows:${project}`) ?? "{}") });
  function keepArrivals(project, { seen, came, runs, left }, ...marks) {
    const alive = (id, ...owners) => { const flow = records.get("flow", id); return Boolean(flow) && owners.includes(flow.body.project ?? ""); };
    const note = { seen: [...new Set([...seen, ...marks].reverse())].reverse().slice(-200), came: Object.fromEntries(Object.entries(came).filter(([id]) => alive(id, project))), runs: Object.fromEntries(Object.entries(runs).filter(([folder, id]) => alive(id, project, "") && existsSync(folderOf(folder)))), left };
    if (JSON.stringify(note) !== records.note(`flows:${project}`)) records.setNote(`flows:${project}`, JSON.stringify(note));
  }
  /** Whether the repository of a project runs this flow, also when the project has another one in Studio. */
  const runsSomewhere = (flow) => records.list("project").some(({ id }) => Object.values(arrivals(id).runs).includes(flow));
  /** The flow of Studio that says the same: one for all, one of this project, or one of another project. */
  function equalTo(mark, project, members, taken = []) {
    const equal = records.list("flow").filter(({ id }) => !taken.includes(id)).flatMap(({ id }) => { try { const flow = readFlow(id, members); return flowMark(flow, members) === mark ? [flow] : []; } catch { return []; } });
    return equal.find((flow) => !flow.project) ?? equal.find((flow) => flow.project === project) ?? equal[0];
  }
  /** A flow of one project becomes one for all. The project goes on with the same text, and from now on takes what changes in the flow when it wants. */
  function share(id) {
    const flow = readFlow(id), owner = flow.project && records.get("project", flow.project) ? readProject(flow.project) : null;
    if (!flow.project) return flow;
    if (owner && follows(owner, id)) writeProject(owner.id, owner);
    return writeFlow(id, bareFlow(flow), flow.rev + 1);
  }
  /** The id of the flow in Studio that says what the one of `folder` says. Without one it comes in, only for this project, in place of the last
      one that came from that folder, for the same `slot`, if nobody edited or uses that. `again` brings also one that was here before, and the
      flows that are `taken` serve other types of the project already, so none of them is this one. */
  function bringFlow(project, folder, given, members, { again = false, slot = "", taken = [] } = {}) {
    const mark = flowMark(given), at = runsAt(folder, slot), note = arrivals(project), equal = equalTo(mark, project, members, taken), known = !again && note.seen.includes(mark);
    let id = equal?.id ?? "";
    if (equal?.project && equal.project !== project && !known) share(id);
    if (!id && !known) {
      const last = note.runs[at], old = Object.hasOwn(note.came, last ?? "") && records.get("flow", last)?.body.project === project ? readFlow(last, members) : null;
      // The mark of what is saved comes first, for somebody of the team can have changed since, and then the one of what the repository said.
      const [saved, said = saved] = old ? note.came[last].split(" ") : [];
      // What the person chose about sending a task back stays, so a text without it does not take that place.
      const free = old && keepChosen(old, given) === given && flowMark(readFlow(last, [])) === saved && !records.list("project").some(({ body }) => follows(body, last)) && !Object.entries(note.runs).some(([other, flow]) => flow === last && other !== at && existsSync(folderOf(other)));
      const came = mapAgents(given, (agent) => inTeam(agent, members));
      // The mark `around` says that what the old one ran before and after a step was taken away, as in saveFlow.
      ({ id } = writeFlow(free ? last : freeId("flow", given.name), free && old.around ? { ...came, around: true } : came, free ? old.rev + 1 : 1, project));
      // Nobody took the old one out, so it can come back.
      if (free) note.seen = note.seen.filter((one) => one !== said);
      const kept = flowMark(readFlow(id, []));
      note.came[id] = kept === mark ? mark : `${kept} ${mark}`;
    }
    if (id) note.runs[at] = id;
    keepArrivals(project, note, mark);
    return id;
  }

  /** What a folder ran for some types counts no more when its files, `others`, have no flow for them now. */
  function forgetSlots(project, folder, others = []) {
    const note = arrivals(project), has = others.map(({ types }) => runsAt(folder, types[0]));
    keepArrivals(project, { ...note, runs: Object.fromEntries(Object.entries(note.runs).filter(([key]) => key === folderOf(key) || folderOf(key) !== folder || has.includes(key))) });
  }

  // The first Studio kept a folder of files. They come in once, and stay beside the database as they were.
  function importFiles() {
    const flowsDir = join(root, "flows"), projectsDir = join(root, "projects");
    if (!existsSync(flowsDir)) return;
    const json = (path) => JSON.parse(readFileSync(path, "utf8"));
    const bring = (name, work) => { try { work(); } catch (error) { problems.push({ name, message: error.message }); } };
    records.together(() => {
      for (const { name: id } of readdirSync(flowsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory() && isId(entry.name))) bring(id, () => {
        if (records.known("flow", id)) return;
        const saved = json(join(flowsDir, id, "flow.json"));
        const withText = (agent) => { const file = join(flowsDir, id, "agents", `${agent.id}.md`); return { ...agent, instructions: isId(agent.id) && existsSync(file) ? readFileSync(file, "utf8").replace(/\n$/, "") : "" }; };
        writeFlow(id, { ...saved, steps: saved.steps.map((step) => ({ ...step, agents: step.agents.map(withText) })), bench: (saved.bench ?? []).map(withText) }, saved.rev ?? 1);
      });
      for (const file of existsSync(projectsDir) ? readdirSync(projectsDir).filter((name) => name.endsWith(".json") && isId(basename(name, ".json"))) : []) bring(file, () => {
        const id = basename(file, ".json");
        if (!records.known("project", id)) writeProject(id, json(join(projectsDir, file)));
      });
    });
    const kept = join(root, "before-database");
    mkdirSync(kept, { recursive: true });
    for (const [from, name] of [[flowsDir, "flows"], [projectsDir, "projects"]]) if (existsSync(from)) renameSync(from, join(kept, existsSync(join(kept, name)) ? `${name}-${Date.now()}` : name));
  }
  importFiles();
  // Only a Studio without any flow gets them. Whoever has one already finds the others in "New flow".
  records.together(() => { if (!sharedFlows().length) for (const [id, flow] of Object.entries(ready)) writeFlow(records.known("flow", id) ? freeId("flow", id) : id, flow, 1); });

  return {
    root, database,
    /** With no `members`, each agent keeps what was saved with it: a page that has the team dresses them itself. */
    flows: (members = team()) => { const read = readAll("flow", (id) => readFlow(id, members)); return { items: read.items, problems: [...problems, ...read.problems] }; },
    projects: (members = team()) => readAll("project", (id) => readProject(id, members)),
    readProject: (id) => readProject(id),
    usualFlow,
    /** The flow a project really runs, to hand to its agents: the one it follows, with what the project changes, and all that
        each teammate brings. `lessons` is what they learned that counts here; with no `project`, it counts everywhere. */
    projectFlow(id) { return this.projectFlows(id)[0].flow; },
    /** The same for each of its flows, `{ types, flow }`: the main one first, and then the others with the types of work they serve. `project` is
        one that is not saved yet. */
    projectFlows(id, project = readProject(id)) {
      const members = team(), learned = lessons().filter((lesson) => !lesson.project || lesson.project === id);
      return placesOf(project).map(({ types, base, changes }) => ({ types, flow: mapAgents(applyChanges(base, changes), (agent) => ({ ...whole(agent, members), lessons: learned.filter(({ member }) => member === agent.member).map(({ id, text, project }) => ({ id, text, project })) })) }));
    },
    projectAt(path) { const id = at(path); return id ? readProject(id) : null; },
    /** Puts the project of a folder in Studio, or returns it when it is already there. */
    useProject({ path, name, areas, flow }) {
      const known = this.projectAt(path);
      if (known) return known;
      const found = inspectFolder(path);
      return this.createProject({ path: found.path, name: name || found.name, areas: areas ?? found.areas, flow });
    },
    /** With `project`, the flow is only for that project. The project starts to follow it when it is saved with it. */
    createFlow: (value, project = "") => together(() => {
      if (project) readProject(project);
      return writeFlow(freeId("flow", value?.name), value, 1, project);
    }),
    // A page from before knows nothing of what sends a task back, so that stays.
    // With `sides`, who saves knows what comes before and after a step, so what is not there was taken away. The mark `around` says it from then on.
    saveFlow: (id, given, rev, sides = false) => together(() => {
      const current = readFlow(id), kept = keepChosen(current, given), value = sides && current.around ? { ...kept, around: true } : kept;
      // The answer of the same save may have been lost on the way.
      if (current.rev !== rev && same(bareFlow(current), cleanFlow(value))) return current;
      checkRev(current.rev, rev);
      return writeFlow(id, value, current.rev + 1, current.project);
    }),
    removeFlow(id) {
      together(() => {
        const flow = readFlow(id), having = this.projects().items.filter((project) => follows(project, id)), names = (projects) => projects.map((project) => project.name).join(", ");
        const users = having.filter((project) => !waitingIn(project).some((place) => place.flow === id));
        if (users.length) throw new Error(`${names(users)} still follows this flow`);
        if (having.length) throw new Error(`${names(having)} still has changes of its own in this flow, for a type of work that its main flow does not have now`);
        if (!flow.project && sharedFlows().length === 1) throw new Error("Keep at least one flow");
        dropFlow(id);
      });
    },
    shareFlow: (id) => together(() => share(id)),
    /** The flow in the repository of `folder` was here, or was written there from here, so when it comes back it is not a new one. */
    sawFlow: (project, ...flows) => together(() => { readProject(project); keepArrivals(project, arrivals(project), ...flows.map((flow) => flowMark(flow))); }),
    /** The folders and tests that the person replaced in this project, and that a repository with these flows, `config`, does not bring back:
        an older branch still has them. The one that runs the flow they chose does bring them, when somebody adds them there. */
    replacedIn: (id, config) => {
      const members = team(), mark = flowsMark(config), chosen = mark === flowsMark(runningIn(readProject(id), members), members), { left } = arrivals(id);
      return Object.fromEntries(["areas", "tests"].map((kind) => [kind, (left[kind] ?? []).filter((one) => !chosen || one.flow === mark)]));
    },
    /** The flows that came with a repository, `config`, come to Studio, once. A folder that nobody knows becomes a project, at `path`, unless it was
        taken out, or `same` says that it is another copy of a project, or one from another computer has its name. `asked` is when the person
        wants it here. The project of a known folder stays with the flows it has. Gives the project, the id of the first flow that it does not
        run, and what is new. */
    arrive: ({ path, folder = path, name = basename(path), config, same = () => false, asked = false }) => together(() => {
      const members = team(), before = JSON.stringify(records.list("flow")), news = () => before !== JSON.stringify(records.list("flow"));
      let id = at(folder) ?? at(path);
      if (!id && !asked) {
        if (records.gone("folder").some(({ body }) => [folder, path].some((one) => realPath(one) === realPath(body.path)))) return { out: true };
        id = records.list("folder").find((item) => records.get("project", item.id) && same(item.body.path))?.id;
        const other = !id && readAll("project", readProject).items.find((item) => !item.path && item.name.toLowerCase() === name.toLowerCase());
        if (other) return { elsewhere: other.name };
      }
      if (id) {
        const running = allFlows(runningIn(readProject(id), members)).map((flow) => flowMark(flow, members));
        const came = [{ flow: config.flow, slot: "" }, ...(config.others ?? []).map(({ types, flow }) => ({ flow, slot: types[0] }))].map(({ flow, slot }) => (running.includes(flowMark(flow)) ? "" : bringFlow(id, folder, flow, members, { slot })));
        forgetSlots(id, folder, config.others);
        keepArrivals(id, arrivals(id), ...running);
        return { project: readProject(id), flow: came.find(Boolean) ?? "", news: news() };
      }
      id = freeId("project", name);
      const place = (given, slot) => { const flow = bringFlow(id, folder, given, members, { again: true, slot }); return { flow, base: bareFlow(readFlow(flow)), changes: NO_CHANGES }; };
      const main = place(config.flow), others = config.others?.map(({ types, flow }) => ({ types, ...place(flow, types[0]) })), { areas, types, tests } = config;
      return { project: writeProject(id, { name, path, areas, types, ...(tests ? { tests } : {}), ...main, ...(others ? { others } : {}) }), flow: main.flow, made: true, news: true };
    }),
    /** The person chose the flows of the repository: the project follows them, with its folders, types of work and tests. Each flow that the
        project ran until now, or kept to wait, stays too, as a flow of its own, when no flow of Studio says the same. Their names are in `kept`. `rev` is of the
        project they saw. */
    useArrived: ({ id, folder, config, rev }) => together(() => {
      const members = team(), project = readProject(id), running = flowsMark(runningIn(project, members), members), { areas, types, tests } = config;
      const said = { ...project, areas, types, ...(tests ? { tests } : {}) }, kept = [];
      let next = said;
      if (running !== flowsMark(config)) {
        // A place that says the same goes on as it is, with its changes.
        const before = [...placesOf(project), ...waitingIn(project)].map((place) => { const now = applyChanges(place.base, place.changes); return { ...place, now, mark: flowMark(now, members) }; });
        const wanted = [{ flow: config.flow }, ...(config.others ?? [])].map(({ types, flow: given }) => { const found = before.find(({ mark }) => mark === flowMark(given)); return { types, given, place: found && { flow: found.flow, base: found.base, changes: found.changes } }; });
        const taken = wanted.flatMap(({ place }) => place?.flow ?? []);
        for (const one of wanted) if (!one.place) {
          const flow = bringFlow(id, folder, one.given, members, { again: true, slot: one.types?.[0], taken });
          one.place = { flow, base: bareFlow(readFlow(flow)), changes: NO_CHANGES }; taken.push(flow);
        }
        const [main, ...others] = wanted.map(({ types, place }) => ({ ...(types ? { types } : {}), ...place })), marks = wanted.map(({ given }) => flowMark(given));
        forgetSlots(id, folder, config.others);
        next = { ...said, ...main, ...(others.length || project.others ? { others } : {}) };
        for (const { now, mark } of before) if (!marks.includes(mark)) {
          const stays = equalTo(mark, id, members);
          if (!stays || ![id, ""].includes(stays.project)) kept.push(writeFlow(freeId("flow", now.name), { ...now, name: `${now.name}, as ${project.name} had it`.slice(0, 200) }, 1, id).name);
        }
      }
      // What the repository does not have was not taken out by the person. What they had taken out before still is.
      next = { ...next, out: takenOut({ out: project.out }, next) };
      if (same(cleanProject(project), cleanProject(next))) return { before: project, project, kept };
      if (rev !== undefined) checkRev(project.rev, rev);
      const chosen = writeProject(id, next), was = (kind) => project[kind]?.map((one) => ({ ...one, flow: running })), note = arrivals(id);
      keepArrivals(id, { ...note, left: takenOut({ areas: was("areas"), tests: was("tests"), out: note.left }, next) ?? {} });
      return { before: project, project: chosen, kept };
    }),
    /** The flows of a repository, `config`, as Studio has them, or would when they come in. */
    asKept: (project, { flow, others = [] }) => { const members = team(), kept = (one) => equalTo(flowMark(one), project, members) ?? mapAgents(one, (agent) => inTeam(agent, members)); return { flow: kept(flow), others: others.map((other) => ({ ...other, flow: kept(other.flow) })) }; },
    /** Projects that came from another computer and have no folder here yet. */
    unplaced: () => readAll("project", readProject).items.filter(({ path }) => !path),
    placeProject: (id, path) => together(() => { readProject(id); if (at(path)) throw new Error("This folder is already in Studio"); records.put("folder", id, { path: inspectFolder(path).path }); return readProject(id); }),
    /** Projects changed here and somewhere else at the same time: the shared one is in use, and the one from here waits for a choice. */
    kept: () => records.list("kept").flatMap(({ id, updatedAt, body }) => (records.get("project", body.id) ? [{ id, project: body.id, name: records.get("project", body.id).body.name, at: updatedAt }] : [])).sort((a, b) => b.at.localeCompare(a.at)),
    settleKept: (id, use) => together(() => {
      const found = records.get("kept", id);
      if (!found) throw new NotFound("This was already chosen");
      if (use) records.put("project", found.body.id, cleanProject(found.body.value));
      // With one chosen, the others of that project have nothing left to ask.
      for (const other of records.list("kept")) if (other.id === id || (use && other.body.id === found.body.id)) records.remove("kept", other.id);
    }),
    createProject: (value) => together(() => {
      if (!value.path || typeof value.path !== "string") throw new Error("The project needs a folder");
      if (at(value.path)) throw new Error("This folder is already in Studio");
      const flow = readFlow(value.flow ?? usualFlow());
      canFollow(flow, "");
      return writeProject(freeId("project", value.name), { ...value, flow: flow.id, base: bareFlow(flow), changes: NO_CHANGES, others: undefined });
    }),
    saveProject: (id, sent, rev, sides = false) => together(() => {
      // A page from before says nothing of the other flows, nor of what sends a task back, so they stay, for the types that are left.
      const current = readProject(id), given = keepChosenIn(current, { ...sent, out: takenOut(current, sent), others: sent.others ?? current.others }), marked = current.around || current.base.around;
      const value = sides && marked ? { ...given, around: true, ...(given.base ? { base: { ...given.base, around: true } } : {}) } : given;
      if (current.rev !== rev && same(cleanProject(current), cleanProject(value))) return current;
      checkRev(current.rev, rev);
      const next = cleanProject(value);
      for (const { flow } of [next, ...(next.others ?? [])]) canFollow(readFlow(flow), id);
      return writeProject(id, { ...next, path: current.path });
    }),
    removeProject(id) {
      together(() => {
        readProject(id);
        for (const flow of records.list("flow")) if (flow.body.project === id) dropFlow(flow.id);
        for (const lesson of lessons()) if (lesson.project === id) records.remove("lesson", lesson.id);
        for (const kind of ["run", "miss", "suggestion"]) for (const { id: record } of records.list(kind, id)) records.remove(kind, record);
        for (const kind of ["project", "folder"]) records.remove(kind, id);
      });
    },
    team: () => readAll("member", readMember),
    /** Whether this Studio has, or had, this teammate. */
    knowsMember: (id) => records.known("member", id),
    lessons,
    createMember: (value) => together(() => {
      const member = cleanMember(value), id = freeId("member", member.name);
      records.put("member", id, member);
      return readMember(id);
    }),
    saveMember: (id, value, rev) => together(() => {
      const current = readMember(id);
      if (current.rev !== rev && same(cleanMember(current), cleanMember(value))) return current;
      checkRev(current.rev, rev);
      records.put("member", id, cleanMember(value));
      return readMember(id);
    }),
    /** Whoever leaves the team leaves no hole in a flow: an ordinary agent with the same skills and instructions stays there. */
    removeMember(id) {
      together(() => {
        const members = [readMember(id)], leave = (agent) => (agent.member === id ? apart(agent, members) : agent), used = (agents) => agents.some((agent) => agent.member === id);
        for (const flow of this.flows().items) if (used(agentsOf(flow))) writeFlow(flow.id, mapAgents(flow, leave), flow.rev + 1, flow.project);
        const without = ({ base, changes, ...place }) => {
          const now = agentsOf(applyChanges(base, changes));
          const kept = (agent, change) => { const all = now.find((other) => other.id === agent); if (all?.member !== id) return change; const { id: _, when, edits, onReject, before, after, ...own } = leave(all); return { ...change, ...own }; };
          return used([...agentsOf(base), ...now]) ? { ...place, base: mapAgents(base, leave), changes: { ...changes, agents: Object.fromEntries(Object.entries(changes.agents).map(([agent, change]) => [agent, kept(agent, change)])), added: changes.added.map(leave) } } : { ...place, base, changes };
        };
        for (const project of this.projects().items) {
          const next = { ...without(project), ...(project.others ? { others: project.others.map(without) } : {}) };
          if (!same(cleanProject(next), cleanProject(project))) writeProject(project.id, next);
        }
        for (const lesson of lessons()) if (lesson.member === id) records.remove("lesson", lesson.id);
        records.remove("member", id);
      });
    },
    /** Without a `project`, the lesson counts in every project this teammate works in. */
    addLesson: ({ member, text, project }) => together(() => writeLesson(freeId("lesson", "lesson"), { member, text, project, addedAt: freeMoment() })),
    saveLesson: (id, value, rev) => together(() => {
      const current = readLesson(id);
      checkRev(current.rev, rev);
      return writeLesson(id, { ...current, text: value.text, project: value.project });
    }),
    removeLesson: (id) => together(() => { readLesson(id); records.remove("lesson", id); }),
    runs: () => { adopt(); return wholeOf("run").map(({ body }) => body); },
    run: (project, task) => { adopt(); const found = wholeOf("run").find(({ body }) => body.project === project && refOf(body.task) === refOf(task)); return found ? { ...cleanRun(found.body), place: ranIn()(records.get("run", found.id)) } : null; },
    /** The same, each with where it ran. */
    placedRuns: () => { adopt(); const place = ranIn(); return recordsOf("run").map((record) => ({ ...withOwn("run", record).body, place: place(record) })); },
    /** `stamp` is when the record of the task last changed. An earlier version writes the first note too, and leaves the links out, also from
        what was kept before. So the second one, which only this version writes, has the links of the record, which must still be there.
        Before `whole` every long text was cut, so a record without that note is read once more. */
    hasRun(project, task, stamp) {
      if (records.note(`whole:${project}:${task}`) !== String(stamp)) return false;
      const links = records.note(`links:${project}:${task}`);
      if (records.note(`words:${project}:${task}`) !== String(stamp)) return false;
      const words = links !== String(stamp) && records.words("run", project, refOf(task));
      return !words || (links?.startsWith(`${stamp} `) && linksIn(links).every((one) => (words.body.links ?? []).some((other) => isDeepStrictEqual(one, other))));
    },
    /** Returns whether it is new. A task that goes on is kept once a minute at most: each time goes to every computer and open page. One that
        now waits for something else goes at once, because no other command may come before the person answers. */
    keepRun: (value, stamp) => together(() => {
      adopt(true);
      const { texts, from, taken, links: given, ...told } = cleanRun(value), words = records.words("run", told.project, refOf(told.task)), read = (what) => `${what}:${told.project}:${told.task}`;
      // The record of a task here says which of its links are gone. The others came from another place, as from the account after a backup,
      // and stay. A copy that is added brings its own, and takes none out.
      const had = stamp === undefined ? [] : linksIn(records.note(read("links"))), others = (words?.body.links ?? []).filter((one) => !had.some((other) => isDeepStrictEqual(one, other)));
      const all = goodLinks(stamp === undefined ? [...others, ...given ?? []] : [...given ?? [], ...others]), links = all?.length ? all : undefined, sameLinks = isDeepStrictEqual(words?.body.links, links);
      // When the task went further on another computer, only the links here are news.
      const { links: _, ...most } = !sameLinks && words && RECORDS.run.ahead(words.body, told) ? words.body : told, run = { ...most, ...(links ? { links } : {}) };
      const before = recordsOf("run").find(({ body }) => RECORDS.run.same(body, run));
      const noteRead = () => { records.setNote(read("links"), noteOf(stamp, given)); records.setNote(read("whole"), String(stamp)); };
      // An earlier version read this very record. Without other links there is nothing to say again, unless it cut a text, or
      // does not know that the task waits for an answer, or what the person decided about an agent.
      if (stamp !== undefined && sameLinks && (!words || isDeepStrictEqual(textsIn(words.body), textsIn(run))) && !(run.status === "waiting" && before?.body.status === "open") && !(before && !isDeepStrictEqual(whoWorked(before.body), whoWorked(run))) && records.note(read("words")) === String(stamp)) { noteRead(); return false; }
      if (before && sameLinks && words?.own && before.body.status === run.status && (run.status === "open" || (run.status === "waiting" && waitsFor(run) === waitsFor(before.body))) && Date.now() - Date.parse(before.updatedAt) < OFTEN) return false;
      const news = keepRecord("run", run);
      if (stamp !== undefined) { records.setNote(read("words"), String(stamp)); noteRead(); }
      return news;
    }),
    misses: () => { adopt(); return wholeOf("miss").map(({ id, body }) => ({ id, ...body })).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)); },
    /** Returns the key of the problem, the same each time it is told. */
    keepMiss: (value) => together(() => {
      adopt(true);
      // The same address is the same problem, told again. Without one, the same title is.
      const { texts, from, taken, ...told } = cleanMiss(value), all = wholeOf("miss").map(({ body }) => body), ours = (other) => other.project === told.project && refOf(other.run) === refOf(told.run);
      const before = all.find((other) => ours(other) && (keyOf(other) === keyOf(told) || (!other.bare && (told.link || other.link ? told.link === other.link : told.title === other.title)))), miss = { ...told, key: before ? keyOf(before) : told.key ?? freshKey(told) };
      // Whoever tells it now is right, also when the clock of the computer that told it before is ahead.
      keepRecord("miss", before && !RECORDS.miss.ahead(miss, before) ? { ...miss, at: new Date(Date.parse(before.at) + 1).toISOString() } : miss);
      return miss.key;
    }),
    ...suggestionsIn({ records, together, freeId, NotFound, team, readProject, readFlow, writeFlow, writeProject, writeLesson, freeMoment, problems: () => recordsOf("miss") }),
    /** What keeps this Studio equal to the account of the person. See sync.mjs. */
    sync(options) {
      const byId = (a, b) => (a.id < b.id ? -1 : 1), bodyOf = (flow) => flowBody(withIds(flow), agentsOf(flow).sort(byId));
      const starters = Object.fromEntries(Object.entries(ready).map(([id, flow]) => [id, bodyOf(cleanFlow(flow))]));
      return createSync({ records, freeId, passing, adopt, starters, runs: runsSomewhere, untouched: [...Object.values(starters).map(markOf), ...EARLIER], ...options });
    },
    close: () => records.close(),
  };
}
