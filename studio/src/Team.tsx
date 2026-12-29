import { useState } from "react";
import { refOf } from "./AddAgent";
import type { State } from "./api";
import { FacePicker } from "./Face";
import { agentsOf, asMember, COLORS, eachOnce, listed, newAgent, patchAgent, sharedFlows, skillsOf, worksIn, type Agent, type Flow, type Member, type SavedFlow, type Skill } from "./model";
import { SkillsOf } from "./SkillReader";
import { Memory, RuleList, SkillBox, type TeamActions } from "./Teammate";
import { Chosen, SkillPicker } from "./SkillPicker";
import { Choices, Confirm, Dialog, Face, messageOf, Problem, SaveState, showPicked, type Saving } from "./ui";

export type { TeamActions };
type Props = { state: State; id: string; team: TeamActions; saving: Saving; onFlow: (id: string, flow: Flow) => void; go: (hash: string) => void };

const count = (many: number, word: string) => `${many} ${word}${many === 1 ? "" : "s"}`;

/** Teammates are the same in every flow and project: one name, one set of skills, one memory. */
export function Team({ state, id, team, saving, onFlow, go }: Props) {
  const [adding, setAdding] = useState(false);
  const shown = state.members.find((member) => member.id === id) ?? state.members[0];
  const summary = (member: Member) => {
    const { projects, posts } = worksIn(member.id, state.flows, state.projects), learned = state.lessons.filter((lesson) => lesson.member === member.id).length;
    return `${projects.length ? `In ${count(projects.length, "project")}` : posts.length ? `In ${count(posts.length, "flow")}` : "Not in a flow yet"}${learned ? `, learned ${count(learned, "thing")}` : ""}`;
  };
  return (
    <main className={state.members.length ? "page team" : "page"}>
      <section>
        <div className="title"><h1>Team</h1><button type="button" className="solid" onClick={() => setAdding(true)}>Add a teammate</button></div>
        <p className="lead">The same teammate in every project. What you teach them once, they know everywhere.</p>
        <div className="cards">{state.members.map((member) => <button key={member.id} type="button" className="card flow-card" aria-pressed={member === shown} onClick={() => { go(`#/team/${member.id}`); showPicked(); }}><Face face={member.face} color={member.color} size={36} /><span><strong>{member.name}</strong><span className="quiet">{summary(member)}</span></span></button>)}</div>
        {!state.members.length && <div className="well first"><h2>Your team is empty</h2><p>Add a teammate, like a Laravel specialist or a designer, and put it in as many flows as you want. Each project gives it other work, and its skills and memory come along.</p></div>}
      </section>
      {shown && <Teammate key={shown.id} state={state} member={shown} team={team} saving={saving} go={go} />}
      {adding && <NewTeammate state={state} team={team} onFlow={onFlow} onClose={() => setAdding(false)} onDone={(made) => { setAdding(false); go(`#/team/${made.id}`); }} />}
    </main>
  );
}

