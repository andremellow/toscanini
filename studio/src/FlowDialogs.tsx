import { useState } from "react";
import { agentsOf, apart, bare, clashes, isBehind, mapAgents, techName, techsOf, type Flow, type Member, type Project, type SavedFlow } from "./model";
import { Dialog, Face } from "./ui";

export function Faces({ flow }: { flow: Flow }) {
  if (!flow.steps.some((step) => step.agents.length)) return <span className="quiet">No agents yet</span>;
  return <span className="faces" aria-hidden="true">{flow.steps.filter((step) => step.agents.length).map((step) => <span key={step.id}>{step.agents.map((agent) => <Face key={agent.id} face={agent.face} color={agent.color} size={20} />)}</span>)}</span>;
}

export function ApplyDialog({ flow, projects, onClose, onApply }: { flow: SavedFlow; projects: Project[]; onClose: () => void; onApply: (ids: string[]) => void }) {
  const [ids, setIds] = useState(projects.map((project) => project.id));
  return (
    <Dialog title="Apply to which projects?" onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); onApply(ids); }}>
        {projects.filter((project) => isBehind(project, flow)).map((project) => { const kept = clashes(project, flow); return <label key={project.id} className="check"><input type="checkbox" checked={ids.includes(project.id)} onChange={() => setIds(ids.includes(project.id) ? ids.filter((id) => id !== project.id) : [...ids, project.id])} /><span><strong>{project.name}</strong> <span className="quiet">{kept.length ? `Keeps its own version of ${kept.join(", ")}.` : "Gets everything."}</span></span></label>; })}
        <div className="row foot"><button className="solid" disabled={!ids.length}>Apply</button><button type="button" className="outline" onClick={onClose}>Not now</button></div>
      </form>
    </Dialog>
  );
}

export function PublishDialog({ flow: given, members, name, onClose }: { flow: Flow; members: Member[]; name: string; onClose: () => void }) {
  // People of the team go out as ordinary agents. What they learned stays here.
  const flow = mapAgents(bare(given), (agent) => apart(agent, members)), agents = agentsOf(flow), known = agentsOf(given).some((agent) => agent.member);
  const local = [...new Set(agents.flatMap((agent) => [agent.skill, ...Object.values(agent.skills)]).flatMap((skill) => (skill && (skill.source === "computer" || skill.source === "project") ? [skill.title] : [])))];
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
