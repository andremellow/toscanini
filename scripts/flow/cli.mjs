// The commands that use a flow inside a project.

import { existsSync, readFileSync, writeFileSync, chmodSync, mkdirSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { copiesOf, digest as hash, idFrom, inside, json, mainFolder, packageRoot, projectRoot, readJson, repositoryOf, toscaniniHome, toward, version, write } from "./common.mjs";
import { hookCommand } from "./hook.mjs";
import { keepProblem, keyFor, tell, toldHere } from "./key.mjs";
import { apply, check, COPY, FLOW, flowDigest, ignored, plan, projectConfig, readFlow, readLock, removal, RUNTIME, TOOLS } from "./project.mjs";
import { chooseTexts, connectWith, readLink, syncOf, WHAT_GOES } from "../studio/link.mjs";
import { applyChanges, isChanged, mapAgents, suggestions, tidyPlaces, typesOn, waitingIn, whole, withSuggestion } from "../studio/changes.mjs";
import { agentsIn, technologiesOf } from "./join.mjs";
import { allTasks, collect, oneTask, recordsIn } from "../studio/history.mjs";
import { isId } from "../studio/flow.mjs";
import { inspectFolder } from "../studio/projects.mjs";
import { plain, plainLink, refOf } from "../studio/runs.mjs";
import { question, testLines } from "./tests.mjs";
import { arrive, flowsGone, goneFrom, takeArrived, typeNames } from "./arrive.mjs";
import { bring, freshen, heard, keepTests, saw, takeAnswers, withAnswers, lessonsFor, planned, stateOf, studioConfig, studioData, studioProject, withStudio } from "./studio.mjs";
import { hint, nothing, show as showRejected, suggest } from "./learn.mjs";
import * as tasks from "./task.mjs";
import { waitFor } from "./checks.mjs";

const MANIFEST = ".toscanini/manifest.json";
const classic = (root) => existsSync(join(root, MANIFEST));

/** `names` are the options as a person would type them, when more than the name is shown. */
async function choose(question, options, names = options) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    options.forEach((option, at) => console.log(`  ${at + 1}. ${option}`));
    for (;;) {
      const answer = (await rl.question(`${question} [1] `)).trim() || "1", at = Number(answer) - 1, named = names.findIndex((name) => name.toLowerCase() === answer.toLowerCase());
      if (options[at] ?? options[named]) return options[at] ? at : named;
      console.log(`Type a number from 1 to ${options.length}, or press Enter for 1.`);
    }
  } finally { rl.close(); }
}
async function yes(question, usual = true) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return new RegExp(usual ? "^(?!n)" : "^y", "i").test((await rl.question(`${question} ${usual ? "[Y/n]" : "[y/N]"} `)).trim()); } finally { rl.close(); }
}

function toolsFrom(value) {
  if (!value) return undefined;
  const tools = value.split(",").map((item) => item.trim());
  if (tools.some((tool) => !TOOLS.includes(tool))) throw new Error(`--for accepts ${TOOLS.join(" or ")}, or both with a comma`);
  return tools;
}

/** Of a skill only SKILL.md is named, and with `force` also each file that is replaced or removed: a person may have changed it.
    Without `force` in the options, the command does not have it for these files, so it is not offered. */
