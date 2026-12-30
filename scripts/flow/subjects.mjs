// What a task changes that no file name tells, such as a screen written in PHP. Somebody answers it before the code, with a reason, and
// a "no" is checked by a reviewer who reads the code.
//
//   task.subjects   { screens: { says: "yes" | "no" | "unsure", why, by, agent, step, at, check?: { says, why, by, agent, step, at } } }
//   task.calls      [{ agents: [ids], why, by, agent }]   who was called by name, though nothing else brings them
//
// A task of an earlier version has neither, and there the file names go on deciding.

import { idFrom } from "./common.mjs";
import { agentsIn, asIs, clean, fitsType, saidNo, subjectOf, SUBJECTS } from "./join.mjs";

const MAIN = "the coding agent";
const capital = (text) => `${text[0].toUpperCase()}${text.slice(1)}`;
const whole = (text) => clean(text).replace(/(?<![.!?…])$/, ".");
const label = ({ id }) => id.toUpperCase();
/** What somebody wrote, as it is saved: `clean` makes it one line where it is read. */
export const asWritten = (text) => String(text ?? "").trim().slice(0, 4000);
const buildAt = (flow) => { const at = flow.steps.findIndex((step) => step.agents.some((agent) => agent.edits)); return at < 0 ? 0 : at; };
/** The person left these out of the whole task (task.mjs), so they wait for no answer, and nobody asks about them or offers them. One that writes
    code still counts: the main agent does its work. */
export const gone = (task, { id }) => Boolean(task.left?.some(({ agent, edits }) => agent === id && !edits));
/** Whether the person really said that the task goes on without this agent is only known when a hook heard them. */
export const heardYes = (task, id) => Boolean(task.answers.findLast(({ without, go }) => without === id && go === "on")?.heard);
export const decided = (task, ids, who = "the main agent says") => ([ids].flat().every((id) => heardYes(task, id)) ? "as the person decided" : `as ${who} that the person decided`);
const conditional = ({ when }) => Boolean(when.technologies || when.globs);

/** The subjects that some agent waits for, from a step on. */
export const waitedFor = (task, at = 0) => SUBJECTS.filter((subject) => waiting(task, subject, at).length);
const unanswered = (task, at) => (task.subjects ? waitedFor(task, at).filter(({ id }) => !task.subjects[id]) : []);
/** Who waits for a subject, from a step on, and stays out because of a "no". */
const waiting = (task, subject, at = 0) => task.flow.steps.slice(at).flatMap((step) => step.agents).filter((agent) => fitsType(agent, task) && subjectOf(agent) === subject && !gone(task, agent));

/** What the main agent must answer now, because this step needs it and no agent before it said it. An agent that checks the work before the
    code can still say it in its own step, when nobody in that step waits for it. */
export function mustAnswer(task) {
  const open = unanswered(task, task.at), step = task.flow.steps[task.at];
  if (!open.length) return [];
  return task.at >= buildAt(task.flow) ? open : open.filter((subject) => waiting(task, subject, task.at).some((agent) => step.agents.includes(agent)));
}

/** What one agent of this step is asked: before the code the first one answers, and after it the first reviewer with no condition checks each "no". */
export function askedOf(task, id) {
  const none = { kind: "", subjects: [] };
  if (!task.subjects || !task.joined?.includes(id)) return none;
  const step = task.flow.steps[task.at], build = buildAt(task.flow), joined = step.agents.filter((agent) => task.joined.includes(agent.id) && !agent.edits);
  if (task.at < build) {
    if (joined[0]?.id !== id) return none;
    // Who answered and works again, because the task came back, answers each "no" again. A yes stays for the whole task.
    return { kind: "answer", subjects: waitedFor(task).filter((subject) => { const answer = task.subjects[subject.id]; return !answer || (saidNo(answer) && answer.agent === id); }) };
  }
  const free = joined.filter((agent) => !conditional(agent));
  // Beside somebody who is changing the code there is nothing finished to read. One that could and did not join is no reason not to ask.
  const editing = step.agents.some((agent) => agent.edits && (task.at === build || task.joined.includes(agent.id)));
  if (step.kind === "qa" || editing || free[0]?.id !== id) return none;
  return { kind: "check", subjects: waitedFor(task).filter((subject) => { const answer = task.subjects[subject.id]; return saidNo(answer) && (!answer.check || answer.check.agent === id); }) };
}

const FORM = "YES, NO or NOT SURE", COPIED = new RegExp(`^[^\\p{L}]*${FORM}`, "u"), ANSWER = /^[^\p{L}]*(yes|no|not sure)\b/iu;
/** The last answer to each subject in what an agent wrote. Only the exact form counts, so a sentence about screens is never an answer. A last line in
    another form is no answer, and never leaves the place to one before it, which can be a quote. The form itself, copied, says nothing. The label
    counts with any marks around it, and in small letters where an answer follows. */
