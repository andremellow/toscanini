import { useEffect, useRef, useState } from "react";
import { api, type State } from "./api";
import { dayOf, findSkills, listed, searchSkills, skillKey, skillsInUse, starsOf, techName, topicName, TOPICS, type Skill, type SkillFilter, type SkillRef } from "./model";
import { SkillFace, Star } from "./SkillFace";
import { aboutOf, inCatalog, SkillReader } from "./SkillReader";
import { Choices, messageOf, Problem } from "./ui";

type Tab = "used" | "computer" | "catalog" | "github";
export const SUBMIT = "https://toscanini.dev/submit/";
const WHERE: Record<string, string> = { toscanini: "Toscanini", computer: "This computer" };

/** Which skill will be used, always in sight: the list may be scrolled, or on another tab. */
export const Chosen = ({ skill, onClear }: { skill: Skill | null; onClear: () => void }) => (
  <p className="chosen" aria-live="polite">{skill ? <>Skill: <strong>{skill.title}</strong>{skill.repo && <span className="quiet"> {skill.repo}</span>} <button type="button" className="link" onClick={onClear}>Remove</button></> : <span className="quiet">No skill picked yet. Click one in the list, or add it later.</span>}</p>
);

/** The list of skills, like the one on toscanini.dev. To pick one, what it is and its whole text open beside the list, or over
    it on a phone. In a page, whoever has the list shows it. */
