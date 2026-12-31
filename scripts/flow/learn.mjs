// What an agent or a check stopped in a task can teach the next one. The coding agent reads it and suggests a lesson, and only
// the person accepts it, in Studio.
//
// Codex keeps commands away from the home folder, so what is suggested is written in the record of the task, and Studio takes it
// from there (../studio/history.mjs):
//
//   task.learned = { at, items: [{ agent, text, why }] }    or    { at, items: [], nothing: "<why nothing repeats>" }

import { join } from "node:path";
import { plain, TAKEN_OUT } from "../studio/runs.mjs";
import { idFrom } from "./common.mjs";
import { agentsIn } from "./join.mjs";
import { RUNTIME } from "./project.mjs";
import { findAgent, save, voice } from "./task.mjs";

const MOST = 3, LONGEST = 600, CUT = 1500, ALL = 12_000;
const OVER = ["finished", "cancelled"];
const list = (value) => (Array.isArray(value) ? value : []);
const isText = (value) => typeof value === "string" && value.trim() !== "";
const capital = (text) => text[0].toUpperCase() + text.slice(1);
const oneLine = (text) => text.replace(/\s+/g, " ").trim();
const spoken = (text) => String(text ?? "").replace(/^[ \t*_`>#-]*VERDICT:.*$/gim, "").trim();
/** A date of this time. Another one can be too large to count from. */
const isDate = (value) => typeof value === "string" && value.length <= 40 && Date.parse(value) > 0 && Date.parse(value) < 4e12;

const called = (task) => (isText(task.title) ? task.title : task.id);

/** What a check that failed in this visit said. Only what counted against the task is in `found`, never a check that failed before it too. */
function failedIn({ checked, found, back }) {
  if (checked !== true) return [];
  const texts = list(found).filter(isText);
  return texts.length || !back ? texts : [""];
}
/** Every time an agent rejected, but not one of a level that does not send the task back in its flow. Also when the person accepted it or it was only a warning, and every check that failed, with no `agent`.
    Each with what came after. */
export function rejectionsOf(task) {
  const stepName = (id) => task.flow.steps.find((step) => step.id === id)?.name ?? id;
  const warns = (id) => findAgent(task, id)?.onReject === "warn";
  const found = (step, results, after) => list(results).filter((result) => result?.verdict === "reject" && !result.below && findAgent(task, result.agent)).map((result) => ({
    agent: result.agent, ...(result.main ? { main: true } : {}), step: stepName(step), text: spoken(result.text), after: result.accepted ? "the person accepted it" : warns(result.agent) ? "it was only a warning" : after,
  }));
  const past = list(task.history).filter(Boolean).flatMap((entry) => {
    const after = entry.back ? `the task went back to ${stepName(entry.back)}` : "the task went on";
    return [...found(entry.step, entry.results, after), ...failedIn(entry).map((text) => ({ agent: "", step: stepName(entry.step), text: text.trim(), after }))];
  });
  // A task that was stopped while it waited has the last rejections only here.
  const step = task.status === "finished" ? null : task.flow.steps[task.at];
  const last = step ? found(step.id, list(task.joined).map((id) => ({ agent: id, ...task.results?.[id] })), task.question ? "the task stopped to ask the person" : "the task was stopped") : [];
  // The same for a check that failed for the last time and made it wait. One from before the step failed before anybody worked in it.
  const { check, findings } = task.question ?? {}, checked = step && check === "end" ? list(findings).map((finding) => finding?.text).filter(isText) : [];
  return [...past, ...last, ...checked.map((text) => ({ agent: "", step: stepName(step.id), text: text.trim(), after: "the task stopped to ask the person" }))];
}

export const failedChecks = (task) => rejectionsOf(task).filter(({ agent }) => !agent).length;

/** What was suggested in a task. The record can come with a repository, so what is not right is left out and nothing throws. */
export function learnedIn(task) {
  const { items, nothing, at } = task.learned ?? {}, agents = new Set(agentsIn(task.flow).map(({ id }) => id));
  const good = list(items).slice(0, 50).filter((item) => item && agents.has(item.agent) && isText(item.text) && item.text.length <= 4000).slice(0, MOST);
  return {
    at: [at, task.finished, task.started].find(isDate),
    items: good.map(({ agent, text, why }) => ({ agent, text, why: isText(why) ? why.slice(0, 4000) : "" })),
    nothing: !good.length && isText(nothing) ? nothing.slice(0, 4000) : "",
  };
}
const isOver = ({ status }) => OVER.includes(status);
/** "ask" while nobody looked at what was rejected, "done" after that, and "none" when there is nothing to look at. */
export function learnState(task) {
  if (!isOver(task) || !rejectionsOf(task).length) return "none";
  const { items, nothing } = learnedIn(task);
  return items.length || nothing ? "done" : "ask";
}
/** The same, as Studio keeps it. */
export function toKeep(project, task) {
  const { at, items, nothing } = learnedIn(task), of = { project, task: task.id, at, ...(task.type ? { type: task.type } : {}) };
  if (nothing) return [{ ...of, nothing: true, why: nothing }];
  // A millisecond between them keeps their order.
  const first = Date.parse(at) || Date.now();
  return items.map(({ agent, text, why }, place) => { const { name, face, color } = findAgent(task, agent); return { ...of, at: new Date(first + place).toISOString(), agent, name, face, color, text, why }; });
}

const command = (task) => `toscanini task learn --task ${task.id}`;
/** Said at the end of a task where something was stopped, until somebody looked at it. */
export function hint(task) {
  if (learnState(task) !== "ask") return "";
  const found = rejectionsOf(task), checks = found.some(({ agent }) => !agent), agents = found.some(({ agent, main }) => agent && !main), main = found.some(({ main }) => main);
  const what = [agents ? "agents rejected something" : main ? "the main agent rejected work it did itself" : "", checks ? "a check failed" : ""].filter(Boolean).join(" and ");
  return `\n\n${capital(what)} in this task. Before you show the result to the person, run: ${command(task)}`;
}

function mustBeOver(task) {
  if (!isOver(task)) throw new Error(`"${called(task)}" is not over yet. What was stopped in it can teach something when it ends.`);
}

/** The start of a long text. Of a check, also the end, which is where a command says what failed. */
function cut(text, check) {
  if (text.length <= CUT) return text;
  return check ? `${text.slice(0, 500).trimEnd()}… [cut] …${text.slice(500 - CUT).trimStart()}` : `${text.slice(0, CUT).trimEnd()}… [cut]`;
}
/** `elsewhere` is the working copy that has the record, when it is not this one. */
export function show(task, elsewhere = "") {
  mustBeOver(task);
  const all = rejectionsOf(task), { items, nothing } = learnedIn(task), name = (id) => findAgent(task, id).name;
  if (!all.length) return `No agent rejected anything and no check failed in "${called(task)}", so there is nothing to learn from it here.`;
  const parts = [];
  let size = 0;
  for (const { agent, main, step, after, text } of all) {
    const part = `## ${agent ? `${voice(task, { agent, main }, "The")} (${agent})` : "A check failed"}, in ${step}: ${after}\n\n${cut(text, !agent) || "It gave no reason."}`;
    if ((size += part.length) > ALL) break;
    parts.push(part);
  }
  const left = all.length - parts.length;
  const agents = task.flow.steps.flatMap((step) => step.agents.map((agent) => `- ${agent.id}: ${agent.name}, in ${step.name}`));
  return `# What was stopped in "${called(task)}"

${parts.join("\n\n")}${left ? `\n\n${left} more ${left === 1 ? "is" : "are"} not shown here. The record of the task has them all: ${join(elsewhere, RUNTIME, "tasks", task.id, "task.json")}` : ""}

# What to do now

Look for what can happen again, and suggest at most ${MOST} lessons, each with:
  ${command(task)} <agent> "<lesson>" --why "<what happened>"

- The lesson is for the agent that should have avoided the problem or seen it earlier, which is often not the one that rejected.
- Write a rule for future tasks, in one or two sentences, up to ${LONGEST} characters. No code, no command output, no names of people and no data.
- Suggest one only if the problem can happen again. If nothing repeats: ${command(task)} --nothing "<why>"
- Do not add the lesson anywhere else yourself. The person decides in Toscanini Studio, in History.
- Tell the person what you suggested, and that it waits for them there.

The agents of this flow:
${agents.join("\n")}${items.length ? `\n\nAlready suggested:\n${items.map((item) => `- ${name(item.agent)}: ${item.text}`).join("\n")}` : nothing ? `\n\nAlready recorded: nothing to learn, because ${nothing}` : ""}`;
}

