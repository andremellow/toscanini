// The only place that asks Studio for its data.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { collect } from "../studio/history.mjs";
import { connectWith } from "../studio/link.mjs";
import { openStore } from "../studio/store.mjs";
import { inside, json, mainCheckout, packageRoot, readJson, toscaniniHome, version, write } from "./common.mjs";
import { learned, parseAnswers } from "./learn.mjs";
import { applied, apply, checkRuntime, compare, flowDigest, lastApplied, leftovers, plan, projectConfig, putFlow, readFlow, readLock, remember } from "./project.mjs";
import { folder, technologiesOf } from "./join.mjs";
import { skillName, skillRefs } from "./skills.mjs";

export const studioStore = () => openStore(toscaniniHome(), JSON.parse(readFileSync(join(packageRoot, "studio", "data", "default-flow.json"), "utf8")));
export const studioProject = (store, root) => store.projectAt(root) ?? store.projectAt(mainCheckout(root)) ?? null;

export function studioConfig(store, project) {
  const found = store.projectFlow(project.id);
  const flow = found.flow ?? found;
  return projectConfig({ flow, areas: found.areas ?? project.areas, types: found.types && found.flow ? found.types : project.types ?? null, tests: project.tests });
}

/** Puts a project that came with its flow, from another computer, in this Studio. It follows an equal flow, or gets one of its own. */
export function adopt(store, root, config) {
  const { flow, areas, types, tests } = projectConfig(config);
  const equal = store.flows().items.find((item) => !item.project && flowDigest(projectConfig({ flow: item, areas, types })) === flowDigest({ flow, areas, types }));
  const project = store.useProject({ path: root, areas, flow: equal?.id });
  // The text already has all that people of the team brought, and they may not exist in this Studio.
  const alone = (agent) => ({ ...agent, member: "" });
  const id = equal?.id ?? store.createFlow({ ...flow, steps: flow.steps.map((step) => ({ ...step, agents: step.agents.map(alone) })), bench: flow.bench.map(alone) }, project.id).id;
  return store.saveProject(project.id, { ...project, flow: id, types, ...(tests ? { tests } : {}) }, project.rev, true);
}

/** Runs work with Studio's data, and always closes it. */
export async function withStudio(work) {
  const store = studioStore();
  try { return await work(store); } finally { store.close?.(); }
}
export const planned = (root, config, store, options = {}) => plan(root, config, { projects: store.projects().items.filter(({ path }) => path), ...options });
/** Plans and writes, and plans again when a task started meanwhile. */
export async function bring(root, config, store, studio, options) {
  for (;;) { const next = await planned(root, config, store, options); if (apply(root, next, studio)) return next; }
}

// What the people of the team have learned stays on this computer: it goes into the brief of a task, never into the repository.
const lessonsFile = (root) => inside(root, ".toscanini/runtime/lessons.json");
function keepLessons(root, flow) {
  checkRuntime(root);
  const agents = {};
  for (const agent of flow.steps.flatMap((step) => step.agents)) if (agent.lessons?.length) agents[agent.id] = agent.lessons.map(({ text, project }) => ({ text, everywhere: !project }));
  write(lessonsFile(root), json({ at: Date.now(), agents }));
}
const checkedLately = (root) => Date.now() - (readJson(lessonsFile(root))?.at ?? 0) < 12 * 60 * 60_000;
export const lessonsFor = (root) => readJson(lessonsFile(root))?.agents ?? {};

const newer = (a, b) => { const [x, y] = [a, b ?? "0"].map((value) => value.split(".").map(Number)); for (let at = 0; at < 3; at += 1) if ((x[at] ?? 0) !== (y[at] ?? 0)) return (x[at] ?? 0) > (y[at] ?? 0); return false; };

const has = (list, dir) => list.some((one) => folder(one.dir) === folder(dir));
const real = (areas) => areas.filter(({ technology }) => technology !== "other");
const sayOf = (list, dir) => JSON.stringify((list ?? []).filter((one) => folder(one.dir) === folder(dir)).map(({ technology, command }) => technology ?? command).sort());
/** Whether all that changed in `now` since `was` is also in `there`, folder by folder. */
const holds = (there, was, now) => ["areas", "tests"].every((kind) => {
  return [...(was[kind] ?? []), ...(now[kind] ?? [])].every(({ dir }) => [sayOf(was[kind], dir), sayOf(there[kind], dir)].includes(sayOf(now[kind], dir)));
});

/** An answer can be only in the repository: a teammate brought it, or Studio could not be opened when it was given. Studio takes the folders it
    never had, or the next change there would erase them. One it had and has no more was taken out by the person, until somebody says something new of it. Where both have an answer and
    they differ, each keeps its own, as with the rest of the flow. Gives the project as it is then. */
