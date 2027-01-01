import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Account } from "./Account";
import { AddAgent } from "./AddAgent";
import { AgentPanel } from "./AgentPanel";
import { api, Refused, saves, type Decision, type State } from "./api";
import { Canvas } from "./Canvas";
import { useKeyMaker } from "./CloudKeys";
import { Column } from "./Column";
import { ApplyDialog, Leaving, BlocksDialog, PublishDialog, ValidateDialog } from "./FlowDialogs";
import { Flows, FlowSettings, Tech } from "./Flows";
import { addStep, addType, applyChanges, backWords, bare, clashes, countChanges, createTouched, diff, dress, dressProject, everywhere, FILE_KINDS, findAgent, follow, follows, isBehind, joining, joinSteps, leavingOnUpdate, listed, live, merge, moveStep, news, NO_CHANGES, notes, techChoices, techNotes, patchStep, place, placeHref, placeName, reason, removeType, renameType, repeated, same, sharedFlows, switchType, techName, techsOf, turnOn, opened, undone, usedBy, usesOf, views, whyKept, withPlace, type Flow, type Lesson, type Member, type Place, type Project, type SavedFlow, type Task, type View } from "./model";
import { History, TextsNotice } from "./History";
import { decideInOrder } from "./Learn";
import { Projects } from "./Projects";
import { Skills } from "./Skills";
import { Team, type TeamActions } from "./Team";
import { StepPanel } from "./StepPanel";
import { TypeDialog } from "./TypeDialog";
import { Face, Icon, messageOf, SaveState, usePhone, type Saving } from "./ui";

/** What is on screen, kept in the address so reload and Back work: #/projects, #/flows, #/team/<id>, #/skills/<skill>, #/flow/<id>, #/project/<id>, #/project/<id>/<flow of some types>, #/history/<project>/<task>, #/account on the web */
type Route = { page: "projects" | "flows" | "team" | "skills" | "flow" | "project" | "history" | "account"; id: string; /** What comes after the id. */ task: string };
function readRoute(): Route {
  const [, page, id = "", task = ""] = location.hash.split("/");
  return page === "flow" || page === "project" || page === "flows" || page === "team" || page === "skills" || page === "history" || page === "account" ? { page, id, task } : { page: "projects", id: "", task: "" };
}
/** A made-up task to try the flow with. Its parts are independent: a new screen can come with a database change. */
type Sample = { type: string; technology: string; changes: string[] };

/** What is edited on screen and saved on its own, and where it is in the state. */
const LISTS = { flow: "flows", project: "projects", member: "members" } as const;
type Kind = keyof typeof LISTS;
type Item = SavedFlow | Project | Member;
/** What comes from Studio has each teammate once. On screen every agent shows who they are. */
const withMembers = (now: State, members: Member[]): State => ({ ...now, members, flows: now.flows.map((flow) => dress(flow, members)), projects: now.projects.map((project) => dressProject(live(project, now.flows), members)) });
const send = (kind: Kind, item: Item) => (kind === "flow" ? api.saveFlow(item.id, item.rev, bare(item as SavedFlow)) : kind === "project" ? api.saveProject(item as Project) : api.saveMember(item as Member));

const AUTO = "toscanini.autosave"; // each browser remembers its own choice

