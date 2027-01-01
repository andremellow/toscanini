// Keeps Studio in one place equal to the shared copy (hub.mjs). It works the same on a computer and on the server on the web:
// send what changed here since the last time, take what changed elsewhere, and never throw away an edit.
//
// Flows (with their agents), teammates, lessons, projects, and what ran in them travel. Where a project is on this computer does not.
//
//   changed only here        goes up
//   changed only elsewhere   comes down
//   changed in both          the shared one stays, and the one from here becomes a copy with its own name
//   deleted and edited       the edit wins, and what it needs comes back with it

import { createHash, randomBytes } from "node:crypto";
import { applyChanges, follows } from "./changes.mjs";
import { cleanFlow, cleanLesson, cleanMember, cleanProject, isId } from "./flow.mjs";
import { sizeOf } from "./limits.mjs";
import { bare, cleanMiss, cleanRun, goodLinks, markFor, nameIn, RECORDS, shared, unheard, unlinked, withWords } from "./runs.mjs";

/** What was changed here was also changed somewhere else, and only the person can choose. */
export class Conflict extends Error {}

const BIGGEST = 900_000; // Firestore keeps up to 1 MiB in a document
const AT_ONCE = 1_000_000, MANY = 200;
// On the web a request goes up whole or not at all, so it all has to fit in one write of Firestore.
const WHOLE = 5_000_000, WHOLE_MANY = 450;
export const markOf = (body) => (body === null ? "" : createHash("sha256").update(body).digest("base64url"));

export const flowBody = (flow, agents) => JSON.stringify({ flow, agents });
/** The flow of a shared text, with its agents in their places, or an error that says what is wrong. */
function wholeFlow({ flow, agents }) {
  const all = new Map(agents.map((agent) => [agent.id, agent])), pick = (ids) => ids.flatMap((id) => all.get(id) ?? []);
  if (all.size !== agents.length || flow.steps.reduce((count, step) => count + step.agents.length, agents.length + flow.bench.length) > 400) throw new Error("it has too many agents");
  return cleanFlow({ ...flow, steps: flow.steps.map((step) => ({ ...step, agents: pick(step.agents) })), bench: pick(flow.bench) });
}
/** Each kind as one text, how that text gets back into the records, whether it is one at all, and what it needs beside it. */
const KINDS = {
  member: { read: ({ body }) => JSON.stringify(body), write: (records, id, body) => records.put("member", id, body), check: cleanMember, name: (body) => body.name, needs: () => [] },
  flow: {
    read({ id, body: { rev, ...flow } }, records) { return flowBody(flow, records.list("agent", id).map(({ body }) => body)); },
    write(records, id, { flow, agents }) {
      records.put("flow", id, { ...flow, rev: (records.get("flow", id)?.body.rev ?? 0) + 1 });
      for (const agent of agents) records.put("agent", `${id}/${agent.id}`, agent, id);
      for (const { id: agent, body } of records.list("agent", id)) if (!agents.some((other) => other.id === body.id)) records.remove("agent", agent);
    },
    remove(records, id, at) { for (const { id: agent } of records.list("agent", id)) records.remove("agent", agent, at); },
    check: wholeFlow, name: ({ flow }) => flow.name,
    needs: ({ flow, agents }) => [["project", flow.project], ...agents.map(({ member }) => ["member", member])],
  },
  project: {
    read: ({ body }) => JSON.stringify(body),
    write(records, id, body) {
      const gone = !records.get("project", id) && records.last("project", id)?.updatedAt;
      records.put("project", id, body);
      if (gone) for (const kind of ["run", "miss", "suggestion"]) for (const { id: record, parent, body: ran } of records.deletedAt(kind, gone)) if (parent === id) records.put(kind, record, ran.texts ? bare(kind, ran) : ran, id);
      // When it comes back after a deletion, it goes to the folder it had here, if no other project took it.
      const folder = records.last("folder", id);
      if (folder && !records.get("folder", id) && !records.list("folder").some((other) => other.body.path === folder.body.path)) records.put("folder", id, folder.body);
    },
    remove: (records, id, at) => records.remove("folder", id, at),
    check: cleanProject, name: (body) => body.name,
    // In a flow only for this project, what it followed before is out of sight and does not count.
    needs: (project, records, id) => [project, ...(project.others ?? [])].flatMap(({ flow, base, changes }) => [["flow", flow], ...(records.get("flow", flow)?.body.project === id ? [] : [base, applyChanges(base, changes)].flatMap((flow) => [...flow.steps.flatMap((step) => step.agents), ...flow.bench]).map(({ member }) => ["member", member]))]),
  },
  lesson: {
    read: ({ parent, body }) => JSON.stringify({ member: parent, lesson: body }), write: (records, id, { member, lesson }) => records.put("lesson", id, lesson, member),
    check({ member, lesson }) { cleanLesson(lesson.text); if (!isId(member) || typeof lesson.addedAt !== "string" || !(lesson.project === "" || isId(lesson.project))) throw new Error("it is not whole"); },
    name: () => "A lesson", needs: ({ member, lesson }) => [["member", member], ["project", lesson.project]],
  },
};
/** A task went up with this text. The marks of it, and of how earlier versions write it, tell later that it came from here (`changedHere`). */
function noteSent(records, id, body) {
  const key = `run:${id}`, bareOf = unlinked(body), without = unheard(body);
  if (without !== body) records.setNote(`seen:${key}`, markOf(without));
  if (bareOf !== body) records.setNote(`linked:${key}`, JSON.stringify([body, bareOf, unheard(bareOf)].map(markOf))); else if (records.note(`linked:${key}`)) records.setNote(`linked:${key}`, "");
}
/** What ran is a record, not something a person edits: it brings nothing back, and nobody is asked which one stays. Its texts go only from
    the computer that has them, with the yes of the person there. What another computer sent with a yes passes as it is. */
