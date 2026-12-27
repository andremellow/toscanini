import { useEffect, useRef, useState } from "react";
import { TechSelect } from "./AddAgent";
import { api, type State } from "./api";
import { FacePicker } from "./Face";
import { apart, asMember, backTo, CLUES, findAgent, fileKind, FILE_KINDS, intoNewStep, listed, nudge, patchAgent, patchStep, place, rejectProblem, rejectStep, removeAgent, setWhen, skillsFor, stepsBefore, switchType, techName, type Agent, type Flow, type Project, type SkillRef, type When } from "./model";
import { Memory, RuleList, SkillBox, type TeamActions } from "./Teammate";
import { Choices, Confirm, Dialog, Face, Icon, messageOf, SaveState, type Saving } from "./ui";

type Props = { team: TeamActions; home: Project | null; saving: Saving; state: State; flow: Flow; project: Project | null; technologies: string[]; agent: Agent; onEdit: (change: (flow: Flow) => Flow) => void; onReset: () => void; onClose: () => void };
export function AgentPanel({ team, home, saving, state, flow, project, technologies, agent, onEdit, onReset, onClose }: Props) {
  const [tab, setTab] = useState<"memory" | "rules" | "instructions" | "skill">(agent.member ? "memory" : "rules");
  const [technology, setTechnology] = useState<string | null>(null);
  const [joining, setJoining] = useState("");
  const [facing, setFacing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [naming, setNaming] = useState<"" | "new" | "rename">("");
  const [stepName, setStepName] = useState("");
  const [width, grip] = useWidth();
  const set = (patch: Partial<Agent>) => onEdit((now) => patchAgent(now, agent.id, patch));
  const at = flow.steps.findIndex((step) => step.agents.some((other) => other.id === agent.id)), step = flow.steps[at];
  const own = Object.keys(agent.skills);
  const member = state.members.find((other) => other.id === agent.member);
  const shown = skillsFor(agent, technology ? [technology] : own.length || !technologies.length ? [] : technologies);
  const blocks = [...(member?.rules ?? []), ...agent.rules].filter((item) => item.level === "block").length;
  const mine = project?.changes.agents[agent.id], added = project?.changes.added.some((other) => other.id === agent.id);
  const join = async () => { setJoining("busy"); try { const made = await team.add(agent); set(asMember(made)); setTab("memory"); setJoining(""); } catch (error) { setJoining(messageOf(error)); } };
  const files = agent.when.globs ?? [], preset = fileKind(files), wanted = agent.when.technologies ?? [], skips = agent.when.skips ?? [];
  const when = (part: When) => onEdit((now) => { const found = findAgent(now, agent.id); return found ? setWhen(now, found, part) : now; });
  const parts = [skips.length, wanted.length, files.length].filter(Boolean).length, never = flow.types.length > 0 && flow.types.every((type) => skips.includes(type.id));

  const before = stepsBefore(flow, agent), target = rejectStep(flow, agent), wrong = rejectProblem(flow, agent);
  const rejects = wrong ? "nobody knows where the task goes yet" : target ? `the task goes back to ${target.name}` : agent.onReject === "warn" ? "you get a warning and the task moves on" : "the task stops and asks you";
  const joins = state.projects.filter((other) => other.areas.some((area) => wanted.includes(area.technology)));
  const chooseStep = (value: string) => {
    if (value === "new" || value === "rename") { setNaming(value); setStepName(value === "rename" ? step?.name ?? "" : ""); return; }
    setNaming("");
    const target = flow.steps[Number(value)];
    if (target && target !== step) onEdit((now) => place(now, agent, { step: target.id }));
  };
  const nameStep = () => {
    const name = stepName.trim();
    if (!name) return;
    onEdit((now) => (naming === "rename" && step ? patchStep(now, step.id, { name }) : intoNewStep(now, agent, name)));
    setNaming("");
  };

  const where = project ? `in ${project.name}` : "in this flow";

  return (
    <aside className="panel" style={{ "--panel": `${width}px` } as React.CSSProperties} aria-label={`${agent.name} settings`} onKeyDown={(event) => { if (event.key === "Escape" && !document.querySelector("dialog[open]") && !facing && !deleting) onClose(); }}>
      {grip}
      <div className="hero" style={{ background: agent.color }}>
        <button type="button" className="round clear" aria-label="Close panel" onClick={onClose}><Icon name="close" size={12} /></button>
        <div className="who">{member ? <><Face face={agent.face} color={agent.color} size={64} inverted /><div><h2>{agent.name}</h2><p>{agent.about}</p></div></> : <><button type="button" className="face-button" aria-label="Change the icon" title="Change the icon" onClick={() => setFacing(true)}><Face face={agent.face} color={agent.color} size={64} inverted /><small>Change</small></button><div><input className="name" aria-label="Agent name" maxLength={60} value={agent.name} onChange={(event) => set({ name: event.target.value })} /><p>{agent.about || (agent.skill || own.length ? "" : "Follows the instruction you wrote.")}</p></div></>}</div>
        {member && <div className="follows">From your team, the same teammate everywhere. <a href={`#/team/${member.id}`}>Open in Team</a></div>}
        {project && <div className="follows">{added ? `Exists only in ${project.name}.` : mine ? <>Changed in {project.name}. <button type="button" className="link" onClick={onReset}>Back to shared</button></> : `Follows the shared flow. What you change here stays in ${project.name}.`}</div>}

        <SkillBox state={state} who={agent} technology={technology} onTechnology={setTechnology} onChange={member ? undefined : set} />

        <div className="fields">
          <h3 className="wide">When it joins</h3>
          {flow.types.length > 0 && <><span id="types">Work</span><div className="chips" role="group" aria-labelledby="types">
            {flow.types.map((type) => { const on = !skips.includes(type.id); return <button key={type.id} type="button" className="chip on-hero-chip" aria-pressed={on} title={`${on ? "On" : "Off"} for ${type.name}`} onClick={() => onEdit((now) => { const found = findAgent(now, agent.id); return found ? switchType(now, found, type.id, !on) : now; })}>{on && <Icon name="check" />}{type.name}</button>; })}</div></>}
          <span id="technologies">In</span><div className="chips" role="group" aria-labelledby="technologies">
            {wanted.map((id) => <button key={id} type="button" className="chip on-color" aria-label={`Remove ${techName(id)}`} onClick={() => when({ technologies: wanted.filter((other) => other !== id) })}>{techName(id)} <Icon name="close" size={8} /></button>)}
            {!wanted.length && <span>any technology</span>}
            <TechSelect label={wanted.length ? "Technology" : "Only for one"} taken={wanted} onPick={(id) => when({ technologies: [...wanted, id] })} /></div>
          {wanted.length > 0 && <><span /><p className="hint">{wanted.map((id) => `Studio recognizes ${techName(id)} by ${CLUES[id] ?? "what you chose in Projects"}.`).join(" ")} {joins.length ? `Joins in ${listed(joins.map((other) => other.name))}.` : "None of your projects has it."} Wrong? Correct the project in <a href="#/projects">Projects</a>.</p></>}
          <label htmlFor="files">If</label>
          <select id="files" value={files.length ? preset?.id ?? "own" : ""} onChange={(event) => when({ globs: event.target.value === "own" ? ["src/**"] : FILE_KINDS.find((kind) => kind.id === event.target.value)?.globs ?? [] })}><option value="">anything changes</option>{FILE_KINDS.map((kind) => <option key={kind.id} value={kind.id}>{kind.phrase}</option>)}<option value="own">files from my own list change</option></select>
          {files.length > 0 && !preset && <><span /><textarea aria-label="File patterns, one per line" rows={3} className="mono" value={files.join("\n")} onChange={(event) => when({ globs: event.target.value.split("\n") })} /></>}
          {preset && <><span /><p className="hint">Joins when the task touches files like {preset.globs.slice(-3).join(", ")}.</p></>}
          {(never || parts > 1) && <><span /><p className={never ? "hint wrong" : "hint"}>{never ? "Off for every type of work, so it never joins." : "It joins only when all of these are true."}</p></>}
          <h3 className="wide">In the flow</h3>
          <label htmlFor="step">Step</label>
          <select id="step" value={naming || (step ? String(at) : "")} onChange={(event) => chooseStep(event.target.value)}>
            {!step && <option value="">On the bench</option>}
            {flow.steps.map((other, index) => <option key={other.id} value={index}>{`${index + 1}. ${other.name}`}</option>)}
            <option value="new">+ New step…</option>{step && <option value="rename">Rename {step.name}…</option>}
          </select>
          {naming && <><span /><form className="row" onSubmit={(event) => { event.preventDefault(); nameStep(); }}><input autoFocus aria-label={naming === "new" ? "Name of the new step" : "New name of this step"} maxLength={40} value={stepName} onChange={(event) => setStepName(event.target.value)} placeholder="Security" /><button className="on-hero" disabled={!stepName.trim()}>{naming === "new" ? "Create" : "Rename"}</button><button type="button" className="link" onClick={() => setNaming("")}>Cancel</button></form></>}
          <span /><p className="hint">{step ? "A step is a box in the flow. Earlier and Later move this agent to the box beside it." : "A step is a box in the flow."}</p>
          <label htmlFor="edits">It can</label>
          <select id="edits" value={agent.edits ? "yes" : "no"} onChange={(event) => set({ edits: event.target.value === "yes" })}><option value="no">read only</option><option value="yes">edit files</option></select>
          <label htmlFor="reject">If it rejects</label>
          <select id="reject" aria-describedby="reject-hint" value={wrong ? "wrong" : agent.onReject} onChange={(event) => set({ onReject: event.target.value as Agent["onReject"] })}>
            {wrong && <option value="wrong" disabled>{target ? `back to ${target.name}` : "a step that is gone"}</option>}
            {!step && target && <option value={agent.onReject}>back to {target.name}</option>}
            {before.map((other, index) => <option key={other.id} value={backTo(other)}>{`back to ${index + 1}. ${other.name}`}</option>)}
            <option value="ask">stop and ask me</option><option value="warn">warn and move on</option>
          </select>
          {(wrong || (step && !before.length)) && <><span /><p id="reject-hint" className={wrong ? "hint wrong" : "hint"}>{wrong ? `It ${wrong}. Pick another place.` : "This is the first step, so there is nowhere to go back to."}</p></>}
        </div>
        <div className="moves">
          {step ? <><button type="button" disabled={at === 0} title={at ? `Into ${flow.steps[at - 1].name}` : undefined} onClick={() => onEdit((now) => nudge(now, agent.id, -1))}>Earlier</button><button type="button" disabled={at === flow.steps.length - 1} title={flow.steps[at + 1] ? `Into ${flow.steps[at + 1].name}` : undefined} onClick={() => onEdit((now) => nudge(now, agent.id, 1))}>Later</button><button type="button" onClick={() => onEdit((now) => place(now, agent, { bench: true }))}>Send to bench</button></>
            : <button type="button" onClick={() => onEdit((now) => place(now, agent, now.steps.length ? { step: now.steps.at(-1)!.id } : { gap: 0 }))}>Put in the flow</button>}
          {member ? <button type="button" title="It keeps everything it follows, but stops sharing memory with the team" onClick={() => onEdit((now) => { const found = findAgent(now, agent.id); return found ? patchAgent(now, agent.id, apart(found, state.members)) : now; })}>Make it separate</button> : <button type="button" disabled={joining === "busy"} title="Make this the same teammate in every flow, with one memory" onClick={join}>Add to team</button>}
          <button type="button" onClick={() => setDeleting(true)}>Delete</button>
        </div>
        {joining && joining !== "busy" && <p className="hint wrong" role="alert">{joining}</p>}
      </div>

      <div className="below" style={{ background: `${agent.color}1A` }}>
        <Choices label="Agent text" value={tab} options={[...(member ? [["memory", "Memory"] as ["memory", string]] : []), ["rules", "Rules"], ["instructions", "Instructions"], ["skill", "Skill"]]} onChange={setTab} />
        {tab === "rules" && <>
          <p className="quiet">What this agent checks before it lets the task through. If a rule that blocks is broken, {rejects}. One that warns only tells you.</p>
          <h3>{blocks ? `${blocks} ${blocks === 1 ? "thing" : "things"} it won't let through` : "It blocks nothing right now"}</h3>
          {member && <>{member.rules.map((item, index) => <div key={index} className={`rule ${item.level}`}><span>{item.text}</span><span className="level">{{ block: "Blocks", warn: "Warns", off: "Off" }[item.level]}</span></div>)}
            <p className="quiet">{member.rules.length ? "These" : "The rules"} {member.name} brings everywhere are edited in <a href={`#/team/${member.id}`}>Team</a>. The ones below count only {where}.</p></>}
          <RuleList rules={agent.rules} onChange={(rules) => set({ rules })} />
        </>}
        {tab === "memory" && member && <Memory member={member} state={state} team={team} here={home} />}
        {tab === "instructions" && <><h3>What it reads first</h3>{member?.instructions.trim() && <><pre className="theirs">{member.instructions}</pre><p className="quiet">{member.name} brings this everywhere. Edit it in <a href={`#/team/${member.id}`}>Team</a>. What you write below counts only {where}.</p></>}<textarea className="mono tall" aria-label="Instructions" spellCheck={false} value={agent.instructions} onChange={(event) => set({ instructions: event.target.value })} placeholder="Tell this agent what to do." /><p className="quiet">How it should work, in your words. They come before the skill, and a skill update never touches them.</p></>}
        {tab === "skill" && (shown.length ? shown.map((skill) => <SkillText key={skill.id} skill={skill} />) : <p>This agent has no skill{own.length ? " here. Pick a technology above to read its skill." : " yet."}</p>)}
      </div>
      <footer className="panel-foot"><SaveState saving={saving} /></footer>
      {facing && <Dialog title={`Icon of ${agent.name}`} onClose={() => setFacing(false)}><FacePicker face={agent.face} color={agent.color} onChange={set} /></Dialog>}
      {deleting && <Confirm title={`Delete ${agent.name}?`} action="Delete" onClose={() => setDeleting(false)} onYes={() => { setDeleting(false); onClose(); onEdit((now) => removeAgent(now, agent.id)); }}>{project && !added ? `It leaves the flow of ${project.name} only. The shared flow keeps it.` : member ? `${member.name} stays in your team and in the other flows.` : "Its skill choice, instructions and rules go with it."} If you may want it later, send it to the bench instead.</Confirm>}
    </aside>
  );
}

/** The panel's width, dragged by its edge or moved with the arrow keys. The browser remembers it. */
function useWidth(): [number, React.ReactNode] {
  const NARROW = 352, KEY = "toscanini.panel";
  const [width, setWidth] = useState(() => Number(localStorage.getItem(KEY)) || NARROW);
  const start = useRef<{ x: number; width: number } | null>(null);
  const resize = (to: number) => { const next = Math.round(Math.max(NARROW, Math.min(innerWidth * 0.6, to))); setWidth(next); localStorage.setItem(KEY, String(next)); };
  return [width, <div className="grip" role="separator" aria-orientation="vertical" aria-label="Panel width" aria-valuenow={width} aria-valuemin={NARROW} aria-valuemax={Math.round(innerWidth * 0.6)} tabIndex={0} title="Drag to make the panel wider. Double-click to go back."
    onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); start.current = { x: event.clientX, width }; }}
    onPointerMove={(event) => { if (start.current) resize(start.current.width + start.current.x - event.clientX); }}
    onPointerUp={() => { start.current = null; }} onPointerCancel={() => { start.current = null; }} onDoubleClick={() => resize(NARROW)}
    onKeyDown={(event) => { const by = { ArrowLeft: 24, ArrowRight: -24 }[event.key]; if (by) { event.preventDefault(); resize(width + by); } }} />];
}

export function SkillText({ skill }: { skill: SkillRef }) {
  const [text, setText] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let current = true;
    setText(null); setProblem("");
    api.skillText(skill).then((result) => current && setText(result.text), (error) => current && setProblem(messageOf(error)));
    return () => { current = false; };
  }, [skill.id]); // the id names the exact skill and version
  return <article className="skill-text"><h3>{skill.title}</h3>{problem ? <p className="problem">{problem}</p> : text === null ? <p className="quiet">Opening…</p> : <pre>{text}</pre>}</article>;
}
