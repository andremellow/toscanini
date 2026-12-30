import { useEffect, useId, useState } from "react";
import { api, type Activity, type FoundFolder, type State, type Repository } from "./api";
import { Faces } from "./FlowDialogs";
import { NewFlow, Tech } from "./Flows";
import { bare, countChanges, insideOf, isBehind, NO_CHANGES, runs, sharedFlows, TECH_PATTERN, techChoices, techId, techName, takenAway, upToDate, type Area, type FolderTests, type Project, type SavedFlow } from "./model";
import { Confirm, Dialog, Face, messageOf, Problem, NOT_SENT } from "./ui";

export const ago = (at: string) => { const minutes = Math.round((Date.now() - Date.parse(at)) / 60_000); return Number.isNaN(minutes) ? "" : minutes < 1 ? "now" : minutes < 60 ? `${minutes} min ago` : minutes < 1440 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} d ago`; };

/** Who uses Toscanini on this computer, and with what. A project gets here from its own folder, not from a form. */
export function Projects({ state, settle, reload, onProject }: { state: State; settle: () => Promise<boolean>; reload: () => Promise<void>; onProject: (project: Project) => void }) {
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
  // A flow that came while this page was open. Without it here, its link would lead to another one.
  const behind = Object.values(activity).some(({ repository }) => !!repository?.flow && !upToDate(repository, state.flows));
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

function Row({ state, project, now, settle, reload, onProject }: { state: State; project: Project; now?: Activity[string]; settle: () => Promise<boolean>; reload: () => Promise<void>; onProject: (project: Project) => void }) {
  const [open, setOpen] = useState<"" | "edit" | "new">("");
  const [moving, setMoving] = useState<SavedFlow | null>(null);
  const [taking, setTaking] = useState<Repository | null>(null); // the repository's flow, while the person is asked about what is only here
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const flow = state.flows.find((other) => other.id === project.flow), shared = sharedFlows(state.flows), own = state.flows.filter((other) => other.project === project.id);
  const changed = flow?.project ? 0 : countChanges(project.changes), running = runs(project, state.flows);
  const techs = [...new Set(project.areas.map((area) => area.technology))], types = project.types ?? running.types.map((type) => type.id);
  // Another flow means another base, so a project's own changes would not fit it anymore.
  const move = (next: SavedFlow) => { setMoving(null); onProject({ ...project, flow: next.id, base: bare(next), changes: NO_CHANGES }); };
  const choose = (id: string) => { if (id === "new") { setOpen("new"); return; } const next = state.flows.find((other) => other.id === id); if (next) { if (changed) setMoving(next); else move(next); } };
  const theirs = now?.repository;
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
  const toggle = (id: string) => { const next = running.types.map((type) => type.id).filter((other) => (other === id ? !types.includes(id) : types.includes(other))); onProject({ ...project, types: next.length === running.types.length ? null : next }); };
  return (
    <li>
      <div><strong>{project.name}</strong><span className="quiet path">{project.path || (state.web ? "" : "On another computer")}</span>
        {!now ? null : now.missing ? <span className="problem">The folder is not there anymore</span> : now.last ? <span>{now.last.role.replace(/[-_]/g, " ")}: {now.last.state} <span className="quiet">{ago(now.last.at)}</span></span> : <span className="quiet">{now.installed ? "No tasks yet" : "Toscanini is not installed here"}</span>}
        {now?.last && <a href={`#/history/${project.id}`} aria-label={`History of ${project.name}`}>History</a>}
        <button type="button" className="link" aria-label={`Edit ${project.name}`} onClick={() => setOpen("edit")}>Name, folders and tests</button></div>
      <div className="uses">
        <label htmlFor={`flow-${project.id}`}>Flow</label>
        <div className="row"><Face face={running.icon} color={running.color} size={28} /><select id={`flow-${project.id}`} value={flow?.id ?? ""} onChange={(event) => choose(event.target.value)}>
          {!flow && <option value="">Its flow is gone</option>}
          <optgroup label="Shared">{shared.map((other) => <option key={other.id} value={other.id}>{other.name}</option>)}</optgroup>
          <optgroup label={`Only for ${project.name}`}>{own.map((other) => <option key={other.id} value={other.id}>{other.name}</option>)}<option value="new">+ New flow, only here…</option></optgroup></select>
          <a className="outline" href={`#/project/${project.id}`} aria-label={`Open the flow of ${project.name}`}>Open</a>
          <span className="quiet">{flow?.project ? "Only for this project" : `${changed ? `${changed} ${changed === 1 ? "change" : "changes"} only here` : "Shared"}${flow && isBehind(project, flow) ? ", and the shared one has something new" : ""}`}</span></div>
        {theirs && <><span>Repository</span><div className="row"><span>Its repository runs {upToDate(theirs, state.flows) ? <a href={`#/flow/${theirs.flow}`}>{theirs.name}</a> : theirs.name}</span><button type="button" className="outline" disabled={busy} aria-label={`Use ${theirs.name} here, in ${project.name}`} onClick={() => ask(theirs)}>Use it here</button></div></>}
        {problem && <><span /><Problem>{problem}</Problem></>}
        <span>Work</span><div className="chips" role="group" aria-label={`Types of work in ${project.name}`}>{running.types.map((type) => { const on = types.includes(type.id); return <button key={type.id} type="button" className="chip" aria-pressed={on} disabled={on && types.length === 1} title={on && types.length === 1 ? "Keep at least one" : undefined} onClick={() => toggle(type.id)}>{type.name}</button>; })}</div>
        <span>Technology</span><div className="chips">{techs.map((id) => <Tech key={id} id={id} />)}{!techs.length && <span className="quiet">None chosen</span>}<button type="button" className="link" aria-label={`Change the technologies of ${project.name}`} onClick={() => setOpen("edit")}>Change</button></div>
        <span /><Faces flow={running} />
      </div>
      {open === "edit" && <EditProject project={project} away={takenAway(project, state.flows)} onClose={() => setOpen("")} onSave={(next) => { onProject(next); setOpen(""); }} onRemove={async () => { await api.removeProject(project.id); await reload(); }} />}
      {open === "new" && <NewFlow state={state} project={project} from={{ start: "copy" }} reload={reload} onClose={() => setOpen("")} onDone={(made) => { setOpen(""); move(made); }} />}
      {taking && <Dialog title={`Move ${project.name} to ${taking.name}?`} onClose={() => setTaking(null)}>{changed > 0 && <p>The changes made only in {project.name} do not come along. They stay in Studio, in another flow only for it.</p>}{taking.replaces.length > 0 && <><p>What the repository says takes the place of this:</p><ul>{taking.replaces.map((text) => <li key={text}>{text}</li>)}</ul></>}<div className="row foot"><button type="button" className="solid" onClick={() => take(taking)}>Move</button><button type="button" className="outline" onClick={() => setTaking(null)}>Stay</button></div></Dialog>}
      {moving && <Dialog title={`Move ${project.name} to ${moving.name}?`} onClose={() => setMoving(null)}><p>The changes made only in {project.name} do not come along.</p><div className="row foot"><button type="button" className="solid" onClick={() => move(moving)}>Move</button><button type="button" className="outline" onClick={() => setMoving(null)}>Stay</button></div></Dialog>}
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

