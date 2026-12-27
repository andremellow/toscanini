import { useState } from "react";
import { api, type State } from "./api";
import type { CatalogSkill, Skill } from "./model";
import { Choices, messageOf, Problem } from "./ui";

type Tab = "computer" | "catalog" | "github";
const WHERE: Record<string, string> = { toscanini: "Toscanini", computer: "This computer" };

/** Which skill will be used, always in sight: the list may be scrolled, or on another tab. */
export const Chosen = ({ skill, onClear }: { skill: Skill | null; onClear: () => void }) => (
  <p className="chosen" aria-live="polite">{skill ? <>Skill: <strong>{skill.title}</strong>{skill.repo && <span className="quiet"> {skill.repo}</span>} <button type="button" className="link" onClick={onClear}>Remove</button></> : <span className="quiet">No skill picked yet. Click one in the list, or add it later.</span>}</p>
);

export function SkillPicker({ state, chosen, onChoose }: { state: State; chosen: Skill | null; onChoose: (skill: Skill) => void }) {
  const [tab, setTab] = useState<Tab>("computer");
  const [search, setSearch] = useState("");
  const [link, setLink] = useState("");
  const [found, setFound] = useState<Skill[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const all: Skill[] = tab === "computer" ? state.skills : tab === "catalog" ? state.catalog.skills : found;
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const list = all.filter((skill) => words.every((word) => `${skill.title} ${skill.about} ${(skill as CatalogSkill).label ?? ""} ${skill.projectName ?? ""}`.toLowerCase().includes(word)));
  async function look() {
    setBusy(true); setProblem(""); setFound([]);
    // With only one skill in the repository there is nothing to choose.
    try { const { skills } = await api.skillsOnGitHub(link); setFound(skills); if (skills.length === 1) onChoose(skills[0]); } catch (error) { setProblem(messageOf(error)); }
    setBusy(false);
  }
  return (
    <div className="picker">
      <Choices label="Where the skill comes from" value={tab} options={[["computer", "On this computer"], ["catalog", "Community"], ["github", "Any repository"]]} onChange={(next) => { setTab(next); setSearch(""); }} />
      {tab === "github"
        ? <><form className="row" onSubmit={(event) => { event.preventDefault(); look(); }}><input aria-label="Repository link" value={link} onChange={(event) => setLink(event.target.value)} placeholder="github.com/owner/repository" /><button className="outline" disabled={busy || !link.trim()}>{busy ? "Looking…" : "Find skills"}</button></form><Problem>{problem}</Problem></>
        : <input aria-label="Search skills" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search" />}
      <div className="cards">
        {list.map((skill) => {
          const community = tab === "catalog" ? (skill as CatalogSkill) : null;
          return (
            <button key={skill.id} type="button" className="card" aria-pressed={chosen?.id === skill.id} onClick={() => onChoose(skill)}>
              <span className="line"><strong>{skill.title}</strong><span className="quiet">{community ? community.label : skill.projectName ?? WHERE[skill.source] ?? ""}</span></span>
              <span className="about">{skill.about}</span>
              {community && <span className="quiet">{community.repo}{community.scripts ? `, ${community.scripts} scripts` : ""}</span>}
            </button>
          );
        })}
        {!list.length && <p className="quiet">{tab === "github" ? "Paste the link of any public repository that has skills, press Find skills and click the one you want." : search ? "No skill matches." : "No skills found on this computer yet."}</p>}
      </div>
    </div>
  );
}
