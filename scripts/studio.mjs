import { spawn } from "node:child_process";
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { arrive, lookout, repositories, unusedAt, useRepository } from "./flow/arrive.mjs";
import { mapAgents } from "./studio/changes.mjs";
import { cleanFlow, isId } from "./studio/flow.mjs";
import { agentsOver, allTasks, collect, oneTask } from "./studio/history.mjs";
import { connectWith } from "./studio/link.mjs";
import { createLimit, createOutbox, createTurns, readBody } from "./studio/limits.mjs";
import { check, linkKey, localAddresses } from "./studio/network.mjs";
import { activity, inspectFolder, installedIn, resolveFolder } from "./studio/projects.mjs";
import { flowOnGitHub, localSkills, skillsOnGitHub, skillText } from "./studio/skills.mjs";
import { Conflict, NotFound, openStore } from "./studio/store.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const pages = join(root, "studio", "dist");
const data = (name) => JSON.parse(readFileSync(join(root, "studio", "data", name), "utf8"));
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".json": "application/json; charset=utf-8" };
const DEFAULT_PORT = 4400;
// Where the page waits for news, once the person has an account.
const LISTENING = "https://firestore.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com";
const hasFolder = ({ path }) => path !== ""; // a project from another computer has none here
const STORED = ["flows", "projects", "members", "lessons", "kept", "texts", "suggestions", "shared", "repository"];

const NOT_SAVED = "This is too large to save";
/** What went wrong inside is for the log of the server, not for whoever asked. */
const inside = (error) => !!error.code || !!error.errno || (error.constructor !== Error && !(error instanceof Conflict) && !(error instanceof NotFound));

