// Keeps Studio in one place equal to the shared copy (hub.mjs). It works the same on a computer and on the server on the web:
// send what changed here since the last time, take what changed elsewhere, and never throw away an edit.
//
// Flows (with their agents), teammates, lessons and projects travel. Where a project is on this computer does not.
//
//   changed only here        goes up
//   changed only elsewhere   comes down
//   changed in both          the shared one stays, and the one from here becomes a copy with its own name
//   deleted and edited       the edit wins

import { createHash } from "node:crypto";

const BIGGEST = 900_000; // Firestore keeps up to 1 MiB in a document
const AT_ONCE = 2_000_000;
const markOf = (body) => (body === null ? "" : createHash("sha256").update(body).digest("base64url"));

export const flowBody = (flow, agents) => JSON.stringify({ flow, agents });
/** Each kind as one text, and how that text gets back into the records. */
const KINDS = {
  member: { read: ({ body }) => JSON.stringify(body), write: (records, id, body) => records.put("member", id, body) },
  flow: {
    read({ id, body: { rev, ...flow } }, records) { return flowBody(flow, records.list("agent", id).map(({ body }) => body)); },
    write(records, id, { flow, agents }) {
      records.put("flow", id, { ...flow, rev: (records.get("flow", id)?.body.rev ?? 0) + 1 });
      for (const agent of agents) records.put("agent", `${id}/${agent.id}`, agent, id);
      for (const { id: agent, body } of records.list("agent", id)) if (!agents.some((other) => other.id === body.id)) records.remove("agent", agent);
    },
    remove(records, id) { for (const { id: agent } of records.list("agent", id)) records.remove("agent", agent); },
  },
  project: { read: ({ body }) => JSON.stringify(body), write: (records, id, body) => records.put("project", id, body), remove: (records, id) => records.remove("folder", id) },
  lesson: { read: ({ parent, body }) => JSON.stringify({ member: parent, lesson: body }), write: (records, id, { member, lesson }) => records.put("lesson", id, lesson, member) },
};
export const isKind = (kind) => Object.hasOwn(KINDS, kind);

/** `connect` gives `{ account, exchange, ...about }`, or nothing when this place is not connected. `untouched` is the flow every
    Studio starts with, as text: while nobody edited it, it gives way to the shared one. `passing` is for the server on the web,
    which starts empty every time, so that flow is not something the person has. */
export function createSync({ records, freeId, connect, untouched, passing = false, place = "this computer" }) {
  const current = (kind, id) => { const found = records.get(kind, id); return found && KINDS[kind].read(found, records); };
  const isUntouched = ({ kind, id, body }) => kind === "flow" && body === untouched && !records.mark(kind, id);
  let problem = "", tooBig = [];

  function changedHere() {
    const changes = [], here = new Set();
    for (const kind of Object.keys(KINDS)) for (const record of records.list(kind)) {
      const change = { kind, id: record.id, body: KINDS[kind].read(record, records) }, before = records.mark(kind, record.id);
      here.add(`${kind}:${record.id}`);
      if (markOf(change.body) !== before?.mark && !(passing && isUntouched(change))) changes.push({ ...change, base: before?.seq ?? 0 });
    }
    for (const { kind, id, seq, mark } of records.marks()) if (mark && !here.has(`${kind}:${id}`)) changes.push({ kind, id, base: seq, body: null });
    tooBig = changes.filter(({ body }) => Buffer.byteLength(body ?? "") > BIGGEST);
    let size = 0;
    return changes.filter((change) => !tooBig.includes(change)).filter(({ body }, at) => (size += Buffer.byteLength(body ?? "")) <= AT_ONCE && at < 200);
  }

  /** The version from here, beside the shared one that takes its place. */
  function keepCopy(kind, id, body) {
    const copy = freeId(kind, kind), value = JSON.parse(body), named = (name) => `${name.slice(0, 170)} (from ${place})`;
    if (kind === "flow") KINDS.flow.write(records, copy, { ...value, flow: { ...value.flow, name: named(value.flow.name) } });
    else if (kind === "member") KINDS.member.write(records, copy, { ...value, name: named(value.name) });
    else if (kind === "lesson") KINDS.lesson.write(records, copy, value);
    // Two projects for one folder make no sense, so this one only stays in the database.
    else records.put("kept", copy, { kind, id, value });
  }

  /** Returns true when something here changed. */
  function settle({ kind, id, seq, body }) {
    const before = records.mark(kind, id), mine = current(kind, id);
    if (seq && before?.seq >= seq) return false;
    records.setMark(kind, id, seq, markOf(body));
    if (mine === body) return false;
    if (markOf(mine) !== (before?.mark ?? "")) {
      if (body === null) return false; // edited here, deleted there: it goes up again
      if (mine !== null && !(body !== null && !before && kind === "flow" && mine === untouched)) keepCopy(kind, id, mine);
    }
    if (body !== null) KINDS[kind].write(records, id, JSON.parse(body));
    else { KINDS[kind].remove?.(records, id); records.remove(kind, id); }
    return true;
  }

  async function run() {
    const link = connect();
    if (!link) { problem = ""; return; }
    // Another account knows nothing of what the last one had.
    if (records.note("account") !== link.account) records.together(() => { records.forgetMarks(); records.setNote("account", link.account); records.setNote("since", "0"); });
    for (let round = 0; round < 50; round += 1) {
      const since = Number(records.note("since") ?? 0), changes = records.together(changedHere);
      const { done, things } = await link.exchange(since, changes);
      records.together(() => {
        const sent = new Map(changes.map((change) => [`${change.kind}:${change.id}`, change.body]));
        // What was edited while the answer was on its way is different from what was sent, so it goes up in the next round.
        for (const { kind, id, seq } of done) records.setMark(kind, id, seq, markOf(sent.get(`${kind}:${id}`)));
        const news = things.filter(({ kind }) => isKind(kind)).sort((a, b) => a.seq - b.seq).filter(settle).length;
        if (news) records.setNote("changed", String(Number(records.note("changed") ?? 0) + news));
        records.setNote("since", String(Math.max(since, ...things.map(({ seq }) => seq))));
        if (passing) for (const { id } of records.list("flow")) if (isUntouched({ kind: "flow", id, body: current("flow", id) }) && records.list("flow").some(({ id: other, body }) => other !== id && !body.project)) { KINDS.flow.remove(records, id); records.remove("flow", id); }
      });
      if (!records.together(changedHere).length) break;
    }
    problem = tooBig.length ? `${tooBig.length === 1 ? "One thing is" : `${tooBig.length} things are`} too big to keep in your account` : "";
  }

  let last = Promise.resolve(), waiting = null;
  return {
    /** One at a time. Whoever asks while one runs shares the next one, which sees everything written until it starts. */
    now() {
      waiting ??= last.then(async () => { waiting = null; try { await run(); } catch (error) { problem = error.message; throw error; } });
      last = waiting.catch(() => {});
      return waiting;
    },
    /** For a page that heard the number of the account is now `seq`. What came from here, or is here already, needs no new trip. */
    async upTo(seq) { await last; if (Number(records.note("since") ?? 0) < seq) await this.now().catch(() => {}); return this.status(); },
    pass: async () => (await connect()?.pass?.()) ?? null,
    status() { const { exchange, account, pass, ...about } = connect() ?? {}; return { on: !!exchange, ...about, changed: Number(records.note("changed") ?? 0), problem }; },
  };
}
