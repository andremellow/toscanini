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
import { applyChanges, apart, dress, dressProject, mapAgents, whole } from "./changes.mjs";
import { cleanFlow, cleanLesson, cleanMember, cleanProject, isId, slugify, takenOut } from "./flow.mjs";
import { inspectFolder } from "./projects.mjs";
import { openRecords } from "./records.mjs";
import { cleanMiss, cleanRun, filtered, freshKey, goodLinks, keyOf, nameIn, RECORDS, refOf, withWords } from "./runs.mjs";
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
const realPath = (path) => { try { return realpathSync.native(resolve(path)); } catch { return resolve(path); } };

// The ready-made flows of earlier versions, by their marks. Add the last one here when default-flow.json or small-team-flow.json changes.
const EARLIER = [
  "ynAWriMJHrKiQ_O8jrZmxp_okwRl3QYp6aJGI_-lyXg", // 0.10.0
  "ptrCcLCUsvBpHS7AvZIE3UqpDmJvwI8KgPFGCbWWE5g", // 0.10.1
  "LUoYz9RklMG6vPIvjH1mMcfZX5Joi63S3FJrL8zkiLg", // 0.10.2 to 0.10.6
  "5Vg_KRkM-U2p11FC8cuDF1gD52HUukmxxtB7iW8bWaI", // 0.10.7 to 0.10.9
  "jUKOw9MOICSAjtLkuGBO6BDuMTNogUscatQHfImyfn4", // Small Team, before it ran the tests
  "SjUorCWfZoe02t3f9ZcE90KwSZFtmo0lPGNOJfqKBG0", // after 0.10.9, before it ran the tests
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

  const waitsFor = ({ visits }) => { const last = visits.at(-1); return `${visits.length} ${last?.state} ${last?.question} ${last?.checked}`; };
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
    const flow = records.get("flow", project.flow);
    if (flow?.body.project === id) Object.assign(project, { base: bareFlow(readFlow(project.flow, members)), changes: NO_CHANGES });
    return dressProject({ id, rev: revOf(saved.rev, saved.body), path: records.get("folder", id)?.body.path ?? "", ...project }, members);
  }
  function writeProject(id, value) {
    records.put("project", id, cleanProject(value));
    // A project that came from another computer has no folder here.
    if (value.path) records.put("folder", id, { path: value.path });
    return readProject(id);
  }
  const at = (path) => records.list("folder").find(({ body }) => realPath(body.path) === realPath(path))?.id;
  const canFollow = (flow, project) => { if (flow.project && flow.project !== project) throw new Error("This flow belongs to another project"); };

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
    projectFlow(id) {
      const project = readProject(id), members = team(), learned = lessons().filter((lesson) => !lesson.project || lesson.project === id);
      return mapAgents(applyChanges(project.base, project.changes), (agent) => ({ ...whole(agent, members), lessons: learned.filter(({ member }) => member === agent.member).map(({ id, text, project }) => ({ id, text, project })) }));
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
    // With `sides`, who saves knows what comes before and after a step, so what is not there was taken away. The mark `around` says it from then on.
    saveFlow: (id, given, rev, sides = false) => together(() => {
      const current = readFlow(id), value = sides && current.around ? { ...given, around: true } : given;
      // The answer of the same save may have been lost on the way.
      if (current.rev !== rev && same(bareFlow(current), cleanFlow(value))) return current;
      checkRev(current.rev, rev);
      return writeFlow(id, value, current.rev + 1, current.project);
    }),
    removeFlow(id) {
      together(() => {
        const flow = readFlow(id), users = this.projects().items.filter((project) => project.flow === id);
        if (users.length) throw new Error(`${users.map((project) => project.name).join(", ")} still follows this flow`);
        if (!flow.project && sharedFlows().length === 1) throw new Error("Keep at least one flow");
        dropFlow(id);
      });
    },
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
      return writeProject(freeId("project", value.name), { ...value, flow: flow.id, base: bareFlow(flow), changes: NO_CHANGES });
    }),
    saveProject: (id, sent, rev, sides = false) => together(() => {
      const current = readProject(id), given = { ...sent, out: takenOut(current, sent) }, marked = current.around || current.base.around;
      const value = sides && marked ? { ...given, around: true, ...(given.base ? { base: { ...given.base, around: true } } : {}) } : given;
      if (current.rev !== rev && same(cleanProject(current), cleanProject(value))) return current;
      checkRev(current.rev, rev);
      canFollow(readFlow(value.flow), id);
      return writeProject(id, { ...value, path: current.path });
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
        for (const project of this.projects().items) {
          const { base, changes } = project, now = agentsOf(applyChanges(base, changes));
          if (!used([...agentsOf(base), ...now])) continue;
          const kept = (agent, change) => { const all = now.find((other) => other.id === agent); if (all?.member !== id) return change; const { id: _, when, edits, onReject, before, after, ...own } = leave(all); return { ...change, ...own }; };
          writeProject(project.id, { ...project, base: mapAgents(base, leave), changes: { ...changes, agents: Object.fromEntries(Object.entries(changes.agents).map(([agent, change]) => [agent, kept(agent, change)])), added: changes.added.map(leave) } });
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
        what was kept before. So the second one, which only this version writes, has the links of the record, which must still be there. */
    hasRun(project, task, stamp) {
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
      // An earlier version read this very record. Without other links there is nothing to say again, unless it does not know
      // that the task waits for an answer.
      if (stamp !== undefined && sameLinks && !(run.status === "waiting" && before?.body.status === "open") && records.note(read("words")) === String(stamp)) { records.setNote(read("links"), noteOf(stamp, given)); return false; }
      if (before && sameLinks && words?.own && before.body.status === run.status && (run.status === "open" || (run.status === "waiting" && waitsFor(run) === waitsFor(before.body))) && Date.now() - Date.parse(before.updatedAt) < OFTEN) return false;
      const news = keepRecord("run", run);
      if (stamp !== undefined) { records.setNote(read("words"), String(stamp)); records.setNote(read("links"), noteOf(stamp, given)); }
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
      return createSync({ records, freeId, passing, adopt, starters, untouched: [...Object.values(starters).map(markOf), ...EARLIER], ...options });
    },
    close: () => records.close(),
  };
}