/** On the web, `gate` answers for whoever is not signed in, each person has their own Studio, and nothing that looks at this computer's folders exists. */
export function createStudio({ home, userHome, fetcher, lan = false, web = null, secure = false, gate, every = 15_000, version = readFileSync(join(root, "VERSION"), "utf8").trim() } = {}) {
  // One person cannot hold the server for the others: so many requests at once, and fewer that ask GitHub.
  const rooms = new Map(), turn = createTurns(8, 60), large = createTurns(3, 12), links = createTurns(1, 4), texts = createTurns(4, 20), effort = createLimit(400_000_000), outbox = createOutbox(25_000_000, 150_000_000);
  const leave = (room) => { if (room.gone && !room.busy) { room.stop(); room.store.close(); if (room.folder !== home) rmSync(room.folder, { recursive: true, force: true }); } };
  const forget = (name) => { const room = rooms.get(name); if (room) { rooms.delete(name); room.gone = true; leave(room); } };
  const roomOf = (person) => {
    if (web && !person) throw new Error("Nobody is signed in");
    const name = person?.account ?? "", time = Date.now();
    // On the web everything comes back from the shared copy, so a room nobody used for a while can go.
    if (web) for (const [other, { busy, used }] of rooms) if (!busy && other !== name && (time - used > 10 * 60_000 || rooms.size > 200)) forget(other);
    if (!rooms.has(name)) rooms.set(name, { ...openRoom(person), busy: 0, writes: 0, gone: false });
    return Object.assign(rooms.get(name), { used: time });
  };

  function openRoom(person) {
    const folder = person ? mkdtempSync(join(home, "room-")) : home, store = openStore(folder, undefined, { passing: !!web });
    const sync = store.sync(web ? { connect: () => web.connect(person), place: "the web" } : { connect: connectWith(home, { fetcher }) });
    // A room on the web may have been emptied since the page was opened.
    const filled = async () => { if (web) await sync.upTo(1); };
    const folders = () => store.projects().items.filter(hasFolder).map(({ path }) => path);
    const skills = () => (web ? localSkills(join(root, "skills"), [], null) : localSkills(join(root, "skills"), store.projects().items.filter(hasFolder), userHome));
    // In a flow from someone else, nobody is from this team.
    const strangers = (flow) => mapAgents(cleanFlow(flow), (agent) => ({ ...agent, member: "" }));
    const publicSkill = ({ file, folder, ...skill }) => skill;

    const routes = {
      "GET /api/state": () => {
        // The page has the team, so it dresses the agents itself. Here each skill would be repeated in every one of them.
        const flows = store.flows([]), projects = store.projects([]), team = store.team();
        return {
          version, web: !!web, sync: sync.status(), folder: web ? "" : store.database, flows: flows.items, projects: projects.items, members: team.items, lessons: store.lessons(), kept: store.kept(), problems: [...flows.problems, ...projects.problems, ...team.problems],
          skills: skills().map(publicSkill), catalog: data("catalog.json"), community: data("community-flows.json").map((item) => ({ ...item, flow: cleanFlow(item.flow) })), ready: { small: cleanFlow(data("small-team-flow.json")), complete: cleanFlow(data("default-flow.json")) }, recommended: data("recommended.json"),
        };
      },
      "GET /api/news": ({ query }) => sync.upTo(query.has("seq") ? Number(query.get("seq")) : Infinity),
      "GET /api/listen": async () => ({ pass: await sync.pass() }),
      "GET /api/activity": () => { const other = repositories(store); return Object.fromEntries(store.projects().items.filter(hasFolder).map((project) => { const unused = unusedAt(project.path); return [project.id, { ...activity(project.path), ...(other[project.id] ? { repository: other[project.id] } : {}), ...(unused.length ? { unused } : {}) }]; })); },
      "GET /api/history": async () => { await filled(); return allTasks(store); },
      "GET /api/eval": async ({ query }) => { await filled(); if (!web) collect(store); return agentsOver(store, query.get("project") ?? ""); },
      "GET /api/history/:id": async ({ id, query }) => {
        await filled();
        const project = String(query.get("project") ?? ""), task = isId(id) && isId(project) && oneTask(store, project, id);
        if (!task) throw new NotFound("This task is not kept anymore");
        return task;
      },
      "PUT /api/texts": async ({ input }) => { if (!web && input.on === true) await sync.now().catch(() => {}); sync.texts(input.on === true, input.project); return {}; },
      "GET /api/found": () => ({ folders: installedIn(folders(), userHome) }),
      "GET /api/inspect": ({ query }) => inspectFolder(query.get("path")),
      "POST /api/skill-text": async ({ input }) => ({ text: await skillText(input.skill, skills(), fetcher) }),
      "POST /api/github/skills": async ({ input }) => skillsOnGitHub(input.link, fetcher),
      "POST /api/github/flow": async ({ input }) => { const found = await flowOnGitHub(input.link, fetcher); return { ...found, flow: strangers(found.flow) }; },
      "POST /api/check-flow": ({ input }) => ({ flow: strangers(input.flow), scripts: [] }),
      "POST /api/flows": ({ input }) => store.createFlow(input.flow, input.project),
      "PUT /api/flows/:id": ({ id, input }) => store.saveFlow(id, input.flow, input.rev, input.sides),
      "DELETE /api/flows/:id": ({ id }) => { store.removeFlow(id); return {}; },
      "PUT /api/shared/:id": ({ id }) => store.shareFlow(id),
      "PUT /api/repository/:id": ({ id, input }) => useRepository(store, id, { rev: Number(input.rev), mark: input.mark, replaces: input.replaces }),
      "POST /api/projects": ({ input }) => {
        const path = resolveFolder(input.project?.path);
        if (store.unplaced().some(({ name }) => name === input.project.name)) throw new Error(`"${input.project.name}" is already here, from another computer. Run toscanini init in ${path} to connect them`);
        // A folder with its own flow goes on with it.
        if (!input.project.flow && existsSync(join(path, ".toscanini", "flow.json"))) return arrive(store, path, { asked: true, path, name: input.project.name }).project;
        return store.createProject({ ...input.project, path });
      },
      "PUT /api/projects/:id": ({ id, input }) => store.saveProject(id, input.project, input.rev, input.sides),
      "DELETE /api/projects/:id": ({ id }) => { store.removeProject(id); return {}; },
      "PUT /api/kept/:id": ({ id }) => { store.settleKept(id, true); return {}; },
      "DELETE /api/kept/:id": ({ id }) => { store.settleKept(id, false); return {}; },
      "POST /api/members": ({ input }) => store.createMember(input.member),
      "PUT /api/members/:id": ({ id, input }) => store.saveMember(id, input.member, input.rev),
      "DELETE /api/members/:id": ({ id }) => { store.removeMember(id); return {}; },
      "POST /api/lessons": ({ input }) => store.addLesson(input.lesson),
      "PUT /api/lessons/:id": ({ id, input }) => store.saveLesson(id, input.lesson, input.rev),
      "DELETE /api/lessons/:id": ({ id }) => { store.removeLesson(id); return {}; },
      "PUT /api/suggestions/:id": ({ id, input }) => store.decide(id, input),
    };

    if (web) for (const route of ["GET /api/activity", "GET /api/found", "GET /api/inspect", "POST /api/projects", "PUT /api/repository/:id", "PUT /api/suggestions/:id"]) delete routes[route];
    // Tasks that run while Studio is open are kept, and go to the account with the rest.
    const send = () => { sync.touch(); return sync.now().catch(() => {}); };
    const flows = lookout(store);
    let looking = false;
    const keep = async () => {
      try { if (collect(store)) send(); } catch { /* the next time */ }
      // A flow that a repository got since the last look shows too. What the account has is heard first, because it may be there already.
      if (looking) return;
      looking = true;
      try { const fresh = flows.fresh(); if (fresh.length && await sync.now().then(() => true, () => false) && flows.look(fresh)) send(); } catch { /* the next time */ }
      looking = false;
    };
    const timer = web ? null : setInterval(keep, every).unref();
    return { folder, store, sync, routes, stop: () => clearInterval(timer) };
  }

  const key = lan ? linkKey(roomOf().store.root) : null;
  if (!web) roomOf();

  function page(path, response) {
    let file = join(pages, normalize(decodeURIComponent(path)));
    if (file !== pages && !file.startsWith(pages + sep)) file = pages;
    if (!existsSync(file) || !statSync(file).isFile()) {
      if (extname(path)) { response.writeHead(404); response.end(); return; }
      file = join(pages, "index.html");
    }
    response.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-store" });
    createReadStream(file).pipe(response);
  }

  const server = createServer(async (request, response) => {
    let room;
    const over = [], { socket } = request;
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Content-Security-Policy", `default-src 'self'; connect-src 'self' ${LISTENING}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`);
    if (secure) response.setHeader("Strict-Transport-Security", "max-age=31536000");
    // An answer that is not read is dropped after a while, or before that when the room is needed for others.
    const reply = (status, headers, body, name = "") => {
      const bytes = Buffer.from(body ?? "");
      if (web) {
        const drop = () => { clearTimeout(late); socket.destroy(); }, late = setTimeout(() => { gone(); drop(); }, 120_000).unref(), gone = outbox(name, bytes.length, drop);
        const end = () => { clearTimeout(late); gone(); socket.off("close", end); };
        response.on("close", end); socket.on("close", end);
      }
      response.writeHead(status, { "Cache-Control": "no-store", ...headers }); response.end(bytes);
    };
    // The text first: when it cannot be made, there is still an answer to give.
    let who = "";
    const send = (status, value, headers = {}) => reply(status, { "Content-Type": TYPES[".json"], ...headers }, JSON.stringify(value), who);
    try {
      const answer = await gate?.(request);
      if (answer?.closed) forget(answer.account);
      if (answer?.status) return reply(answer.status, answer.headers, answer.body, answer.account);
      const { refuse, cookie } = gate ? {} : check(request, key);
      if (refuse) return send(403, { error: refuse });
      if (cookie) { response.writeHead(302, { "Set-Cookie": cookie, Location: "/", "Cache-Control": "no-store" }); return response.end(); }
      const url = new URL(request.url, "http://studio");
      if (!url.pathname.startsWith("/api/")) {
        if (request.method !== "GET") return send(405, { error: "Not allowed" });
        return page(url.pathname, response);
      }
      if (request.method !== "GET" && !/^application\/json\b/.test(request.headers["content-type"] ?? "")) return send(415, { error: "Send JSON" });
      const [, , group, id] = url.pathname.split("/");
      who = answer?.person?.account ?? "";
      const kind = url.pathname === "/api/state" ? large : url.pathname.startsWith("/api/github/") ? links : url.pathname === "/api/skill-text" ? texts : null;
      if (web && !effort(who, 0)) return send(429, { error: "Too many requests. Wait a minute and try again." });
      if (web) for (const next of [turn, kind].filter(Boolean)) {
        const end = next(who);
        if (!end) return send(429, { error: "Too many requests at the same time. Try again" });
        over.push(end);
      }
      const enter = () => { room = roomOf(answer?.person); room.busy += 1; };
      enter();
      if (web) effort(who, room.sync.size());
      // On the web the shared copy is the only one that lasts, so nothing is shown or called saved without it.
      if (web && (url.pathname === "/api/state" || STORED.includes(group))) await room.sync.now().catch((error) => {
        if (!error.stale) throw error;
        // What this room had is of an account that was deleted since. The person may have a new one already.
        if (rooms.get(who) === room) forget(who);
        // Only for a visit that started after it: an older one has no place in the new account.
        if (web.wasClosed(answer.person)) throw error;
        room.busy -= 1; leave(room); enter();
        return room.sync.now();
      });
      const { routes, sync } = room;
      const route = routes[`${request.method} ${url.pathname}`] ?? (id && url.pathname.split("/").length === 4 ? routes[`${request.method} /api/${group}/:id`] : undefined);
      if (!route) return send(404, { error: "Not found" });
      const before = sync.status().changed, mine = () => room.writes + sync.arrivals(), alone = mine() + 1, writing = STORED.includes(group) && request.method !== "GET";
      const result = await route({ query: url.searchParams, id, input: request.method === "GET" ? null : JSON.parse(await readBody(request, web ? 2_000_000 : 5 * 1024 * 1024, NOT_SAVED) || "{}") });
      if (writing) {
        room.writes += 1; sync.touch();
        const sent = sync.now();
        // What could not be kept is not left here either, or it would get in the way of the next request.
        if (web) await sent.catch((error) => { if (rooms.get(answer.person.account) === room) forget(answer.person.account); throw error; });
        else sent.catch(() => {});
      }
      // Tells the page which number is its own save, so it only looks again for what others did.
      return send(200, result, writing && mine() === alone ? { "Toscanini-Changed": `${before} ${sync.status().changed}` } : {});
    } catch (error) {
      if (web && inside(error)) console.error(error);
      if (web && error.stale && rooms.get(who) === room) forget(who);
      if (response.headersSent) return response.destroy();
      return send(error instanceof Conflict ? 409 : error instanceof NotFound ? 404 : web && error.stale ? 401 : 400, { error: web && inside(error) ? "Studio could not do this. Reload the page and try again" : error.message });
    } finally {
      for (const end of over) end();
      if (room) { room.busy -= 1; leave(room); }
    }
  });
  // Nothing coming or going for a minute: whoever is there is not reading.
  if (web) Object.assign(server, { requestTimeout: 30_000, timeout: 60_000 });
  server.on("close", () => { for (const name of [...rooms.keys()]) forget(name); });
  return Object.assign(server, { key });
}

