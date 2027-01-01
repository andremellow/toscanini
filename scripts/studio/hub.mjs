// The copy every place shares. It keeps one document per thing, and hands out one growing number per account,
// so a place only has to ask "what came after this number?". Only the server on the web writes it or reads what is in it.
// A page can listen to the number of its own account, and nothing else: that is how it knows, without asking, that there is news.

import { randomBytes } from "node:crypto";
import { isKey, NAMELESS, namesOf, projectsOf } from "./computers.mjs";
import { keepAround, LONGEST_NAME, slugify } from "./flow.mjs";
import { createLimit, sizeOf } from "./limits.mjs";
import { LARGEST, RECORDS, sharedText } from "./runs.mjs";

// Anyone can make an account, so each one has a size (sizeOf in limits.mjs). Nobody working normally gets near it.
const MOST_THINGS = 2000, MOST_BYTES = 10 * 1024 * 1024;
// What was deleted leaves a small mark, so every place hears about it. Those are counted too, much more loosely.
const MARKS_PER_THING = 10;
// Everyone shares what Firebase gives in a day, so one account cannot use it all.
const DAY = 24 * 60 * 60_000, READS = 15_000, WRITES = 5000, STRANGERS = 10_000;
const MOST_COMPUTERS = 20, MOST_KEYS = 5;
// A key only adds to the history, and nobody would take out what is too much of it. So each one keeps this many, none larger
// than LARGEST: 1.7 MB at most, and five of them leave 1.5 MB to the person. They also have a day of their own, so the person can always go on.
// What a key added to a project that was taken out of it stays and makes no room, so it comes on top of that. Only the size of the account
// holds it. When that project comes back the key may have more than this, and then each new one still takes the place of one.
const KEPT = { run: 60, miss: 100 }, KEYS = 5000;
// So many of those a key goes on knowing, the newest ones. The others stay too, but it would not update them if their project came back.
const TAKEN_OUT = 1000;
// A little more than a page may listen with one pass.
const PASS = 65 * 60_000;
/** A version that does not know what comes before and after a step, or what sends a task back, saves without it. Here is the last one that had it, so here it goes back. */
function keptWhole(kind, saved, body) {
  if (!body || !/"around":true|"tests":\[|"out":\{|"others":\[|"blocks":"P|"rounds":\d/.test(saved ?? "")) return body;
  try { const given = JSON.parse(body), kept = keepAround(kind, JSON.parse(saved), given); return kept === given ? body : JSON.stringify(kept); } catch { return body; }
}
/** Whether a record only got another mark of a no to the texts (`taken` in runs.mjs), and everything else in it is as it was. */
function onlyMarked(kind, saved, body) {
  if (!Object.hasOwn(RECORDS, kind) || !saved || !body) return false;
  const rest = (text) => JSON.stringify({ ...JSON.parse(text), taken: undefined });
  try { return rest(saved) === rest(body); } catch { return false; }
}
/** The body a key writes in place of `saved`, with the mark that is there: some computer may still have to hear it. */
function withMark(saved, body) {
  const { taken } = JSON.parse(saved);
  return taken ? JSON.stringify({ ...JSON.parse(body), taken }) : body;
}
/** The number a record got when what it says was written. A mark that came later changes `seq`, and `wrote` still has this one. */
const writtenAt = ({ seq, wrote }) => wrote ?? seq;
const alive = (thing) => !!thing && thing.body !== null;
/** What a key added. An entry from before there could be several projects says none, and is of the one the key had. */
const addedBy = ({ kept, project }) => JSON.parse(kept).map((entry) => ({ project, ...entry }));
const sameIds = (some, others) => some.length === others.length && some.every((id) => others.includes(id));
/** Of these projects, the ones a machine means with this word: the one with that id, or else all with that name. A name without any letter
    or number of a to z tells nothing, so only its id counts. A longer word than `slugify` makes was written by a person, and is compared
    whole: cut, the id of a project that is not here would be the same as the long name of one that is. */
function meantBy(word, projects) {
  const exact = projects.filter(({ id }) => id === word), most = word.length > LONGEST_NAME ? Infinity : LONGEST_NAME, read = (text) => slugify(text, NAMELESS, most);
  return exact.length ? exact : projects.filter(({ name }) => read(word) !== NAMELESS && read(name) === read(word));
}

/** One number per account orders everything. `drive` reads and writes documents, all of a write or none of it. */
export function createHub(drive, { mostThings = MOST_THINGS, mostBytes = MOST_BYTES, reads = READS, writes: writesADay = WRITES, strangersADay = STRANGERS, keysADay = KEYS } = {}) {
  const place = (account) => `accounts/${account}`, thing = (account, { kind, id }) => `${place(account)}/things/${kind}:${id}`;
  const mayRead = createLimit(reads, DAY), mayWrite = createLimit(writesADay, DAY), mayAdd = createLimit(keysADay, DAY), strangers = createLimit(strangersADay, DAY);
  // The page with the computers always opens, also when one of them used up the day.
  const own = createLimit(300, DAY), looks = createLimit(300, DAY);
  const closings = createLimit(5, DAY);
  const enough = () => Object.assign(new Error("This account did too much today. It goes on by itself in a while"), { status: 429 });
  // When each account was deleted, as far as this server has seen. Whoever comes from before that is out, without looking again.
  const shut = new Map(), clearing = new Map();
  async function counterOf(account) {
    const counter = (await drive.read([place(account)]))[0];
    return seen(account, counter);
  }
  function seen(account, counter) {
    if (counter?.closed) { shut.delete(account); shut.set(account, counter.closed); if (shut.size > 20_000) shut.delete(shut.keys().next().value); }
    return counter;
  }
  /** What was asked by a visit or a computer from before the account was deleted does not count for the one that starts after it. */
  function stillOpen(account, counter, born) { if (seen(account, counter)?.closed >= born) throw Object.assign(new Error("This account was deleted"), { stale: true }); }
  const bornOf = ({ born, at }) => born ?? Date.parse(at);
  async function named(account, ids) {
    const found = await drive.read(ids.map((id) => thing(account, { kind: "project", id })));
    return ids.flatMap((id, at) => (alive(found[at]) ? [{ id, name: JSON.parse(found[at].body).name }] : []));
  }
  /** The numbers of an account while things go in, one after the other. `things` counts every document, and `gone` the ones that are only
      the mark of something deleted. `copy` tells this shared copy from another one that starts over with the same numbers. */
  function countingFrom(counter) {
    let { seq = 0, things = 0, gone = 0, bytes = 0 } = counter ?? {};
    const copy = counter?.copy ?? randomBytes(9).toString("base64url");
    return {
      now: () => ({ seq, things, gone, bytes, copy }),
      /** The document to write in place of `saved`, so many numbers further, or nothing when it does not fit. */
      put({ kind, id, body, at }, saved, further = 1) {
        const change = { body }, more = sizeOf(kind, body) - sizeOf(kind, saved?.body), isNew = alive(change) && !alive(saved);
        // Making room always works, also in an account that is already over.
        if ((more > 0 && bytes + more > mostBytes) || (isNew && things - gone >= mostThings) || (!saved && things >= mostThings * MARKS_PER_THING)) return null;
        // What was saved before agents and steps counted took less than it gives back now.
        seq += further; bytes = Math.max(0, bytes + more); things += saved ? 0 : 1;
        gone = Math.max(0, gone + (alive(change) ? 0 : 1) - (saved && !alive(saved) ? 1 : 0));
        return { kind, id, seq, body, ...(body === null && at ? { at } : {}) };
      },
    };
  }
  return {
    /** Takes what changed in one place and answers with all that came after `since`. A change is only taken when it was made
        on the version that is here (`base`): the others come back in the answer, for that place to settle. What does not fit
        comes back in `full`, and does not hold the others. With `whole`, all of it goes in or nothing does.
        `born` is when the visit or the computer that asks started. */
    async exchange(account, since, given, { whole = false, born } = {}) {
      // No text of a task is written without the yes of the person, also when a computer sends it. One from before is not given out.
      const changes = given.map((change) => ({ ...change, body: sharedText(change.kind, change.body, account) }));
      const giveOut = ({ wrote, ...item }) => { try { return { ...item, body: sharedText(item.kind, item.body, account) }; } catch { return { ...item, body: "{}" }; } };
      const done = [], refused = [], full = [];
      let latest = null, copy, stored = false;
      for (let attempt = 0; changes.length; attempt += 1) {
        done.length = refused.length = full.length = 0;
        if (!mayRead(account, 1 + changes.length)) throw enough();
        const [counter, ...now] = await drive.read([place(account), ...changes.map((change) => thing(account, change))]);
        stillOpen(account, counter, born);
        const writes = [], counting = countingFrom(counter);
        copy = counting.now().copy;
        changes.forEach((change, at) => {
          const { kind, id, base, body } = change, saved = now[at];
          if (saved && saved.body === body) { done.push({ kind, id, seq: saved.seq }); return; }
          if ((saved?.seq ?? 0) !== base) { refused.push(saved ?? { kind, id, seq: 0, body: null }); return; }
          const kept = keptWhole(kind, saved?.body, body), item = counting.put({ ...change, body: kept }, saved, kept === body ? 1 : 2);
          if (!item) { full.push({ kind, id }); return; }
          // Taking the texts out marks every record, and the ones a key added stay its own.
          if (onlyMarked(kind, saved?.body, kept)) item.wrote = writtenAt(saved);
          // Whoever sent it does not have the one that goes back in, so that one is the next.
          writes.push([thing(account, change), item]); done.push({ kind, id, seq: kept === body ? item.seq : item.seq - 1 });
        });
        if (whole && (refused.length || full.length)) done.length = writes.length = 0;
        latest = writes.length ? counting.now().seq : counter?.seq ?? 0; stored = !!counter?.copy || !!writes.length;
        if (!writes.length) break;
        if (!mayWrite(account, 1 + writes.length)) throw enough();
        // The counter is written with the rest, and only if nobody else wrote it meanwhile. So two places never get the same number.
        if (await drive.write([[place(account), { ...counter, ...counting.now() }, counter], ...writes])) break;
        if (attempt === 5) throw new Error("Too many changes at the same time. Try again");
      }
      if (latest !== null && copy !== undefined && !stored) copy = undefined;
      if (!mayRead(account)) throw enough();
      const news = await drive.after(`${place(account)}/things`, since), known = new Set(news.map(({ kind, id }) => `${kind}:${id}`));
      mayRead(account, news.length);
      if (latest === null) { mayRead(account); const counter = (await drive.read([place(account)]))[0]; stillOpen(account, counter, born); latest = counter?.seq ?? 0; copy = counter?.copy; }
      return { account, done, full, things: [...news, ...refused.filter(({ kind, id }) => !known.has(`${kind}:${id}`))].map(giveOut), ...(latest === null ? {} : { seq: latest, ...(copy ? { copy } : {}) }) };
    },
    pass: (account) => drive.pass?.(account, place(account)) ?? null,
    /** Whoever comes with a secret nobody knows costs something too, and those are counted together. With `known`, this server
        already saw that computer, so strangers never stand in its way. */
    async computer(mark, known = false) {
      if (!known && !strangers("")) throw new Error("Too many computers are knocking today. Try again later");
      const found = (await drive.read([`computers/${mark}`]))[0];
      // What a key costs is never taken from the day of the person.
      if (found?.account) { (isKey(mark) ? mayAdd : mayRead)(found.account); if (!known) strangers("", -1); }
      return found?.account ? found : null;
    },
    /** One computer or key that a person names, when it is theirs. It costs them the same when nobody has it, or they could use up what
        everyone shares, and it has a day of its own, so they can disconnect one when theirs is used up. `taken` is true for the name of
        another one, or of one that was disconnected. */
    async look(account, mark) {
      if (!looks(account)) throw enough();
      const [found] = await drive.read([`computers/${mark}`]);
      return { found: found?.account === account ? found : null, taken: !!found && found.account !== account };
    },
    /** Whether the keys of an account may still ask today. */
    keysOpen: (account) => mayAdd(account, 0),
    /** The projects of an account, for the person to choose one. Nothing when the reads of the day are used up. */
    async projects(account) {
      if (!mayRead(account)) return null;
      const found = await drive.where(`${place(account)}/things`, "kind", "project");
      mayRead(account, found.length);
      return found.filter(alive).map(({ id, body }) => ({ id: id.slice("project:".length), name: JSON.parse(body).name })).sort((a, b) => a.name.localeCompare(b.name));
    },
    /** Those of them with these ids, each `{ id, name }`, without the ones that are not there. */
    async projectsWith(account, ids) {
      if (!mayRead(account, ids.length)) throw enough();
      return named(account, ids);
    },
    /** Adds what a key sent to the one of its projects that `word` means. `make` gets the id of that project and gives the records, each
        `{ kind, name, date, body }`, or nothing for one that is not right. The answer has one word for each: `kept`, `left` when it will never
        go in as it is, or `later` when there is no room now. A refusal says `why`, and nothing of what is in the account.
        The record of the key says what it added (`kept`), with its project and the number each one got. When what is there was written with
        another number (`writtenAt`), somebody else wrote it, and the key does not touch it anymore. A mark of a no to the texts does not
        count as that, and stays on whatever the key writes there.
        When it has all it may keep, a new one takes the place of its oldest. Nothing is deleted for it: a computer would keep what was
        deleted, and bring it back. */
    async add(mark, account, word, make) {
      const no = (status, message, why) => Object.assign(new Error(message), { status, why }), path = `computers/${mark}`, spend = (cost) => { if (!mayAdd(account, cost)) throw no(429, "The keys of this account did too much today. It goes on by itself in a while"); };
      for (let attempt = 0; attempt < 6; attempt += 1) {
        spend(2);
        const [counter, key] = await drive.read([place(account), path]);
        if (key?.account !== account) throw no(401, "This key was cancelled");
        stillOpen(account, counter, bornOf(key));
        const ids = projectsOf(key);
        spend(ids.length);
        // Read after the counter, here and below: whatever changes from here on changes the counter too, and then nothing is written.
        const open = await named(account, ids), [project, another] = meantBy(word, open);
        if (!open.length) throw no(410, "No project of this key is in the account anymore", "gone");
        if (!project) throw no(403, "This key may not add to this project", "project");
        if (another) throw no(409, "Two projects of this key have this name", "two");
        // The newest first, so none takes the place of another one that came with it.
        const given = make(project.id), words = given.map((item) => (item ? undefined : "left")), order = given.flatMap((item, at) => (item ? [{ ...item, at }] : [])).sort((a, b) => b.date - a.date);
        let list = addedBy(key);
        // The same task can be in two projects.
        const find = ({ kind, name }) => list.find((entry) => entry.kind === kind && entry.name === name && entry.project === project.id);
        const reading = [...new Set(order.flatMap((item) => find(item) ?? []))];
        if (reading.length) spend(reading.length);
        const documents = reading.length ? await drive.read(reading.map((item) => thing(account, item))) : [];
        const now = new Map(reading.map((entry, at) => [entry, documents[at]])), mine = async (entry) => {
          if (!now.has(entry)) { spend(1); now.set(entry, (await drive.read([thing(account, entry)]))[0]); }
          const saved = now.get(entry); return alive(saved) && writtenAt(saved) === entry.seq ? saved : null;
        };
        const counting = countingFrom(counter), writes = new Map();
        for (const { kind, name, date, body, at } of order) {
          const before = find({ kind, name });
          let entry = before, saved = before && await mine(before);
          if (sizeOf(kind, body) > LARGEST[kind]) { words[at] = "left"; continue; }
          if (saved && saved.body === withMark(saved.body, body)) { words[at] = "kept"; continue; }
          if (before && (!saved || RECORDS[kind].ahead(JSON.parse(saved.body), JSON.parse(body)))) { words[at] = "left"; continue; }
          while (!before && !saved) {
            // What is of a project that was taken out stays, so it makes no room.
            const all = list.filter((other) => other.kind === kind && ids.includes(other.project)).sort((a, b) => a.date - b.date);
            if (all.length < KEPT[kind]) break;
            [entry] = all;
            if (entry.date >= date) { words[at] = "left"; break; }
            saved = await mine(entry);
            // Somebody else has that record now, so its place is free.
            if (!saved) list = list.filter((other) => other !== entry);
          }
          if (words[at]) continue;
          // Its length tells that a key made it, as a computer uses a shorter one (`ranIn` in store.mjs).
          const id = saved ? entry.id : `${kind}-${randomBytes(6).toString("hex")}`, item = counting.put({ kind, id, body: saved ? withMark(saved.body, body) : body }, saved), to = thing(account, { kind, id });
          if (!item) { words[at] = "later"; continue; }
          const next = { kind, name, project: project.id, id, seq: item.seq, date };
          list = [...list.filter((other) => other !== entry), next]; now.set(next, item); words[at] = "kept";
          writes.set(to, [to, item, writes.has(to) ? writes.get(to)[2] : saved]);
        }
        if (!writes.size) return words;
        spend(2 + writes.size);
        if (await drive.write([[place(account), { ...counter, ...counting.now() }, counter], [path, { ...key, kept: JSON.stringify(list) }, key], ...writes.values()])) return words;
      }
      throw no(429, "Too many changes at the same time. Try again");
    },
    /** Gives a key other projects, `[{ id, name }]`. `was` is what the person saw: when the key has something else by now, nothing changes,
        unless it is already what they ask. Answers with the key, or with nothing when that was so or the key is gone. Written only when
        nobody else wrote it meanwhile, so what a machine adds at the same moment stays, and a key that was disconnected does not come back. */
    async changeKey(mark, account, projects, was) {
      const ids = projects.map(({ id }) => id), path = `computers/${mark}`;
      for (let attempt = 0; attempt < 6; attempt += 1) {
        if (!own(account)) throw enough();
        const [key] = await drive.read([path]);
        if (key?.account !== account) return null;
        const has = projectsOf(key);
        if (!sameIds(has, was)) return sameIds(has, ids) ? key : null;
        const { project, ...rest } = key, added = addedBy(key), out = new Set(added.filter((entry) => !ids.includes(entry.project)).sort((a, b) => b.date - a.date).slice(TAKEN_OUT));
        const next = { ...rest, name: namesOf(projects), projects: JSON.stringify(ids), kept: JSON.stringify(added.filter((entry) => !out.has(entry))) };
        if (await drive.write([[path, next, key]])) return next;
      }
      throw Object.assign(new Error("Too many changes at the same time. Try again"), { status: 429 });
    },
    /** Only once: a link that was used never works again, also after its computer was disconnected. Returns what went wrong. */
    async addComputer(mark, given, born, used = "This link was already used. Run toscanini login again.") {
      const { account } = given, value = { ...given, ...(born ? { born } : {}) }, keys = (all) => all.filter(({ id }) => isKey(id));
      const tooMany = (all, more = 0) => (all.length > MOST_COMPUTERS - more ? "Your account has too many computers and keys. Disconnect one first." : isKey(mark) && keys(all).length > MOST_KEYS - more ? `Your account has ${MOST_KEYS} keys already. Disconnect one first.` : "");
      // One that is already there, as when the button was pressed twice, needs no other place.
      const all = await this.computers(account), before = tooMany(all, all.some(({ id }) => id === mark) ? 0 : 1);
      if (before) return before;
      if (!await drive.write([[`computers/${mark}`, value, null]])) return (await this.look(account, mark)).found ? "" : used;
      // The account may have been deleted meanwhile, too late for it to see this computer.
      if ((await this.closed(account)) >= born) { await this.removeComputer(mark, account); return "This account was deleted."; }
      // Several at the same moment may all have seen the last free place.
      const after = tooMany(await this.computers(account));
      if (after) await this.removeComputer(mark, account);
      return after;
    },
    async computers(account) {
      if (!own(account)) throw enough();
      return (await drive.where("computers", "account", account)).filter((computer) => !(bornOf(computer) <= shut.get(account)));
    },
    /** Its mark stays, without anything of the person, so nobody can use the link again. */
    async removeComputer(mark, account) {
      if (!own(account)) throw enough();
      await drive.write([[`computers/${mark}`, { account: "", at: new Date().toISOString() }]]);
    },
    /** Deletes an account. First it is closed, so nothing that is on its way can still go in, and then its things go. Whatever
        stops this in the middle, `clear` goes on from there. What stays is that this id was closed, and when. */
    async close(account, born) {
      if (!closings(account)) throw Object.assign(new Error("You did this many times today. Try again tomorrow."), { known: true });
      let trouble;
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const counter = await counterOf(account), seq = counter?.seq ?? 0, closed = Date.now();
        // Closed already, by this one when the answer got lost, or by another window. What the person made since then stays.
        if (counter?.closed >= born) return;
        // An open page hears the number grow and asks. A computer that connects again sees another `copy`, and tells everything again.
        try { if (await drive.write([[place(account), { seq: seq + 1, things: 0, gone: 0, bytes: 0, copy: randomBytes(9).toString("base64url"), closed, left: "yes", upTo: seq }, counter]])) { seen(account, { closed }); return; } } catch (error) { trouble = error; }
      }
      throw trouble ?? new Error("Too many changes at the same time. Try again");
    },
    /** Deletes what is still there from before the account was closed, and nothing of what came after. */
    clear(account) {
      const running = clearing.get(account);
      // The one that is running may have looked before the account was closed, so everyone who comes meanwhile shares one more.
      if (running) return running.next ??= running.done.catch(() => {}).then(() => this.clear(account));
      const done = this.empty(account).finally(() => clearing.delete(account));
      clearing.set(account, { done });
      return done;
    },
    async empty(account) {
      const counter = await counterOf(account);
      if (counter?.left !== "yes") return;
      const computers = (await drive.where("computers", "account", account)).filter((computer) => !(bornOf(computer) > counter.closed));
      if (computers.length) await drive.write(computers.map(({ id }) => [`computers/${id}`, { account: "", at: new Date().toISOString() }]));
      for (let attempt = 0; ; attempt += 1) {
        const old = (await drive.after(`${place(account)}/things`, 0)).filter(({ seq }) => seq <= counter.upTo);
        if (!old.length) break;
        if (attempt === 5) throw new Error("This account could not be emptied");
        // Only as it was read: another server may be doing the same, and the person may have started again after that.
        for (let at = 0; at < old.length; at += 400) await drive.write(old.slice(at, at + 400).map((item) => [thing(account, item), null, item]));
      }
      const { left, upTo, ...rest } = counter;
      // A page that listened has a name in Firebase too, and its pass still works for an hour. So that goes later.
      if (drive.forget) rest.heard = "yes";
      // When someone else wrote it meanwhile, it is looked at again.
      if (!await drive.write([[place(account), rest, counter]])) await this.empty(account);
    },
    /** The accounts that were still being deleted when a server stopped. */
    async clearAll() {
      for (const { id } of await drive.where("accounts", "left", "yes")) await this.clear(id).catch((error) => console.error(`An account is not empty yet: ${error.message}`));
      if (drive.forget) for (const { id, closed } of await drive.where("accounts", "heard", "yes")) if (Date.now() - closed > PASS) await this.unhear(id).catch((error) => console.error(`A listener could not be deleted yet: ${error.message}`));
    },
    async unhear(account) {
      // Read before, so the mark stays when the account was deleted again meanwhile.
      const counter = await counterOf(account), { heard, ...rest } = counter;
      await drive.forget(account);
      await drive.write([[place(account), rest, counter]]);
    },
    closed: async (account) => (await counterOf(account))?.closed ?? 0,
    /** The same, only from what this server has seen. */
    wasClosed: (account, born) => shut.get(account) >= born,
    bornOf,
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
