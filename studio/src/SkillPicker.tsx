import { useEffect, useRef, useState } from "react";
import { api, type State } from "./api";
import { listed, skillKey, skillsInUse, techName, topicName, type CatalogSkill, type Skill, type SkillRef } from "./model";
import { SkillReader } from "./SkillReader";
import { Choices, Dialog, messageOf, Problem } from "./ui";

type Tab = "used" | "computer" | "catalog" | "github";
const SUGGEST = `https://github.com/andremellow/toscanini/issues/new?${new URLSearchParams({ title: "Skill: ", body: "Link of the skill on GitHub:\n\nWhat it is good for:\n\nTechnology, if it is for one:\n" })}`;
const WHERE: Record<string, string> = { toscanini: "Toscanini", computer: "This computer" };

const searched = (skill: Skill & Partial<CatalogSkill>) => [skill.title, skill.about, skill.repo, skill.by, skill.label, skill.projectName, ...(skill.technologies ?? []).map(techName), ...(skill.topics ?? []).map(topicName)].join(" ").toLowerCase();

/** Which skill will be used, always in sight: the list may be scrolled, or on another tab. */
export function Chosen({ state, skill, onClear }: { state: State; skill: Skill | null; onClear: () => void }) {
  const [reading, setReading] = useState(false);
  return <>
    <p className="chosen" aria-live="polite">{skill ? <>Skill: <strong>{skill.title}</strong>{skill.repo && <span className="quiet"> {skill.repo}</span>} <button type="button" className="link" onClick={() => setReading(true)}>Read it</button> <button type="button" className="link" onClick={onClear}>Remove</button></> : <span className="quiet">No skill picked yet. Click one in the list, or add it later.</span>}</p>
    {reading && skill && <Dialog title="Skill" wide onClose={() => setReading(false)}><SkillReader state={state} skill={skill} picking /></Dialog>}
  </>;
}

