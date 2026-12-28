// Keeps Studio in one place equal to the shared copy (hub.mjs). It works the same on a computer and on the server on the web:
// send what changed here since the last time, take what changed elsewhere, and never throw away an edit.
//
// Flows (with their agents), teammates, lessons and projects travel. Where a project is on this computer does not.
//
//   changed only here        goes up
//   changed only elsewhere   comes down
//   changed in both          the shared one stays, and the one from here becomes a copy with its own name
//   deleted and edited       the edit wins, and what it needs comes back with it

import { createHash } from "node:crypto";
import { applyChanges } from "./changes.mjs";
import { cleanFlow, cleanLesson, cleanMember, cleanProject, isId } from "./flow.mjs";

/** What was changed here was also changed somewhere else, and only the person can choose. */
export class Conflict extends Error {}

const BIGGEST = 900_000; // Firestore keeps up to 1 MiB in a document
const AT_ONCE = 1_000_000;
const markOf = (body) => (body === null ? "" : createHash("sha256").update(body).digest("base64url"));

export const flowBody = (flow, agents) => JSON.stringify({ flow, agents });
/** The flow of a shared text, with its agents in their places, or an error that says what is wrong. */
function wholeFlow({ flow, agents }) {
  const all = new Map(agents.map((agent) => [agent.id, agent])), pick = (ids) => ids.flatMap((id) => all.get(id) ?? []);
  if (all.size > 200 || all.size !== agents.length) throw new Error("its agents do not fit");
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
    remove(records, id) { for (const { id: agent } of records.list("agent", id)) records.remove("agent", agent); },
    check: wholeFlow, name: ({ flow }) => flow.name,
    needs: ({ flow, agents }) => [["project", flow.project], ...agents.map(({ member }) => ["member", member])],
  },
  project: {
    read: ({ body }) => JSON.stringify(body),
    write(records, id, body) {
      records.put("project", id, body);
      // When it comes back after a deletion, it goes to the folder it had here, if no other project took it.
      const folder = records.last("folder", id);
      if (folder && !records.get("folder", id) && !records.list("folder").some((other) => other.body.path === folder.body.path)) records.put("folder", id, folder.body);
    },
    remove: (records, id) => records.remove("folder", id),
    check: cleanProject, name: (body) => body.name,
    needs: ({ flow, base, changes }) => [["flow", flow], ...[base, applyChanges(base, changes)].flatMap((flow) => [...flow.steps.flatMap((step) => step.agents), ...flow.bench]).map(({ member }) => ["member", member])],
  },
  lesson: {
    read: ({ parent, body }) => JSON.stringify({ member: parent, lesson: body }), write: (records, id, { member, lesson }) => records.put("lesson", id, lesson, member),
    check({ member, lesson }) { cleanLesson(lesson.text); if (!isId(member) || typeof lesson.addedAt !== "string" || !(lesson.project === "" || isId(lesson.project))) throw new Error("it is not whole"); },
    name: () => "A lesson", needs: ({ member, lesson }) => [["member", member], ["project", lesson.project]],
  },
};
export const isKind = (kind) => Object.hasOwn(KINDS, kind);
/** What is wrong with a shared text, or nothing. It is asked wherever one arrives, so a broken one never gets in. */
export function faultIn(kind, text) {
  if (Buffer.byteLength(text) > BIGGEST) return "it is too big";
  try { KINDS[kind].check(JSON.parse(text)); return ""; } catch (error) { return error instanceof TypeError || error instanceof SyntaxError ? "it is not whole" : error.message; }
}

/** `connect` gives `{ account, exchange, ...about }`, or nothing when this place is not connected. `untouched` is the flow every
    Studio starts with, as text, and `starter` its id: while nobody edited it, it gives way to the shared one. `passing` is for the
    server on the web, which starts empty every time, so that flow is not something the person has until they make something. */
