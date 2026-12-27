import { useState } from "react";
import { agentsOf, type Flow, type WorkType } from "./model";
import { Confirm, Dialog } from "./ui";

/** Makes, renames or deletes a type of work. Who joins it is switched on the flow itself. */
export function TypeDialog({ flow, type, onSave, onDelete, onClose }: { flow: Flow; type: WorkType | null; onSave: (name: string, like: string) => void; onDelete: () => void; onClose: () => void }) {
  const [name, setName] = useState(type?.name ?? "");
  const [like, setLike] = useState("");
  const [deleting, setDeleting] = useState(false);
  const taken = flow.types.some((other) => other !== type && other.name.toLowerCase() === name.trim().toLowerCase());
  if (deleting && type) {
    const off = agentsOf(flow).filter((agent) => agent.when.skips?.includes(type.id)).length;
    return <Confirm title={`Delete ${type.name}?`} action="Delete" onClose={onClose} onYes={onDelete}>{off ? `Which agents are off for it (${off}) goes with it. ` : ""}No agent is deleted.</Confirm>;
  }
  return (
    <Dialog title={type ? "Type of work" : "New type of work"} onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); if (name.trim() && !taken) onSave(name.trim(), like); }}>
        <label className="stack">Name<input autoFocus maxLength={40} value={name} onChange={(event) => setName(event.target.value)} placeholder="Refactor" /></label>
        {!type && <label className="stack">Starts with<select value={like} onChange={(event) => setLike(event.target.value)}><option value="">every agent on</option>{flow.types.map((other) => <option key={other.id} value={other.id}>the same agents as {other.name}</option>)}</select></label>}
        {taken && <p className="problem">There is already a type with this name.</p>}
        <div className="row foot"><button className="solid" disabled={!name.trim() || taken}>{type ? "Rename" : "Create"}</button>{type && <><span className="space" /><button type="button" className="link" onClick={() => setDeleting(true)}>Delete this type</button></>}</div>
      </form>
    </Dialog>
  );
}