/** It opens on the community, where the whole list is. With `inUse`, on the skills that agents and teammates already follow. */
export function SkillPicker({ state, chosen, inUse = false, onChoose }: { state: State; chosen: SkillRef | null; inUse?: boolean; onChoose: (skill: Skill) => void }) {
  const used = skillsInUse(state.members, state.flows, state.projects);
  const [tab, setTab] = useState<Tab>(inUse && used.length ? "used" : "catalog");
  const [technology, setTechnology] = useState("");
  const [topic, setTopic] = useState("");
  const [search, setSearch] = useState("");
  const [link, setLink] = useState("");
  const [found, setFound] = useState<Skill[]>([]);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  // A search in a repository takes a while, so its answer needs what is on screen then, not what was there when it started.
  const now = useRef<{ tab: Tab; chosen: SkillRef | null; onChoose: (skill: Skill) => void } | null>(null);
  useEffect(() => { now.current = { tab, chosen, onChoose }; return () => { now.current = null; }; });
  const aboutOf = (skill: SkillRef) => [...state.skills, ...state.catalog.skills].find((other) => other.id === skill.id)?.about ?? "";
  const byStars = state.catalog.skills.toSorted((a, b) => (b.stars ?? 0) - (a.stars ?? 0));
  // Each filter offers only what is there, with how many, counting what the other one lets through.
  const forTechnology = (skill: CatalogSkill) => !technology || (technology === "any" ? !skill.technologies.length : skill.technologies.includes(technology)), forTopic = (skill: CatalogSkill) => !topic || skill.topics.includes(topic);
  const tally = (lists: string[][]) => [...lists.flat().reduce((all, id) => all.set(id, (all.get(id) ?? 0) + 1), new Map<string, number>())];
  const technologies = tally(byStars.filter(forTopic).map((skill) => (skill.technologies.length ? skill.technologies : ["any"]))).toSorted(([a], [b]) => Number(b === "any") - Number(a === "any") || techName(a).localeCompare(techName(b)));
  const topics = tally(byStars.filter(forTechnology).map((skill) => skill.topics)).toSorted(([a], [b]) => topicName(a).localeCompare(topicName(b)));
  const all: Skill[] = tab === "used" ? used.map(({ skill }) => ({ ...skill, about: aboutOf(skill) })) : tab === "computer" ? state.skills : tab === "catalog" ? byStars.filter((skill) => forTechnology(skill) && forTopic(skill)) : found;
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  // The ones with the words in their name come first, and the others keep their order.
  const named = (skill: Skill) => words.every((word) => skill.title.toLowerCase().includes(word));
  const list = all.filter((skill) => words.every((word) => searched(skill).includes(word))).toSorted((a, b) => Number(named(b)) - Number(named(a)));
  const filtered = !!(technology || topic);
  async function look() {
    setBusy(true); setProblem(""); setFound([]);
    try {
      const { skills, total } = await api.skillsOnGitHub(link), screen = now.current;
      setFound(skills); setTotal(total);
      // With only one skill in the repository there is nothing to choose, unless the person chose another one or left meanwhile.
      if (skills.length === 1 && screen?.tab === "github" && screen.chosen === chosen) screen.onChoose(skills[0]);
    } catch (error) { setProblem(messageOf(error)); }
    setBusy(false);
  }
  return (
    <div className="picker">
      <Choices label="Where the skill comes from" value={tab} options={[...(used.length ? [["used", "In use"] as [Tab, string]] : []), ["computer", state.web ? "From Toscanini" : "On this computer"], ["catalog", "Community"], ["github", "Any repository"]]} onChange={(next) => { setTab(next); setSearch(""); }} />
      {tab === "github"
        ? <><form className="row" onSubmit={(event) => { event.preventDefault(); look(); }}><input aria-label="Repository link" value={link} onChange={(event) => setLink(event.target.value)} placeholder="github.com/owner/repository" /><button className="outline" disabled={busy || !link.trim()}>{busy ? "Looking…" : "Find skills"}</button></form><Problem>{problem}</Problem>{found.length > 1 && <p className="quiet">{total > found.length ? `The first ${found.length} of ${total} skills. For another one, paste the link of its folder.` : `${total} skills. Your agent only uses the ones you pick.`}</p>}</>
        : <input aria-label="Search skills" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search" />}
      {tab === "catalog" && <div className="row filters">
        <select aria-label="Technology" value={technology} onChange={(event) => setTechnology(event.target.value)}><option value="">Every technology</option>{technologies.map(([id, many]) => <option key={id} value={id}>{`${id === "any" ? "Works with any" : techName(id)} (${many})`}</option>)}</select>
        <select aria-label="Subject" value={topic} onChange={(event) => setTopic(event.target.value)}><option value="">Every subject</option>{topics.map(([id, many]) => <option key={id} value={id}>{`${topicName(id)} (${many})`}</option>)}</select>
        <span className="quiet" role="status">{list.length} {list.length === 1 ? "skill" : "skills"}</span>{(filtered || search) && <button type="button" className="link" onClick={() => { setTechnology(""); setTopic(""); setSearch(""); }}>Clear</button>}
      </div>}
      <div className="cards">
        {list.map((skill) => {
          const community = tab === "catalog" ? (skill as CatalogSkill) : null, by = tab === "used" ? used.find((item) => skillKey(item.skill) === skillKey(skill))!.by : [];
          return (
            <button key={skillKey(skill)} type="button" className="card" aria-pressed={!!chosen && skillKey(chosen) === skillKey(skill)} onClick={() => onChoose(skill)}>
              <span className="line"><strong>{skill.title}</strong><span className="quiet">{community ? community.label ?? listed(community.technologies.slice(0, 2).map(techName)) : skill.projectName ?? WHERE[skill.source] ?? ""}</span></span>
              <span className="about">{skill.about}</span>
              {community && <><span className="quiet">{community.topics.map(topicName).join(", ")}</span><span className="quiet">{community.repo}{community.stars && `, ${Intl.NumberFormat("en", { notation: "compact" }).format(community.stars)} stars`}{community.scripts > 0 && `, ${community.scripts} ${community.scripts === 1 ? "script" : "scripts"}`}</span></>}
              {by.length > 0 && <>{skill.repo && <span className="quiet">{skill.repo}{skill.sha && `, locked at ${skill.sha.slice(0, 7)}`}</span>}<span className="quiet">Used by {listed([...new Set(by.map((use) => use.name))])}</span></>}
            </button>
          );
        })}
        {!list.length && <p className="quiet">{tab === "github" ? "Paste the link of any public repository that has skills, press Find skills and click the one you want." : search || filtered ? "No skill matches." : "No skills found on this computer yet."}</p>}
      </div>
      {tab === "catalog" && <p className="quiet suggest">Toscanini chooses this list and does not maintain the skills. <a href={SUGGEST} target="_blank" rel="noreferrer">Suggest a skill</a></p>}
    </div>
  );
}