export function SkillPicker({ state, chosen, page = false, onChoose }: { state: State; chosen: SkillRef | null; page?: boolean; onChoose: (skill: Skill) => void }) {
  const used = skillsInUse(state.members, state.flows, state.projects);
  const [tab, setTab] = useState<Tab>("catalog");
  const [{ search, technology, topic, order }, setFilter] = useState<Required<SkillFilter>>({ search: "", technology: "", topic: "", order: "stars" });
  const [link, setLink] = useState("");
  const [found, setFound] = useState<Skill[]>([]);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [open, setOpen] = useState(!!chosen); // only a phone has to choose between the list and the skill
  const set = (part: SkillFilter) => setFilter((now) => ({ ...now, ...part }));
  const reading = open && !!chosen && !page, was = useRef(reading), toList = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null);
  // On a phone one takes the place of the other, and what had the focus goes out of sight. On a wide screen the button is hidden, and nothing moves.
  useEffect(() => {
    if (was.current === reading) return;
    was.current = reading;
    if (reading) { toList.current?.focus({ preventScroll: true }); return; }
    // The one in use may be far down the list, or not in it.
    const at = box.current?.querySelector<HTMLElement>('.skill-item[aria-pressed="true"]') ?? box.current?.querySelector<HTMLElement>('.browse-top [aria-pressed="true"]');
    at?.focus({ preventScroll: true });
    at?.scrollIntoView({ block: "nearest" });
  }, [reading]);
  const choose = (skill: Skill) => { setOpen(true); onChoose(skill); };
  // A search in a repository takes a while, so its answer needs what is on screen then, not what was there when it started.
  const now = useRef<{ tab: Tab; chosen: SkillRef | null; choose: (skill: Skill) => void } | null>(null);
  useEffect(() => { now.current = { tab, chosen, choose }; return () => { now.current = null; }; });

  // Each filter offers only what is there, counting what the other one lets through.
  const all = state.catalog.skills, tally = (ids: string[]) => ids.reduce((many, id) => many.set(id, (many.get(id) ?? 0) + 1), new Map<string, number>());
  const technologies = [...tally(findSkills(all, { topic }).flatMap((skill) => (skill.technologies.length ? skill.technologies : ["any"])))].toSorted(([a], [b]) => Number(b === "any") - Number(a === "any") || techName(a).localeCompare(techName(b)));
  const helps = tally(findSkills(all, { technology }).flatMap((skill) => skill.topics)), topics = Object.keys(TOPICS).filter((id) => helps.has(id));
  const list: Skill[] = tab === "catalog" ? findSkills(all, { search, technology, topic, order })
    : tab === "github" ? found : searchSkills(tab === "computer" ? state.skills : used.map(({ skill }) => ({ ...skill, about: aboutOf(state, skill) })), search);
  // Technology and subject only count in the community.
  const filtered = !!(search || (tab === "catalog" && (technology || topic))), clear = () => set(tab === "catalog" ? { search: "", technology: "", topic: "" } : { search: "" });

  async function look() {
    setBusy(true); setProblem(""); setFound([]);
    try {
      const { skills, total } = await api.skillsOnGitHub(link), screen = now.current;
      setFound(skills); setTotal(total);
      // With only one skill in the repository there is nothing to choose, unless the person chose another one or left meanwhile.
      if (skills.length === 1 && screen?.tab === "github" && screen.chosen === chosen) screen.choose(skills[0]);
    } catch (error) { setProblem(messageOf(error)); }
    setBusy(false);
  }
  return (
    <div ref={box} className={`picker${page ? " in-page" : ""}${reading ? " reading" : ""}`}>
      <div className="browse-top">
        <Choices label="Where the skill comes from" value={tab} options={[["catalog", "Community"], ...(used.length ? [["used", "In use"] as [Tab, string]] : []), ["computer", state.web ? "From Toscanini" : "On this computer"], ["github", "Any repository"]]} onChange={(next) => { setTab(next); set({ search: "" }); }} />
        {tab === "github"
          ? <form className="row" onSubmit={(event) => { event.preventDefault(); look(); }}><input aria-label="Repository link" value={link} onChange={(event) => setLink(event.target.value)} placeholder="github.com/owner/repository" /><button className="outline" disabled={busy || !link.trim()}>{busy ? "Looking…" : "Find skills"}</button></form>
          : <div className="find">
            <label><span>Search</span><input type="search" value={search} onChange={(event) => set({ search: event.target.value })} placeholder={tab === "catalog" ? "Skill, author or service" : "Search"} /></label>
            {tab === "catalog" && <>
              <label><span>Technology</span><select value={technology} onChange={(event) => set({ technology: event.target.value })}><option value="">Every technology</option>{technologies.map(([id, many]) => <option key={id} value={id}>{`${id === "any" ? "Works with any" : techName(id)} (${many})`}</option>)}</select></label>
              <label><span>Order by</span><select value={order} onChange={(event) => set({ order: event.target.value as "stars" | "new" })}><option value="stars">Most stars</option><option value="new">Recently updated</option></select></label>
            </>}
          </div>}
        {tab === "catalog" && <div className="chips" role="group" aria-label="Helps with">{["", ...topics].map((id) => <button key={id} type="button" className="chip" aria-pressed={topic === id} onClick={() => set({ topic: id })}>{id ? topicName(id) : "All"}</button>)}</div>}
      </div>
      <Problem>{tab === "github" && problem}</Problem>
      <div className="browse-list">
        <p className="quiet many"><span role="status">{tab === "github" ? found.length > 1 && (total > found.length ? `The first ${found.length} of ${total} skills. For another one, paste the link of its folder.` : `${total} skills. Your agent only uses the ones you pick.`) : `${list.length} ${list.length === 1 ? "skill" : "skills"}`}</span>{tab !== "github" && filtered && <button type="button" className="link" onClick={clear}>Clear filters</button>}</p>
        <ul>{list.map((skill) => {
          const known = inCatalog(state, skill), by = tab === "used" ? used.find((item) => skillKey(item.skill) === skillKey(skill))!.by : [];
          return (
            <li key={skillKey(skill)}><button type="button" className="skill-item" data-skill={skillKey(skill)} aria-pressed={page ? undefined : !!chosen && skillKey(chosen) === skillKey(skill)} onClick={() => choose(skill)}>
              <SkillFace topic={known?.topics[0]} size={38} />
              <span className="what"><strong>{skill.title}</strong><span className="about">{skill.about}</span>
                <small>{skill.repo ?? skill.projectName ?? WHERE[skill.source] ?? ""}{tab === "used" && skill.sha && `, locked at ${skill.sha.slice(0, 7)}`}</small>
                {by.length > 0 && <small>Used by {listed([...new Set(by.map((use) => use.name))])}</small>}</span>
              {known && <><span className="helps"><span>{known.label ?? (listed(known.technologies.map(techName)) || "Any technology")}</span> <span className="quiet">{known.topics.map(topicName).join(", ")}</span></span>
                <span className="stars">{known.stars !== null && <span className="star" aria-label={`${starsOf(known.stars)} stars`}><Star />{starsOf(known.stars)}</span>}{(!skill.sha || skill.sha === known.sha) && <span className="quiet">Updated {dayOf(known.updated, false)}</span>}</span></>}
            </button></li>
          );
        })}</ul>
        {!list.length && (tab === "catalog" ? <div className="none"><p><strong>Nobody has submitted this one yet</strong></p><p className="quiet">Know a good skill for it? <a href={SUBMIT} target="_blank" rel="noreferrer">Submit it</a>, or choose Any repository to use it now.</p></div>
          : <p className="quiet none">{tab === "github" ? "Paste the link of any public repository that has skills, press Find skills and click the one you want." : search ? "No skill matches." : "No skills found on this computer yet."}</p>)}
      </div>
      {!page && <div key={chosen ? skillKey(chosen) : ""} className="browse-one">
        {chosen ? <><button ref={toList} type="button" className="link to-list" onClick={() => setOpen(false)}>Back to the list</button><SkillReader state={state} skill={chosen} picking /></> : <p className="quiet none">Click a skill to see what it does, its stars, its license and its whole text here.</p>}
      </div>}
    </div>
  );
}
