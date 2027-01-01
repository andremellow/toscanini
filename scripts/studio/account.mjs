// Who may open Studio on the web. WorkOS says who the person is, and anyone with a confirmed email may come in and only sees
// what is theirs. With a list of emails, only they come in.

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { extname } from "node:path";
import { createComputers } from "./computers.mjs";
import { createLimit, createTurns, placeOf } from "./limits.mjs";

const WORKOS = "https://api.workos.com/user_management";
const DAY = 24 * 60 * 60, SESSION = 7 * DAY, SIGN_IN = 10 * 60, HOUR = 60 * 60_000;
/** Where a request comes from. Laravel Cloud is behind Cloudflare, which writes the first one itself and takes out what a visitor made up. */
const addressOf = (request) => placeOf(request.headers["cf-connecting-ip"] ?? request.headers["x-forwarded-for"]?.split(",").at(-1) ?? request.socket?.remoteAddress);
const now = () => Math.floor(Date.now() / 1000);

// The small pages of the server look like Studio (studio/src/styles.css), without its script or its letters.
const STYLE = `:root { --ink: #1a1a1a; --line: #d9d9dc; font: 14px/1.45 system-ui, sans-serif; color: var(--ink); background: #fff; }
* { box-sizing: border-box; } body, h1, p { margin: 0; } :focus-visible { outline: 2px solid #2f6bff; outline-offset: 2px; }
header { display: flex; align-items: center; min-height: 57px; padding: 8px 24px; border-bottom: 1px solid #eaeaec; } .brand { font-size: 15px; font-weight: 600; color: inherit; text-decoration: none; }
main { display: grid; gap: 12px; max-width: 588px; margin: 0 auto; padding: 56px 24px 60px; overflow-wrap: anywhere; } h1 { font-size: 24px; font-weight: 600; letter-spacing: -0.01em; }
code { padding: 2px 6px; border-radius: 6px; background: #ededf0; font: 12.5px ui-monospace, monospace; } form { display: grid; gap: 12px; } label { display: grid; gap: 6px; justify-items: start; }
input { width: 190px; height: 34px; padding: 0 9px; border: 1px solid var(--line); border-radius: 8px; font: inherit; color: inherit; } .problem { color: #a33a08; }
.row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; } .solid, .outline { display: inline-flex; align-items: center; justify-content: center; height: 34px; padding: 0 14px; border: 1px solid var(--ink); border-radius: 8px; background: var(--ink); color: #fff; font: 500 13px system-ui, sans-serif; text-decoration: none; cursor: pointer; }
.outline { border-color: var(--line); background: #fff; color: var(--ink); } .outline:hover { border-color: var(--ink); } .danger { border-color: #b3261e; background: #b3261e; }
@media (max-width: 700px) { header { padding: 8px 16px; } main { padding: 32px 16px 48px; } input { width: 100%; height: 44px; font-size: 16px; } label { justify-items: stretch; } .solid, .outline { height: 44px; border-radius: 22px; } }`;
/** One thing to read, and where to go from there. With `form`, its button is the first thing to press. */
const page = (title, text, link, action, form) => {
  const row = `<div class="row">${form ? `<button class="solid${form.danger ? " danger" : ""}">${form.button}</button>` : ""}<a class="${form ? "outline" : "solid"}" href="${link}">${action}</a></div>`;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>${STYLE}</style>
<body><header><a class="brand" href="/">Toscanini</a></header><main><h1>${title}</h1>${text}${form ? `<form method="post" action="${form.to}">${form.fields}${row}</form>` : row}</main></body></html>`;
};

/** Answers for every request before Studio sees it, or says which `person` is signed in and may go on. */
export function createAccount({ url, clientId, emails = [], secret, hub, perMinute = 300, fetcher = fetch }) {
  const { origin, host, protocol } = new URL(url), secure = protocol === "https:";
  const allowed = new Set(emails.map((email) => email.trim().toLowerCase()).filter(Boolean));
  if (!clientId) throw new Error("The WorkOS client id is missing");
  if ((secret ?? "").length < 32) throw new Error("The secret needs at least 32 characters");
  if (!secure && !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) throw new Error("Studio on the web needs an https address");
  const mayEnter = (email) => !allowed.size || allowed.has(email), within = createLimit(perMinute);
  // Each address has its own share, so a stranger who keeps trying does not keep others out.
  const tries = createLimit(120), triesADay = createLimit(3000, 24 * HOUR), signIns = createLimit(30), looks = createLimit(12, HOUR);
  const computers = createComputers({ hub, origin, mayEnter, within, strangers: (request) => tries(addressOf(request)) && triesADay(addressOf(request)), arriving: createTurns(2, 40), turn: createTurns(2, 12), keyWithin: createLimit(60), page });
  // Which sign-ins and visits ended. A sign-in counts once. A visit that ended is also kept in the shared copy, for the next server.
  const used = new Map(), visits = new Map();
  const remember = (map, name, value, until) => { if (map.size > 20_000) for (const [other, item] of map) if (item.until < now()) map.delete(other); map.set(name, { value, until }); };
  async function ended(person) {
    const { visit, until } = person;
    // A visit from before the account was deleted ended with it.
    if (hub.wasClosed(person.account, person.born)) return true;
    if (visits.has(visit)) return visits.get(visit).value;
    const over = await hub.visitEnded(visit) || (await hub.closed(person.account)) >= person.born;
    // Someone may have signed out while this was looking.
    if (!visits.has(visit)) remember(visits, visit, over, until);
    return visits.get(visit).value;
  }

  const sign = (use, text) => createHmac("sha256", secret).update(`${use}:${text}`).digest("base64url");
  // `__Host-` makes the browser refuse the cookie from any other address or without https.
  const cookieName = (use) => `${secure ? "__Host-" : ""}toscanini_${use}`;
  const cookie = (use, value, age) => `${cookieName(use)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? "; Secure" : ""}`;
  const seal = (use, value, age) => { const text = Buffer.from(JSON.stringify({ ...value, until: now() + age })).toString("base64url"); return cookie(use, `${text}.${sign(use, text)}`, age); };
  function open(request, use) {
    for (const item of (request.headers.cookie ?? "").split(/;\s*/)) {
      if (!item.startsWith(`${cookieName(use)}=`)) continue;
      const [text, mark = ""] = item.slice(cookieName(use).length + 1).split("."), right = Buffer.from(sign(use, text)), given = Buffer.from(mark);
      if (right.length !== given.length || !timingSafeEqual(right, given)) continue;
      const value = JSON.parse(Buffer.from(text, "base64url").toString("utf8"));
      if (value.until > now()) return value;
    }
    return null;
  }

  /** Here it ends at once. The shared copy hears it too, and again later if it could not now. */
  function endVisit({ visit, until }, tries = 5) {
    remember(visits, visit, true, until);
    return hub.endVisit(visit, until).catch((error) => { console.error(`A visit could not be ended yet: ${error.message}`); if (tries) setTimeout(() => endVisit({ visit, until }, tries - 1), 30_000).unref(); });
  }

  /** Tries again on its own when Firestore does not answer. The next sign-in and the next server go on from there too. */
  const clear = (account, tries = 5) => hub.clear(account).then(() => true, (error) => {
    console.error(`An account is not empty yet: ${error.message}`);
    if (tries) setTimeout(clear, 60_000, account, tries - 1).unref();
    return false;
  });
  async function close({ account, born }) {
    await hub.close(account, born);
    // The page answers in time, also when there is much to delete.
    return Promise.race([clear(account), new Promise((done) => { setTimeout(done, 8000, false).unref(); })]);
  }

  const go = (location, cookies = []) => ({ status: 302, headers: { Location: location, "Set-Cookie": cookies } });
  const show = (status, ...words) => ({ status, headers: { "Content-Type": "text/html; charset=utf-8" }, body: page(...words) });
  const refuse = (status, error) => ({ status, headers: { "Content-Type": "application/json; charset=utf-8" }, body: JSON.stringify({ error }) });
  const failed = () => show(400, "You are not signed in", "<p>Signing in did not finish. It may have taken too long, or started in another window.</p>", "/auth/login", "Try again");
  const leaving = (session) => (session ? `${WORKOS}/sessions/logout?${new URLSearchParams({ session_id: session, return_to: origin })}` : "/auth/login");
  // It comes from the state, so it does not have to be kept anywhere.
  const verifierOf = (state) => sign("verifier", state);

  function signIn(next = "") {
    const state = randomBytes(24).toString("base64url");
    const ask = { client_id: clientId, redirect_uri: `${origin}/auth/callback`, response_type: "code", provider: "authkit", state, code_challenge: createHash("sha256").update(verifierOf(state)).digest("base64url"), code_challenge_method: "S256" };
    return go(`${WORKOS}/authorize?${new URLSearchParams(ask)}`, [seal("sign_in", { state, next }, SIGN_IN)]);
  }

  async function arrive(request, query) {
    const started = open(request, "sign_in"), code = query.get("code");
    if (!started || !code || query.get("state") !== started.state || used.has(started.state)) return failed();
    remember(used, started.state, true, started.until);
    let answer;
    try {
      const response = await fetcher(`${WORKOS}/authenticate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_id: clientId, grant_type: "authorization_code", code, code_verifier: verifierOf(started.state) }), signal: AbortSignal.timeout(15_000) });
      if (!response.ok) { console.error(`WorkOS refused a sign-in (${response.status})`); return failed(); }
      answer = await response.json();
    } catch (error) { console.error(`WorkOS could not be reached: ${error.message}`); return failed(); }
    const email = String(answer.user?.email ?? "").toLowerCase();
    let session = "";
    try { session = JSON.parse(Buffer.from(answer.access_token.split(".")[1], "base64url").toString("utf8")).sid ?? ""; } catch { /* signing out then only ends the visit here */ }
    const verified = answer.user?.email_verified === true;
    if (!verified || !mayEnter(email)) {
      return { ...show(403, "This account cannot open Studio", `<p>${verified ? "Studio on the web is not open to everyone yet." : "Its email is not confirmed yet."}</p>`, leaving(session).replaceAll("&", "&amp;"), "Use another account") };
    }
    if (!/^[\w-]{1,128}$/.test(answer.user.id ?? "")) return failed();
    const born = Date.now();
    // Someone who deleted their account starts from nothing, so what was left of it goes first.
    try { await hub.clear(answer.user.id); } catch (error) { console.error(`An account is not empty yet: ${error.message}`); return failed(); }
    return go(started.next || "/#/flows", [cookie("sign_in", "", 0), seal("session", { account: answer.user.id, email, session, born, visit: randomBytes(18).toString("base64url") }, SESSION)]);
  }

  return async function account(request) {
    const { pathname, searchParams } = new URL(request.url, origin), reading = request.method === "GET";
    if (reading && pathname === "/up") return { status: 200, headers: { "Content-Type": "text/plain" }, body: "ok" };
    if ((request.headers.host ?? "").toLowerCase() !== host) return refuse(403, "Open Studio at its own address");
    if (request.headers.origin && request.headers.origin !== origin) return refuse(403, "Requests from other sites are refused");
    if (reading && pathname === "/auth/login") return signIn();
    if (reading && pathname === "/auth/callback") return signIns(addressOf(request)) ? arrive(request, searchParams) : show(429, "Too many tries", "<p>Wait a minute and try again.</p>", "/auth/login", "Try again");
    if (request.headers.authorization) return computers.ask(request, pathname);
    // The list counts on every request, so an old visit does not outlive it.
    const person = open(request, "session");
    // A cookie from before this had only its last day.
    if (person) person.born ??= (person.until - SESSION) * 1000;
    if (reading && pathname === "/auth/logout") {
      if (person?.visit && !visits.get(person.visit)?.value) await endVisit(person);
      return go(leaving(person?.session), [cookie("session", "", 0)]);
    }
    const welcome = person?.visit && mayEnter(person.email) && !(await ended(person));
    if (welcome && !within(person.account, pathname === "/api/skill-text" ? 5 : 1)) return refuse(429, "Too many requests. Wait a minute and try again.");
    // GitHub gives this server so many answers an hour, for everyone together.
    if (welcome && pathname.startsWith("/api/github/") && !looks(person.account)) return refuse(429, "You opened many links to GitHub. Wait a few minutes and try again.");
    if (pathname === "/auth/link" && (reading || welcome)) return welcome ? computers.link(request, searchParams, person) : signIn(`/auth/link?${searchParams}`.slice(0, 400));
    if (pathname === "/api/account" && welcome) return computers.account(request, person);
    // Where the computers were before they had a page in Studio. A form that an old window still sends changes nothing.
    if (pathname === "/auth/computers" && (reading || welcome)) return welcome ? { ...go("/#/account"), status: reading ? 302 : 303 } : signIn("/#/account");
    if (pathname === "/auth/delete" && (reading || welcome || (person && hub.wasClosed(person.account, person.born)))) {
      if (!welcome && reading) return signIn("/auth/delete");
      const answer = await computers.remove(request, person, () => close(person), leaving(person.session).replaceAll("&", "&amp;"));
      return answer.closed ? { ...answer, headers: { ...answer.headers, "Set-Cookie": [cookie("session", "", 0)] } } : answer;
    }
    if (welcome) return { person };
    // Only a page leads to the sign-in. A browser also asks for the icon by itself, and a second sign-in would take the place of the one that started.
    return reading && !/^\/(api|assets)\//.test(pathname) && ["", ".html"].includes(extname(pathname)) ? go("/auth/login") : refuse(401, "Your visit has ended. Reload the page to sign in again.");
  };
}
