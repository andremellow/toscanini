import { useState } from "react";
import { api, type Incoming, type State } from "./api";
import { FacePicker } from "./Face";
import { Faces } from "./FlowDialogs";
import { agentsOf, bare, beside, condition, flowHref, listed, mapAgents, runs, runsThere, sharedFlows, skillsOf, techName, techsOf, typesOf, whole, whoUses, type Flow, type Member, type Project, type SavedFlow, type WorkType } from "./model";
import { Canvas } from "./Canvas";
import { Column } from "./Column";
import { Confirm, Dialog, Face, Icon, messageOf, NOT_SENT, Problem, showPicked, usePhone } from "./ui";

const count = (many: number, word: string) => `${many} ${word}${many === 1 ? "" : "s"}`;

/** What a flow does, before anyone opens or copies it: who runs in each step, when, and what stops the task. */
export function FlowPeek({ flow: given, members = [], scripts }: { flow: Flow; members?: Member[]; scripts?: string[] }) {
  const flow = mapAgents(given, (agent) => whole(agent, members)), agents = agentsOf(flow), inside = flow.steps.flatMap((step) => step.agents), techs = techsOf(flow);
  const blocks = inside.flatMap((agent) => agent.rules).filter((rule) => rule.level === "block").length;
  const skills = [...new Set(agents.flatMap(skillsOf).map(({ skill }) => (skill.repo ? `${skill.title} (${skill.repo})` : skill.title)))];
  if (!flow.steps.length) return <p className="quiet">An empty line from Task to PR. You put in every step and agent.</p>;
  return (
    <div className="peek">
      {flow.about && <p>{flow.about}</p>}
      <p className="quiet">{count(inside.length, "agent")} in {count(flow.steps.length, "step")}. {count(blocks, "rule")} can stop the task.</p>
      {techs.length > 0 && <div className="chips"><span>Has something special for</span>{techs.map((id) => <Tech key={id} id={id} />)}</div>}
      <ol>
        {flow.steps.map((step) => (
          <li key={step.id}><h3>{step.name}{step.agents.length > 1 && <span className="quiet"> {step.mode === "pick-one" ? "only the one that fits each folder" : step.agents.filter((agent) => agent.edits).length > 1 ? "one after the other" : "at the same time"}</span>}</h3>
            {step.agents.map((agent) => { const when = [condition(agent) && `if ${condition(agent)}`, typesOf(flow, agent)].filter(Boolean).join(", "); return (
              <div key={agent.id} className="peek-agent"><Face face={agent.face} color={agent.color} size={26} /><p><strong>{agent.name}</strong>{when && <span className="when">{when}</span>}{agent.edits && <span className="when">edits files</span>}<br />{agent.about || agent.instructions.split("\n")[0].slice(0, 160) || "Nothing to follow yet"}</p></div>); })}
            {[step, ...step.agents].flatMap((one) => (["before", "after"] as const).flatMap((side) => (beside(one[side]) ? [<p key={`${one.id} ${side}`} className="aside">{side === "before" ? "Before" : "After"} {one.name}: {beside(one[side])}</p>] : [])))}
            {step.approval && <p className="stops">{step.agents.length ? "Then it waits for your OK" : "It waits for your OK"}</p>}
            {!step.agents.length && <p className="quiet">Nobody yet</p>}</li>
        ))}
      </ol>
      {flow.bench.length > 0 && <p className="quiet">On the bench: {listed(flow.bench.map((agent) => agent.name))}.</p>}
      {skills.length > 0 && <p className="quiet">Skills: {skills.join(", ")}.</p>}
      {[...flow.steps, ...agents].some((one) => runsThere(one.before).length || runsThere(one.after).length) && <p className="quiet">Toscanini runs those tests and commands during a task, after you allow each one on that computer.</p>}
      {scripts && <p className="quiet">{scripts.length ? `The repository has ${count(scripts.length, "script")}: ${scripts.slice(0, 5).join(", ")}${scripts.length > 5 ? "…" : ""}. They are not copied.` : "No scripts."} Nothing runs when you bring it in.</p>}
    </div>
  );
}
export const Tech = ({ id }: { id: string }) => <span className="tech"><Face face={id} size={18} />{techName(id)}</span>;

