import { sidesOf, type FlowView } from "./Canvas";
import { labelsOf, modeOf } from "./labels";
import { joining, listed, rejectStep, type Step } from "./model";
import { Face, Icon } from "./ui";

const HOW = { "Pick one": "Only the one that fits each folder runs", "In turn": "One after the other", Together: "At the same time" };

/** The flow from top to bottom, for a phone: it needs no mouse, no dragging and no scrolling to the side. */
export function Column({ selected, onSwitch, onSelect, onAdd, onMode, onStep, ...view }: FlowView) {
  const { flow: { steps }, task, running, type } = view;
  const plus = (at: number) => <button type="button" className="between" aria-label={at === 0 ? "New step at the start" : at === steps.length ? "New step at the end" : `New step between ${steps[at - 1].name} and ${steps[at].name}`} onClick={() => onAdd({ gap: at })}><span><Icon name="plus" /></span></button>;
  const goesBack = (step: Step) => [...new Set(step.agents.flatMap((agent) => { const to = rejectStep(view.flow, agent); return to && steps.indexOf(to) < steps.indexOf(step) ? [to.name] : []; }))];
  return (
    <div className="column">
      <div className="end">Task</div>
      {steps.map((step, at) => {
        const last = step.agents.at(-1), inside = joining(step, task).length, mode = modeOf(step), backs = goesBack(step);
        return (
          <div key={step.id}>
            {plus(at)}
            <section className={running === at ? "box working" : "box"} aria-label={step.name}>
              <button type="button" className="box-head" aria-label={`Edit the step ${step.name}`} onClick={() => onStep(step.id)}><strong>{step.name}</strong><span className="link">{last && !inside ? "Skipped. Edit" : "Edit"}</span></button>
              {step.agents.length > 1 && <button type="button" className="mode" aria-label={`${step.name}: ${HOW[mode]}. Tap to change.`} onClick={() => onMode(step)}>{HOW[mode]}<Icon name="swap" /></button>}
              {step.agents.map((agent) => {
                const { joins, on, here, tag, sub, now } = labelsOf(view, step, agent);
                return (
                  <div key={agent.id} className="line-up">
                    <button type="button" className={["node", !joins && "out", now === "working" && joins && "working"].filter(Boolean).join(" ")} aria-pressed={selected === agent.id} onClick={() => onSelect(agent.id)}>
                      <Face face={agent.face} color={joins ? agent.color : "#77777C"} size={34} />
                      <span className="words"><strong>{agent.name}</strong><span className={now === "done" && joins ? "sub good" : "sub"}>{sub}</span>{tag && <span className={here ? "note here" : "note"}>{tag}</span>}</span>
                    </button>
                    {type && <label className="switch"><input type="checkbox" role="switch" aria-label={`${agent.name} joins in ${type.name}`} checked={on} onChange={(event) => onSwitch(agent.id, event.target.checked)} /></label>}
                  </div>
                );
              })}
              <button type="button" className="fill" aria-label={`Add an agent to ${step.name}`} onClick={() => onAdd(last ? { beside: last.id } : { step: step.id })}><Icon name="plus" />Add an agent</button>
              {backs.length > 0 && <p className="returns">If rejected, back to {listed(backs)}</p>}
              {sidesOf(step).length > 0 && <button type="button" className="your-ok beside-mark" onClick={() => onStep(step.id)}>{sidesOf(step).join(". ")}</button>}
              {step.approval && (!last || inside > 0) && <button type="button" className="your-ok" onClick={() => onStep(step.id)}>Then it waits for your OK</button>}
            </section>
          </div>
        );
      })}
      {plus(steps.length)}
      <div className={running >= steps.length ? "end finished" : "end"}>PR</div>
      {!steps.length && <p className="quiet">Empty flow. Tap + to make the first step.</p>}
    </div>
  );
}
