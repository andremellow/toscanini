// Turns a flow into the text each coding agent reads.

import { following, REST, skillKey } from "../studio/changes.mjs";
import { subjectOf, technologiesOf } from "./join.mjs";
import { calledAs } from "./common.mjs";
import { levelled, levelText, sentBack } from "./levels.mjs";

export const START = "<!-- toscanini:flow:start -->";
export const END = "<!-- toscanini:flow:end -->";
export const line = (value) => String(value).replace(/\s+/g, " ").trim();
const names = (items) => items.map((item) => `\`${item}\``).join(", ");

function skillLines(agent, technologies, skills) {
  // Only the ones that count in this project, and only the ones that could be copied into it.
  const at = ({ skill }) => skills[skillKey(skill)]?.dir, list = following(agent, technologies).filter(at);
  const specific = list.some((item) => item.for && item.for !== REST);
  const when = (item) => (!item.for || (item.for === REST && !specific) ? "" : item.for === REST ? "For everything else: " : `For ${item.for}: `);
  return [...new Set(list.map((item) => `- ${when(item)}\`${at(item)}/SKILL.md\``))];
}

/** What the flow says for one side of a step: first for everybody in it, then for this agent. */
const sideText = (step, agent, side) => [step[side]?.text, agent[side]?.text].filter((text) => text?.trim()).map((text) => text.trim()).join("\n\n");
const runsIn = (around) => [around?.tests ? "the project's tests" : "", around?.check ? `\`${line(around.check)}\`` : ""].filter(Boolean);

export function agentText(flow, step, agent, { areas, skills }) {
  const rules = (level) => agent.rules.filter((rule) => rule.level === level && rule.text.trim()).map((rule) => `- ${line(rule.text)}`);
  const read = skillLines(agent, technologiesOf(areas), skills), reject = rules("block"), mention = rules("warn");
  const first = sideText(step, agent, "before"), last = sideText(step, agent, "after"), checks = [...new Set([...runsIn(agent.after), ...runsIn(step.after)])];
  return [
    `You are ${line(agent.name)}, in the ${line(step.name)} step of the "${line(flow.name)}" flow.${agent.about ? ` ${line(agent.about)}` : ""}`,
    `## Before you start\n\nRead the brief named in your assignment. It has the task, what was decided and what must be fixed.${read.length ? `\n\nThen read your ${agent.more?.length ? "skills completely and follow all of them" : "skill completely and follow it"}:\n\n${read.join("\n")}` : ""}`,
    first ? `## First, before your work\n\n${first}` : "",
    agent.instructions.trim() ? `## What you do\n\n${agent.instructions.trim()}` : "",
    reject.length ? `## Rules that block\n\nReject when one of these happens or is not respected:\n\n${reject.join("\n")}` : "",
    mention.length ? `## Mention, but do not reject only for this\n\n${mention.join("\n")}` : "",
    `## Limits\n\n${agent.edits ? (inTurn(step.agents) ? "Another agent may change product code in this step too, before or after you. Keep its work." : "You are the only one who changes product code in this step.") : "Do not change product code. You may write documents and automated tests when your work asks for them."}\nDo not start other agents of the flow and do not run \`toscanini task\` commands.`,
    last ? `## Last, before you finish\n\n${last}` : "",
    checks.length ? `## What Toscanini checks after you\n\nWhen this step is done, Toscanini itself runs ${checks.join(" and ")}. If it fails${agent.edits ? ", the task comes back to you with what it said. Only solve what belongs to this task" : ", the task goes back"}.` : "",
    `## How to finish\n\nEnd with one message: what you did or found, with the file and line of every problem, and the evidence. Its last line must be exactly one of:\n\nVERDICT: APPROVE\nVERDICT: REJECT\n\n${agent.edits ? "APPROVE means the work is complete and checked. REJECT means you could not finish it; say why." : "REJECT when a rule that blocks asks for it, or when you need a decision from the person; write the question."}`,
    levelText(flow, agent),
  ].filter(Boolean).join("\n\n") + "\n";
}

const about = (step, agent) => line(`${agent.name}, from the ${step.name} step of the Toscanini flow. ${agent.about} Use only when \`toscanini task next\` names it.`);

export const claudeAgent = (step, agent, text, slot) => `---\nname: ${calledAs(slot, agent.id)}\ndescription: ${JSON.stringify(about(step, agent))}\n---\n\n${text}`;
// A JSON string is also a valid TOML basic string, except for the one control character JSON leaves alone.
const toml = (value) => JSON.stringify(value).replaceAll("\u007f", "\\u007f");
/** Codex asks for a task name without hyphens, so the agent has the same one and there is only one name to use. */
export const codexName = (id, slot) => calledAs(slot, id).replaceAll("-", "_");
export const codexAgent = (step, agent, text, slot) => `name = ${toml(codexName(agent.id, slot))}\ndescription = ${toml(about(step, agent))}\ndeveloper_instructions = ${toml(text)}\n`;

