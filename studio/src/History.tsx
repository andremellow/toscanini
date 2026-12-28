import { useEffect, useRef, useState } from "react";
import { api, type PastTask, type PastTaskDetail, type State, type TaskStatus, type Visit } from "./api";
import { Canvas, type Ran } from "./Canvas";
import { findAgent, listed, type Flow } from "./model";
import { ago } from "./Projects";
import { Face, Icon, messageOf, Problem, pageScale, usePhone } from "./ui";

const STATUS: Record<TaskStatus, string> = { open: "Open", waiting: "Waiting for you", finished: "Finished", cancelled: "Cancelled" };
const nothing = () => {};
export const long = (ms: number) => { const seconds = Math.round(ms / 1000), minutes = Math.round(seconds / 60); return seconds < 60 ? `${seconds} s` : minutes < 60 ? `${minutes} min` : minutes < 2880 ? `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}` : `${Math.round(minutes / 1440)} days`; };
const times = (count: number) => (count === 1 ? "once" : count === 2 ? "twice" : `${count} times`);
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
export function ranIn(flow: Flow, visits: Visit[], shown: number | null, finished: boolean): Ran {
  const agents: Ran["agents"] = Object.create(null), before: Record<string, string[]> = Object.create(null); // an agent may be called "constructor"
  for (const { agents: ran } of visits) for (const { id, verdict } of ran) {
    const said = before[id] ??= [], word = verdict === "approve" ? "approved" : verdict === "reject" ? "rejected" : verdict === "working" ? "working" : "not started";
    if (verdict === "approve" || verdict === "reject") said.push(verdict === "approve" ? "✓" : "✗");
    // Whoever changed their mind shows every answer in order, so a rejection is not hidden by the approval after it.
    agents[id] = { text: said.length < 2 || !verdict || verdict === "working" ? word : new Set(said).size > 1 ? `${said.slice(-4).join(" ")} ${word}` : `${word} ×${said.length}`, tone: verdict === "approve" ? "good" : verdict === "reject" ? "bad" : "" };
  }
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
  if (visit.state === "back") return by && by.go !== "on" ? (visit.to === visit.step ? `You asked for ${name} again` : `You sent it back to ${stepName(flow, visit.to)}`) : `${against || name} sent it back to ${stepName(flow, visit.to)}`;
  if (visit.state === "waiting") return visit.question === "approval" ? `${name} is done and waits for your OK` : `${against || name} rejected it, and it waits for you`;
  if (visit.state === "cancelled") return `It was stopped in ${name}`;
  if (visit.state === "open") return `It is in ${name} now`;
  const on = next ? `went on to ${stepName(flow, next.step)}` : finished ? "was ready for the PR" : "went on";
  return by ? `You said it could go on, and it ${on}` : against ? `${against} rejected it without stopping it, and it ${on}` : `${name} approved it, and it ${on}`;
}

