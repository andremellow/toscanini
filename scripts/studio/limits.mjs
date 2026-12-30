// How much one account, or one address, may ask of the server on the web. Kept in memory: a restart forgives everyone.

/** So many in each `period` for each name, saved up to one period. Whatever is left opens the door, and a heavy request can
    leave a debt, so what something costs may also be said after it is known. */
export function createLimit(amount, period = 60_000) {
  const left = new Map();
  return (name, cost = 1) => {
    const time = Date.now(), before = left.get(name) ?? { amount, time };
    const now = Math.min(amount, before.amount + ((time - before.time) / period) * amount);
    // After a whole period without a debt a name is like a new one.
    if (left.size > 10_000) for (const [other, item] of left) if (time - item.time > period && item.amount >= 0) left.delete(other);
    const open = cost ? now >= Math.min(cost, 1) : now > 0;
    left.set(name, { amount: open ? now - cost : now, time });
    return open;
  };
}

/** So many at the same time for each name, and for everyone together. Gives back what to call at the end, or nothing. */
export function createTurns(each, all) {
  const busy = new Map();
  let total = 0;
  return (name) => {
    const mine = busy.get(name) ?? 0;
    if (mine >= each || total >= all) return null;
    busy.set(name, mine + 1); total += 1;
    let over = false;
    return () => {
      if (over) return;
      over = true; total -= 1;
      if (busy.get(name) === 1) busy.delete(name); else busy.set(name, busy.get(name) - 1);
    };
  };
}

/** The answers on their way out. Whoever is slow to read keeps them in memory, so there is a total for each name and for
    everyone, and the oldest one is dropped to make room for a new one: nobody can keep the others waiting. */
export function createOutbox(each, all) {
  const items = new Set();
  const drop = (item) => { items.delete(item); item.drop(); };
  const room = (most, size, mine) => { let sum = size; for (const item of items) if (mine(item)) sum += item.size; for (const item of items) { if (sum <= most) return; if (mine(item)) { sum -= item.size; drop(item); } } };
  return (name, size, dropIt) => {
    room(each, size, (item) => item.name === name); room(all, size, () => true);
    const item = { name, size, drop: dropIt };
    items.add(item);
    return () => { items.delete(item); };
  };
}

/** Reads what was sent, and stops as soon as it is too much or takes too long. */
export async function readBody(request, most, message, wait = 20_000) {
  const chunks = [], late = setTimeout(() => request.destroy(new Error("This took too long to arrive")), wait);
  let size = 0;
  try {
    for await (const chunk of request) {
      if ((size += chunk.length) > most) throw new Error(message);
      chunks.push(chunk);
    }
  } finally { clearTimeout(late); }
  return Buffer.concat(chunks).toString("utf8");
}

/** One name for each place requests come from. A home or a server has a whole /64 of IPv6 addresses, so they count as one. */
export function placeOf(address) {
  const text = String(address ?? "").trim().toLowerCase().slice(0, 64), plain = text.replace(/^::ffff:(?=\d+\.)/, "");
  if (!plain.includes(":")) return plain;
  const [before, after] = plain.split("::").map((part) => part.split(":").filter(Boolean));
  const groups = after === undefined ? before : [...before, ...Array(Math.max(0, 8 - before.length - after.length)).fill("0"), ...after];
  return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":");
}

// Reading an agent or a step takes time however little is written in it, so each one counts as this many bytes more.
const PART = 500;
const inSteps = (steps) => steps.reduce((sum, { agents }) => sum + 1 + agents.length, 0);
const partsIn = {
  flow: ({ flow, agents }) => flow.steps.length + agents.length,
  // What may be left out may also come empty, the same as in cleanProject.
  project: ({ others, ...main }) => [main, ...(others ?? [])].reduce((sum, { base, changes }) => sum + inSteps(base.steps) + (base.bench?.length ?? 0) + Object.keys(changes?.agents ?? {}).length + (changes?.added?.length ?? 0) + (changes?.layout?.steps?.length ?? 0), 0),
  run: ({ flow }) => inSteps(flow.steps),
};
/** How much a thing takes of its account: its text, and something more for each agent and step in it. The mark of a no to the texts counts
    nothing, so a full account can still take them out. */
export function sizeOf(kind, body) {
  const text = Buffer.byteLength(body ?? "");
  const ran = kind === "run" || kind === "miss";
  if (!text || !(ran || Object.hasOwn(partsIn, kind))) return text;
  // What is not whole never gets in, and counts as its text.
  try { const value = JSON.parse(body); return text + PART * (partsIn[kind]?.(value) ?? 0) - (ran && typeof value.taken === "string" ? Buffer.byteLength(JSON.stringify({ taken: value.taken })) - 1 : 0); } catch { return text; }
}
