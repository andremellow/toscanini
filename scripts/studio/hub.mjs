// The copy every place shares. It keeps one document per thing, and hands out one growing number per account,
// so a place only has to ask "what came after this number?". Only the server on the web writes it or reads what is in it.
// A page can listen to the number of its own account, and nothing else: that is how it knows, without asking, that there is news.

// Anyone can make an account, so each one has a size. Nobody working normally gets near it.
const MOST_THINGS = 5000, MOST_BYTES = 20 * 1024 * 1024;
const sizeOf = (thing) => Buffer.byteLength(thing?.body ?? "");

/** One number per account orders everything. `drive` reads and writes documents, all of a write or none of it. */
export function createHub(drive, { mostThings = MOST_THINGS, mostBytes = MOST_BYTES } = {}) {
  const place = (account) => `accounts/${account}`, thing = (account, { kind, id }) => `${place(account)}/things/${kind}:${id}`;
  return {
    /** Takes what changed in one place and answers with all that came after `since`. A change is only taken when it was made
        on the version that is here (`base`): the others come back in the answer, for that place to settle. */
    async exchange(account, since, changes) {
      const done = [], refused = [];
      for (let attempt = 0; changes.length; attempt += 1) {
        done.length = refused.length = 0;
        const [counter, ...now] = await drive.read([place(account), ...changes.map((change) => thing(account, change))]);
        const writes = [];
        let { seq = 0, things = 0, bytes = 0 } = counter ?? {};
        changes.forEach((change, at) => {
          const { kind, id, base, body } = change, saved = now[at];
          if (saved && saved.body === body) done.push({ kind, id, seq: saved.seq });
          else if ((saved?.seq ?? 0) !== base) refused.push(saved ?? { kind, id, seq: 0, body: null });
          else { seq += 1; things += saved ? 0 : 1; bytes += sizeOf(change) - sizeOf(saved); writes.push([thing(account, change), { kind, id, seq, body }]); done.push({ kind, id, seq }); }
        });
        // Making room always works, also in an account that is already over.
        if ((things > mostThings && things > (counter?.things ?? 0)) || (bytes > mostBytes && bytes > (counter?.bytes ?? 0))) throw new Error("Your account is full. Remove something first");
        // The counter is written with the rest, and only if nobody else wrote it meanwhile. So two places never get the same number.
        if (!writes.length || await drive.write([[place(account), { seq, things, bytes }, counter], ...writes])) break;
        if (attempt === 5) throw new Error("Too many changes at the same time. Try again");
      }
      const news = await drive.after(`${place(account)}/things`, since), known = new Set(news.map(({ kind, id }) => `${kind}:${id}`));
      return { done, things: [...news, ...refused.filter(({ kind, id }) => !known.has(`${kind}:${id}`))] };
    },
    pass: (account) => drive.pass?.(account, place(account)) ?? null,
    computer: async (mark) => (await drive.read([`computers/${mark}`]))[0],
    addComputer: (mark, value) => drive.write([[`computers/${mark}`, value]]),
    removeComputer: (mark) => drive.write([[`computers/${mark}`, null]]),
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
  };
}
