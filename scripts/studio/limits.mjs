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
    left.set(name, { amount: now > 0 ? now - cost : now, time });
    return now > 0;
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

/** Reads what was sent and stops as soon as it is too much. */
export async function readBody(request, most, message) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    if ((size += chunk.length) > most) throw new Error(message);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