export function createSync({ records, freeId, connect, untouched, starter, passing = false, place = "this computer" }) {
  const current = (kind, id) => { const found = records.get(kind, id); return found && KINDS[kind].read(found, records); };
  const isUntouched = ({ kind, id, body }) => kind === "flow" && body === untouched && !records.mark(kind, id);
  const nameOf = (kind, id) => { try { return `"${KINDS[kind].name(JSON.parse(current(kind, id)))}"`; } catch { return "Something"; } };
  let problem = "", retry = false;

  /** What is different from the last time. `aside` is what could not go up in this run. */
  function changedHere(aside) {
    const changes = [], here = new Set(), waiting = [];
    for (const kind of Object.keys(KINDS)) for (const record of records.list(kind)) {
      const key = `${kind}:${record.id}`, change = { kind, id: record.id, body: KINDS[kind].read(record, records) }, before = records.mark(kind, record.id);
      here.add(key);
      if (aside.has(key) || markOf(change.body) === before?.mark) continue;
      if (passing && isUntouched(change)) waiting.push({ ...change, base: 0 });
      else if (Buffer.byteLength(change.body) > BIGGEST) aside.set(key, `${nameOf(kind, record.id)} is too big to keep in your account`);
      else changes.push({ ...change, base: before?.seq ?? 0 });
    }
    // From the first thing the person makes on the web, the flow they started with is theirs too.
    if (changes.length) changes.push(...waiting);
    for (const { kind, id, seq, mark } of records.marks()) if (mark && !here.has(`${kind}:${id}`) && !aside.has(`${kind}:${id}`)) changes.push({ kind, id, base: seq, body: null });
    let size = 0;
    return changes.filter(({ body }, at) => (size += Buffer.byteLength(body ?? "")) <= AT_ONCE && at < 200);
  }

  /** The version from here, beside the shared one that takes its place. */
  function keepCopy(kind, id, body) {
    // On the web nothing is kept beside, so the person chooses there and then.
    if (passing) throw new Conflict("This was changed somewhere else at the same time");
    const copy = freeId(kind, kind), value = JSON.parse(body), named = (name) => `${name.slice(0, 170)} (from ${place})`;
    if (kind === "flow") KINDS.flow.write(records, copy, { ...value, flow: { ...value.flow, name: named(value.flow.name) } });
    else if (kind === "member") KINDS.member.write(records, copy, { ...value, name: named(value.name) });
    else if (kind === "lesson") KINDS.lesson.write(records, copy, value);
    // Two projects for one folder make no sense, so the person chooses in Studio.
    else records.put("kept", id, { kind, id, value });
  }

  /** Returns true when something here changed. `sent` is what went up before and never got an answer. */
  function settle({ kind, id, seq, body }, sent) {
    const before = records.mark(kind, id), mine = current(kind, id);
    if (seq && before?.seq >= seq) return false;
    // Something broken does not come in, and does not hold the rest. If it is whole here, this one goes up in its place.
    if (body !== null && faultIn(kind, body)) { records.setMark(kind, id, seq, ""); return false; }
    records.setMark(kind, id, seq, markOf(body));
    if (mine === body) return false;
    const edited = markOf(mine) !== (before?.mark ?? ""), first = kind === "flow" && !before;
    if (edited) {
      // This is what went up from here the last time, and the answer was lost. What was edited since then goes up next.
      if (sent[`${kind}:${id}`] === markOf(body)) return false;
      if (first && mine === untouched) { /* nobody edited it here */ }
      else if (body === null || (first && mine !== null && body === untouched)) return false; // edited here, and deleted or never edited there: this one goes up
      else if (mine !== null) keepCopy(kind, id, mine);
    }
    if (body !== null) KINDS[kind].write(records, id, JSON.parse(body));
    else { KINDS[kind].remove?.(records, id); records.remove(kind, id); }
    return true;
  }

  /** An edit wins over a deletion, so what it needs comes back too, from what this place still remembers. */
  function mend() {
    for (let again = true; again;) {
      again = false;
      for (const kind of Object.keys(KINDS)) for (const record of records.list(kind)) for (const [other, id] of KINDS[kind].needs(JSON.parse(KINDS[kind].read(record, records)))) {
        if (!id || records.get(other, id) || !records.last(other, id)) continue;
        const { body } = records.last(other, id);
        KINDS[other].write(records, id, other === "flow" ? { flow: body, agents: [...body.steps.flatMap((step) => step.agents), ...body.bench].map((agent) => records.last("agent", `${id}/${agent}`).body) } : body);
        again = true;
      }
    }
    // Each side may have deleted the other one's last flow. The one that comes ready is the same everywhere.
    if (!records.list("flow").some(({ body }) => !body.project)) KINDS.flow.write(records, starter, JSON.parse(untouched));
  }

  const forget = (account) => { records.forgetMarks(); records.setNote("account", account); records.setNote("since", "0"); records.setNote("sent", "{}"); };
  /** True when what is here was with another account, and the person did not say yet that this one may have it. */
  const isOther = (link) => !passing && !!link && !!records.note("account") && records.note("account") !== link.account;

  async function run() {
    const link = connect();
    if (!link) { problem = ""; retry = false; return; }
    if (isOther(link)) throw Object.assign(new Error("what is here was synced with another account. Run toscanini logout, and then toscanini login to choose"), { final: true });
    if (records.note("account") !== link.account) records.together(() => forget(link.account));
    const aside = new Map();
    for (let round = 0; round < 50; round += 1) {
      const since = Number(records.note("since") ?? 0), before = JSON.parse(records.note("sent") ?? "{}"), changes = records.together(() => {
        const found = changedHere(aside);
        if (found.length) records.setNote("sent", JSON.stringify({ ...before, ...Object.fromEntries(found.map(({ kind, id, body }) => [`${kind}:${id}`, markOf(body)])) }));
        return found;
      });
      const { done, things, full = [], wrong = [], seq: latest } = await link.exchange(since, changes);
      // The shared copy started over, so this place tells it everything again.
      if (latest < since) { records.together(() => forget(link.account)); continue; }
      for (const { kind, id } of full) aside.set(`${kind}:${id}`, `${nameOf(kind, id)} does not fit in your account. Remove something first`);
      for (const { kind, id, fault } of wrong) aside.set(`${kind}:${id}`, `${nameOf(kind, id)} could not be kept: ${fault}`);
      records.together(() => {
        const sent = new Map(changes.map((change) => [`${change.kind}:${change.id}`, change.body]));
        // What was edited while the answer was on its way is different from what was sent, so it goes up in the next round.
        for (const { kind, id, seq } of done) records.setMark(kind, id, seq, markOf(sent.get(`${kind}:${id}`)));
        const news = things.filter(({ kind }) => isKind(kind)).sort((a, b) => a.seq - b.seq).filter((thing) => settle(thing, before));
        // The number of the last news, and not a count: a page compares it also after this place started over.
        if (news.length) records.setNote("changed", String(Math.max(...news.map(({ seq }) => seq))));
        records.setNote("since", String(Math.max(since, ...things.map(({ seq }) => seq))));
        records.setNote("sent", "{}");
        if (passing && !since) for (const { id } of records.list("flow")) if (isUntouched({ kind: "flow", id, body: current("flow", id) }) && records.list("flow").some(({ id: other, body }) => other !== id && !body.project)) { KINDS.flow.remove(records, id); records.remove("flow", id); }
        if (things.length || changes.some(({ body }) => body === null)) mend();
      });
      if (!records.together(() => changedHere(aside)).length) break;
    }
    const reasons = [...aside.values()];
    if (passing && reasons.length) throw new Error(reasons[0]);
    problem = reasons.length > 1 ? `${reasons[0]}, and ${reasons.length - 1} more` : reasons[0] ?? ""; retry = false;
  }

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
    pass: async () => (await connect()?.pass?.()) ?? null,
    /** Whether what is here was with another account, and the yes of the person to put it in this one too. */
    other: () => isOther(connect()),
    accept: () => { const link = connect(); if (link) records.together(() => forget(link.account)); },
    /** `retry` is true when trying again may be enough. */
    status() { const { exchange, account, pass, ...about } = connect() ?? {}; return { on: !!exchange, ...about, changed: Number(records.note("changed") ?? 0), problem, retry }; },
  };
}