function EditProject({ project, away, onClose, onSave, onRemove }: { project: Project; away: string; onClose: () => void; onSave: (project: Project) => void; onRemove: () => Promise<void> }) {
  const [name, setName] = useState(project.name);
  const [areas, setAreas] = useState(project.areas);
  const [tests, setTests] = useState(project.tests);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState("");
  const places = (tests ?? []).map(({ dir }) => dir.trim().replace(/^(\.?\/+)+|\/+$/g, "")), twice = new Set(places).size !== places.length;
  if (asking) return <Confirm title={`Take ${project.name} out of Studio?`} action="Take out" onClose={() => setAsking(false)} onYes={() => { setAsking(false); onRemove().catch((error) => setProblem(messageOf(error))); }}>The folder stays as it is. {away} So does what your team learned only there.</Confirm>;
  return (
    <Dialog title={project.name} onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); onSave({ ...project, name: name.trim(), areas: areas.map((area) => ({ ...area, dir: insideOf(project.path, area.dir) })), ...(tests ? { tests: tests.map((test) => ({ dir: insideOf(project.path, test.dir), command: test.command.trim() })) } : {}) }); }}>
        <label className="stack">Name<input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} /></label>
        <h3>Technologies, by folder</h3><Areas areas={areas} onChange={setAreas} />
        <h3>Tests, by folder</h3><TestsBy tests={tests} onChange={setTests} />
        <Problem>{problem || (twice ? "Two test commands are for the same folder. Join them with &&, or change one folder." : "")}</Problem>
        <div className="row foot"><button className="solid" disabled={!name.trim() || twice}>Save</button><span className="space" /><button type="button" className="link" onClick={() => setAsking(true)}>Take out of Studio</button></div>
      </form>
    </Dialog>
  );
}
