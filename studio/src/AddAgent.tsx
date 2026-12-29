import { useId, useRef, useState } from "react";
import type { State } from "./api";
import { asMember, findAgent, newAgent, patchAgent, place, techChoices, techId, techName, freeStepName, usualReject, skillKey, type Agent, type Flow, type Mode, type Place, type Skill, type WorkType, type SkillRef } from "./model";
import { Chosen, SkillPicker } from "./SkillPicker";
import { Choices, Dialog, Face } from "./ui";

export const refOf = ({ id, title, source, repo, path, sha }: Skill) => ({ id, title, source, ...(repo ? { repo } : {}), ...(path ? { path } : {}), ...(sha ? { sha } : {}) });

const Lines = ({ dashed }: { dashed?: boolean }) => (
  <svg width="64" height="40" viewBox="0 0 64 40" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
    <path strokeDasharray={dashed ? "3 3" : undefined} d="M2 20H10C16 20 16 9.5 22 9.5M10 20C16 20 16 30.5 22 30.5M42 9.5C48 9.5 48 20 54 20M42 30.5C48 30.5 48 20 54 20H62" />
    <rect x="22" y="3" width="20" height="13" rx="4" fill="#2F6BFF" /><rect x="22" y="24" width="20" height="13" rx="4" fill={dashed ? "#fff" : "#2F6BFF"} />
  </svg>
);

export function AddAgent({ state, flow, where, technologies, type, onClose, onDone, onEmpty }: { type: WorkType | null; state: State; flow: Flow; where: Place; technologies: string[]; onClose: () => void; onDone: (flow: Flow, id: string) => void; onEmpty: (gap: number, name: string) => void }) {
  const beside = "beside" in where ? findAgent(flow, where.beside)! : null;
  const step = beside && flow.steps.find((other) => other.agents.includes(beside))!;
  const [mode, setMode] = useState<Mode>(step?.mode ?? "together");
  const [only, setOnly] = useState<string[]>([]);
  const [kind, setKind] = useState<"skill" | "text">("skill");
  const [skill, setSkill] = useState<Skill | null>(null);
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [onlyType, setOnlyType] = useState(true);
  const [typed, setTyped] = useState(false);
  const [stepName, setStepName] = useState(() => freeStepName(flow));
  const into = "step" in where ? flow.steps.find((other) => other.id === where.step) : null;
  const inTurn = beside?.edits;

  const put = (agent: Agent) => {
    const next = place(flow, agent, "gap" in where ? { ...where, name: stepName } : where, beside ? mode : undefined);
    onDone(findAgent(flow, agent.id) ? next : patchAgent(next, agent.id, { onReject: usualReject(next, agent) }), agent.id);
  };
  const start = {
    when: {
      ...(type && onlyType && flow.types.length > 1 ? { skips: flow.types.filter((other) => other.id !== type.id).map((other) => other.id) } : {}),
      ...(mode === "pick-one" && beside && only.length ? { technologies: only } : {}),
    },
    edits: !!inTurn,
  };
  function add(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    put(newAgent(flow, name.trim(), { ...start,
      ...(kind === "skill" && skill ? { skill: refOf(skill), about: skill.about.slice(0, 200) } : {}),
      ...(kind === "text" ? { instructions: text.trim() } : {}),
    }));
  }
  const offered = [...new Set([...technologies, ...only])];
  return (
    <Dialog title={beside ? `Beside ${beside.name}` : into ? `Put an agent in ${into.name}` : "New step here"} browse onClose={onClose}>
      {"gap" in where && <form className="row" onSubmit={(event) => { event.preventDefault(); onEmpty(where.gap, stepName); }}><label htmlFor="step-name">Step</label><input id="step-name" maxLength={40} value={stepName} onFocus={(event) => event.target.select()} onChange={(event) => setStepName(event.target.value)} /><button className="outline" disabled={!stepName.trim()}>Create it empty</button></form>}
      {beside && (
        <div className="ways" role="group" aria-label="How they run">
          <button type="button" aria-pressed={mode === "together"} onClick={() => setMode("together")}><Lines /><span><strong>Together</strong><small>{inTurn ? "All run, one after the other" : "All run at the same time"}</small></span></button>
          <button type="button" aria-pressed={mode === "pick-one"} onClick={() => setMode("pick-one")}><Lines dashed /><span><strong>Pick one</strong><small>Only the one that fits each folder runs</small></span></button>
        </div>
      )}
      {beside && mode === "pick-one" && (
        <div className="chips"><span>The new one runs for</span>
          {offered.map((id) => <button key={id} type="button" className="chip" aria-pressed={only.includes(id)} onClick={() => setOnly(only.includes(id) ? only.filter((other) => other !== id) : [...only, id])}>{techName(id)}</button>)}
          <TechPick label="Another technology" choices={techChoices(state.projects)} taken={only} onPick={(ids) => setOnly([...only, ...ids])} />
        </div>
      )}
      {flow.bench.length > 0 && <><p className="quiet">From the bench</p><div className="chips">{flow.bench.map((agent) => <button key={agent.id} type="button" className="chip agent" onClick={() => put(agent)}><Face face={agent.face} color={agent.color} size={20} />{agent.name}</button>)}</div></>}
      {state.members.length > 0 && <><p className="quiet">From your team, the same teammate with the same memory</p><div className="chips">{state.members.map((member) => <button key={member.id} type="button" className="chip agent" onClick={() => put(newAgent(flow, member.name, { ...start, ...asMember(member) }))}><Face face={member.face} color={member.color} size={20} />{member.name}</button>)}</div></>}
      <p className="quiet">New agent, only for this flow</p>
      <Choices label="What it follows" value={kind} options={[["skill", "A skill"], ["text", "Just an instruction"]]} onChange={setKind} />
      <div className="pane">{kind === "skill"
        ? <SkillPicker state={state} chosen={skill} onChoose={(next) => { setSkill(next); if (!typed) setName(next.title); }} />
        : <><textarea aria-label="Instruction" rows={4} value={text} onChange={(event) => setText(event.target.value)} placeholder="After development, open the screen in the browser and check that it works." /><p className="quiet">This is enough. A skill usually gives better results, and you can add one later.</p></>}</div>
      {kind === "skill" && <Chosen skill={skill} onClear={() => setSkill(null)} />}
      {type && flow.types.length > 1 && <label className="check"><input type="checkbox" checked={onlyType} onChange={(event) => setOnlyType(event.target.checked)} /><span>Only for {type.name}. You can change this later.</span></label>}
      <form className="row foot" onSubmit={add}><label htmlFor="agent-name">Name</label><input id="agent-name" maxLength={60} value={name} onChange={(event) => { setName(event.target.value); setTyped(true); }} placeholder="What is it called?" /><button className="solid" disabled={!name.trim()}>{kind === "skill" && !skill ? "Add without a skill" : "Add to flow"}</button></form>
    </Dialog>
  );
}

