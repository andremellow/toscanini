import { useEffect, useRef, useState } from "react";
import type { Decision, PastTask, PastTaskDetail, State, Suggestion } from "./api";
import { findAgent, runs, viewFor } from "./model";
import { Face, messageOf, Problem } from "./ui";
import { Line } from "./Wrote";

// What a task can teach: the lessons the coding agent suggested, and the choice of the person about each one.

type Deciding = { state: State; onDecide: (id: string, decision: Decision) => Promise<void> };
const waits = ({ state }: Suggestion) => state === "waiting";
const waitingFirst = (list: Suggestion[]) => [...list.filter(waits), ...list.filter((item) => !waits(item))];

/** What the section of a task shows: its suggestions, one sentence, or nothing at all. */
export function whatToLearn(detail: PastTaskDetail, all: Suggestion[]): { items: Suggestion[]; text: string } | null {
  // They arrive with the newest first. In a task they are read in the order they were told.
  const own = all.filter((item) => item.task === detail.id && item.project === detail.project).reverse(), items = waitingFirst(own.filter(({ state }) => state !== "nothing"));
  if (items.length) return { items, text: "" };
  if (own.length) return { items, text: `Nothing to learn: ${own[0].why}` };
  if (detail.learn === "ask") return { items, text: `Nobody looked at this yet. Ask your coding agent: “Suggest what to learn from the task ${detail.id} in Toscanini.”` };
  const over = detail.status === "finished" || detail.status === "cancelled", rejected = detail.visits.some((visit) => visit.agents.some(({ verdict, below }) => verdict === "reject" && !below));
  return !detail.learn && over && rejected ? { items, text: "No suggestions here. They stay on the computer where they were made, and can be made while its record is still there." } : null;
}
/** The agent as it is in the flow that the project runs now for the type of work of the task. */
function agentNow({ projects, flows }: Pick<State, "projects" | "flows">, { project: id, type, agent }: Suggestion) {
  const project = projects.find((item) => item.id === id);
  return project && findAgent(runs(viewFor(project, type), flows), agent);
}
/** Who would learn it: the agent may have joined the team, or left the flow, since the task ran. */
export function learner(state: Pick<State, "projects" | "flows" | "members">, item: Suggestion): "teammate" | "joins" | "gone" {
  const found = agentNow(state, item);
  return !found ? "gone" : state.members.some((member) => member.id === found.member) ? "teammate" : "joins";
}
export function decided({ state, now, project }: Suggestion, projects: { id: string; name: string }[]) {
  if (state === "discarded") return "discarded";
  if (!now) return "forgotten since";
  if (!now.works) return "not in use now";
  return `in use: ${!now.project ? "wherever this teammate works" : now.project === project ? "only here" : `only in ${projects.find(({ id }) => id === now.project)?.name ?? "another project"}`}`;
}

/** Asks for something again and again, and shows only what is newer than what is on screen. After a decision, an answer that left before it does
    not count anymore, or it would show what was decided as waiting again. */
export function createLook<T>(ask: () => Promise<T>, show: (found: T) => void, fail: (error: unknown) => void) {
  let last = 0, shown = 0;
  const look = async () => {
    const turn = (last += 1);
    try { const found = await ask(); if (turn > shown) { shown = turn; show(found); } } catch (error) { if (turn > shown) fail(error); }
  };
  return { look, after: async (work: () => Promise<void>) => { try { await work(); } finally { shown = last; await look(); } } };
}
type Steps = { auto: () => boolean; unsaved: () => boolean; busy: () => boolean; stop: () => void; flush: () => Promise<void>; send: () => Promise<unknown>; reload: () => Promise<void> };
/** An accepted lesson can change a project or a flow, so what was edited on the page goes first, and what is new is read after it. */
export async function decideInOrder({ action }: Decision, { auto, unsaved, busy, stop, flush, send, reload }: Steps) {
  if (action !== "use") { await send(); return; }
  if (!auto() && unsaved()) throw new Error("Save or discard your changes first");
  stop();
  while (busy()) await new Promise((done) => setTimeout(done, 50));
  if (unsaved()) await flush();
  if (unsaved()) throw new Error("Your last changes could not be saved, so this was not accepted. Save or discard them first");
  // Also when it was refused: another window may have accepted it.
  try { await send(); } finally { await reload(); }
}

/** Said once over the ones that can still be accepted, because what is accepted leaves this computer. */
function Goes({ state, items }: { state: State; items: Suggestion[] }) {
  if (!state.sync.on || !items.some((item) => waits(item) && learner(state, item) !== "gone")) return null;
  return <p className="quiet goes">A lesson you accept goes to your account{state.sync.email && ` (${state.sync.email})`}, also one for only this project. Take out names and private details first.</p>;
}

