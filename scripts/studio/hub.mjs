// The copy every place shares. It keeps one document per thing, and hands out one growing number per account,
// so a place only has to ask "what came after this number?". Only the server on the web writes it or reads what is in it.
// A page can listen to the number of its own account, and nothing else: that is how it knows, without asking, that there is news.

import { createLimit } from "./limits.mjs";

// Anyone can make an account, so each one has a size. Nobody working normally gets near it.
const MOST_THINGS = 2000, MOST_BYTES = 10 * 1024 * 1024;
// What was deleted leaves a small mark, so every place hears about it. Those are counted too, much more loosely.
const MARKS_PER_THING = 10;
// Everyone shares what Firebase gives in a day, so one account cannot use it all.
const DAY = 24 * 60 * 60_000, READS = 15_000, WRITES = 5000;
const MOST_COMPUTERS = 20;
const sizeOf = (thing) => Buffer.byteLength(thing?.body ?? "");
const alive = (thing) => !!thing && thing.body !== null;

/** One number per account orders everything. `drive` reads and writes documents, all of a write or none of it. */
export function createHub(drive, { mostThings = MOST_THINGS, mostBytes = MOST_BYTES, reads = READS, writes: writesADay = WRITES } = {}) {
  const place = (account) => `accounts/${account}`, thing = (account, { kind, id }) => `${place(account)}/things/${kind}:${id}`;
  const mayRead = createLimit(reads, DAY), mayWrite = createLimit(writesADay, DAY);
  const enough = () => new Error("This account did too much today. It goes on by itself in a while");
  return {
    /** Takes what changed in one place and answers with all that came after `since`. A change is only taken when it was made
        on the version that is here (`base`): the others come back in the answer, for that place to settle. What does not fit
        comes back in `full`, and does not hold the others. */
    async exchange(account, since, changes) {
      const done = [], refused = [], full = [];
      let latest = null;
      for (let attempt = 0; changes.length; attempt += 1) {
        done.length = refused.length = full.length = 0;
        if (!mayRead(account, 1 + changes.length)) throw enough();
        const [counter, ...now] = await drive.read([place(account), ...changes.map((change) => thing(account, change))]);
        const writes = [];
        // `things` counts every document, and `gone` the ones that are only the mark of something deleted.
        let { seq = 0, things = 0, gone = 0, bytes = 0 } = counter ?? {};
        changes.forEach((change, at) => {
          const { kind, id, base, body } = change, saved = now[at];
          if (saved && saved.body === body) { done.push({ kind, id, seq: saved.seq }); return; }
          if ((saved?.seq ?? 0) !== base) { refused.push(saved ?? { kind, id, seq: 0, body: null }); return; }
          const more = sizeOf(change) - sizeOf(saved), isNew = alive(change) && !alive(saved);
          // Making room always works, also in an account that is already over.
          if ((more > 0 && bytes + more > mostBytes) || (isNew && things - gone >= mostThings) || (!saved && things >= mostThings * MARKS_PER_THING)) { full.push({ kind, id }); return; }
          seq += 1; bytes += more; things += saved ? 0 : 1;
          gone = Math.max(0, gone + (alive(saved) && !alive(change) ? 1 : 0) - (saved && !alive(saved) && alive(change) ? 1 : 0));
          writes.push([thing(account, change), { kind, id, seq, body }]); done.push({ kind, id, seq });
        });
        latest = seq;
        if (!writes.length) break;
        if (!mayWrite(account, 1 + writes.length)) throw enough();
        // The counter is written with the rest, and only if nobody else wrote it meanwhile. So two places never get the same number.
        if (await drive.write([[place(account), { seq, things, gone, bytes }, counter], ...writes])) break;
        if (attempt === 5) throw new Error("Too many changes at the same time. Try again");
      }
      if (!mayRead(account)) throw enough();
      const news = await drive.after(`${place(account)}/things`, since), known = new Set(news.map(({ kind, id }) => `${kind}:${id}`));
      mayRead(account, news.length);
      // With nothing new, a place that knows a bigger number than this one was with another copy.
      if (latest === null && !news.length && since) latest = (await drive.read([place(account)]))[0]?.seq ?? 0;
      return { account, done, full, things: [...news, ...refused.filter(({ kind, id }) => !known.has(`${kind}:${id}`))], ...(latest === null ? {} : { seq: latest }) };
    },
    pass: (account) => drive.pass?.(account, place(account)) ?? null,
    computer: async (mark) => (await drive.read([`computers/${mark}`]))[0],
    /** Only once: a link that was already used never moves a computer to another account. Returns what went wrong. */
    async addComputer(mark, value) {
      if ((await this.computers(value.account)).length >= MOST_COMPUTERS) return "Your account has too many computers. Disconnect one first.";
      if (await drive.write([[`computers/${mark}`, value, null]])) return "";
      return (await this.computer(mark))?.account === value.account ? "" : "This link was already used. Run toscanini login again.";
    },
    computers: (account) => drive.where("computers", "account", account),
    removeComputer: (mark) => drive.write([[`computers/${mark}`, null]]),
    /** A visit someone signed out of. The cookie alone would go on working until its last day. */
    endVisit: (visit, until) => drive.write([[`ended/${visit}`, { until }]]),
    visitEnded: async (visit) => !!(await drive.read([`ended/${visit}`]))[0],
  };
}

/** Only in memory: for a trial without Firebase, and for the tests. */
export function memoryDrive() {
  const documents = new Map();
  return {
    read: async (paths) => paths.map((path) => documents.get(path) ?? null),
    async write(writes) {
      if (writes.some(([path, , before]) => before !== undefined && (documents.get(path) ?? null) !== before)) return false;
      for (const [path, value] of writes) if (value) documents.set(path, value); else documents.delete(path);
      return true;
    },
    after: async (folder, since) => [...documents].filter(([path, { seq }]) => path.startsWith(`${folder}/`) && seq > since).map(([, value]) => value).sort((a, b) => a.seq - b.seq),
    where: async (folder, field, value) => [...documents].filter(([path, item]) => path.startsWith(`${folder}/`) && item[field] === value).map(([path, item]) => ({ ...item, id: path.slice(folder.length + 1) })),
  };
}
