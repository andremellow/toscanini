// What Claude Code and Codex tell Toscanini while they work, and where it says no.

import { readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { DOCUMENT, otherCopies, projectRoot, real, TEST, toward } from "./common.mjs";
import { freshen } from "./studio.mjs";
import { agentsIn } from "./join.mjs";
import { addTokens, calledIn, currentStep, findAgent, hear, inTurn, leftOut, openAway, openElsewhere, openTasks, pending, readSession, record, save as store, saveSession, say, sessionTask, standing, sweep, readTask } from "./task.mjs";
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

/** The name a path has on the disk, as Git gives the one of a working copy. */
const exact = (path) => real(path, realpathSync.native);
/** `places` are the folders that can judge an edit, and a file belongs to the deepest one it is in. */
function beforeEdit(root, input, tool, home, places) {
  const within = (place, file) => { const path = relative(exact(place), file); return path && !path.startsWith("..") && !isAbsolute(path) ? path : null; };
  const files = editedFiles(input).map((path) => exact(isAbsolute(path) ? path : resolve(input.cwd ?? root, path))).filter((file) => places.find((place) => within(place, file)) === root).map((file) => within(root, file));
  if (files.some((path) => path.startsWith(".toscanini/runtime/"))) return "Toscanini keeps the record of the task here. Use the 'toscanini task' commands.";
  const code = files.filter((path) => !DOCUMENT.test(path));
  if (!code.length) return null;
  const session = input.session_id, known = readSession(root, session), task = inTurn(root, () => sessionTask(root, session, root === home));
  if (!task || ["finished", "cancelled"].includes(task.status)) {
    if (known.skip) return null;
    return `This project follows a Toscanini flow, and there is no open task${task ? " (the last one is finished)" : ""} in this conversation, ${session}. ${openElsewhere(root, session)}Run: toscanini task start "<short title>" --type <type> --session ${session}. Only if the person said to work without the flow: toscanini task skip "<their reason>" --session ${session}.`;
  }
  // While the person decides about one agent, the others of the step go on as before. Any other question stops everybody.
  const waits = task.status === "waiting" && `The task is waiting for the person to decide. Ask them, then record their words with 'toscanini task answer --session ${session}'.`, working = pending(task).filter((id) => id !== task.question?.leave);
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

/** Whether a turn may end with this task as it is. An agent that works in the background wakes the conversation when it ends. */
const rests = (task) => task.status === "waiting" || Boolean(task.asking) || Object.values(task.running).some((item) => Date.now() - item.at < 60 * 60_000);

/** `home` is where the conversation was opened. A command for a task in another working copy says in which one. With an `id`, only that task counts. */
async function handle(root, input, tool, { home = root, places = [root], id: only } = {}) {
  const session = input.session_id, event = input.hook_event_name;
  const aimed = (text) => (root === home ? text : text.replaceAll(new RegExp(`--session ${String(session).replace(/[^\w-]/g, "\\$&")}(?! --target)`, "g"), (flag) => `${flag} ${toward(root)}`));
  if (event === "PreToolUse") {
    let reason;
    // Without a decision the edit would go through.
    try { reason = beforeEdit(root, input, tool, home, places); } catch (error) {
      reason = `Toscanini cannot tell which task this conversation, ${session}, works on, so it does not allow the edit. ${error.message} Only if the person said to work without the flow: toscanini task skip "<their reason>" --session ${session}.`;
    }
    return reason && { hookSpecificOutput: { hookEventName: event, permissionDecision: "deny", permissionDecisionReason: aimed(reason) } };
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
      return `This project follows a Toscanini flow, in .toscanini/flow.md. The Toscanini session of this conversation is ${session}: add --session ${session} to every 'toscanini task' command.${task && ["open", "waiting"].includes(task.status) ? ` The task "${task.title}" is open. Run 'toscanini task next --session ${session}' to continue it.` : ""}${openAway(root, session).map(({ copy, task: other }) => ` The task "${other.title}" is open in another working copy of this project, ${copy}. Run 'toscanini task next --session ${session} ${toward(copy)}' to continue it.`).join("")}${note ? ` ${note.trim()}` : ""}`;
    });
    return { hookSpecificOutput: { hookEventName: event, additionalContext: text } };
  }
  const task = inTurn(root, () => sessionTask(root, session));
  if (!task || !["open", "waiting"].includes(task.status) || (only && task.id !== only)) return null;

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
    if (rests(task) || task.stops >= 3) return null;
    inTurn(root, () => { const fresh = readTask(root, task.id); fresh.stops += 1; store(root, fresh); });
    return { decision: "block", reason: aimed(`The task "${task.title}" is not finished. Run 'toscanini task next --session ${session}' and do what it says. If you need the person to answer something first, run 'toscanini task ask "<the question>" --session ${session}', then ask them and end your turn.`) };
  }
  return null;
}

/** The tasks named by their briefs in the last order of an agent that names any. Undefined when nothing tells it. What a tool gave back is no order: it
    can name any task. */
