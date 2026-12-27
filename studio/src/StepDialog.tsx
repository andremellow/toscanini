import { useState } from "react";
import { listed, moveStep, patchStep, removeStep, type Flow, type Step } from "./model";
import { Choices, Dialog } from "./ui";

/** A step is a box with a name of its own. Agents come and go; the box stays until someone deletes it here. */
export function StepDialog({ flow, step, onEdit, onClose }: { flow: Flow; step: Step; onEdit: (change: (flow: Flow) => Flow) => void; onClose: () => void }) {
  const [name, setName] = useState(step.name);
  const at = flow.steps.indexOf(step), names = step.agents.map((agent) => agent.name);
  const save = () => { if (name.trim()) onEdit((now) => patchStep(now, step.id, { name: name.trim() })); };
  return (
    <Dialog title={`Step ${at + 1} of ${flow.steps.length}`} onClose={() => { save(); onClose(); }}>
      <form onSubmit={(event) => { event.preventDefault(); save(); onClose(); }}>
        <label className="stack">Name<input autoFocus maxLength={40} value={name} onChange={(event) => setName(event.target.value)} /></label>
        <p className="quiet">{names.length ? `Inside it: ${listed(names)}.` : "Nobody is in it yet. An empty step only stops the task if it waits for your OK."}</p>
        {names.length > 1 && <Choices label="How they run" value={step.mode} options={[["together", "Together"], ["pick-one", "Pick one"]]} onChange={(mode) => onEdit((now) => patchStep(now, step.id, { mode }))} />}
        <label className="check"><input type="checkbox" checked={!!step.approval} onChange={(event) => onEdit((now) => patchStep(now, step.id, { approval: event.target.checked || undefined }))} /><span><strong>Wait for my OK</strong><br /><span className="quiet">When this step ends, the task stops and asks you. Nothing after it starts before you say yes.</span></span></label>
        <div className="row foot">
          <button className="solid" disabled={!name.trim()}>Done</button>
          <button type="button" className="outline" disabled={at === 0} onClick={() => onEdit((now) => moveStep(now, step.id, at - 1))}>Move earlier</button>
          <button type="button" className="outline" disabled={at === flow.steps.length - 1} onClick={() => onEdit((now) => moveStep(now, step.id, at + 2))}>Move later</button>
          <span className="space" />
          <button type="button" className="link" onClick={() => { onClose(); onEdit((now) => removeStep(now, step.id)); }}>{names.length ? "Delete, agents to the bench" : "Delete step"}</button>
        </div>
      </form>
    </Dialog>
  );
}