export function App() {
  const [state, setState] = useState<State | null>(null);
  const [problem, setProblem] = useState("");
  const [clash, setClash] = useState(false); // the problem is that it was also changed somewhere else
  const [route, setRoute] = useState(readRoute);
  const [status, setStatus] = useState<Saving["status"]>("");
  const [auto, setAutoState] = useState(() => localStorage.getItem(AUTO) !== "off");
  const autoNow = useRef(auto);
  const [version, setVersion] = useState(0); // a new number forgets the undo steps
  const maker = useKeyMaker();
  const latest = useRef<State | null>(null);
  const queue = useRef({ dirty: new Set<string>(), sending: "", busy: false, timer: 0, halted: false, unsure: new Map<string, Item>() });
  const touched = useRef(createTouched());

  const put = useCallback((change: (state: State) => State) => { if (latest.current) setState((latest.current = change(latest.current))); }, []);
  const load = useCallback(async () => {
    const start = touched.current.now();
    try {
      const fresh = await api.state(), old = latest.current, { dirty, sending } = queue.current;
      // An answer that left before the one on screen has nothing to add.
      if (!touched.current.accept(start)) return;
      // What was edited, made or deleted here since it was asked stays as it is on screen.
      const keep = <T extends { id: string }>(kind: string, list: T[], mine: T[] = []) => merge(list, mine, (id) => { const key = `${kind}:${id}`; return dirty.has(key) || sending === key || touched.current.since(key, start); });
      const members = keep("member", fresh.members, old?.members);
      const next = withMembers({ ...fresh, flows: keep("flow", fresh.flows, old?.flows), projects: keep("project", fresh.projects, old?.projects), lessons: keep("lesson", fresh.lessons, old?.lessons) }, members);
      latest.current = next; setState(next);
      if (!queue.current.halted) setProblem("");
    } catch (error) { setProblem(messageOf(error)); }
  }, []);
  useEffect(() => { load(); }, [load]);
  // Something may arrive from the web, or from the computer. What is being edited here is not touched by it.
  const arrived = useRef<number | null>(null);
  // What this page saved is on screen already. If anything else came in between, the numbers do not meet, and it looks again.
  useEffect(() => { saves.heard = (before, now) => put((state) => (state.sync.changed === before ? { ...state, sync: { ...state.sync, changed: now } } : state)); }, [put]);
  const showNews = useCallback(async () => {
    const { dirty, busy } = queue.current;
    if (arrived.current === null || dirty.size || busy) return;
    const news = arrived.current !== latest.current?.sync.changed;
    arrived.current = null;
    if (!news) return;
    const before = latest.current;
    await load();
    // Undo only knows what was on screen, so it would take back what just arrived. Windows and texts that are open stay.
    if (!same([before?.flows, before?.projects], [latest.current?.flows, latest.current?.projects])) setVersion((now) => now + 1);
  }, [load]);
  const look = useCallback(async (seq?: number) => {
    if (!latest.current) return;
    const sync = await api.news(seq);
    if (sync.changed !== latest.current.sync.changed) arrived.current = sync.changed;
    put((now) => ({ ...now, sync: { ...sync, changed: now.sync.changed } }));
    await showNews();
  }, [put, showNews]);
  // Firestore says when there is news, so nobody keeps asking. Without it, one look each time the person comes back.
  const ready = !!state;
  useEffect(() => {
    if (!ready) return;
    let stop: (() => void) | null = null, starting = false, gone = false, again = 0;
    const later = () => { clearTimeout(again); again = window.setTimeout(start, 30_000); };
    const start = async () => {
      if (stop || starting || gone || document.hidden) return;
      starting = true;
      try {
        await look();
        const { on, kept } = latest.current!.sync, { pass } = on && kept !== false ? await api.pass() : { pass: null };
        if (pass) {
          const { listen } = await import("./listen"), end = await listen(pass, (seq) => { look(seq).catch(() => {}); }, () => { stop = null; later(); });
          if (gone) end(); else stop = end;
        }
      } catch { later(); }
      starting = false;
    };
    start();
    document.addEventListener("visibilitychange", start); addEventListener("online", start);
    return () => { gone = true; clearTimeout(again); stop?.(); document.removeEventListener("visibilitychange", start); removeEventListener("online", start); };
  }, [ready, look]);
  // What could not go up is tried again until it does.
  const stuck = !!state?.sync.retry;
  useEffect(() => { if (!stuck) return; const timer = setInterval(() => look().catch(() => {}), 30_000); return () => clearInterval(timer); }, [stuck, look]);
  useEffect(() => { const change = () => setRoute(readRoute()); addEventListener("hashchange", change); return () => removeEventListener("hashchange", change); }, []);

  // Every edit is saved on its own, one request at a time, always with the newest version of what changed.
  const flush = useCallback(async () => {
    const jobs = queue.current;
    if (jobs.busy || jobs.halted) return;
    jobs.busy = true;
    try {
      while (jobs.dirty.size) {
        const key = [...jobs.dirty][0], [kind, id] = key.split(":");
        jobs.dirty.delete(key); jobs.sending = key;
        const list = LISTS[kind as Kind], find = () => latest.current![list].find((other) => other.id === id), saved = ({ rev }: { rev: number }) => { touched.current.touch(key); put((now) => ({ ...now, [list]: now[list].map((other) => (other.id === id ? { ...other, rev } : other)) })); };
        try {
          // The answer of the last one never came. The same again is taken as the same, and says its version now.
          const unsure = jobs.unsure.get(key);
          if (unsure) { saved(await send(kind as Kind, unsure)); jobs.unsure.delete(key); }
          const item = find();
          if (!item) continue;
          jobs.unsure.set(key, item);
          saved(await send(kind as Kind, item)); jobs.unsure.delete(key);
        } catch (error) {
          if (error instanceof Refused) jobs.unsure.delete(key);
          jobs.dirty.add(key); jobs.halted = true; setClash(error instanceof Refused && error.status === 409);
          throw error;
        } finally { jobs.sending = ""; }
      }
      setStatus("saved");
      // On a computer it goes up after it is saved, and the page only learns here if that failed.
      if (latest.current!.sync.on && !latest.current!.web) look(0).catch(() => {});
    } catch (error) { setStatus("failed"); setProblem(messageOf(error)); }
    jobs.busy = false;
    showNews();
  }, [put, look, showNews]);
  const save = useCallback((key: string) => {
    queue.current.dirty.add(key); touched.current.touch(key);
    if (!autoNow.current) { setStatus("unsaved"); return; }
    setStatus("saving"); clearTimeout(queue.current.timer); queue.current.timer = window.setTimeout(flush, 350);
  }, [flush]);
  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => { if (queue.current.dirty.size || queue.current.busy) { if (autoNow.current) flush(); event.preventDefault(); } };
    addEventListener("beforeunload", leave);
    return () => removeEventListener("beforeunload", leave);
  }, [flush]);
  const saveFlow = useCallback((id: string, flow: Flow) => { put((now) => { const flows = now.flows.map((other) => (other.id === id ? { ...other, ...dress(flow, now.members) } : other)); return { ...now, flows, projects: now.projects.map((project) => live(project, flows)) }; }); save(`flow:${id}`); }, [put, save]);
  const saveProject = useCallback((project: Project) => { put((now) => ({ ...now, projects: now.projects.map((other) => (other.id === project.id ? { ...dressProject(project, now.members), rev: other.rev } : other)) })); save(`project:${project.id}`); }, [put, save]);
  /** Always over the project as it is now: whoever asks may have waited for an answer, and something else changed meanwhile. */
  const editProject = useCallback((id: string, change: (project: Project) => Project) => { const now = latest.current?.projects.find((other) => other.id === id); const next = now && change(now); if (next && next !== now) saveProject(next); }, [saveProject]);
  /** Only the text of that flow comes from its page. */
  const saveView = useCallback((view: View) => editProject(view.id, (now) => (follows(now, view.flow) ? withPlace(now, view.flow, view) : now)), [editProject]);
  const putLesson = (lesson: Lesson) => { touched.current.touch(`lesson:${lesson.id}`); put((now) => ({ ...now, lessons: [...now.lessons.filter((other) => other.id !== lesson.id), lesson].sort((a, b) => a.addedAt.localeCompare(b.addedAt)) })); };
  /** Before something that also changes what may be edited here, what is still on its way goes first. False when it could not go. */
  const settle = async () => { clearTimeout(queue.current.timer); while (queue.current.busy) await new Promise((done) => setTimeout(done, 50)); await flush(); return !queue.current.dirty.size; };
  const team: TeamActions = {
    edit: (id, patch) => { put((now) => withMembers(now, now.members.map((member) => (member.id === id ? { ...member, ...patch } : member)))); save(`member:${id}`); },
    add: async (given) => { const made = await api.createMember(given); touched.current.touch(`member:${made.id}`); put((now) => withMembers(now, [...now.members, made])); return made; },
    // Flows and projects change with it, so what is still on its way goes first.
    remove: async (id) => { if (!await settle()) return; await api.removeMember(id); touched.current.touch(`member:${id}`); put((now) => withMembers(now, now.members.filter((member) => member.id !== id))); setVersion((now) => now + 1); await load(); },
    teach: async (member, text, project) => putLesson(await api.teach(member, text, project)),
    change: async (lesson) => putLesson(await api.saveLesson(lesson)),
    forget: async (id) => { await api.forget(id); touched.current.touch(`lesson:${id}`); put((now) => ({ ...now, lessons: now.lessons.filter((lesson) => lesson.id !== id) })); },
  };
  const decide = (id: string, decision: Decision) => decideInOrder(decision, {
    auto: () => autoNow.current, unsaved: () => queue.current.dirty.size > 0, busy: () => queue.current.busy, stop: () => clearTimeout(queue.current.timer), flush,
    send: () => api.decide(id, decision), reload: async () => { setVersion((now) => now + 1); await load(); },
  });
  const saveNow = () => { clearTimeout(queue.current.timer); setStatus("saving"); flush(); };
  const retry = () => { queue.current.halted = false; setClash(false); setProblem(""); if (queue.current.dirty.size) saveNow(); else load(); };
  // What is on screen goes over the other version, which is what the person just chose.
  const keepMine = async () => {
    try {
      const fresh = await api.state(), { dirty } = queue.current;
      put((now) => ({ ...now, ...Object.fromEntries(Object.entries(LISTS).map(([kind, list]) => [list, (now[list] as Item[]).map((item) => (dirty.has(`${kind}:${item.id}`) ? { ...item, rev: (fresh[list] as Item[]).find((other) => other.id === item.id)?.rev ?? item.rev } : item))])) }) as State);
      retry();
    } catch (error) { setProblem(messageOf(error)); }
  };
  const discard = () => { queue.current.dirty.clear(); queue.current.unsure.clear(); queue.current.halted = false; touched.current.clear(); setClash(false); setStatus(""); setVersion((now) => now + 1); load(); };
  const choose = async (id: string, use: boolean) => { try { await api.settleKept(id, use); setVersion((now) => now + 1); await load(); } catch (error) { setProblem(messageOf(error)); } };
  const tellTexts = async (on: boolean) => { try { await api.texts(on); await load(); } catch (error) { setProblem(messageOf(error)); } };
  const setAuto = (on: boolean) => { autoNow.current = on; setAutoState(on); localStorage.setItem(AUTO, on ? "on" : "off"); if (on && queue.current.dirty.size) saveNow(); };
  const saving: Saving = { status, auto, setAuto, save: saveNow, discard };

  const top = (tab: string, web: boolean) => (
    <header className="top">
      <strong className="brand">Toscanini</strong>
      <nav aria-label="Main">
        {(["projects", "flows", "history", "team", "skills"] as const).map((page) => <a key={page} className="pill" href={`#/${page}`} aria-current={tab === page ? "page" : undefined}>{{ projects: "Projects", flows: "Flows", history: "History", team: "Team", skills: "Skills" }[page]}</a>)}
      </nav>
      {/* Nothing of the account is saved on its own, so only what is still on its way shows there. */}
      {tab === "account" && (!status || status === "saved") ? <span className="space" /> : <SaveState saving={saving} full />}
      {web && <a className="pill" href="#/account" aria-current={tab === "account" ? "page" : undefined}>Account</a>}
    </header>
  );
  if (!state && problem && route.page === "account") return <>{top("account", true)}<Account maker={maker} /></>;
  if (!state) return <main className="page">{problem ? <><h1>Studio could not open</h1><p className="problem">{problem}</p><button className="solid" onClick={load}>Try again</button></> : <p className="quiet">Opening…</p>}</main>;
  const { project, flow } = opened({ ...route, place: route.task }, state.flows, state.projects);
  const onFlow = route.page === "flow" || !!project, tab = project ? "projects" : onFlow ? "flows" : route.page === "project" || (route.page === "account" && !state.web) ? "projects" : route.page;
  const go = (hash: string) => { location.hash = hash; };
  return (
    <>
      {top(tab, state.web)}
      {state.web && !state.sync.kept && <div className="bar"><span>This is a trial. What you change here is not kept yet, and does not reach your computer.</span></div>}
      {!state.web && state.sync.problem && <div className="bar"><span>Not synced with the web: {state.sync.problem}. Everything is safe on this computer.</span></div>}
      <TextsNotice state={state} choose={tellTexts} />
      {problem && <div className="bar bad" role="alert"><span>{problem}</span>{clash ? <><button type="button" className="outline" onClick={keepMine}>Keep mine</button><button type="button" className="outline" onClick={discard}>Use the other one</button></> : <><button type="button" className="outline" onClick={retry}>Try again</button><button type="button" className="outline" onClick={discard}>Reload</button></>}</div>}
      {state.kept.map((item) => <div key={item.id} className="bar" role="status"><span>{item.name} was changed here on {new Date(item.at).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}, and somewhere else at the same time. The other version is in use now.</span><button type="button" className="outline" onClick={() => choose(item.id, true)}>Use the one from here</button><button type="button" className="outline" onClick={() => choose(item.id, false)}>Keep the other one</button></div>)}
      {state.problems.map((item) => <div key={item.name} className="bar bad"><span>{item.name} could not be opened: {item.message}.{state.folder && ` The file is still in ${state.folder}.`}</span></div>)}
      {onFlow && flow ? <FlowPage key={`${project?.id ?? ""}/${flow.id}`} version={version} team={team} saving={saving} state={state} flow={flow} project={project} onFlow={saveFlow} onView={saveView} onType={(id, type) => editProject(id, (now) => turnOn(now, type))} reload={load} go={go} />
        : route.page === "flows" ? <Flows state={state} settle={settle} reload={load} go={go} /> : route.page === "team" ? <Team state={state} id={route.id} team={team} saving={saving} onFlow={saveFlow} go={go} /> : route.page === "skills" ? <Skills state={state} id={route.id} go={go} /> : route.page === "history" ? <History state={state} project={route.id} task={route.task} go={go} reload={load} decide={decide} /> : tab === "account" ? <Account maker={maker} /> : <Projects state={state} settle={settle} reload={load} onProject={editProject} />}
    </>
  );
}

