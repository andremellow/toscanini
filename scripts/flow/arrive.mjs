// The flow that a repository brings shows in Studio, whoever wrote it. Nothing is written in the repository here.

import { statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { saysOf } from "../studio/flow.mjs";
import { allFlows, flowMark, flowsMark, NotFound, runningIn } from "../studio/store.mjs";
import { git, mainFolder } from "./common.mjs";
import { applied, compare, FLOW, lastApplied, readFlow, remember, TYPES, unusedIn } from "./project.mjs";
import { stateOf, studioConfig, studioProject } from "./studio.mjs";

/** The home of this Studio. A server can have another one than the command line. */
const homeOf = (store) => dirname(store.database);

/** Where the repository of a folder came from, and the folder inside it. The ways to write one address are the same address. When that is not
    certain they are two: a project too many shows and can be taken out, and one mixed with another gets the flow of a stranger. */
export function originOf(folder) {
  const url = git(folder, ["config", "--get", "remote.origin.url"])?.trim(), place = git(folder, ["rev-parse", "--show-prefix"])?.trim();
  if (!url || place === undefined) return "";
  const clean = (path) => path.replace(/\/+$/, "").replace(/\.git$/, "");
  const web = /^([a-z+]+):\/\/(?:([^@/]*)@)?([^:/]+)(?::(\d+))?\/(.+)$/i.exec(url), short = web ? null : /^(?:([^@/]+)@)?([^:/]{2,}):(?!\/\/)\/?(.+)$/.exec(url);
  if (!web && !short) return `${clean(url.includes("://") ? url : resolve(git(folder, ["rev-parse", "--show-toplevel"])?.trim() ?? folder, url))} ${place}`;
  const [scheme, user = "", name, port, path] = web ? [web[1].toLowerCase(), ...web.slice(2)] : ["ssh", short[1], short[2], undefined, short[3]];
  const host = name.toLowerCase(), github = host === "github.com", usual = { ssh: "22", "git+ssh": "22", "ssh+git": "22", https: "443", http: "80", git: "9418" }[scheme];
  // Over ssh, a path can start at the home of the user, so another user can be another repository. Only GitHub is known to ignore case.
  const who = github || ["https", "http", "git"].includes(scheme) || ["", "git"].includes(user) ? "" : `${user}@`;
  return `${who}${host}${port && port !== usual ? `:${port}` : ""}/${clean(github ? path.toLowerCase() : path)} ${place}`;
}

/** Where both sides say the same, also when only Studio knows who of the team is in it, the next change in Studio is what is new. */
export const alike = ({ flow, others, areas, types, tests }) => JSON.stringify([flowsMark({ flow, others }), areas, types, tests ?? null]);
const agentsOf = (flow) => [...flow.steps.flatMap((step) => step.agents), ...flow.bench];
const team = (config) => JSON.stringify(allFlows(config).flatMap(agentsOf).map(({ member }) => member));
function settle(store, root, project, config, chosen = false) {
  const studio = studioConfig(store, project), now = applied(config, studio), last = lastApplied(root, homeOf(store));
  // Both changed, and only a person knows if somebody left the flow or joined it.
  if (!chosen && last?.studio && team(studio) !== team(config) && stateOf(store, root, project, homeOf(store)) === "both") return;
  if ((chosen || alike(studio) === alike(config)) && (last?.project !== now.project || last.studio !== now.studio)) remember(root, now, homeOf(store));
}

/** Shows in Studio the flows that the repository of `root` has. With `asked`, the person wants the project here, and with `path`
    this very folder, also when it is a second working copy. See `arrive` in store.mjs. */
export function arrive(store, root, { asked = false, name, path: own } = {}) {
  const config = readFlow(root), known = own ? store.projectAt(own) : studioProject(store, root), studio = known && studioConfig(store, known), state = known ? compare(root, studio, homeOf(store)) : "none";
  // Studio is the newer one, or both are equal: what the repository has came from there.
  if (["same", "studio"].includes(state)) {
    store.sawFlow(known.id, ...allFlows(config), ...allFlows(studio));
    if (state === "same") settle(store, root, known, config);
    return { project: known, flow: "", news: false };
  }
  const path = known?.path ?? own ?? mainFolder(root), here = known || asked ? "" : originOf(root), origins = new Map();
  const same = (folder) => { if (!origins.has(folder)) origins.set(folder, originOf(folder)); return origins.get(folder) === here; };
  // Git is asked before, so nobody waits for it to write in Studio.
  if (here) for (const project of store.projects().items) if (project.path) same(project.path);
  const came = store.arrive({ path, folder: root, name: name || basename(path), config, same: here ? same : undefined, asked });
  const project = came.project && studioProject(store, root);
  if (project) settle(store, root, project, config);
  return came;
}

/** The folders and tests of `from` that `to` says in another way or not at all, one text for each. */
export function goneFrom(from, to) {
  const gone = (kind, key) => (from[kind] ?? []).filter((one) => one.technology !== "other" && !saysOf(to[kind], one.dir).some((other) => other[key] === one[key]));
  return [...gone("areas", "technology").map(({ dir, technology }) => `folder ${dir}: ${technology}`), ...(to.tests ? gone("tests", "command") : []).map(({ dir, command }) => `tests of ${dir}: ${command || "none"}`)];
}
/** The names of some types of work, as the main flow of a project has them. */
export const typeNames = ({ flow }, ids) => flow.types.filter(({ id }) => ids.includes(id)).map(({ name }) => name);
const forType = ({ flow, others = [] }, type) => others.find(({ types }) => types.includes(type))?.flow ?? flow;
/** The flows that only some types use in `from`, with the types that get another one in `to`, one text for each. */
export const flowsGone = (from, to, members) => (from.others ?? []).flatMap(({ types, flow }) => { const gone = types.filter((type) => flowMark(forType(to, type)) !== flowMark(flow, members)); return gone.length ? [`flow for ${typeNames(from, gone).join(", ")}: ${flow.name}`] : []; });
/** Who of the team an agent is in `from`, and is not anymore in `to`, where nobody of the team is that agent. */
function leftTeam(from, to, members) {
  const there = new Map(agentsOf(to).map((agent) => [agent.id, agent]));
  return [...new Set(agentsOf(from).flatMap(({ id, member }) => { const known = member && members.find((one) => one.id === member); return known && there.has(id) && !there.get(id).member ? [known.name] : []; }))];
}
/** What a project has in Studio that the repository, `config`, says in another way or not at all, one text for each. `next` has the flows of
    the repository as Studio has them. */
function replaced(project, config, next, members) {
  const now = runningIn(project, members), { flow } = now;
  // All of them is the same as not having chosen.
  const chosen = (types, flow) => flow.types.filter(({ id }) => types && flow.types.some((type) => !types.includes(type.id)) && types.includes(id));
  const types = chosen(project.types, flow), ids = (list) => list.map(({ id }) => id).sort().join();
  return [
    ...goneFrom(project, config),
    ...(ids(types) === ids(chosen(config.types, config.flow)) ? [] : [`types of work: ${types.map(({ name }) => name).join(", ") || "all"}`]),
    ...flowsGone(now, config, members),
    ...[...new Set([[flow, next.flow], ...now.others.map((other) => [other.flow, forType(next, other.types[0])])].flatMap(([from, to]) => (flowMark(from, members) === flowMark(to, members) ? [] : leftTeam(from, to, members))))].map((name) => `teammate: ${name} (this agent is not the one of your team in the repository, so what you change in Team does not reach it)`),
  ];
}
/** The person chose the repository's flow, so Studio follows it, and hears only what changes after it. Gives also what Studio had and lost. */
export function takeArrived(store, root, { rev } = {}) {
  const config = readFlow(root), { before, project, kept } = store.useArrived({ id: studioProject(store, root).id, folder: root, config, rev });
  settle(store, root, project, config, true);
  return { project, kept, replaced: replaced(before, config, runningIn(project, store.team().items), store.team().items) };
}

/** When the files with the flows of a folder last changed. Empty without a main flow. */
function stampOf(root, files = [FLOW, TYPES]) {
  const [main, ...more] = files.map((path) => { try { const { mtimeMs, size } = statSync(join(root, path)); return `${mtimeMs} ${size}`; } catch { return ""; } });
  return main && [main, ...more].join(" ");
}
const read = new Map();
/** What the files of a project say, read again when they change: `found` is the name of the main flow, the mark of all its flows and all it says of the project, or null without one that can be used, and `unused` is what does not count. */
function filesOf(root) {
  try {
    // lock.json says what a person did not write.
    const stamp = stampOf(root, [FLOW, TYPES, ".toscanini/flows/lock.json"]);
    if (!stamp) return null;
    if (read.get(root)?.stamp !== stamp) { let found = null, unused = []; try { const config = readFlow(root); found = { name: config.flow.name, mark: flowsMark(config), config }; unused = unusedIn(root, config); } catch (error) { /* The next task says what is wrong, also with a lock.json that cannot be used. */ if (error.path === TYPES) unused = [`It cannot be used: ${error.why}. No new task starts here until it is corrected.`]; } read.set(root, { stamp, found, unused }); }
    return read.get(root);
  } catch { return null; }
}
const flowIn = (root) => filesOf(root)?.found ?? null;
/** What a person wrote in the types.json of a project and does not count, one sentence for each reason, or why the whole file cannot be used. */
export const unusedAt = (root) => filesOf(root)?.unused ?? [];
/** The projects where the repository runs other flows than the ones Studio has, and nobody chose yet, each with the flow of Studio that says the
    same. The main one is `name`, `flow` and `flowRev`, and in `flows` are the ones for some types of work, with the names of these types. And what the choice would replace in the project as it is now, `rev`. */
export function repositories(store) {
  const members = store.team().items, found = {};
  let flows;
  for (const project of store.projects(members).items) if (project.path) try {
    const here = flowIn(project.path);
    if (!here || here.mark === flowsMark(runningIn(project, members), members) || !["project", "both"].includes(stateOf(store, project.path, project, homeOf(store)))) continue;
    flows ??= store.flows(members).items.map((flow) => ({ id: flow.id, rev: flow.rev, project: flow.project, mark: flowMark(flow, members) }));
    const inStudio = (given) => { const mark = flowMark(given), same = flows.find((flow) => flow.mark === mark && [project.id, ""].includes(flow.project)); return { flow: same?.id ?? "", flowRev: same?.rev ?? 0 }; };
    const { flow, others = [] } = here.config, more = others.map((other) => ({ name: other.flow.name, types: flow.types.filter(({ id }) => other.types.includes(id)), ...inStudio(other.flow) }));
    found[project.id] = { name: here.name, mark: here.mark, ...inStudio(flow), flows: more, rev: project.rev, replaces: replaced(project, here.config, store.asKept(project.id, here.config), members) };
  } catch { /* one project that cannot be read is not a reason to hide the others */ }
  return found;
}
/** "Use it here", in Studio: only what the person saw is chosen. */
export function useRepository(store, id, { rev, mark, replaces = [] }) {
  const project = store.readProject(id);
  if (!project.path || !flowIn(project.path)) throw new NotFound("The repository of this project has no flow that can be used");
  const config = readFlow(project.path);
  if (flowsMark(config) !== mark) throw new Error("The repository has another flow now. Look at it and choose again");
  if (replaced(project, config, store.asKept(id, config), store.team().items).some((text) => !replaces.includes(text))) throw new Error("This project changed since you looked. Look at it and choose again");
  return takeArrived(store, project.path, { rev }).project;
}
/** While Studio is open: the flows of a project come in when its files change, one by one, so one that cannot be read stops no other. */
export function lookout(store) {
  const seen = new Map();
  return {
    fresh: () => store.projects([]).items.map(({ path }) => path).filter((path) => path && stampOf(path) && seen.get(path) !== stampOf(path)),
    look(paths) {
      let news = false;
      for (const path of paths) {
        const stamp = stampOf(path);
        // A folder can have left Studio meanwhile.
        try { if (store.projectAt(path) && arrive(store, path).news) news = true; } catch (error) { if (error.code) continue; }
        seen.set(path, stamp);
      }
      return news;
    },
  };
}