/** Two copies of a folder can have the same task, so its project is part of the address. */
const keyOf = (task: PastTask) => `${task.project}.${task.id}`;
export function History({ state, project, task, go }: { state: State; project: string; task: string; go: (hash: string) => void }) {
  const [tasks, setTasks] = useState<PastTask[] | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    const look = () => { if (!document.hidden) api.history().then((found) => { setTasks(found.tasks); setProblem(""); }, (error) => setProblem(messageOf(error))); };
    look();
    const timer = setInterval(look, 5000);
    return () => clearInterval(timer);
  }, []);
  const all = !project || project === "all", mine = (tasks ?? []).filter((item) => all || item.project === project), open = mine.find((item) => keyOf(item) === task), newest = mine[0] && keyOf(mine[0]);
  // The task on screen goes in the address, so one that starts later does not take its place.
  useEffect(() => { if (!task && newest) location.replace(`#/history/${project || "all"}/${newest}`); }, [task, newest, project]);
  return (
    <main className="page history">
      <aside>
        <h1>History</h1>
        <select aria-label="Which project" value={all ? "all" : project} onChange={(event) => go(`#/history/${event.target.value}`)}><option value="all">All projects</option>{state.projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
        <Problem>{problem}</Problem>
        <ul>{mine.map((item) => { const backs = item.marks.filter((mark) => mark === "back").length; return (
          <li key={keyOf(item)}><button type="button" className="past" aria-pressed={item === open} onClick={() => go(`#/history/${all ? "all" : project}/${keyOf(item)}`)}>
            <strong>{item.title}</strong>
            <span className="quiet">{state.projects.find((other) => other.id === item.project)?.name}, {ago(item.started)}</span>
            <span className="marks"><span aria-hidden="true">{item.marks.map((mark, at) => <i key={at} className={mark} />)}</span><span className={backs ? "came-back" : "quiet"}>{item.status !== "finished" ? STATUS[item.status] : backs ? `back ${times(backs)}` : "straight through"}</span></span>
          </button></li>); })}</ul>
        {tasks && !mine.length && <p className="quiet">No tasks yet. Each task a coding agent runs through a flow shows up here.</p>}
        <p className="quiet foot-note">Tasks stay for about 30 days, in the folder of each project. They are not sent to the web.</p>
      </aside>
      {open ? <Past key={keyOf(open)} task={open} where={state.projects.find((other) => other.id === open.project)?.name ?? ""} /> : <section>{task && tasks && <p className="quiet">This task is not kept anymore. Choose another one.</p>}</section>}
    </main>
  );
}

function Past({ task, where }: { task: PastTask; where: string }) {
  const [detail, setDetail] = useState<PastTaskDetail | null>(null);
  const [problem, setProblem] = useState("");
  const [chosen, setChosen] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const live = task.status === "open" || task.status === "waiting", phone = usePhone();
  const { id, project } = task;
  useEffect(() => {
    const look = () => { if (!document.hidden) api.pastTask({ id, project }).then((found) => { setDetail(found); setProblem(""); }, (error) => setProblem(messageOf(error))); };
    look();
    if (!live) return;
    const timer = setInterval(look, 5000);
    return () => clearInterval(timer);
  }, [id, project, live]);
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

  const { flow } = detail, visits = list, finished = detail.status === "finished", backs = visits.filter((visit) => visit.state === "back").length;
  const waited = visits.reduce((sum, visit) => sum + visit.waited, 0), total = (detail.finished ? Date.parse(detail.finished) : Date.now()) - Date.parse(detail.started);
  const verdicts = visits.flatMap((visit) => visit.agents).filter((agent) => agent.verdict === "approve" || agent.verdict === "reject"), unseen = verdicts.filter((agent) => !agent.seen).length;
  const visit = visits[picked];
  const pick = { shown, picked, onOver: setOver, onPick: (at: number) => { setChosen(at); if (phone) setTimeout(() => said.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 50); } };
  return (
    <section>
      <h2>{detail.title}</h2>
      <p className="facts"><span className={`status ${detail.status}`}>{STATUS[detail.status]}</span>{detail.type && <span>{detail.type}</span>}<span>{where}</span><span>{long(total)}{waited >= 60_000 && `, ${long(waited)} of them waiting for you`}</span><span className={backs ? "came-back" : ""}>{backs ? `came back ${times(backs)}` : "no rework"}</span></p>
      {detail.reason && <p className="quiet">Why it was stopped: {detail.reason}</p>}
      {!visits.length ? <p className="quiet">Nobody has run yet.</p> : <>
        {phone ? <Steps flow={flow} visits={visits} finished={finished} {...pick} /> : <Trail flow={flow} visits={visits} finished={finished} {...pick} />}
        {!phone && <div ref={drawing} className="drawing over" role="img" aria-label={`${flow.name}. ${outcome(flow, visits[shown], visits[shown + 1], finished)}`}><div inert><Canvas ran={ranIn(flow, visits, shown, finished)} flow={flow} project={null} task={{ type: null, technologies: null, files: null }} running={finished ? flow.steps.length : -1} type={null} selected={null} onSwitch={nothing} onSelect={nothing} onAdd={nothing} onMove={nothing} onMode={nothing} onStep={nothing} onMoveStep={nothing} /></div></div>}
        <div ref={said}>{visit && <Said key={picked} flow={flow} visit={visit} title={outcome(flow, visit, visits[picked + 1], finished)} />}</div>
      </>}
      {unseen > 0 && <p className="quiet foot-note">{unseen} of {verdicts.length} verdicts were told by the main agent. Toscanini did not see those agents run.</p>}
      {detail.notes.map((note) => <p key={note} className="quiet">{note}</p>)}
    </section>
  );
}

