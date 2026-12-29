import { useEffect, useState } from "react";
import { api, type State } from "./api";
import { dayOf, listed, skillKey, skillLink, skillsInUse, starsOf, techName, topicName, type CatalogSkill, type Skill, type SkillRef } from "./model";
import { lookOf, SkillFace, Star } from "./SkillFace";
import { blocksOf, inline } from "./skillText";
import { messageOf } from "./ui";

const FROM: Record<SkillRef["source"], string> = { toscanini: "Toscanini", computer: "This computer", project: "A project", catalog: "", github: "" };
/** Where a skill comes from. On GitHub it is a link to the exact version in use. */
export function Origin({ skill }: { skill: SkillRef }) {
  const link = skillLink(skill), text = FROM[skill.source] || `github.com/${skill.repo}`;
  return <span className="from">{link ? <a href={link} target="_blank" rel="noreferrer" title="Open on GitHub">{text}</a> : text}{skill.sha && `, locked at ${skill.sha.slice(0, 7)}`}</span>;
}

const count = (many: number, word: string) => `${many} ${word}${many === 1 ? "" : "s"}`;
/** What the community list knows about a skill, wherever it was picked from. */
export const inCatalog = (state: State, skill: SkillRef): CatalogSkill | undefined => state.catalog.skills.find((other) => other.id === skill.id || (!!skill.repo && other.repo === skill.repo && (other.path ?? "") === (skill.path ?? "")));
export const aboutOf = (state: State, skill: SkillRef & Partial<Skill>) => skill.about || inCatalog(state, skill)?.about || state.skills.find((other) => other.id === skill.id)?.about || "";

/** All there is to know about a skill: what it does, where it comes from, who follows it, and its whole text.
    In a dialog, `onFollow` closes it when a link to who uses the skill is followed. While `picking` one there are only names,
    because leaving would lose what was typed. */
export function SkillReader({ state, skill, users = true, picking = false, onFollow }: { state: State; skill: SkillRef; users?: boolean; picking?: boolean; onFollow?: () => void }) {
  const known = inCatalog(state, skill), link = skillLink(skill), about = aboutOf(state, skill), from = FROM[skill.source] || skill.repo;
  // Who picked it before may follow another version, and what was read of the one in the list does not count for it.
  const same = known && (!skill.sha || skill.sha === known.sha);
  const by = users ? skillsInUse(state.members, state.flows, state.projects).find((item) => skillKey(item.skill) === skillKey(skill))?.by ?? [] : [];
  const facts: [string, React.ReactNode][] = [
    ...(known ? [["Technology", listed(known.technologies.map(techName)) || "Any technology"], ...(known.label ? [["For", known.label]] : []), ["Helps with", known.topics.map(topicName).join(", ")]] as [string, string][] : []),
    ...(same ? [["Updated", dayOf(known.updated)]] as [string, string][] : []),
    ...(skill.sha ? [["Version", <code>{skill.sha.slice(0, 7)}</code>]] as [string, React.ReactNode][] : []),
    ...(same ? [["Checked", dayOf(state.catalog.checked)], ["License", known.license], ["Brings", known.files === 1 ? "One file" : `${count(known.files, "file")}, ${known.scripts ? `with ${count(known.scripts, "script")}` : "no scripts"}`]] as [string, string][] : []),
  ];
  return (
    <article className="skill-view">
      <div className="skill-columns">
        <header>
          <div className="skill-head"><SkillFace topic={known?.topics[0]} size={52} /><div><h2>{skill.title}</h2><p className="quiet">{known && `by ${known.by}, in `}{link ? <a href={link} target="_blank" rel="noreferrer" title="Open on GitHub">{from}</a> : from}</p></div></div>
          {about && <p className="skill-about">{about}</p>}
          {by.length > 0 && <p className="skill-by">Used by {picking ? listed(by.map((use) => `${use.name} (${use.where})`)) : by.map((use, at) => <span key={`${use.href} ${use.name}`}>{at > 0 && ", "}<a href={use.href} onClick={onFollow}>{use.name}</a> <span className="quiet">({use.where})</span></span>)}</p>}
        </header>
        <aside aria-label="About this skill">
          {known && <div className="strip" style={{ background: lookOf(known.topics[0]).color }}><strong>{known.stars === null ? "Stars not noted" : <><Star /> {starsOf(known.stars)} stars</>}</strong>{known.inRepo > 1 && known.stars !== null && <span>For the whole repository, which has {known.inRepo} skills.</span>}</div>}
          <div className="facts-box">
            {facts.length > 0 && <dl>{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>}
            {same && known.scripts > 0 && <p className="caution">It brings {count(known.scripts, "script")} your agent may run. Read before you accept.</p>}
            {known && !same && <p className="caution">This is not the version of the community list. We did not read this one.</p>}
            {known?.note && <p className="good-to-know"><strong>Good to know.</strong> {known.note}</p>}
            <p className="quiet">{known ? "Toscanini does not maintain it and did not try it. Read it before you use it." : skill.source === "toscanini" ? "It comes with Toscanini." : "It is not in the community list. Read it before you use it."}</p>
            {link && <a className="outline" href={link} target="_blank" rel="noreferrer">Open on GitHub</a>}
          </div>
        </aside>
        <section><h3>What the agent reads</h3><SkillText skill={skill} /></section>
      </div>
    </article>
  );
}

const Line = ({ text }: { text: string }) => <>{inline(text).map((part, at) => (part.kind === "code" ? <code key={at}>{part.text}</code> : part.kind === "strong" ? <strong key={at}>{part.text}</strong> : part.kind === "em" ? <em key={at}>{part.text}</em> : part.text))}</>;
function SkillText({ skill }: { skill: SkillRef }) {
  const [text, setText] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let current = true;
    setText(null); setProblem("");
    api.skillText(skill).then((result) => current && setText(result.text), (error) => current && setProblem(messageOf(error)));
    return () => { current = false; };
  }, [skill.id, skill.sha, tries]);
  if (problem) return <p className="problem">{problem} <button type="button" className="link" onClick={() => setTries(tries + 1)}>Try again</button></p>;
  if (text === null) return <p className="quiet">Opening…</p>;
  return <div className="reads">{blocksOf(text).map(({ kind, text, depth = 0, mark }, at) => (
    kind === "h" ? <h4 key={at}><Line text={text} /></h4> : kind === "c" ? <pre key={at}>{text}</pre>
      : kind === "l" ? <p key={at} className="item" style={{ marginLeft: depth * 14 }}><span>{mark}</span><span><Line text={text} /></span></p> : <p key={at} className={kind === "q" ? "said-so" : undefined}><Line text={text} /></p>))}</div>;
}

/** The skills of someone, one at a time. */
export function SkillsOf({ state, skills, none }: { state: State; skills: SkillRef[]; none: string }) {
  const [picked, setPicked] = useState("");
  const shown = skills.find((skill) => skillKey(skill) === picked) ?? skills[0];
  if (!shown) return <p>{none}</p>;
  return <>
    {skills.length > 1 && <div className="chips" role="group" aria-label="Which skill to read">{skills.map((skill) => <button key={skillKey(skill)} type="button" className="chip" aria-pressed={skill === shown} onClick={() => setPicked(skillKey(skill))}>{skill.title}</button>)}</div>}
    <SkillReader state={state} skill={shown} users={false} />
  </>;
}
