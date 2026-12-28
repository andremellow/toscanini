import { useState } from "react";
import { Beside } from "./BeforeAfter";
import { beside, fixerOf, listed, moveStep, patchStep, removeStep, type Flow, type Step } from "./model";
import { Face, Icon, SaveState, type Saving, usePanelWidth } from "./ui";

/** A step, from its beginning to its end. It is a box with a name of its own: agents come and go, and the box stays until someone deletes it here. */
export function StepPanel({ flow, step, saving, onEdit, onAgent, onClose }: { flow: Flow; step: Step; saving: Saving; onEdit: (change: (flow: Flow) => Flow) => void; onAgent: (id: string) => void; onClose: () => void }) {
  const [name, setName] = useState(step.name);
  const [width, grip] = usePanelWidth();
  const at = flow.steps.indexOf(step), many = step.agents.length > 1, fixer = fixerOf(flow, step);
  const set = (patch: Partial<Step>) => onEdit((now) => patchStep(now, step.id, patch));
  const readers = step.agents.length ? `${listed(step.agents.map((agent) => agent.name))} ${many ? "read" : "reads"} it.` : "Nobody is here to read it yet.";
  return (
    <aside className="panel" style={{ "--panel": `${width}px` } as React.CSSProperties} aria-label={`${step.name} settings`} onKeyDown={(event) => { if (event.key === "Escape" && !document.querySelector("dialog[open]")) onClose(); }}>
      {grip}
      <div className="hero step-hero">
        <button type="button" className="round clear" aria-label="Close panel" onClick={onClose}><Icon name="close" size={12} /></button>
        <p>Step {at + 1} of {flow.steps.length}</p>
        {/* A step always has a name, so an empty field is not saved and goes back to the last one. */}
        <input className="name" aria-label="Step name" maxLength={40} value={name} onChange={(event) => { setName(event.target.value); if (event.target.value.trim()) set({ name: event.target.value }); }} onBlur={() => setName(name.trim() || step.name)} />
        <div className="moves">
          <button type="button" disabled={at === 0} onClick={() => onEdit((now) => moveStep(now, step.id, at - 1))}>Earlier</button>
          <button type="button" disabled={at === flow.steps.length - 1} onClick={() => onEdit((now) => moveStep(now, step.id, at + 2))}>Later</button>
          <button type="button" onClick={() => { onClose(); onEdit((now) => removeStep(now, step.id)); }}>{step.agents.length ? "Delete, agents to the bench" : "Delete"}</button>
        </div>
      </div>
      <div className="below in-order">
        <Beside side="before" of={step.name} value={step.before} onChange={(before) => set({ before })} readers={`${readers} It comes before the instructions of the agent.`} fails="If it fails, the step does not start and the task asks you." />
        <section className="beside">
          <h3>{step.name}</h3>
          {many && <label className="stack">How they run<select value={step.mode} onChange={(event) => set({ mode: event.target.value as Step["mode"] })}><option value="together">Together</option><option value="pick-one">Only the one that fits each folder</option></select></label>}
          {step.agents.map((agent) => <button key={agent.id} type="button" className="works-here" onClick={() => onAgent(agent.id)}><Face face={agent.face} color={agent.color} size={26} /><span><strong>{agent.name}</strong>{(["before", "after"] as const).map((side) => beside(agent[side]) && <span key={side} className="quiet">{side === "before" ? "Before it" : "After it"}: {beside(agent[side])}</span>)}</span></button>)}
          {!step.agents.length && <p className="quiet">Nobody is in it yet. An empty step only stops the task if it checks something or waits for your OK.</p>}
        </section>
        <Beside side="after" of={step.name} value={step.after} onChange={(after) => set({ after })} readers={`${readers} It is the last thing before the agent finishes.`} fails={fixer ? `If it fails, the task goes back to ${fixer.name} and comes through every step after it again.` : "If it fails, the task stops and asks you, because no step until here edits files."} />
        <section className="beside">
          <h3>Then</h3>
          <label className="check"><input type="checkbox" checked={!!step.approval} onChange={(event) => set({ approval: event.target.checked || undefined })} /><span><strong>Wait for my OK</strong><br /><span className="quiet">The task stops and asks you. Nothing after it starts before you say yes.</span></span></label>
        </section>
      </div>
      <footer className="panel-foot"><SaveState saving={saving} /></footer>
    </aside>
  );
}
