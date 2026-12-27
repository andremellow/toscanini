import { useState } from "react";
import { ChangeSkill, refOf, TechSelect } from "./AddAgent";
import type { State } from "./api";
import { techName, type Agent, type Lesson, type Member, type Project, type Rule, type SkillRef } from "./model";
import { Confirm, messageOf, Problem } from "./ui";

// The parts of someone that look the same for an agent in a flow and for a person of the team.

export type TeamActions = {
  edit: (id: string, patch: Partial<Member>) => void;
  add: (given: Omit<Member, "id" | "rev">) => Promise<Member>;
  remove: (id: string) => Promise<void>;
  teach: (member: string, text: string, project: string) => Promise<void>;
  change: (lesson: Lesson) => Promise<void>;
  forget: (id: string) => Promise<void>;
};

const FROM: Record<SkillRef["source"], string> = { toscanini: "Toscanini", computer: "This computer", project: "A project", catalog: "", github: "" };
const origin = (skill: SkillRef) => FROM[skill.source] || `github.com/${skill.repo}${skill.sha ? `, locked at ${skill.sha.slice(0, 7)}` : ""}`;

type Skilled = Pick<Agent, "name" | "skill" | "skills">;
/** The skill, and other ones for some technologies. Without `onChange` it can only be looked at. */
export function SkillBox({ state, who, technology, onTechnology, onChange }: { state: State; who: Skilled; technology: string | null; onTechnology: (id: string | null) => void; onChange?: (patch: Partial<Skilled>) => void }) {
  const [picking, setPicking] = useState(false);
  const own = Object.keys(who.skills), current = technology ? who.skills[technology] ?? null : who.skill;
  const pick = (skill: SkillRef | null) => {
    if (!technology) return onChange?.({ skill });
    const { [technology]: _, ...rest } = who.skills;
    onChange?.({ skills: skill ? { ...rest, [technology]: skill } : rest });
  };
  return (
    <div className="skills"><p>Skill</p>
      {own.length > 0 && [...own, null].map((id) => <button key={id ?? "any"} type="button" className="kit" aria-pressed={technology === id} onClick={() => onTechnology(id)}><strong>{id ? techName(id) : "Any other"}</strong><span>{(id ? who.skills[id] : who.skill)?.title ?? (id ? "No skill yet" : "Just the instruction")}</span></button>)}
      <div className="field"><span>{current?.title ?? (technology ? `No skill for ${techName(technology)} yet` : "No skill yet")}</span>{onChange && <><button type="button" onClick={() => setPicking(true)}>{current ? "Change" : "Pick one"}</button>{current && <button type="button" aria-label={`Remove the skill ${current.title}`} onClick={() => { pick(null); onTechnology(null); }}>Remove</button>}</>}</div>
      <div className="origin">{current && <span>{origin(current)}</span>}{onChange && <TechSelect label="Skill for a technology" taken={own} onPick={(id) => { onTechnology(id); setPicking(true); }} />}</div>
      {picking && <ChangeSkill state={state} agent={who} technology={technology} onClose={() => { setPicking(false); if (technology && !who.skills[technology]) onTechnology(null); }} onPick={(skill) => { pick(refOf(skill)); setPicking(false); }} />}
    </div>
  );
}

const EXAMPLES = ["Every change has a test", "No password or key in the code", "Never delete data without asking me"];
export function RuleList({ rules, onChange }: { rules: Rule[]; onChange: (rules: Rule[]) => void }) {
  const [text, setText] = useState("");
  return (
    <>
      {rules.map((item, index) => (
        <div key={index} className={`rule ${item.level}`}><span>{item.text}</span>
          <select aria-label={`Rule level: ${item.text}`} value={item.level} onChange={(event) => onChange(event.target.value === "delete" ? rules.toSpliced(index, 1) : rules.with(index, { ...item, level: event.target.value as Rule["level"] }))}><option value="block">Blocks</option><option value="warn">Warns</option><option value="off">Off</option><option value="delete">Delete</option></select></div>
      ))}
      <form className="row" onSubmit={(event) => { event.preventDefault(); if (!text.trim()) return; onChange([...rules, { level: "block", text: text.trim() }]); setText(""); }}><input aria-label="New rule" value={text} maxLength={1000} onChange={(event) => setText(event.target.value)} placeholder="A new rule, in your words" /><button className="solid" disabled={!text.trim()}>Add</button></form>
      <p className="quiet">For example</p><div className="chips examples">{EXAMPLES.filter((example) => !rules.some((item) => item.text === example)).map((example) => <button key={example} type="button" className="chip" onClick={() => setText(example)}>{example}</button>)}</div>
    </>
  );
}