type PageProps = { version: number; team: TeamActions; saving: Saving; state: State; flow: SavedFlow; project: View | null; onFlow: (id: string, flow: Flow) => void; onView: (view: View) => void; /** Turns a new type of work on in a project. */ onType: (project: string, type: string) => void; reload: () => Promise<void>; go: (hash: string) => void };
export function FlowPage({ version, team, saving, state, flow, project: home, onFlow, onView, onType, reload, go }: PageProps) {
  // A flow made only for one project is edited as it is, so there is nothing to compare it with.
  const project = flow.project ? null : home;
  const Drawing = usePhone() ? Column : Canvas;
  // One panel at a time: an agent or a step.
  const [shown, setShown] = useState<{ agent?: string | null; step?: string | null }>({});
  const selected = shown.agent ?? null, stepId = shown.step ?? null;
  const setSelected = (agent: string | null) => setShown({ agent }), setStepId = (step: string | null) => setShown({ step });
  const [adding, setAdding] = useState<Place | null>(null);
  const [dialog, setDialog] = useState<"" | "settings" | "apply" | "update" | "publish" | "validate" | "blocks">("");
  const [typeId, setTypeId] = useState(""); // the type of work whose flow is on screen
  const [typeDialog, setTypeDialog] = useState<"" | "new" | "edit">("");
  const [sample, setSample] = useState<Sample | null>(null);
  const [running, setRunning] = useState(-1);
  const [past, setPast] = useState<(Flow | View)[]>([]);

  useEffect(() => { setPast([]); }, [version]);

  const doc = useMemo(() => (project ? applyChanges(project.base, project.changes) : bare(flow)), [project, flow]);
  const current = useRef({ doc, project });
  current.current = { doc, project };
  const areas = [...new Set(home?.areas.map((area) => area.technology) ?? [])];
  // A type with another flow in the project is not here, so it can only be deleted after Projects brings it back, which asks about its changes.
  const types = doc.types.filter((item) => !home?.types || home.types.includes(item.id));
  const type = types.find((item) => item.id === typeId) ?? null;
  // The types of a project are the ones of its main flow, so in a flow only for some of them there is nothing to add or delete.
  const ownTypes = !project && home?.main !== false;
  // Without a simulation, only the chosen type of work and the project's own technologies decide who is out.
  const known = home ? areas : null;
  const sampled = sample && ["src/other.txt", ...FILE_KINDS.filter((kind) => sample.changes.includes(kind.id)).map((kind) => kind.sample)];
  const task: Task = sample
    ? { type: doc.types.some((item) => item.id === sample.type) ? sample.type : null, technologies: sample.technology ? [sample.technology] : known, files: sampled, places: home && !sample.technology ? everywhere(home.areas, sampled) : undefined }
    : { type: type?.id ?? null, technologies: known, files: null, places: home ? everywhere(home.areas, null) : undefined };
  const simulate = (on: boolean) => { setRunning(-1); setSample(on ? { type: type?.id ?? types[0]?.id ?? "", technology: home ? "" : state.projects[0]?.areas[0]?.technology ?? "laravel", changes: [] } : null); };
  const trySample = (part: Partial<Sample>) => { setRunning(-1); setSample((now) => now && { ...now, ...part }); };
  const chosen = findAgent(doc, selected) ?? null;

  const lastEdit = useRef({ at: 0, id: "" });
  const store = (next: Flow | View, remember = true) => {
    const before = current.current.project ?? current.current.doc;
    // Typing is one step back, not one per letter.
    const typing = document.activeElement?.matches("input:not([type=checkbox]), textarea") ? document.activeElement.getAttribute("aria-label") ?? document.activeElement.id : "";
    const merge = typing && typing === lastEdit.current.id && Date.now() - lastEdit.current.at < 1500;
    lastEdit.current = { at: Date.now(), id: typing };
    if (remember && !merge) setPast((list) => [...list.slice(-49), before]);
    setRunning(-1);
    if (current.current.project) onView(next as View); else onFlow(flow.id, next as Flow);
  };
  const edit = (change: (now: Flow) => Flow, remember = true) => {
    const { doc: now, project: mine } = current.current;
    const next = change(now);
    if (same(next, now)) return;
    store(mine ? { ...mine, changes: diff(mine.base, next) } : next, remember);
  };
  const update = () => { if (project) store({ ...project, ...follow(project, flow) }); setDialog(""); };
  /** What a project is asked before it takes the newest text of this flow. */
  const leaves = (view: View) => { const now = state.projects.find(({ id }) => id === view.id); return now ? leavingOnUpdate(now, view, flow, state.flows) : ""; };
  const undo = () => { const last = past.at(-1); if (!last) return; setPast(past.slice(0, -1)); store(undone(current.current.project ?? current.current.doc, last), false); };

  useEffect(() => {
    if (running < 0) return;
    if (running >= doc.steps.length) { const end = setTimeout(() => setRunning(-1), 1800); return () => clearTimeout(end); }
    const skip = !joining(doc.steps[running], task).length;
    const next = setTimeout(() => setRunning(running + 1), skip ? 150 : 1000);
    return () => clearTimeout(next);
  }, [running, doc]);

  const followers = usesOf(flow, state.projects), shared = sharedFlows(state.flows);
  const behind = followers.filter((other) => isBehind(other, flow));
  const late = project && isBehind(project, flow);
  const count = project ? countChanges(project.changes) : 0;
  const kept = project && late ? clashes(project, flow) : [];
  const everyone = doc.steps.flatMap((step) => { const inside = joining(step, task); return step.agents.map((agent) => ({ agent, joins: inside.includes(agent), why: reason(doc, step, agent, task) })); });
  const step = doc.steps[running];
  const caption = running < 0 ? "" : step ? `${step.name}: ${listed(joining(step, task).map((agent) => agent.name)) || (step.agents.length || !step.approval ? "nobody for this task" : "")}${step.approval && (joining(step, task).length || !step.agents.length) ? `${step.agents.length ? ", then it" : "it"} waits for your OK` : ""}` : "Ready for the PR";
  const look = [...notes(doc), ...techNotes(doc, home ? areas : null, state.catalog.skills)], twins = repeated(doc), open = doc.steps.find((item) => item.id === stepId);
  const techs = home ? areas : techsOf(doc), name = !project ? flow.name : `${project.name} ${project.main ? "flow" : flow.name}`;

  return (
    <main className={chosen || open ? "flow with-panel" : "flow"}>
      <div className="desk">
        <div className="tools">
          <label className="which"><Face face={doc.icon} color={doc.color} size={30} />
            <select aria-label="Which flow" value={home ? placeHref(home) : `#/flow/${flow.id}`} onChange={(event) => go(event.target.value)}>
              {flow.project && !home && <option value={`#/flow/${flow.id}`}>{flow.name}</option>}
              <optgroup label="Flows">{shared.map((other) => <option key={other.id} value={`#/flow/${other.id}`}>{other.name}</option>)}</optgroup>
              {state.projects.length > 0 && <optgroup label="Projects">{state.projects.flatMap(views).map((other) => <option key={placeHref(other)} value={placeHref(other)}>{placeName(other)}</option>)}</optgroup>}
            </select></label>
          {!project && <button type="button" className="outline" onClick={() => setDialog("settings")}>Name and icon</button>}
          <button type="button" className="outline" onClick={() => setDialog("blocks")}>{backWords(doc).button}</button>
          {home && areas.map((id) => <Tech key={id} id={id} />)}
          {project ? <span>Follows <a href={`#/flow/${flow.id}`}>{flow.name}</a>{count > 0 && <>, with {count} {count === 1 ? "change" : "changes"} only here <button type="button" className="link" onClick={() => store({ ...project, changes: NO_CHANGES })}>Undo them all</button></>}</span>
            : <span className="quiet">{usedBy(flow, state.projects)}</span>}
          <span className="space" />
          <button type="button" className="outline" disabled={!past.length} onClick={undo}><Icon name="undo" size={12} />Undo</button>
          <button type="button" className="outline" aria-pressed={!!sample} onClick={() => simulate(!sample)}>Simulate a task</button>
          <button type="button" className="outline" onClick={() => setDialog("validate")}>Validate my flow</button>
          <button type="button" className="outline" onClick={() => setDialog("publish")}>Share</button>
        </div>
        {!sample && <div className="tools types" role="group" aria-label="Type of work">
          <span className="quiet">Flow for</span>
          {[{ id: "", name: "Any work" }, ...types].map((item) => <button key={item.id} type="button" className="chip" aria-pressed={item.id === (type?.id ?? "")} onClick={() => setTypeId(item.id)}>{item.name}</button>)}
          {ownTypes && <button type="button" className="chip dashed" onClick={() => setTypeDialog("new")}><Icon name="plus" />Type of work</button>}
          {type && <><span>Switch agents on or off for {type.name}. Steps and order are the same for every type.</span>
            {project ? <a href={`#/flow/${flow.id}`}>Types are edited in the shared flow</a> : !ownTypes ? <a href={`#/project/${home!.id}`}>Types are edited in the main flow</a> : <button type="button" className="link" onClick={() => setTypeDialog("edit")}>Rename or delete</button>}</>}
        </div>}
        {sample && <section className="simulation" aria-label="Simulation">
          <div className="row"><strong>Simulation</strong><span>Same flow, nothing is changed or run. See who would join</span>
            {types.length > 0 && <><span>a</span><select aria-label="Which type of work" value={task.type ?? ""} onChange={(event) => trySample({ type: event.target.value })}>{!task.type && <option value="">task</option>}{types.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></>}
            <span>in</span>
            <select aria-label="In which technology" value={sample.technology} onChange={(event) => trySample({ technology: event.target.value })}>{home && <option value="">all of {home.name}</option>}{(home ? areas : [...new Set([...techsOf(doc), ...techChoices(state.projects)])]).map((id) => <option key={id} value={id}>{techName(id)}</option>)}</select>
            <span>that changes</span>
            <div className="chips" role="group" aria-label="What it changes">{FILE_KINDS.map((kind) => { const on = sample.changes.includes(kind.id); return <button key={kind.id} type="button" className="chip" aria-pressed={on} onClick={() => trySample({ changes: on ? sample.changes.filter((id) => id !== kind.id) : [...sample.changes, kind.id] })}>{kind.label}</button>; })}</div>
            <button type="button" className="outline" disabled={!doc.steps.length} onClick={() => setRunning(running < 0 ? 0 : -1)}>{running < 0 ? "Play the order" : "Stop"}</button>
            <span className="quiet" aria-live="polite">{caption}</span>
            <button type="button" className="round" aria-label="Close the simulation" onClick={() => simulate(false)}><Icon name="close" size={12} /></button></div>
          <div className="who-joins">{[true, false].map((joins) => { const group = everyone.filter((item) => item.joins === joins); return <div key={String(joins)}><h3>{joins ? `Joins (${group.length})` : `Stays out (${group.length})`}</h3><ul>{group.map(({ agent, why }) => <li key={agent.id}><button type="button" className="link" onClick={() => setSelected(agent.id)}>{agent.name}</button> {why}</li>)}</ul></div>; })}</div>
          <p className="quiet">To change who joins, click an agent and edit When it joins.</p>
        </section>}
        {!project && behind.length > 0 && <div className="bar"><span>Your changes are in this flow, but not in {listed(behind.map((other) => other.name))} yet.</span><button type="button" className="blue" onClick={() => setDialog("apply")}>Apply to projects</button></div>}
        {project && late && <div className="bar"><span>The shared flow has changes: {listed(news(project.base, flow))}.{kept.length > 0 && ` This project keeps its own version of ${listed(kept)}.`}</span><button type="button" className="blue" onClick={() => (leaves(project) ? setDialog("update") : update())}>Update this project</button></div>}
        <Drawing zoomable flow={doc} project={project} task={task} running={running} type={sample ? null : type} onSwitch={(id, on) => edit((now) => { const agent = findAgent(now, id); return agent && type ? switchType(now, agent, type.id, on) : now; })} selected={chosen?.id ?? null} openStep={open?.id ?? null} onSelect={setSelected} onAdd={setAdding}
          onMove={(id, where) => edit((now) => { const agent = findAgent(now, id); return agent ? place(now, agent, where) : now; })}
          onMode={(item) => edit((now) => patchStep(now, item.id, { mode: item.mode === "together" ? "pick-one" : "together" }))}
          onStep={setStepId} onMoveStep={(id, gap) => edit((now) => moveStep(now, id, gap))} />
        {twins.map((twin) => <div key={twin.id} className="tools"><span>There is more than one step called {twin.name}.</span><button type="button" className="outline" onClick={() => edit((now) => joinSteps(now, twin.name))}>Join them</button><button type="button" className="link" onClick={() => setStepId(twin.id)}>Rename one</button></div>)}
        {look.length > 0 && <div className="tools"><span className="quiet">Worth a look</span>{look.map((note) => (note.agent ? <button key={note.agent + note.text} type="button" className="link" onClick={() => setSelected(note.agent)}>{note.text}</button> : <span key={note.text}>{note.text}</span>))}</div>}
        <div className="tools bench" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const id = event.dataTransfer.getData("text/plain"); edit((now) => { const agent = findAgent(now, id); return agent ? place(now, agent, { bench: true }) : now; }); }}>
          <span className="quiet">On the bench</span>
          {doc.bench.map((agent) => <button key={agent.id} type="button" draggable className="chip agent dashed" title="Drag into the flow, or click to open" onDragStart={(event) => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", agent.id); }} onClick={() => setSelected(agent.id)}><Face face={agent.face} color={agent.color} size={20} />{agent.name}</button>)}
          {!doc.bench.length && <span className="quiet">nobody</span>}
        </div>
      </div>
      {chosen && <AgentPanel key={chosen.id} team={team} home={home} saving={saving} state={state} flow={doc} project={project} technologies={areas} agent={chosen} onEdit={edit} onStep={setStepId} onClose={() => setSelected(null)}
        onReset={() => { if (!project) return; const { [chosen.id]: _, ...agents } = project.changes.agents; store({ ...project, changes: { ...project.changes, agents } }); }} />}
      {open && <StepPanel key={open.id} flow={doc} step={open} saving={saving} onEdit={edit} onAgent={setSelected} onClose={() => setStepId(null)} />}
      {typeDialog && <TypeDialog flow={doc} type={typeDialog === "edit" ? type : null} onClose={() => setTypeDialog("")}
        onSave={(name, like) => { const next = typeDialog === "edit" && type ? renameType(doc, type.id, name) : addType(doc, name, like); edit(() => next); if (typeDialog === "new") { const { id } = next.types.at(-1)!; setTypeId(id); if (home) onType(home.id, id); } setTypeDialog(""); }}
        onDelete={() => { if (type) edit((now) => removeType(now, type.id)); setTypeId(""); setTypeDialog(""); }} />}
      {adding && <AddAgent type={sample ? null : type} state={state} flow={doc} where={adding} technologies={techs} onClose={() => setAdding(null)} onEmpty={(gap, name) => { edit((now) => addStep(now, gap, name)); setAdding(null); }} onDone={(next, id) => { edit(() => next); setAdding(null); setSelected(id); }} />}
      {dialog === "settings" && <FlowSettings flow={doc} blocked={whyKept(flow, state.flows, state.projects)} onClose={() => setDialog("")} onEdit={(patch) => edit((now) => ({ ...now, ...patch }))} onDelete={async () => { await api.removeFlow(flow.id); go("#/flows"); await reload(); }} />}
      {/* The first choice has nothing to go back to, so it is no step of undo. */}
      {dialog === "blocks" && <BlocksDialog flow={doc} shared={project ? flow : null} onClose={() => setDialog("")} onEdit={(patch) => edit((now) => ({ ...now, ...patch }), (Object.keys(patch) as (keyof typeof patch)[]).every((key) => doc[key] !== undefined))} />}
      {dialog === "apply" && <ApplyDialog flow={flow} projects={behind} leaves={leaves} onClose={() => setDialog("")} onApply={(ids) => { behind.filter((other) => ids.includes(other.id)).forEach((other) => onView({ ...other, ...follow(other, flow) })); setDialog(""); }} />}
      {dialog === "update" && project && late && <Leaving title={`Update ${project.name}?`} action="Update" texts={[leaves(project)]} onYes={update} onStay={() => setDialog("")} />}
      {dialog === "validate" && <ValidateDialog flow={doc} home={home} name={name} onClose={() => setDialog("")} />}
      {dialog === "publish" && <PublishDialog flow={doc} members={state.members} name={name} onClose={() => setDialog("")} />}
    </main>
  );
}
