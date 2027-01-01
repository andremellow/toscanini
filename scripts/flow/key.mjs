// A machine in the cloud has no login. With a key (`TOSCANINI_HISTORY_KEY`, made on the web, in Account) the tasks of this checkout go
// to the history of the account: only the `bare` record of runs.mjs, never a title or a text. The key opens nothing else there. It can be
// for several projects, so the name of the repository goes too, or what `TOSCANINI_PROJECT` says in its place.
//
//   .toscanini/runtime/history.json   what each key already got for each project, the problems told here, and the last thing that was said about it
//
// The key itself is never written or shown, and nothing here may stop the work or change its result.

import { execFile } from "node:child_process";
import { request as plainRequest } from "node:http";
import { request as safeRequest } from "node:https";
import { isIP } from "node:net";
import { basename, join } from "node:path";
import { Duplex } from "node:stream";
import { connect as secured } from "node:tls";
import { fingerprint } from "../studio/computers.mjs";
import { isId, slugify } from "../studio/flow.mjs";
import { recordedIn, recordsIn } from "../studio/history.mjs";
import { readLink, serverAt } from "../studio/link.mjs";
import { sizeOf } from "../studio/limits.mjs";
import { AT_ONCE, bare, cleanMiss, freshKey, LARGEST, refOf } from "../studio/runs.mjs";
import { digest, git, inside, json, locked, mainCheckout, readJson, write } from "./common.mjs";
import { checkRuntime, RUNTIME } from "./project.mjs";

const NAME = "TOSCANINI_HISTORY_KEY", PROJECT = "TOSCANINI_PROJECT", WAIT = 4000, OFTEN = 60_000, LONGEST = 1_000_000, PROBLEMS = 100;
const TOO_LARGE = {
  runs: "this task is too long for a history key. Add it later on a computer: toscanini history add <folder>",
  misses: "this problem names too many agents for a history key, so it does not go to your account.",
};

/** The name of the repository a folder is in, as it is written. A project in a folder of a repository has the name of that folder. */
function writtenName(root) {
  if (git(root, ["rev-parse", "--show-prefix"])?.trim()) return basename(root);
  const origin = git(root, ["config", "--get", "remote.origin.url"])?.trim().replace(/[\\/]+$/, "").replace(/\.git$/i, "").split(/[\\/:]/).at(-1);
  return origin || basename(mainCheckout(root));
}
export const repositoryName = (root) => slugify(writtenName(root));

