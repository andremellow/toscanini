// The only place that asks Studio for its data.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { collect } from "../studio/history.mjs";
import { connectWith } from "../studio/link.mjs";
import { mapAgents, typesOn } from "../studio/changes.mjs";
import { markOfCommand, saysOf } from "../studio/flow.mjs";
import { allFlows, flowMark, flowsMark, openStore } from "../studio/store.mjs";
import { alike, arrive, typeNames } from "./arrive.mjs";
import { inside, json, mainFolder, packageRoot, readJson, toscaniniHome, version, write } from "./common.mjs";
import { keyFor } from "./key.mjs";
import { learned, parseAnswers } from "./tests.mjs";
import { applied, apply, checkRuntime, compare, flowDigest, lastApplied, leftovers, plan, projectConfig, putFlow, readFlow, readLock, remember, skillsCopied, typesOf, unusedIn, unusedText } from "./project.mjs";
import { folder, technologiesOf } from "./join.mjs";
import { skillName, skillRefs } from "./skills.mjs";

export const studioStore = () => openStore(toscaniniHome());
/** A file of the data that comes with Studio. */
export const studioData = (name) => JSON.parse(readFileSync(join(packageRoot, "studio", "data", `${name}.json`), "utf8"));
export const studioProject = (store, root) => store.projectAt(root) ?? store.projectAt(mainFolder(root)) ?? null;

export function studioConfig(store, project) {
  const [{ flow }, ...others] = store.projectFlows(project.id);
  return projectConfig({ flow, areas: project.areas, types: typesOn(project), tests: project.tests, others });
}

/** Runs work with Studio's data, and always closes it. */
export async function withStudio(work) {
  const store = studioStore();
  try { return await work(store); } finally { store.close?.(); }
}
/** `config` with the teammates of the repository that this Studio never had: it cannot say that they left, so the same flow keeps them. It is
    the same by its name: the one in the same place, or the only one with that name on both sides, which can serve other types now. */
function withStrangers(store, root, config) {
  let here; try { here = readFlow(root); } catch { return config; }
  const called = (all, name) => allFlows(all).filter((flow) => flow.name === name);
  const kept = (flow, near) => {
    const [only, ...more] = called(here, flow.name), from = near?.name === flow.name ? near : more.length || called(config, flow.name).length > 1 ? undefined : only;
    const strangers = new Map(from ? [...from.steps.flatMap((step) => step.agents), ...from.bench].filter(({ member }) => member && !store.knowsMember(member)).map(({ id, member }) => [id, member]) : []);
    return strangers.size ? mapAgents(flow, (agent) => (agent.member || !strangers.has(agent.id) ? agent : { ...agent, member: strangers.get(agent.id) })) : flow;
  };
  const others = config.others?.map((other) => ({ ...other, flow: kept(other.flow, here.others?.find(({ types, flow }) => flow.name === other.flow.name && types.some((type) => other.types.includes(type)))?.flow) }));
  return { ...config, flow: kept(config.flow, here.flow), ...(others ? { others } : {}) };
}
export function planned(root, config, store, options = {}) {
  const project = studioProject(store, root), studio = project && withStrangers(store, root, studioConfig(store, project));
  return plan(root, withStrangers(store, root, config), { projects: store.projects().items.filter(({ path }) => path), studio, ...options });
}
/** Plans and writes, and plans again when a task started meanwhile. */
export async function bring(root, config, store, studio, options) {
  for (;;) { const next = await planned(root, config, store, options); if (apply(root, next, studio)) { if (config === studio) saw(store, root, config); return next; } }
}
/** What this computer wrote from Studio is not a new flow when an older commit brings it back. */
export function saw(store, root, config) { const project = studioProject(store, root); if (project) store.sawFlow(project.id, ...allFlows(config)); }
/** Whether this Studio heard from the account, and told it what is new. Without an account there is nothing to hear. */
export function heard(store, news = false) {
  const sync = store.sync({ connect: connectWith(toscaniniHome(), { timeout: 4000 }) });
  if (news) sync.touch();
  return sync.now().then(() => true, () => false);
}

