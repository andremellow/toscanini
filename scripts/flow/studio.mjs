// The only place that asks Studio for its data.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { collect } from "../studio/history.mjs";
import { connectWith } from "../studio/link.mjs";
import { openStore } from "../studio/store.mjs";
import { inside, json, mainCheckout, packageRoot, readJson, toscaniniHome, version, write } from "./common.mjs";
import { learned, parseAnswers } from "./learn.mjs";
import { apply, checkRuntime, compare, flowDigest, leftovers, plan, projectConfig, putFlow, readFlow, readLock } from "./project.mjs";
import { technologiesOf } from "./join.mjs";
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

/** Keeps what the coding agent said about the project, in Studio and in the repository. Gives what it knew and stays, in words. */
export async function learn(root, texts) {
  const answers = parseAnswers(root, texts);
  let kept;
  const put = (config) => { const { areas, tests, kept: said } = learned(config, answers); kept = said; return { ...config, areas, tests }; };
  try {
    await withStudio(async (store) => {
      const project = studioProject(store, root), studio = project && studioConfig(store, project), state = compare(root, studio);
      if (state === "both") throw Object.assign(new Error("The flow is different in Studio and in this repository, so nothing was kept. The person chooses one first: toscanini update --from studio, or toscanini update --from project"), { final: true });
      if (!["same", "studio"].includes(state)) return bring(root, put(readFlow(root)), store, studio);
      const { areas, tests } = put(project), saved = store.saveProject(project.id, { ...project, areas, tests }, project.rev, true), config = studioConfig(store, saved);
      await bring(root, config, store, config);
      await store.sync({ connect: connectWith(toscaniniHome(), { timeout: 4000 }) }).now().catch(() => {});
    });
  } catch (error) {
    if (error.final) throw error;
    // Codex keeps commands away from the home folder. The repository has it then, and Studio takes nothing from there by itself.
    putFlow(root, put(readFlow(root)));
    kept.push(`it is only in this repository, because Toscanini could not open Studio (${error.message})`);
  }
  return kept;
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
async function freshenNow(store, root, project) {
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
