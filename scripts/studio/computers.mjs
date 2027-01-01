// The computers of a person, on the server. `toscanini login` makes a secret that never leaves that computer except to talk to
// this server, and opens a page here with its fingerprint. When the person says yes, the fingerprint is kept with their account.
//
// A machine in the cloud gets a key instead. It adds to the history of the projects the person chose for it (`POST /api/history`) and
// opens nothing else. It is kept among the computers as `key-<fingerprint>`, a name no computer has, so whoever asks as
// a computer never finds it.
//
// The page of the account in Studio shows both, and changes them through `/api/account`, which needs nothing of Studio itself: it also
// answers when the reads of the day are used up.

import { createHash } from "node:crypto";
import { isId, slugify } from "./flow.mjs";
import { readBody } from "./limits.mjs";
import { AT_ONCE, bare, cleanMiss, cleanRun, nameIn, RECORDS } from "./runs.mjs";
import { faultIn, isKind } from "./sync.mjs";

export const fingerprint = (secret) => createHash("sha256").update(secret).digest("base64url");
/** What the person compares between the terminal and the page. */
export const wordsOf = (mark) => createHash("sha256").update(mark).digest("hex").slice(0, 8).toUpperCase().replace(/(.{4})/, "$1-");
const isMark = (value) => typeof value === "string" && /^[\w-]{43}$/.test(value);
const isListed = (value) => typeof value === "string" && /^(key-)?[\w-]{43}$/.test(value);
/** Whether this is the name of a key among the computers. The one of a computer is only a fingerprint, which can begin like that by chance. */
export const isKey = (mark) => mark.startsWith("key-") && mark.length !== 43;
/** The ids of the projects a key may add to. One from before there could be several has only its `project`. */
export const projectsOf = ({ projects, project }) => (projects === undefined ? [project].filter(Boolean) : JSON.parse(projects));
/** What a name that nobody can read becomes here. `slugify` alone would say "item", and a project can really be called that. */
export const NAMELESS = "";
/** What a key is called while its projects cannot be read. */
export function namesOf(projects) {
  const names = projects.map(({ name }) => name), all = names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
  return all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
}
const safe = (text, most = 80) => String(text).slice(0, most).replace(/[&<>"']/g, (letter) => `&#${letter.charCodeAt(0)};`);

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

const MOST_PROJECTS = 20, WRONG = `Choose from 1 to ${MOST_PROJECTS} projects for a key.`;
const areIds = (value, least) => Array.isArray(value) && value.length >= least && value.length <= MOST_PROJECTS && value.every(isId) && new Set(value).size === value.length;

/** A record from a key as it is kept: in its project, and without any text, whatever it says. Nothing when it is not right. */
function cleanAdded(kind, value, project) {
  try {
    const { texts, from, taken, ...rest } = value, record = bare(kind, (kind === "run" ? cleanRun : cleanMiss)({ ...rest, project })), body = JSON.stringify(record);
    const dates = [record.started, record.finished, record.at].filter(Boolean).map((date) => Date.parse(date));
    if (dates.some((date) => date > Date.now() + 24 * 60 * 60_000)) return null;
    return { kind, name: nameIn(kind, record), date: RECORDS[kind].date(record), body };
  } catch { return null; }
}

export function createComputers({ hub, origin, mayEnter, within, strangers, arriving, turn, keyWithin, page }) {
  const known = new Map(); // which account a secret was of the last time, to stop it before looking
  const json = (status, value) => ({ status, headers: { "Content-Type": "application/json; charset=utf-8" }, body: JSON.stringify(value) });
  const html = (status, ...words) => ({
    status,
    // Without its own policy here, the browser would not say where the form comes from.
    headers: { "Content-Type": "text/html; charset=utf-8", "Referrer-Policy": "same-origin", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" },
    body: page(...words),
  });

  // The cookie is of the whole browser, and a page may still show who was there before. So each form says for whom it was opened.
  const whose = (person) => `<input type="hidden" name="email" value="${safe(person.email, 400)}">`;
  const elsewhere = (email, person, nothing, again) => html(409, "Another account is open in this browser now", `<p>The page you came from was for ${safe(email, 400)}. This browser is now signed in as ${safe(person.email, 400)}. ${nothing}</p>`, again, "Open the page again");

  const keyAs = (id, key) => ({ id, name: key.name, at: key.at, code: wordsOf(id), projects: projectsOf(key) });

  /** Everything the page of the account shows. Without `projects` the reads of the day are used up. */
  async function read(person) {
    const all = (await hub.computers(person.account)).sort((a, b) => a.at.localeCompare(b.at)), projects = await hub.projects(person.account);
    // With one of these the name alone does not say which project it is, so the page also shows the id. A machine needs it too.
    const words = projects?.map(({ name }) => slugify(name, NAMELESS)), twin = (word) => word === NAMELESS || words.filter((other) => other === word).length > 1;
    return {
      email: person.email, computers: all.filter(({ id }) => !isKey(id)).map(({ id, name, at }) => ({ id, name, at, code: wordsOf(id) })), keys: all.filter(({ id }) => isKey(id)).map((key) => keyAs(key.id, key)),
      projects: projects?.map((project, at) => ({ ...project, twin: twin(words[at]) })) ?? null,
    };
  }

  const no = (status, error) => json(status, { error });
  /** The projects with these ids, or what to answer when one of them is not in the account. */
  async function chosen(person, ids) {
    const projects = await hub.projectsWith(person.account, ids);
    return projects.length === ids.length ? { projects } : { problem: no(409, "One of these projects is not in your account anymore.") };
  }

  /** Makes the key whose secret came from the page. The same secret sent again answers with the same key, so there is never a second one. */
  async function makeKey({ secret, projects: ids }, person) {
    if (!isMark(secret)) return no(400, "This key is not complete. Reload the page and try again.");
    if (!areIds(ids, 1)) return no(400, WRONG);
    const mark = `key-${fingerprint(secret)}`, used = "This key was disconnected. Make a new one.";
    let { found: key, taken } = await hub.look(person.account, mark);
    if (!key && !taken) {
      const { projects, problem } = await chosen(person, ids);
      if (problem) return problem;
      const wrong = await hub.addComputer(mark, { account: person.account, email: person.email, name: namesOf(projects), at: new Date().toISOString(), projects: JSON.stringify(ids), kept: "[]" }, person.born, used);
      if (wrong) return no(409, wrong);
      ({ found: key } = await hub.look(person.account, mark));
    }
    return key ? json(200, { key: keyAs(mark, key), line: `TOSCANINI_HISTORY_KEY=${secret}`, host: new URL(origin).host }) : no(409, used);
  }

  /** Gives a key other projects. What it added stays. `was` is what the page had, so an old window never brings back what another one took away. */
  async function changeKey({ id, projects: ids, was }, person) {
    if (!isListed(id) || !isKey(id)) return no(400, "This is not a key.");
    if (!areIds(ids, 1)) return no(400, WRONG);
    if (!areIds(was, 0)) return no(400, "Say which projects the key had.");
    const { projects, problem } = await chosen(person, ids);
    if (problem) return problem;
    const key = await hub.changeKey(id, person.account, projects, was);
    return key ? json(200, keyAs(id, key)) : no(409, "This key was changed or disconnected somewhere else. Look at it again before you change it.");
  }

  async function disconnect({ id }, person) {
    if (!isListed(id)) return no(400, "This is not a computer or a key.");
    if ((await hub.look(person.account, id)).found) await hub.removeComputer(id, person.account);
    return json(200, {});
  }

  /** What a machine in the cloud sends with its key. The answer has one word for each record, and nothing of what is in the account. */
  async function addWith(request, secret) {
    const mark = secret && `key-${fingerprint(secret)}`, account = known.get(mark), wait = () => json(429, { error: "Too many requests. Try again later" }), no = () => json(401, { error: "This key was cancelled or is not right" });
    if (mark && !(account ? keyWithin(mark) && hub.keysOpen(account) : strangers(request))) return wait();
    const key = mark && await hub.computer(mark, !!account);
    if (known.size > 20_000) known.clear();
    if (key) known.set(mark, key.account); else known.delete(mark);
    if (!key || !mayEnter(key.email)) return no();
    // Named apart from the person, who never waits for a key.
    const name = `keys ${key.account}`, here = arriving(name);
    if (!here) return wait();
    let sent;
    try { sent = JSON.parse(await readBody(request, AT_ONCE.all, "Too much at once")); } catch (error) { return json(400, { error: error instanceof SyntaxError ? "This is not a list of tasks" : error.message }); } finally { here(); }
    if (!Array.isArray(sent?.runs) || !Array.isArray(sent.misses) || sent.runs.length + sent.misses.length > AT_ONCE.many) return json(400, { error: "This is not a list of tasks" });
    if (!isId(sent.repository)) return json(400, { error: "This does not say which repository it is from. Run toscanini upgrade" });
    const over = turn(name);
    if (!over) return wait();
    try {
      const words = await hub.add(mark, key.account, sent.repository, (project) => [...sent.runs.map((run) => cleanAdded("run", run, project)), ...sent.misses.map((miss) => cleanAdded("miss", miss, project))]);
      return json(200, { runs: words.slice(0, sent.runs.length), misses: words.slice(sent.runs.length) });
    } catch (error) {
      if (error.stale) return no();
      if (error.status) return json(error.status, { error: error.message, why: error.why });
      throw error;
    } finally { over(); }
  }

  return {
    /** The page where the person says yes. */
    async link(request, query, person) {
      const ask = (status, mark, given) => {
        const name = given || "A computer";
        return html(status, `Connect ${safe(name)}?`, `<p>It will be connected to the account of <strong>${safe(person.email, 400)}</strong>.</p>
<p>Your terminal shows <strong>${wordsOf(mark)}</strong>. If it shows something else, or you did not run <code>toscanini login</code> just now, close this page: whoever sent you here would get your flows.</p>
<p>From the history of your tasks, only verdicts, times, tokens and names of the flow come here. Titles, links and texts stay on that computer until you turn them on there.</p>`, "/", "Not now", { to: "/auth/link", fields: `<input type="hidden" name="id" value="${mark}"><input type="hidden" name="name" value="${safe(name)}">${whose(person)}`, button: "Connect" });
      };
      if (request.method === "GET") {
        const mark = query.get("id");
        if (!isMark(mark)) return html(400, "This link is not complete", "<p>Run <code>toscanini login</code> again and open the whole link.</p>", "/", "Open Studio");
        return ask(200, mark, query.get("name"));
      }
      // A browser always says where a form comes from.
      if (request.headers.origin !== origin) return json(403, { error: "Requests from other sites are refused" });
      const form = new URLSearchParams(await readBody(request, 2000, "Too much at once")), mark = form.get("id"), name = (form.get("name") ?? "").slice(0, 80), email = form.get("email");
      if (!isMark(mark)) return json(400, { error: "This link is not complete" });
      if (!email) return ask(400, mark, name);
      if (email !== person.email) return elsewhere(email, person, "The computer was not connected.", `/auth/link?${new URLSearchParams({ id: mark, name })}`.replaceAll("&", "&amp;"));
      const problem = await hub.addComputer(mark, { account: person.account, email: person.email, name, at: new Date().toISOString() }, person.born);
      if (problem) return html(409, "This computer was not connected", `<p>${problem}</p>`, "/#/account", "See your computers");
      return html(200, "Connected", "<p>Go back to the terminal. Your flows, team and lessons are on their way.</p>", "/", "Open Studio");
    },
    /** What the page of the account reads and changes, for the person who is signed in. */
    async account(request, person) {
      const act = { GET: read, POST: makeKey, PUT: changeKey, DELETE: disconnect }[request.method];
      if (!act) return no(405, "Not allowed");
      try {
        if (act === read) return json(200, await read(person));
        // A browser always says where such a request comes from.
        if (request.headers.origin !== origin) return no(403, "Requests from other sites are refused");
        if (!/^application\/json\b/.test(request.headers["content-type"] ?? "")) return no(415, "Send JSON");
        let given;
        try { given = JSON.parse(await readBody(request, 4000, "Too much at once")); } catch (error) { return no(400, error instanceof SyntaxError ? "This is not JSON" : error.message); }
        // The cookie is of the whole browser, and the page may still show who was there before.
        if (typeof given?.email !== "string") return no(400, "This does not say which account it is for. Reload the page.");
        if (given.email !== person.email) return no(409, "Another account is open in this browser now. Reload the page.");
        return await act(given, person);
      } catch (error) {
        if (error.status) return no(error.status, `${error.message}.`);
        console.error(`The account could not be read or changed: ${error.message}`);
        return no(503, "This did not finish. Try again in a while.");
      }
    },
    /** The page where a person deletes their account. `close` does it, and says if everything is already gone. */
    async remove(request, person, close, out) {
      const gone = (all) => html(200, "Your account is deleted", `<p>${all ? `Everything of ${safe(person.email, 400)} on the web is gone.` : `The account of ${safe(person.email, 400)} is closed, and what is left of it is being deleted now.`}</p>`, out, "Sign out of WorkOS too");
      // The button pressed twice, or in another window.
      if (hub.wasClosed(person.account, person.born)) return { ...gone(false), closed: true };
      const ask = (note = "") => html(note ? 400 : 200, "Delete your account?", `<p>Everything of ${safe(person.email, 400)} on the web is deleted for good: flows, team, lessons and projects. Nobody can bring it back.</p>
<p>Your computers are disconnected, and keep what they have. Your sign-in with WorkOS stays, and signing in again starts an empty account.</p>`, "/", "Keep my account", { to: "/auth/delete", fields: `${whose(person)}<label><span>Write <strong>delete</strong> to confirm</span><input name="sure" required autocomplete="off" autocapitalize="none"></label>${note && `<p class="problem" role="alert">${note}</p>`}`, button: "Delete my account", danger: true });
      if (request.method === "GET") return ask();
      if (request.headers.origin !== origin) return json(403, { error: "Requests from other sites are refused" });
      const form = new URLSearchParams(await readBody(request, 2000, "Too much at once")), sure = form.get("sure") ?? "", email = form.get("email");
      if (!email) return ask("This page was open for too long. Look at the account above, and write the word again.");
      if (email !== person.email) return elsewhere(email, person, "Nothing was deleted.", "/auth/delete");
      if (sure.trim().toLowerCase() !== "delete") return ask("Write the word delete first.");
      let all;
      try { all = await close(); } catch (error) { console.error(`An account could not be deleted: ${error.message}`); return html(503, "This did not finish", `<p>${error.known ? `Your account was not deleted. ${error.message}` : "The server could not tell if your account was deleted. Try again in a while."}</p>`, "/auth/delete", "Try again"); }
      return { ...gone(all), account: person.account, closed: true };
    },
    /** What a computer asks, with its secret. */
    async ask(request, path) {
      const [, secret] = /^Bearer ([\w-]{43})$/.exec(request.headers.authorization ?? "") ?? [];
      if (path === "/api/history" && request.method === "POST") return addWith(request, secret);
      const mark = secret && fingerprint(secret);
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
