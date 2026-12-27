import { showPicked } from "./ui";
import { useState } from "react";
import { SkillText } from "./AgentPanel";
import type { State } from "./api";
import type { CatalogSkill, Skill } from "./model";
import { SkillPicker } from "./SkillPicker";

export function Skills({ state }: { state: State }) {
  const [skill, setSkill] = useState<Skill | null>(null);
  const community = skill?.source === "catalog" ? (skill as CatalogSkill) : null;
  return (
    <main className="page two">
      <section><h1>Skills</h1><SkillPicker state={state} chosen={skill} onChoose={(next) => { setSkill(next); showPicked(); }} /></section>
      <section className="reader" aria-live="polite">
        {skill ? <>
          {community && <p className="quiet">By {community.by}. {community.stars.toLocaleString("en")} stars on GitHub on {state.catalog.checked}. License: {community.license}. {community.scripts ? `Comes with ${community.scripts} scripts.` : "No scripts."} Toscanini does not maintain it.</p>}
          {skill.repo && <p><a href={`https://github.com/${skill.repo}${skill.path ? `/tree/${skill.sha ?? "HEAD"}/${skill.path}` : ""}`} target="_blank" rel="noreferrer">Open on GitHub</a></p>}
          <SkillText skill={skill} />
        </> : <p className="quiet">Pick a skill to read it. You add skills to agents in the flow.</p>}
      </section>
    </main>
  );
}