function show({ changes, conflicts, problems = [], unused }, { force } = {}) {
  for (const { action, path } of changes) if (!/^\.toscanini\/(flows\/)?skills\//.test(path) || path.endsWith("/SKILL.md") || (force && action !== "create")) console.log(`  ${action.padEnd(6)} ${path}`);
  for (const path of conflicts) console.log(`  kept   ${path} (changed by hand${force === false ? "; --force replaces it" : ""})`);
  for (const note of [...problems, ...(unused ? [unused] : [])]) console.log(`\nNote: ${note}`);
}

const syncNow = (store, timeout = 4000) => { const sync = store.sync({ connect: connectWith(toscaniniHome(), { timeout }) }); sync.touch(); return sync.now().then(() => sync.status(), (error) => ({ ...sync.status(), problem: error.message })); };
/** What ran goes to Studio, and to the account. Nothing here may stop the work: Codex keeps commands away from the home folder, and
    a server that does not answer has its time. What did not go now goes the next time, or while Studio is open. */
const keepRuns = () => withStudio(async (store) => { if (collect(store)) await syncNow(store, 1500); }).catch(() => {});
/** The same for a machine in the cloud, which has a key and no login. */
const tellAccount = async (root) => { for (const line of await tell(root)) console.log(`\nNote: ${line}`); };
/** The same project may already be in Studio, from another computer of this account. Then it only needs its folder here. */
async function fromElsewhere(store, root, values, talk) {
  // What the other computer did a moment ago counts too. Without a connection, what is here has to do.
  await syncNow(store);
  const others = store.unplaced(), name = basename(root), alike = others.filter((item) => item.name.toLowerCase() === name.toLowerCase());
  const asked = values.project && values.project !== "new" ? others.filter((item) => item.id === values.project || item.name.toLowerCase() === values.project.toLowerCase()) : [];
  if (values.project && values.project !== "new" && asked.length !== 1) throw new Error(asked.length ? `There is more than one project called "${values.project}". Use its id: ${asked.map(({ id }) => id).join(", ")}` : `No project from another computer is called "${values.project}".${others.length ? ` There is: ${others.map((item) => item.name).join(", ")}` : ""}`);
  if (!others.length || values.project === "new") return null;
  let [found] = asked;
  if (!found && talk) {
    // What is most likely comes first, because Enter picks it.
    const options = [...alike, null, ...others.filter((item) => !alike.includes(item))];
    found = options[await choose("Is this one of your projects from another computer?", options.map((item) => item?.name ?? "No, it is a new one"))];
  } else if (!found && alike.length) throw new Error(`Studio already has "${name}", from another computer.\nIf this is the same project, run: toscanini init --project ${alike.length > 1 ? alike[0].id : `"${name}"`}\nIf it is another one, run: toscanini init --project new`);
  else if (!found) console.log(`Note: Studio also has ${others.map((item) => `"${item.name}"`).join(", ")}, from another computer. If this folder is one of them, remove it in Studio and run: toscanini init --project NAME`);
  if (!found) return null;
  console.log(`This folder ${values["dry-run"] ? "would be" : "will be"} connected to "${found.name}", from another computer.`);
  return found;
}
/** The names of the flows of a project, for the person: the main one, and in a line each one that only some types of work use. */
const flowNames = (config) => [config.flow.name, ...(config.others ?? []).map(({ types, flow }) => `For ${typeNames(config, types).join(", ")}: ${flow.name}`)];
/** The skills for the technologies of the project, for who writes the code. With nobody to ask, they are only named. Returns the accepted ones. */
async function suggested({ flow, config }, talk) {
  if (!flow || !config) return [];
  const catalog = studioData("catalog").skills, found = suggestions(config.flow, technologiesOf(config.areas), studioData("recommended"), catalog), taken = [];
  for (const { agent, technology, skill } of found) {
    const link = `https://github.com/${skill.repo}/tree/${skill.sha}${skill.path ? `/${skill.path}` : ""}`;
    console.log(`\n${agent.name} can follow a skill for this project's technology (${technology}): "${skill.title}", by ${skill.by}.\n${skill.about}${skill.note ? `\nNote: ${skill.note}` : ""}\n${link}`);
    if (!talk) console.log(`It was not added. It can be added in Studio: open the project there, and then ${agent.name}. A coding agent reading this should tell the person.`);
    else if (await yes("Add it?")) taken.push({ agent, technology, skill });
  }
  return taken;
}
/** What was shown is what is done. A person can edit the files while a question waits. */
const sameChanges = (a, b) => isDeepStrictEqual([a?.changes, a?.conflicts, a?.tools], [b?.changes, b?.conflicts, b?.tools]);
const changed = (what) => `The flow or its files changed before your answer, so nothing was ${what}. Run this again.`;

/** Where init works: the project a folder is in, when it has its own flow inside the repository, or the top of the repository. */
function ownFolder(target) {
  const top = repositoryOf(target), own = projectRoot(target);
  return own?.startsWith(`${top}/`) ? own : top;
}

export async function initCommand(args) {
  const { values } = parseArgs({ args, options: { target: { type: "string", default: "." }, flow: { type: "string" }, project: { type: "string" }, for: { type: "string" }, yes: { type: "boolean", short: "y", default: false }, "dry-run": { type: "boolean", default: false }, replace: { type: "boolean", default: false }, force: { type: "boolean", default: false } }, strict: true });
  const root = ownFolder(values.target), talk = process.stdin.isTTY && process.stdout.isTTY && !values.yes;
  if (root === realpathSync(homedir())) throw new Error("This is your home folder. Run it inside a project.");
  if (classic(root) && !values.replace) throw new Error("This project has the earlier Toscanini, with fixed agents. Both together would give your agents two different sets of orders.\nTo change it to a flow, run: toscanini init --replace --dry-run, and then without --dry-run.\nFiles that were changed by hand there are kept.");
  await withStudio(async (store) => {
    const old = classic(root) ? retireClassic(root) : null;
    let known = studioProject(store, root);
    const here = existsSync(join(root, ".toscanini", "flow.json"));
    if (known && values.project && ![known.id, known.name.toLowerCase()].includes(values.project.toLowerCase())) throw new Error(`This folder is already the project "${known.name}" in Studio. To connect it to another one, remove that project in Studio first.`);
    const joined = known ? null : await fromElsewhere(store, root, values, talk);
    known ??= joined;
    // The project before any question. An answer is about this one, and does not replace what changes in Studio meanwhile.
    const before = known, moved = ({ project }) => project?.id !== before?.id || project?.rev !== before?.rev;
    const state = here && known && !values.flow ? stateOf(store, root, known) : "none", keep = here && !values.flow && (!known || ["project", "both"].includes(state));
    let pick = null;
    if (keep) {
      console.log(`This project already has the flow "${readFlow(root).flow.name}", from its repository. It stays as it is.${known ? " Studio has a different one: to use that, run 'toscanini update --from studio'." : ""}`);
    } else {
      // The usual one goes first, because Enter picks it.
      const usual = store.usualFlow(), flows = store.flows().items.sort((a, b) => (b.id === usual) - (a.id === usual));
      let flow = values.flow ? flows.find((item) => item.id === values.flow || item.name.toLowerCase() === values.flow.toLowerCase()) : flows.find((item) => item.id === known?.flow);
      if (values.flow && !flow) throw new Error(`There is no flow called "${values.flow}". You have: ${flows.map((item) => item.name).join(", ")}`);
      const shared = flows.filter((item) => !item.project);
      if (!flow) flow = shared.length > 1 && talk ? shared[await choose("Which flow should this project use?", shared.map(({ name, about }) => (about ? `${name}: ${about.split("\n")[0].slice(0, 160)}` : name)), shared.map(({ name }) => name))] : shared[0];
      if (!known || (values.flow && known.flow !== flow.id)) pick = flow.id;
    }
    let changes = { agents: {}, added: [] };
    // The flow as it will be written. Studio itself changes only after the files are in the project.
    const more = (project) => (here && project ? withAnswers(store, root, project) : null);
    const look = () => {
      const project = studioProject(store, root) ?? (joined && store.projects().items.find(({ id }) => id === joined.id));
      // What Studio has counts too when the repository's is written: an edit there is not in the files, and would be taken as seen.
      if (!pick) { const studio = project && studioConfig(store, project); return { project, studio: studio && flowDigest(studio), config: keep || state === "same" ? readFlow(root) : studio }; }
      const flow = store.flows().items.find((item) => item.id === pick), members = store.team().items;
      if (flow?.project && flow.project !== project?.id) throw new Error("This flow belongs to another project");
      // The other flows of the project stay, for the types that the new main one has too.
      const next = flow && project && tidyPlaces({ ...project, flow: pick, base: flow, changes }), others = next?.others ? store.projectFlows(project.id, next).slice(1) : [];
      const config = flow && projectConfig({ flow: applyChanges(mapAgents(flow, (agent) => whole(agent, members)), changes), others, areas: project?.areas ?? (here ? readFlow(root) : inspectFolder(root)).areas, types: next ? typesOn(next) : null, tests: project ? project.tests : here ? readFlow(root).tests : undefined, ...more(project) });
      return { project, flow, config, left: (project?.others ?? []).filter((other) => !next?.others.some((one) => one.flow === other.flow)), waits: next ? waitingIn(next).filter((other) => !waitingIn(project).some((one) => one.flow === other.flow)) : [] };
    };
    // A question may have waited for long, so what it was about must still be there.
    const seen = look();
    if (moved(seen) || (pick && !seen.config)) throw new Error(changed("written"));
    // In a flow only for this project there is nothing to differ from: the skill goes into the flow itself, in Studio.
    const offers = pick ? await suggested(seen, talk && !seen.flow.project) : [];
    if (pick) { const now = look(); if (!now.config || moved(now) || flowDigest(now.config) !== flowDigest(seen.config)) throw new Error(changed("written")); }
    for (const { agent, ...offer } of offers) changes.agents[agent.id] = withSuggestion({ ...agent, ...changes.agents[agent.id] }, offer);
    const { project, studio, flow, config, left = [], waits = [] } = look();
    const planning = (collected) => planned(root, config, store, { tools: toolsFrom(values.for), force: values.force, collected });
    const next = await planning();
    console.log(`\nToscanini in ${root}\nFlow: ${flowNames(next.config).join("\n")}\nFor: ${next.tools.map((tool) => (tool === "claude" ? "Claude Code" : "Codex")).join(" and ")}\n`);
    // One changed by hand stays without --force. One that cannot be read is replaced, and nobody can say what it had.
    const gone = (() => { try { return here && !keep && !next.conflicts.includes(FLOW) ? [...goneFrom(readFlow(root), config), ...flowsGone(readFlow(root), next.config)] : []; } catch { return []; } })();
    if (gone.length) console.log(`This is only in the repository, and goes away:\n${gone.map((text) => `- ${text}\n`).join("")}`);
    if (old) show({ ...old, changes: old.changes.filter(({ action, path }) => action !== "remove" || !next.uses.includes(path)) });
    show(next, values);
    if (pick && project && project.flow !== pick && isChanged(project)) console.log(`\nNote: "${project.name}" has changes of its own in the flow it follows now, "${project.base.name}". They do not go to the other flow, and are gone from Studio after this.`);
    // The main flow does not have the types of one that waits, so their names are in the flow itself.
    const its = ({ base, types }) => `Note: "${project.name}" has changes of its own in the flow it uses for ${types.map((type) => [...project.base.types, ...base.types].find(({ id }) => id === type)?.name ?? type).join(", ")}, "${base.name}".`;
    // Only the one that becomes the main flow leaves with changes. Any other stays, or waits.
    for (const other of left) if (isChanged(other)) console.log(`\n${its(other)} It becomes the main flow without them, and they are gone from Studio after this.`);
    for (const other of waits) console.log(`\n${its(other)} "${flow.name}" does not have these types of work, so they wait in Studio and count again when it does.`);
    if (values["dry-run"]) return console.log("\nNothing was written.");
    if (talk && !(await yes("\nWrite these files?"))) return console.log("Nothing was written.");
    const now = look();
    if (now.project?.id !== project?.id || now.project?.rev !== project?.rev || now.studio !== studio || !now.config || flowDigest(now.config) !== flowDigest(config)) throw new Error(changed("written"));
    if (!sameChanges(await planning(next.collected), next) || !sameChanges(classic(root) ? retireClassic(root) : null, old)) throw new Error(changed("written"));
    // An AGENTS.md with nothing left stays, empty, when the flow writes it again: CLAUDE.md can be a link to it.
    if (old) apply(root, { changes: old.changes.map((change) => (change.content === "" && next.uses.includes(change.path) ? { ...change, action: "update" } : change)) });
    // The earlier version had its part in files the flow also uses, so what is left is read again.
    if (!apply(root, old ? await planning(next.collected) : next)) throw new Error(changed("written"));
    if (joined) store.placeProject(joined.id, mainFolder(root));
    const said = { areas: config.areas, ...(config.tests ? { tests: config.tests } : {}) };
    const added = project || !pick ? project : store.useProject({ path: mainFolder(root), flow: pick, areas: config.areas });
    const saved = !pick ? (project ? takeAnswers(store, root, project) : arrive(store, root, { asked: true }).project)
      : store.saveProject(added.id, { ...added, flow: pick, base: flow, changes, ...said }, added.rev, true);
    // The other flow that the repository has shows in Studio too. One from Studio is there already.
    if (!keep) saw(store, root, config);
    else if (project && await heard(store)) arrive(store, root);
    apply(root, { changes: [], config: next.wanted }, studioConfig(store, saved));
    installShim();
    // The web, and the other computers, know about it from now on.
    await syncNow(store);
    const out = ignored(root, next.changes.map((change) => change.path).filter((path) => path !== COPY));
    if (out.length) console.log(`\nNote: Git ignores ${out.length} of these files, so other developers and computers do not get them: ${out.slice(0, 4).join(", ")}${out.length > 4 ? "..." : ""}`);
    console.log(`\nReady. Start a new conversation in this project and ask for work as usual.${next.tools.includes("claude") ? "\nClaude Code: accept the project if it asks whether you trust the folder." : ""}${next.tools.includes("codex") ? "\nCodex: open it here once, trust the project, then run /hooks and trust the Toscanini hooks. Until then it does not load your agents and can skip steps." : ""}`);
    // A person in a terminal has nothing to do: the first task asks their coding agent.
    if (!config.tests) console.log(talk ? "\nYour coding agent will say how the tests of this project run, in the first task." : `\nFor the coding agent, now: Toscanini does not know yet how the tests of this project run.\n\n${question(config)}`);
  });
}

/** The earlier installer wrote a hash of each file, so a file that a person changed is recognized and stays. */
function retireClassic(root) {
  const manifest = readJson(inside(root, MANIFEST), {});
  const changes = [], conflicts = [];
  for (const [path, { sha256 }] of Object.entries(manifest.files ?? {})) {
    const full = inside(root, path, MANIFEST);
    if (!existsSync(full)) continue;
    if (path === "AGENTS.md") {
      const text = readFileSync(full, "utf8"), rest = text.replace(/<!-- toscanini:start -->[\s\S]*?<!-- toscanini:end -->\n?/, "").trim();
      changes.push({ path, action: rest ? "update" : "remove", content: rest ? `${rest}\n` : "" });
    } else if (hash(readFileSync(full)) === sha256) changes.push({ path, action: "remove" });
    else conflicts.push(path);
  }
  changes.push({ path: MANIFEST, action: "remove" });
  return { changes, conflicts };
}

export async function updateCommand(root, { dryRun, from, force }) {
  await withStudio(async (store) => {
    const project = dryRun ? studioProject(store, root) : takeAnswers(store, root, studioProject(store, root)), state = stateOf(store, root, project);
    let studio = project && studioConfig(store, project);
    if (from && !["studio", "project"].includes(from)) throw new Error("--from accepts studio or project");
    if (from === "studio" && !studio) throw new Error("This project is not in Studio on this computer. Run 'toscanini init'.");
    if (state === "both" && !from) throw new Error("The flow is different in Studio and in this repository, and Toscanini cannot tell which one is newer.\nKeep one: toscanini update --from studio, or toscanini update --from project");
    const useStudio = from ? from === "studio" : state === "studio";
    const config = useStudio ? studio : readFlow(root);
    // Who keeps the repository's flow chose it for Studio too.
    if (project && !dryRun && from === "project") {
      await syncNow(store);
      // It may have been changed, or taken out, on the web meanwhile.
      const found = studioProject(store, root), differs = found && stateOf(store, root, found) !== "same";
      const { project: chosen, kept, replaced } = found ? takeArrived(store, root) : {};
      studio = chosen && studioConfig(store, chosen);
      if (differs) console.log(`Studio uses the repository's flow for "${chosen.name}" too.${kept?.length ? ` What it had there stays in Studio as ${kept.map((name) => `"${name}"`).join(" and ")}, only for this project.` : ""}${replaced.length ? `\nThis was only in Studio, and the repository's took its place. To have it back, change it there, in Projects:\n${replaced.map((text) => `- ${text}\n`).join("")}` : ""}`);
      await syncNow(store);
    }
    const next = dryRun ? await planned(root, config, store, { force, choice: state === "both" }) : await bring(root, config, store, studio, { force });
    if (!next.changes.length && !next.conflicts.length) console.log(next.problems.length ? "Nothing to change." : "This project is up to date.");
    show(next, { force });
    if (state === "project" && !from) console.log(`\nNote: the repository has a different flow from your Studio, because it was changed there. The repository's stays.${dryRun ? "" : " To use Studio's here, first make sure that .toscanini is committed, or keep a copy of it, because the repository's flow is replaced. Then run 'toscanini update --from studio'."}`);
  });
}

/** What the coding agent says about the project, or the question for it when there is no answer yet. */
export async function testsCommand(root, texts, own = "toscanini tests") {
  if (!texts.length) return console.log(question(readFlow(root), own));
  const { kept, replaced, unused } = await keepTests(root, texts), { tests } = readFlow(root);
  console.log(`Kept. Toscanini runs these tests in this project:\n${testLines(tests) || "- none"}${replaced.length ? `\nReplaced, so tell the person: ${replaced.join("; ")}.` : ""}\nThe person is asked before a command runs here for the first time, and can change this in Studio, in the project's settings.${kept.length ? `\n\nNot changed: ${kept.join("; ")}. If that is wrong, tell the person, who can change it in Studio.` : ""}${unused ? `\n\nNote: ${unused} Tell the person.` : ""}`);
}

const TASK_HELP = `toscanini task start "<title>" --type <type>    start a task in the flow
toscanini task next                             what to do now
toscanini task files <path>...                  files the task expects to change
toscanini task tests "<folder> | <technologies> | <test command>"...
                                                how the tests of the project run
toscanini task says <subject> yes|no|unsure "<why>"   what the task changes, when \`next\` asks
toscanini task call "<agent>" "<why>"           bring an agent that would stay out
toscanini task ask "<question>"                 ask the person something and wait
toscanini task answer "<words>" --again | --back <step> | --go-on | --without
toscanini task done <agent> approve|reject "<message>" --run <id>
                                                how an agent ended, where Toscanini's hooks do not see it. The id is the one of its own run
toscanini task without <agent> "<why>"          ask the person to go on without an agent that cannot run
toscanini task status | list
toscanini task take <id>                        go on with a task of this conversation that is open under another session
toscanini task cancel "<reason>"                stop a task, when the person asks
toscanini task skip "<reason>"                  work without the flow, when the person asks
toscanini task link <address> [--conversation] [--remove] [--task <id>]
                                                link a task, also one that is over, to its pull request, or to its conversation
toscanini task learn [--task <id>]              what was rejected, or failed a check, in a task that is over
toscanini task learn <agent> "<lesson>" --why "<what happened>"    suggest a lesson, which the person accepts or not in Studio
toscanini task learn --nothing "<why>"          say that nothing in it can happen again

Add --session <id> when your coding agent shows one. Never invent one: without it, Toscanini uses the one of the conversation.`;

/** The ids this conversation can have, where the coding agent gives one. */
const ownIds = () => [process.env.CLAUDE_CODE_SESSION_ID, process.env.CODEX_THREAD_ID].filter(Boolean);
/** A session that is not this conversation, and that the hooks do not know. Where the conversation has no known id, as in a script, nobody can tell. */
function strange(root, given) {
  const own = ownIds();
  return given && own.length && !own.includes(given) && !tasks.sighting(root, given).seen ? own[0] : null;
}

/** The same, when the hooks know the conversation: the other session would hide from them what they see. */
const hiding = (root, given) => (strange(root, given) && ownIds().find((own) => tasks.sighting(root, own).seen)) || null;

/** Claude Code loads the agents of a project when a conversation starts or is resumed. This one may be older than the flow. */
function unstarted(root, session) {
  const known = tasks.sighting(root, session);
  return Boolean(session) && !process.env.CODEX_THREAD_ID && session === process.env.CLAUDE_CODE_SESSION_ID && (!known.seen || Boolean(known.unstarted));
}

/** Coding agents often stop a command after two minutes, so a longer check is waited for in more than one. */
const PATIENCE = 90_000;
/** Goes on with a task while all it needs is the end of what Toscanini runs, and then says what comes now. */
async function goOn(root, task) {
  const until = Date.now() + PATIENCE;
  while (task.status === "open" && task.needs === "checks") {
    const { file, count } = tasks.goingOn(root, task), state = await waitFor(file, count, until);
    if (state === "running") break;
    task = tasks.inTurn(root, () => {
      const fresh = tasks.readTask(root, task.id), notices = fresh.notices ?? [], going = tasks.goingOn(root, fresh);
      // Another command may have gone on with it meanwhile.
      if (fresh.status !== "open" || fresh.needs !== "checks" || going?.file !== file) return fresh;
      if (state === "gone") going.run.gone = true;
      return tasks.move(root, fresh, notices);
    });
  }
  // Any of what goes on can be the end of the task.
  return tasks.inTurn(root, () => { const now = tasks.readTask(root, task.id); return tasks.say(root, now) + hint(now); });
}

/** Whether Studio on this computer does not have the project. Where Studio cannot be opened, nobody knows. */
const unknownHere = (root) => withStudio((store) => !copiesOf(root).some((copy) => store.projectAt(copy))).catch(() => false);

/** Works on the record of one task: the last one of the conversation, or the one named. It may be an old one, and in
    another working copy of the project, as in History. */
function withRecord(root, session, id, work) {
  id ??= tasks.readSession(root, session).task;
  if (!id) throw new Error("Say which task, with --task <id>. 'toscanini history' lists them.");
  const none = new Error(`There is no record of a task ${id} here. It is on the computer where the task ran, or it was already deleted: a record stays for about 30 days.`);
  if (!isId(id)) throw none;
  // The web and the other computers know a task by an id without its title.
  const found = [root, ...copiesOf(root)].flatMap((copy) => { const at = join(copy, RUNTIME, "tasks"); return (existsSync(at) ? readdirSync(at) : []).filter((name) => (name === id || refOf(name) === id) && existsSync(join(at, name, "task.json"))).map((name) => ({ folder: copy, name })); });
  const { folder, name } = found.find((one) => one.name === id) ?? found[0] ?? {};
  if (!folder) throw none;
  return tasks.inTurn(folder, () => {
    const task = tasks.readTask(folder, name);
    if (!task) throw none;
    return work(folder, task);
  });
}

export async function taskCommand(args) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { type: { type: "string" }, session: { type: "string" }, again: { type: "boolean", default: false }, back: { type: "string" }, "go-on": { type: "boolean", default: false }, without: { type: "boolean", default: false }, run: { type: "string" }, unseen: { type: "boolean" }, task: { type: "string" }, conversation: { type: "boolean", default: false }, remove: { type: "boolean", default: false }, why: { type: "string" }, nothing: { type: "string" }, help: { type: "boolean", short: "h", default: false }, target: { type: "string", default: "." } }, strict: true });
  const [action, ...rest] = positionals;
  if (values.help || !action) return console.log(TASK_HELP);
  if (values.unseen) throw new Error("--unseen is gone: an agent counts when Toscanini's hooks see it run, and where they do not see this conversation, 'toscanini task done' needs --run <id>, the id of that agent's own run.");
  const root = projectRoot(values.target);
  if (!root) throw new Error("This folder has no Toscanini flow. Run 'toscanini init' in the project.");
  // What is printed names files and commands as they are in the folder of the task.
  const away = root === projectRoot(".") ? "" : `\n\nThis is about ${root}. In another folder, the files named here start there, and each 'toscanini task' command also needs ${toward(root)}.`;
  try { await onTask(root, action, rest, values); } catch (error) { error.message += away; throw error; }
  if (away) console.log(away.slice(1));
}
async function onTask(root, action, rest, values) {
  const session = values.session || process.env.CLAUDE_CODE_SESSION_ID || process.env.CODEX_THREAD_ID || null;
  const tool = process.env.CODEX_THREAD_ID ? "codex" : process.env.CLAUDECODE ? "claude" : null;
  if (action === "start") {
    const note = await freshen(root), hidden = hiding(root, values.session), own = hidden ?? strange(root, values.session), early = unstarted(root, session);
    let task;
    try { task = tasks.inTurn(root, () => tasks.start(root, { title: rest.join(" "), type: values.type, session, tool, lessons: lessonsFor(root, values.type) })); } catch (error) {
      // What the note asks for comes first: without it, what the refusal asks for may not work. With a file that cannot be used, both say the same.
      if (!note.includes(error.message)) error.message = `${note}${error.message}`;
      throw error;
    }
    const warning = own ? `Warning: this task was started with --session ${values.session}, but this conversation is ${own}.${hidden ? " Toscanini's hooks look for that one, so they will not find the task and will refuse the edits." : ""}\nIf the task is for this conversation, run now: toscanini task take ${task.id} --session ${own}\n\n`
      : early ? `Warning: Toscanini did not see this conversation start, so the agents of this project may not be loaded in it. If they are not found, do not do their work yourself: ask the person to resume this conversation, which loads them, or to start a new one and run there: toscanini task take ${task.id}.\n\n` : "";
    const unproven = tasks.watched(root, task) || hidden ? "" : "Note: Toscanini's hooks do not see this conversation, so nothing here can prove that an agent ran, and the report will say so. Tell the person.\nTo have proof, open the conversation in the project's folder; in Codex, trust the project and then /hooks.\n\n";
    return console.log(`${tasks.firstLines(task)}${warning}${unproven}${note}${await goOn(root, task)}\n\nIf this conversation has a web address that the person can open, run: toscanini task link --conversation --task ${task.id} <address>. If you do not know one, go on. Never invent it.`);
  }
  if (action === "tests") return testsCommand(root, rest, "toscanini task tests");
  if (action === "skip") {
    const own = strange(root, values.session);
    if (own) throw new Error(`This conversation is ${own}, not ${session}. Run: toscanini task skip "<their reason>" --session ${own}`);
    tasks.inTurn(root, () => tasks.skip(root, session, rest.join(" ")));
    const who = ownIds().length && !ownIds().includes(session) ? `Session ${session}, not this conversation,` : "This conversation";
    return console.log(`${who} now works without the flow, until a new task starts in it or it takes one with 'toscanini task take <id>'.${tasks.openAway(root, session).map(({ copy, task }) => `\n\n"${task.title}", in ${copy}, is still open, and the flow goes on there. If the person meant it too: toscanini task skip "<their reason>" --session ${session} ${toward(copy)}`).join("")}`);
  }
  if (action === "take") {
    const own = strange(root, values.session);
    if (own) throw new Error(`This conversation is ${own}, not ${session}. Run: toscanini task take ${rest[0] ?? "<id>"} --session ${own}`);
    return console.log(tasks.inTurn(root, () => tasks.take(root, rest[0], session, tool)));
  }
  if (action === "learn") {
    const [agent, ...words] = rest, { why } = values;
    if (values.nothing !== undefined && (agent || why !== undefined)) throw new Error("Suggest a lesson or say --nothing, not both");
    console.log(withRecord(root, session, values.task, (folder, task) => {
      if (values.nothing !== undefined) return nothing(folder, task, values.nothing);
      return agent || why !== undefined ? suggest(folder, task, agent ?? "", words.join(" "), why) : showRejected(task, folder === root ? "" : folder);
    }));
    if (await unknownHere(root)) console.log("\nNote: Toscanini Studio on this computer does not have this project yet, so the person cannot decide there. What you suggest waits in the record of the task until they add the project, with 'toscanini init'.");
    return keepRuns();
  }
  if (action === "link") {
    if (rest.length !== 1) throw new Error('Say one address: toscanini task link <address>, with "" around it when it has a & or a ?');
    const { said, isNew } = withRecord(root, session, values.task, (folder, task) => tasks.link(folder, task, rest[0], { what: values.conversation ? "conversation" : "pr", remove: values.remove }));
    const note = !isNew ? "" : keyFor(root)?.name ? "\nNote: a history key sends no links. This one stays in the record of the task here, and arrives when the task is added on a computer."
      : await unknownHere(root) ? "\n\nNote: Toscanini Studio on this computer does not have this project yet, so the person cannot open the link there. It waits in the record of the task until they add the project, with 'toscanini init'." : "";
    console.log(said + note);
    return keepRuns();
  }
  if (action === "list") {
    const open = tasks.openTasks(root);
    return console.log(open.map((task) => `${task.id}  ${task.status}  ${tasks.currentStep(task)?.name ?? ""}  ${task.title}  (${task.session ? `session ${task.session}` : "no session"})`).join("\n") || "No open tasks.");
  }
  let going, more = "";
  const text = tasks.inTurn(root, () => {
    const open = tasks.openTasks(root);
    const task = (session && tasks.sessionTask(root, session)) || (open.length === 1 && !session ? open[0] : null);
    if (!task && session && tasks.readSession(root, session).skip) throw new Error(`There is no open task in session ${session}. The person asked to work without the flow, so go on without it. ${tasks.openElsewhere(root, session)}Only if the person asks for the flow again: toscanini task start "<title>" --type <type>`);
    if (!task) throw new Error(open.length > 1 && !session ? "More than one task is open here. Say which with --session" : `There is no open task${session ? ` in session ${session}` : ""}. ${session ? tasks.openElsewhere(root, session) : ""}Start one: toscanini task start "<title>" --type <type>`);
    // This one was over before the command, so the work of the conversation may be in another.
    const over = ["finished", "cancelled"].includes(task.status), elsewhere = over && session ? tasks.openElsewhere(root, session) : "";
    more = elsewhere && `\n\n${elsewhere.trim()}`;
    if (action === "status") return `${task.title}: ${task.status}\n${tasks.report(task)}${more}`;
    if (action === "next") { going = tasks.move(root, task); return ""; }
    if (over) throw new Error(`This task is over. ${elsewhere}Start a new one.`);
    if (action === "files") { going = tasks.planFiles(root, task, rest, process.cwd()); return ""; }
    if (action === "says") { ({ going } = tasks.says(root, task, rest[0], rest[1], rest.slice(2).join(" "))); return ""; }
    if (action === "call") { let said; ({ going, said } = tasks.call(root, task, rest[0], rest.slice(1).join(" "))); return `${said}\n\n`; }
    if (action === "ask") { tasks.ask(root, task, rest.join(" ")); return "Ask the person now and end your turn. After they answer, run 'toscanini task next'."; }
    if (action === "cancel") { tasks.cancel(root, task, rest.join(" ")); return `Cancelled.${hint(task)}`; }
    if (action === "done" || action === "without") {
      const own = hiding(root, values.session), id = idFrom(rest[0], task.slot);
      if (own) throw new Error(`This conversation is ${own}, not ${values.session}, and Toscanini sees its agents only in a task of its own. Take this one first: toscanini task take ${task.id} --session ${own}`);
      if (action === "without") { going = tasks.leaveOut(root, task, id, rest.slice(1).join(" ")); return ""; }
      tasks.declare(root, task, id, rest[1], rest.slice(2).join(" "), { run: values.run, own: ownIds() });
      return "Recorded. Run 'toscanini task next'.";
    }
    if (action === "answer") {
      const go = [values.again && "again", values.back, values["go-on"] && "on", values.without && "without"].filter(Boolean);
      if (go.length !== 1) throw new Error("Choose one: --again, --back <step>, --go-on or --without");
      // Toscanini hears the person only in their own conversation, and a yes to a command stays for later.
      const own = hiding(root, values.session) ?? strange(root, values.session);
      if (own && ((values["go-on"] && task.question?.allow) || (task.question?.leave && hiding(root, values.session)))) throw new Error(`This conversation is ${own}, and the task is under another session, where nobody can tell what the person said. Take it first: toscanini task take ${task.id} --session ${own}`);
      going = tasks.answer(root, task, rest.join(" "), { go: go[0] });
      return "";
    }
    throw new Error(`Unknown: ${action}\n\n${TASK_HELP}`);
  });
  console.log(going ? text + (await goOn(root, going)) + more : text);
  if (["next", "ask", "answer", "without", "cancel"].includes(action)) { await keepRuns(); await tellAccount(root); }
}