const nothing = () => {};
/** The drawing of a flow, only to look at. What scrolls is outside the part that cannot be used, so all of it can be reached. */
export function FlowDrawing({ flow, onClose }: { flow: Flow; onClose: () => void }) {
  const Drawing = usePhone() ? Column : Canvas;
  return (
    <Dialog title={flow.name} full onClose={onClose}>
      <div className="drawing" role="img" tabIndex={0} aria-label={`From Task to PR: ${flow.steps.map((step) => `${step.name}${step.agents.length ? ` with ${listed(step.agents.map((agent) => agent.name))}` : ""}`).join(", then ")}`}>
        <div inert><Drawing flow={flow} project={null} task={{ type: null, technologies: null, files: null }} running={-1} type={null} selected={null} onSwitch={nothing} onSelect={nothing} onAdd={nothing} onMove={nothing} onMode={nothing} onStep={nothing} onMoveStep={nothing} /></div>
      </div>
    </Dialog>
  );
}

type Start = "blank" | "small" | "complete" | "copy" | "community" | "import";
export type NewFlowStart = { start: Start; id?: string };
const STARTS: [Start, string, string][] = [["small", "Small Team", "Three agents, to start"], ["complete", "Toscanini Flow", "The complete one"], ["blank", "From scratch", "An empty flow"], ["copy", "Copy one of yours", "A separate copy"], ["community", "From the community", "Ready for one technology"]];

/** The one place where flows are made. With `project`, the new flow is only for that project, and with `type`, for that type of work there. */
export function NewFlow({ state, from, project, type, reload, onClose, onDone }: { state: State; from: NewFlowStart; project?: Pick<Project, "id" | "name" | "flow" | "base" | "changes">; type?: WorkType | null; reload: () => Promise<void>; onClose: () => void; onDone: (flow: SavedFlow) => void }) {
  const own: { id: string; flow: Flow }[] = [...(project ? [{ id: `project:${project.id}`, flow: { ...runs(project, state.flows), name: `${project.name} today${type ? `, for ${type.name}` : ""}` } }] : []), ...sharedFlows(state.flows).map((flow) => ({ id: flow.id, flow }))];
  const [start, setStart] = useState(from.start);
  const [copied, setCopied] = useState((from.start === "copy" && from.id) || own[0].id);
  const [shared, setShared] = useState((from.start === "community" && from.id) || (state.community[0]?.id ?? ""));
  const [incoming, setIncoming] = useState<Incoming | null>(null);
  const [link, setLink] = useState("");
  const [typed, setTyped] = useState<string | null>(null);
  const [look, setLook] = useState<{ face?: string; color?: string } | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const run = async (work: () => Promise<void>) => { setBusy(true); setProblem(""); try { await work(); } catch (error) { setProblem(messageOf(error)); } setBusy(false); };
  const source: Flow | null = start === "blank" ? { ...state.ready.complete, name: "", about: "", origin: "", steps: [], bench: [] } : start === "small" || start === "complete" ? state.ready[start]
    : start === "copy" ? own.find((item) => item.id === copied)?.flow ?? null : start === "community" ? state.community.find((item) => item.id === shared)?.flow ?? null : incoming?.flow ?? null;
  const free = (name: string) => { const taken = own.map(({ flow }) => flow.name.toLowerCase()); let next = name; for (let n = 2; taken.includes(next.toLowerCase()); n += 1) next = `${name} ${n}`; return next; };
  const name = typed ?? (project ? `${project.name}${type ? ` ${type.name}` : ""} flow` : !source ? "" : start === "copy" ? free(`${source.name} copy`) : free(source.name));
  const icon = look?.face ?? source?.icon ?? "path", color = look?.color ?? source?.color ?? "#1A1A1A";
  const pick = (next: Start) => { setStart(next); setProblem(""); };
  const read = (file: File) => run(async () => { setIncoming(null); let value: unknown; try { value = JSON.parse(await file.text()); } catch { throw new Error("This file is not a flow"); } setIncoming(await api.checkFlow(value)); });
  return (
    <Dialog title={project ? `A flow only for ${project.name}${type ? `, for ${type.name}` : ""}` : "New flow"} wide onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); if (source && name.trim()) run(async () => { const made = await api.createFlow({ ...bare(source), name: name.trim(), icon, color }, project?.id); await reload(); onDone(made); }); }}>
        <div className="starts" role="group" aria-label="Start from">{STARTS.map(([id, title, about]) => <button key={id} type="button" className="card" aria-pressed={start === id} onClick={() => pick(id)}><strong>{title}</strong><span className="quiet">{about}</span></button>)}</div>
        <div className="row which-one">
          {start === "copy" && <select aria-label="Which of yours" value={copied} onChange={(event) => setCopied(event.target.value)}>{own.map((item) => <option key={item.id} value={item.id}>{item.flow.name}</option>)}</select>}
          {start === "community" && <><select aria-label="Which community flow" value={shared} onChange={(event) => setShared(event.target.value)}>{state.community.map((item) => <option key={item.id} value={item.id}>{item.flow.name}</option>)}</select><span className="quiet">Made by Toscanini. Nobody else has shared a flow yet.</span></>}
          {start === "import" ? <><input aria-label="Flow link" value={link} onChange={(event) => setLink(event.target.value)} placeholder="github.com/owner/flow" /><button type="button" className="outline" disabled={busy || !link.trim()} onClick={() => run(async () => { setIncoming(null); setIncoming(await api.flowOnGitHub(link)); })}>{busy ? "Looking…" : "Look inside"}</button><label className="file">or a file <input type="file" accept=".json,application/json" onChange={(event) => { const file = event.target.files?.[0]; if (file) read(file); }} /></label></>
            : <><span className="space" /><button type="button" className="link" onClick={() => pick("import")}>Bring one from a link or a file</button></>}
        </div>
        <Problem>{problem}</Problem>
        <div className="well look-inside" tabIndex={0} aria-label="What this flow does">{source ? <FlowPeek flow={source} members={state.members} scripts={start === "import" ? incoming!.scripts : undefined} /> : <p className="quiet">What the flow does will show here before you bring it in.</p>}</div>
        <div className="row foot"><button type="button" className="face-button plain" aria-label="Choose an icon" title="Choose an icon" onClick={() => setDrawing(true)}><Face face={icon} color={color} size={36} /></button><input aria-label="Name of the flow" maxLength={80} value={name} onChange={(event) => setTyped(event.target.value)} placeholder="My flow" /><button className="solid" disabled={busy || !source || !name.trim()}>{project ? "Create and use here" : "Create flow"}</button></div>
      </form>
      {drawing && <Dialog title="Icon of the flow" onClose={() => setDrawing(false)}><FacePicker face={icon} color={color} onChange={(patch) => setLook((now) => ({ ...now, ...patch }))} /></Dialog>}
    </Dialog>
  );
}

