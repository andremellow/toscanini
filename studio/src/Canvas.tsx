import { useEffect, useRef, useState } from "react";
import { backTo, condition, findAgent, fits, joining, skillsFor, techName, typesOf, type Agent, type Flow, type Place, type Project, type Step, type Task, type WorkType } from "./model";
import { Face, Icon } from "./ui";

const NODE_H = 50, ROW_GAP = 22, TOP = 52, EDGE = 7, RAIL = 24; // EDGE: how far a step's box reaches past its agents
const STEP = "step:"; // what is being dragged: a step, or else an agent
type Props = {
  flow: Flow; project: Project | null; task: Task; running: number; selected: string | null;
  /** While one type of work is shown, every agent gets a switch for it. */
  type: WorkType | null; onSwitch: (id: string, on: boolean) => void;
  onSelect: (id: string | null) => void; onAdd: (where: Place) => void; onMove: (id: string, where: Place) => void; onMode: (step: Step) => void;
  onStep: (id: string) => void; onMoveStep: (id: string, gap: number) => void;
};

export function Canvas({ flow, project, task, running, selected, type, onSwitch, onSelect, onAdd, onMove, onMode, onStep, onMoveStep }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(1200);
  const [over, setOver] = useState("");
  const dragged = useRef<string | null>(null);
  useEffect(() => {
    const element = box.current!;
    const watch = new ResizeObserver(() => setRoom(element.clientWidth - 32));
    watch.observe(element);
    return () => watch.disconnect();
  }, []);

  const { steps } = flow;
  const nodeW = selected ? 142 : 152, gapW = selected ? 38 : 46, endW = selected ? 50 : 66;
  const rows = Math.max(3, ...steps.map((step) => step.agents.length));
  const bodyH = rows * NODE_H + (rows - 1) * ROW_GAP, middle = TOP + bodyH / 2;
  const width = endW * 2 + steps.length * nodeW + (steps.length + 1) * gapW;
  const scale = Math.max(0.7, Math.min(1.12, room / width));
  const left = (at: number) => endW + gapW + at * (nodeW + gapW);
  const gapLeft = (at: number) => endW + at * (nodeW + gapW);
  const stackH = (count: number) => Math.max(1, count) * NODE_H + (Math.max(1, count) - 1) * ROW_GAP; // an empty step keeps the room of one agent
  const ys = (step?: Step) => (step?.agents.length ? step.agents.map((_, row) => middle - stackH(step.agents.length) / 2 + row * (NODE_H + ROW_GAP) + NODE_H / 2) : [middle]);
  const curve = (x1: number, y1: number, x2: number, y2: number) => (y1 === y2 ? `M${x1} ${y1}H${x2}` : `M${x1} ${y1}C${(x1 + x2) / 2} ${y1} ${(x1 + x2) / 2} ${y2} ${x2} ${y2}`);
  const wires = Array.from({ length: steps.length + 1 }, (_, at) => {
    const start = gapLeft(at), center = start + gapW / 2;
    return ys(steps[at - 1]).map((y) => curve(start, y, center, middle)).join("") + ys(steps[at]).map((y) => curve(center, middle, start + gapW, y)).join("");
  });

  const bottom = (step: Step) => middle + stackH(step.agents.length) / 2 + 8;
  // One line per step that work goes back to, shared by everyone who sends it there. The closest step gets the line nearest to the boxes.
  const chosen = findAgent(flow, selected);
  const returns = steps.map((step, to) => {
    const from = steps.flatMap((other, at) => (at > to && other.agents.some((agent) => agent.onReject === backTo(step)) ? [at] : []));
    return { step, to, from, strong: !!chosen && steps.findIndex((other) => other.agents.includes(chosen)) > to && chosen.onReject === backTo(step) };
  }).filter(({ from }) => from.length).reverse();
  const anyStrong = returns.some(({ strong }) => strong);
  const backs = returns.map(({ step, to, from, strong }, row) => {
    const rail = TOP + bodyH + 24 + row * RAIL, x = left(to) + nodeW / 2 - 12, end = bottom(step) + 2;
    // A step that sends work to more than one place has its lines side by side.
    const exit = (at: number) => left(at) + nodeW / 2 + 12 + returns.filter((other, before) => before < row && other.from.includes(at)).length * 9;
    return { id: step.id, name: step.name, strong, rail, x, line: from.map((at) => `M${exit(at)} ${bottom(steps[at])}V${rail}`).join("") + `M${exit(from.at(-1)!)} ${rail}H${x}V${end}`, tip: `M${x - 5} ${end + 6}L${x} ${end}L${x + 5} ${end + 6}` };
  });
  const height = TOP + bodyH + 58 + Math.max(0, backs.length - 1) * RAIL;

  const allow = (key: string) => (event: React.DragEvent) => { event.preventDefault(); if (over !== key) setOver(key); };
  const drop = (where: Place) => (event: React.DragEvent) => {
    event.preventDefault(); setOver("");
    const id = dragged.current ?? event.dataTransfer.getData("text/plain");
    dragged.current = null;
    if (!id) return;
    if (!id.startsWith(STEP)) return onMove(id, where);
    // A step dropped on another one takes its place.
    const moving = id.slice(STEP.length), from = steps.findIndex((step) => step.id === moving);
    const target = "gap" in where ? where.gap : steps.findIndex((step) => ("step" in where ? step.id === where.step : "beside" in where && step.agents.some((agent) => agent.id === where.beside)));
    if (from >= 0 && target >= 0 && target !== from) onMoveStep(moving, "gap" in where || target < from ? target : target + 1);
  };

  function agentNode(step: Step, at: number, agent: Agent, row: number) {
    const joins = joining(step, task).includes(agent);
    const mine = project?.changes.agents[agent.id], added = project?.changes.added.some((other) => other.id === agent.id);
    const when = condition(agent), types = typesOf(flow, agent), on = !type || !agent.when.skips?.includes(type.id), pickOne = step.mode === "pick-one" && step.agents.length > 1;
    const technologies = Object.keys(agent.skills);
    const skills = skillsFor(agent, task.technologies ?? []);
    const tag = added ? "only here" : mine ? "changed here" : pickOne ? (when ? `if ${when}` : types || "otherwise") : when ? `if ${when}` : types && !type ? types : !project && technologies.length ? technologies.slice(0, 2).map(techName).join(", ") + (technologies.length > 2 ? ` +${technologies.length - 2}` : "") : "";
    const now = running < 0 ? "" : at < running ? "done" : at === running ? "working" : "";
    const sub = !joins ? (!on ? `off for ${type!.name}` : fits(agent, task) ? "another one fits" : fits(agent, { ...task, technologies: null }) ? "not this technology" : "not this task")
      : now || (skills.length ? skills.map((skill) => skill.title).join(", ") : technologies.length ? "skill by technology" : agent.member ? "from your team" : agent.instructions.trim() ? "instruction only" : "nothing to follow yet");
    const isSelected = selected === agent.id;
    return (
      <div key={agent.id} className="spot" style={{ left: left(at), top: ys(step)[row] - NODE_H / 2, width: nodeW, height: NODE_H }}>
        <button type="button" draggable className={["node", !joins && "out", now === "working" && joins && "working", over === agent.id && "over"].filter(Boolean).join(" ")} aria-pressed={isSelected}
          style={isSelected ? { borderColor: agent.color, boxShadow: `0 0 0 1.5px ${agent.color}` } : undefined}
          onClick={() => onSelect(isSelected ? null : agent.id)}
          onDragStart={(event) => { dragged.current = agent.id; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", agent.id); }}
          onDragEnd={() => { dragged.current = null; setOver(""); }}
          onDragOver={allow(agent.id)} onDrop={drop({ beside: agent.id })}>
          <Face face={agent.face} color={joins ? agent.color : "#77777C"} size={selected ? 24 : 28} />
          <span className="words"><strong>{agent.name}</strong><span className={now === "done" && joins ? "sub good" : "sub"}>{sub}</span></span>
          {tag && <span className={["tag", (mine || added) && "here", type && "short"].filter(Boolean).join(" ")} title={[when && `if ${when}`, types].filter(Boolean).join(", ") || undefined}>{tag}</span>}
        </button>
        {type && <label className="switch joins" title={`${on ? "On" : "Off"} for ${type.name}`}><input type="checkbox" role="switch" aria-label={`${agent.name} joins in ${type.name}`} checked={on} onChange={(event) => onSwitch(agent.id, event.target.checked)} /></label>}
        <button type="button" className={isSelected ? "under on" : "under"} aria-label={`Add an agent beside ${agent.name}`} title={`Add an agent beside ${agent.name}`} onClick={() => onAdd({ beside: agent.id })}><Icon name="plus" /></button>
      </div>
    );
  }

  return (
    <div ref={box} className="canvas" onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(""); }}>
      <div style={{ width: width * scale, height: height * scale, margin: "0 auto" }}>
        <div className="stage" style={{ width, height, transform: `scale(${scale})` }}>
          <svg className="wires" fill="none" strokeWidth="1.5" aria-hidden="true">
            <path d={wires.join("")} stroke="#C4C4CA" />
            {backs.map(({ id, line, tip, strong }) => <g key={id} stroke="#CC420C" strokeWidth={strong ? 2.5 : 1.5} opacity={anyStrong && !strong ? 0.4 : 1}><path d={line} strokeDasharray="4 4" /><path d={tip} /></g>)}
          </svg>
          <div className="end" style={{ left: 0, top: middle - 17, width: endW }}>Task</div>
          <div className={running >= steps.length ? "end finished" : "end"} style={{ left: width - endW, top: middle - 17, width: endW }}>PR</div>
          {backs.map(({ id, name, rail, x, strong }) => <span key={id} className={strong ? "back strong" : "back"} style={{ left: x + 10, top: rail - 9 }}>back to {name}</span>)}
          {steps.map((step, at) => {
            const many = step.agents.length > 1, h = stackH(step.agents.length), top = middle - h / 2;
            const empty = !step.agents.length, skipped = !empty && !joining(step, task).length, writers = step.agents.filter((agent) => agent.edits).length;
            const mode = step.mode === "pick-one" ? "Pick one" : writers > 1 ? "In turn" : "Together";
            const explain = step.mode === "pick-one" ? "Only the one that fits runs. Click to run all of them." : `${writers > 1 ? "All run, one after the other, because they edit files" : "All run at the same time"}. Click to run only the one that fits.`;
            return (
              <div key={step.id}>
                <div className={["group", many && step.mode === "pick-one" && "one", empty && "empty", over === step.id && "over"].filter(Boolean).join(" ")} onDragOver={allow(step.id)} onDrop={drop({ step: step.id })} style={{ left: left(at) - EDGE, top: top - 16, width: nodeW + EDGE * 2, height: h + 24 }} />
                <div className="head" style={{ left: left(at) - 10, top: top - 44, width: nodeW + 20 }}>
                  <button type="button" className="step-name" draggable title={`${step.name}. Drag to move this step, click to edit it.`} aria-label={`Edit the step ${step.name}`} onClick={() => onStep(step.id)}
                    onDragStart={(event) => { dragged.current = STEP + step.id; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", STEP + step.id); }} onDragEnd={() => { dragged.current = null; setOver(""); }}>{step.name}</button>
                  {many ? <button type="button" className="mode" title={explain} aria-label={`${step.name}: ${mode}. ${explain}`} onClick={() => onMode(step)}>{skipped ? "Skipped" : mode}<Icon name="swap" /></button> : skipped && <span className="quiet">Skipped</span>}
                </div>
                {step.approval && !skipped && <button type="button" className="your-ok" style={{ left: left(at) - EDGE, top: bottom(step) - 6 }} title={`After ${step.name}, the task stops until you say OK. Click to change it.`} onClick={() => onStep(step.id)}>Your OK</button>}
                {empty && <button type="button" className="fill" style={{ left: left(at), top, width: nodeW, height: NODE_H }} aria-label={`Put an agent in ${step.name}`} onDragOver={allow(step.id)} onDrop={drop({ step: step.id })} onClick={() => onAdd({ step: step.id })}><Icon name="plus" />Empty</button>}
              </div>
            );
          })}
          {wires.map((wire, at) => (
            <div key={at} className={over === `gap${at}` ? "gap over" : "gap"} style={{ left: gapLeft(at) + EDGE, top: TOP, width: gapW - EDGE * 2, height: bodyH }} onDragOver={allow(`gap${at}`)} onDrop={drop({ gap: at })}>
              <svg className="hot" fill="none" stroke="#2F6BFF" strokeWidth="2.5" aria-hidden="true" style={{ left: -gapLeft(at) - EDGE, top: -TOP }}><path d={wire} /></svg>
              <button type="button" className="plus" style={{ left: gapW / 2 - 12 - EDGE, top: middle - TOP - 12 }} title="New step here"
                aria-label={at === 0 ? "New step at the start" : at === steps.length ? "New step at the end" : `New step between ${steps[at - 1].name} and ${steps[at].name}`} onClick={() => onAdd({ gap: at })}><Icon name="plus" /></button>
            </div>
          ))}
          {steps.map((step, at) => step.agents.map((agent, row) => agentNode(step, at, agent, row)))}
          {!steps.length && <p className="nothing" style={{ top: middle + 34 }}>Empty flow. Press + to make the first step.</p>}
        </div>
      </div>
    </div>
  );
}
