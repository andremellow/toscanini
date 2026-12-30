// This computer's side of the account: `toscanini login`, `toscanini logout`, and how Studio talks to the server on the web.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fingerprint, wordsOf } from "./computers.mjs";

const homeOf = (home) => resolve(home || process.env.TOSCANINI_HOME || join(homedir(), ".toscanini"));
const fileIn = (home) => join(homeOf(home), "account.json");
const usual = () => process.env.TOSCANINI_URL || JSON.parse(readFileSync(new URL("../web.json", import.meta.url), "utf8")).studio;

/** The server on the web. A secret only goes there over https. */
export function serverAt(url = usual()) {
  const { protocol, hostname: host, origin } = new URL(url);
  if (protocol !== "https:" && !["localhost", "127.0.0.1"].includes(host)) throw new Error("The address needs https");
  return origin;
}

async function ask(link, method, path, body, { fetcher = fetch, timeout = 20_000 } = {}) {
  let response;
  try {
    response = await fetcher(`${link.url}${path}`, { method, headers: { Authorization: `Bearer ${link.secret}`, ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), redirect: "error", signal: AbortSignal.timeout(timeout) });
  } catch { throw new Error(`${new URL(link.url).host} could not be reached`); }
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(answer.error ?? `${new URL(link.url).host} answered ${response.status}`), { status: response.status });
  return answer;
}

export function readLink(home) { try { const link = JSON.parse(readFileSync(fileIn(home), "utf8")); return link.url && link.secret && link.account ? link : null; } catch { return null; } }
/** For sync.mjs. Read every time, so signing in or out counts while Studio is open. */
export const connectWith = (home, options) => () => {
  const link = readLink(home);
  return link && { account: `${link.url} ${link.account}`, email: link.email, address: link.url, login: fingerprint(link.secret), pass: async () => (await ask(link, "GET", "/api/listen", undefined, options)).pass, async exchange(since, changes) {
    const answer = await ask(link, "POST", "/api/sync", { since, changes, account: link.account }, options);
    if (answer.account !== undefined && answer.account !== link.account) throw new Error("the server answered for another account. Run toscanini logout and toscanini login");
    return answer;
  } };
};

export async function login(home, { url, show = () => {}, note = () => {}, wait = 2000, tries = 300, ...options } = {}) {
  const origin = serverAt(url), secret = randomBytes(32).toString("base64url"), mark = fingerprint(secret), link = { url: origin, secret };
  show(`${origin}/auth/link?${new URLSearchParams({ id: mark, name: hostname().replace(/\.local$/, "") })}`, wordsOf(mark));
  let trouble = "", failures = 0;
  for (let turn = 0; turn < tries; turn += 1) {
    await new Promise((done) => setTimeout(done, wait));
    let person;
    trouble = "";
    try { person = await ask(link, "GET", "/auth/computer", undefined, options); } catch (error) { if (error.status === 401) { failures = 0; continue; }
      if (error.status && error.status !== 429 && error.status < 500) throw error;
      // Once is a bad moment. Twice in a row the person should know why nothing happens.
      trouble = error.message; if ((failures += 1) === 2) note(trouble);
      continue;
    }
    mkdirSync(homeOf(home), { recursive: true });
    writeFileSync(fileIn(home), `${JSON.stringify({ ...link, ...person }, null, 2)}\n`, { mode: 0o600 });
    return person;
  }
  throw new Error(trouble ? `${trouble}. Run toscanini login again later` : "Nobody said yes in time. Run toscanini login again");
}
export async function logout(home, options) {
  const link = readLink(home);
  if (!link) return false;
  rmSync(fileIn(home), { force: true });
  await ask(link, "DELETE", "/auth/computer", undefined, options).catch((error) => { if (error.status !== 401) throw new Error(`This computer is signed out, but ${error.message}, so the server still knows it`); });
  return true;
}

