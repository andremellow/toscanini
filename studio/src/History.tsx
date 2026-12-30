import { useEffect, useRef, useState } from "react";
import { api, type Decision, type Suggestion, type AgentOver, type Miss, type PastTask, type PastTaskDetail, type State, type TaskStatus, type Visit } from "./api";
import { Canvas, type Ran } from "./Canvas";
import { createLook, Learn, ToDecide } from "./Learn";
import { findAgent, listed, type Flow } from "./model";
import { ago } from "./Projects";
import { Face, Icon, messageOf, Problem, pageScale, usePhone } from "./ui";

const STATUS: Record<TaskStatus, string> = { open: "Open", waiting: "Waiting for you", finished: "Finished", cancelled: "Cancelled" };
const nothing = () => {};
export const long = (ms: number) => { const seconds = Math.round(ms / 1000), minutes = Math.round(seconds / 60); return seconds < 60 ? `${seconds} s` : minutes < 60 ? `${minutes} min` : minutes < 2880 ? `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}` : `${Math.round(minutes / 1440)} days`; };
const times = (count: number) => (count === 1 ? "once" : count === 2 ? "twice" : `${count} times`);
const day = (at: string) => new Date(at).toLocaleString("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
/** A task whose title stayed on another computer is told by its type and when it started. */
export const titleOf = (task: Pick<PastTask, "title" | "type" | "started" | "bare">) => (task.bare ? `${task.type || "Task"}, ${day(task.started)}` : task.title);
const ELSEWHERE = "stay on the computer where it ran";
const stepName = (flow: Flow, id?: string) => flow.steps.find((step) => step.id === id)?.name ?? "a step that is gone";

/** The times something happened. A step where nobody ran is only passed by. */
export const stops = (visits: Visit[]) => visits.filter((visit) => visit.agents.length || visit.answers.length || visit.question || visit.waited || visit.state === "open" || visit.state === "cancelled");
/** The task moves to the right. Each time it goes back, a new row starts under the last one. */
export function placeVisits(flow: Flow, visits: Visit[]) {
  let row = 0;
  return visits.map((visit, at) => { if (visits[at - 1]?.state === "back") row += 1; return { visit, row, column: flow.steps.findIndex((step) => step.id === visit.step) }; });
}
/** Who stopped the task: not one that only warns, nor one whose rejection the person accepted. */
const stoppers = (flow: Flow, visit: Visit) => visit.agents.filter((agent) => agent.verdict === "reject" && !agent.accepted && findAgent(flow, agent.id)?.onReject !== "warn");
/** What the drawing of the flow shows: the last thing each agent said, every way back, and the part that is lit. */
export function ranIn(flow: Flow, visits: Visit[], shown: number | null, finished: boolean, missed: string[] = []): Ran {
  const agents: Ran["agents"] = Object.create(null), before: Record<string, string[]> = Object.create(null); // an agent may be called "constructor"
  for (const { agents: ran } of visits) for (const { id, verdict } of ran) {
    const said = before[id] ??= [], word = verdict === "approve" ? "approved" : verdict === "reject" ? "rejected" : verdict === "working" ? "working" : "not started";
    if (verdict === "approve" || verdict === "reject") said.push(verdict === "approve" ? "✓" : "✗");
    // Whoever changed their mind shows every answer in order, so a rejection is not hidden by the approval after it.
    agents[id] = { text: said.length < 2 || !verdict || verdict === "working" ? word : new Set(said).size > 1 ? `${said.slice(-4).join(" ")} ${word}` : `${word} ×${said.length}`, tone: verdict === "approve" ? "good" : verdict === "reject" ? "bad" : "" };
  }
  // What got through counts more than the approval that let it.
  for (const id of new Set(missed)) agents[id] = { text: agents[id] ? "missed it" : "did not run", tone: "bad" };
  const visit = shown === null ? undefined : visits[shown], next = shown === null ? undefined : visits[shown + 1], back = visit?.state === "back";
  // A way back is from who rejected. When nobody did, the person sent it back, and it is from the whole step.
  const against = visit ? stoppers(flow, visit) : [], from = back && against.length ? against : visit?.agents ?? [];
  const still = !next && !finished && !back;
  return {
    // Going back undoes what came after, so only the last place counts.
    ahead: finished ? [] : flow.steps.slice(flow.steps.findIndex((step) => step.id === visits.at(-1)?.step) + 1).map((step) => step.id),
    agents, returns: visits.flatMap(({ state, step, to }) => (state === "back" && to ? [{ from: step, to }] : [])),
    lit: visit ? { from: visit.step, to: still ? visit.step : back ? visit.to! : next?.step ?? null, back, agents: [...from, ...(next?.agents ?? [])].map(({ id }) => id) } : null,
  };
}
/** Who decided where the task went after this step, in one sentence. */
export function outcome(flow: Flow, visit: Visit, next: Visit | undefined, finished: boolean) {
  const name = stepName(flow, visit.step), rejected = visit.state === "passed" ? visit.agents.filter((agent) => agent.verdict === "reject" && !agent.accepted) : stoppers(flow, visit), against = listed(rejected.map(({ id }) => findAgent(flow, id)?.name ?? id));
  const by = visit.answers.at(-1);
  if (visit.state === "back") return by && by.go !== "on" ? (visit.to === visit.step ? `You asked for ${name} again` : `You sent it back to ${stepName(flow, visit.to)}`) : `${visit.checked ? `The check after ${name} failed and` : against || name} sent it back to ${stepName(flow, visit.to)}`;
  if (visit.state === "waiting" && visit.checked) return `A check in ${name} waits for you`;
  if (visit.state === "waiting" && !visit.question) return `${name} waits for you to say if it goes on without an agent`;
  if (visit.state === "waiting") return visit.question === "approval" ? `${name} is done and waits for your OK` : `${against || name} rejected it, and it waits for you`;
  if (visit.state === "cancelled") return `It was stopped in ${name}`;
  if (visit.state === "open") return `It is in ${name} now`;
  const on = next ? `went on to ${stepName(flow, next.step)}` : finished ? "was ready for the PR" : "went on";
  return by ? `You said it could go on, and it ${on}` : against ? `${against} rejected it without stopping it, and it ${on}` : !visit.agents.length ? `Nobody worked in ${name}, and it ${on}` : `${name} approved it, and it ${on}`;
}

export const short = (tokens: number) => (tokens < 1000 ? String(tokens) : tokens < 999_500 ? `${Math.round(tokens / 1000)}k` : `${(tokens / 1_000_000).toFixed(1)}M`);
export type Whole = { id: string; name: string; face: string; color?: string; step: string; ran: number; unseen: number; /** Every time, the main agent did its work. */ byMain: boolean; rejected: number; took: number; tokens: number; why: string; /** Why it joined, the last time it ran. */ joined: string };
const gave = ({ verdict }: Visit["agents"][number]) => verdict === "approve" || verdict === "reject";
/** What history.mjs says of an agent whose work the main agent did. */
const BY_MAIN = "written by the main agent, as the person decided";
/** Every agent of the flow, in its order: how often it ran, how long it took, or why it did not. */
export function whoRan(flow: Flow, visits: Visit[], status: TaskStatus): Whole[] {
  const last = flow.steps.findIndex((step) => step.id === visits.at(-1)?.step);
  return flow.steps.flatMap((step, at) => step.agents.map(({ id, name, face, color }) => {
    const mine = visits.flatMap((visit) => visit.agents.filter((agent) => agent.id === id && gave(agent)));
    const sum = (of: (agent: Visit["agents"][number]) => number) => mine.reduce((all, agent) => all + of(agent), 0);
    const out = visits.flatMap((visit) => visit.out.filter((agent) => agent.id === id)).at(-1)?.why ?? "";
    return { id, name, face, color, step: step.name, ran: mine.length, unseen: mine.filter(({ seen }) => !seen).length, byMain: mine.length > 0 && mine.every(({ why }) => why === BY_MAIN), rejected: mine.filter(({ verdict }) => verdict === "reject").length, took: sum(({ took }) => took), tokens: sum(({ tokens = 0 }) => tokens), joined: mine.at(-1)?.why ?? "", why: mine.length ? "" : out || ((status === "open" || status === "waiting") && at >= last ? "not yet" : "did not run") };
  }));
}

/** How often an agent ran, and how many of these times are only the word of the main agent. */
export const whatRan = ({ ran, unseen, byMain, rejected }: Whole) => (byMain ? "did not run" : `ran ${times(ran)}${!unseen ? "" : unseen === ran ? ", not seen" : `, ${unseen} not seen`}${rejected ? `, rejected ${times(rejected)}` : ""}`);
/** What to know first about a task where some verdict was not seen: who, why and what to do. The report of the task says the same (`proof` in task.mjs). */
export function noProof(flow: Flow, visits: Visit[], bare: boolean) {
  const all = visits.flatMap(({ agents }) => agents.filter(gave)), named = (list: Visit["agents"]) => [...new Set(list.map(({ id }) => id))].map((id) => findAgent(flow, id)?.name ?? id);
  const unseen = all.filter(({ seen }) => !seen), main = named(unseen.filter(({ why }) => why === BY_MAIN)), own = main.length ? `The main agent did the work of ${main.join(", ")}, as you decided.` : "";
  if (unseen.every(({ why }) => why === BY_MAIN)) return own;
  const many = named(all).length > 1;
  return `${named(unseen).length} of ${named(all).length} agent${many ? "s have" : " has"} no proof that ${many ? "they" : "it"} ran: ${named(unseen).join(", ")}. Toscanini's hooks did not see them, so only the main agent says so. That is how it is in a conversation that started outside the project's folder, and in Codex before you trust the hooks${bare ? ", or when you let the main agent do the work" : ""}. To have proof next time, open the conversation in the project's folder; in Codex, trust the project and then /hooks.${own && ` ${own}`}`;
}
/** In the list: how a task went, and what nobody can prove of it. */
export function Way({ task: { status, marks, unseen = 0 } }: { task: Pick<PastTask, "status" | "marks" | "unseen"> }) {
  const backs = marks.filter((mark) => mark === "back").length, way = status !== "finished" ? STATUS[status] : backs ? `back ${times(backs)}` : unseen ? "" : "straight through";
  return <>
    <span className="marks"><span aria-hidden="true">{marks.map((mark, at) => <i key={at} className={mark} />)}</span>{way && <span className={backs ? "came-back" : "quiet"}>{way}</span>}</span>
    {unseen > 0 && <span className="came-back">no proof that {unseen === 1 ? "1 agent" : `${unseen} agents`} ran</span>}
  </>;
}

/** What the list says of one task. */
export function Listed({ task, where, misses, toDecide }: { task: PastTask; where?: string; misses: Miss[]; toDecide: number }) {
  return <>
    <strong>{titleOf(task)}</strong>
    <span className="quiet">{where}, {ago(task.started)}</span>
    <Way task={task} />
    {misses.map((miss) => <span key={miss.id} className="got-through"><b>{miss.level}</b> got through</span>)}
    {toDecide > 0 && <span className="to-decide">{toDecide} to decide</span>}
  </>;
}

/** Two copies of a folder can have the same task, so its project is part of the address. */
const keyOf = (task: Pick<PastTask, "project" | "id">) => `${task.project}.${task.id}`;
/** The id of a task has its title in it, so it is another one where the title does not go. When it started is the same in both. */
export function findTask<T extends Pick<PastTask, "project" | "id">>(tasks: T[], address: string) {
  const began = (key: string) => key.match(/^(.+\.\d{8}-\d{6})-/)?.[1], start = began(address), alike = start ? tasks.filter((task) => began(keyOf(task)) === start) : [];
  return tasks.find((task) => keyOf(task) === address) ?? (alike.length === 1 ? alike[0] : undefined);
}
export function History({ state, project, task, go, reload, decide }: { state: State; project: string; task: string; go: (hash: string) => void; reload: () => Promise<void>; decide: (id: string, decision: Decision) => Promise<void> }) {
  const [tasks, setTasks] = useState<PastTask[] | null>(null);
  const [misses, setMisses] = useState<Miss[]>([]);
  const [shared, setShared] = useState(0);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [problem, setProblem] = useState("");
  // On the web nothing runs, and Studio hears when something arrives. On a computer the tasks here go on without telling.
  const { web, sync: { changed } } = state;
  const [{ look, after }] = useState(() => createLook(api.history, (found) => { setTasks(found.tasks); setMisses(found.misses); setShared(found.shared); setSuggestions(found.suggestions); setProblem(""); }, (error) => setProblem(messageOf(error))));
  const choose = (id: string, decision: Decision) => after(() => decide(id, decision));
  useEffect(() => {
    const again = () => { if (!document.hidden) look(); };
    again();
    if (web) return;
    const timer = setInterval(again, 5000);
    return () => clearInterval(timer);
  }, [web, changed]);
  const all = !project || project === "all", mine = (tasks ?? []).filter((item) => all || item.project === project), open = findTask(mine, task), newest = mine[0] && keyOf(mine[0]);
  const through = misses.filter((miss) => all || miss.project === project), of = (item: PastTask) => misses.filter((miss) => miss.run === item.id && miss.project === item.project), overview = task === "eval";
  const mineToo = suggestions.filter((item) => all || item.project === project), learn = { state, onDecide: choose }, toDecide = (item: PastTask) => suggestions.filter((one) => one.state === "waiting" && one.task === item.id && one.project === item.project).length;
  // The task on screen goes in the address, so one that starts later does not take its place.
  useEffect(() => { if (!task && newest) location.replace(`#/history/${project || "all"}/${newest}`); }, [task, newest, project]);
  // On a phone what was chosen is under the whole list, so the page goes there.
  const phone = usePhone(), page = useRef<HTMLElement>(null), show = () => { if (phone) setTimeout(() => page.current?.querySelector(":scope > section")?.scrollIntoView({ block: "start" }), 50); };
  return (
    <main className="page history" ref={page}>
      <aside>
        <h1>History</h1>
        <select aria-label="Which project" value={all ? "all" : project} onChange={(event) => go(`#/history/${event.target.value}`)}><option value="all">All projects</option>{state.projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
        <Problem>{problem}</Problem>
        <Texts state={state} shared={shared} done={async () => { await after(async () => {}); await reload(); }} />
        {(!!mine.length || mineToo.some((item) => item.state === "waiting")) && <a className="past over-all" href={`#/history/${all ? "all" : project}/eval`} onClick={show} aria-current={overview ? "page" : undefined}><strong>Eval</strong><span className={through.length ? "came-back" : "quiet"}>{through.length ? `${through.length} got through` : "nothing got through"}</span></a>}
        <ul>{mine.map((item) => (
          <li key={keyOf(item)}><button type="button" className="past" aria-pressed={item === open} onClick={() => { go(`#/history/${all ? "all" : project}/${keyOf(item)}`); show(); }}>
            <Listed task={item} where={state.projects.find((other) => other.id === item.project)?.name} misses={of(item)} toDecide={toDecide(item)} />
          </button></li>))}</ul>
        {tasks && !mine.length && <Empty state={state} />}
      </aside>
      {overview ? <Eval project={all ? "" : project} misses={through} poll={!web} changed={changed} learn={<ToDecide key={project} {...learn} all={mineToo} tasks={mine} />} /> : open ? <Past key={keyOf(open)} task={open} misses={of(open)} poll={!web} changed={changed} where={state.projects.find((other) => other.id === open.project)?.name ?? ""} learn={(detail) => <Learn {...learn} detail={detail} all={suggestions} />} /> : <section>{task && tasks && <p className="quiet">This task is not kept anymore. Choose another one.</p>}</section>}
    </main>
  );
}

/** Why there is nothing: on the web it is often another account, or a computer that did not send yet. */
export function Empty({ state: { web, sync } }: { state: Pick<State, "web" | "sync"> }) {
  return (
    <div className="quiet nothing-yet">
      <p>No tasks yet. Each task a coding agent runs through a flow shows up here.</p>
      {web && <p>You are signed in as <strong>{sync.email}</strong>. Tasks come from the computers connected to this account, while Studio is open there or after a toscanini command. If yours are missing, check that the computer uses this same email and an up-to-date Toscanini.</p>}
      {!web && <p>{sync.on ? <>This computer is connected as <strong>{sync.email}</strong>, so tasks of your other computers show up too.</> : "This computer is not connected to an account, so only what runs here shows up."}</p>}
    </div>
  );
}
/** For whoever was connected before Toscanini asked. */
export function TextsNotice({ state: { web, sync }, choose }: { state: Pick<State, "web" | "sync">; choose: (on: boolean) => void }) {
  if (web || !sync.on || sync.told) return null;
  return <div className="bar" role="status"><span>The history of your tasks goes to your account: verdicts, times, tokens, and the names of the flow and its agents. Titles and what you and the agents wrote stay on this computer. {RISK}</span><button type="button" className="outline" onClick={() => choose(false)}>Keep the texts here</button><button type="button" className="outline" onClick={() => choose(true)}>Send them too</button></div>;
}
/** Whether titles and texts go to the account. Only the person says so, on the computer where the tasks run. On the web they can be taken out. */
export function Texts({ state: { web, sync }, shared, done }: { state: Pick<State, "web" | "sync">; shared: number; done: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState(""), head = useRef<HTMLElement>(null), gone = web && !shared;
  // Nothing is disabled while it saves, so the keyboard stays where it was.
  const say = async (on: boolean) => { if (busy) return; setBusy(true); setProblem(""); try { await api.texts(on); await done(); if (web) head.current?.focus(); } catch (error) { setProblem(messageOf(error)); } setBusy(false); };
  if (!web && !sync.on) return <p className="quiet">Kept on this computer. With toscanini login, verdicts, times and tokens also go to the web and to your other computers. Titles and texts stay here until you say so.</p>;
  return (
    <details className="texts">
      <summary ref={head}>{web ? (gone ? "Texts are not in your account" : "Some texts are in your account") : sync.texts ? "Texts go to your account" : "Texts stay on this computer"}</summary>
      {!web && <label className="switch"><input type="checkbox" role="switch" aria-busy={busy} checked={!!sync.texts} onChange={(event) => say(event.target.checked)} />Send titles and texts too</label>}
      <p className="quiet">{!web ? `Verdicts, times and tokens always go. ${RISK}` : gone ? "Verdicts, times and tokens come from your computers. Titles and texts stay there until you turn them on in History, in the Studio of that computer." : "You turned them on in the Studio of a computer. If you take them out, your computers stop sending them too, and keep their own."}</p>
      {web && !gone && <button type="button" className="outline" aria-busy={busy} onClick={() => say(false)}>Take the texts out of my account</button>}
      <Problem>{problem}</Problem>
    </details>
  );
}
const RISK = "Agents quote real things when they find a problem, such as the name of a customer. Code, passwords, emails and document numbers are taken out first, but a name cannot be recognized.";

/** The top of a task: how it went, and before anything else what nobody can prove of it. */
export function Facts({ detail, visits, where, misses }: { detail: PastTaskDetail; visits: Visit[]; where: string; misses: Miss[] }) {
  const backs = visits.filter((visit) => visit.state === "back").length, unproven = noProof(detail.flow, visits, !!detail.bare);
  const waited = visits.reduce((sum, visit) => sum + visit.waited, 0), total = (detail.finished ? Date.parse(detail.finished) : Date.now()) - Date.parse(detail.started);
  const caught = visits.reduce((sum, visit) => sum + visit.agents.filter((agent) => agent.verdict === "reject").length, 0);
  return <>
    <h2>{titleOf(detail)}</h2>
    <p className="facts"><span className={`status ${detail.status}`}>{STATUS[detail.status]}</span>{detail.type && <span>{detail.type}</span>}<span>{where}</span><span>{long(total)}{waited >= 60_000 && `, ${long(waited)} of them waiting for you`}</span><span className={backs ? "came-back" : ""}>{backs ? `came back ${times(backs)}` : "no rework"}</span><span>{caught === 1 ? "1 rejection" : `${caught} rejections`}{!!detail.failedChecks && ` and ${detail.failedChecks === 1 ? "1 failed check" : `${detail.failedChecks} failed checks`}`} before the PR</span>{misses.length > 0 && <span className="came-back">{misses.length} got through</span>}</p>
    {unproven && <p className="came-back unproven">{unproven}</p>}
  </>;
}

function Past({ task, where, misses, poll, changed, learn }: { task: PastTask; where: string; misses: Miss[]; poll: boolean; changed: number; learn: (detail: PastTaskDetail) => React.ReactNode }) {
  const [detail, setDetail] = useState<PastTaskDetail | null>(null);
  const [problem, setProblem] = useState("");
  const [chosen, setChosen] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const live = task.status === "open" || task.status === "waiting", phone = usePhone();
  const { id, project } = task;
  useEffect(() => {
    const look = () => { if (!document.hidden) api.pastTask({ id, project }).then((found) => { setDetail(found); setProblem(""); }, (error) => setProblem(messageOf(error))); };
    look();
    if (!live || !poll) return;
    const timer = setInterval(look, 5000);
    return () => clearInterval(timer);
  }, [id, project, live, poll, changed]);
  const drawing = useRef<HTMLDivElement>(null), said = useRef<HTMLDivElement>(null), opened = !!detail;
  const list = detail ? stops(detail.visits) : [], first = list.findIndex((visit) => visit.state === "back");
  // The first return is what most people come to see. Without one, it opens on the last step.
  const picked = Math.min(chosen ?? (first < 0 ? list.length - 1 : first), list.length - 1), shown = over ?? picked;
  // A long flow does not fit, so the drawing follows the part that is lit.
  useEffect(() => {
    const box = drawing.current, lit = [...(box?.querySelectorAll(".touched, .way") ?? [])].map((part) => part.getBoundingClientRect());
    if (!box || !lit.length) return;
    const { left, right } = box.getBoundingClientRect(), from = Math.min(...lit.map((part) => part.left)), to = Math.max(...lit.map((part) => part.right));
    if (from < left || to > right) box.scrollTo({ left: box.scrollLeft + (from + to - left - right) / 2 / pageScale(box), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [shown, opened]);
  if (!detail) return <section>{problem ? <Problem>{problem}</Problem> : <p className="quiet">Opening…</p>}</section>;

  const { flow } = detail, visits = list, finished = detail.status === "finished", missed = misses.flatMap((miss) => miss.agents.map(({ id }) => id));
  const visit = visits[picked];
  const pick = { shown, picked, onOver: setOver, onPick: (at: number) => { setChosen(at); if (phone) setTimeout(() => said.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 50); } };
  return (
    <section>
      <Facts detail={detail} visits={visits} where={where} misses={misses} />
      {misses.map((miss) => <Through key={miss.id} miss={miss} look={(id) => findAgent(flow, id)} />)}
      {detail.bare && <p className="quiet elsewhere">The title and what everyone wrote {ELSEWHERE}.</p>}
      {detail.reason && <p className="quiet">Why it was stopped: {detail.reason}</p>}
      {learn(detail)}
      {!visits.length ? <p className="quiet">Nobody has run yet.</p> : <>
        {phone ? <Steps flow={flow} visits={visits} finished={finished} {...pick} /> : <Trail flow={flow} visits={visits} finished={finished} {...pick} />}
        {!phone && <div ref={drawing} className="drawing over" role="img" aria-label={`${flow.name}. ${outcome(flow, visits[shown], visits[shown + 1], finished)}`}><div inert><Canvas ran={{ ...ranIn(flow, visits, shown, finished, missed), ...(live ? {} : { ahead: [] }) }} flow={flow} project={null} task={{ type: null, technologies: null, files: null }} running={finished ? flow.steps.length : -1} type={null} selected={null} onSwitch={nothing} onSelect={nothing} onAdd={nothing} onMove={nothing} onMode={nothing} onStep={nothing} onMoveStep={nothing} /></div></div>}
        <div ref={said}>{visit && <Said key={picked} flow={flow} visit={visit} title={outcome(flow, visit, visits[picked + 1], finished)} />}</div>
        <Who all={whoRan(flow, detail.visits, detail.status)} missed={missed} />
      </>}
      {detail.notes.map((note, at) => <p key={at} className={at ? "quiet" : "quiet foot-note"}>{note}</p>)}
    </section>
  );
}

type Look = { face?: string; color?: string } | null | undefined;
/** One problem that got through: what it was, why, who should have seen it, and what changed because of it. */
export function Through({ miss, look, task }: { miss: Miss; look: (id: string) => Look; task?: string }) {
  return (
    <article className="through">
      <header><b className="level">{miss.level}</b><h3>{miss.bare ? "A problem got through" : miss.title}</h3><span className="quiet">{miss.by && `found by ${miss.by}, `}{ago(miss.at)}{miss.link && <>, <a href={miss.link} target="_blank" rel="noreferrer">see it</a></>}{task && <>, <a href={task}>{miss.bare ? "the task" : miss.task}</a></>}</span></header>
      <div>
        {!miss.bare && <section><h4>Why it got through</h4><p>{miss.why}</p></section>}
        {miss.agents.length > 0 && <section><h4>Who did not see it</h4><ul>{miss.agents.map((agent, at) => <li key={at}><Face face={look(agent.id)?.face ?? "plain"} color={look(agent.id)?.color} size={24} /><p><strong>{agent.name}</strong> {agent.why}</p></li>)}</ul></section>}
        <section><h4>What was learned</h4>{miss.bare ? <p className="quiet">{miss.learned.length === 1 ? "1 lesson" : `${miss.learned.length} lessons`}. The words {ELSEWHERE}.</p> : miss.learned.length ? <ul>{miss.learned.map((lesson, at) => <li key={at}><span className={lesson.done ? "learned" : "learned waiting"}>{lesson.done ? "in use" : "proposed"}</span><p>{lesson.text || `The words ${ELSEWHERE.replace("it ran", "it was told")}.`}</p></li>)}</ul> : <p className="quiet">Nothing yet.</p>}</section>
      </div>
    </article>
  );
}

const Bar = ({ of, most }: { of: number; most: number }) => <span className="length" aria-hidden="true"><i style={{ width: `${most ? Math.max(1, (of / most) * 100) : 0}%` }} /></span>;
export function Who({ all, missed }: { all: Whole[]; missed: string[] }) {
  const most = Math.max(...all.map(({ took }) => took)), counted = all.some(({ tokens }) => tokens), ran = all.filter((agent) => agent.ran && !agent.byMain).length;
  return (
    <div className="who-ran">
      <h3>Who ran <span className="quiet">{ran} of {all.length} agents</span></h3>
      <table>
        <thead><tr><th>Agent</th><th>Step</th><th>Result</th><th>Time</th>{counted && <th title="What it read for the first time and what it wrote. What came again from the cache is not counted">Tokens</th>}</tr></thead>
        <tbody>{all.map((agent) => <tr key={agent.id} className={agent.ran ? "" : "stayed-out"}>
          <th scope="row"><span><Face face={agent.face as never} color={agent.ran ? agent.color : "#77777C"} size={22} />{agent.name}</span></th><td className="quiet">{agent.step}</td>
          <td>{agent.ran ? whatRan(agent) : agent.why}{missed.includes(agent.id) && <span className="came-back"> missed a problem</span>}{agent.joined && <small>{agent.joined}</small>}</td>
          <td>{agent.ran > 0 && <span className="timed"><Bar of={agent.took} most={most} />{long(agent.took)}</span>}</td>{counted && <td>{agent.tokens ? short(agent.tokens) : agent.ran ? <span className="quiet">not known</span> : ""}</td>}</tr>)}</tbody>
      </table>
    </div>
  );
}

/** How each agent does, in all the tasks. */
export function ByAgent({ agents }: { agents: AgentOver[] }) {
  const counted = agents.some((agent) => agent.counted), mean = (agent: AgentOver) => (agent.ran ? agent.took / agent.ran : 0), most = Math.max(0, ...agents.map(mean));
  return (
    <div className="who-ran"><h3 className="part">Agent by agent</h3><table>
      <thead><tr><th>Agent</th><th>Ran</th><th>Rejected</th><th>Missed</th><th>Time each run</th>{counted && <th title="Only of the runs where it is known. What came again from the cache is not counted">Tokens each run</th>}</tr></thead>
      <tbody>{agents.map((agent) => <tr key={agent.name}><th scope="row"><span><Face face={agent.face as never} color={agent.color || undefined} size={22} />{agent.name}</span></th><td>{agent.ran}{!!agent.unseen && <small>{agent.unseen} not seen</small>}</td><td className={agent.rejected ? "sub good" : "quiet"}>{agent.rejected}</td><td className={agent.missed ? "came-back" : "quiet"}>{agent.missed}</td>
        <td>{agent.ran > 0 && <span className="timed"><Bar of={mean(agent)} most={most} />{long(mean(agent))}</span>}</td>{counted && <td>{agent.counted ? short(agent.tokens / agent.counted) : agent.ran > 0 && <span className="quiet">not known</span>}</td>}</tr>)}</tbody>
    </table></div>
  );
}

/** All the tasks together: what got through, and how each agent does. */
function Eval({ project, misses, poll, changed, learn }: { project: string; misses: Miss[]; poll: boolean; changed: number; learn: React.ReactNode }) {
  const [found, setFound] = useState<{ tasks: number; agents: AgentOver[] } | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let on = true;
    const look = () => { if (!document.hidden) api.eval(project).then((answer) => { if (on) { setFound(answer); setProblem(""); } }, (error) => { if (on) setProblem(messageOf(error)); }); };
    look();
    const timer = poll ? setInterval(look, 10_000) : undefined;
    return () => { on = false; clearInterval(timer); };
  }, [project, changed, poll, misses.length]);
  const agents = found?.agents ?? [], caught = agents.reduce((sum, agent) => sum + agent.rejected, 0);
  const look = (name: string) => agents.find((agent) => agent.name === name);
  return (
    <section>
      <h2>Eval</h2>
      <p className="quiet">What the agents stopped before the PR, what got through, and what was learned from it.</p>
      <Problem>{problem}</Problem>
      <div className="numbers"><p><strong>{found?.tasks ?? "…"}</strong> tasks</p><p className="good"><strong>{found ? caught : "…"}</strong> rejections before the PR</p><p className={misses.length ? "bad" : ""}><strong>{misses.length}</strong> got through</p></div>
      {learn}
      <h3 className="part">Got through</h3>
      {misses.map((miss) => <Through key={miss.id} miss={miss} look={(id) => look(miss.agents.find((agent) => agent.id === id)?.name ?? "")} task={`#/history/${miss.project}/${miss.project}.${miss.run}`} />)}
      {!misses.length && <p className="quiet">Nothing recorded. When a review of the PR finds something, ask your coding agent: “Record in Toscanini what got through, and why nobody saw it.”</p>}
      {agents.length > 0 && <ByAgent agents={agents} />}
    </section>
  );
}

type TrailProps = { flow: Flow; visits: Visit[]; finished: boolean; shown: number; picked: number; onOver: (at: number | null) => void; onPick: (at: number) => void };

export function Card({ flow, visits, at, finished, shown, picked, onOver, onPick, style }: TrailProps & { at: number; style?: React.CSSProperties }) {
  const visit = visits[at], by = visit.answers.at(-1), asks = visit.state === "waiting";
  return (
    <button type="button" className={["visit", visit.state === "back" && "sent-back", shown === at && "shown"].filter(Boolean).join(" ")} style={style} aria-pressed={picked === at} aria-description={outcome(flow, visit, visits[at + 1], finished)}
      onMouseEnter={() => onOver(at)} onMouseLeave={() => onOver(null)} onFocus={() => onOver(at)} onBlur={() => onOver(null)} onClick={() => onPick(at)}>
      <span className="line"><strong title={stepName(flow, visit.step)}>{stepName(flow, visit.step)}</strong><span className="quiet">{long(visit.worked)}</span></span>
      {visit.agents.map(({ id, verdict }) => { const agent = findAgent(flow, id); return <span key={id} className="ran-agent"><Face face={agent?.face ?? "plain"} color={agent?.color} size={18} /><span title={agent?.name ?? id}>{agent?.name ?? id}</span>
        {verdict === "approve" ? <span className="verdict good" role="img" aria-label="approved"><Icon name="check" /></span> : verdict === "reject" ? <span className="verdict bad" role="img" aria-label="rejected"><Icon name="close" size={8} /></span> : <span className="quiet">{verdict === "working" ? "working" : ""}</span>}</span>; })}
      {(by || asks) && <span className="you">{!by || asks ? "waits for you" : by.go === "on" ? "you said OK" : by.go === "again" ? "you asked again" : "you sent it back"}{visit.waited >= 1000 && `, ${long(visit.waited)}`}</span>}
    </button>
  );
}

const GAP = 30, DOWN = 40;
export const heightOf = (visit: Visit) => 38 + visit.agents.length * 24 + (visit.answers.length || visit.state === "waiting" ? 24 : 0);
/** Every step has its column, in the same order as the drawing of the flow, so going back is seen as going back. */
function Trail(props: TrailProps) {
  const { flow, visits, finished, shown, onOver, onPick } = props;
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(900);
  useEffect(() => { const watch = new ResizeObserver(([entry]) => setRoom(entry.contentRect.width)); watch.observe(box.current!); return () => watch.disconnect(); }, []);
  const places = placeVisits(flow, visits), columns = [...new Set(places.map(({ column }) => column))].sort((a, b) => a - b), end = finished ? 44 + GAP : 0;
  const width = Math.max(132, Math.min(210, (room - end - GAP * (columns.length - 1)) / columns.length)), rows = Math.max(...places.map(({ row }) => row)) + 1;
  const tops = [0];
  for (let row = 0; row < rows; row += 1) tops.push(tops[row] + Math.max(...places.filter((place) => place.row === row).map(({ visit }) => heightOf(visit))) + DOWN);
  const left = (at: number) => columns.indexOf(places[at].column) * (width + GAP), top = (at: number) => tops[places[at].row];
  const wires = visits.flatMap((visit, at) => {
    const back = visit.state === "back", y = top(at) + 19, from = left(at) + width;
    if (at === visits.length - 1) return finished ? [{ at, back: false, d: `M${from} ${y}H${from + GAP - 2}`, tip: `M${from + GAP - 7} ${y - 4}l5 4l-5 4` }] : [];
    if (!back) { const x = left(at + 1) - 2; return [{ at, back, d: `M${from} ${y}H${x}`, tip: `M${x - 5} ${y - 4}l5 4l-5 4` }]; }
    const x1 = left(at) + width / 2, x2 = left(at + 1) + width / 2, y1 = top(at) + heightOf(visit), rail = top(at + 1) - DOWN / 2, y2 = top(at + 1) - 2;
    return [{ at, back, d: x1 === x2 ? `M${x1} ${y1}V${y2}` : `M${x1} ${y1}V${rail}H${x2}V${y2}`, tip: `M${x2 - 4} ${y2 - 5}l4 5l4 -5` }];
  });
  const last = visits.length - 1;
  return (
    <div className="trail" ref={box}>
      <div style={{ height: tops[rows] - DOWN, minWidth: columns.length * (width + GAP) - GAP + end }}>
        <svg fill="none" aria-hidden="true">{[...wires].sort((a, b) => Number(a.at === shown) - Number(b.at === shown)).map(({ at, back, d, tip }) => <g key={at} className={[back ? "went-back" : "", at === shown ? "shown" : ""].join(" ")} onMouseEnter={() => onOver(at)} onMouseLeave={() => onOver(null)} onClick={() => onPick(at)}><path className="wide" d={d} /><path d={d + tip} /></g>)}</svg>
        {visits.map((visit, at) => <Card key={at} {...props} at={at} style={{ left: left(at), top: top(at), width, height: heightOf(visit) }} />)}
        {finished && <span className="end finished" style={{ left: left(last) + width + GAP, top: top(last) + 2, width: 44 }}>PR</span>}
      </div>
    </div>
  );
}

/** On a phone the same path goes from top to bottom. */
function Steps(props: TrailProps) {
  const { flow, visits, finished } = props;
  return <ol className="steps">{visits.map((visit, at) => <li key={at}><Card {...props} at={at} />{visit.state === "back" ? <p className="came-back">Back to {stepName(flow, visit.to)}</p> : at < visits.length - 1 && <p className="quiet"><Icon name="down" /></p>}</li>)}{finished && <li><p className="quiet"><Icon name="down" /></p><span className="end finished">PR</span></li>}</ol>;
}

function Said({ flow, visit, title }: { flow: Flow; visit: Visit; title: string }) {
  const spoke = visit.agents.filter((agent) => agent.text).sort((a, b) => Number(b.verdict === "reject") - Number(a.verdict === "reject"));
  const named = (list: { id: string; why?: string }[]) => list.map(({ id, why }) => `${findAgent(flow, id)?.name ?? id}${why && ` (${why})`}`).join(", ");
  const joined = visit.agents.filter((agent) => agent.why);
  return (
    <div className="said">
      <h3>{title}</h3>
      {visit.answers.map((answer, at) => answer.words && <blockquote key={at}><strong>You</strong> {answer.words}</blockquote>)}
      {spoke.map(({ id, verdict, text, took, tokens }) => { const agent = findAgent(flow, id); return (
        <details key={id} open={verdict === "reject" || spoke.length === 1}>
          <summary><Face face={agent?.face ?? "plain"} color={agent?.color} size={22} /><strong>{agent?.name ?? id}</strong><span className={verdict === "reject" ? "came-back" : "sub good"}>{verdict === "reject" ? "rejected" : "approved"}</span><span className="quiet">{long(took)}{!!tokens && `, ${short(tokens)} tokens`}</span></summary>
          <p>{text}</p>
        </details>); })}
      {joined.length > 0 && <p className="quiet">Joined: {named(joined)}.</p>}
      {visit.out.length > 0 && <p className="quiet">Stayed out: {named(visit.out)}.</p>}
    </div>
  );
}