// What the people of the team have learned stays on this computer: it goes into the brief of a task, never into the repository.
const lessonsFile = (root) => inside(root, ".toscanini/runtime/lessons.json");
function keepLessons(root, [main, ...others]) {
  checkRuntime(root);
  const of = ({ flow }) => Object.fromEntries(flow.steps.flatMap((step) => step.agents).filter(({ lessons }) => lessons?.length).map(({ id, lessons }) => [id, lessons.map(({ text, project }) => ({ text, everywhere: !project }))]));
  write(lessonsFile(root), json({ at: Date.now(), agents: of(main), ...(others.length ? { types: Object.fromEntries(others.flatMap((other) => other.types.map((type) => [type, of(other)]))) } : {}) }));
}
const checkedLately = (root) => Date.now() - (readJson(lessonsFile(root))?.at ?? 0) < 12 * 60 * 60_000;
/** What the agents of a type of work have learned. The same id can be another person in the flow of another type. */
export function lessonsFor(root, type) {
  const { agents, types } = readJson(lessonsFile(root)) ?? {};
  return (readFlow(root).others?.some((other) => other.types.includes(type)) ? types?.[type] : agents) ?? {};
}

const newer = (a, b) => { const [x, y] = [a, b ?? "0"].map((value) => value.split(".").map(Number)); for (let at = 0; at < 3; at += 1) if ((x[at] ?? 0) !== (y[at] ?? 0)) return (x[at] ?? 0) > (y[at] ?? 0); return false; };

const has = (list, dir) => saysOf(list, dir).length > 0;
const says = (list, dir) => JSON.stringify(saysOf(list, dir).map(({ technology, command }) => technology ?? command).sort());
/** Whether all that changed in `now` since `was` is also in `there`, folder by folder. */
const holds = (there, was, now) => ["areas", "tests"].every((kind) => [...(was[kind] ?? []), ...(now[kind] ?? [])].every(({ dir }) => [says(was[kind], dir), says(there[kind], dir)].includes(says(now[kind], dir))));

/** What the repository says of its folders, `here`, with the folders that Studio does not take from it, `out`: the person took them out there,
    or replaced them here when they chose a flow. `held` says that it has some of the replaced ones, and Studio does not. */
function answersIn(store, root, project) {
  const here = readFlow(root), marks = { areas: here.areas, tests: here.tests?.map(({ dir, command }) => ({ dir, command: markOfCommand(command) })) };
  const gone = [project.out, store.replacedIn(project.id, here)], agree = (list, kind, dir) => says(list?.[kind], dir) === says(marks[kind], dir);
  // By folder: when either its technologies or its command are new, both are taken.
  const out = (dir) => ["areas", "tests"].some((kind) => gone.some((list) => has(list?.[kind], dir))) && ["areas", "tests"].every((kind) => !has(here[kind], dir) || has(project[kind], dir) || gone.some((list) => agree(list, kind, dir)));
  const held = ["areas", "tests"].some((kind) => (here[kind] ?? []).some(({ dir }) => has(here[kind], dir) && !has(project[kind], dir) && out(dir) && !agree(project.out, kind, dir)));
  return { here, out, held };
}
/** What compare says of both sides, for all who write one of them. Nobody can tell whether a repository with a folder that was replaced here is an
    older one, or got it again, so then a person chooses: a change in Studio would erase it. Who of the team is in the flow is no reason to choose
    when all else is equal, unless both sides changed and Studio has something to say of it. */
export function stateOf(store, root, project, home) {
  const studio = project && studioConfig(store, project), state = compare(root, studio, home), here = () => readFlow(root);
  if (state === "project" && alike(here()) === alike(studio)) return "same";
  if (state === "both" && flowDigest(here()) === flowDigest(withStrangers(store, root, studio))) return "same";
  return ["studio", "project"].includes(state) && answersIn(store, root, project).held ? "both" : state;
}

/** The folders of the project as Studio has them, with the ones that only the repository has: a teammate brought them, or Studio could not be
    opened when they were given. What was taken out in Studio stays out, until somebody says something else of that folder. Where both have an
    answer and they differ, each keeps its own, as with the rest of the flow. What the person replaced when they chose a flow stays out in the
    same way, but only here. Gives null when there is nothing to take. */