/** What is before the key when the whole line was pasted. */
const LINE = new RegExp(`^["']?\\s*(?:export\\s+)?${NAME}\\s*=\\s*`);
const unquoted = (text = "") => text.trim().replace(/^["']|["']$/g, "").trim();

/** The key for this checkout, `{ name, secret }`, or `{ wrong }` with what to tell the person. With `unread`, the name as it is written, no
    project can be found by it, and only an id helps. Nothing without the variable, or when this
    computer is signed in, because then everything goes with the login. */
export function keyFor(root, env = process.env) {
  const given = (env[NAME] ?? "").trim();
  if (!given || readLink()) return null;
  const secret = unquoted(given.replace(LINE, "")), said = unquoted(env[PROJECT]);
  if (!/^[\w-]{43}$/.test(secret)) return { wrong: `${NAME} is not a whole key, so what runs here does not go to your account. Make a new one on the web, in Account, and paste its line.` };
  // An id can be longer than a name.
  const written = said || writtenName(root), name = isId(said) ? said : slugify(written);
  return { name, secret, ...(slugify(written, "") ? {} : { unread: written.replace(/\s+/g, " ").slice(0, 80) }) };
}

// ---- the way to the server

/** The proxy for an address, or nothing. A cloud machine often has no other way out, and Node's own fetch does not look for one. */
export function proxyFor(url, env = process.env) {
  const { protocol, hostname, port } = new URL(url), value = (name) => env[name.toLowerCase()] || env[name.toUpperCase()] || "";
  if (protocol !== "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(hostname)) return null;
  for (const entry of value("no_proxy").toLowerCase().split(/[\s,]+/).filter(Boolean)) {
    const [, name, only] = /^(.*?)(?::(\d+))?$/.exec(entry), host = name.replace(/^\*?\./, "");
    if (entry === "*" || ((!only || only === (port || "443")) && host && (hostname === host || hostname.endsWith(`.${host}`)))) return null;
  }
  const proxy = value("https_proxy") || value("all_proxy");
  return proxy ? new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(proxy) ? proxy : `http://${proxy}`) : null;
}
const bareHost = (hostname) => hostname.replace(/^\[|\]$/g, "");

/** Looks a name up in a process of its own. Here nothing can stop a lookup, and the command would wait for it at its end, long after the
    time is over, when the name server does not answer. What the machine gives to every Node (`NODE_OPTIONS`) could write in its answer. */
const LOOK = "require('node:dns').lookup(process.argv[1], JSON.parse(process.argv[2]), (error, ...found) => { if (error) throw error; process.stdout.write(JSON.stringify(found)); })";
const lookupWith = (signal) => (name, options, done) => {
  execFile(process.execPath, ["--input-type=commonjs", "-e", LOOK, "--", name, JSON.stringify(options)], { signal, killSignal: "SIGKILL", windowsHide: true, env: { ...process.env, [NAME]: "", NODE_OPTIONS: "" } }, (error, text) => {
    let found;
    try { found = error ? null : JSON.parse(text); } catch { /* the same as no answer */ }
    if (found) done(null, ...found); else done(new Error("This name was not found"));
  });
};

/** Asks the proxy for a line to the server. What goes through it is encrypted from here to there. */
function lineThrough(proxy, host, port, signal) {
  if (!["http:", "https:"].includes(proxy.protocol)) throw new Error("This kind of proxy is not known");
  return new Promise((done, fail) => {
    const who = proxy.username && Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString("base64"), to = `${host}:${port}`;
    const asked = (proxy.protocol === "https:" ? safeRequest : plainRequest)({ host: bareHost(proxy.hostname), port: proxy.port || (proxy.protocol === "https:" ? 443 : 80), method: "CONNECT", path: to, headers: { Host: to, ...(who ? { "Proxy-Authorization": `Basic ${who}` } : {}) }, agent: false, signal, lookup: lookupWith(signal) });
    asked.on("connect", ({ statusCode }, socket) => { socket.on("error", () => {}); if (statusCode === 200) return done(socket); socket.destroy(); fail(new Error(`The proxy answered ${statusCode}`)); });
    asked.on("response", (response) => { response.destroy(); fail(new Error("The proxy did not open a line")); });
    asked.on("error", fail); asked.end();
  });
}

/** The encrypted way over a line, for one request. Node 24 gives up on a request whose socket already has something to read, as if it was left
    from another one, and here that is only the server saying hello. A stream that is no socket is not looked at. */
function encrypted(line, host) {
  const socket = secured({ socket: line, host, ...(isIP(host) ? {} : { servername: host }) });
  return Duplex.from({ readable: socket, writable: socket });
}

/** Sends JSON and answers `{ status, body }`. Goes nowhere else when the server says so, and checks its certificate as usual. */
export async function post(url, headers, value, { signal, env = process.env } = {}) {
  const { protocol, hostname, port, pathname } = new URL(url), host = bareHost(hostname), text = JSON.stringify(value), proxy = proxyFor(url, env);
  const line = proxy && await lineThrough(proxy, hostname, port || 443, signal);
  try {
    return await new Promise((done, fail) => {
      let answer;
      const through = line ? { createConnection: () => encrypted(line, host) } : { agent: false, lookup: lookupWith(signal) };
      const sent = (protocol === "https:" ? safeRequest : plainRequest)({ host, port: port || (protocol === "https:" ? 443 : 80), path: pathname, method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text), ...headers }, signal, ...through }, async (response) => {
        answer = response;
        try {
          let body = "";
          for await (const part of response.setEncoding("utf8")) if ((body += part).length > LONGEST) throw new Error("The answer is too long");
          done({ status: response.statusCode, body });
        } catch (error) { fail(error); }
      });
      // Over a line, the end of the connection is an error of the request too, also when the whole answer was read before.
      sent.on("error", (error) => { if (!answer?.complete) fail(error); }); sent.end(text);
    });
  } finally { line?.destroy(); }
}

// ---- what is remembered in the checkout

