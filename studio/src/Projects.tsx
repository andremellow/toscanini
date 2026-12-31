import { Fragment, useEffect, useId, useState } from "react";
import { api, type Activity, type FoundFolder, type State, type Repository } from "./api";
import { Faces, Leaving } from "./FlowDialogs";
import { NewFlow, Tech } from "./Flows";
import { chooseFlow, countChanges, hasOwnChanges, insideOf, isBehind, leaving, letGo, listed, missesFlow, moveMain, oneFlow, placeHref, runs, sharedFlows, TECH_PATTERN, techChoices, techId, techName, takenAway, theirFlows, upToDate, viewFor, views, whatWaits, type Area, type FolderTests, type Project, type SavedFlow, type View, type WorkType } from "./model";
import { Confirm, Dialog, Face, messageOf, Problem, NOT_SENT } from "./ui";

export const ago = (at: string) => { const minutes = Math.round((Date.now() - Date.parse(at)) / 60_000); return Number.isNaN(minutes) ? "" : minutes < 1 ? "now" : minutes < 60 ? `${minutes} min ago` : minutes < 1440 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} d ago`; };

type Edit = (id: string, change: (project: Project) => Project) => void;

/** Who uses Toscanini on this computer, and with what. A project gets here from its own folder, not from a form. */
export function Projects({ state, settle, reload, onProject }: { state: State; settle: () => Promise<boolean>; reload: () => Promise<void>; onProject: Edit }) {
  const [activity, setActivity] = useState<Activity>({});
  const [found, setFound] = useState<FoundFolder[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [looks, setLooks] = useState(0); // a new number asks again at once what each project runs
  useEffect(() => {
    if (state.web) return;
    const look = () => { if (!document.hidden) api.activity().then(setActivity, () => {}); };
    look();
    const timer = setInterval(look, 5000);
    return () => clearInterval(timer);
  }, [state.web, state.projects.length, looks]);
  const behind = missesFlow(Object.values(activity).map(({ repository }) => repository), state.flows);
  useEffect(() => { if (behind) reload(); }, [behind, activity, reload]);
  useEffect(() => {
    if (state.web) return;
    // A project started in a terminal shows up when the person comes back to this window.
    const look = () => { if (!document.hidden) api.found().then((result) => setFound(result.folders), () => {}); };
    const back = () => { if (!document.hidden) { reload(); look(); } };
    look();
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [state.web, state.projects.length, reload]);
  const bring = async (folder: FoundFolder) => {
    setBusy(true); setProblem("");
    try { const { areas, name, path } = await api.inspect(folder.path); await api.createProject({ name, path, areas }); await reload(); } catch (error) { setProblem(messageOf(error)); }
    setBusy(false);
  };
  return (
    <main className="page">
      <h1>Projects</h1>
      {state.web ? <p className="lead">{state.projects.length ? "The projects of your computers. What you change here counts there from the next task on." : <>To see your projects here, run <code>toscanini login</code> on your computer.</>}</p> : <p className="lead">The projects on this computer that use Toscanini. To start one, run <code>toscanini init</code> inside its folder and it shows up here. What you change here counts from the next task on.</p>}
      <Problem>{problem}</Problem>
      <ul className="projects">{state.projects.map((project) => <Row key={project.id} state={state} project={project} now={activity[project.id]} settle={settle} reload={async () => { await reload(); setLooks((now) => now + 1); }} onProject={onProject} />)}</ul>
      {found.length > 0 && <section className="well found"><h3>Toscanini is installed here too</h3><p className="quiet">Bring them in to choose their flow. Nothing changes in the folder.</p>
        <ul>{found.map((folder) => <li key={folder.path}><span><strong>{folder.name}</strong> <span className="quiet path">{folder.path}</span></span><button type="button" className="outline" disabled={busy} aria-label={`Bring in ${folder.name}`} onClick={() => bring(folder)}>Bring in</button></li>)}</ul></section>}
      {state.web && state.sync.kept && <p className="quiet foot-note"><a href="/auth/computers">Your computers</a> that are connected to this account.</p>}
      {!state.web && <p className="quiet foot-note">Studio keeps everything in {state.folder}, on this computer{state.sync.on ? <>, and the same in the account of {state.sync.email}: <a href={state.sync.address}>{state.sync.address?.replace("https://", "")}</a></> : <>. To use it on the web too, run <code>toscanini login</code></>}.</p>}
    </main>
  );
}

/** What a project has of its own in a flow, and what it did not take yet. */
function notesOf(view: View, flow: SavedFlow | undefined, shared = "") {
  const changed = flow?.project ? 0 : countChanges(view.changes);
  return [changed ? `${changed} ${changed === 1 ? "change" : "changes"} only here` : shared, flow && isBehind(view, flow) ? "the shared one has something new" : ""].filter(Boolean).join(", and ");
}

export function Row({ state, project, now, settle, reload, onProject }: { state: State; project: Project; now?: Activity[string]; settle: () => Promise<boolean>; reload: () => Promise<void>; onProject: Edit }) {
  const [open, setOpen] = useState<"" | "edit" | "new">("");
  const [newFor, setNewFor] = useState<WorkType | null>(null); // the type of work that a new flow is for, or null for the main one
  const [split, setSplit] = useState(false); // the person asked for a flow for each type. Nothing is saved until they choose one.
  const [turned, setTurned] = useState(false); // then the button they pressed is gone, and what took its place gets the focus
  const [moving, setMoving] = useState<{ title: string; action: string; change: (project: Project) => Project } | null>(null);
  const [dropping, setDropping] = useState(false); // the person is asked about what waits
  const [taking, setTaking] = useState<Repository | null>(null); // the repository's flows, while the person is asked about what is only here
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const flowOf = (id: string) => state.flows.find((other) => other.id === id), flow = flowOf(project.flow), shared = sharedFlows(state.flows), own = state.flows.filter((other) => other.project === project.id);
  const all = views(project), [main] = all, running = runs(main, state.flows), changed = hasOwnChanges(project), waiting = whatWaits(project, state.flows);
  const techs = [...new Set(project.areas.map((area) => area.technology))], types = running.types, on = types.filter(({ id }) => !project.types || project.types.includes(id)), off = types.filter((type) => !on.includes(type));
  const many = split || all.length > 1;
  /** Asks first when a flow that was changed only here leaves the project. */
  const move = (title: string, action: string, change: (project: Project) => Project) => { if (leaving(project, change(project), state.flows)) setMoving({ title, action, change }); else onProject(project.id, change); };
  const use = (type: WorkType | null, next: SavedFlow) => (type ? move(`Move ${type.name} to ${next.name} in ${project.name}?`, "Move", (now) => chooseFlow(now, type.id, next)) : move(`Move ${project.name} to ${next.name}?`, "Move", (now) => moveMain(now, next)));
  const choose = (type: WorkType | null, id: string) => {
    // The rows stay while the person chooses, also when the last type goes back to the main flow.
    if (type) setSplit(true);
    if (id === "new") { setNewFor(type); setOpen("new"); return; }
    if (id === "off" && type) { move(`Turn off ${type.name} in ${project.name}?`, "Turn off", (now) => chooseFlow(now, type.id, null)); return; }
    const next = flowOf(id);
    if (next) use(type, next);
  };
  const join = () => { setSplit(false); setTurned(true); if (project.types || all.length > 1) move(`Use one flow for everything in ${project.name}?`, "Use one flow", oneFlow); };
  const picker = (type: WorkType | null, value: string) => (
    <select id={`flow-${project.id}${type ? `-${type.id}` : ""}`} aria-label={type ? `Flow for ${type.name} in ${project.name}` : `Flow of ${project.name}`} autoFocus={turned && (!type || type === types[0])} value={value} onChange={(event) => choose(type, event.target.value)}>
      {value !== "off" && !flowOf(value) && <option value={value}>Its flow is gone</option>}
      <optgroup label="Shared">{shared.map((other) => <option key={other.id} value={other.id}>{other.name}</option>)}</optgroup>
      <optgroup label={`Only for ${project.name}`}>{own.map((other) => <option key={other.id} value={other.id}>{other.name}</option>)}<option value="new">+ New flow, only here…</option></optgroup>
      {type && <option value="off" disabled={on.length === 1 && on[0] === type}>Not used here</option>}</select>);
  const theirs = now?.repository, inRepository = theirs && theirFlows(theirs);
  const take = async (choice: Repository) => { setTaking(null); setBusy(true); setProblem(""); try { await api.useRepository(project.id, choice); } catch (error) { setProblem(messageOf(error)); } await reload(); setBusy(false); };
  // What was just edited counts too, so it goes first, and what would be replaced is asked again.
  const ask = async (seen: Repository) => {
    setBusy(true); setProblem("");
    try {
      if (!await settle()) throw new Error(NOT_SENT);
      const fresh = (await api.activity())[project.id]?.repository;
      if (fresh && (changed || fresh.replaces.length)) setTaking(fresh); else if (fresh) return await take({ ...fresh, mark: seen.mark }); else await reload();
    } catch (error) { setProblem(messageOf(error)); }
    setBusy(false);
  };
  return (
    <li>
      <div><strong>{project.name}</strong><span className="quiet path">{project.path || (state.web ? "" : "On another computer")}</span>
        {!now ? null : now.missing ? <span className="problem">The folder is not there anymore</span> : now.last ? <span>{now.last.role.replace(/[-_]/g, " ")}: {now.last.state} <span className="quiet">{ago(now.last.at)}</span></span> : <span className="quiet">{now.installed ? "No tasks yet" : "Toscanini is not installed here"}</span>}
        {now?.last && <a href={`#/history/${project.id}`} aria-label={`History of ${project.name}`}>History</a>}
        <button type="button" className="link" aria-label={`Edit ${project.name}`} onClick={() => setOpen("edit")}>Name, folders and tests</button></div>
      <div className={many ? "uses many-flows" : "uses"}>
        {many ? <><span>Flows</span><div className="row"><span>Main: <a href={placeHref(main)}>{running.name}</a></span><button type="button" className="link" aria-label={`Use one flow for everything in ${project.name}`} onClick={join}>Use one flow for everything</button></div>
          {types.map((type) => { const view = viewFor(project, type.id), used = on.includes(type), note = used && notesOf(view, flowOf(view.flow)); return <Fragment key={type.id}><label htmlFor={`flow-${project.id}-${type.id}`}>{type.name}</label><div className="row">{picker(type, used ? view.flow : "off")}{used && <a className="outline" href={placeHref(view)} aria-label={`Open the flow for ${type.name} in ${project.name}`}>Open</a>}{note && <span className="quiet">{note}</span>}</div></Fragment>; })}
          <span /><p className="quiet">Your coding agent picks the type when a task starts. You can correct it.</p></>
        : <><label htmlFor={`flow-${project.id}`}>Flow</label>
          <div className="row"><Face face={running.icon} color={running.color} size={28} />{picker(null, project.flow)}
            <a className="outline" href={placeHref(main)} aria-label={`Open the flow of ${project.name}`}>Open</a>
            <span className="quiet">{flow?.project ? "Only for this project" : notesOf(main, flow, "Shared")}</span></div>
          {types.length > 0 && <><span>Work</span><div className="row"><span>All types {off.length > 0 && `but ${listed(off.map((type) => type.name))} `}use this flow</span><button type="button" className="link" aria-label={`Different flow for a type in ${project.name}`} onClick={() => { setSplit(true); setTurned(true); }}>Different flow for a type</button></div></>}</>}
        {waiting && <><span>Waiting</span><div className="row"><span className="quiet">{waiting.text}</span><button type="button" className="link" aria-label={`Discard what waits in ${project.name}`} onClick={() => setDropping(true)}>Discard</button></div></>}
        {theirs && inRepository && <><span>Repository</span><div className="row"><span>Its repository runs {inRepository.map((one, at) => <Fragment key={at}>{one.before}{one.flow && upToDate(one, state.flows) ? <a href={`#/flow/${one.flow}`}>{one.name}</a> : one.name}{one.after}</Fragment>)}</span><button type="button" className="outline" disabled={busy} aria-label={`Use it here, in ${project.name}`} onClick={() => ask(theirs)}>Use it here</button></div></>}
        {now?.unused && <><span /><Problem>{`Changed by hand in .toscanini/flows/types.json: ${now.unused.join(" ")}`}</Problem></>}
        {problem && <><span /><Problem>{problem}</Problem></>}
        <span>Technology</span><div className="chips">{techs.map((id) => <Tech key={id} id={id} />)}{!techs.length && <span className="quiet">None chosen</span>}<button type="button" className="link" aria-label={`Change the technologies of ${project.name}`} onClick={() => setOpen("edit")}>Change</button></div>
        {!many && <><span /><Faces flow={running} /></>}
      </div>
      {open === "edit" && <EditProject project={project} away={takenAway(project, state.flows)} onClose={() => setOpen("")} onSave={(edits) => { onProject(project.id, (now) => ({ ...now, ...edits })); setOpen(""); }} onRemove={async () => { await api.removeProject(project.id); await reload(); }} />}
      {open === "new" && <NewFlow state={state} project={viewFor(project, newFor?.id)} type={newFor} from={{ start: "copy" }} reload={reload} onClose={() => setOpen("")} onDone={(made) => { setOpen(""); use(newFor, made); }} />}
      {taking && <Dialog title={`Move ${project.name} to ${theirFlows(taking).map((one) => one.before + one.name + one.after).join("")}?`} onClose={() => setTaking(null)}>{changed && <p>What was changed only in {project.name} does not come along. What the repository does not have stays in Studio, in another flow only for it.</p>}{taking.replaces.length > 0 && <><p>What the repository says takes the place of this:</p><ul>{taking.replaces.map((text) => <li key={text}>{text}</li>)}</ul></>}<div className="row foot"><button type="button" className="solid" onClick={() => take(taking)}>Move</button><button type="button" className="outline" onClick={() => setTaking(null)}>Stay</button></div></Dialog>}
      {moving && <Leaving title={moving.title} action={moving.action} texts={[leaving(project, moving.change(project), state.flows)]} onYes={() => { setMoving(null); onProject(project.id, moving.change); }} onStay={() => setMoving(null)} />}
      {dropping && waiting && <Confirm title={`Discard what waits in ${project.name}?`} action="Discard" onClose={() => setDropping(false)} onYes={() => { setDropping(false); onProject(project.id, letGo); }}>The changes made only in {project.name}, in {waiting.names}, are gone for good. Nothing else changes.</Confirm>}
    </li>
  );
}