const Where = ({ projects, value, onChange }: { projects: Project[]; value: string; onChange: (project: string) => void }) => (
  <select aria-label="Where it counts" value={value} onChange={(event) => onChange(event.target.value)}><option value="">Everywhere</option>{projects.map((project) => <option key={project.id} value={project.id}>Only in {project.name}</option>)}</select>
);

/** What someone learned. `here` is the project on screen: a new lesson stays in it unless the person says otherwise. */
export function Memory({ member, state, team, here }: { member: Member; state: State; team: TeamActions; here: Project | null }) {
  const [text, setText] = useState("");
  const [where, setWhere] = useState(here?.id ?? "");
  const [editing, setEditing] = useState<Lesson | null>(null);
  const [leaving, setLeaving] = useState<Lesson | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const run = async (work: () => Promise<void>) => { setBusy(true); setProblem(""); try { await work(); } catch (error) { setProblem(messageOf(error)); } setBusy(false); };
  const lessons = state.lessons.filter((lesson) => lesson.member === member.id);
  const groups = [{ id: "", name: "Everywhere" }, ...(here ? [here] : state.projects).map(({ id, name }) => ({ id, name: `Only in ${name}` }))].map((group) => ({ ...group, items: lessons.filter((lesson) => lesson.project === group.id) })).filter(({ items }) => items.length);
  const old = editing && lessons.find((lesson) => lesson.id === editing.id);
  return (
    <div className="memory">
      <form onSubmit={(event) => { event.preventDefault(); run(async () => { await team.teach(member.id, text.trim(), where); setText(""); }); }}>
        <textarea aria-label={`Teach ${member.name}`} rows={2} maxLength={4000} value={text} onChange={(event) => setText(event.target.value)} placeholder="Something to remember from now on, like: validate every request in a Form Request" />
        <div className="row"><Where projects={here ? [here] : state.projects} value={where} onChange={setWhere} /><button className="solid" disabled={busy || !text.trim()}>Teach</button></div>
      </form>
      <Problem>{problem}</Problem>
      {groups.map((group) => <section key={group.id}><h3>{group.name}</h3><ul>{group.items.map((lesson) => <li key={lesson.id}>
        {editing?.id === lesson.id ? <form onSubmit={(event) => { event.preventDefault(); run(async () => { await team.change(editing); setEditing(null); }); }}>
          <textarea autoFocus aria-label="Lesson" rows={3} maxLength={4000} value={editing.text} onChange={(event) => setEditing({ ...editing, text: event.target.value })} />
          {old?.project && !editing.project && <p className="quiet">It will count in every project. Take out names and details that belong only to this one.</p>}
          <div className="row"><Where projects={state.projects} value={editing.project} onChange={(project) => setEditing({ ...editing, project })} /><button className="solid" disabled={busy || !editing.text.trim()}>Save</button><button type="button" className="link" onClick={() => setEditing(null)}>Cancel</button></div>
        </form> : <><p>{lesson.text}</p><div className="row"><button type="button" className="link" onClick={() => setEditing(lesson)}>Edit</button>{lesson.project && <button type="button" className="link" onClick={() => setEditing({ ...lesson, project: "" })}>Use everywhere</button>}<button type="button" className="link" onClick={() => setLeaving(lesson)}>Forget</button></div></>}
      </li>)}</ul></section>)}
      {!lessons.length && <p className="quiet">{member.name} has learned nothing yet.</p>}
      {leaving && <Confirm title="Forget this?" action="Forget" onClose={() => setLeaving(null)} onYes={() => { const { id } = leaving; setLeaving(null); run(() => team.forget(id)); }}>{leaving.text}</Confirm>}
    </div>
  );
}
