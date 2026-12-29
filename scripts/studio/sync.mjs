// Keeps Studio in one place equal to the shared copy (hub.mjs). It works the same on a computer and on the server on the web:
// send what changed here since the last time, take what changed elsewhere, and never throw away an edit.
//
// Flows (with their agents), teammates, lessons, projects, and what ran in them travel. Where a project is on this computer does not.
//
//   changed only here        goes up
//   changed only elsewhere   comes down
//   changed in both          the shared one stays, and the one from here becomes a copy with its own name
//   deleted and edited       the edit wins, and what it needs comes back with it

import { createHash } from "node:crypto";
import { applyChanges } from "./changes.mjs";
import { cleanFlow, cleanLesson, cleanMember, cleanProject, isId } from "./flow.mjs";
import { sizeOf } from "./limits.mjs";
import { cleanMiss, cleanRun, RECORDS } from "./runs.mjs";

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
      if (gone) for (const kind of ["run", "miss"]) for (const { id: record, parent, body: ran } of records.deletedAt(kind, gone)) if (parent === id) records.put(kind, record, ran, id);
      // When it comes back after a deletion, it goes to the folder it had here, if no other project took it.
      const folder = records.last("folder", id);
      if (folder && !records.get("folder", id) && !records.list("folder").some((other) => other.body.path === folder.body.path)) records.put("folder", id, folder.body);
    },
    remove: (records, id, at) => records.remove("folder", id, at),
    check: cleanProject, name: (body) => body.name,
    // In a flow only for this project, what it followed before is out of sight and does not count.
    needs: ({ flow, base, changes }, records, id) => [["flow", flow], ...(records.get("flow", flow)?.body.project === id ? [] : [base, applyChanges(base, changes)].flatMap((flow) => [...flow.steps.flatMap((step) => step.agents), ...flow.bench]).map(({ member }) => ["member", member]))],
  },
  lesson: {
    read: ({ parent, body }) => JSON.stringify({ member: parent, lesson: body }), write: (records, id, { member, lesson }) => records.put("lesson", id, lesson, member),
    check({ member, lesson }) { cleanLesson(lesson.text); if (!isId(member) || typeof lesson.addedAt !== "string" || !(lesson.project === "" || isId(lesson.project))) throw new Error("it is not whole"); },
    name: () => "A lesson", needs: ({ member, lesson }) => [["member", member], ["project", lesson.project]],
  },
};
/** What ran is a record, not something a person edits: it brings nothing back, and nobody is asked which one stays. */
const record = (kind, check) => ({ read: ({ body }) => JSON.stringify(body), write: (records, id, body) => records.put(kind, id, body, body.project), check, name: (body) => body.title, needs: () => [] });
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
export function createSync({ records, freeId, connect, untouched, starters, passing = false, place = "this computer" }) {
  const current = (kind, id) => { const found = records.get(kind, id); return found && KINDS[kind].read(found, records); };
  /** What this place now knows of the shared copy: the number, a mark of the text, and who of the team it names. */
  function known(kind, id, seq, body) {
    records.setMark(kind, id, seq, markOf(body));
    if (body === null || !["flow", "project"].includes(kind)) return;
    const team = [...new Set(KINDS[kind].needs(JSON.parse(body), records, id).flatMap(([other, member]) => (other === "member" && member ? member : [])))].join(" ");
    if (team || records.note(`team:${kind}:${id}`)) records.setNote(`team:${kind}:${id}`, team);
  }
  // Only the ones that came ready, by their ids: the person can make one just like them in "New flow". And a project that uses one
  // makes it something the person has.
  const isUntouched = ({ kind, id, body }) => kind === "flow" && Object.hasOwn(starters, id) && untouched.includes(markOf(body)) && !records.mark(kind, id) && !records.list("project").some((project) => project.body.flow === id);
  /** These leave when the account has flows. Nobody deleted them, so nothing about it goes up. */
  function giveWay() {
    for (const { id } of records.list("flow")) if (isUntouched({ kind: "flow", id, body: current("flow", id) })) { KINDS.flow.remove(records, id); records.remove("flow", id); records.setNote(`gave-way:${id}`, "1"); }
  }
  const nameOf = (kind, id) => { try { return `"${KINDS[kind].name(JSON.parse(current(kind, id)))}"`; } catch { return "Something"; } };
  let problem = "", retry = false, size = 0, arrivals = 0;

  /** What ran in a project goes with it, also when it was not here yet as the project was deleted, or an earlier version deleted it. */
  function sweep() {
    for (const kind of Object.keys(RECORDS)) for (const { id, parent } of records.list(kind)) if (!records.get("project", parent) && records.last("project", parent)) records.remove(kind, id, records.last("project", parent).updatedAt);
  }
  /** What is different from the last time. `aside` is what could not go up in this run, and `met` says if the account answered already. */
  function changedHere(aside, met) {
    const changes = [], here = new Set(), waiting = [];
    size = 0;
    // On the web everything comes from the account, where the place that deleted a project cleans up.
    if (!passing) sweep();
    for (const kind of Object.keys(KINDS)) for (const record of records.list(kind)) {
      const key = `${kind}:${record.id}`, change = { kind, id: record.id, body: KINDS[kind].read(record, records) }, before = records.mark(kind, record.id);
      here.add(key); size += passing ? sizeOf(kind, change.body) : 0;
      if (aside.has(key) || markOf(change.body) === before?.mark) continue;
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

  /** Returns true when something here changed. `sent` is what went up before and never got an answer. */
  function settle({ kind, id, seq, body, at }, sent) {
    const before = records.mark(kind, id), mine = current(kind, id);
    if (seq && before?.seq >= seq) return false;
    // Something broken does not come in, and does not hold the rest. If it is whole here, this one goes up in its place.
    if (body !== null && faultIn(kind, body)) { records.setMark(kind, id, seq, ""); return false; }
    known(kind, id, seq, body);
    if (mine === body) return false;
    const edited = markOf(mine) !== (before?.mark ?? ""), first = kind === "flow" && !before;
    // What ran leaves with its project, or when there is too much of it. While the project is here, it was deleted only elsewhere, and
    // what ran stays with it. When the project goes too, `sweep` takes the rest.
    if (body === null && isRecord(kind) && !passing && records.get("project", records.last(kind, id)?.parent) && records.list(kind).length <= RECORDS[kind].most) return false;
    if (edited) {
      // This is what went up from here the last time, and the answer was lost. What was edited since then goes up next.
      if (sent[`${kind}:${id}`]?.includes(markOf(body))) return false;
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
    let met = false;
    for (let round = 0; round < 50; round += 1) {
      const since = Number(records.note("since") ?? 0), before = JSON.parse(records.note("sent") ?? "{}"), changes = records.together(() => {
        met ||= since > 0;
        const found = changedHere(aside, met);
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
        if (copy) records.setNote("copy", copy);
        const sent = new Map(changes.map((change) => [`${change.kind}:${change.id}`, change.body]));
        // What was edited while the answer was on its way is different from what was sent, so it goes up in the next round.
        for (const { kind, id, seq } of done) known(kind, id, seq, sent.get(`${kind}:${id}`));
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
      if (!records.together(() => changedHere(aside, met)).length) break;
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
    pass: async () => (await connect()?.pass?.()) ?? null,
    /** Whether what is here was with another account, and the yes of the person to put it in this one too. */
    other: () => isOther(connect()),
    accept: () => { const link = connect(); if (link) records.together(() => forget(link.account)); },
    /** `retry` is true when trying again may be enough. */
    status() { const { exchange, account, pass, ...about } = connect() ?? {}; return { on: !!exchange, ...about, changed: changed(), problem, retry }; },
  };
}