/** The name as it is typed, and its id for who saves it. */
function TechName({ label, value, onChange }: { label: string; value: string; onChange: (id: string) => void }) {
  const [text, setText] = useState(value === "other" ? "" : techName(value)), [shown, setShown] = useState(value), id = useId();
  // A row that was taken out leaves its place to the next one.
  if (shown !== value) { setShown(value); if ((techId(text) || "other") !== value) setText(value === "other" ? "" : techName(value)); }
  return <><input {...TECH_PATTERN} aria-label={label} placeholder="Which? Any name works" list={id} maxLength={60} autoCapitalize="off" autoCorrect="off" spellCheck={false} value={text} onChange={(event) => { setText(event.target.value); onChange(techId(event.target.value) || "other"); }} onBlur={() => { if (value !== "other") setText(techName(value)); }} /><datalist id={id}>{techChoices([]).map((one) => <option key={one} value={techName(one)} />)}</datalist></>;
}

function Areas({ areas, onChange }: { areas: Area[]; onChange: (areas: Area[]) => void }) {
  return (
    <div className="areas">
      {areas.map((area, at) => <div key={at} className="row"><input className="mono" aria-label="Folder inside the project" value={area.dir} onChange={(event) => onChange(areas.with(at, { ...area, dir: event.target.value }))} /><TechName label={`Technology of ${area.dir}`} value={area.technology} onChange={(technology) => onChange(areas.with(at, { ...area, technology }))} /><button type="button" className="link" aria-label={`Remove ${area.dir}`} onClick={() => onChange(areas.toSpliced(at, 1))}>Remove</button></div>)}
      <button type="button" className="link" onClick={() => onChange([...areas, { dir: areas.length ? "" : "/", technology: "other" }])}>Add a technology</button>
    </div>
  );
}

