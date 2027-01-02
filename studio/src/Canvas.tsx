import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { labelsOf, modeOf, type View } from "./labels";
import { backTo, beside, findAgent, joining, type Agent, type Place, type Step } from "./model";
import { Mark, type Proof } from "./Mark";
import { Face, Icon, pageScale } from "./ui";

const NODE_H = 50, ROW_GAP = 22, TOP = 52, EDGE = 7, RAIL = 24; // EDGE: how far a step's box reaches past its agents
const STEP = "step:"; // what is being dragged: a step, or else an agent
/** What really happened in a task, drawn over its flow. The path `lit` goes from one step to another, by the agents that ran in each. */
export type Ran = {
  agents: Record<string, { text: string; tone: "good" | "bad" | ""; /** How that is known, of who gave a verdict. */ proof?: Proof }>;
  /** Steps the task has not reached. */
  ahead: string[];
  returns: { from: string; to: string }[];
  lit: { from: string | null; to: string | null; agents: string[]; back: boolean } | null;
};
export type FlowView = View & {
  ran?: Ran;
  /** The flow being edited takes all the room there is, and can be zoomed. Elsewhere it is a picture as wide as its place. */
  zoomable?: boolean;
  selected: string | null;
  /** The step whose panel is open. */
  openStep?: string | null;
  /** While one type of work is shown, every agent gets a switch for it. */
  onSwitch: (id: string, on: boolean) => void;
  onSelect: (id: string | null) => void; onAdd: (where: Place) => void; onMove: (id: string, where: Place) => void; onMode: (step: Step) => void;
  onStep: (id: string) => void; onMoveStep: (id: string, gap: number) => void;
};

/** What a step has before and after it, in words, and in the one word there is room for. */
export const sidesOf = (step: Step) => [step.before && `Before: ${beside(step.before)}`, step.after && `After: ${beside(step.after)}`].filter((text) => !!text);
const sideMark = ({ before, after }: Step) => (before?.tests || after?.tests ? "Tests" : before?.check || after?.check ? "Check" : "Note");

const SMALLEST = 0.4, LARGEST = 3;
/** How big the drawing is: all of it in the room there is, but not too small to read, nor huge because it is short. */
export const fitting = (room: { width: number; height: number }, width: number, height: number, least = 0.7) => Math.max(least, Math.min(1.5, room.width / width, room.height / height));
/** A step of the buttons: the next round number, 10% apart. */
export const zoomStep = (scale: number, way: 1 | -1) => Math.max(SMALLEST, Math.min(LARGEST, (way > 0 ? Math.floor(scale * 10 + 1.01) : Math.ceil(scale * 10 - 1.01)) / 10));

