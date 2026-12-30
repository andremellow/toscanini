// What Claude Code and Codex tell Toscanini while they work, and where it says no.

import { readFileSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { DOCUMENT, projectRoot, real, TEST } from "./common.mjs";
import { freshen } from "./studio.mjs";
import { agentsIn } from "./join.mjs";
import { addTokens, calledIn, currentStep, findAgent, hear, inTurn, leftOut, openElsewhere, pending, readSession, record, save as store, saveSession, say, sessionTask, sweep, readTask } from "./task.mjs";
import { owedLevel } from "./levels.mjs";
import { decided, owed } from "./subjects.mjs";
import { personWords } from "./words.mjs";

function editedFiles(input) {
  const given = input.tool_input ?? {};
  const patch = [given.command, given.input, given.patch].flat().filter((value) => typeof value === "string").join("\n");
  const named = [given.file_path, given.notebook_path, given.path].filter((value) => typeof value === "string");
  return [...named, ...[...patch.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm)].map((match) => match[1].trim())];
}

const verdictIn = (text) => [...String(text ?? "").matchAll(/^[\s*_`>#-]*VERDICT:\s*\**\s*(APPROVE|REJECT)/gim)].at(-1)?.[1].toLowerCase();
/** Which agent of the task a subagent is, by its whole name: an agent of another flow of the project can have the same id. */
const flowAgent = (task, type) => { const name = String(type ?? "").replaceAll("_", "-"); return agentsIn(task.flow).find(({ id }) => calledIn(task, id) === name)?.id ?? null; };

/** What an agent used, from its own transcript in Claude Code: what it read for the first time and what it wrote. What came again from
    the cache is most of the volume and little of the cost, so it is not counted. Nothing is known when there is no transcript, as in Codex. */
function tokensIn(path, since) {
  try {
    if (!path || statSync(path).size > 100_000_000) return 0;
    const used = new Map();
    // One message takes several lines, each with the use of the whole message. What an agent did before this task is not of this task.
    for (const line of readFileSync(path, "utf8").split("\n")) try { const { message, timestamp } = JSON.parse(line); if (message?.usage && message.id && !(Date.parse(timestamp) < since)) used.set(message.id, message.usage); } catch { /* the last line can still be on its way */ }
    const total = [...used.values()].reduce((sum, usage) => sum + (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.output_tokens ?? 0), 0);
    return Number.isSafeInteger(total) ? total : 0;
  } catch { return 0; }
}

function beforeEdit(root, input, tool) {
  const files = editedFiles(input).map((path) => relative(root, real(isAbsolute(path) ? path : resolve(input.cwd ?? root, path)))).filter((path) => path && !path.startsWith("..") && !isAbsolute(path));
  if (files.some((path) => path.startsWith(".toscanini/runtime/"))) return "Toscanini keeps the record of the task here. Use the 'toscanini task' commands.";
  const code = files.filter((path) => !DOCUMENT.test(path));
  if (!code.length) return null;
  const session = input.session_id, known = readSession(root, session), task = inTurn(root, () => sessionTask(root, session));
  if (!task || ["finished", "cancelled"].includes(task.status)) {
    if (known.skip) return null;
    return `This project follows a Toscanini flow, and there is no open task${task ? " (the last one is finished)" : ""} in this conversation, ${session}. ${openElsewhere(root, session)}Run: toscanini task start "<short title>" --type <type> --session ${session}. Only if the person said to work without the flow: toscanini task skip "<their reason>" --session ${session}.`;
  }
  // While the person decides about one agent, the others of the step go on as before. Any other question stops everybody.
  const waits = task.status === "waiting" && "The task is waiting for the person to decide. Ask them, then record their words with 'toscanini task answer'.", working = pending(task).filter((id) => id !== task.question?.leave);
  if (waits && !(task.question.leave && working.length)) return waits;
  if (task.needs === "checks") return `Toscanini is running a check with the files as they are, so nobody changes them now. Run 'toscanini task next --session ${session}', which waits for its end.`;
  const step = currentStep(task), agent = flowAgent(task, input.agent_type), editors = step.agents.filter((item) => item.edits && working.includes(item.id));
  // Codex does not say which subagent makes an edit, so there the step is checked and the agent is not.
  const unknown = tool === "codex" && !input.agent_type;
  // The person let the main agent write the code of these. Only an edit made in a subagent has its id: the main agent can have a type too,
  // in a conversation started with `claude --agent`.
  const byMain = editors.filter((item) => leftOut(task, item.id)).map(({ id }) => id);
  if (editors.length && (unknown || editors.some((item) => item.id === agent) || (byMain.length && !input.agent_id))) return null;
  if ((unknown || working.includes(agent)) && code.every((path) => TEST.test(path))) return null;
  if (waits) return waits;
  if (editors.length) return `In the ${step.name} step only ${editors.map((item) => calledIn(task, item.id)).join(" or ")} changes code${byMain.length ? `, or the main agent itself, ${decided(task, byMain, "it says")}.` : ". Start it as a subagent."}`;
  return `The task is in the ${step.name} step, where nobody changes product code. Run 'toscanini task next --session ${session}' to see what comes now.`;
}

function answersIn(response) {
  const answers = response?.answers;
  if (!answers || typeof answers !== "object") return "";
  return Object.entries(answers).map(([question, answer]) => `${question} ${[answer].flat().join(", ")}`).join("\n");
}

async function handle(root, input, tool) {
  const session = input.session_id, event = input.hook_event_name;
  if (event === "PreToolUse") {
    let reason;
    // Without a decision the edit would go through.
    try { reason = beforeEdit(root, input, tool); } catch (error) {
      reason = `Toscanini cannot tell which task this conversation, ${session}, works on, so it does not allow the edit. ${error.message} Only if the person said to work without the flow: toscanini task skip "<their reason>" --session ${session}.`;
    }
    return reason && { hookSpecificOutput: { hookEventName: event, permissionDecision: "deny", permissionDecisionReason: reason } };
  }
  if (event === "SessionStart") {
    sweep(root);
    const before = readSession(root, session), busy = before.task && ["open", "waiting"].includes(readTask(root, before.task)?.status);
    const note = busy ? "" : await freshen(root);
    const text = inTurn(root, () => {
      const was = readSession(root, session);
      // A compaction is not a start: the agents of a conversation older than the flow are still not loaded.
      saveSession(root, session, { ...was, tool, seen: new Date().toISOString(), unstarted: input.source === "compact" ? !was.seen || was.unstarted : undefined });
      const known = readSession(root, session), task = known.task && readTask(root, known.task);
      return `This project follows a Toscanini flow, in .toscanini/flow.md. The Toscanini session of this conversation is ${session}: add --session ${session} to every 'toscanini task' command.${task && ["open", "waiting"].includes(task.status) ? ` The task "${task.title}" is open. Run 'toscanini task next --session ${session}' to continue it.` : ""}${note ? ` ${note.trim()}` : ""}`;
    });
    return { hookSpecificOutput: { hookEventName: event, additionalContext: text } };
  }
  const task = inTurn(root, () => sessionTask(root, session));
  if (!task || !["open", "waiting"].includes(task.status)) return null;

  // A reply in the conversation, or a choice in a question Claude Code shows. What a tool or another Claude wrote is not the person.
  const said = event === "UserPromptSubmit" ? personWords(String(input.prompt ?? "")) : event === "PostToolUse" && input.tool_name === "AskUserQuestion" ? [answersIn(input.tool_response)] : null;
  if (said) {
    if (said.some((words) => words.trim())) inTurn(root, () => hear(root, readTask(root, task.id), said));
    return null;
  }
  const key = input.agent_id ?? input.agent_type;
  if (event === "SubagentStart") {
    inTurn(root, () => { const fresh = readTask(root, task.id); fresh.running[key] = { agent: flowAgent(fresh, input.agent_type), at: Date.now() }; delete fresh.handed?.[key]; store(root, fresh); });
    return null;
  }
  // In Claude Code's auto mode a subagent hands its report back with a tool, and the message of its stop can be empty or another one.
  // Only a call made inside the subagent has its id, so the main agent cannot give a verdict this way.
  const handing = event === "PostToolUse" && input.tool_name === "SubagentHandback" && Boolean(input.agent_id);
  if (handing || event === "SubagentStop") {
    const id = flowAgent(task, input.agent_type), text = String((handing ? input.tool_input?.message : input.last_assistant_message) ?? ""), verdict = verdictIn(text), tokens = handing ? 0 : tokensIn(input.agent_transcript_path, Date.parse(task.started));
    return inTurn(root, () => {
      const fresh = readTask(root, task.id), before = fresh.handed?.[key], known = id && findAgent(fresh, id);
      // The verdict of this ending is already here. The next stop of the same agent is another ending.
      const over = !handing && before === "verdict";
      const answers = known && verdict ? owed(fresh, id, text) : [], lines = known && verdict ? [...answers, ...owedLevel(fresh.flow, known, text)] : [];
      if (known && pending(fresh).includes(id) && (!verdict || lines.length) && !over && !(handing ? before === "asked" : input.stop_hook_active)) {
        if (handing) { fresh.handed = { ...fresh.handed, [key]: "asked" }; store(root, fresh); }
        if (lines.length) return { decision: "block", reason: `Your ${answers.length ? "brief" : "flow"} also asks for this, just before the verdict:\n\n${lines.join("\n")}\n\nEnd again with your whole message, with the ${lines.length > 1 ? "lines" : "line"} and the verdict.` };
        return { decision: "block", reason: "End with your findings and evidence, and make the last line exactly VERDICT: APPROVE or VERDICT: REJECT." };
      }
      delete fresh.running[key];
      if (!handing) delete fresh.handed?.[key];
      const kept = known && verdict && !over && record(root, fresh, id, { verdict, text, witnessed: true, run: input.agent_id });
      if (kept && handing) fresh.handed = { ...fresh.handed, [key]: "verdict" };
      if (known && (kept || over)) addTokens(fresh, id, key, tokens);
      store(root, fresh);
      return null;
    });
  }
  if (event === "Stop") {
    if (task.status === "waiting" || task.asking) return null;
    // An agent that works in the background wakes the conversation when it ends.
    if (Object.values(task.running).some((item) => Date.now() - item.at < 60 * 60_000)) return null;
    if (task.stops >= 3) return null;
    inTurn(root, () => { const fresh = readTask(root, task.id); fresh.stops += 1; store(root, fresh); });
    return { decision: "block", reason: `The task "${task.title}" is not finished. Run 'toscanini task next --session ${session}' and do what it says. If you need the person to answer something first, run 'toscanini task ask "<the question>" --session ${session}', then ask them and end your turn.` };
  }
  return null;
}

export async function hookCommand(tool) {
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  let input;
  try { input = JSON.parse(text); } catch { return; }
  const root = projectRoot(process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd()) ?? projectRoot(input.cwd || ".");
  if (!root || !input.session_id) return;
  const result = await handle(root, input, tool);
  if (result) console.log(JSON.stringify(result));
}
