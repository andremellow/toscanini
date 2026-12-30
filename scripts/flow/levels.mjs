// How serious a problem is, and what that means in a flow that says which levels send a task back (`blocks`).
//
// The agent gives each problem a level and ends with the most serious one, in a line of its own: "WORST: P2". Toscanini decides with it,
// not the agent. In a flow without `blocks` nothing here says or changes anything.

import { agentsIn } from "./join.mjs";

const NAMES = { P1: "P1", P2: "P1 and P2", P3: "P1, P2 and P3" };
const MEANING = ["P1: it breaks what was asked, loses data or opens a security hole.", "P2: a real error, in a real case.", "P3: style, wording, or something rare or cosmetic."];
/** The levels that send a task back in this flow, in words. */
export const sentBack = ({ blocks }) => NAMES[blocks];

/** Whether the level counts for this agent: one that checks, and whose rejection leads to an earlier step. One that changes code rejects because
    it could not finish, and a rejection that asks or only warns does so at any level. */
export function levelled(flow, agent) {
  if (!flow.blocks || agent.edits) return false;
  const to = flow.steps.findIndex(({ id }) => `step:${id}` === agent.onReject);
  return to >= 0 && to < flow.steps.findIndex((step) => step.agents.some(({ id }) => id === agent.id));
}

/** Only the last line counts, and only with exactly one level: the form copied whole says nothing. */
const worstIn = (text) => [...String(text ?? "").matchAll(/^[\s*_`>#-]*WORST:(.*)$/gim)].at(-1)?.[1].match(/^[\s*_`]*(P[123]|NONE)[\s*_`.]*$/i)?.[1].toUpperCase();

/** What the level of a verdict changes: `below` does not send the task back, and `asks` is a question for the person. Without a level that can
    be read, a rejection goes back. */
export function levelOf(flow, agent, verdict, text) {
  const worst = levelled(flow, agent) ? worstIn(text) : undefined;
  if (!worst) return {};
  return { worst, ...(verdict !== "reject" ? {} : worst === "NONE" ? { asks: true } : worst > flow.blocks ? { below: true } : {}) };
}

/** The line an agent still owes when it ends, with what it needs to answer when its file was read before the flow had levels. */
export const owedLevel = (flow, agent, text) => (levelled(flow, agent) && !worstIn(text) ? [`WORST: P1, P2, P3 or NONE\n\nOnly one of them: the level of the most serious problem that is still open.\n${MEANING.join("\n")}\nNONE: no problem is open, or you reject to ask the person something.`] : []);

/** The part of the text of an agent about levels. */
export function levelText(flow, agent) {
  if (!levelled(flow, agent)) return "";
  const lower = { P1: "P2 and P3", P2: "P3" }[flow.blocks];
  return `## The level of each problem\n\nGive every problem that is still open its level, like \`P2: app.js:12, what is wrong\`. When a problem is solved, say so plainly.\n\n${MEANING.map((line) => `- ${line}`).join("\n")}\n\nIn this flow ${sentBack(flow)} send${flow.blocks === "P1" ? "s" : ""} the task back.${lower ? ` List ${lower} too: ${flow.blocks === "P1" ? "they do" : "it does"} not hold the task, and the person reads ${flow.blocks === "P1" ? "them" : "it"} in the report.` : ""}\n\nJust before the verdict, write the level of the most serious one, in exactly one of these forms:\n\nWORST: P1\nWORST: P2\nWORST: P3\nWORST: NONE\n\nA question for the person has no level. Write it, and end with WORST: NONE and VERDICT: REJECT, also when there are problems beside it: the task stops and asks.`;
}

/** For who fixes what these agents found, or reads it before the code: which levels, and that the others stay as they are. */
export const fixLevels = (flow, agents) => (["P1", "P2"].includes(flow.blocks) && agents.some((agent) => levelled(flow, agent)) ? `## Which problems to fix\n\nFix ${sentBack(flow)}, and what has no level. Leave the less serious ones as they are, also when they look easy: they are for the report. Fix one only if the person decided it. What a check of Toscanini found is always fixed.` : "");

const LONGEST = 4000;
/** The lines at the end that Toscanini reads. Words after the level or the verdict are the agent's own, and stay. */
const READ = /^[ \t*_`>#-]*(?:WORST:[ \t*_`]*(?:P[123]|NONE)|VERDICT:[ \t*_`]*(?:APPROVE|REJECT))[ \t\r*_`.]*$/gim;
/** What an agent left open: its level and its last message as it wrote it, inside a list so that its headings stay there. Only the report cuts it. */
function told(agent, { verdict, text, worst, accepted, main, unseen }, longest = Infinity) {
  const words = text.replace(READ, "").trim(), how = accepted ? ", accepted by the person" : verdict === "reject" && agent.onReject === "warn" ? ", as a warning" : unseen ? ", who did not look again, so it may be solved" : "";
  const shown = words.length > longest ? `${words.slice(0, longest).trimEnd()}…\n\nThis message is longer. History, in Studio, has more of it.` : words;
  return `- ${worst && worst !== "NONE" ? worst : "No level"}, from ${main ? `the main agent, who did the work of ${agent.name}` : agent.name}${how}:\n\n${shown.replace(/^(?=.)/gm, "  ")}`.trimEnd();
}
/** What stays open at the end, by the last word of each agent: a message with a level that did not hold the task, a warning, and what the person
    accepted. Any other rejection sent the task back, and its agent normally looks again. In a finished task it is still the last word only when
    the agent did not, whatever the reason, so nobody said if it is solved. */
export function leftIn(task) {
  const { flow, history, status } = task;
  if (!flow.blocks) return [];
  const last = new Map(history.flatMap((entry) => entry.results.map((result) => [result.agent, result])));
  return agentsIn(flow).filter(({ id }) => last.has(id)).flatMap((agent) => {
    const result = last.get(agent.id), warned = result.verdict === "reject" && agent.onReject === "warn";
    const open = result.accepted || warned || leftOpen(result), unseen = !open && result.verdict === "reject" && status === "finished";
    return open || unseen ? [told(agent, { ...result, unseen }, LONGEST)] : [];
  });
}
/** Open, by its own level, and not sent back to be fixed. */
const leftOpen = ({ verdict, worst, below }) => Boolean(worst) && worst !== "NONE" && (verdict === "approve" || Boolean(below));
/** For an agent that looks again: what it left open itself, which nobody was asked to fix, and that only its last message counts. */
export function leftBefore(flow, agent, result) {
  if (!result || !levelled(flow, agent)) return "";
  return `${leftOpen(result) ? `### What you left open\n\n${told(agent, result)}\n\n` : ""}The report keeps only your last message. Look at the problems you left for it, and say each one that is still open again, with its level.`;
}