function openBrowser(url) {
  const [command, ...args] = process.platform === "darwin" ? ["open", url] : process.platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler", url] : ["xdg-open", url];
  const child = spawn(command, args, { stdio: "ignore", detached: true });
  child.on("error", () => {});
  child.unref();
}
/** Asks in the terminal. Without one, the answer is no. */
async function agreed(question) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
  const talk = createInterface({ input: process.stdin, output: process.stdout });
  try { return /^y(es)?$/i.test((await talk.question(`${question} [y/N] `)).trim()); } finally { talk.close(); }
}
export const syncOf = (store, home, options) => store.sync({ connect: connectWith(home, options) });
export const WHAT_GOES = "What goes to your account from the history of your tasks: verdicts, times, tokens, the names of the flow and its agents, and how many problems got through. Titles, links and what you and the agents wrote stay on this computer.";
const RISK = "Agents quote real things when they find a problem, such as the name or the email of a customer. Code and what looks like a password, an email or a document number is taken out first, but a name cannot be recognized.";
/** The texts of the history go only after a person says so, in a terminal or in Studio. An agent cannot do it for them. */
export async function chooseTexts(store, on, home, { ask: question = agreed, project, ...options } = {}) {
  const sync = syncOf(store, home, options), of = project ? ` of ${project.name}` : "";
  // A name that two projects have, or that a terminal reads in its own way, does not find this one again.
  const only = !project ? "" : /^[\w .-]+$/.test(project.name) && store.projects().items.filter(({ name }) => name.toLowerCase() === project.name.toLowerCase()).length === 1 ? ` --project "${project.name}"` : ` --project ${project.id}`;
  if (!sync.status().on) throw new Error("This computer is not connected to an account, so nothing goes anywhere. Run toscanini login first");
  // All may have ended on the web, and this computer did not hear it yet.
  if (on && project && sync.status().texts) await sync.now().catch(() => {});
  if (on && project && sync.status().texts) { console.log(`The texts of all projects already go to your account, ${project.name} too. To choose one by one, first run: toscanini history texts off`); return; }
  if (on && !await question(`${RISK}\nSend titles, links and texts${of} too, also of the tasks that already ran here?`)) { console.log("Nothing changed. Only a person can turn this on, in a terminal or in Studio, in History."); return; }
  // What the person said on the web before this is heard first, so it does not count as said after it.
  if (on) await sync.now().catch(() => {});
  sync.texts(on, project?.id);
  await sync.now().catch(() => {});
  const { problem, texts, textsOf } = sync.status();
  if (on && !texts && !textsOf.includes(project?.id)) throw new Error("The texts were taken out of your account on the web, so nothing goes. Run this again to send them");
  console.log(`${on ? `Titles, links and texts${of} go to your account from now on. To stop, and take them out of there: toscanini history texts off${only}` : `Titles, links and texts of what runs here${project ? ` in ${project.name}` : ""} stay on this computer${problem ? "" : ", and are not in your account"}.`}${problem ? `\nNote: your account does not know it yet: ${problem}. It is told when Studio can reach it.` : ""}`);
}
/** The first time both sides come together. What was with another account only goes when the person says so. */
export async function bringTogether(store, home, email, { ask: question = agreed, ...options } = {}) {
  const sync = store.sync({ connect: connectWith(home, options) });
  if (sync.other()) {
    if (!await question(`This Studio was synced with another account before. Put all its flows, team, lessons and projects in ${email} too?`)) { await logout(home, options); return false; }
    sync.accept();
  }
  await sync.now();
  return sync.status();
}
/** The account of this computer, if the web still knows it. A computer disconnected there can sign in again. */
export async function stillConnected(home, options) {
  const link = readLink(home), known = link && await ask(link, "GET", "/auth/computer", undefined, options).then(() => true, (error) => error.status !== 401);
  if (link && !known) rmSync(fileIn(home), { force: true });
  return known ? link : null;
}
export async function loginCommand(withStudio, { home, ask: question = agreed, open = openBrowser, ...options } = {}) {
  const known = await stillConnected(home, options);
  if (known) { console.log(`This computer is already connected as ${known.email}. To use another account, run toscanini logout first.`); return; }
  const { email } = await login(home, { ...options, show: (url, words) => { console.log(`Open this page, here or on your phone, and say yes if it shows ${words}:\n\n  ${url}\n`); open(url); }, note: (trouble) => console.log(`${trouble}. Still trying…`) });
  console.log(`Connected as ${email}. Bringing both sides together…`);
  const result = await withStudio(async (store) => {
    // Asked before the texts go. No is the answer of whoever only presses Enter, and a yes from another login does not count.
    console.log(`\n${WHAT_GOES}`);
    const yes = await question(`${RISK}\nSend titles, links and texts too?`), result = await bringTogether(store, home, email, { ask: question, ...options });
    if (result) { const sync = syncOf(store, home, options); sync.texts(yes); if (yes) await sync.now().catch(() => {}); }
    return result;
  });
  if (!result) { console.log("Nothing was sent, and this computer is not connected. To keep them apart, use another folder: TOSCANINI_HOME=~/.toscanini-other toscanini login"); return; }
  if (result.problem) console.log(`Note: ${result.problem}.`);
  console.log("Done. Your flows, team, lessons and projects are now the same here and on the web, while Studio is open.");
}
export async function logoutCommand() {
  console.log(await logout() ? "Signed out. Everything stays on this computer, and stops being synced." : "This computer is not connected to an account.");
}