export function withAnswers(store, root, project) {
  const { here, out } = answersIn(store, root, project), last = lastApplied(root);
  const tests = project.tests ? (here.tests ?? []).filter(({ dir }) => !has(project.tests, dir) && !out(dir)) : here.tests;
  // An earlier version did not say what was taken out, so there only the technologies that came with an answer are surely new.
  const sure = ({ dir }) => !last || last.was || (!project.tests && has(here.tests, dir));
  const areas = here.areas.filter((area) => area.technology !== "other" && !has(project.areas, area.dir) && !out(area.dir) && sure(area));
  if (!areas.length && !(project.tests ? tests.length : tests)) return null;
  const around = ({ dir }) => !areas.some((area) => folder(area.dir) === folder(dir));
  return { areas: [...project.areas.filter(around), ...areas], ...(tests || project.tests ? { tests: [...(project.tests ?? []), ...(tests ?? [])] } : {}) };
}
/** Studio takes them, or the next change there would erase them. Gives the project as it is then. */
export function takeAnswers(store, root, project) {
  if (!project) return project;
  const more = withAnswers(store, root, project), state = compare(root, studioConfig(store, project)), last = lastApplied(root);
  const saved = more ? store.saveProject(project.id, { ...project, ...more }, project.rev, true) : project;
  const here = readFlow(root), there = studioConfig(store, saved), now = applied(here, there);
  if (now.project === now.studio) { if (last?.project !== now.project || last.studio !== now.studio) remember(root, now); }
  // Only answers are new in the repository, and Studio has them now, so what changed in Studio is all that is left to bring.
  else if (state === "both" && last?.was && flowDigest({ ...here, tests: undefined, ...last.was }) === last.project && holds(there, last.was, here)) remember(root, { ...now, studio: last.studio });
  else if (more && state === "project") remember(root, { ...last, studio: now.studio });
  return saved;
}

/** Keeps what the coding agent said about the project, in the repository and in Studio. Gives, in words, what did not change and what did. */
export async function keepTests(root, texts) {
  let said, here = false, there = false;
  try {
    await withStudio(async (store) => {
      const project = takeAnswers(store, root, studioProject(store, root)), state = stateOf(store, root, project), last = lastApplied(root);
      if (state === "both") throw Object.assign(new Error("The flow is different in Studio and in this repository, so nothing was kept. The person chooses one first: toscanini update --from studio, or toscanini update --from project"), { final: true });
      const flow = readFlow(root), apart = !project || state === "project";
      let answers;
      try { answers = parseAnswers(root, texts, [...(flow.tests ?? []), ...(project?.tests ?? [])]); } catch (error) { throw Object.assign(error, { final: true }); }
      // What the person corrected in Studio counts, also before it is here. When the repository is the newer one, each side gets the answer on top of its own.
      said = learned(apart ? flow : project, answers);
      const config = { ...flow, areas: said.areas, tests: said.tests };
      putFlow(root, config); here = true;
      if (!project) { said.unused = (await bring(root, config, store, null)).unused; said.kept.push("this project is not in Studio on this computer, so the answer is only in its files"); return; }
      const own = apart ? learned(project, answers) : null, { areas, tests } = own ?? said, saved = store.saveProject(project.id, { ...project, areas, tests }, project.rev, true), studio = studioConfig(store, saved);
      there = true;
      // The answer is in the files already, and that is no change by hand that keeps Studio's flows out.
      if (state === "studio") remember(root, { ...last, project: flowDigest(readFlow(root)) });
      if (own) said.replaced.push(...own.replaced.filter((text) => !said.replaced.includes(text)).map((text) => `in Studio, ${text}`));
      // With only another teammate in it, the repository's stays.
      said.unused = (await bring(root, state === "studio" ? studio : config, store, studio)).unused;
      if (apart) remember(root, { ...last, studio: flowDigest(studio) });
      await store.sync({ connect: connectWith(toscaniniHome(), { timeout: 4000 }) }).now().catch(() => {});
    });
  } catch (error) {
    if (error.final) throw error;
    // Codex keeps commands away from the home folder. The repository has it then, and Studio takes it when it can.
    if (!here) { const flow = readFlow(root); said = learned(flow, parseAnswers(root, texts, flow.tests)); putFlow(root, { ...flow, areas: said.areas, tests: said.tests }); }
    said.kept.push(there ? `Toscanini could not write all its files (${error.message}), so the person repairs that and runs toscanini update` : `it is only in this repository for now, because Studio did not take it (${error.message}). A folder that the person took out in Studio comes back only when they put it back there`);
  }
  return said;
}

/** Before a task: take the flow from Studio if it changed there, and show there the one that only the repository has, and say what in the
    repository does not count. A problem here never stops the work. */