function joins(flow, agent) {
  const skips = (agent.when.skips ?? []).map((id) => flow.types.find((type) => type.id === id)?.name ?? id);
  const parts = [
    skips.length ? `not for ${skips.join(", ")}` : "",
    agent.when.technologies ? `only for ${agent.when.technologies.join(" or ")}` : "",
    subjectOf(agent) ? `only when ${subjectOf(agent).says}, which is answered in each task and checked after the code` : agent.when.globs ? `only when a file like ${names(agent.when.globs)} changes` : "",
  ].filter(Boolean);
  return parts.length ? parts.join("; ") : "always";
}
function rejects(flow, agent) {
  if (agent.onReject === "warn") return "the task goes on and the finding is shown at the end";
  const step = flow.steps.find((item) => `step:${item.id}` === agent.onReject);
  return step ? `the task goes back to ${line(step.name)}${levelled(flow, agent) ? ` for ${sentBack(flow)}${flow.blocks === "P3" ? "" : ", and what is less serious stays in the report"}` : ""}` : "stop and ask the person";
}

/** Two agents that change code never work at the same time, or one would write over the other. Studio says the same. */
export const inTurn = (agents) => agents.filter((agent) => agent.edits).length > 1;

/** `slot` is of a flow that only some types of work use, and those are its `types`. */
export function flowText(flow, { types, slot }) {
  const steps = flow.steps.map((step, at) => [
    `## ${at + 1}. ${line(step.name)}`,
    step.agents.length ? (step.mode === "pick-one" ? "Only one of these agents runs: the first that fits, the most specific first. A task that touches folders with different technologies gets one for each folder, and those that change code run one after the other." : step.agents.length > 1 ? `These agents run ${inTurn(step.agents) ? "one after the other" : "at the same time"}.` : "") : step.approval ? "" : "Nobody works here yet, so this step is passed over.",
    ...step.agents.map((agent) => `- **${line(agent.name)}** (\`${calledAs(slot, agent.id)}\`${agent.edits ? ", changes code" : ""})${agent.about ? `: ${line(agent.about)}` : ""}\n  - Joins: ${joins(flow, agent)}.${["before", "after"].map((side) => { const runs = runsIn(agent[side]); return runs.length ? `\n  - ${side === "before" ? "Before" : "After"} it, Toscanini runs ${runs.join(" and ")}.` : ""; }).join("")}\n  - If it rejects: ${rejects(flow, agent)}.`),
    ...["before", "after"].map((side) => { const runs = runsIn(step[side]), text = step[side]?.text; return text || runs.length ? `${side === "before" ? "Before" : "After"} this step: ${[text ? "every agent in it reads an instruction" : "", runs.length ? `Toscanini runs ${runs.join(" and ")}` : ""].filter(Boolean).join(", and ")}.` : ""; }),
    step.approval ? "Then the task stops until the person approves." : "",
  ].filter(Boolean).join("\n\n").replace(/\n\n- /g, "\n- ").replace(/\n- /, "\n\n- "));
  return `# ${line(flow.name)}\n\n${flow.about ? `${line(flow.about)}\n\n` : ""}<!-- Written by Toscanini from ${slot ? "types.json" : "flow.json"}. Change the flow in Toscanini Studio, not here. -->\n\nTypes of work: ${types.map((type) => `${line(type.name)} (\`${type.id}\`)`).join(", ")}.\n\nOnly the person leaves an agent out, or lets the main agent do its work.\n\n${flow.rounds === undefined ? "" : `${flow.rounds ? `A task goes back by itself up to ${flow.rounds} time${flow.rounds > 1 ? "s" : ""} in all. After that it stops and asks the person.` : "A task never goes back by itself: it stops and asks the person first."}\n\n`}${steps.join("\n\n")}\n`;
}

const listed = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
/** `others` has the flows that only some types of work use, each with these types and the file with its steps. */
export function policy(flow, { types, others = [] }) {
  const more = others.map((other) => ` Another flow is used for ${listed(other.types.map((type) => line(type.name)))}: "${line(other.flow.name)}", in \`${other.file}\`.`).join("");
  return `${START}
## Toscanini

This project follows the "${line(flow.name)}" flow. The steps are in \`.toscanini/flow.md\`.${more && `${more} Toscanini chooses it by the type.`}

For every request that changes code, in any size:

1. Before changing anything, run \`toscanini task start "<short title>" --type <type>\`. Types: ${types.map((type) => `\`${type.id}\` (${line(type.name)})`).join(", ")}.
2. Do what it prints, then run \`toscanini task next\`. Repeat until it says the task is finished.
3. When it names agents, start each one as a subagent exactly as it says and give it the brief it shows. The person asked for this delegation by choosing this flow. Never do an agent's work or give its verdict yourself. When one cannot run, or it ran where Toscanini's hooks see this conversation and they did not see it, run \`toscanini task without <agent> "<why>"\`, and the person decides.
4. When it says to ask the person, ask, and record their words with \`toscanini task answer\`.
5. When the work of a task goes to a pull request, run \`toscanini task link <its address>\`. If it gives an error, tell the person and go on.

Only when the person says to work without the flow, run \`toscanini task skip "<their reason>"\`. Never decide that yourself. Questions and reading need no task.

When the person asks for a skill for an agent, run \`toscanini skills search "<words in English>"\` and suggest one, with a reason. Never add it yourself: the person does, in Studio. This needs no task. Without the command, read https://toscanini.dev/skills.txt.

If the \`toscanini\` command is missing, try \`~/.toscanini/bin/toscanini\`. If that is missing too, tell the person, then follow \`.toscanini/flow.md\` by hand in the same order.
${END}`;
}