/** Any name can be typed. The list only helps. */
export function TechPick({ label, taken, choices, onPick }: { label: string; taken: string[]; choices: string[]; onPick: (ids: string[]) => void }) {
  const [text, setText] = useState(""), list = useId();
  const field = useRef<HTMLInputElement>(null);
  // Several can come at once, with commas. One that no name can be made of stays there, with the reason.
  const pick = (typed: string) => {
    const parts = typed.split(",").filter((part) => part.trim()), ids = parts.map(techId), wrong = ids.includes("");
    field.current?.setCustomValidity(wrong ? "Use letters from A to Z or numbers" : "");
    if (wrong) return void field.current?.reportValidity();
    setText("");
    const fresh = [...new Set(ids)].filter((id) => !taken.includes(id));
    if (fresh.length) onPick(fresh);
  };
  return <>
    <input ref={field} className="chip add" aria-label={label} placeholder={`+ ${label}`} list={list} autoCapitalize="off" autoCorrect="off" spellCheck={false} maxLength={60} value={text}
      // One taken from the list is ready. While somebody types nothing is, because "Java" is also the start of another name.
      onChange={(event) => { const how = (event.nativeEvent as InputEvent).inputType; if (!how || how === "insertReplacementText") pick(event.target.value); else { event.target.setCustomValidity(""); setText(event.target.value); } }}
      onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); pick(text); } else if (event.key === "Escape" && text) { event.preventDefault(); event.stopPropagation(); event.currentTarget.setCustomValidity(""); setText(""); } }} onBlur={() => pick(text)} />
    <datalist id={list}>{choices.filter((id) => !taken.includes(id)).map((id) => <option key={id} value={techName(id)} />)}</datalist>
  </>;
}

/** It opens on the `current` one, if this is to change it. `fits` says whether a skill would change anything, so one that is already there is said and not taken in silence. */
export function ChangeSkill({ state, agent, current = null, fits, onClose, onPick }: { state: State; agent: Pick<Agent, "name">; current?: SkillRef | null; fits: (skill: Skill) => boolean; onClose: () => void; onPick: (skill: Skill) => void }) {
  const [skill, setSkill] = useState<Skill | null>(current && { ...current, about: "" }), there = !!skill && ((!!current && skillKey(current) === skillKey(skill)) || !fits(skill));
  return (
    <Dialog title={`Pick a skill for ${agent.name}`} browse onClose={onClose}>
      <div className="pane"><SkillPicker state={state} chosen={skill} onChoose={setSkill} /></div>
      <Chosen skill={skill} onClear={() => setSkill(null)} />
      <div className="row foot end-row"><span className="quiet" role="status">{there && `${agent.name} already has this skill.`}</span><button type="button" className="solid" disabled={!skill || there} onClick={() => skill && onPick(skill)}>Use this skill</button></div>
    </Dialog>
  );
}