const isMap = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
function readMemory(root) {
  const saved = readJson(inside(root, `${RUNTIME}/history.json`)), { said, problems, keys } = isMap(saved) ? saved : {};
  return { said: typeof said === "string" ? said : "", problems: isMap(problems) ? problems : {}, keys: isMap(keys) ? keys : {} };
}
/** Another command may be writing too, so it is read again each time, and only what `change` names is different. */
function remember(root, change) {
  checkRuntime(root);
  return locked(join(root, RUNTIME), () => { const memory = readMemory(root), result = change(memory); write(inside(root, `${RUNTIME}/history.json`), json(memory)); return result; });
}
const markOf = (value) => digest(JSON.stringify(value)).slice(0, 16);
/** The same while only the time of a task went on. */
const shapeOf = (run) => markOf(JSON.parse(JSON.stringify(run, (name, value) => (["worked", "waited", "took", "tokens"].includes(name) ? undefined : value))));

/** A problem that got through, for the account: only its numbers stay in the file. The same address, or the same title without one,
    takes the place of what was told before. */
export function keepProblem(root, miss) {
  const about = markOf([refOf(miss.run), miss.link || miss.title, Boolean(miss.link)]);
  remember(root, ({ problems }) => {
    const before = problems[about], at = new Date(Math.max(Date.parse(miss.at), (Date.parse(before?.at) || 0) + 1)).toISOString();
    // It goes to the end of the list, so the oldest ones make room.
    delete problems[about];
    problems[about] = bare("miss", cleanMiss({ ...miss, at, key: before?.key ?? freshKey(miss) }));
    for (const old of Object.keys(problems).slice(0, -PROBLEMS)) delete problems[old];
  });
}
/** The tasks of this checkout with their titles, and the problems told here, for a place where Studio does not know the project. */
export function toldHere(root, name) {
  const tasks = recordedIn(root).flatMap(({ folder }) => { try { return recordsIn(folder, name).runs; } catch { return []; } });
  const ids = new Map(tasks.map(({ task }) => [refOf(task), task]));
  return { tasks: tasks.map(({ task, ...run }) => ({ id: task, ...run })), misses: Object.values(readMemory(root).problems).filter(isMap).map((miss) => ({ ...miss, project: name, run: ids.get(miss.run) ?? miss.run })) };
}

// ---- sending

/** What this key did not get yet for the project with this name: `{ kind, id, stamp, mark, body }`, problems first and then the newest task. Read one by one, as there is time. */
function* news(root, name, memory, got) {
  for (const [about, problem] of Object.entries(memory.problems)) {
    let body;
    // The file is only text in a folder, so it is made bare again.
    try { body = bare("miss", cleanMiss({ ...problem, project: name })); } catch { continue; }
    const id = `problem ${about}`, mark = markOf(body);
    if (got[id]?.mark !== mark) yield { kind: "misses", id, mark, body };
  }
  for (const { id, folder, mtimeMs } of recordedIn(root)) {
    if (got[id]?.stamp === mtimeMs) continue;
    let run;
    try { [run] = recordsIn(folder, name).runs; } catch { continue; }
    if (!run) continue;
    const body = bare("run", run), mark = markOf(body), shape = shapeOf(body), same = got[id]?.mark === mark;
    // An open task that only took longer goes once a minute at most, as in Studio.
    if (!same && got[id]?.shape === shape && ["open", "waiting"].includes(body.status) && Math.abs(Date.now() - got[id].at) < OFTEN) continue;
    yield { kind: "runs", id, stamp: mtimeMs, mark, shape, body, same };
  }
}

/** Whether the server refuses a record for its size. It puts the id of the project in it, which may be longer than the name it has here. */
const tooLarge = (kind, body) => sizeOf(kind, JSON.stringify({ ...body, project: "p".repeat(64) })) > LARGEST[kind];

/** Sends what is new. In `line`, what to tell the person, "" when it worked, or nothing when there was nothing to learn. In `large`, a line
    for what turned out to be too large to go, which no command said before. */
