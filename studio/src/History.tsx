import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type Ref } from "react";
import { api, type Decision, type Suggestion, type AgentOver, type Miss, type Now, type PastTask, type PastTaskDetail, type State, type TaskStatus, type Visit } from "./api";
import { Canvas, type Ran } from "./Canvas";
import { createLook, Learn, ToDecide } from "./Learn";
import { Mark, Tip, type Proof } from "./Mark";
import { findAgent, listed, type Flow } from "./model";
import { ago } from "./Projects";
import { Face, Icon, messageOf, Problem, pageScale, Side, useNarrow, usePhone } from "./ui";
import { Line, Wrote } from "./Wrote";

const nothing = () => {}, capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const long = (ms: number) => { const seconds = Math.round(ms / 1000), minutes = Math.round(seconds / 60); return seconds < 60 ? `${seconds} s` : minutes < 60 ? `${minutes} min` : minutes < 2880 ? `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}` : `${Math.round(minutes / 1440)} days`; };
const times = (count: number) => (count === 1 ? "once" : count === 2 ? "twice" : `${count} times`);
const day = (at: string) => new Date(at).toLocaleString("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
/** A task whose title stayed on another computer is told by its type and when it started. */
export const titleOf = (task: Pick<PastTask, "title" | "type" | "started" | "bare">) => (task.bare ? `${task.type || "Task"}, ${day(task.started)}` : task.title);
const ELSEWHERE = "are on the computer that sent this";
const stepName = (flow: Flow, id?: string) => flow.steps.find((step) => step.id === id)?.name ?? "a step that is gone";

/** The times something happened. A step where nobody ran is only passed by. */
export const stops = (visits: Visit[]) => visits.filter((visit) => visit.agents.length || visit.answers.length || visit.waited || visit.state === "open" || visit.state === "waiting" || visit.state === "cancelled");
/** The task moves to the right. Each time it goes back, a new row starts under the last one. */
export function placeVisits(flow: Flow, visits: Visit[]) {
  let row = 0;
  return visits.map((visit, at) => { if (visits[at - 1]?.state === "back") row += 1; return { visit, row, column: flow.steps.findIndex((step) => step.id === visit.step) }; });
}
/** Who stopped the task: not one that only warns, nor one whose rejection the person accepted or was for less than what sends it back. */
const stoppers = (flow: Flow, visit: Visit) => visit.agents.filter((agent) => agent.verdict === "reject" && !agent.accepted && !agent.below && findAgent(flow, agent.id)?.onReject !== "warn");
/** What history.mjs says of an agent whose work the main agent did, as the person decided or, when no hook heard the person, as it says. */
const isMain = ({ why = "" }: { why?: string }) => why.startsWith("written by the main agent, ");
/** And of one that ran itself after the main agent got its work. */
const MIXED = "the person let the main agent do its work too", isMixed = ({ why = "" }: { why?: string }) => why.startsWith(MIXED) || why.startsWith("the main agent says that the person let it do this work too");
/** One that gave no verdict, whose work the main agent does now, and one that the person is asked about. The reason comes after these words. */
const isDoing = ({ why = "" }: { why?: string }) => why.startsWith("the main agent does its work, "), ASKED = "asked to go on without it: ", isAsked = ({ why = "" }: { why?: string }) => why.startsWith(ASKED);
const LEFT_OUT = ["left out by the person", "as the main agent says that the person decided"], wasLeft = ({ why }: { why: string }) => LEFT_OUT.includes(why);
/** These reasons tell of "the person". The page talks to them. Any other reason stays as it came, because an agent may have written it. */
const YOURS: [RegExp, string][] = [
  [/^left out by the person$/, "left out, as you decided"], [/^as the main agent says that the person decided$/, "left out, as the main agent says that you decided"],
  [/^(written by the main agent|the main agent does its work), (as the main agent says that|which says that|as) the person decided/, "$1, $2 you decided"],
  [/^the person let the main agent do its work too/, "you let the main agent do its work too"], [/^the main agent says that the person let it do this work too/, "the main agent says that you let it do this work too"],
];
const yours = (why: string) => YOURS.reduce((text, [from, to]) => text.replace(from, to), why);
const gave = ({ verdict }: Visit["agents"][number]) => verdict === "approve" || verdict === "reject";
/** What one icon says of the verdicts that an agent gave, the last one in front. It tells nothing that the record does not know: another
    conversation may have gone on with the task, and without the texts a verdict of the main agent looks like one that nobody saw. */
export function proofOf(flow: Flow, visits: Visit[], given: Visit["agents"], bare = false): Proof {
  const last = given.at(-1)!, { id, below } = last, name = findAgent(flow, id)?.name ?? id, many = given.length > 1;
  const says = (kind: Proof["kind"], why: string): Proof => ({ verdict: last.verdict as Proof["verdict"], below, kind, why: below ? `${why} What it found does not send the task back.` : why });
  if (given.every((agent) => agent.seen)) return says("seen", `Toscanini saw ${name} run${many ? ` ${times(given.length)}` : ""}.`);
  if (isMain(last)) return says("told", `The main agent did the work of ${name}, so only the main agent says how it ended.`);
  const seen = visits.flatMap(({ agents }) => agents.filter((agent) => gave(agent) && agent.seen)), same = seen.filter((agent) => agent.id === id).length;
  const why = same ? `Toscanini saw ${name} run ${times(same)} in this task, but not ${many ? "every time" : "this time"}. Only the main agent says how it ended${many ? " the other times" : ""}.`
    : seen.length ? `Toscanini saw other agents of this task run, but not ${name}. Only the main agent says how it ended.` : `Only the main agent says so. Toscanini's hooks did not reach ${name}.`;
  return says(seen.length ? "missed" : "told", `${why}${bare ? " It can also be work that you let the main agent do." : ""}`);
}
/** What the drawing of the flow shows: the last thing each agent said, every way back, and the part that is lit. */
export function ranIn(flow: Flow, visits: Visit[], shown: number | null, finished: boolean, missed: string[] = [], bare = false): Ran {
  const agents: Ran["agents"] = Object.create(null), before: Record<string, string[]> = Object.create(null), given: Record<string, Visit["agents"]> = Object.create(null); // an agent may be called "constructor"
  for (const { agents: ran } of visits) for (const agent of ran) {
    const { id, verdict, why, below } = agent, said = before[id] ??= [], word = verdict === "approve" ? "approved" : verdict === "reject" ? (below ? "rejected, went on" : "rejected") : verdict === "working" ? "working" : isDoing({ why }) ? "main agent" : isAsked({ why }) ? "waits for you" : "not started";
    const sign = verdict === "approve" ? "✓" : verdict === "reject" ? "✗" : "", main = sign && isMain({ why });
    // Only what the agent itself said is its own. The word of the main agent comes after it, and hides none of it.
    if (sign && !main) { said.push(sign); (given[id] ??= []).push(agent); }
    const proof = sign ? proofOf(flow, visits, main ? [agent] : given[id], bare) : undefined;
    // Whoever changed their mind shows every answer in order, so a rejection is not hidden by the approval after it.
    agents[id] = { text: main ? [...said.slice(-3), `main agent ${sign}`].join(" ") : said.length < 2 || !verdict || verdict === "working" ? word : below ? `${said.slice(-3).join(" ")} went on` : new Set(said).size > 1 ? `${said.slice(-4).join(" ")} ${word}` : `${word} ×${said.length}`, tone: verdict === "approve" ? (proof?.kind === "seen" ? "good" : "") : verdict === "reject" && !below ? "bad" : "", proof };
  }
  // What got through counts more than the approval that let it.
  for (const id of new Set(missed)) agents[id] = { text: agents[id] ? "missed it" : "did not run", tone: "bad", proof: agents[id]?.proof };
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
/** Who gave an answer. It was the person only when Toscanini saw it, and an older record does not say. */
const whoSaid = ({ heard }: Visit["answers"][number]) => (heard === undefined ? "" : heard ? "you" : "the main agent");
/** Who gave a verdict. The agent itself said nothing when the main agent did its work. */
const voice = (flow: Flow, agent: { id: string; why?: string }) => { const name = findAgent(flow, agent.id)?.name ?? agent.id; return isMain(agent) ? `the main agent, who did the work of ${name},` : name; };
/** A verdict that no hook saw is only what the main agent says. What it did itself is told as its own already. */
const onWord = (agents: Visit["agents"], text: string) => (agents.some((agent) => !agent.seen && !isMain(agent)) ? `The main agent says that ${text}` : text.replace(/^the main agent/, "The main agent"));
/** Who decided where the task went after this step, in one sentence. */
export function outcome(flow: Flow, visit: Visit, next: Visit | undefined, finished: boolean) {
  const name = stepName(flow, visit.step), rejected = visit.state === "passed" ? visit.agents.filter((agent) => agent.verdict === "reject" && !agent.accepted) : stoppers(flow, visit), against = listed(rejected.map((agent) => voice(flow, agent)));
  const by = visit.answers.at(-1), who = by && capital(whoSaid(by));
  if (visit.state === "back") return by && by.go !== "on" ? (visit.to === visit.step ? (who ? `${who} asked for ${name} again` : `${name} was asked for again`) : `${who || "It was"} sent${who ? " it" : ""} back to ${stepName(flow, visit.to)}`) : visit.checked ? `The check after ${name} failed and sent it back to ${stepName(flow, visit.to)}` : onWord(rejected, `${against || name} sent it back to ${stepName(flow, visit.to)}`);
  if (visit.state === "waiting" && visit.checked) return `A check in ${name} waits for you`;
  if (visit.state === "waiting" && visit.asking) return `It is in ${name} and waits for your answer`;
  if (visit.state === "waiting" && !visit.question) return `${name} waits for you to say if it goes on without ${askedAbout(flow, visit) || "an agent"}`;
  if (visit.state === "waiting") return visit.question === "approval" ? `${name} is done and waits for your OK` : onWord(rejected, `${against || name} rejected it, and it waits for you`);
  if (visit.state === "cancelled") return `It was stopped in ${name}`;
  if (visit.state === "open") return `It is in ${name} now`;
  const on = next ? `it went on to ${stepName(flow, next.step)}` : finished ? "the task finished" : "it went on";
  if (by) return `${who ? `${who} said it could go on` : "It was accepted"}, and ${on}`;
  if (against) return onWord(rejected, `${against} rejected it without stopping it, and ${on}`);
  const left = visit.out.filter(wasLeft), names = (agents: { id: string }[]) => listed(agents.map(({ id }) => findAgent(flow, id)?.name ?? id));
  if (!visit.agents.length) return left.length ? `${left.every(({ why }) => why === LEFT_OUT[0]) ? "You" : "The main agent says that you"} left out ${names(left)}, and ${on}` : `Nobody worked in ${name}, and ${on}`;
  return visit.agents.every(isMain) ? `The main agent did the work of ${names(visit.agents)}, and ${on}` : onWord(visit.agents, `${name} approved it, and ${on}`);
}
/** The agent that the person is asked about. Nothing where only the computer that sent the task knows it. */
const askedAbout = (flow: Flow, visit: Visit) => { const one = visit.agents.find(isAsked); return one && (findAgent(flow, one.id)?.name ?? one.id); };

export const short = (tokens: number) => (tokens < 1000 ? String(tokens) : tokens < 999_500 ? `${Math.round(tokens / 1000)}k` : `${(tokens / 1_000_000).toFixed(1)}M`);
export type Whole = { id: string; name: string; face: string; color?: string; step: string; ran: number; /** How its own verdicts are known, when it gave any. */ proof?: Proof; /** How many of these times the main agent did its work, and it did not run. */ byMain: number; rejected: number; took: number; tokens: number; why: string; /** Why it joined, the last time it ran. */ joined: string };
/** Every agent of the flow, in its order: how often it ran, how long it took, or why it did not. */
export function whoRan(flow: Flow, visits: Visit[], status: TaskStatus, bare = false): Whole[] {
  const last = flow.steps.findIndex((step) => step.id === visits.at(-1)?.step);
  const live = status === "open" || status === "waiting", now = (id: string) => { const one = live && visits.at(-1)?.agents.find((agent) => agent.id === id && !gave(agent)); return !one ? (live && visits.at(-1)?.out.some((agent) => agent.id === id && !agent.why) ? "stayed out" : "") : one.verdict || (isDoing(one) ? yours(one.why!) : isAsked(one) ? "waits for you" : ""); };
  return flow.steps.flatMap((step, at) => step.agents.map(({ id, name, face, color }) => {
    const mine = visits.flatMap((visit) => visit.agents.filter((agent) => agent.id === id && gave(agent))), own = mine.filter((agent) => !isMain(agent));
    const sum = (of: (agent: Visit["agents"][number]) => number) => mine.reduce((all, agent) => all + of(agent), 0);
    const out = visits.flatMap((visit) => visit.out.filter((agent) => agent.id === id)).at(-1)?.why ?? "";
    return { id, name, face, color, step: step.name, ran: mine.length, proof: own.length ? proofOf(flow, visits, own, bare) : undefined, byMain: mine.length - own.length, rejected: own.filter((agent) => agent.verdict === "reject").length, took: sum(({ took }) => took), tokens: sum(({ tokens = 0 }) => tokens), joined: yours(mine.at(-1)?.why ?? ""), why: mine.length ? "" : now(id) || yours(out) || (live && at >= last ? "not yet" : "did not run") };
  }));
}

const isLive = ({ status }: Pick<PastTask, "status">) => status === "open" || status === "waiting";
/** How often an agent ran. */
export const whatRan = ({ ran, byMain, rejected }: Whole) => {
  const own = ran - byMain;
  return `${own ? `ran ${times(own)}` : "did not run"}${rejected ? `, rejected ${times(rejected)}` : ""}${own && byMain ? `, and the main agent did its work ${times(byMain)}` : ""}`;
};
/** What the main agent did in place of an agent, or beside it, as the person decided. The report of the task says the same (`unproven` in task.mjs). */
export function byMainAgent(flow: Flow, visits: Visit[]) {
  const all = visits.flatMap(({ agents }) => agents.filter(gave)), named = (list: Visit["agents"]) => [...new Set(list.map(({ id }) => id))].map((id) => findAgent(flow, id)?.name ?? id).join(", ");
  const mains = all.filter(isMain), own = mains.length ? `The main agent did the work of ${named(mains)}${mains.every(({ why }) => why?.endsWith("as the person decided")) ? ", as you decided." : ". It says that you decided this, and Toscanini did not see your answer."}` : "";
  // What the main agent did is already said.
  const both = all.filter((agent) => isMixed(agent) && !mains.some(({ id }) => id === agent.id)), part = both.length ? `${both.every(({ why }) => why?.startsWith(MIXED)) ? "You let the main agent" : "The main agent says that you let it"} do the work of ${named(both)} too, so part of it can be its own.` : "";
  return [own, part].filter(Boolean).join(" ");
}
/** Two copies of a folder can have the same task, so its project is part of the address. */
const keyOf = (task: Pick<PastTask, "project" | "id">) => `${task.project}.${task.id}`;
/** The id of a task has its title in it, so it is another one where the title does not go. When it started is the same in both. */
export function findTask<T extends Pick<PastTask, "project" | "id">>(tasks: T[], address: string) {
  const began = (key: string) => key.match(/^(.+\.\d{8}-\d{6})-/)?.[1], start = began(address), alike = start ? tasks.filter((task) => began(keyOf(task)) === start) : [];
  return tasks.find((task) => keyOf(task) === address) ?? (alike.length === 1 ? alike[0] : undefined);
}
/** What the browser keeps with a page it visited: whether History opened it by `itself`, as the list and the task beside it, or whether the `list` is
    the page just behind it. */
type From = "itself" | "list" | "";
const mark = (from: From, hash?: string) => history.replaceState({ from }, "", hash);
/** Puts the list, or the task it opens by itself, in the place of this page. */
const put = (hash: string) => { mark("itself", hash); dispatchEvent(new Event("hashchange")); };
const HOUR = 3_600_000;
/** Not over, with news in the last 24 hours, and in a place where it can go on. */
const runsNow = ({ status, now }: Pick<PastTask, "status" | "now">, at: number) => isLive({ status }) && !!now?.place && at - Date.parse(now.news) <= 24 * HOUR;
/** The list in two: what runs now, with the newest news first, and the others in the order they came. */
export function apart(tasks: PastTask[], at: number) {
  const newsOf = (task: PastTask) => Date.parse(task.now!.news);
  return { running: tasks.filter((task) => runsNow(task, at)).sort((a, b) => newsOf(b) - newsOf(a)), earlier: tasks.filter((task) => !runsNow(task, at)) };
}
/** How a task is, in the words and the color it has everywhere. */
export function standing(task: Pick<PastTask, "status" | "now">, at: number): { word: string; tone: string } {
  const { status, now } = task;
  if (!isLive(task)) return status === "finished" ? { word: "Finished", tone: "finished" } : { word: "Cancelled", tone: "cancelled" };
  const runs = runsNow(task, at);
  if (status === "waiting") return { word: "Waiting for you", tone: runs ? "waiting" : "still" };
  return !runs ? { word: "Not finished", tone: "still" } : at - Date.parse(now!.news) > HOUR ? { word: "No recent news", tone: "still" } : { word: "Working", tone: "open" };
}
/** On the web there is no "this computer", so no other one either. */
export function placeName(place: Now["place"], web: boolean) {
  const computer = web ? "on a computer" : "on another computer";
  return { here: "on this computer", elsewhere: computer, cloud: "in the cloud", unknown: `${computer} or in the cloud`, "": "" }[place];
}
/** In the list: what the main agent did in place of an agent, and who was left out. Also of a task that runs now. */
const NotItself = ({ task: { byMain = 0, without, mixed } }: { task: PastTask }) => <>
  {byMain > 0 && <span className="came-back">the main agent did the work of {byMain === 1 ? "an agent" : `${byMain} agents`}</span>}
  {without && <span className="came-back">an agent was left out</span>}
  {mixed && <span className="came-back">the main agent may have done a part</span>}
</>;
/** One task in the list. On `top` it says what it does now, and below how it went. */
export function Row({ item, home, web, top, at, chosen, misses, toDecide, onOpen }: { item: PastTask; home: string; web: boolean; top: boolean; at: number; chosen: boolean; misses: Miss[]; toDecide: number; onOpen: () => void }) {
  const { now } = item, { word, tone } = standing(item, at), backs = item.marks.filter((mark) => mark === "back").length;
  const way = isLive(item) ? `${word}${now ? `, last news ${ago(now.news)}` : ""}` : item.status === "cancelled" ? word : backs ? `back ${times(backs)}` : item.unseen || item.byMain || item.without || item.mixed ? "" : "straight through";
  return (
    <li><button type="button" className={top ? `past now ${tone}` : "past"} data-task={keyOf(item)} aria-pressed={chosen} onClick={onOpen}>
      {item.bare ? <span className="no-name">{titleOf(item)}</span> : <strong>{titleOf(item)}</strong>}
      {top && now ? <>
        <span className={`status ${tone}`}>{word}</span>
        {now.number > 0 && <span>Step {now.number} of {now.of}, <b>{now.step}</b>{now.who.length > 0 && `, with ${listed(now.who)}`}{now.about !== undefined && `. Go on without ${now.about || "an agent"}?`}</span>}
        <span className="quiet">{home}, {placeName(now.place, web)}</span>
        <span className="quiet">started {ago(item.started)}, last news {ago(now.news)}</span>
      </> : <>
        <span className="quiet">{home}, {ago(item.started)}</span>
        <span className="marks"><span aria-hidden="true">{item.marks.map((mark, at) => <i key={at} className={mark} />)}</span>{way && <span className={backs && !isLive(item) ? "came-back" : "quiet"}>{way}</span>}</span>
      </>}
      <NotItself task={item} />
      {misses.map((miss) => <span key={miss.id} className="got-through"><b>{miss.level}</b> got through</span>)}
      {toDecide > 0 && <span className="to-decide">{toDecide} to decide</span>}
    </button></li>
  );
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
  // Where the list has the whole width, what the person chose opens in a panel over it, and what opened by itself beside it does not.
  const narrow = useNarrow(), here = `#/history/${project || "all"}`, address = `${here}/${task}`, itself = history.state?.from === "itself", closing = useRef(""), chosen = narrow && (itself || closing.current) ? "" : task;
  const all = !project || project === "all", mine = (tasks ?? []).filter((item) => all || item.project === project), open = findTask(mine, chosen), at = Date.now(), { running, earlier } = apart(mine, at), first = running[0] ?? mine[0], newest = first && keyOf(first);
  const through = misses.filter((miss) => all || miss.project === project), of = (item: PastTask) => misses.filter((miss) => miss.run === item.id && miss.project === item.project), overview = chosen === "eval";
  const mineToo = suggestions.filter((item) => all || item.project === project), learn = { state, onDecide: choose }, toDecide = (item: PastTask) => suggestions.filter((one) => one.state === "waiting" && one.task === item.id && one.project === item.project).length;
  const page = useRef<HTMLElement>(null);
  // What runs gets old while nothing arrives, as on the web, so it is drawn again.
  const [, draw] = useState(0), runs = running.length > 0;
  useEffect(() => { if (!runs) return; const timer = setInterval(() => draw((turn) => turn + 1), 60_000); return () => clearInterval(timer); }, [runs]);
  // A task that ends moves down the list, to another button. The keyboard goes with it. React tells no blur of a button that is gone.
  const held = useRef(""), order = running.map(keyOf).join(" ");
  useEffect(() => { if (held.current && document.activeElement === document.body) page.current?.querySelector<HTMLElement>(`[data-task="${held.current}"]`)?.focus({ preventScroll: true }); }, [order]);
  // The list as the person left it, and whether it was what the page before this one showed.
  const list = useRef(here), wasList = useRef(false);
  useEffect(() => {
    if (history.state?.from === undefined) mark(task && wasList.current ? "list" : "");
    wasList.current = narrow && !chosen; if (!narrow || !chosen) list.current = here;
    // The task on screen goes in the address, so one that starts later does not take its place. Under a panel nothing opens by itself.
    if (narrow ? task && !chosen && closing.current !== address : !task && newest) put(narrow ? here : `${here}/${newest}`);
    if (closing.current !== address) closing.current = "";
  }, [address, newest, narrow, chosen]);
  // The list still marks what the person opened after the panel closed.
  const [marked, setMarked] = useState(itself ? "" : chosen);
  if (chosen && !itself && chosen !== marked) setMarked(chosen);
  const last = narrow ? findTask(mine, marked) : open;
  // Who uses a task that opened by itself has chosen it.
  const use = () => { if (task && itself) mark(""); };
  const close = () => {
    const back = list.current; if (history.state?.from !== "list") { put(back); return; }
    closing.current = address; history.back();
    // The browser keeps only some pages, and may have forgotten the list.
    setTimeout(() => { if (closing.current === address) put(back); }, 500);
  };
  // The browser would put back how far the page was scrolled, which beside a task is not the list.
  useEffect(() => { history.scrollRestoration = "manual"; return () => { history.scrollRestoration = "auto"; }; }, []);
  // How far the list is scrolled. Under a panel it is the page that scrolls it, and beside a task the list itself, so a window that turns passes it on.
  const place = useRef<number | null>(null), covered = useRef(false), listOf = () => page.current?.querySelector("aside");
  useEffect(() => {
    // While the window turns, the browser scrolls too, before this hears that it turned.
    const note = ({ target }: Event) => { const list = listOf(); if (list && !covered.current && target === (narrow ? document : list) && narrow !== (getComputedStyle(list).overflowY === "auto")) place.current = narrow ? scrollY : list.scrollTop; };
    addEventListener("scroll", note, true); return () => removeEventListener("scroll", note, true);
  }, [narrow]);
  useLayoutEffect(() => {
    const far = place.current, list = listOf(); place.current ??= 0;
    if (far !== null && list) { if (narrow) scrollTo(0, far); else list.scrollTop = far; }
  }, [narrow]);
  // Beside the list, a task is seen from its top, and the list stays. While the next task opens the page is short, and the browser would put it back
  // where it was after that, unless it really scrolls: so it goes to 0 first.
  const toTop = () => { const all = page.current; if (!all || all.getBoundingClientRect().top > 57 * pageScale(all) + 1) return; scrollTo(0, 0); all.scrollIntoView({ block: "start" }); };
  useLayoutEffect(() => {
    const closed = covered.current && !chosen; covered.current = narrow && !!chosen;
    if (!narrow) { if (task) toTop(); page.current?.querySelector(".in-place section :focus")?.scrollIntoView({ block: "nearest" }); return; }
    if (!closed) return;
    // The list is where it was, and moves only when what was open is out of sight.
    scrollTo(0, place.current ?? 0);
    const item = page.current?.querySelector<HTMLElement>("aside .past:is([aria-pressed=true], [aria-current])"), { top = 0, bottom = 0 } = item?.getBoundingClientRect() ?? {};
    item?.focus({ preventScroll: bottom > 0 && top < innerHeight });
  }, [narrow, chosen]);
  // After a choice with the mouse the keys scroll the task, as they did when the page was one. With the keyboard the person goes on in the list.
  const byMouse = ({ detail, target }: MouseEvent) => { if (!narrow && detail && (target as Element).closest(".past")) page.current?.querySelector<HTMLElement>(".in-place > div")?.focus({ preventScroll: true }); };
  // Notices over the page push the list down, and its end must still come up into sight.
  useEffect(() => {
    const all = page.current; if (!all) return;
    const watch = new ResizeObserver(() => all.style.setProperty("--above", `${Math.max(0, (all.getBoundingClientRect().top + scrollY) / pageScale(all) - 57)}px`));
    watch.observe(all.parentElement!); return () => watch.disconnect();
  }, []);
  const nameOf = (id: string) => state.projects.find((other) => other.id === id)?.name ?? "", texts = async () => {
    await after(async () => {}); await reload();
    // On the web the line about the texts gives its place to the box about names, and the keyboard goes there.
    setTimeout(() => { if (web && document.activeElement === document.body) page.current?.querySelector<HTMLElement>(".away summary")?.focus(); }, 50);
  };
  const row = (item: PastTask, top: boolean) => <Row key={keyOf(item)} item={item} home={nameOf(item.project)} web={!!web} top={top} at={at} chosen={item === last} misses={of(item)} toDecide={toDecide(item)} onOpen={() => { if (item === open) { use(); toTop(); } else go(`${here}/${keyOf(item)}`); }} />;
  const shown = overview ? <Eval project={all ? "" : project} misses={through} poll={!web} changed={changed} learn={<ToDecide key={project} {...learn} all={mineToo} tasks={mine} />} /> : open ? <Past key={keyOf(open)} task={open} misses={of(open)} poll={!web} changed={changed} state={state} learn={(detail) => <Learn {...learn} detail={detail} all={suggestions} />} />
    : <section>{chosen && (tasks ? <p className="quiet">This task is not kept anymore. Choose another one.</p> : narrow && (problem ? <Problem>{problem}</Problem> : <p className="quiet">Opening…</p>))}</section>;
  return (
    <main className="page history" ref={page}>
      <aside onClick={byMouse} onFocus={({ target }) => { held.current = target.dataset.task ?? ""; }} onBlur={() => { held.current = ""; }}>
        <h1>History</h1>
        <select aria-label="Which project" value={all ? "all" : project} onChange={(event) => go(`#/history/${event.target.value}`)}><option value="all">All projects</option>{state.projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
        <Problem>{problem}</Problem>
        <Nameless tasks={mine} where={all ? "" : nameOf(project)} />
        {runs && <><h2 id="running">Running now</h2><ul aria-labelledby="running">{running.map((item) => row(item, true))}</ul></>}
        <Texts key={all ? "all" : project} state={state} project={all ? "" : project} shared={shared} nameless={mine.filter(({ bare }) => bare).length} done={texts} />
        {(!!mine.length || mineToo.some((item) => item.state === "waiting")) && <a className="past over-all" href={`${here}/eval`} onClick={() => { if (overview) toTop(); }} aria-current={overview || (narrow && marked === "eval") ? "page" : undefined}><strong>Eval</strong><span className={through.length ? "came-back" : "quiet"}>{through.length ? `${through.length} got through` : "nothing got through"}</span></a>}
        {runs && !!earlier.length && <h2 id="earlier">Earlier</h2>}
        {!!earlier.length && <ul aria-labelledby={runs ? "earlier" : undefined}>{earlier.map((item) => row(item, false))}</ul>}
        {tasks && !mine.length && <Empty state={state} />}
      </aside>
      <Side open={chosen} beside={!narrow} title={overview ? "Eval" : open ? titleOf(open) : "Task"} from="History" onClose={close} onUse={use}>{shown}</Side>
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
  return <div className="bar" role="status"><span>The history of your tasks goes to your account: verdicts, times, tokens, and the names of the flow and its agents. Titles, links and what you and the agents wrote stay on this computer. {RISK} In History you can choose only one project.</span><button type="button" className="outline" onClick={() => choose(false)}>Keep the texts here</button><button type="button" className="outline" onClick={() => choose(true)}>Send them too</button></div>;
}
/** Whether titles, links and texts go to the account, of the project chosen above or, without one, of all. Only the person says so, on the computer
    where the tasks run. On the web they can be taken out, and that is for all. */
export function Texts({ state: { web, sync, projects }, project, shared, nameless = 0, done }: { state: Pick<State, "web" | "sync" | "projects">; project: string; shared: number; nameless?: number; done: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState(""), head = useRef<HTMLElement>(null), gone = web && !shared;
  const one = projects.find(({ id }) => id === project), chosen = projects.filter(({ id }) => sync.textsOf?.includes(id)), own = one ? chosen.includes(one) : !!sync.texts;
  // Nothing is disabled while it saves, so the keyboard stays where it was.
  const say = async (on: boolean) => { if (busy) return; setBusy(true); setProblem(""); try { await api.texts(on, web ? undefined : one?.id); await done(); if (web) head.current?.focus(); } catch (error) { setProblem(messageOf(error)); } setBusy(false); };
  if (!web && !sync.on) return <p className="quiet">Kept on this computer. With toscanini login, verdicts, times and tokens also go to the web and to your other computers. Titles, links and texts stay here until you say so.</p>;
  // The box about names says the same, and more.
  if (gone && nameless) return null;
  // A project that is gone must not get the switch for all.
  if (!web && project && !one) return null;
  const some = one ? one.name : chosen.length > 2 ? `${chosen.length} projects` : listed(chosen.map(({ name }) => name));
  return (
    <details className="texts">
      <summary ref={head}>{web ? (gone ? "Texts are not in your account" : "Some texts are in your account") : sync.texts ? `Texts ${one ? "of all projects " : ""}go to your account` : one ? own ? `Texts of ${some} go to your account` : `Texts of what runs here in ${some} stay on this computer` : some ? `Texts of ${some} go to your account` : "Texts of what runs here stay on this computer"}</summary>
      {!web && (one && sync.texts ? <p>To choose one by one, turn this off in All projects first.</p> : <label className="switch"><input type="checkbox" role="switch" aria-busy={busy} checked={own} onChange={(event) => say(event.target.checked)} />{`Send titles, links and texts of ${one ? one.name : "all projects"} too`}</label>)}
      <span className="quiet" role="status">{busy && "Saving…"}</span>
      <p className="quiet">{!web ? `Verdicts, times and tokens always go. ${RISK}` : gone ? "Verdicts, times and tokens come from your computers. Titles, links and texts stay there until you turn them on in History, in the Studio of that computer, for one project or for all." : "You turned them on in the Studio of a computer, for one project or for all. If you take them out, it is for every project: your computers stop sending them too, and keep their own."}</p>
      {web && !gone && <button type="button" className="outline" aria-busy={busy} onClick={() => say(false)}>Take the texts out of my account</button>}
      <Problem>{problem}</Problem>
    </details>
  );
}
const RISK = "Agents quote real things when they find a problem, such as the name of a customer. Code, passwords, emails and document numbers are taken out first, but a name cannot be recognized.";

/** Which flow the task ran, also when Studio has none with that name. Why it has none is not known. */
export function FlowName({ name, flows }: { name: string; flows: { name: string }[] }) {
  return flows.some((flow) => flow.name === name) ? <span>{`Flow: ${name}`}</span> : <span title="The project used this flow when the task ran">{`Flow: ${name}, not in your Studio`}</span>;
}
/** How to see here what only the computer that sent it has. Its Studio can be an older one, whose line about the texts has other words in between. */
const HowTo = ({ choose }: { choose: React.ReactNode }) => <>
  <ol><li>Open Studio, then History.</li><li>Choose {choose}.</li><li>Open “Texts … stay on this computer” and turn on the switch.</li></ol>
  <p>It ran in the cloud? First add its record on a computer: <code>toscanini history add &lt;folder&gt;</code></p>
</>;
/** Above the list, once: how many tasks came without a name, where the names are and how to see them. */
export function Nameless({ tasks, where }: { tasks: Pick<PastTask, "bare" | "marks">[]; where: string }) {
  const nameless = tasks.filter(({ bare }) => bare), count = nameless.length, one = count === 1, what = nameless.some(({ marks }) => marks.includes("back")) ? "reasons" : "texts";
  if (!count) return null;
  return (
    <div className="away">
      <h3>{one ? "1 task came without its name" : `${count} tasks came without their name`}</h3>
      <p>{one ? `The name and the ${what} are on the computer that sent it.` : `The names and the ${what} are on the computer that sent them.`}</p>
      <details><summary>How to see them here</summary><p>On that computer:</p><HowTo choose={where ? <strong>{where}</strong> : "the project"} /></details>
    </div>
  );
}
/** In a task without its texts: the same, for this one. */
export function Elsewhere({ where, rejected, box }: { where: string; rejected: boolean; box?: Ref<HTMLDivElement> }) {
  return (
    <div className="away" ref={box}>
      <h3 tabIndex={-1}>Only numbers came here</h3>
      <p>The name and the {rejected ? "reasons" : "texts"} are on the computer that sent this task. To see them here, on that computer:</p>
      <HowTo choose={where ? <strong>{where}</strong> : "its project"} />
    </div>
  );
}

/** The top of a task: how it went, and what the main agent did in place of an agent. */
export function Facts({ detail, visits, where, misses, flows, away }: { detail: PastTaskDetail; visits: Visit[]; where: string; misses: Miss[]; flows: State["flows"]; away?: Ref<HTMLDivElement> }) {
  const backs = visits.filter((visit) => visit.state === "back").length, main = byMainAgent(detail.flow, visits), { word, tone } = standing(detail, Date.now());
  const waited = visits.reduce((sum, visit) => sum + visit.waited, 0), total = (detail.finished ? Date.parse(detail.finished) : Date.now()) - Date.parse(detail.started);
  const caught = visits.reduce((sum, visit) => sum + visit.agents.filter((agent) => agent.verdict === "reject").length, 0);
  return <>
    <h2>{titleOf(detail)}</h2>
    {detail.links.length > 0 && <p className="links">{detail.links.map(({ name, address }) => <a key={address} href={address} target="_blank" rel="noreferrer" title={address}>{name}<Icon name="out" size={9} /></a>)}</p>}
    <p className="facts"><span className={`status ${tone}`}>{word}</span>{detail.type && <span>{detail.type}</span>}<span>{where}</span><FlowName name={detail.flow.name} flows={flows} /><span>{long(total)}{waited >= 60_000 && `, ${long(waited)} of them waiting for you`}</span><span className={backs ? "came-back" : ""}>{backs ? `came back ${times(backs)}` : "no rework"}</span><span>{caught === 1 ? "1 rejection" : `${caught} rejections`}{!!detail.failedChecks && ` and ${detail.failedChecks === 1 ? "1 failed check" : `${detail.failedChecks} failed checks`}`} before the PR</span>{misses.length > 0 && <span className="came-back">{misses.length} got through</span>}</p>
    {detail.bare && <Elsewhere where={where} rejected={caught > 0} box={away} />}
    {main && <p className="came-back by-main">{main}</p>}
  </>;
}

function Past({ task, state, misses, poll, changed, learn }: { task: PastTask; state: State; misses: Miss[]; poll: boolean; changed: number; learn: (detail: PastTaskDetail) => React.ReactNode }) {
  const [detail, setDetail] = useState<PastTaskDetail | null>(null);
  const [problem, setProblem] = useState("");
  const { id, project } = task, live = isLive(task);
  useEffect(() => {
    const look = () => { if (!document.hidden) api.pastTask({ id, project }).then((found) => { setDetail(found); setProblem(""); }, (error) => setProblem(messageOf(error))); };
    look();
    if (!live || !poll) return;
    const timer = setInterval(look, 5000);
    return () => clearInterval(timer);
  }, [id, project, live, poll, changed]);
  if (!detail) return <section>{problem ? <Problem>{problem}</Problem> : <p className="quiet">Opening…</p>}</section>;
  return <Opened detail={detail} state={state} misses={misses} live={live} learn={learn} />;
}
const motion = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");
/** Moves the page only as much as needed to read them. When they do not fit in the window, under the bar at its top, their title goes first. */
const bring = (words: HTMLElement | null) => words?.scrollIntoView({ behavior: motion(), block: words.getBoundingClientRect().height > innerHeight - 120 ? "start" : "nearest" });
/** Whether the drawing of the flow is open, for every task. The browser remembers it. */
const FLOW = "toscanini.history.flow";
/** A task whose detail is here. */
export function Opened({ detail, state, misses, live, learn }: { detail: PastTaskDetail; state: Pick<State, "projects" | "flows">; misses: Miss[]; live: boolean; learn?: (detail: PastTaskDetail) => React.ReactNode }) {
  const [chosen, setChosen] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [ran] = useState(live);
  const [whole, setWhole] = useState(() => localStorage.getItem(FLOW) === "open");
  const phone = usePhone(), drawing = useRef<HTMLDivElement>(null), said = useRef<HTMLDivElement>(null), away = useRef<HTMLDivElement>(null), where = state.projects.find(({ id }) => id === detail.project)?.name ?? "";
  const list = stops(detail.visits), first = list.findIndex((visit) => visit.state === "back");
  // The first return is what most people come to see. Without one, it opens on the last step. So does a task that runs, and it stays there when it ends.
  const picked = Math.min(chosen ?? (ran || first < 0 ? list.length - 1 : first), list.length - 1), shown = over ?? picked;
  // A long flow does not fit, so the drawing follows the part that is lit.
  useEffect(() => {
    const box = drawing.current, lit = [...(box?.querySelectorAll(".touched, .way") ?? [])].map((part) => part.getBoundingClientRect());
    if (!box || !lit.length) return;
    const { left, right } = box.getBoundingClientRect(), from = Math.min(...lit.map((part) => part.left)), to = Math.max(...lit.map((part) => part.right));
    if (from < left || to > right) box.scrollTo({ left: box.scrollLeft + (from + to - left - right) / 2 / pageScale(box), behavior: motion() });
  }, [shown, whole]);

  const { flow } = detail, visits = list, finished = detail.status === "finished", missed = misses.flatMap((miss) => miss.agents.map(({ id }) => id));
  const visit = visits[picked];
  const pick = { shown, picked, onOver: setOver, onPick: (at: number) => { setChosen(at); setTimeout(() => bring(said.current), 50); } };
  // The browser tells of a drawing that arrives open too, and then nothing moves.
  const fold = ({ currentTarget: box }: { currentTarget: HTMLDetailsElement }) => { if (box.open === whole) return; setWhole(box.open); localStorage.setItem(FLOW, box.open ? "open" : "closed"); if (box.open) setTimeout(() => bring(box), 50); };
  const how = () => { away.current?.querySelector<HTMLElement>("h3")?.focus({ preventScroll: true }); bring(away.current); };
  return (
    <section>
      <Facts detail={detail} visits={visits} where={where} misses={misses} flows={state.flows} away={away} />
      {misses.map((miss) => <Through key={miss.id} miss={miss} look={(id) => findAgent(flow, id)} />)}
      {detail.reason && <p className="quiet">Why it was stopped: {detail.reason}</p>}
      {learn?.(detail)}
      {!visits.length ? <p className="quiet">Nobody has run yet.</p> : <>
        {phone ? <Steps flow={flow} visits={visits} finished={finished} bare={detail.bare} {...pick} /> : <Trail flow={flow} visits={visits} finished={finished} bare={detail.bare} {...pick} />}
        <div ref={said} className="chosen-words">{visit && <Said key={picked} flow={flow} visit={visit} title={outcome(flow, visit, visits[picked + 1], finished)} bare={detail.bare} onHow={how} />}</div>
        {!phone && <details className="whole-flow" open={whole} onToggle={fold}><summary><strong>The whole flow</strong> <span className="quiet">who ran and who did not</span></summary>
          {whole && <div ref={drawing} className="drawing over" role="group" aria-label={`${flow.name}. ${outcome(flow, visits[shown], visits[shown + 1], finished)}`}><Canvas ran={{ ...ranIn(flow, visits, shown, finished, missed, detail.bare), ...(live ? {} : { ahead: [] }) }} flow={flow} project={null} task={{ type: null, technologies: null, files: null }} running={finished ? flow.steps.length : -1} type={null} selected={null} onSwitch={nothing} onSelect={nothing} onAdd={nothing} onMove={nothing} onMode={nothing} onStep={nothing} onMoveStep={nothing} /></div>}
        </details>}
        <Who all={whoRan(flow, detail.visits, detail.status, detail.bare)} missed={missed} />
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
        {!miss.bare && <section><h4>Why it got through</h4><Wrote text={miss.why} /></section>}
        {miss.agents.length > 0 && <section><h4>Who did not see it</h4><ul>{miss.agents.map((agent, at) => <li key={at}><Face face={look(agent.id)?.face ?? "plain"} color={look(agent.id)?.color} size={24} /><p><strong>{agent.name}</strong> <Line text={agent.why} /></p></li>)}</ul></section>}
        <section><h4>What was learned</h4>{miss.bare ? <p className="quiet">{miss.learned.length === 1 ? "1 lesson" : `${miss.learned.length} lessons`}. The words {ELSEWHERE}.</p> : miss.learned.length ? <ul>{miss.learned.map((lesson, at) => <li key={at}><span className={lesson.done ? "learned" : "learned waiting"}>{lesson.done ? "in use" : "proposed"}</span><p>{lesson.text || `The words ${ELSEWHERE}.`}</p></li>)}</ul> : <p className="quiet">Nothing yet.</p>}</section>
      </div>
    </article>
  );
}

const Bar = ({ of, most }: { of: number; most: number }) => <span className="length" aria-hidden="true"><i style={{ width: `${most ? Math.max(1, (of / most) * 100) : 0}%` }} /></span>;
export function Who({ all, missed }: { all: Whole[]; missed: string[] }) {
  const most = Math.max(...all.map(({ took }) => took)), counted = all.some(({ tokens }) => tokens), ran = all.filter((agent) => agent.ran > agent.byMain).length;
  return (
    <div className="who-ran">
      <h3>Who ran <span className="quiet">{ran} of {all.length} agents</span></h3>
      <table>
        <thead><tr><th>Agent</th><th>Step</th><th>Result</th><th>Time</th>{counted && <th title="What it read for the first time and what it wrote. What came again from the cache is not counted">Tokens</th>}</tr></thead>
        <tbody>{all.map((agent) => <tr key={agent.id} className={agent.ran ? "" : "stayed-out"}>
          <th scope="row"><span><Face face={agent.face as never} color={agent.ran ? agent.color : "#77777C"} size={22} />{agent.name}</span></th><td className="quiet">{agent.step}</td>
          <td>{agent.proof && <Mark proof={agent.proof} />}{agent.ran ? whatRan(agent) : agent.why}{missed.includes(agent.id) && <span className="came-back"> missed a problem</span>}{agent.joined && <small>{agent.joined}</small>}</td>
          <td>{agent.ran > 0 && <span className="timed"><Bar of={agent.took} most={most} />{long(agent.took)}</span>}</td>{counted && <td>{agent.tokens ? short(agent.tokens) : agent.ran ? <span className="quiet">not known</span> : ""}</td>}</tr>)}</tbody>
      </table>
    </div>
  );
}

const onlySaid = ({ unseen, name }: AgentOver) => `Toscanini did not see ${unseen === 1 ? "1 run" : `${unseen} runs`} of ${name}. Only the main agent says how ${unseen === 1 ? "it" : "they"} ended.`;
/** How each agent does, in all the tasks. */
export function ByAgent({ agents }: { agents: AgentOver[] }) {
  const counted = agents.some((agent) => agent.counted), mean = (agent: AgentOver) => (agent.ran ? agent.took / agent.ran : 0), most = Math.max(0, ...agents.map(mean));
  return (
    <div className="who-ran"><h3 className="part">Agent by agent</h3><table>
      <thead><tr><th>Agent</th><th>Ran</th><th>Rejected</th><th>Missed</th><th>Time each run</th>{counted && <th title="Only of the runs where it is known. What came again from the cache is not counted">Tokens each run</th>}</tr></thead>
      <tbody>{agents.map((agent) => <tr key={agent.name}><th scope="row"><span><Face face={agent.face as never} color={agent.color || undefined} size={22} />{agent.name}</span></th><td>{agent.ran}{!!agent.unseen && <small><Tip label={`${agent.unseen} not seen. ${onlySaid(agent)}`} tip={onlySaid(agent)}>{agent.unseen} not seen</Tip></small>}</td><td className={agent.rejected ? "sub good" : "quiet"}>{agent.rejected}</td><td className={agent.missed ? "came-back" : "quiet"}>{agent.missed}</td>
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

type TrailProps = { flow: Flow; visits: Visit[]; finished: boolean; bare?: boolean; shown: number; picked: number; onOver: (at: number | null) => void; onPick: (at: number) => void };

/** A click anywhere on the card opens its step. The keyboard does it from the line with its name, because the icons beside the agents are buttons too.
    The Tab key stops at the icons of the chosen step only, or a long task would have a stop for every verdict before its words. */
export function Card({ flow, visits, at, finished, bare, shown, picked, onOver, onPick, style }: TrailProps & { at: number; style?: React.CSSProperties }) {
  const visit = visits[at], by = visit.answers.at(-1), asks = visit.state === "waiting", who = by && whoSaid(by).replace("the ", "");
  const pill = !by || asks ? "waits for you" : by.go === "on" ? (who ? `${who} said OK` : "accepted") : by.go === "again" ? `${who} asked again`.trim() : who ? `${who} sent it back` : "sent back", told = `${pill}${visit.waited >= 1000 ? `, ${long(visit.waited)}` : ""}`;
  // Only a mouse that moves points at a step. After a click the page may move, and another step stops under a still one.
  return (
    <div className={["visit", visit.state === "back" && "sent-back", shown === at && "shown"].filter(Boolean).join(" ")} style={style} onMouseMove={() => onOver(at)} onMouseLeave={() => onOver(null)} onClick={() => onPick(at)}>
      <button type="button" className="line" aria-pressed={picked === at} aria-description={outcome(flow, visit, visits[at + 1], finished)} onFocus={() => onOver(at)} onBlur={() => onOver(null)}><strong title={stepName(flow, visit.step)}>{stepName(flow, visit.step)}</strong><span className="quiet">{long(visit.worked)}</span></button>
      {visit.agents.map((one) => { const { id, verdict, why, below } = one, agent = findAgent(flow, id); return <span key={id} className="ran-agent"><Face face={agent?.face ?? "plain"} color={agent?.color} size={18} /><span title={isMain({ why }) ? `The main agent did the work of ${agent?.name ?? id}` : agent?.name ?? id}>{agent?.name ?? id}</span>
        {(isMain({ why }) || isDoing({ why })) && <span className="quiet">main agent</span>}
        {verdict === "reject" && below && <span className="quiet went-on" aria-hidden="true">went on</span>}
        {gave(one) ? <Mark proof={proofOf(flow, visits, [one], bare)} tab={picked === at} /> : verdict === "working" && <span className="quiet">working</span>}</span>; })}
      {outIn(visit).map(({ id }) => <span key={id} className="ran-agent"><Face face={findAgent(flow, id)?.face ?? "plain"} color="#77777C" size={18} /><span className="quiet" title={findAgent(flow, id)?.name ?? id}>{findAgent(flow, id)?.name ?? id}</span><span className="quiet">left out</span></span>)}
      {emptyIn(visit) && <span className="ran-agent"><span className="quiet">nobody worked</span></span>}
      {(by || asks) && <span className="you" title={told}>{told}</span>}
    </div>
  );
}

const GAP = 30, DOWN = 40;
/** Who the person left out of a step has a line on its card, and so has a step where nobody worked, or the card would be empty. */
const outIn = (visit: Visit) => visit.out.filter(wasLeft), emptyIn = (visit: Visit) => visit.out.length > 0 && !visit.agents.length && !outIn(visit).length;
export const heightOf = (visit: Visit) => 38 + (visit.agents.length + outIn(visit).length + Number(emptyIn(visit))) * 24 + (visit.answers.length || visit.state === "waiting" ? 24 : 0);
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
        <svg fill="none" aria-hidden="true">{[...wires].sort((a, b) => Number(a.at === shown) - Number(b.at === shown)).map(({ at, back, d, tip }) => <g key={at} className={[back ? "went-back" : "", at === shown ? "shown" : ""].join(" ")} onMouseMove={() => onOver(at)} onMouseLeave={() => onOver(null)} onClick={() => onPick(at)}><path className="wide" d={d} /><path d={d + tip} /></g>)}</svg>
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

/** Agents that recorded the same verdict in exactly the same words, together. A text that was cut ends with "…", and its end may have been
    another one, so it stays alone. */
export function sameWords(agents: Visit["agents"]) {
  const groups: Visit["agents"][] = [];
  for (const agent of agents) {
    const group = agent.text.endsWith("…") ? undefined : groups.find(([first]) => first.verdict === agent.verdict && first.below === agent.below && first.text === agent.text);
    if (group) group.push(agent); else groups.push([agent]);
  }
  return groups;
}
/** Closing a long text from its name, stuck at the top of the window, would leave the page far under it. So the page goes back to where the text
    starts, before it closes. A name that is in its own place moves nothing. */
const close = ({ currentTarget: name }: MouseEvent<HTMLElement>) => { const text = name.parentElement as HTMLDetailsElement; if (text.open && name.getBoundingClientRect().top - text.getBoundingClientRect().top > 2) text.scrollIntoView({ block: "start" }); };
export function Said({ flow, visit, title, bare, onHow }: { flow: Flow; visit: Visit; title: string; bare?: boolean; /** Goes to where the page says how to see the reasons. */ onHow?: () => void }) {
  const spoke = visit.agents.filter((agent) => agent.text).sort((a, b) => Number(b.verdict === "reject") - Number(a.verdict === "reject")), groups = sameWords(spoke), unseen = visit.answers.filter(({ heard }) => heard === false).length;
  const named = (list: { id: string; why?: string }[]) => list.map(({ id, why }) => `${findAgent(flow, id)?.name ?? id}${why && ` (${yours(why)})`}`).join(", ");
  const joined = visit.agents.filter((agent) => agent.why && !isAsked(agent)), reason = visit.agents.find(isAsked)?.why?.slice(ASKED.length);
  return (
    <div className="said">
      <h3>{title}</h3>
      {reason && <p>The reason given: <Line text={reason} /></p>}
      {visit.answers.map((answer, at) => answer.words && <blockquote key={at}><strong>{capital(whoSaid(answer)) || "Answer"}</strong> {answer.words}</blockquote>)}
      {unseen > 0 && <p className="quiet">Toscanini did not see {unseen < visit.answers.length ? "all of these answers" : "an answer"} from you.</p>}
      {bare && visit.agents.some(({ verdict }) => verdict === "reject") && <div className="away row"><strong>Why it was rejected is on the computer that sent this task.</strong>{onHow && <button type="button" className="outline" onClick={onHow}>How to see it here</button>}</div>}
      {groups.map((group) => { const [{ id, verdict, text, below }] = group; return (
        <details key={id} open={verdict === "reject" || groups.length === 1}>
          <summary onClick={close}>{group.map((one) => { const { id, took, tokens } = one, agent = findAgent(flow, id); return <span key={id}><Face face={agent?.face ?? "plain"} color={agent?.color} size={22} /><strong>{agent?.name ?? id}</strong><span className={below || (verdict === "approve" && !one.seen) ? "quiet" : verdict === "reject" ? "came-back" : "sub good"}>{`${verdict === "reject" ? "rejected" : "approved"}${isMain(one) ? " by the main agent" : ""}${below ? ", did not send it back" : ""}`}</span><span className="quiet">{long(took)}{!!tokens && `, ${short(tokens)} tokens`}</span></span>; })}</summary>
          {group.length > 1 && <p className="quiet">They recorded the same words.</p>}
          <Wrote text={text} />
        </details>); })}
      {joined.length > 0 && <p className="quiet">Joined: {named(joined)}.</p>}
      {visit.out.length > 0 && <p className="quiet">Stayed out: {named(visit.out)}.</p>}
    </div>
  );
}