const keep = (root, task, learned) => { task.learned = { at: new Date().toISOString(), ...learned }; save(root, task); };
const reason = (why) => { if (!isText(why)) throw new Error('Say what happened, with --why "<what happened>"'); return plain(why, 1000); };

export function suggest(root, task, given, words, why) {
  mustBeOver(task);
  const id = idFrom(given, task.slot), agent = agentsIn(task.flow).find((other) => other.id === id);
  if (!agent) throw new Error(`"${given}" is not an agent of this task. They are: ${agentsIn(task.flow).map((other) => other.id).join(", ")}`);
  if (!isText(words)) throw new Error(`Write the lesson: ${command(task)} ${id} "<lesson>" --why "<what happened>"`);
  if (words.trim().length > LONGEST) throw new Error(`The lesson has ${words.trim().length} characters, and ${LONGEST} is the most. Say it in one or two sentences.`);
  const text = oneLine(plain(words)), because = reason(why), { items } = learnedIn(task);
  if (text.match(TAKEN_OUT) && !words.match(TAKEN_OUT)) throw new Error(`This lesson has code, a secret or data of a person in it: "${text}". Say it in words.`);
  if (items.some((item) => item.agent === id && oneLine(item.text) === text)) return `This was already suggested for ${agent.name}. Nothing changed.`;
  if (items.length >= MOST) throw new Error(`This task already has ${MOST} suggestions, which is the most.`);
  keep(root, task, { items: [...items, { agent: id, text, why: because }] });
  return `Suggested for ${agent.name}: "${text}"\nTell the person. It changes nothing until they accept it in Toscanini Studio, in History, in this task.`;
}

export function nothing(root, task, why) {
  mustBeOver(task);
  if (!isText(why)) throw new Error('Say why nothing repeats: --nothing "<why>"');
  if (learnedIn(task).items.length) throw new Error("This task already has suggestions. The person decides about them in Toscanini Studio, in History.");
  keep(root, task, { items: [], nothing: plain(why, 1000) });
  return "Recorded: nothing to learn from this task.";
}
