// The flow that a repository brings shows in Studio, whoever wrote it. Nothing is written in the repository here.

import { statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { applyChanges } from "../studio/changes.mjs";
import { saysOf } from "../studio/flow.mjs";
import { flowMark, NotFound } from "../studio/store.mjs";
import { git, mainFolder } from "./common.mjs";
import { applied, compare, FLOW, lastApplied, readFlow, remember } from "./project.mjs";
import { stateOf, studioConfig, studioProject } from "./studio.mjs";

/** The home of this Studio. A server can have another one than the command line. */
const homeOf = (store) => dirname(store.database);

/** Where the repository of a folder came from, and the folder inside it. The ways to write one address are the same address. */
export function originOf(folder) {
  const url = git(folder, ["config", "--get", "remote.origin.url"])?.trim(), place = git(folder, ["rev-parse", "--show-prefix"])?.trim();
  if (!url || place === undefined) return "";
  const web = /^[a-z+]+:\/\/(?:[^@/]*@)?([^:/]+)(?::\d+)?\/(.+)$/i.exec(url) ?? /^(?:[^@/]+@)?([^:/]{2,}):(?!\/\/)\/?(.+)$/.exec(url);
  const from = web ? `${web[1]}/${web[2]}`.toLowerCase() : url.includes("://") ? url : resolve(git(folder, ["rev-parse", "--show-toplevel"])?.trim() ?? folder, url);
  return `${from.replace(/\/+$/, "").replace(/\.git$/, "")} ${place}`;
}

/** Where both sides say the same, also when only Studio knows who of the team is in it, the next change in Studio is what is new. */
export const alike = ({ flow, areas, types, tests }) => JSON.stringify([flowMark(flow), areas, types, tests ?? null]);
const team = ({ flow }) => JSON.stringify([...flow.steps.flatMap((step) => step.agents), ...flow.bench].map(({ member }) => member));
function settle(store, root, project, config, chosen = false) {
  const studio = studioConfig(store, project), now = applied(config, studio), last = lastApplied(root, homeOf(store));
  // Both changed, and only a person knows if somebody left the flow or joined it.
  if (!chosen && last?.studio && team(studio) !== team(config) && stateOf(store, root, project, homeOf(store)) === "both") return;
  if ((chosen || alike(studio) === alike(config)) && (last?.project !== now.project || last.studio !== now.studio)) remember(root, now, homeOf(store));
}

/** Shows in Studio the flow that the repository of `root` has. With `asked`, the person wants the project here, and with `path`
    this very folder, also when it is a second working copy. See `arrive` in store.mjs. */
export function arrive(store, root, { asked = false, name, path: own } = {}) {
  const config = readFlow(root), known = own ? store.projectAt(own) : studioProject(store, root), studio = known && studioConfig(store, known), state = known ? compare(root, studio, homeOf(store)) : "none";
  // Studio is the newer one, or both are equal: what the repository has came from there.
  if (["same", "studio"].includes(state)) {
    store.sawFlow(known.id, config.flow, studio.flow);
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
const agentsOf = (flow) => [...flow.steps.flatMap((step) => step.agents), ...flow.bench];
/** Who of the team an agent is in `from`, and is not anymore in `to`, where nobody of the team is that agent. */
function leftTeam(from, to, members) {
  const there = new Map(agentsOf(to).map((agent) => [agent.id, agent]));
  return [...new Set(agentsOf(from).flatMap(({ id, member }) => { const known = member && members.find((one) => one.id === member); return known && there.has(id) && !there.get(id).member ? [known.name] : []; }))];
}
/** What a project has in Studio that the repository, `config`, says in another way or not at all, one text for each. `next` is the flow of the
    repository as Studio has it. */
function replaced(project, config, next, members) {
  const flow = applyChanges(project.base, project.changes);
  // All of them is the same as not having chosen.
  const chosen = (types, flow) => flow.types.filter(({ id }) => types && flow.types.some((type) => !types.includes(type.id)) && types.includes(id));
  const types = chosen(project.types, flow), ids = (list) => list.map(({ id }) => id).sort().join();
  return [
    ...goneFrom(project, config),
    ...(ids(types) === ids(chosen(config.types, config.flow)) ? [] : [`types of work: ${types.map(({ name }) => name).join(", ") || "all"}`]),
    ...(flowMark(flow, members) === flowMark(config.flow) ? [] : leftTeam(flow, next, members).map((name) => `teammate: ${name} (this agent is not the one of your team in the repository, so what you change in Team does not reach it)`)),
  ];
}
/** The person chose the repository's flow, so Studio follows it, and hears only what changes after it. Gives also what Studio had and lost. */
export function takeArrived(store, root, { rev } = {}) {
  const config = readFlow(root), { before, project, kept } = store.useArrived({ id: studioProject(store, root).id, folder: root, config, rev });
  settle(store, root, project, config, true);
  return { project, kept, replaced: replaced(before, config, applyChanges(project.base, project.changes), store.team().items) };
}

const read = new Map();
/** The name and the mark of the flow in a repository, and all it says of the project, read again when the file changes. Null without one that can be used. */
function flowIn(root) {
  try {
    const { mtimeMs, size } = statSync(join(root, FLOW)), stamp = `${mtimeMs} ${size}`;
    if (read.get(root)?.stamp !== stamp) { let found = null; try { const config = readFlow(root); found = { name: config.flow.name, mark: flowMark(config.flow), config }; } catch { /* the next task says what is wrong */ } read.set(root, { stamp, found }); }
    return read.get(root).found;
  } catch { return null; }
}
/** The projects where the repository runs another flow than the one Studio has, and nobody chose yet, with the flow of Studio that says the same,
    and what the choice would replace in the project as it is now, `rev`. */
export function repositories(store) {
  const members = store.team().items, found = {};
  let flows;
  for (const project of store.projects(members).items) if (project.path) try {
    const here = flowIn(project.path);
    if (!here || here.mark === flowMark(applyChanges(project.base, project.changes), members) || !["project", "both"].includes(stateOf(store, project.path, project, homeOf(store)))) continue;
    flows ??= store.flows(members).items.map((flow) => ({ id: flow.id, rev: flow.rev, project: flow.project, mark: flowMark(flow, members) }));
    const same = flows.find((flow) => flow.mark === here.mark && [project.id, ""].includes(flow.project));
    found[project.id] = { name: here.name, mark: here.mark, flow: same?.id ?? "", flowRev: same?.rev ?? 0, rev: project.rev, replaces: replaced(project, here.config, store.asKept(project.id, here.config.flow), members) };
  } catch { /* one project that cannot be read is not a reason to hide the others */ }
  return found;
}
/** "Use it here", in Studio: only what the person saw is chosen. */
export function useRepository(store, id, { rev, mark, replaces = [] }) {
  const project = store.readProject(id);
  if (!project.path || !flowIn(project.path)) throw new NotFound("The repository of this project has no flow that can be used");
  const config = readFlow(project.path);
  if (flowMark(config.flow) !== mark) throw new Error("The repository has another flow now. Look at it and choose again");
  if (replaced(project, config, store.asKept(id, config.flow), store.team().items).some((text) => !replaces.includes(text))) throw new Error("This project changed since you looked. Look at it and choose again");
  return takeArrived(store, project.path, { rev }).project;
}
/** While Studio is open: the flow of a project comes in when its file changes, one by one, so one that cannot be read stops no other. */
export function lookout(store) {
  const seen = new Map();
  const stampOf = (path) => { try { const { mtimeMs, size } = statSync(join(path, FLOW)); return `${mtimeMs} ${size}`; } catch { return ""; } };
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
