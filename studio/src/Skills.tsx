import { useLayoutEffect, useRef, useState } from "react";
import type { State } from "./api";
import { skillKey, skillsInUse, type SkillRef } from "./model";
import { SkillPicker, SUBMIT } from "./SkillPicker";
import { SkillReader } from "./SkillReader";

/** The list, and the page of one skill. The list stays as it was left, with its filters and place, for when the person comes back. */
export function Skills({ state, id, go }: { state: State; id: string; go: (hash: string) => void }) {
  const [seen, setSeen] = useState<SkillRef[]>([]); // the ones found in a repository are nowhere else
  const left = useRef<{ key: string; scroll: number } | null>(null), back = useRef<HTMLAnchorElement>(null);
  const wanted = (skill: SkillRef) => encodeURIComponent(skillKey(skill)) === id;
  const skill = !id ? null : [...seen, ...skillsInUse(state.members, state.flows, state.projects).map((item) => item.skill), ...state.catalog.skills, ...state.skills].find(wanted) ?? null;
  const open = !!skill;
  useLayoutEffect(() => {
    if (open) { scrollTo(0, 0); back.current?.focus({ preventScroll: true }); return; }
    if (!left.current) return;
    const { key, scroll } = left.current;
    scrollTo(0, scroll);
    [...document.querySelectorAll<HTMLElement>("[data-skill]")].find((item) => item.dataset.skill === key)?.focus({ preventScroll: true });
  }, [open]);
  return (
    <main className="page">
      {skill && <section aria-label={skill.title}><p className="to-skills"><a ref={back} href="#/skills">Back to skills</a></p><SkillReader key={skillKey(skill)} state={state} skill={skill} /><p className="quiet foot-note">To use it, open an agent in a flow, or a teammate in Team, and press Pick a skill.</p></section>}
      <section hidden={open}>
        {id && !skill && <p className="well">{/^github(:|%3A)/i.test(id) ? "This skill came from a repository and is not kept here. Choose Any repository and find it again." : "This skill is not here anymore, or it has another version now. Look for it by name."}</p>}
        <div className="title"><div><h1>Skills</h1><p className="lead">For any language, framework or service, especially one you have never used. Read a skill before you use it.</p></div><a className="outline" href={SUBMIT} target="_blank" rel="noreferrer">Submit yours</a></div>
        <SkillPicker state={state} chosen={skill} page onChoose={(next) => { setSeen((now) => [next, ...now.filter((other) => skillKey(other) !== skillKey(next))]); left.current = { key: skillKey(next), scroll: scrollY }; go(`#/skills/${encodeURIComponent(skillKey(next))}`); }} />
        <p className="quiet foot-note">We choose what goes on the community list. For each skill we read its instructions and every script it brings, in the exact version we link to. We did not run them, and we maintain only the ones by Toscanini.</p>
      </section>
    </main>
  );
}
