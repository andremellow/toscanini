// Who may open Studio on the web. WorkOS says who the person is, and the list of emails says who may come in:
// other products use the same WorkOS users, so having an account there is not enough.

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createComputers } from "./computers.mjs";

const WORKOS = "https://api.workos.com/user_management";
const DAY = 24 * 60 * 60, SESSION = 7 * DAY, SIGN_IN = 10 * 60;
const now = () => Math.floor(Date.now() / 1000);

const page = (title, text, link, action) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<body style="font: 16px/1.5 system-ui, sans-serif; max-width: 26rem; margin: 20vh auto; padding: 0 1.5rem"><h1 style="font-size: 1.4rem">${title}</h1><p>${text}</p><p><a href="${link}">${action}</a></p></body></html>`;

/** Answers for every request before Studio sees it, or says which `person` is signed in and may go on. */
export function createAccount({ url, clientId, emails, secret, hub, fetcher = fetch }) {
  const { origin, host, protocol } = new URL(url), secure = protocol === "https:";
  const allowed = new Set(emails.map((email) => email.trim().toLowerCase()).filter(Boolean));
  if (!clientId) throw new Error("The WorkOS client id is missing");
  if (!allowed.size) throw new Error("Say which emails may come in");
  if ((secret ?? "").length < 32) throw new Error("The secret needs at least 32 characters");
  if (!secure && !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) throw new Error("Studio on the web needs an https address");
  const computers = createComputers({ hub, origin, allowed, page });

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

  const go = (location, cookies = []) => ({ status: 302, headers: { Location: location, "Set-Cookie": cookies } });
  const show = (status, ...words) => ({ status, headers: { "Content-Type": "text/html; charset=utf-8" }, body: page(...words) });
  const refuse = (status, error) => ({ status, headers: { "Content-Type": "application/json; charset=utf-8" }, body: JSON.stringify({ error }) });
  const failed = () => show(400, "You are not signed in", "Signing in did not finish. It may have taken too long, or started in another window.", "/auth/login", "Try again");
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
    if (!started || !code || query.get("state") !== started.state) return failed();
    let answer;
    try {
      const response = await fetcher(`${WORKOS}/authenticate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_id: clientId, grant_type: "authorization_code", code, code_verifier: verifierOf(started.state) }), signal: AbortSignal.timeout(15_000) });
      if (!response.ok) { console.error(`WorkOS refused a sign-in (${response.status})`); return failed(); }
      answer = await response.json();
    } catch (error) { console.error(`WorkOS could not be reached: ${error.message}`); return failed(); }
    const email = String(answer.user?.email ?? "").toLowerCase();
    let session = "";
    try { session = JSON.parse(Buffer.from(answer.access_token.split(".")[1], "base64url").toString("utf8")).sid ?? ""; } catch { /* signing out then only ends the visit here */ }
    if (answer.user?.email_verified !== true || !allowed.has(email)) {
      return { ...show(403, "This account cannot open Studio", "Studio on the web is not open to everyone yet.", leaving(session).replaceAll("&", "&amp;"), "Use another account") };
    }
    if (!/^[\w-]{1,128}$/.test(answer.user.id ?? "")) return failed();
    return go(started.next || "/#/flows", [cookie("sign_in", "", 0), seal("session", { account: answer.user.id, email, session }, SESSION)]);
  }

  return async function account(request) {
    const { pathname, searchParams } = new URL(request.url, origin), reading = request.method === "GET";
    if (reading && pathname === "/up") return { status: 200, headers: { "Content-Type": "text/plain" }, body: "ok" };
    if ((request.headers.host ?? "").toLowerCase() !== host) return refuse(403, "Open Studio at its own address");
    if (request.headers.origin && request.headers.origin !== origin) return refuse(403, "Requests from other sites are refused");
    if (reading && pathname === "/auth/login") return signIn();
    if (reading && pathname === "/auth/callback") return arrive(request, searchParams);
    if (request.headers.authorization) return computers.ask(request, pathname);
    const person = open(request, "session"), welcome = person && allowed.has(person.email);
    if (reading && pathname === "/auth/logout") return go(leaving(person?.session), [cookie("session", "", 0)]);
    // The list counts on every request, so an old visit does not outlive it.
    if (pathname === "/auth/link" && (reading || welcome)) return welcome ? computers.link(request, searchParams, person) : signIn(`/auth/link?${searchParams}`.slice(0, 400));
    if (welcome) return { person };
    return reading && !/^\/(api|assets)\//.test(pathname) ? go("/auth/login") : refuse(401, "Your visit has ended. Reload the page to sign in again.");
  };
}