const record = (kind, check) => ({
  read({ body }, records, yes) {
    const account = records.note("account") ?? "", me = records.note("computer"), theirs = body.texts === markFor(account) && body.from !== me;
    const words = !theirs && me && records.words(kind, body.project, nameIn(kind, body));
    if (!words || !words.own) return JSON.stringify(theirs ? body : bare(kind, body));
    // The mark of a no on the web stays, also after a new yes, for the computers that did not hear it yet.
    const heard = body.taken ? { taken: body.taken } : {};
    // Without the yes the numbers stay as they came, or two computers with other lessons would answer each other for ever.
    if (!yes?.(body.project)) return JSON.stringify(bare(kind, { ...(RECORDS[kind].ahead(words.body, body) ? words.body : body), ...heard }));
    const { bare: _, taken, ...whole } = withWords(kind, body.texts ? bare(kind, body) : body, words.body);
    return JSON.stringify({ ...whole, texts: markFor(account), from: me, ...heard });
  },
  write(records, id, body) {
    const me = records.note("computer"), name = nameIn(kind, body), back = !!me && body.texts === markFor(records.note("account") ?? "") && body.from === me;
    if (!me) return void records.put(kind, id, body, body.project);
    const { texts, from, taken, ...value } = body, before = records.words(kind, body.project, name);
    // This computer sent it and does not have it anymore, as after a backup.
    if (back && (!before || RECORDS[kind].ahead(body, before.body))) records.setWords(kind, body.project, name, true, value);
    // A link does not make a task go further. This computer sent one that it does not know of anymore, so it takes it back. One that it knows
    // it sent was taken out here since then.
    else if (back && value.links) {
      const text = JSON.stringify(body);
      if (JSON.parse(records.note(`linked:${kind}:${id}`) || "[]")[0] !== markOf(text)) { records.setWords(kind, body.project, name, before.own, { ...before.body, links: goodLinks([...before.body.links ?? [], ...value.links]) }); noteSent(records, id, text); }
    }
    const words = records.words(kind, body.project, name);
    if (!words || !(back || body.bare)) return void records.put(kind, id, body, body.project);
    // The lessons stay in the record as they came, and the ones told here with the words, which now go with this record.
    const lessons = kind === "miss" ? { learned: value.learned } : {};
    if (kind === "miss" && RECORDS.miss.ahead(body, words.body)) records.setWords(kind, body.project, name, words.own, { ...words.body, at: body.at });
    records.put(kind, id, { ...withWords(kind, bare(kind, value), words.body), ...lessons, ...(taken ? { taken } : {}) }, body.project);
  },
  check, name: (body) => body.title, needs: () => [] });