/** Name, icon and what it is for. Changes are saved as they are made, like everything else in the flow. */
export function FlowSettings({ flow, users, last, onEdit, onDelete, onClose }: { flow: Flow; users: string[]; last: boolean; onEdit: (patch: Partial<Flow>) => void; onDelete: () => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(flow.name);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState("");
  const blocked = users.length ? `${listed(users)} ${users.length > 1 ? "use" : "uses"} it. Give ${users.length > 1 ? "them" : "it"} another flow in Projects first, then you can delete this one.` : last ? "It is your only flow, so it stays." : "";
  if (asking) return <Confirm title={`Delete ${flow.name}?`} action="Delete" onClose={() => setAsking(false)} onYes={() => { setAsking(false); onDelete().catch((error) => setProblem(messageOf(error))); }}>Its {count(agentsOf(flow).length, "agent")} and everything you wrote for them go with it.</Confirm>;
  return (
    <Dialog title="This flow" onClose={onClose}>
      <label className="stack">Name<input maxLength={80} value={name} onChange={(event) => { setName(event.target.value); if (event.target.value.trim()) onEdit({ name: event.target.value }); }} /></label>
      <label className="stack">What it is for<textarea rows={2} maxLength={1000} value={flow.about} onChange={(event) => onEdit({ about: event.target.value })} placeholder="iPhone apps, with a design review before the PR" /></label>
      <FacePicker face={flow.icon} color={flow.color} onChange={({ face, color }) => onEdit({ ...(face ? { icon: face } : {}), ...(color ? { color } : {}) })} />
      <Problem>{problem}</Problem>
      <div className="row">{blocked ? <span className="quiet">{blocked}</span> : <button type="button" className="link" onClick={() => setAsking(true)}>Delete this flow</button>}</div>
    </Dialog>
  );
}

type Shown = { kind: "mine" | "community"; id: string };
export function Flows({ state, settle, reload, go }: { state: State; settle: () => Promise<boolean>; reload: () => Promise<void>; go: (hash: string) => void }) {
  const mine = sharedFlows(state.flows), owned = state.flows.filter((flow) => flow.project);
  const [shown, setShown] = useState<Shown>({ kind: "mine", id: mine[0]?.id ?? "" });
  const [making, setMaking] = useState<NewFlowStart | null>(null);
  const [drawn, setDrawn] = useState<Flow | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const saved = shown.kind === "mine" ? state.flows.find((flow) => flow.id === shown.id) : undefined, community = shown.kind === "community" ? state.community.find((item) => item.id === shown.id) : undefined;
  const flow = saved ?? community?.flow;
  const share = async (id: string) => { setBusy(true); setProblem(""); try { if (!await settle()) throw new Error(NOT_SENT); await api.shareFlow(id); await reload(); } catch (error) { setProblem(messageOf(error)); } setBusy(false); };
  const card = (kind: Shown["kind"], id: string, item: Flow, { note, changed = [] }: { note: string; changed?: ReturnType<typeof whoUses>["changed"] }) => (
    <div key={id}><div className="with-look"><button type="button" className="card flow-card" aria-pressed={shown.kind === kind && shown.id === id} onClick={() => { setShown({ kind, id }); setProblem(""); showPicked(); }}><Face face={item.icon} color={item.color} size={36} /><span><strong>{item.name}</strong>{note && <span className="quiet">{note}</span>}<Faces flow={item} /></span></button><button type="button" className="round look" aria-label={`See the drawing of ${item.name}`} title="See the drawing" onClick={() => setDrawn(item)}><Icon name="flow" size={16} /></button></div>
      {changed.map((one) => <p key={one.href} className="only-there">{!note && "Used by "}<a href={one.href}>{one.name}</a>{one.text}</p>)}</div>);
  return (
    <main className="page two">
      <section>
        <div className="title"><h1>Flows</h1><button type="button" className="solid" onClick={() => setMaking({ start: "small" })}>New flow</button></div>
        <p className="quiet">Each type of work in a project uses one flow. Choose them in <a href="#/projects">Projects</a>.</p>
        <h3 className="list-name">Yours</h3><div className="cards">{mine.map((item) => card("mine", item.id, item, whoUses(item, state.projects)))}</div>
        {owned.length > 0 && <><h3 className="list-name">Only for one project</h3><div className="cards">{owned.map((item) => card("mine", item.id, item, whoUses(item, state.projects)))}</div></>}
        <h3 className="list-name">Community</h3><p className="quiet">Made by Toscanini, each for one technology. Flows from other people will be here too.</p><div className="cards">{state.community.map((item) => card("community", item.id, item.flow, { note: item.example ? "Example" : `By ${item.by}` }))}</div>
      </section>
      <section className="reader" aria-live="polite">
        {flow ? <>
          <div className="reader-head"><Face face={flow.icon} color={flow.color} size={44} /><h2>{flow.name}</h2></div>
          <div className="row">{saved ? <><button type="button" className="solid" onClick={() => go(flowHref(saved, state.projects))}>Open</button>{saved.project ? <button type="button" className="outline" disabled={busy} onClick={() => share(saved.id)}>Use in other projects</button> : <button type="button" className="outline" onClick={() => setMaking({ start: "copy", id: saved.id })}>Copy</button>}</> : <button type="button" className="solid" onClick={() => setMaking({ start: "community", id: community!.id })}>Use this flow</button>}</div>
          {saved?.project && <p className="quiet">Then every project can use it. What you change in it later reaches each one with "Update this project".</p>}
          <Problem>{problem}</Problem>
          <FlowPeek flow={flow} members={state.members} />
        </> : <p className="quiet">Pick a flow to see what it does.</p>}
      </section>
      {drawn && <FlowDrawing flow={drawn} onClose={() => setDrawn(null)} />}
      {making && <NewFlow state={state} from={making} reload={reload} onClose={() => setMaking(null)} onDone={(made) => go(`#/flow/${made.id}`)} />}
    </main>
  );
}