async function send(root, { name, secret }, env) {
  let url;
  // Its value is not repeated: nobody knows what is in there.
  try { url = serverAt(); } catch { return { line: "TOSCANINI_URL is not an address that starts with https://, so what runs here does not go to your account." }; }
  const { host } = new URL(url), id = digest(`${fingerprint(secret)} ${name}`).slice(0, 12), memory = readMemory(root);
  // Each project has its own memory, so after the name was corrected all of it goes to the right one. What went to the other one stays there.
  let result, signal, batch = [];
  /** Returns the kinds of what is too large and was not said before, with this key or another. */
  const keep = (items) => (!items.length ? [] : remember(root, ({ keys, problems }) => {
    const fresh = [...new Set(items.filter(({ id: item, large }) => large && !Object.values(keys).some((of) => of?.[item]?.large)).map(({ kind }) => kind))];
    const got = isMap(keys[id]) ? keys[id] : {}, alive = new Set([...recordedIn(root).map((task) => task.id), ...Object.keys(problems).map((about) => `problem ${about}`)]);
    for (const { id: item, stamp, mark, shape, large } of items) got[item] = { ...(stamp === undefined ? { mark } : { stamp, mark, shape, at: Date.now() }), ...(large ? { large } : {}) };
    keys[id] = Object.fromEntries(Object.entries(got).filter(([item]) => alive.has(item)));
    return fresh;
  }));
  /** False when it is not worth going on now. */
  async function go() {
    const items = batch, runs = items.filter(({ kind }) => kind === "runs"), misses = items.filter(({ kind }) => kind === "misses");
    batch = [];
    // One time for all of it, from the first one that leaves.
    signal ??= AbortSignal.timeout(WAIT);
    let status, words, why;
    try {
      const answer = await post(`${url}/api/history`, { Authorization: `Bearer ${secret}` }, { repository: name, runs: runs.map(({ body }) => body), misses: misses.map(({ body }) => body) }, { signal, env });
      status = answer.status;
      if (status === 200) { const said = JSON.parse(answer.body); words = [...said.runs, ...said.misses]; } else ({ why } = JSON.parse(answer.body));
    } catch { /* told below, as nothing of the answer can be used */ }
    if (words?.length === items.length) { keep([...runs, ...misses].filter((_, at) => words[at] === "kept" || words[at] === "left")); result = ""; return true; }
    if (status === 401) result = `the key in ${NAME} was cancelled or is not right, so what runs here does not go to your account. Make another one on the web, in Account.`;
    else if (status === 410) result = `no project of the key in ${NAME} is in your account anymore, so what runs here does not go there.`;
    // Only with the word of Studio: a proxy on the way answers 403 too.
    else if (status === 403 && why === "project") result = `the key in ${NAME} may not add to "${name}", so what runs here does not go to your account. Mark the project for this key on the web, in Account. If it has another name in Studio, say that name in ${PROJECT}, or its id when Account shows one.`;
    else if (status === 409 && why === "two") result = `two projects of the key in ${NAME} are called "${name}", so what runs here does not go to your account. Put the id of one in ${PROJECT}. Account shows it beside the name.`;
    // Busy, or something went wrong there: the next command tries again. So it does when only the rest of a long list did not go.
    else if (status !== 429 && !(status >= 500) && result === undefined) result = `${host} could not be reached, so what runs here did not go to your account. It goes with the next command that reaches it. A cloud environment has to allow that address.`;
    return false;
  }
  const quiet = [];
  for (const item of news(root, name, memory, isMap(memory.keys[id]) ? memory.keys[id] : {})) {
    const large = tooLarge(item.kind === "runs" ? "run" : "miss", item.body);
    // Written again with the same in it, or more than the server takes. As many as go at once are never too much together.
    if (item.same || large) { quiet.push({ ...item, large }); continue; }
    if (batch.length === AT_ONCE.many && !await go()) { batch = []; break; }
    batch.push(item);
  }
  if (batch.length) await go();
  return { large: keep(quiet).map((kind) => TOO_LARGE[kind]), line: result };
}

/** After a command: sends what is new with the key of this checkout. Returns the lines for the person, only what is good to know and was
    not said before. */
export async function tell(root, env = process.env) {
  const lines = [];
  try {
    const key = keyFor(root, env);
    if (!key) return lines;
    const { line, large = [] } = key.wrong ? { line: key.wrong } : key.unread ? { line: `the name "${key.unread}" has no letter or number from a to z, so what runs here does not go to your account. Mark its project for this key on the web, in Account, and put the id that Account shows beside the name in ${PROJECT}.` } : await send(root, key, env);
    lines.push(...large);
    if (line === undefined || line === readMemory(root).said) return lines;
    if (remember(root, (memory) => { const fresh = memory.said !== line; memory.said = line; return fresh; }) && line) lines.push(line);
  } catch { /* the work goes on */ }
  return lines;
}