async function listen(server, port, address) {
  await new Promise((done, fail) => { server.once("error", fail); server.listen(port, address, () => { server.off("error", fail); done(); }); });
  return server.address().port;
}

function openBrowser(url) {
  const [command, ...args] = process.platform === "darwin" ? ["open", url] : process.platform === "win32" ? ["cmd", "/c", "start", "", url] : ["xdg-open", url];
  const child = spawn(command, args, { stdio: "ignore", detached: true });
  child.on("error", () => {});
  child.unref();
}

export async function studioCommand(args) {
  const { values } = parseArgs({ args, options: { port: { type: "string" }, lan: { type: "boolean", default: false }, "no-open": { type: "boolean", default: false }, help: { type: "boolean", short: "h", default: false } }, strict: true });
  if (values.help) { console.log("toscanini studio [--port PORT] [--lan] [--no-open]\n\nOpens Toscanini Studio in the browser. One window shows every project on this computer.\n--lan also prints a link for other computers on the same network. Whoever has the link can use Studio."); return; }
  if (!existsSync(join(pages, "index.html"))) throw new Error(`Studio has not been built in this copy. Run 'npm run studio:build' in ${resolve(root)}`);
  const port = values.port === undefined ? DEFAULT_PORT : Number(values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("port must be between 0 and 65535");
  const server = createStudio({ lan: values.lan }), address = values.lan ? "0.0.0.0" : "127.0.0.1";
  let used;
  try { used = await listen(server, port, address); } catch (error) {
    if (error.code !== "EADDRINUSE") throw error;
    if (values.port !== undefined) throw new Error(`Port ${port} is already in use`);
    used = await listen(server, 0, address);
  }
  const url = `http://localhost:${used}`;
  console.log(`Toscanini Studio is open at ${url}${values.lan ? localAddresses().map((ip) => `\nOn this network: http://${ip}:${used}/?key=${server.key}`).join("") : ""}\nPress Ctrl+C to close it.`);
  if (!values["no-open"]) openBrowser(url);
}