const HISTORY_HELP = `toscanini history [--project NAME]                what ran in this project, the newest first
toscanini history add <folder> [--project NAME]  keep the records of tasks that ran somewhere else, such as in the cloud
toscanini history missed <task> --title "<the problem>" --why "<why it got through>"
    --level P1|P2|P3    how serious it is
    --by "<who>"        who found it, such as Codex on the PR
    --link <address>    the address of the comment itself; the same address again replaces what was there
    --agent "<id>=<why this agent did not see it>"    once for each agent
    --learned "<what changed because of it>"          once for each lesson that is in use
    --proposed "<what should change>"                 once for each lesson the person did not accept yet
    --proposed "<id>=<lesson>"                        the same, for one agent: the person can accept it in Studio, in History
                        Its words are part of the texts of the problem, which can go to the account, so no names of people and no data in it

toscanini history texts on|off [--project NAME]  whether titles, links and what you and the agents wrote go to your account
                                                 too, of all projects, or only of one

Studio shows it all in History. Your account gets verdicts, times, tokens and how many problems got through. Titles, links and texts stay on this computer until a person turns them on.

A machine in the cloud needs no login: with TOSCANINI_HISTORY_KEY, a key that a person makes on the web, in Account, for the projects they choose, its tasks go to that history by themselves, without titles, links or texts. The project is the one with the name of the repository, or the name or id in TOSCANINI_PROJECT.`;
/** The project with this name or id, or without one the project of this folder. It never guesses. */
function projectCalled(store, name) {
  const root = projectRoot("."), projects = store.projects().items, wanted = name?.toLowerCase();
  const found = wanted === undefined ? [root && studioProject(store, root)].filter(Boolean) : projects.filter((item) => item.id === wanted || item.name.toLowerCase() === wanted);
  if (found.length !== 1) throw new Error(`${found.length ? `There is more than one project called "${name}". Use its id: ${found.map(({ id }) => id).join(", ")}` : `${wanted === undefined ? "This folder is not a project in Studio" : `Studio has no project called "${name}"`}. Say which with --project: ${projects.map(({ name }) => name).join(", ")}`}`);
  return found[0];
}
export async function historyCommand(args) {
  const text = { type: "string" }, list = { type: "string", multiple: true, default: [] };
  const { values, positionals: [action = "list", ...rest] } = parseArgs({ args, allowPositionals: true, strict: true, options: { project: text, title: text, why: text, level: text, by: text, link: text, agent: list, learned: list, proposed: list, help: { type: "boolean", short: "h", default: false } } });
  if (values.help) return console.log(HISTORY_HELP);
  if (!["list", "add", "missed", "texts"].includes(action)) throw new Error(`Unknown: ${action}\n\n${HISTORY_HELP}`);
  if (action === "texts") {
    if (rest.length !== 1 || !["on", "off"].includes(rest[0])) throw new Error("Say on or off, and for only one project also --project NAME");
    // Without --project it is for all, wherever this runs. A name that is empty or wrong is an error, and never all.
    return void await withStudio((store) => chooseTexts(store, rest[0] === "on", undefined, values.project === undefined ? {} : { project: projectCalled(store, values.project) }));
  }
  await withStudio(async (store) => {
    collect(store);
    // What ran on another computer counts too, and so does a project from there. Without a connection, what is here has to do.
    await syncNow(store);
    // A machine in the cloud has a key, and a Studio that does not know it. There the records in this folder are the history.
    const root = projectRoot("."), asked = values.project || undefined, unknown = root && !asked && !studioProject(store, root);
    const key = root && !asked && ["list", "missed"].includes(action) ? keyFor(root) : null, away = unknown && key?.name ? toldHere(root, key.name) : null;
    if (unknown && key?.wrong) throw new Error(`This folder is not a project in Studio, and with a key it would not need to be: ${key.wrong}`);
    const project = away ? { id: key.name, name: key.name } : projectCalled(store, asked);
    const { tasks: all, misses } = away ?? allTasks(store), mine = all.filter((task) => task.project === project.id);
    if (action === "list") return console.log(mine.map((task) => `${task.id}  ${task.status}  ${task.bare ? `${task.type || "Task"}, ran on another computer` : task.title}${misses.filter((miss) => miss.run === task.id && miss.project === project.id).map((miss) => `\n    got through: ${miss.level}${miss.bare ? "" : ` ${miss.title}`}`).join("")}`).join("\n") || "No tasks yet.");
    if (action === "add") {
      if (rest.length !== 1) throw new Error("Say one folder: the one of a task, or one with several");
      const { runs, problems, learned } = recordsIn(rest[0], project.id), kept = runs.filter((run) => store.keepRun(run));
      for (const suggestion of learned) store.propose(suggestion);
      for (const problem of problems) console.log(`Left out ${problem}`);
      if (!runs.length) throw new Error(`${rest[0]} has no records of tasks`);
      console.log(`${kept.length} of ${runs.length} tasks are new in ${project.name}.`);
    } else {
      const task = rest.length === 1 && (away ? mine.find(({ id }) => id === rest[0] || refOf(id) === rest[0]) : oneTask(store, project.id, rest[0]));
      if (!task) throw new Error(`${project.name} has no task ${rest.join(" ") || "without a name"}. See them with: toscanini history${away ? "" : ` --project "${project.name}"`}`);
      const agents = new Map(agentsIn(task.flow).map((agent) => [agent.id, agent.name]));
      // The record does not say how the agents of a flow for some types are called, so what is before their id is taken away.
      const named = (item) => { const at = item.indexOf("="), id = idFrom(item.slice(0, at)); return { at, id: agents.has(id) ? id : id.replace(/^[a-z0-9][a-z0-9-]*?--/, "") }; };
      const missed = values.agent.map((item) => {
        const { at, id } = named(item);
        if (at < 1 || !agents.has(id)) throw new Error(`--agent needs "<id>=<why>", and the agents of this task are: ${[...agents.keys()].join(", ")}`);
        return { id, name: agents.get(id), why: plain(item.slice(at + 1), 1000) };
      });
      if (values.level && !/^P[123]$/.test(values.level)) throw new Error("--level is P1, P2 or P3");
      if (!values.title?.trim() || !values.why?.trim()) throw new Error("Say what the problem is with --title, and why it got through with --why");
      // With the id of an agent before it, a lesson can be accepted in Studio. Any other text may have a "=" too.
      const proposed = values.proposed.map((item) => { const { at, id } = named(item); return at > 0 && agents.has(id) ? { id, text: item.slice(at + 1) } : { text: item }; });
      if (proposed.some(({ id, text }) => id && !text.trim())) throw new Error('--proposed needs the lesson after "<id>="');
      const lessons = (list, done) => list.map((item) => ({ text: plain(item, 1000), done }));
      const at = new Date().toISOString(), title = plain(values.title, 300), link = plainLink(values.link);
      const miss = { run: task.id, project: project.id, task: plain(task.title, 300), title, level: values.level ?? "P2", by: plain(values.by ?? "", 100), link, at, why: plain(values.why, 2000), agents: missed, learned: [...lessons(values.learned, true), ...lessons(proposed.map(({ text }) => text), false)] };
      if (away) {
        if (proposed.some(({ id }) => id)) console.log("Note: Studio on this machine does not have this project, so nobody can accept a lesson there, and its words do not go to the account. Tell it to the person.");
      } else {
        const kept = [], problem = store.keepMiss(miss);
        // History has the name of the type, and the lesson goes to the flow that this type uses.
        const typeOf = ({ flow, type }) => [...(flow.types ?? []), ...(store.readProject(project.id).base.types ?? [])].find(({ name }) => name === type)?.id;
        for (const { id, text } of proposed) if (id) { const { name, face, color } = agentsIn(task.flow).find((agent) => agent.id === id); const told = store.propose({ project: project.id, task: task.id, type: typeOf(task), agent: id, name, face, color, text, why: values.title, at, problem }); kept.push(told); if (!told) console.log(`Note: the lesson for ${name} is only code, so it is not suggested in Studio. Say it in words.`); }
        store.retold({ project: project.id, problem, kept });
      }
      // In Studio it is safe already, so there only the account may not hear of it.
      if (key?.name) try { keepProblem(root, miss); } catch (error) { if (away) throw error; }
      console.log(`Kept in the history of "${task.title}".`);
    }
    const { on, problem } = await syncNow(store);
    if (on && problem) console.log(`Note: it is on this computer, and not in your account yet: ${problem}.`);
    if (key && action === "missed") await tellAccount(root);
  });
}

