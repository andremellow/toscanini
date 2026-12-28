import { useEffect, useState } from "react";
import { api, type State } from "./api";
import { listed, skillKey, skillLink, skillsInUse, techName, type CatalogSkill, type SkillRef } from "./model";
import { messageOf } from "./ui";

const FROM: Record<SkillRef["source"], string> = { toscanini: "Toscanini", computer: "This computer", project: "A project", catalog: "", github: "" };
/** Where a skill comes from. On GitHub it is a link to the exact version in use. */
export function Origin({ skill }: { skill: SkillRef }) {
  const link = skillLink(skill), text = FROM[skill.source] || `github.com/${skill.repo}`;
  return <span className="from">{link ? <a href={link} target="_blank" rel="noreferrer" title="Open on GitHub">{text}</a> : text}{skill.sha && `, locked at ${skill.sha.slice(0, 7)}`}</span>;
}

const count = (many: number, word: string) => `${many} ${word}${many === 1 ? "" : "s"}`;
const inCatalog = (state: State, skill: SkillRef): CatalogSkill | undefined => state.catalog.skills.find((other) => other.id === skill.id || (!!skill.repo && other.repo === skill.repo && (other.path ?? "") === (skill.path ?? "")));

/** All there is to know about a skill: where it comes from, who follows it, and its whole text.
    In a dialog, `onFollow` closes it when a link to who uses the skill is followed. While `picking` one there are only names,
    because leaving would lose what was typed. */
export function SkillReader({ state, skill, users = true, picking = false, onFollow }: { state: State; skill: SkillRef; users?: boolean; picking?: boolean; onFollow?: () => void }) {
  const known = inCatalog(state, skill), link = skillLink(skill);
  const by = users ? skillsInUse(state.members, state.flows, state.projects).find((item) => skillKey(item.skill) === skillKey(skill))?.by ?? [] : [];
  return (
    <article className="skill-text">
      <h2>{skill.title}</h2>
      <p className="quiet"><Origin skill={skill} /></p>
      {known && <p className="quiet">By {known.by}. {known.stars && `${known.stars.toLocaleString("en")} stars on GitHub on ${state.catalog.checked}. `}{known.license ? `License: ${known.license}. ` : "No license. "}{known.scripts ? `Comes with ${count(known.scripts, "script")}. ` : "No scripts. "}Toscanini does not maintain it.</p>}
      {known && known.technologies.length > 0 && <p className="quiet">For {known.technologies.map(techName).join(", ")}.</p>}
      {known?.note && <p className="caution">{known.note}</p>}
      {link && <p><a className="outline" href={link} target="_blank" rel="noreferrer">Open on GitHub</a></p>}
      {by.length > 0 && <p>Used by {picking ? listed(by.map((use) => `${use.name} (${use.where})`)) : by.map((use, at) => <span key={`${use.href} ${use.name}`}>{at > 0 && ", "}<a href={use.href} onClick={onFollow}>{use.name}</a> <span className="quiet">({use.where})</span></span>)}</p>}
      <SkillText skill={skill} />
    </article>
  );
}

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
  return problem ? <p className="problem">{problem} <button type="button" className="link" onClick={() => setTries(tries + 1)}>Try again</button></p> : text === null ? <p className="quiet">Opening…</p> : <pre>{text}</pre>;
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
