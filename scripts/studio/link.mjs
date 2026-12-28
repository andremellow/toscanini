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
  return link && { account: `${link.url} ${link.account}`, email: link.email, address: link.url, pass: async () => (await ask(link, "GET", "/api/listen", undefined, options)).pass, async exchange(since, changes) {
    const answer = await ask(link, "POST", "/api/sync", { since, changes, account: link.account }, options);
    if (answer.account !== undefined && answer.account !== link.account) throw new Error("the server answered for another account. Run toscanini logout and toscanini login");
    return answer;
  } };
};

export async function login(home, { url = usual(), show = () => {}, note = () => {}, wait = 2000, tries = 300, ...options } = {}) {
  const { protocol, hostname: host, origin } = new URL(url);
  if (protocol !== "https:" && !["localhost", "127.0.0.1"].includes(host)) throw new Error("The address needs https");
  const secret = randomBytes(32).toString("base64url"), mark = fingerprint(secret), link = { url: origin, secret };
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
export async function loginCommand(withStudio) {
  const known = await stillConnected();
  if (known) { console.log(`This computer is already connected as ${known.email}. To use another account, run toscanini logout first.`); return; }
  const { email } = await login(undefined, { show: (url, words) => { console.log(`Open this page, here or on your phone, and say yes if it shows ${words}:\n\n  ${url}\n`); openBrowser(url); }, note: (trouble) => console.log(`${trouble}. Still trying…`) });
  console.log(`Connected as ${email}. Bringing both sides together…`);
  const result = await withStudio((store) => bringTogether(store, undefined, email));
  if (!result) { console.log("Nothing was sent, and this computer is not connected. To keep them apart, use another folder: TOSCANINI_HOME=~/.toscanini-other toscanini login"); return; }
  if (result.problem) console.log(`Note: ${result.problem}.`);
  console.log("Done. Your flows, team, lessons and projects are now the same here and on the web, while Studio is open.");
}
export async function logoutCommand() {
  console.log(await logout() ? "Signed out. Everything stays on this computer, and stops being synced." : "This computer is not connected to an account.");
}