export async function removeCommand(root, { dryRun, yes: sure }) {
  const next = removal(root);
  console.log(`Toscanini in ${root}\n`);
  show(next);
  if (dryRun) return console.log("\nNothing was removed.");
  if (process.stdin.isTTY && process.stdout.isTTY && !sure && !(await yes("\nTake Toscanini out of this project?", false))) return console.log("Nothing was removed.");
  if (!sameChanges(removal(root), next)) throw new Error(changed("removed"));
  apply(root, next);
  console.log("\nToscanini is out of this project. Your flows are still in Studio.");
}

export function doctorCommand(root) {
  const problems = check(root), lock = readLock(root);
  if (!existsSync(shim())) problems.push("Toscanini's own command is not set up on this computer. Run 'toscanini setup'.");
  if (lock?.toscanini !== version) problems.push(`This project was written by Toscanini ${lock?.toscanini}, and this computer has ${version}. Run 'toscanini update'.`);
  const config = readFlow(root), [main, ...others] = flowNames(config);
  console.log(`${[`Flow: ${main} (${flowDigest(config).slice(0, 8)})`, ...others].join("\n")}\n${problems.map((problem) => `- ${problem}`).join("\n") || "Everything is in place."}`);
  if (problems.length) process.exitCode = 1;
}

// ---- this computer

