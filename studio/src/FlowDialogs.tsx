import { useRef, useState } from "react";
import { agentsOf, apart, bare, clashes, isBehind, listed, mapAgents, skillsOf, techName, techsOf, validationRequest, type Flow, type Member, type SavedFlow, type View } from "./model";
import { Dialog, Face } from "./ui";

export function Faces({ flow }: { flow: Flow }) {
  if (!flow.steps.some((step) => step.agents.length)) return <span className="quiet">No agents yet</span>;
  return <span className="faces" aria-hidden="true">{flow.steps.filter((step) => step.agents.length).map((step) => <span key={step.id}>{step.agents.map((agent) => <Face key={agent.id} face={agent.face} color={agent.color} size={20} />)}</span>)}</span>;
}

/** Asks before changes made only in a project stop counting. `texts` has one sentence for each project that has some. */
export function Leaving({ title, action, texts, onYes, onStay }: { title: string; action: string; texts: string[]; onYes: () => void; onStay: () => void }) {
  return <Dialog title={title} onClose={onStay}>{texts.map((text) => <p key={text}>{text}</p>)}<div className="row foot"><button type="button" className="solid" onClick={onYes}>{action}</button><button type="button" className="outline" onClick={onStay}>Stay</button></div></Dialog>;
}

export function ApplyDialog({ flow, projects, leaves, onClose, onApply }: { flow: SavedFlow; projects: View[]; /** What a project is asked first, or nothing. */ leaves: (project: View) => string; onClose: () => void; onApply: (ids: string[]) => void }) {
  const [ids, setIds] = useState(projects.map((project) => project.id));
  const [asking, setAsking] = useState(false);
  const chosen = projects.filter((project) => ids.includes(project.id)), texts = chosen.map(leaves).filter(Boolean);
  return (
    <Dialog title="Apply to which projects?" onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); if (texts.length) setAsking(true); else onApply(ids); }}>
        {projects.filter((project) => isBehind(project, flow)).map((project) => { const kept = clashes(project, flow); return <label key={project.id} className="check"><input type="checkbox" checked={ids.includes(project.id)} onChange={() => setIds(ids.includes(project.id) ? ids.filter((id) => id !== project.id) : [...ids, project.id])} /><span><strong>{project.name}</strong> <span className="quiet">{project.work && project.work.length > 0 && `For ${listed(project.work)}. `}{kept.length ? `Keeps its own version of ${kept.join(", ")}.` : "Gets everything."}</span></span></label>; })}
        <div className="row foot"><button className="solid" disabled={!ids.length}>Apply</button><button type="button" className="outline" onClick={onClose}>Not now</button></div>
      </form>
      {asking && <Leaving title={`Apply to ${listed(chosen.map(({ name }) => name))}?`} action="Apply" texts={texts} onYes={() => onApply(ids)} onStay={() => setAsking(false)} />}
    </Dialog>
  );
}

/** The request for the person's own coding agent. Studio sends nothing anywhere. */
export function ValidateDialog({ flow, home, name, onClose }: { flow: Flow; home: View | null; name: string; onClose: () => void }) {
  const text = validationRequest({ ...flow, name }, home), box = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState("");
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied("Copied. Paste it in your coding agent."); }
    // Without permission, or on a page that is not secure, the person copies it.
    catch { box.current?.focus(); box.current?.select(); setCopied("It is selected. Copy it with your keyboard or the menu."); }
  };
  return (
    <Dialog title={`Validate ${name}`} wide onClose={onClose}>
      <p>Your own Codex or Claude Code judges this flow: who joins for nothing, who is missing, skills that do not fit. Paste this request {home ? <>in a conversation in the folder of <strong>{home.name}</strong></> : "in a conversation with it"}. It only advises, and you change what you want here.{home && <> If you changed something since the last task, run <code>toscanini update</code> in that folder first.</>}</p>
      <textarea ref={box} className="mono request" aria-label="The request for your coding agent" readOnly rows={14} value={text} />
      <div className="row foot"><button type="button" className="solid" onClick={copy}>Copy the request</button><span className="quiet" role="status">{copied}</span></div>
    </Dialog>
  );
}

export function PublishDialog({ flow: given, members, name, onClose }: { flow: Flow; members: Member[]; name: string; onClose: () => void }) {
  // People of the team go out as ordinary agents. What they learned stays here.
  const flow = mapAgents(bare(given), (agent) => apart(agent, members)), agents = agentsOf(flow), known = agentsOf(given).some((agent) => agent.member);
  const local = [...new Set(agents.flatMap(skillsOf).flatMap(({ skill }) => (skill.source === "computer" || skill.source === "project" ? [skill.title] : [])))];
  const technologies = techsOf(flow);
  function download() {
    const url = URL.createObjectURL(new Blob([`${JSON.stringify({ ...flow, name }, null, 2)}\n`], { type: "application/json" }));
    const anchor = Object.assign(document.createElement("a"), { href: url, download: "flow.json" });
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <Dialog title={`Share ${name}`} onClose={onClose}>
      <Faces flow={flow} />
      <p>{agents.length} {agents.length === 1 ? "agent" : "agents"}, with their rules and instructions{technologies.length ? `. For ${technologies.map(techName).join(", ")}` : ""}. Read the instructions first: whoever gets the file sees everything in them.{known && " What your team learned is not in the file."}</p>
      {local.length > 0 && <p className="problem">{local.join(", ")} only {local.length > 1 ? "exist" : "exists"} on this computer. The file carries the name, not the skill.</p>}
      <div className="row foot"><button type="button" className="solid" onClick={download}>Save as a file</button><button type="button" className="outline" disabled>Publish to the community</button></div>
      <p className="quiet">Publishing is not ready yet. Until then, put flow.json in a GitHub repository and anyone can import it by link.</p>
    </Dialog>
  );
}