type TrailProps = { flow: Flow; visits: Visit[]; finished: boolean; shown: number; picked: number; onOver: (at: number | null) => void; onPick: (at: number) => void };

function Card({ flow, visits, at, finished, shown, picked, onOver, onPick, style }: TrailProps & { at: number; style?: React.CSSProperties }) {
  const visit = visits[at], by = visit.answers.at(-1);
  return (
    <button type="button" className={["visit", visit.state === "back" && "sent-back", shown === at && "shown"].filter(Boolean).join(" ")} style={style} aria-pressed={picked === at} aria-description={outcome(flow, visit, visits[at + 1], finished)}
      onMouseEnter={() => onOver(at)} onMouseLeave={() => onOver(null)} onFocus={() => onOver(at)} onBlur={() => onOver(null)} onClick={() => onPick(at)}>
      <span className="line"><strong title={stepName(flow, visit.step)}>{stepName(flow, visit.step)}</strong><span className="quiet">{long(visit.worked)}</span></span>
      {visit.agents.map(({ id, verdict }) => { const agent = findAgent(flow, id); return <span key={id} className="ran-agent"><Face face={agent?.face ?? "plain"} color={agent?.color} size={18} /><span title={agent?.name ?? id}>{agent?.name ?? id}</span>
        {verdict === "approve" ? <span className="verdict good" role="img" aria-label="approved"><Icon name="check" /></span> : verdict === "reject" ? <span className="verdict bad" role="img" aria-label="rejected"><Icon name="close" size={8} /></span> : <span className="quiet">{verdict === "working" ? "working" : ""}</span>}</span>; })}
      {(by || visit.question) && <span className="you">{!by || visit.question ? "waits for you" : by.go === "on" ? "you said OK" : by.go === "again" ? "you asked again" : "you sent it back"}{visit.waited >= 1000 && `, ${long(visit.waited)}`}</span>}
    </button>
  );
}

const GAP = 30, DOWN = 40, heightOf = (visit: Visit) => 38 + visit.agents.length * 24 + (visit.answers.length || visit.question ? 24 : 0);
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
  return (
    <div className="said">
      <h3>{title}</h3>
      {visit.answers.map((answer, at) => <blockquote key={at}><strong>You</strong> {answer.words}</blockquote>)}
      {spoke.map(({ id, verdict, text, took }) => { const agent = findAgent(flow, id); return (
        <details key={id} open={verdict === "reject" || spoke.length === 1}>
          <summary><Face face={agent?.face ?? "plain"} color={agent?.color} size={22} /><strong>{agent?.name ?? id}</strong><span className={verdict === "reject" ? "came-back" : "sub good"}>{verdict === "reject" ? "rejected" : "approved"}</span><span className="quiet">{long(took)}</span></summary>
          <p>{text}</p>
        </details>); })}
      {visit.out.length > 0 && <p className="quiet">Stayed out: {visit.out.map(({ id, why }) => `${findAgent(flow, id)?.name ?? id} (${why})`).join(", ")}.</p>}
    </div>
  );
}