function TestsBy({ tests, onChange }: { tests: FolderTests[] | undefined; onChange: (tests: FolderTests[]) => void }) {
  const list = tests ?? [];
  return (
    <div className="areas">
      <p className="quiet">{tests ? "Toscanini runs these where a flow says to run the project's tests. Leave the command empty where there are no tests." : "Your coding agent says how they run, in its next task here. You can also write it yourself."}</p>
      {list.map((test, at) => <div key={at} className="row"><input className="mono" aria-label="Folder of these tests" value={test.dir} onChange={(event) => onChange(list.with(at, { ...test, dir: event.target.value }))} /><input className="mono" spellCheck={false} autoCapitalize="off" autoCorrect="off" maxLength={1000} aria-label={`Test command of ${test.dir}`} placeholder="No tests" value={test.command} onChange={(event) => onChange(list.with(at, { ...test, command: event.target.value }))} /><button type="button" className="link" aria-label={`Remove the tests of ${test.dir}`} onClick={() => onChange(list.toSpliced(at, 1))}>Remove</button></div>)}
      <button type="button" className="link" onClick={() => onChange([...list, { dir: list.length ? "" : "/", command: "" }])}>Add a test command</button>
    </div>
  );
}

function EditProject({ project, away, onClose, onSave, onRemove }: { project: Project; away: string; onClose: () => void; onSave: (edits: Pick<Project, "name" | "areas" | "tests">) => void; onRemove: () => Promise<void> }) {
  const [name, setName] = useState(project.name);
  const [areas, setAreas] = useState(project.areas);
  const [tests, setTests] = useState(project.tests);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState("");
  const places = (tests ?? []).map(({ dir }) => dir.trim().replace(/^(\.?\/+)+|\/+$/g, "")), twice = new Set(places).size !== places.length;
  if (asking) return <Confirm title={`Take ${project.name} out of Studio?`} action="Take out" onClose={() => setAsking(false)} onYes={() => { setAsking(false); onRemove().catch((error) => setProblem(messageOf(error))); }}>The folder stays as it is. {away} So does what your team learned only there.</Confirm>;
  return (
    <Dialog title={project.name} onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); onSave({ name: name.trim(), areas: areas.map((area) => ({ ...area, dir: insideOf(project.path, area.dir) })), ...(tests ? { tests: tests.map((test) => ({ dir: insideOf(project.path, test.dir), command: test.command.trim() })) } : {}) }); }}>
        <label className="stack">Name<input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} /></label>
        <h3>Technologies, by folder</h3><Areas areas={areas} onChange={setAreas} />
        <h3>Tests, by folder</h3><TestsBy tests={tests} onChange={setTests} />
        <Problem>{problem || (twice ? "Two test commands are for the same folder. Join them with &&, or change one folder." : "")}</Problem>
        <div className="row foot"><button className="solid" disabled={!name.trim() || twice}>Save</button><span className="space" /><button type="button" className="link" onClick={() => setAsking(true)}>Take out of Studio</button></div>
      </form>
    </Dialog>
  );
}