Object.assign(KINDS, { run: record("run", cleanRun), miss: record("miss", cleanMiss) });
const isRecord = (kind) => Object.hasOwn(RECORDS, kind);
/** What others need is deleted after what needs it, so a place that looks in between sees nothing left alone. */
const LAST = ["miss", "run", "lesson", "flow", "project", "member"];
export const isKind = (kind) => Object.hasOwn(KINDS, kind);
/** What is wrong with a shared text, or nothing. It is asked wherever one arrives, so a broken one never gets in. */
export function faultIn(kind, text) {
  if (Buffer.byteLength(text) > BIGGEST) return "it is too big";
  try { KINDS[kind].check(JSON.parse(text)); return ""; } catch (error) { return error instanceof TypeError || error instanceof SyntaxError ? "it is not whole" : error.message; }
}

/** `connect` gives `{ account, exchange, ...about }`, or nothing when this place is not connected. `starters` has the
    flows every Studio starts with, by id, and `untouched` their marks, in this version and before: while nobody edited one, it
    gives way to what the account has. `passing` is for the server on the web, which starts empty every time, so these flows are
    not something the person has until they make something. */
export function createSync({ records, freeId, adopt = () => {}, connect, untouched, starters, runs = () => false, passing = false, place = "this computer" }) {
  // Whether the texts of what ran here in a project may go. The yes counts for one account and one login, and is looked up each time
  // something is read or written together. The numbers go without it.
  const nobody = () => false, yesOf = (link) => `${link.account} ${link.login ?? ""}`;
  const chosen = (link, projects) => (projects.length ? `${yesOf(link)} ${JSON.stringify(projects)}` : "");
  /** What the person said for this account and login: "all", or the projects they chose, after the account and the login in the same note.
      One note, so whatever ends a yes ends them all, and an earlier version, which compares the whole note, reads the choice of some as a no. */
  function said(link) {
    const note = records.note("texts") ?? "", all = yesOf(link);
    if (note === all) return "all";
    if (!note.startsWith(`${all} [`)) return [];
    try { return JSON.parse(note.slice(all.length + 1)).filter((id) => isId(id) && records.get("project", id)); } catch { return []; }
  }
  let yes = nobody, looked;
  /** The yes for a project ends with the project, here or elsewhere, so it does not count when the project comes back. `gone` is one that goes now. */
  function look(link, gone) {
    const ours = !passing && !!link && records.note("account") === link.account, found = ours ? said(link) : [], mine = found === "all" ? found : found.filter((id) => id !== gone);
    looked = link; yes = (project) => mine === "all" || mine.includes(project);
    if (ours && mine !== "all" && records.note("texts")?.startsWith(`${yesOf(link)} [`)) records.setNote("texts", chosen(link, mine));
  }
  const current = (kind, id) => { const found = records.get(kind, id); return found && KINDS[kind].read(found, records, yes); };
  /** What this place now knows of the shared copy: the number, a mark of the text, and who of the team it names. */
  function known(kind, id, seq, body) {
    records.setMark(kind, id, seq, markOf(body));
    if (body === null || !["flow", "project"].includes(kind)) return;
    const team = [...new Set(KINDS[kind].needs(JSON.parse(body), records, id).flatMap(([other, member]) => (other === "member" && member ? member : [])))].join(" ");
    if (team || records.note(`team:${kind}:${id}`)) records.setNote(`team:${kind}:${id}`, team);
  }
  // Only the ones that came ready, by their ids: the person can make one just like them in "New flow". And a project that uses one
  // makes it something the person has, or a repository that runs it (`runs`).
  const isUntouched = ({ kind, id, body }) => kind === "flow" && Object.hasOwn(starters, id) && untouched.includes(markOf(body)) && !records.mark(kind, id) && !records.list("project").some(({ body }) => follows(body, id)) && !runs(id);
  /** These leave when the account has flows. Nobody deleted them, so nothing about it goes up. */
  function giveWay() {
    for (const { id } of records.list("flow")) if (isUntouched({ kind: "flow", id, body: current("flow", id) })) { KINDS.flow.remove(records, id); records.remove("flow", id); records.setNote(`gave-way:${id}`, "1"); }
  }
  const nameOf = (kind, id) => { try { return `"${KINDS[kind].name(JSON.parse(current(kind, id)))}"`; } catch { return "Something"; } };
  let problem = "", retry = false, size = 0, arrivals = 0;

  /** What ran in a project goes with it, also when it was not here yet as the project was deleted, or an earlier version deleted it. */
  function sweep() {
    // Suggestions never leave this computer, and go with their project too.
    for (const kind of [...Object.keys(RECORDS), "suggestion"]) for (const { id, parent } of records.list(kind)) if (!records.get("project", parent) && records.last("project", parent)) records.remove(kind, id, records.last("project", parent).updatedAt);
  }
  /** What is different from the last time. `aside` is what could not go up in this run, and `met` says if the account answered already. */
  function changedHere(aside, met) {
    const changes = [], here = new Set(), waiting = [];
    size = 0;
    // On the web everything comes from the account, where the place that deleted a project cleans up.
    if (!passing) sweep();
    for (const kind of Object.keys(KINDS)) for (const record of records.list(kind)) {
      const key = `${kind}:${record.id}`, change = { kind, id: record.id, body: KINDS[kind].read(record, records, yes) }, before = records.mark(kind, record.id);
      here.add(key); size += passing ? sizeOf(kind, change.body) : 0;
      if (aside.has(key) || markOf(change.body) === before?.mark) continue;
      // An earlier version took it whole from another computer. That one takes its texts out of the account, and the server gives none out.
      if (!passing && isRecord(kind) && before && before.mark === markOf(JSON.stringify(record.body)) && !records.words(kind, record.body.project, nameIn(kind, record.body))?.own) { records.setMark(kind, record.id, before.seq, markOf(change.body)); continue; }
      // The account had who was seen in this one already, and an earlier version on this computer took it out. It would do so each time.
      if (!passing && before && before.mark === records.note(`seen:${key}`) && before.mark === markOf(unheard(change.body))) { records.setMark(kind, record.id, before.seq, markOf(change.body)); continue; }
      // The same for links. The note has the mark of this text, and of how earlier versions write it.
      const [linked, ...without] = !passing && before && kind === "run" ? JSON.parse(records.note(`linked:${key}`) || "[]") : [];
      if (linked === markOf(change.body) && without.includes(before.mark)) { records.setMark(kind, record.id, before.seq, linked); continue; }
      // An earlier version on this computer writes the record again without the rest of a long text, and sends that. It passes on what the
      // record has, so the record gets all of it again too, or each one would answer the other for ever.
      if (!passing && kind === "run" && change.body.includes('"more":"')) { const { texts, from, ...all } = JSON.parse(change.body); if (from === records.note("computer")) records.put(kind, record.id, all, record.parent); }
      // The account may have flows, and then these are not needed.
      if (isUntouched(change) && (passing || !met)) waiting.push({ ...change, base: 0 });
      else if (Buffer.byteLength(change.body) > BIGGEST) { aside.set(key, `${nameOf(kind, record.id)} is too big to keep in your account`); if (passing) throw new Error(aside.get(key)); }
      else changes.push({ ...change, base: before?.seq ?? 0 });
    }
    const deleted = (kind, id, base) => ({ kind, id, base, body: null, at: records.last(kind, id)?.updatedAt });
    const gone = records.marks().filter(({ kind, id, mark }) => mark && !here.has(`${kind}:${id}`)).map(({ kind, id, seq }) => deleted(kind, id, seq));
    // Deleted before this place had an account: another computer has the same flow untouched, and would bring it back.
    const early = Object.keys(starters).filter((id) => records.last("flow", id) && !here.has(`flow:${id}`) && !records.mark("flow", id) && !records.note(`gave-way:${id}`)).map((id) => deleted("flow", id, 0));
    gone.push(...early);
    // From the first thing the person makes or deletes on the web, the flows they started with are theirs too.
    if (passing && (changes.length || early.length)) changes.push(...waiting);
    // A teammate who left waits while a flow or project that could not go up still names them in the shared copy.
    const held = (member) => [...aside.keys()].some((key) => (records.note(`team:${key}`) ?? "").split(" ").includes(member));
    const late = gone.filter(({ kind, id }) => !aside.has(`${kind}:${id}`) && !(kind === "member" && held(id)) && !(kind === "lesson" && held(records.last(kind, id)?.parent))).sort((a, b) => LAST.indexOf(a.kind) - LAST.indexOf(b.kind));
    if (passing) {
      const all = [...changes, ...late];
      // Too many for one write. The edits go first, because only they may not fit, and then the lessons that were deleted:
      // without them everything else still fits together.
      const lessons = late.filter(({ kind }) => kind === "lesson");
      if (all.length > WHOLE_MANY && all.length - lessons.length < WHOLE_MANY) return changes.length ? changes : lessons.slice(0, WHOLE_MANY);
      if (all.length > WHOLE_MANY || all.reduce((sum, { body }) => sum + (body?.length ?? 0), 0) > WHOLE) throw new Error("This change is too big to save here at once");
      return all;
    }
    // An edit goes before a deletion, which may count on it.
    let sum = 0;
    return (changes.length ? changes : late).filter(({ body }, at) => (sum += Buffer.byteLength(body ?? "")) <= AT_ONCE && at < MANY);
  }

  /** The version from here, beside the shared one that takes its place. */
  function keepCopy(kind, id, body) {
    // Two places used the same room for different things, so the one from here gets another.
    if (isRecord(kind)) { KINDS[kind].write(records, freeId(kind, kind), JSON.parse(body)); return; }
    // On the web nothing is kept beside, so the person chooses there and then.
    if (passing) throw new Conflict("This was changed somewhere else at the same time");
    const copy = freeId(kind, kind), value = JSON.parse(body), named = (name) => `${name.slice(0, 170)} (from ${place})`;
    if (kind === "flow") KINDS.flow.write(records, copy, { ...value, flow: { ...value.flow, name: named(value.flow.name) } });
    else if (kind === "member") KINDS.member.write(records, copy, { ...value, name: named(value.name) });
    else if (kind === "lesson") KINDS.lesson.write(records, copy, value);
    // Two projects for one folder make no sense, so the person chooses in Studio.
    else records.put("kept", freeId("kept", id), { kind, id, value });
  }

  /** The person took the texts out of the account on the web. It counts once, for every yes from before. */
  function hear(kind, id, body) {
    if (!body.taken) return;
    const heard = JSON.parse(records.note("taken") ?? "[]"), here = records.get(kind, id);
    // What went on here goes up in place of this one, and has to tell the others too.
    if (here && RECORDS[kind].same(here.body, body) && !heard.includes(body.taken)) records.put(kind, id, { ...here.body, taken: body.taken }, here.parent);
    if (heard.includes(body.taken)) return;
    records.setNote("taken", JSON.stringify([...heard, body.taken].slice(-50))); records.setNote("texts", ""); yes = nobody;
  }
  /** Returns true when something here changed. `sent` is what went up before and never got an answer. */
  function settle({ kind, id, seq, body, at }, sent) {
    const before = records.mark(kind, id), mine = current(kind, id);
    if (seq && before?.seq >= seq) return false;
    // Something broken does not come in, and does not hold the rest. If it is whole here, this one goes up in its place.
    if (body !== null && faultIn(kind, body)) { records.setMark(kind, id, seq, ""); return false; }
    // The person took the texts out of the account, for every computer.
    if (!passing && isRecord(kind) && body !== null) hear(kind, id, JSON.parse(body));
    if (!passing && kind === "project" && body === null) look(looked, id);
    known(kind, id, seq, body);
    const went = !!sent[`${kind}:${id}`]?.includes(markOf(body));
    if (went && !passing && kind === "run" && body) noteSent(records, id, body);
    if (mine === body) return false;
    const edited = markOf(mine) !== (before?.mark ?? ""), first = kind === "flow" && !before;
    // What ran leaves with its project, or when there is too much of it. While the project is here, it was deleted only elsewhere, and
    // what ran stays with it. When the project goes too, `sweep` takes the rest.
    if (body === null && isRecord(kind) && !passing && records.get("project", records.last(kind, id)?.parent) && records.list(kind).length <= RECORDS[kind].most) return false;
    if (edited) {
      // This is what went up from here the last time, and the answer was lost. What was edited since then goes up next.
      if (went) return false;
      if (first && mine !== null && untouched.includes(markOf(mine))) { /* nobody edited it here */ }
      else if (isRecord(kind) && body !== null) {
        const here = mine && JSON.parse(mine), other = JSON.parse(body);
        if (here && RECORDS[kind].same(here, other)) { if (RECORDS[kind].ahead(here, other)) return false; }
        else if (here) keepCopy(kind, id, mine);
      } else if (kind === "project" && body === null) { cameBack(id, at); return false; }
      else if (body === null || (first && mine !== null && untouched.includes(markOf(body)))) return false; // edited here, and deleted or never edited there: this one goes up
      else if (mine !== null) keepCopy(kind, id, mine);
    }
    if (body !== null) KINDS[kind].write(records, id, JSON.parse(body));
    else { KINDS[kind].remove?.(records, id, at); records.remove(kind, id, at); }
    return true;
  }

  /** A project that was deleted elsewhere and edited here stays, and so do the lessons that were deleted with it. */
  function cameBack(project, time) {
    for (const { id, parent, body } of time ? records.deletedAt("lesson", time) : []) if (body.project === project && records.get("member", parent)) revive("lesson", id);
  }
  /** Brings something deleted back as it was. */
  function revive(kind, id) {
    const { body, parent, updatedAt } = records.last(kind, id);
    if (kind === "flow") KINDS.flow.write(records, id, { flow: body, agents: [...body.steps.flatMap((step) => step.agents), ...body.bench].map((agent) => records.last("agent", `${id}/${agent}`).body) });
    else if (kind === "lesson") records.put(kind, id, body, parent);
    else KINDS[kind].write(records, id, body);
    return updatedAt;
  }
  /** An edit wins over a deletion, so what it needs comes back too, from what this place still remembers. */
  function mend() {
    // Nothing leaves while this runs, so each thing is read once, and looked up once however many need it. `back` is what came
    // back and was not looked at yet, and `own` the flows of each project that were deleted at one moment.
    const times = new Set(), seen = new Set(), back = Object.fromEntries(Object.keys(KINDS).map((kind) => [kind, []])), own = new Map();
    const bring = (kind, id) => { back[kind].push(id); return revive(kind, id); };
    const ownFlows = (project, time) => {
      if (!own.has(time)) {
        const found = new Map();
        for (const { id, body } of records.deletedAt("flow", time)) if (body.project) { if (!found.has(body.project)) found.set(body.project, []); found.get(body.project).push(id); }
        own.set(time, found);
      }
      return (own.get(time).get(project) ?? []).filter((id) => !records.get("flow", id));
    };
    for (let all = true; all || Object.values(back).some((ids) => ids.length); all = false) for (const kind of Object.keys(KINDS)) {
      const ids = back[kind].splice(0).sort();
      for (const record of all ? records.list(kind) : ids.map((id) => records.get(kind, id))) for (const [other, id] of KINDS[kind].needs(JSON.parse(KINDS[kind].read(record, records)), records, record.id)) {
        if (!id || seen.has(`${other}:${id}`)) continue;
        seen.add(`${other}:${id}`);
        if (records.get(other, id) || !records.last(other, id)) continue;
        const time = bring(other, id);
        times.add(time);
        if (other === "project") for (const flow of ownFlows(id, time)) bring("flow", flow);
      }
    }
    // The lessons deleted together with them too. Not what was deleted for another reason: a lesson does not bring a project back.
    for (const time of times) for (const { id, parent, body: { project } } of records.deletedAt("lesson", time)) if (records.get("member", parent) && (!project || records.get("project", project))) revive("lesson", id);
    // Each side may have deleted the other one's last flow. This one comes ready in every version.
    if (!records.list("flow").some(({ body }) => !body.project)) KINDS.flow.write(records, "toscanini-flow", JSON.parse(starters["toscanini-flow"]));
  }

  const forget = (account, copy = "") => { records.forgetMarks(); records.setNote("copy", copy); records.setNote("account", account); records.setNote("since", "0"); records.setNote("sent", "{}"); };
  /** True when what is here was with another account, and the person did not say yet that this one may have it. */
  const isOther = (link) => !passing && !!link && !!records.note("account") && records.note("account") !== link.account;

  async function run() {
    const link = connect();
    if (!link) { problem = ""; retry = false; return; }
    if (isOther(link)) throw Object.assign(new Error("what is here was synced with another account. Run toscanini logout, and then toscanini login to choose"), { final: true });
    if (records.note("account") !== link.account) records.together(() => forget(link.account));
    // An earlier version on this computer passes by the kinds it does not know, and may enter another account or see that this one
    // started over. So what this version heard has its own number, which counts only for the same kinds and the same copy.
    const heardAs = () => `${Object.keys(KINDS).join(" ")}|${records.note("account")}|${records.note("copy") ?? ""}|`;
    const heard = () => { const note = records.note("heard") ?? ""; return note.startsWith(heardAs()) ? Number(note.slice(heardAs().length)) : 0; };
    if (!heard() && records.note("heard")) records.together(() => records.forgetRunMarks());
    const aside = new Map();
    let asked = false, met = false;
    for (let round = 0; round < 50; round += 1) {
      const since = Number(records.note("since") ?? 0), before = JSON.parse(records.note("sent") ?? "{}"), changes = records.together(() => {
        look(link);
        if (!passing && !records.note("computer")) records.setNote("computer", `c-${randomBytes(8).toString("hex")}`);
        adopt(true);
        met ||= since > 0;
        const found = changedHere(aside, met);
        // Before any text goes, this computer hears whether the person took them out on the web.
        if (!asked && found.some(({ kind, body }) => { const { texts, project } = isRecord(kind) && body ? JSON.parse(body) : {}; return texts && yes(project); })) { asked = true; return []; }
        if (found.length) records.setNote("sent", JSON.stringify({ ...before, ...Object.fromEntries(found.map(({ kind, id, body }) => [`${kind}:${id}`, [...new Set([...(before[`${kind}:${id}`] ?? []), markOf(body)])].slice(-50)])) }));
        return found;
      });
      const { done, things, full = [], wrong = [], seq: latest, copy } = await link.exchange(Math.min(since, heard()), changes), same = records.note("copy");
      // The shared copy started over, so this place tells it everything again.
      if (latest < since || (since && copy && same && copy !== same)) {
        // On the web what is here came from the shared copy, so it would bring back an account that was deleted.
        if (passing) throw Object.assign(new Error("This account started over. Reload the page"), { stale: true });
        records.together(() => forget(link.account, copy));
        met = false;
        continue;
      }
      for (const { kind, id } of full) aside.set(`${kind}:${id}`, `${nameOf(kind, id)} does not fit in your account. Remove something first`);
      for (const { kind, id, fault } of wrong) aside.set(`${kind}:${id}`, `${nameOf(kind, id)} could not be kept: ${fault}`);
      if (passing && !aside.size && done.length < changes.length) throw new Conflict("This was changed somewhere else at the same time");
      if (passing && aside.size) throw new Error([...aside.values()][0]);
      records.together(() => {
        look(link);
        if (copy) records.setNote("copy", copy);
        const sent = new Map(changes.map((change) => [`${change.kind}:${change.id}`, change.body]));
        // What was edited while the answer was on its way is different from what was sent, so it goes up in the next round.
        for (const { kind, id, seq } of done) {
          const body = sent.get(`${kind}:${id}`);
          known(kind, id, seq, body);
          if (!passing && kind === "run" && body) noteSent(records, id, body);
        }
        const news = things.filter(({ kind }) => isKind(kind)).sort((a, b) => a.seq - b.seq).filter((thing) => settle(thing, before));
        if (news.length) { arrivals += 1; touch(); }
        records.setNote("since", String(Math.max(since, ...things.map(({ seq }) => seq))));
        records.setNote("sent", "{}"); records.setNote("heard", `${heardAs()}${records.note("since")}`);
        // Only for a flow from another place. The first ones of this person, sent in this run, take nothing away.
        const fromHere = ({ kind, id, body }) => sent.get(`${kind}:${id}`) === body || before[`${kind}:${id}`]?.includes(markOf(body));
        if (!since && things.some((thing) => thing.kind === "flow" && thing.body !== null && !fromHere(thing) && records.get("flow", thing.id) && !records.get("flow", thing.id).body.project)) giveWay();
        met = true;
        if (things.length || changes.some(({ body }) => body === null)) mend();
      });
      if (!records.together(() => { look(link); return changedHere(aside, met); }).length) break;
    }
    const reasons = [...aside.values()];
    problem = reasons.length > 1 ? `${reasons[0]}, and ${reasons.length - 1} more` : reasons[0] ?? ""; retry = false;
  }

  /** What is here is not what it was. On the web the number of the account says so, also after the server started over. */
  const touch = () => { if (!passing) records.setNote("changed", String(Math.max(Date.now(), changed() + 1))); };
  const changed = () => Number(records.note(passing ? "since" : "changed") ?? 0);
  let last = Promise.resolve(), waiting = null;
  return {
    /** One at a time. Whoever asks while one runs shares the next one, which sees everything written until it starts. */
    now() {
      waiting ??= last.then(async () => { waiting = null; try { await run(); } catch (error) { problem = error.message; retry = !error.final; throw error; } });
      last = waiting.catch(() => {});
      return waiting;
    },
    /** For a page that heard the number of the account is now `seq`. What came from here, or is here already, needs no new trip. */
    async upTo(seq) { await last; if (Number(records.note("since") ?? 0) < seq) await this.now().catch(() => {}); return this.status(); },
    /** How much there is here on the web, the last time it was read, counted as the account does. */
    size: () => size,
    touch,
    /** Grows when something came from elsewhere. */
    arrivals: () => arrivals,
    /** The choice of the person for what ran on this computer. Off is also a choice, so nobody asks again. On the web it takes out what is
        there, and tells the computers to stop. With a `project` it is only for that one. Without it, for all, also the ones chosen before. */
    texts(on, project) {
      const link = connect(), one = project !== undefined;
      if (!link || (passing && (on || one))) throw new Error(passing ? "This is turned on where the tasks run" : "This computer is not connected to an account");
      const taken = `t-${Date.now().toString(36)}-${randomBytes(8).toString("hex")}`;
      records.together(() => {
        if (one) {
          // Only no project at all means all of them, so one that is not here is never taken for that.
          if (typeof project !== "string" || !records.get("project", project)) throw new Error("Studio has no such project");
          const before = said(link);
          if (before === "all" && !on) throw new Error("The texts of all projects go. Turn that off first, and then turn on the ones you want");
          if (before === "all") return;
          records.setNote("texts", chosen(link, [...before.filter((id) => id !== project), ...(on ? [project] : [])])); records.setNote("told", link.account);
        } else if (!passing) { records.setNote("texts", on ? yesOf(link) : ""); records.setNote("told", link.account); }
        else {
          // What has no texts is marked too: the ones with texts may leave the account before some computer hears of this. The texts go out
          // first, and the rest as far as it fits in one write.
          const all = Object.keys(RECORDS).flatMap((kind) => records.list(kind).map((record) => ({ ...record, kind }))).sort((a, b) => !!b.body.texts - !!a.body.texts);
          let sum = 0;
          for (const [at, { kind, id, parent, body }] of all.entries()) {
            const marked = { ...bare(kind, body), taken };
            sum += JSON.stringify(marked).length;
            if (body.texts || (at < WHOLE_MANY - 1 && sum < WHOLE - BIGGEST)) records.put(kind, id, marked, parent);
          }
        }
        touch();
      });
    },
    pass: async () => (await connect()?.pass?.()) ?? null,
    /** Whether what is here was with another account, and the yes of the person to put it in this one too. */
    other: () => isOther(connect()),
    accept: () => { const link = connect(); if (link) records.together(() => forget(link.account)); },
    /** `retry` is true when trying again may be enough. `texts` is the yes for all projects, and `textsOf` has the ones with their own. */
    status() { const { exchange, account, login, pass, ...about } = connect() ?? {}, mine = exchange && !passing ? said({ account, login }) : []; return { on: !!exchange, ...about, ...(exchange && !passing ? { texts: mine === "all", textsOf: mine === "all" ? [] : mine, told: records.note("told") === account } : {}), changed: changed(), problem, retry }; },
  };
}