function orderedFor(input) {
  const path = input.agent_transcript_path ?? join(String(input.transcript_path ?? "").replace(/\.jsonl$/, ""), "subagents", `agent-${input.agent_id}.jsonl`);
  let lines = [];
  try { if (statSync(path).size <= 100_000_000) lines = readFileSync(path, "utf8").split("\n"); } catch { /* not every coding agent keeps one where it can be read */ }
  for (const line of lines.reverse()) {
    if (!line.includes("/briefs/")) continue;
    let message;
    try { ({ message } = JSON.parse(line)); } catch { continue; }
    if (message?.role !== "user") continue;
    const said = [message.content].flat().map((part) => (typeof part === "string" ? part : part?.type === "text" ? part.text : "")).join("\n");
    const named = [...said.matchAll(/\.toscanini\/runtime\/tasks\/([\w-]+)\/briefs\//g)].map(([, id]) => id);
    if (named.length) return named;
  }
  return undefined;
}

/** The one place that says which task an agent works for: the one of its brief, or else the one it started for, or else the only one this conversation
    has open. Null when nobody can tell, or when that task is not open in this conversation anymore: then no task gets its verdict. */
function taskOfAgent(root, input, all) {
  const open = all.filter(({ task }) => task), key = input.agent_id ?? input.agent_type;
  const ids = orderedFor(input) ?? (input.hook_event_name === "SubagentStart" ? undefined : all[0].known.agents?.[key]);
  if (!ids) { const could = all.filter(({ task, broken }) => task || broken); return could.length > 1 ? null : could[0] ?? { copy: root }; }
  const its = open.filter(({ task }) => ids.includes(task.id));
  if (its.length) return its.length === 1 ? its[0] : null;
  // Only the folder of the conversation can have a task for it that says no session.
  let free;
  try { free = openTasks(root).find((task) => !task.session && ids.includes(task.id)); } catch { /* where the tasks cannot be listed, none is free */ }
  return free ? { copy: root, task: free } : null;
}
/** Keeps which task an agent started for. Its end can come when that one is over and another is open, and a record of a task forgets who ran. */
function startedFor(root, session, key, ids) {
  inTurn(root, () => {
    const { known, broken } = standing(root, session), { [key]: before, ...agents } = known.agents ?? {};
    if (broken || (!ids && !before)) return;
    saveSession(root, session, { ...known, agents: Object.fromEntries([...Object.entries(agents), ...(ids ? [[key, ids]] : [])].slice(-200)) });
  });
}

/** A conversation stays in the folder where it was opened, and its task can be in another working copy of the same project. So each event goes to the
    copy it is about, and there it is as in any project. */
async function inPlace(root, input, tool) {
  const session = input.session_id, event = input.hook_event_name;
  if (event === "SessionStart") return handle(root, input, tool);
  const all = [root, ...otherCopies(root)].map((copy) => standing(copy, session)), open = all.filter(({ task }) => task);
  if (event === "PreToolUse") {
    const places = all.filter(({ copy, known, broken }) => copy === root || known.task || known.skip || broken).map(({ copy }) => copy).sort((a, b) => b.length - a.length);
    for (const copy of places) { const refusal = await handle(copy, input, tool, { home: root, places }); if (refusal) return refusal; }
    return null;
  }
  if (["SubagentStart", "SubagentStop"].includes(event) || input.tool_name === "SubagentHandback") {
    const its = taskOfAgent(root, input, all), key = input.agent_id ?? input.agent_type, starts = event === "SubagentStart";
    const quietly = (work) => { try { work(); } catch { /* the others go on */ } };
    // When nobody can tell whose an agent is, each open task only knows that somebody works, until that one ends.
    for (const { copy, task } of open) if (task !== its?.task && ((starts && !its) || (event === "SubagentStop" && task.running[key]))) quietly(() => inTurn(copy, () => { const fresh = readTask(copy, task.id); if (starts) fresh.running[key] = { agent: null, at: Date.now() }; else delete fresh.running[key]; store(copy, fresh); }));
    const answer = its ? await handle(its.copy, input, tool, { home: root, id: its.task?.id }) : null;
    // One that started before there was a task can still be for the next.
    if (starts) quietly(() => { const id = its && (its.task ?? standing(root, session).task)?.id; startedFor(root, session, key, id ? [id] : its ? undefined : []); });
    return answer;
  }
  let places = open.length ? open.map(({ copy }) => copy) : [root];
  if (event === "Stop" && open.length > 1) {
    // One task says if the turn may end, so nobody is sent back more often with several: the one of this folder, or else the newest. Of those in
    // other folders, a question to the person is enough to end it, and so is an agent that still works.
    if (open[0].copy !== root && open.some(({ task }) => rests(task))) return null;
    places = [open[0].copy === root ? root : open.reduce((last, one) => (one.task.started > last.task.started ? one : last)).copy];
  }
  let failed;
  for (const copy of places) try { const answer = await handle(copy, input, tool, { home: root }); if (answer) return answer; } catch (error) { failed ??= error; }
  if (failed) throw failed;
  return null;
}

export async function hookCommand(tool) {
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  let input;
  try { input = JSON.parse(text); } catch { return; }
  const root = projectRoot(process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd()) ?? projectRoot(input.cwd || ".");
  if (!root || !input.session_id) return;
  const result = await inPlace(root, input, tool);
  if (result) console.log(JSON.stringify(result));
}