export function Canvas({ ran, zoomable = false, flow, project, task, running, selected, openStep = null, type, onSwitch, onSelect, onAdd, onMove, onMode, onStep, onMoveStep }: FlowView) {
  const box = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ width: 1200, height: Infinity, outer: 0 });
  const [zoom, setZoom] = useState<number | "fit" | null>(null); // nothing: as big as fits and can be read
  const [over, setOver] = useState("");
  const dragged = useRef<string | null>(null);
  useEffect(() => {
    const element = box.current!;
    const watch = new ResizeObserver(() => setRoom({ width: element.clientWidth - 32, height: zoomable ? element.clientHeight - 28 : Infinity, outer: element.offsetWidth }));
    watch.observe(element);
    return () => watch.disconnect();
  }, []);

  const { steps } = flow;
  const tight = !!(selected || openStep), nodeW = tight ? 142 : 152, gapW = tight ? 38 : 46, endW = tight ? 50 : 66;
  const rows = Math.max(3, ...steps.map((step) => step.agents.length));
  const bodyH = rows * NODE_H + (rows - 1) * ROW_GAP, middle = TOP + bodyH / 2;
  const width = endW * 2 + steps.length * nodeW + (steps.length + 1) * gapW;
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
    let from = steps.flatMap((other, at) => (at > to && other.agents.some((agent) => agent.onReject === backTo(step)) ? [at] : []));
    if (ran) from = steps.flatMap((other, at) => (ran.returns.some((back) => back.from === other.id && back.to === step.id) ? [at] : []));
    return { step, to, from, strong: !!chosen && steps.findIndex((other) => other.agents.includes(chosen)) > to && chosen.onReject === backTo(step) };
  }).filter(({ from }) => from.length).reverse();
  const anyStrong = returns.some(({ strong }) => strong);
  const backs = returns.map(({ step, to, from, strong }, row) => {
    const rail = TOP + bodyH + 24 + row * RAIL, x = left(to) + nodeW / 2 - 12, end = bottom(step) + 2;
    // A step that sends work to more than one place has its lines side by side.
    const exit = (at: number) => left(at) + nodeW / 2 + 12 + returns.filter((other, before) => before < row && other.from.includes(at)).length * 9;
    return { id: step.id, name: step.name, strong, rail, x, exit, self: from.includes(to), only: from.length === 1, line: from.map((at) => `M${exit(at)} ${bottom(steps[at])}V${rail}`).join("") + `M${exit(from.at(-1)!)} ${rail}H${x}V${end}`, tip: `M${x - 5} ${end + 6}L${x} ${end}L${x + 5} ${end + 6}` };
  });
  const lit = ran?.lit, spot = (id: string | null, none: number) => (id === null ? none : steps.findIndex((step) => step.id === id));
  /** The way the task took. Steps where nobody ran are crossed in a straight line. */
  const way = (() => {
    if (!lit) return "";
    const from = spot(lit.from, -1), to = spot(lit.to, steps.length), back = lit.back && backs.find(({ id }) => id === lit.to);
    if (back) return `M${back.exit(from)} ${bottom(steps[from])}V${back.rail}H${back.x}V${bottom(steps[to]) + 2}${back.tip}`;
    const at = (index: number) => (index === from || index === to ? steps[index]?.agents.flatMap((agent, row) => (lit.agents.includes(agent.id) ? [ys(steps[index])[row]] : [])) ?? [] : []);
    const ends = (index: number) => { const found = at(index); return found.length ? found : [middle]; };
    return Array.from({ length: Math.max(0, to - from) }, (_, gap) => {
      const start = gapLeft(from + gap + 1), center = start + gapW / 2;
      return (gap ? `M${start - nodeW} ${middle}H${start}` : "") + ends(from + gap).map((y) => curve(start, y, center, middle)).join("") + ends(from + gap + 1).map((y) => curve(center, middle, start + gapW, y)).join("");
    }).join("");
  })();
  const height = TOP + bodyH + 58 + Math.max(0, backs.length - 1) * RAIL;
  const whole = fitting(room, width, height, SMALLEST), scale = zoom === "fit" ? whole : zoom ?? fitting(room, width, height);

  // What is under the pointer stays there when the size changes. With the buttons, it is the middle of what is in sight.
  const held = useRef<{ x: number; y: number; across: number; down: number } | null>(null);
  const zoomTo = (next: number | "fit", x?: number, y?: number) => {
    const seen = box.current!.getBoundingClientRect(), all = stage.current!.getBoundingClientRect();
    x ??= seen.left + seen.width / 2; y ??= seen.top + seen.height / 2;
    held.current = next === "fit" ? null : { x, y, across: (x - all.left) / all.width, down: (y - all.top) / all.height };
    setZoom(next);
  };
  useLayoutEffect(() => {
    if (!held.current) return;
    const { x, y, across, down } = held.current, element = box.current!, all = stage.current!.getBoundingClientRect(), page = pageScale(element);
    held.current = null;
    element.scrollLeft += (all.left + across * all.width - x) / page; element.scrollTop += (all.top + down * all.height - y) / page;
  }, [scale]);
  // The panel takes room, so in a flow zoomed by hand what it is about may end behind it.
  useLayoutEffect(() => {
    const node = tight && zoomable && box.current!.querySelector('.node[aria-pressed="true"], .group.open');
    if (!node) return;
    const seen = box.current!.getBoundingClientRect(), it = node.getBoundingClientRect(), page = pageScale(box.current!), edge = 24 * page;
    const off = (from: number, to: number, start: number, end: number) => (from < start + edge ? from - start - edge : to > end - edge ? to - end + edge : 0) / page;
    box.current!.scrollLeft += off(it.left, it.right, seen.left, seen.right); box.current!.scrollTop += off(it.top, it.bottom, seen.top, seen.bottom);
  }, [selected, openStep, room.outer]); // not the room inside, which also changes when a scrollbar appears while zooming
  const turned = useRef((_: WheelEvent) => {});
  turned.current = (event) => {
    // Two fingers that open or close on a trackpad arrive as a wheel with Control.
    if (!zoomable || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    const lines = event.deltaMode === 1 ? 16 : 1, by = Math.max(-50, Math.min(50, event.deltaY * lines));
    zoomTo(Math.max(SMALLEST, Math.min(LARGEST, scale * Math.exp(-by / 100))), event.clientX, event.clientY);
  };
  useEffect(() => {
    const element = box.current!, turn = (event: WheelEvent) => turned.current(event);
    element.addEventListener("wheel", turn, { passive: false }); // React listens in a way that cannot stop the page from zooming
    return () => element.removeEventListener("wheel", turn);
  }, []);
  const pulled = useRef<{ x: number; y: number } | null>(null), stop = () => { pulled.current = null; };
  const pull = zoomable ? {
    onPointerDown: (event: React.PointerEvent) => { if (event.button || event.pointerType === "touch" || (event.target as Element).closest("button, label")) return; const { left, top } = box.current!.getBoundingClientRect(), page = pageScale(box.current!); if (event.clientX - left > box.current!.clientWidth * page || event.clientY - top > box.current!.clientHeight * page) return; pulled.current = { x: event.clientX, y: event.clientY }; box.current!.setPointerCapture(event.pointerId); },
    onPointerMove: (event: React.PointerEvent) => { const from = pulled.current; if (!from) return; const page = pageScale(box.current!); box.current!.scrollLeft -= (event.clientX - from.x) / page; box.current!.scrollTop -= (event.clientY - from.y) / page; pulled.current = { x: event.clientX, y: event.clientY }; },
    onPointerUp: stop, onPointerCancel: stop,
  } : {};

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
    const labels = labelsOf({ flow, project, task, running, type }, step, agent), { on, here, now, all } = labels, was = ran?.agents[agent.id];
    const joins = ran ? !!was : labels.joins, tag = ran ? "" : labels.tag, sub = ran ? was?.text ?? (ran.ahead.includes(step.id) ? "not yet" : "did not run") : labels.sub;
    const tone = was?.tone ?? (now === "done" && joins ? "good" : ""), touched = !!lit?.agents.includes(agent.id);
    const isSelected = selected === agent.id;
    return (
      <div key={agent.id} className="spot" style={{ left: left(at), top: ys(step)[row] - NODE_H / 2, width: nodeW, height: NODE_H }}>
        <button type="button" draggable className={["node", !joins && "out", now === "working" && joins && "working", over === agent.id && "over", touched && (lit!.back ? "touched back-way" : "touched")].filter(Boolean).join(" ")} aria-pressed={isSelected}
          style={isSelected ? { borderColor: agent.color, boxShadow: `0 0 0 1.5px ${agent.color}` } : undefined}
          onClick={() => onSelect(isSelected ? null : agent.id)}
          onDragStart={(event) => { dragged.current = agent.id; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", agent.id); }}
          onDragEnd={() => { dragged.current = null; setOver(""); }}
          onDragOver={allow(agent.id)} onDrop={drop({ beside: agent.id })}>
          <Face face={agent.face} color={joins ? agent.color : "#77777C"} size={tight ? 24 : 28} />
          <span className="words"><strong>{agent.name}</strong><span className={`sub ${tone}`}>{sub}</span></span>
          {tag && <span className={["tag", here && "here", type && "short"].filter(Boolean).join(" ")} title={all || undefined}>{tag}</span>}
        </button>
        {type && <label className="switch joins" title={`${on ? "On" : "Off"} for ${type.name}`}><input type="checkbox" role="switch" aria-label={`${agent.name} joins in ${type.name}`} checked={on} onChange={(event) => onSwitch(agent.id, event.target.checked)} /></label>}
        <button type="button" className={isSelected ? "under on" : "under"} aria-label={`Add an agent beside ${agent.name}`} title={`Add an agent beside ${agent.name}`} onClick={() => onAdd({ beside: agent.id })}><Icon name="plus" /></button>
      </div>
    );
  }

  const drawing = (
    <div ref={box} className="canvas" {...pull} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(""); }}>
      <div ref={stage} className="paper" style={{ width: width * scale, height: height * scale }}>
        <div className="stage" inert={!!ran} style={{ width, height, transform: `scale(${scale})` }}>
          <svg className="wires" fill="none" strokeWidth="1.5" aria-hidden="true">
            <path d={wires.join("")} stroke="#C4C4CA" />
            {backs.map(({ id, line, tip, strong }) => <g key={id} stroke="#CC420C" strokeWidth={strong ? 2.5 : 1.5} opacity={anyStrong && !strong ? 0.4 : 1}><path d={line} strokeDasharray="4 4" /><path d={tip} /></g>)}
            {way && <path className={lit!.back ? "way back-way" : "way"} d={way} />}
          </svg>
          <div className="end" style={{ left: 0, top: middle - 17, width: endW }}>Task</div>
          <div className={running >= steps.length ? "end finished" : "end"} style={{ left: width - endW, top: middle - 17, width: endW }}>PR</div>
          {backs.map(({ id, name, rail, x, strong, self, only }) => <span key={id} className={strong ? "back strong" : "back"} style={{ left: x + (self ? 34 : 10), top: rail - 9 }}>{self && only ? `${name} again` : `back to ${name}`}</span>)}
          {steps.map((step, at) => {
            const many = step.agents.length > 1, h = stackH(step.agents.length), top = middle - h / 2;
            const empty = !step.agents.length, skipped = !empty && !(ran ? step.agents.some((agent) => ran.agents[agent.id]) : joining(step, task).length), writers = step.agents.filter((agent) => agent.edits).length;
            const mode = modeOf(step);
            const explain = step.mode === "pick-one" ? "Only the one that fits each folder runs. Click to run all of them." : `${writers > 1 ? "All run, one after the other, because they edit files" : "All run at the same time"}. Click to run only the one that fits each folder.`;
            return (
              <div key={step.id}>
                <div className={["group", many && step.mode === "pick-one" && "one", empty && "empty", openStep === step.id && "open", over === step.id && "over"].filter(Boolean).join(" ")} onDragOver={allow(step.id)} onDrop={drop({ step: step.id })} style={{ left: left(at) - EDGE, top: top - 16, width: nodeW + EDGE * 2, height: h + 24 }} />
                <div className="head" style={{ left: left(at) - 10, top: top - 44, width: nodeW + 20 }}>
                  <button type="button" className="step-name" draggable title={`${step.name}. Drag to move this step, click to edit it.`} aria-label={`Edit the step ${step.name}`} onClick={() => onStep(step.id)}
                    onDragStart={(event) => { dragged.current = STEP + step.id; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", STEP + step.id); }} onDragEnd={() => { dragged.current = null; setOver(""); }}>{step.name}</button>
                  {many ? <button type="button" className="mode" title={explain} aria-label={`${step.name}: ${mode}. ${explain}`} onClick={() => onMode(step)}>{skipped ? "Skipped" : mode}<Icon name="swap" /></button> : skipped && <span className="quiet">Skipped</span>}
                </div>
                {step.approval && !skipped && <button type="button" className="your-ok" style={{ left: left(at) - EDGE, top: bottom(step) - 6 }} title={`After ${step.name}, the task stops until you say OK. Click to change it.`} onClick={() => onStep(step.id)}>Your OK</button>}
                {(step.before || step.after) && <button type="button" className="your-ok beside-mark" style={{ left: left(at) + nodeW + EDGE, top: bottom(step) - 6 }} title={sidesOf(step).join(". ")} aria-label={`${step.name}. ${sidesOf(step).join(". ")}`} onClick={() => onStep(step.id)}>{sideMark(step)}</button>}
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
        {/* What ran is a picture, and only these icons answer in it. */}
        {ran && <div className="stage proofs" style={{ width, height, transform: `scale(${scale})` }}>{steps.map((step, at) => step.agents.map(({ id }, row) => { const proof = ran.agents[id]?.proof; return proof && <span key={id} style={{ right: width - left(at) - nodeW - 6, top: ys(step)[row] - NODE_H / 2 - 8 }}><Mark proof={proof} /></span>; }))}</div>}
      </div>
    </div>
  );
  if (!zoomable) return drawing;
  return (
    <div className="sheet">
      {drawing}
      <div className="zoom" role="group" aria-label="Zoom">
        <button type="button" aria-label="Zoom out" title="Zoom out" disabled={scale <= SMALLEST} onClick={() => zoomTo(zoomStep(scale, -1))}><Icon name="minus" /></button>
        <output aria-label="Size of the flow">{Math.round(scale * 100)}%</output>
        <button type="button" aria-label="Zoom in" title="Zoom in. You can also pinch, or hold ⌘ or Ctrl and scroll." disabled={scale >= LARGEST} onClick={() => zoomTo(zoomStep(scale, 1))}><Icon name="plus" /></button>
        <button type="button" className="fit" aria-pressed={typeof zoom !== "number" && scale === whole} title="Show the whole flow" onClick={() => zoomTo("fit")}>Fit</button>
      </div>
    </div>
  );
}