export async function freshen(root) {
  const said = await freshened(root);
  // With flows that cannot be used no task starts, so that is all there is to say.
  let unused = []; try { unused = unusedIn(root); } catch (error) { if (error.path) return tellUnused(error.message); }
  return unused.length && !said.includes(unused.join(" ")) ? `${said}${tellUnused(unusedText(unused))}` : said;
}
const tellUnused = (text) => `Note: ${text} Tell the person.\n\n`;
async function freshened(root) {
  try {
    return await withStudio(async (store) => {
      if (studioProject(store, root)) try { collect(store); } catch { /* what ran before is not worth stopping for */ }
      // What was changed on the web counts too. Without a connection, the task uses what is here, and nothing new comes in: it may be there already.
      // A machine with a key for the history is in the cloud. Its Studio goes away with it, so there a project comes in only when a person asks.
      const came = await heard(store) && (studioProject(store, root) || !keyFor(root)) ? arrive(store, root) : {};
      if (came.news) await heard(store, true);
      if (came.elsewhere) return `Note: Studio has a project called "${came.elsewhere}", from another computer, so this folder was not added by itself. This task uses the flow in the repository. Tell the person to run 'toscanini init' here, to connect both or to say that they are two projects.\n\n`;
      // The files are as they came. What this computer would write in them waits for the next task.
      if (came.made) { keepLessons(root, store.projectFlows(came.project.id)); return ""; }
      return freshenNow(store, root, studioProject(store, root), came.flow);
    });
  } catch (error) {
    // Codex keeps commands away from the home folder. There the check happens when the conversation starts.
    return checkedLately(root) ? "" : `Note: Toscanini could not check Studio for changes (${error.message}). This task uses the flow in the repository.\n\n`;
  }
}
/** The flows of the repository that a type of work does not have in Studio, by name. The main one goes alone, and each other one with its types. */
function differing(here, studio) {
  const main = flowMark(here.flow) !== flowMark(studio.flow), at = (config, type) => config.others?.find(({ types }) => types.includes(type))?.flow ?? config.flow;
  const apart = typesOf(here).map(({ id }) => id).filter((type) => flowMark(at(here, type)) !== flowMark(at(studio, type))), others = here.others ?? [], back = apart.filter((type) => at(here, type) === here.flow);
  const named = ({ name }, types) => `"${name}" for ${typeNames(here, types).join(", ")}`;
  return [...(main ? [`"${here.flow.name}"`] : back.length ? [named(here.flow, back)] : []), ...others.flatMap(({ types, flow }) => { const mine = types.filter((type) => apart.includes(type)); return mine.length ? [named(flow, mine)] : []; })];
}
async function freshenNow(store, root, found, arrived) {
  const project = takeAnswers(store, root, found);
  if (!project) return "";
  const studio = studioConfig(store, project), state = stateOf(store, root, project);
  keepLessons(root, store.projectFlows(project.id));
  const here = readFlow(root), names = flowsMark(here) === flowsMark(studio) ? [] : differing(here, studio), other = names.length > 0;
  const note = state === "both" || (state === "project" && other) ? `Note: the flow in Studio and the one in this repository are different. This task uses the repository's${other ? `, ${names.join(" and ")}` : ""}.${other && arrived ? " Studio shows both." : ""} Tell the person to choose with 'toscanini update --from studio' or '--from project'${other ? ", or in Studio, in Projects" : ""}.\n\n` : "";
  if (state === "both") { const unused = unusedIn(root, here); return unused.length ? `${note}${tellUnused(unusedText(unused, { choice: true }))}` : note; }
  // A newer Toscanini may write these files in a better way, even when the flow is the same, and a task that ended may have left agents.
  if (state !== "studio" && !newer(version, readLock(root)?.toscanini) && !leftovers(root)) return note;
  const skills = () => skillsCopied(root).map(([key, { title }]) => ({ name: skillName(key), title }));
  const before = skills(), next = await bring(root, state === "studio" ? studio : readFlow(root), store, studio);
  // One that could not be copied is still used, and one changed by hand is still here. Each has its own note.
  const used = allFlows(next.config).flatMap((flow) => skillRefs(flow, technologiesOf(next.config.areas))).map(({ id }) => skillName(id));
  const now = [...used, ...skills().map(({ name }) => name)], gone = [...new Set(before.filter(({ name }) => !now.includes(name)).map(({ title }) => title))];
  const said = [
    state === "studio" ? "The flow was updated from Toscanini Studio." : "",
    next.conflicts.length ? `These files were changed by hand and stayed: ${next.conflicts.join(", ")}.` : "",
    gone.length ? `These skills are not used here anymore and were removed: ${gone.join(", ")}.` : "",
    ...next.problems,
  ].filter(Boolean).join(" ");
  return (said && `${said}\n\n`) + note + (next.unused && tellUnused(next.unused));
}
