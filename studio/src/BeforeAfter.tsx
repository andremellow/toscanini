import { runsThere, setAround, type Around } from "./model";

type Side = "before" | "after";
const EXAMPLE = {
  before: "Read docs/architecture.md first, and list the files you expect to change.",
  after: "Look at your own diff once more, and take out what the task did not ask for.",
};

/** What comes before, or after, an agent or a step: words for who works there, and what Toscanini itself runs. */
export function Beside({ side, of, readers, fails, value, onChange }: { side: Side; /** The step or the agent, by name. */ of: string; /** Who reads the instruction. */ readers: string; /** What happens when a check fails. */ fails: string; value?: Around; onChange: (value: Around | undefined) => void }) {
  const set = (part: Around) => onChange(setAround(value, part)), name = side === "before" ? "Before" : "After";
  return (
    <section className="beside">
      <h3>{name} {of}</h3>
      <label className="stack">Instruction<textarea className="mono" rows={4} spellCheck={false} aria-label={`Instruction ${side} ${of}`} value={value?.text ?? ""} onChange={(event) => set({ text: event.target.value })} placeholder={EXAMPLE[side]} /></label>
      <p className="quiet">{readers} Markdown is fine.</p>
      <label className="check"><input type="checkbox" checked={!!value?.tests} onChange={(event) => set({ tests: event.target.checked })} /><span><strong>Run the project's tests</strong><br /><span className="quiet">Toscanini runs them itself, in the folders the task touches. Your coding agent says how, once for each project, and you can change it in Projects.</span></span></label>
      <label className="stack">Run a command<input className="mono" spellCheck={false} autoCapitalize="off" autoCorrect="off" maxLength={1000} aria-label={`Command ${side} ${of}`} value={value?.check ?? ""} onChange={(event) => set({ check: event.target.value })} placeholder="npm run lint" /></label>
      {runsThere(value).length > 0 && <p className="quiet">{fails} Each computer asks you once before it runs a command for the first time.</p>}
    </section>
  );
}