function answersIn(text) {
  const found = {};
  for (const subject of SUBJECTS) {
    const line = [...String(text ?? "").matchAll(new RegExp(`^[^\\p{L}\\n]*(${label(subject)})[^\\p{L}\\n:]*:(.*)$`, "gimu"))].filter(([, name, rest]) => (name === label(subject) || ANSWER.test(rest)) && !COPIED.test(rest)).at(-1)?.[2];
    const given = line?.match(/^[ *_`]*(YES|NO|NOT SURE)(?!,[ \t]*(?:YES|NO|NOT SURE)\b)[ *_`]*(?:[-–—:.,]+[ \t]*(.*))?$/);
    if (given) found[subject.id] = { says: { YES: "yes", NO: "no", "NOT SURE": "unsure" }[given[1]], why: asWritten((given[2] ?? "").replace(/[*_`]+$/, "")) };
  }
  return found;
}
/** A "no" that leaves somebody out says why. */
const complete = (answer) => Boolean(answer && (answer.says !== "no" || answer.why));
const reasoned = (answer) => ({ ...answer, why: answer.why || "no reason given" });

/** The lines an agent still owes when it ends. */
export const owed = (task, id, text) => { const given = answersIn(text); return askedOf(task, id).subjects.filter((subject) => !complete(given[subject.id])).map((subject) => `${label(subject)}: ${FORM} - <why>`); };

/** Who can be called by name, of these agents. */
const callable = (task, agents) => agents.filter((agent) => !agent.edits && conditional(agent) && fitsType(agent, task) && !gone(task, agent));
const toCome = (task) => task.flow.steps.slice(task.at).flatMap((step) => step.agents);
function callsIn(task, text) {
  const everyone = callable(task, agentsIn(task.flow)), found = [];
  for (const [, line] of String(text ?? "").matchAll(/^[\s*_`>#-]*CALL:[ *_`]*(.+)$/gm)) {
    const name = everyone.map((agent) => agent.name).filter((name) => line.toLowerCase().startsWith(name.toLowerCase()) && !/^[\p{L}\p{N}]/u.test(line.slice(name.length))).sort((a, b) => b.length - a.length)[0];
    const why = name && asWritten(line.slice(name.length).replace(/^[\s*_`]*[-–—:.,]*\s*/, ""));
    if (why) found.push({ agents: everyone.filter((agent) => agent.name === name).map((agent) => agent.id), why });
  }
  return found;
}

/** Takes what an agent said, when its verdict is kept. */
export function hearAnswers(task, agent, text, at) {
  if (!task.subjects) return;
  const { kind, subjects } = askedOf(task, agent.id), given = answersIn(text), step = task.flow.steps[task.at].id, from = { by: agent.name, agent: agent.id, step, at };
  for (const subject of waitedFor(task)) {
    const answer = given[subject.id], before = task.subjects[subject.id], asked = subjects.includes(subject), out = !before || saidNo(before);
    if (asked && kind === "answer") {
      if (complete(answer)) task.subjects[subject.id] = { ...reasoned(answer), ...from };
    } else if (asked && kind === "check") {
      before.check = { ...(complete(answer) ? reasoned(answer) : { says: "unsure", why: "it was asked and did not answer" }), ...from };
    } else if (answer?.says === "yes" && !agent.edits) {
      // Nobody asked, but it can only bring somebody in.
      if (!before) task.subjects[subject.id] = { ...reasoned(answer), ...from };
      else if (saidNo(before)) before.check = { ...reasoned(answer), ...from };
    }
    if (out && task.subjects[subject.id] && !saidNo(task.subjects[subject.id])) task.turned = true;
  }
  if (task.at < buildAt(task.flow) && !agent.edits) {
    const calls = callsIn(task, text).map((call) => ({ ...call, by: agent.name, agent: agent.id }));
    task.calls = [...(task.calls ?? []).filter((call) => call.agent !== agent.id), ...calls];
    if (calls.length) task.turned = true;
  }
}

/** The main agent answers when no agent could, and can always bring somebody in. It takes back no answer of an agent. */
export function answerSubject(task, name, says, why, at) {
  const subject = waitedFor(task).find(({ id }) => id === name), words = { yes: "yes", no: "no", unsure: "unsure", "not-sure": "unsure" }[says];
  if (!task.subjects) throw new Error("This task started with an earlier version of Toscanini, where the file names decide.");
  if (!subject) throw new Error(`No agent waits for "${name ?? ""}" in this task. ${waitedFor(task).length ? `Say one of: ${waitedFor(task).map(({ id }) => id).join(", ")}` : "There is nothing to answer in this task."}`);
  if (!words) throw new Error("The answer is yes, no or unsure");
  if (!asWritten(why)) throw new Error(`Say why, in a few words: toscanini task says ${name} ${says} "<why>"`);
  const before = task.subjects[name], from = { says: words, why: asWritten(why), by: MAIN, agent: "", step: task.flow.steps[task.at].id, at };
  if (!before) task.subjects[name] = from;
  else if (words === "no") throw new Error(`${before.by} already answered "${before.says}". Only a reviewer who reads the code can say more about it.`);
  else if (saidNo(before)) before.check = from;
  if (words !== "no") task.turned = true;
}
export function callAgent(task, name, why) {
  if (!task.subjects) throw new Error("This task started with an earlier version of Toscanini, where nobody can be called.");
  if (!asWritten(why)) throw new Error('Say why, in a few words: toscanini task call "<agent>" "<why>"');
  const wanted = idFrom(String(name ?? "").toLowerCase(), task.slot), found = agentsIn(task.flow).filter((agent) => !agent.edits && fitsType(agent, task) && [agent.id, agent.name.toLowerCase()].includes(wanted));
  if (!found.length) throw new Error(`"${name ?? ""}" cannot be called. An agent that changes code, or that is off for this type of work, only joins by itself. Who can be called: ${names(callable(task, toCome(task))) || "nobody"}`);
  // The person decided it for the whole task, so nobody brings them back.
  if (found.every((agent) => gone(task, agent))) throw new Error(`${found[0].name} is out of this task, ${decided(task, found.map(({ id }) => id))}, so it cannot be called.`);
  const open = toCome(task);
  if (!found.some((agent) => open.includes(agent))) throw new Error(`${found[0].name} works in ${task.flow.steps.find((step) => step.agents.includes(found[0]))?.name}, which already ended, so it cannot join anymore. Tell the person: they can ask for it.`);
  task.calls = [...(task.calls ?? []), { agents: found.map((agent) => agent.id), why: asWritten(why), by: MAIN, agent: "" }];
  task.turned = true;
  const where = task.flow.steps.slice(task.at).filter((step) => step.agents.some((agent) => found.includes(agent))).map((step) => step.name);
  return `${found[0].name} joins in ${where.join(" and ")}.`;
}

/** The code changes when one of these agents works, so who agreed with a "no" before it looks again, or the next reviewer does. */
export function forgetChecks(task, agents) {
  if (task.subjects && agents.some((agent) => agent.edits)) for (const answer of Object.values(task.subjects)) if (answer.check?.says === "no") delete answer.check;
}

const WORDS = { yes: "yes", no: "no", unsure: "not sure" };
const names = (agents) => [...new Set(agents.map((agent) => agent.name))].join(", ");
/** Each answer in a line, for the person and for who works after it. */
export const answerLines = (task) => SUBJECTS.filter(({ id }) => task.subjects?.[id]).map((subject) => {
  const answer = task.subjects[subject.id], check = answer.check, out = saidNo(answer) ? names(waiting(task, subject)) : "";
  return `- ${subject.id}: ${WORDS[answer.says]}, said ${answer.by}: ${whole(answer.why)}${check ? ` Then ${check.by} said ${WORDS[check.says]}: ${whole(check.why)}` : ""}${out ? ` This leaves out ${out}.` : ""}`;
});
export const callLines = (task) => (task.calls ?? []).map((call) => `- ${capital(call.by)} called ${names(agentsIn(task.flow).filter((agent) => call.agents.includes(agent.id)))}: ${whole(call.why)}`);

/** The part of the brief of who is asked. */
export function questions(task, agent) {
  const { kind, subjects } = askedOf(task, agent.id), form = subjects.map((subject) => `${label(subject)}: ${FORM} - <why, in one sentence>`).join("\n");
  const can = names(callable(task, toCome(task)).filter((one) => one.when.technologies));
  if (kind === "check" && subjects.length) return `## Check this in the code too\n\nBefore the code somebody said no to ${subjects.length > 1 ? "these questions" : "this question"}, and agents stay out because of it. Read what really changed and answer again, with your own eyes:\n\n${subjects.map((subject) => `- ${label(subject)}: ${subject.ask} ${task.subjects[subject.id].by} said no: ${clean(task.subjects[subject.id].why)}`).join("\n")}\n\nPut the answer just before your verdict, exactly in this form:\n\n${form}\n\nYES or NOT SURE brings those agents, where they can still join. This answer is not a reason to reject.`;
  if (kind !== "answer") return "";
  return [
    subjects.length ? `## Also answer this\n\nOther agents join or stay out because of your answer. The names of the files do not decide it: look at what the task does.\n\n${subjects.map((subject) => `- ${label(subject)}: ${subject.ask} It decides ${names(waiting(task, subject))}.`).join("\n")}\n\nPut the answer just before your verdict, exactly in this form:\n\n${form}\n\nWhen you cannot tell, say NOT SURE: they join. After the code a reviewer checks each NO.` : "",
    can ? `## Who else must look\n\n${can}: ${can.includes(", ") ? "each joins when files of its" : "joins when files of that"} technology change. When this task changes something they depend on without touching their files, such as an API that an app uses, call the one that must check it, with a line before your verdict:\n\nCALL: <name> - <why, in one sentence>\n\nCall nobody only to be safe.` : "",
  ].filter(Boolean).join("\n\n");
}

/** What the end of the task says about answers nobody checked. */
export const unchecked = (task, free = asIs) => waitedFor(task).filter(({ id }) => { const answer = task.subjects?.[id]; return saidNo(answer) && !answer.check; }).map((subject) => `Nobody who read the code confirmed that no ${subject.id === "database" ? "database" : subject.id} change${subject.id === "database" ? "s" : ""}. ${capital(task.subjects[subject.id].by)} said it before: ${clean(task.subjects[subject.id].why, free)}`);