export function takeAnswers(store, root, project) {
  if (!project) return project;
  const here = readFlow(root), last = lastApplied(root), seen = (kind, dir) => last?.seen?.[kind].includes(folder(dir)) && !(has(last.was?.[kind] ?? [], dir) && sayOf(last.was[kind], dir) !== sayOf(here[kind], dir));
  const tests = project.tests ? [...project.tests, ...(here.tests ?? []).filter(({ dir }) => !has(project.tests, dir) && !seen("tests", dir))] : here.tests;
  // Without a memory of what Studio had, only the technologies that came with an answer are surely new.
  const isNew = ({ dir }) => !has(real(project.areas), dir) && (last?.seen ? !seen("areas", dir) : !project.tests && has(here.tests ?? [], dir));
  const more = real(here.areas).filter(isNew), areas = [...project.areas.filter(({ dir }) => !has(more, dir)), ...more];
  if (!more.length && (tests?.length ?? -1) === (project.tests?.length ?? -1)) return project;
  const state = compare(root, studioConfig(store, project)), saved = store.saveProject(project.id, { ...project, areas, ...(tests ? { tests } : {}) }, project.rev, true);
  const there = studioConfig(store, saved), now = applied(root, here, there);
  if (now.project === now.studio) remember(root, now);
  // Only answers are new in the repository, and Studio has them now, so what changed in Studio is all that is left to bring.
  else if (state === "both" && last?.was && flowDigest({ ...here, tests: undefined, ...last.was }) === last.project && holds(there, last.was, here)) remember(root, { ...now, studio: last.studio });
  else if (last) remember(root, { ...last, seen: now.seen, ...(state === "project" ? { studio: now.studio } : {}) });
  return saved;
}

/** Keeps what the coding agent said about the project, in the repository and in Studio. Gives, in words, what did not change and what did. */
export async function learn(root, texts) {
  let said, here = false, there = false;
  try {
    await withStudio(async (store) => {
      const project = takeAnswers(store, root, studioProject(store, root)), state = compare(root, project && studioConfig(store, project)), last = lastApplied(root);
      if (state === "both") throw Object.assign(new Error("The flow is different in Studio and in this repository, so nothing was kept. The person chooses one first: toscanini update --from studio, or toscanini update --from project"), { final: true });
      const flow = readFlow(root), apart = !project || state === "project";
      let answers;
      try { answers = parseAnswers(root, texts, [...(flow.tests ?? []), ...(project?.tests ?? [])]); } catch (error) { throw Object.assign(error, { final: true }); }
      // What the person corrected in Studio counts, also before it is here. When the repository is the newer one, each side gets the answer on top of its own.
      said = learned(apart ? flow : project, answers);
      const config = { ...flow, areas: said.areas, tests: said.tests };
      putFlow(root, config); here = true;
      if (!project) { await bring(root, config, store, null); said.kept.push("this project is not in Studio on this computer, so the answer is only in its files"); return; }
      const { areas, tests } = apart ? learned(project, answers) : said, saved = store.saveProject(project.id, { ...project, areas, tests }, project.rev, true), studio = studioConfig(store, saved);
      there = true;
      await bring(root, apart ? config : studio, store, studio);
      if (apart) remember(root, { ...last, studio: flowDigest(studio), seen: lastApplied(root).seen });
      await store.sync({ connect: connectWith(toscaniniHome(), { timeout: 4000 }) }).now().catch(() => {});
    });
  } catch (error) {
    if (error.final) throw error;
    // Codex keeps commands away from the home folder. The repository has it then, and Studio takes it when it can.
    if (!here) { const flow = readFlow(root); said = learned(flow, parseAnswers(root, texts, flow.tests)); putFlow(root, { ...flow, areas: said.areas, tests: said.tests }); }
    said.kept.push(there ? `Toscanini could not write all its files (${error.message}), so the person runs toscanini update` : `it is only in this repository for now, because Studio did not take it (${error.message})`);
  }
  return said;
}

/** Before a task: take the flow from Studio if it changed there. A problem here never stops the work. */
export async function freshen(root) {
  try {
    return await withStudio(async (store) => {
      const project = studioProject(store, root);
      if (!project) return "";
      try { collect(store); } catch { /* what ran before is not worth stopping for */ }
      // What was changed on the web counts too. Without a connection, the task uses what is here.
      await store.sync({ connect: connectWith(toscaniniHome(), { timeout: 4000 }) }).now().catch(() => {});
      return freshenNow(store, root, studioProject(store, root));
    });
  } catch (error) {
    // Codex keeps commands away from the home folder. There the check happens when the conversation starts.
    return checkedLately(root) ? "" : `Note: Toscanini could not check Studio for changes (${error.message}). This task uses the flow in the repository.\n\n`;
  }
}
async function freshenNow(store, root, found) {
  const project = takeAnswers(store, root, found);
  if (!project) return "";
  const studio = studioConfig(store, project), state = compare(root, studio);
  keepLessons(root, store.projectFlow(project.id));
  if (state === "both") return "Note: the flow in Studio and the one in this repository are different. This task uses the repository's. Tell the person to choose with 'toscanini update --from studio' or '--from project'.\n\n";
  // A newer Toscanini may write these files in a better way, even when the flow is the same, and a task that ended may have left agents.
  if (state !== "studio" && !newer(version, readLock(root)?.toscanini) && !leftovers(root)) return "";
  const skills = () => Object.entries(readLock(root)?.skills ?? {}).map(([key, { title }]) => ({ name: skillName(key), title }));
  const before = skills(), next = await bring(root, state === "studio" ? studio : readFlow(root), store, studio);
  // One that could not be copied is still used, and one changed by hand is still here. Each has its own note.
  const used = skillRefs(next.config.flow, technologiesOf(next.config.areas)).map(({ id }) => skillName(id));
  const now = [...used, ...skills().map(({ name }) => name)], gone = [...new Set(before.filter(({ name }) => !now.includes(name)).map(({ title }) => title))];
  const said = [
    state === "studio" ? "The flow was updated from Toscanini Studio." : "",
    next.conflicts.length ? `These files were changed by hand and stayed: ${next.conflicts.join(", ")}.` : "",
    gone.length ? `These skills are not used here anymore and were removed: ${gone.join(", ")}.` : "",
    ...next.problems,
  ].filter(Boolean).join(" ");
  return said && `${said}\n\n`;
}