function Teammate({ state, member, team, saving, go }: { state: State; member: Member; team: TeamActions; saving: Saving; go: (hash: string) => void }) {
  const [tab, setTab] = useState<"memory" | "rules" | "instructions" | "skill">("memory");
  const [facing, setFacing] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [problem, setProblem] = useState("");
  const edit = (patch: Partial<Member>) => team.edit(member.id, patch);
  const run = (work: Promise<void>) => { work.catch((error) => setProblem(messageOf(error))); };
  const { posts, projects } = worksIn(member.id, state.flows, state.projects);
  const skills = eachOnce(skillsOf(member).map(({ skill }) => skill));
  return (
    <section className="teammate" aria-label={member.name}>
      <div className="hero" style={{ background: member.color }}>
        <div className="who"><button type="button" className="face-button" aria-label="Change the icon" title="Change the icon" onClick={() => setFacing(true)}><Face face={member.face} color={member.color} size={64} inverted /><small>Change</small></button>
          <div className="grow"><input className="name" aria-label="Name" maxLength={60} value={member.name} onChange={(event) => edit({ name: event.target.value })} /><input className="about-line" aria-label="What they do" maxLength={200} value={member.about} onChange={(event) => edit({ about: event.target.value })} placeholder="What they do, in one line" /></div></div>
        <SkillBox state={state} who={member} onChange={edit} />
        <div className="works"><p>Works in</p>
          {posts.length ? <ul>{posts.map(({ flow, steps }) => <li key={flow.id}><a href={flow.project ? `#/project/${flow.project}` : `#/flow/${flow.id}`}>{flow.name}</a>, {steps.length ? listed(steps) : "on the bench"}</li>)}</ul> : <p>No flow yet. Open a flow, press + and pick {member.name} from your team.</p>}
          {projects.length > 0 && <p>For {projects.map((project, at) => <span key={project.id}>{at > 0 && (at === projects.length - 1 ? " and " : ", ")}<a href={`#/project/${project.id}`}>{project.name}</a></span>)}.</p>}</div>
        <div className="moves"><button type="button" onClick={() => { const { id: _, rev: __, ...copy } = member; run(team.add({ ...copy, name: `${member.name.slice(0, 55)} copy` }).then((made) => go(`#/team/${made.id}`))); }} title="Another teammate, who starts the same and learns on their own">Copy</button><button type="button" onClick={() => setLeaving(true)}>Delete</button></div>
        {problem && <p className="hint wrong" role="alert">{problem}</p>}
      </div>
      <div className="below" style={{ background: `${member.color}1A` }}>
        <Choices label="About this teammate" value={tab} options={[["memory", "Memory"], ["rules", "Rules"], ["instructions", "Instructions"], ["skill", skills.length > 1 ? "Skills" : "Skill"]]} onChange={setTab} />
        {tab === "memory" && <Memory member={member} state={state} team={team} here={null} />}
        {tab === "rules" && <><p className="quiet">What {member.name} checks in every flow. A flow or a project can add its own.</p><RuleList rules={member.rules} onChange={(rules) => edit({ rules })} /></>}
        {tab === "instructions" && <><textarea className="mono tall" aria-label="Instructions" spellCheck={false} value={member.instructions} onChange={(event) => edit({ instructions: event.target.value })} placeholder={`How ${member.name} works, in your words.`} /><p className="quiet">They read this first, in every flow. It is your own text. The skill is separate, in the next tab.</p></>}
        {tab === "skill" && <SkillsOf state={state} skills={skills} none={`${member.name} has no skill yet.`} />}
      </div>
      <footer className="panel-foot"><SaveState saving={saving} /></footer>
      {facing && <Dialog title={`Icon of ${member.name}`} onClose={() => setFacing(false)}><FacePicker face={member.face} color={member.color} onChange={edit} /></Dialog>}
      {leaving && <Confirm title={`Delete ${member.name} from your team?`} action="Delete" onClose={() => setLeaving(false)} onYes={() => { setLeaving(false); run(team.remove(member.id)); }}>What they learned goes with them.{posts.length > 0 && " The flows they are in keep an ordinary agent with the same skills, rules and instructions."}</Confirm>}
    </section>
  );
}

function NewTeammate({ state, team, onFlow, onClose, onDone }: { state: State; team: TeamActions; onFlow: (id: string, flow: Flow) => void; onClose: () => void; onDone: (made: Member) => void }) {
  const agents: { flow: SavedFlow; agent: Agent }[] = sharedFlows(state.flows).flatMap((flow) => agentsOf(flow).filter((agent) => !agent.member).map((agent) => ({ flow, agent })));
  const [from, setFrom] = useState<"new" | "agent">("new");
  const [skill, setSkill] = useState<Skill | null>(null);
  const [name, setName] = useState("");
  const [typed, setTyped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const run = async (work: () => Promise<Member>) => { setBusy(true); setProblem(""); try { onDone(await work()); } catch (error) { setProblem(messageOf(error)); setBusy(false); } };
  const start = () => run(() => {
    const look = newAgent(state.ready.complete, name.trim(), { color: COLORS[state.members.length % COLORS.length] });
    return team.add({ ...look, ...(skill ? { skill: refOf(skill), about: skill.about.slice(0, 200) } : {}) });
  });
  return (
    <Dialog title="Add a teammate" onClose={onClose}>
      <Choices label="Where they come from" value={from} options={[["new", "A new one"], ["agent", "An agent you have"]]} onChange={setFrom} />
      <Problem>{problem}</Problem>
      {from === "new" ? <>
        <p className="quiet">A skill to start with. You can add as many as you want later.</p>
        <div className="pane"><SkillPicker state={state} chosen={skill} onChoose={(next) => { setSkill(next); if (!typed) setName(next.title); }} /></div>
        <Chosen state={state} skill={skill} onClear={() => setSkill(null)} />
        <form className="row foot" onSubmit={(event) => { event.preventDefault(); if (name.trim()) start(); }}><label htmlFor="teammate-name">Name</label><input id="teammate-name" maxLength={60} value={name} onChange={(event) => { setName(event.target.value); setTyped(true); }} placeholder="Laravel Principal" /><button className="solid" disabled={busy || !name.trim()}>{skill ? "Add to team" : "Add without a skill"}</button></form>
      </> : <>
        <p className="quiet">The agent stays where it is in the flow, and from now on it is this teammate.</p>
        <div className="cards">{agents.map(({ flow, agent }) => <button key={`${flow.id}/${agent.id}`} type="button" className="card flow-card" disabled={busy} onClick={() => run(async () => { const made = await team.add(agent); onFlow(flow.id, patchAgent(flow, agent.id, asMember(made))); return made; })}><Face face={agent.face} color={agent.color} size={32} /><span><strong>{agent.name}</strong><span className="quiet">{flow.name}</span></span></button>)}</div>
        {!agents.length && <p className="quiet">Everyone in your flows is already in the team.</p>}
      </>}
    </Dialog>
  );
}
