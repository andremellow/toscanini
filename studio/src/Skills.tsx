import { useState } from "react";
import type { State } from "./api";
import type { SkillRef } from "./model";
import { SkillPicker } from "./SkillPicker";
import { SkillReader } from "./SkillReader";
import { showPicked } from "./ui";

export function Skills({ state }: { state: State }) {
  const [skill, setSkill] = useState<SkillRef | null>(null);
  return (
    <main className="page two">
      <section><h1>Skills</h1><SkillPicker state={state} chosen={skill} inUse onChoose={(next) => { setSkill(next); showPicked(); }} /></section>
      <section className="reader" aria-live="polite">
        {skill ? <SkillReader state={state} skill={skill} /> : <p className="quiet">Pick a skill to read it, see where it comes from and who uses it. You give skills to agents in a flow and to teammates in Team.</p>}
      </section>
    </main>
  );
}
