// The computers of a person, on the server. `toscanini login` makes a secret that never leaves that computer except to talk to
// this server, and opens a page here with its fingerprint. When the person says yes, the fingerprint is kept with their account.

import { createHash } from "node:crypto";
import { isId } from "./flow.mjs";
import { readBody } from "./limits.mjs";
import { faultIn, isKind } from "./sync.mjs";

export const fingerprint = (secret) => createHash("sha256").update(secret).digest("base64url");
/** What the person compares between the terminal and the page. */
export const wordsOf = (mark) => createHash("sha256").update(mark).digest("hex").slice(0, 8).toUpperCase().replace(/(.{4})/, "$1-");
const isMark = (value) => /^[\w-]{43}$/.test(value ?? "");
const safe = (text) => String(text).slice(0, 80).replace(/[&<>"']/g, (letter) => `&#${letter.charCodeAt(0)};`);

function cleanChanges(value) {
  const { since, changes, account } = JSON.parse(value);
  if (!Number.isInteger(since) || since < 0 || !Array.isArray(changes) || changes.length > 200) throw new Error("This is not a list of changes");
  const seen = new Set(), wrong = [];
  const good = changes.filter((change) => {
    const { kind, id, base, body, at } = change ?? {};
    if (!isKind(kind) || !isId(id) || !Number.isInteger(base) || !(at === undefined || (typeof at === "string" && /^[\d:.TZ-]{10,30}$/.test(at))) || !(body === null || typeof body === "string")) throw new Error("This is not a list of changes");
    // Twice the same one would be counted twice, and only one of them kept.
    if (seen.has(`${kind}:${id}`)) throw new Error("This list has the same thing twice");
    seen.add(`${kind}:${id}`);
    const fault = body === null ? "" : faultIn(kind, body);
    if (fault) wrong.push({ kind, id, fault });
    return !fault;
  });
  return { since, account, wrong, changes: good.map(({ kind, id, base, body, at }) => ({ kind, id, base, body, at })) };
}

export function createComputers({ hub, origin, mayEnter, within, strangers, arriving, turn, page }) {
  const known = new Map(); // which account a secret was of the last time, to stop it before looking
  const json = (status, value) => ({ status, headers: { "Content-Type": "application/json; charset=utf-8" }, body: JSON.stringify(value) });
  const html = (status, ...words) => ({
    status,
    // Without its own policy here, the browser would not say where the form comes from.
    headers: { "Content-Type": "text/html; charset=utf-8", "Referrer-Policy": "same-origin", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" },
    body: page(...words),
  });

  return {
    /** The page where the person says yes. */
    async link(request, query, person) {
      if (request.method === "GET") {
        const mark = query.get("id"), name = query.get("name") || "A computer";
        if (!isMark(mark)) return html(400, "This link is not complete", "Run <code>toscanini login</code> again and open the whole link.", "/", "Open Studio");
        return html(200, `Connect ${safe(name)}?`, `Your terminal shows <strong>${wordsOf(mark)}</strong>. If it shows something else, or you did not run <code>toscanini login</code> just now, close this page: whoever sent you here would get your flows.</p>
<p>From the history of your tasks, only verdicts, times, tokens and names of the flow come here. Titles and texts stay on that computer until you turn them on there.</p><form method="post" action="/auth/link"><input type="hidden" name="id" value="${mark}"><input type="hidden" name="name" value="${safe(name)}"><button style="font: inherit; padding: .6rem 1.2rem; border: 0; border-radius: 2rem; background: #1a1a1a; color: #fff">Connect</button></form><p>`, "/", "Not now");
      }
      // A browser always says where a form comes from.
      if (request.headers.origin !== origin) return json(403, { error: "Requests from other sites are refused" });
      const form = new URLSearchParams(await readBody(request, 2000, "Too much at once")), mark = form.get("id");
      if (!isMark(mark)) return json(400, { error: "This link is not complete" });
      const problem = await hub.addComputer(mark, { account: person.account, email: person.email, name: (form.get("name") ?? "").slice(0, 80), at: new Date().toISOString() }, person.born);
      if (problem) return html(409, "This computer was not connected", problem, "/auth/computers", "See your computers");
      return html(200, "Connected", "Go back to the terminal. Your flows, team and lessons are on their way.", "/", "Open Studio");
    },
    /** The page of the account, with the computers of this person, where each one can be disconnected. */
    async mine(request, person) {
      if (request.method !== "GET") {
        if (request.headers.origin !== origin) return json(403, { error: "Requests from other sites are refused" });
        const mark = new URLSearchParams(await readBody(request, 2000, "Too much at once")).get("id");
        if (isMark(mark) && (await hub.computer(mark, true))?.account === person.account) await hub.removeComputer(mark, person.account);
        return { status: 303, headers: { Location: "/auth/computers" } };
      }
      const items = (await hub.computers(person.account)).sort((a, b) => a.at.localeCompare(b.at));
      const rows = items.map(({ id, name, at }) => `<form method="post" action="/auth/computers" style="display: flex; justify-content: space-between; align-items: center; gap: 1rem; margin: .8rem 0"><span><strong>${safe(name || "A computer")}</strong><br><small>Connected on ${safe(at.slice(0, 16).replace("T", " at "))} UTC, with the code ${wordsOf(id)}</small></span><input type="hidden" name="id" value="${id}"><button aria-label="Disconnect ${safe(name || "a computer")}" style="font: inherit; padding: .4rem 1rem; border: 1px solid #1a1a1a; border-radius: 2rem; background: none">Disconnect</button></form>`).join("");
      return html(200, "Your account", `You are signed in as ${safe(person.email)}.</p><h2 style="font-size: 1.1rem">Your computers</h2><p>${items.length ? "They keep their Studio equal to this account. A disconnected one keeps what it already has." : "None yet. Run <code>toscanini login</code> on a computer to connect it."}</p>${rows}<p><a href="/auth/delete">Delete your account</a></p><p>`, "/", "Open Studio");
    },
    /** The page where a person deletes their account. `close` does it, and says if everything is already gone. */
    async remove(request, person, close, out) {
      const gone = (all) => html(200, "Your account is deleted", all ? "Everything of it on the web is gone." : "It is closed, and what is left of it is being deleted now.", out, "Sign out of WorkOS too");
      // The button pressed twice, or in another window.
      if (hub.wasClosed(person.account, person.born)) return { ...gone(false), closed: true };
      const ask = (note = "") => html(note ? 400 : 200, "Delete your account?", `Everything of ${safe(person.email)} on the web is deleted for good: flows, team, lessons and projects. Nobody can bring it back.</p>
<p>Your computers are disconnected, and keep what they have. Your sign-in with WorkOS stays, and signing in again starts an empty account.</p>
<form method="post" action="/auth/delete"><label>Write <strong>delete</strong> to confirm<br><input name="sure" required autocomplete="off" autocapitalize="none" style="font: inherit; padding: .5rem .8rem; margin: .4rem 0 1rem; border: 1px solid #767676; border-radius: .6rem"></label><br>${note && `<strong role="alert">${note}</strong><br><br>`}<button style="font: inherit; padding: .6rem 1.2rem; border: 0; border-radius: 2rem; background: #b3261e; color: #fff">Delete my account</button></form><p>`, "/", "Keep my account");
      if (request.method === "GET") return ask();
      if (request.headers.origin !== origin) return json(403, { error: "Requests from other sites are refused" });
      const sure = new URLSearchParams(await readBody(request, 2000, "Too much at once")).get("sure") ?? "";
      if (sure.trim().toLowerCase() !== "delete") return ask("Write the word delete first.");
      let all;
      try { all = await close(); } catch (error) { console.error(`An account could not be deleted: ${error.message}`); return html(503, "This did not finish", error.known ? `Your account was not deleted. ${error.message}` : "The server could not tell if your account was deleted. Try again in a while.", "/auth/delete", "Try again"); }
      return { ...gone(all), account: person.account, closed: true };
    },
    /** What a computer asks, with its secret. */
    async ask(request, path) {
      const [, secret] = /^Bearer ([\w-]{43})$/.exec(request.headers.authorization ?? "") ?? [], mark = secret && fingerprint(secret);
      const wait = () => json(429, { error: "Too many requests. Wait a minute and try again" });
      // Looking costs something, so whoever keeps coming with a secret nobody knows has to wait.
      if (mark && !(known.has(mark) ? within(known.get(mark)) : strangers(request))) return wait();
      const computer = mark && await hub.computer(mark, known.has(mark));
      if (known.size > 20_000) known.clear();
      if (computer) known.set(mark, computer.account); else known.delete(mark);
      if (!computer || !mayEnter(computer.email)) return json(401, { error: "This computer is not connected. Run toscanini login" });
      if (path === "/auth/computer" && request.method === "GET") return json(200, { account: computer.account, email: computer.email });
      if (path === "/auth/computer" && request.method === "DELETE") { await hub.removeComputer(mark, computer.account); known.delete(mark); return json(200, {}); }
      if (path === "/api/listen" && request.method === "GET") return json(200, { pass: hub.pass(computer.account) });
      if (path !== "/api/sync" || request.method !== "POST") return json(404, { error: "Not found" });
      const here = arriving(computer.account);
      if (!here) return wait();
      let asked;
      try { asked = cleanChanges(await readBody(request, 5 * 1024 * 1024, "Too much at once")); } catch (error) { return json(400, { error: error.message }); } finally { here(); }
      // What is of another account is refused before anything of it is written.
      if (asked.account !== undefined && asked.account !== computer.account) return json(401, { error: "This computer was connected to another account. Run toscanini logout, and then toscanini login" });
      const over = turn(computer.account);
      if (!over) return wait();
      try {
        const answer = { ...await hub.exchange(computer.account, asked.since, asked.changes, { born: hub.bornOf(computer) }), wrong: asked.wrong }, [left] = [...answer.wrong, ...answer.full];
        // The first version does not know these answers, and would send the same again and again.
        if (left && asked.account === undefined) return json(400, { error: `${left.kind} ${left.id} ${left.fault ? `could not be kept: ${left.fault}` : "does not fit in your account"}. Run toscanini upgrade` });
        return { ...json(200, answer), account: computer.account };
      } finally { over(); }
    },
  };
}
