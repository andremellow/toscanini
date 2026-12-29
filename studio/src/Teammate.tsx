import { useRef, useState } from "react";
import { ChangeSkill, refOf } from "./AddAgent";
import type { State } from "./api";
import { pickSkill, skillKey, skillsOf, skillWhen, techChoices, whenChoices, withSkills, withSuggestion, type Agent, type Following, type Lesson, type Member, type Project, type Rule, type SkillRef, type Suggestion } from "./model";
import { Origin, SkillReader } from "./SkillReader";
import { Confirm, Dialog, Icon, messageOf, Problem } from "./ui";

// The parts of someone that look the same for an agent in a flow and for a teammate.

export type TeamActions = {
  edit: (id: string, patch: Partial<Member>) => void;
  add: (given: Omit<Member, "id" | "rev">) => Promise<Member>;
  remove: (id: string) => Promise<void>;
  teach: (member: string, text: string, project: string) => Promise<void>;
  change: (lesson: Lesson) => Promise<void>;
  forget: (id: string) => Promise<void>;
};

type Skilled = Pick<Agent, "name" | "skill" | "skills" | "more">;
/** The skills someone follows, and when each one counts. Without `onChange` they can only be looked at. */
export function SkillBox({ state, who, onChange, suggested = [] }: { state: State; who: Skilled; onChange?: (patch: Partial<Skilled>) => void; suggested?: Suggestion[] }) {
  const [picking, setPicking] = useState<Following | "new" | null>(null);
  const [reading, setReading] = useState<SkillRef | null>(null);
  const list = skillsOf(who), techs = techChoices([{ areas: ((who as Partial<Agent>).when?.technologies ?? []).map((technology) => ({ dir: "/", technology })) }, ...state.projects]);
  const save = (next: Following[]) => onChange?.(withSkills(next));
  const rowOf = (item: Following) => `${skillKey(item.skill)} ${item.for}`;
  // Saving can put the skills in another order, so the row that was changed gets the focus back wherever it is now.
  const changed = useRef("");
  const pick = (skill: SkillRef) => {
    const next = pickSkill(list, skill, picking === "new" ? null : picking);
    setPicking(null);
    if (next) save(next);
  };
  return (
    <div className="skills"><p>{list.length > 1 ? "Skills" : "Skill"}</p>
      {onChange && suggested.map((offer) => (
        <div key={`${offer.technology} ${offer.skill.id}`} className="skill-row suggested">
          <p>Recommended for this project</p>
          <div><button type="button" className="title-link" title="Read this skill" onClick={() => setReading(refOf(offer.skill))}>{offer.skill.title}</button><Origin skill={offer.skill} /></div>
          {offer.skill.note && <p className="caution">{offer.skill.note}</p>}
          <div className="acts"><span>{skillWhen(offer.technology)}</span><button type="button" aria-label={`Read ${offer.skill.title}`} onClick={() => setReading(refOf(offer.skill))}>Read</button><button type="button" aria-label={`Add the skill ${offer.skill.title}`} onClick={() => onChange(withSuggestion(who, offer))}>Add</button></div>
        </div>))}
      {list.map((item, at) => (
        <div key={`${rowOf(item)} ${list.slice(0, at).filter((other) => rowOf(other) === rowOf(item)).length}`} className="skill-row">
          <div><button type="button" className="title-link" title="Read this skill" onClick={() => setReading(item.skill)}>{item.skill.title}</button><Origin skill={item.skill} />{onChange && <button type="button" className="round off" aria-label={`Remove the skill ${item.skill.title}`} title="Remove" onClick={() => save(list.toSpliced(at, 1))}><Icon name="close" /></button>}</div>
          <div className="acts">
            {onChange ? <select aria-label={`When ${item.skill.title} counts`} value={item.for} ref={(select) => { if (select && changed.current === rowOf(item)) { changed.current = ""; select.focus(); } }} onChange={(event) => { const next = { ...item, for: event.target.value }; changed.current = rowOf(next); save(list.with(at, next)); }}>{whenChoices(list, item, techs).map((id) => <option key={id} value={id}>{skillWhen(id)}</option>)}</select> : list.length > 1 && <span>{skillWhen(item.for)}</span>}
            <button type="button" aria-label={`Read ${item.skill.title}`} onClick={() => setReading(item.skill)}>Read</button>
            {onChange && <button type="button" aria-label={`Change the skill ${item.skill.title}`} onClick={() => setPicking(item)}>Change</button>}
          </div>
        </div>))}
      {!list.length && <p className="hint">No skill yet.</p>}
      {onChange && list.length < 20 && <button type="button" className="add-skill" onClick={() => setPicking("new")}><Icon name="plus" />{list.length ? "Add another skill" : "Pick a skill"}</button>}
      {picking !== null && <ChangeSkill state={state} agent={who} current={picking === "new" ? null : picking.skill} fits={(skill) => !!pickSkill(list, refOf(skill), picking === "new" ? null : picking)} onClose={() => setPicking(null)} onPick={(skill) => pick(refOf(skill))} />}
      {reading && <Dialog title="Skill" browse onClose={() => setReading(null)}><SkillReader state={state} skill={reading} onFollow={() => setReading(null)} /></Dialog>}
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