/** What is being written about a suggestion, until it is decided or cancelled. It is not lost when what shows it closes. */
type Draft = { text: string; mode: "" | "edit" | "everywhere"; before: { mode: "" | "edit"; text: string } };
const drafts = new Map<string, Draft>();
export function One({ item, state, onDecide, link }: Deciding & { item: Suggestion; link?: string }) {
  const waiting = waits(item), key = `${item.project}/${item.id}`, [draft] = useState(() => (waiting ? drafts.get(key) : undefined));
  const [text, setText] = useState(draft?.text ?? item.text);
  const [mode, setMode] = useState(draft?.mode ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  // To leave "Everywhere" without changing anything.
  const before = useRef<Draft["before"]>(draft?.before ?? { mode: "", text });
  // The cursor goes to a text that was just opened, and not to one that comes back.
  const returned = useRef(!!draft);
  useEffect(() => { if (waiting && mode) drafts.set(key, { text, mode, before: before.current }); else { drafts.delete(key); returned.current = false; } }, [key, waiting, mode, text]);
  const run = async (decision: Decision) => {
    setBusy(true); setProblem("");
    try { await onDecide(item.id, decision); setMode(""); if (decision.action !== "use") setText(item.text); } catch (error) { setProblem(messageOf(error)); }
    setBusy(false);
  };
  const who = learner(state, item), name = (waiting && agentNow(state, item)?.name) || item.name, home = state.projects.find(({ id }) => id === item.project)?.name ?? "this project", use = (project: string) => run({ action: "use", text: text.trim(), project });
  const everywhere = () => { before.current = { mode: mode === "edit" ? "edit" : "", text }; setMode("everywhere"); };
  const off = busy || who === "gone" || !text.trim();
  return (
    <li>
      <Face face={item.face as never} color={item.color} size={24} />
      <div>
        <p className="for"><strong>{item.name}</strong>{name !== item.name && <span className="quiet">now {name}</span>}{!waiting && <span className={item.now?.works ? "learned" : "learned past-one"}>{decided(item, state.projects)}</span>}{link && <a href={link}>{item.title || "See the task"}</a>}</p>
        {waiting && mode ? <textarea autoFocus={!returned.current} aria-label={`Lesson for ${name}`} rows={3} maxLength={4000} value={text} onChange={(event) => setText(event.target.value)} /> : <p className="lesson">{waiting ? text : item.now?.text ?? (item.used || item.text)}</p>}
        {waiting && mode === "everywhere" && <p>It will count in every project where this teammate works. Take out names and details that belong only to {home}.{who === "joins" && ` ${name} joins your team only in ${home} now. A project where it is still an ordinary agent does not get this lesson.`}</p>}
        {item.why && <p className="quiet">What happened: <Line text={item.why} /></p>}
        {item.now && !item.now.works && <p className="quiet">{item.now.project ? `No step of ${state.projects.find(({ id }) => id === item.now!.project)?.name ?? "that project"} has this teammate now, so nobody reads it there` : "No step of your projects has this teammate now, so nobody reads it"}. The lesson is still in <a href="#/team">Team</a>.</p>}
        {waiting && item.problem && <p className="quiet">These words are also part of the texts of the problem that got through. They go to your account only when you turned on titles, links and texts.</p>}
        {waiting && who === "joins" && mode !== "everywhere" && <p className="quiet">{name} is not in your team yet, and joins it if you accept. It works as before, and remembers this.</p>}
        {waiting && who === "gone" && <p className="quiet">{item.name} is not in the flow of {home} anymore, so it cannot learn this.</p>}
        <Problem>{problem}</Problem>
        {waiting ? <div className="row">{mode === "everywhere"
          ? <><button type="button" className="solid" disabled={off} onClick={() => use("")}>Use it everywhere</button><button type="button" className="link" disabled={busy} onClick={() => { setMode(before.current.mode); setText(before.current.text); }}>Cancel</button></>
          : <><button type="button" className="solid" disabled={off} onClick={() => use(item.project)}>Only this project</button><button type="button" className="outline" disabled={off} onClick={everywhere}>Everywhere</button>
            {mode ? <button type="button" className="link" disabled={busy} onClick={() => { setMode(""); setText(item.text); }}>Cancel</button> : <span className="row">{who !== "gone" && <button type="button" className="link" disabled={busy} onClick={() => setMode("edit")}>Edit</button>}<button type="button" className="link" disabled={busy} onClick={() => run({ action: "discard" })}>Discard</button></span>}</>}</div>
          : item.state === "discarded" && <div className="row"><button type="button" className="link" disabled={busy} onClick={() => run({ action: "back" })}>Put back</button></div>}
      </div>
    </li>
  );
}

/** In a task. */
export function Learn({ detail, all, ...deciding }: Deciding & { detail: PastTaskDetail; all: Suggestion[] }) {
  const found = whatToLearn(detail, all);
  if (!found) return null;
  return (
    <article className="learn">
      <h3>What to learn</h3>
      <Goes state={deciding.state} items={found.items} />
      {found.text ? <p>{found.text}</p> : <ul>{found.items.map((item) => <One key={item.id} item={item} {...deciding} />)}</ul>}
    </article>
  );
}

/** In Eval: everything that waits. One that is decided here stays until the person leaves, so it can be put back. */
export function ToDecide({ all, tasks, ...deciding }: Deciding & { all: Suggestion[]; tasks: PastTask[] }) {
  const seen = useRef(new Set<string>());
  for (const { id } of all.filter(waits)) seen.current.add(id);
  const items = all.filter(({ id }) => seen.current.has(id));
  if (!items.length) return null;
  return (
    <>
      <h3 className="part">To decide</h3>
      <article className="learn"><Goes state={deciding.state} items={items} /><ul>{items.map((item) => <One key={item.id} item={item} {...deciding} link={tasks.some((task) => task.id === item.task && task.project === item.project) ? `#/history/${item.project}/${item.project}.${item.task}` : undefined} />)}</ul></article>
    </>
  );
}