const shim = () => join(toscaniniHome(), "bin", "toscanini");
/** Apps opened from the Dock often do not see the terminal's PATH, so hooks call this file, which knows where Node is. */
function installShim() {
  mkdirSync(join(toscaniniHome(), "bin"), { recursive: true });
  const quote = (value) => `'${value.replaceAll("'", `'\\''`)}'`;
  writeFileSync(shim(), `#!/bin/sh\n# Written by 'toscanini setup'.\nif [ -x ${quote(process.execPath)} ] && [ -f ${quote(join(packageRoot, "scripts", "toscanini.mjs"))} ]; then exec ${quote(process.execPath)} ${quote(join(packageRoot, "scripts", "toscanini.mjs"))} "$@"; fi\nfor T in $(command -v -a toscanini 2>/dev/null); do [ "$T" = "$0" ] || exec "$T" "$@"; done\necho "Toscanini moved. Run 'toscanini setup' again." >&2\nexit 1\n`);
  chmodSync(shim(), 0o755);
}

export async function setupCommand() {
  installShim();
  const skill = readFileSync(join(packageRoot, "templates", "flow", "SKILL.md"), "utf8"), done = [];
  for (const [name, folder] of [["Claude Code", process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude")], ["Codex", join(homedir(), ".agents")]]) {
    if (name === "Claude Code" && !existsSync(folder)) continue;
    if (name === "Codex" && !existsSync(process.env.CODEX_HOME || join(homedir(), ".codex"))) continue;
    write(join(folder, "skills", "toscanini", "SKILL.md"), skill);
    done.push(name);
  }
  console.log(`Toscanini ${version} is ready on this computer.${done.length ? ` You can also ask ${done.join(" or ")} to "start Toscanini in this project".` : ""}`);
  // Whoever is connected and was not asked yet reads it here, as nobody logs in again after an upgrade.
  if (readLink()) await withStudio((store) => { if (!syncOf(store).status().told) console.log(`\n${WHAT_GOES}\nTo send the texts too: toscanini history texts on`); }).catch(() => {});
}

const PACKAGE = "maestro-toscanini", REPOSITORY = "github:andremellow/toscanini";
export async function upgradeCommand(args) {
  const { values } = parseArgs({ args, options: { from: { type: "string" } }, strict: true });
  const settings = join(toscaniniHome(), "install.json"), saved = readJson(settings, {});
  // An upgrade writes the place after the package. A package newer than it was installed by hand, and that choice counts more.
  const byHand = saved.source && statSync(join(packageRoot, "scripts", "toscanini.mjs")).ctimeMs > statSync(settings).mtimeMs;
  const from = values.from ?? (byHand ? null : saved.source) ?? "npm", remote = from === "npm" || /^github(#|$)/.test(from);
  const source = remote ? from : resolve(from);
  if (!remote && !existsSync(source)) throw new Error(`${source} is not there anymore. Use --from with the new place, or --from npm.`);
  if (byHand && !values.from && saved.source !== "npm") console.log(`Toscanini was installed again after ${saved.source} was chosen, so that choice does not count anymore. To go back to it: toscanini upgrade --from "${saved.source}"`);
  console.log(`Installing the new version from ${source}.${source === "npm" ? "" : " To use npm instead: toscanini upgrade --from npm"}`);
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const result = spawnSync(npm, ["install", "--global", ...(source === "npm" ? ["--prefer-online"] : remote ? ["--allow-git=root"] : []), source === "npm" ? `${PACKAGE}@latest` : remote ? source.replace("github", REPOSITORY) : source], { stdio: "inherit" });
  if (result.error || result.status) throw new Error("npm could not install the new version. The one you had is still there.");
  write(settings, json({ ...saved, source }));
  const prefix = spawnSync(npm, ["root", "--global"], { encoding: "utf8" }).stdout?.trim();
  const next = join(prefix, PACKAGE, "scripts", "toscanini.mjs");
  spawnSync(process.execPath, [next, "setup"], { stdio: "inherit" });
  console.log("If Studio is open, close it and run 'toscanini studio' again. In each project, the next task or 'toscanini update' brings the new files.");
}

export { hookCommand };
