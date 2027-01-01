import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, Refused, type AccountPage, type AccountProject, type CloudKey, type NewKey } from "./api";
import { listed } from "./model";
import { messageOf, Problem } from "./ui";

/** "4 days ago", by the calendar of who looks. */
export function dayOf(at: string, now = new Date()) {
  const day = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(), days = Math.round((day(now) - day(new Date(at))) / 86_400_000);
  return days < 1 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}
/** The projects of a key that are still in the account. Two with one name also say their id. */
export function namesOf(ids: string[], projects: AccountProject[], last = "and") {
  const names = projects.filter(({ id }) => ids.includes(id)).map(({ id, name, twin }) => (twin ? `${name} (${id})` : name));
  return listed(names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names, last);
}

/** Nobody knows if what was asked was done. */
export const isUnclear = (error: unknown) => !(error instanceof Refused) || error.status >= 500;
/** What is on screen may not be what the account has anymore. */
const isOld = (error: unknown) => isUnclear(error) || (error as Refused).status === 409;
const sameSet = (some: string[], others: string[]) => some.length === others.length && some.every((id) => others.includes(id));
/** What went wrong, and the way back in when the visit ended. */
export const saidOf = (error: unknown): ReactNode => (error instanceof Refused && error.status === 401 ? <>Your visit has ended. <a href="/auth/computers">Sign in again</a></> : messageOf(error));
/** What the person marked and took out since `was`, over what the key has `now`. So nothing that another window took out comes back. */
export const rebase = (marks: string[], was: string[], now: string[]) => [...now.filter((id) => marks.includes(id) || !was.includes(id)), ...marks.filter((id) => !was.includes(id) && !now.includes(id))];

/** A key that was asked for, and may be made already. */
export type Attempt = { secret: string; projects: string[] };
/** The server never makes the secret up, so an answer that was lost can be asked for again. */
export const newSecret = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace("=", "");
/** The same marks ask for the same key again. */
export const attemptFor = (last: Attempt | null, projects: string[]): Attempt => (last && sameSet(last.projects, projects) ? last : { secret: newSecret(), projects });

/** `email`: the account it is for. `marks`: null until the person marks something. `made` is the key just made, with the projects of that moment. */
type Draft = { email: string; open: boolean; marks: string[] | null; attempt: Attempt | null; busy: boolean; problem: ReactNode; made: (NewKey & { projects: AccountProject[] }) | null };
export const NO_DRAFT: Draft = { email: "", open: false, marks: null, attempt: null, busy: false, problem: "", made: null };
export type KeyMaker = Draft & { edit: (patch: Partial<Draft>) => void; /** The account on screen. Nothing of another one stays. */ claim: (email: string) => void; /** `look` reads the account again, and gives nothing when it is another one. */ make: (ids: string[], projects: AccountProject[], look: Look) => Promise<void> };
type Look = () => Promise<AccountPage | null>;
/** The new key, for as long as Studio is open and nowhere else. App has it, so it is still there after a look at another page. */
export function useKeyMaker(): KeyMaker {
  const [draft, setDraft] = useState(NO_DRAFT), edit = (patch: Partial<Draft>) => setDraft((now) => ({ ...now, ...patch }));
  const claim = (email: string) => setDraft((now) => (now.email === email ? now : { ...NO_DRAFT, email }));
  const make = async (ids: string[], projects: AccountProject[], look: Look) => {
    const { email } = draft, attempt = attemptFor(draft.attempt, ids), end = (patch: Partial<Draft>) => setDraft((now) => (now.email === email ? { ...now, ...patch } : now));
    edit({ open: true, busy: true, problem: "", attempt });
    try { const made = await api.makeKey(email, attempt); end({ ...NO_DRAFT, email, made: { ...made, projects } }); } catch (error) {
      // A no of this account is for good. One because another account is open says nothing about this secret.
      const fresh = isOld(error) ? await look() : null;
      end({ busy: false, problem: saidOf(error), attempt: fresh && !isUnclear(error) ? null : attempt });
    }
  };
  return { ...draft, edit, claim, make };
}

/** A computer or a key. What goes wrong with it is said in its own row. */
export function Entry({ name, about, code, children, onGone }: { name: string; about: string; code: string; children?: ReactNode; onGone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<ReactNode>("");
  const disconnect = async () => { setBusy(true); setProblem(""); try { await onGone(); } catch (error) { setProblem(saidOf(error)); setBusy(false); } };
  return (
    <li className={children ? "entry with-more" : "entry"}>
      <span><strong>{name}</strong><span className="quiet">{about}, code <span className="code">{code}</span></span></span>
      {children}<button type="button" className="outline" disabled={busy} aria-label={`Disconnect ${name}, code ${code}`} onClick={disconnect}>Disconnect</button>
      <Problem>{problem}</Problem>
    </li>
  );
}

function Picks({ label, projects, marks, busy, focus, onChange }: { label: string; projects: AccountProject[]; marks: string[]; busy: boolean; /** The person opened it just now. */ focus: boolean; onChange: (marks: string[]) => void }) {
  return <><p className="ask">{label}</p>{projects.length ? <div className="picks" role="group" aria-label={label}>{projects.map(({ id, name, twin }, at) => <label key={id}><input type="checkbox" autoFocus={focus && !at} disabled={busy} checked={marks.includes(id)} onChange={() => onChange(marks.includes(id) ? marks.filter((one) => one !== id) : [...marks, id])} /><span>{name}{twin && <span className="quiet"> {id}</span>}</span></label>)}</div> : <p className="none">First add a project: run <code>toscanini init</code> in it, on a connected computer.</p>}</>;
}

function Copy({ text, label, main = false }: { text: string; label: string; main?: boolean }) {
  const box = useRef<HTMLElement>(null), [copied, setCopied] = useState("");
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied("Copied."); }
    // Without permission, or on a page that is not secure, the person copies it.
    catch { getSelection()?.selectAllChildren(box.current!); setCopied("It is selected. Copy it with your keyboard or the menu."); }
  };
  return <><div className="to-copy"><code ref={box}>{text}</code><button type="button" className={main ? "solid" : "outline"} aria-label={`Copy ${label}`} onClick={copy}>Copy</button></div><p className="quiet" role="status">{copied}</p></>;
}

function Ready({ made, onDone }: { made: NonNullable<Draft["made"]>; onDone: () => void }) {
  const title = useRef<HTMLHeadingElement>(null), names = (last?: string) => namesOf(made.key.projects, made.projects, last) || made.key.name;
  // The button that was pressed is gone.
  useEffect(() => title.current?.focus({ preventScroll: true }), []);
  return (
    <div className="cloud">
      <h3 ref={title} tabIndex={-1}>Your key for {names()} is ready <span className="quiet">code {made.key.code}</span></h3>
      <ol className="howto">
        <li><div><p><strong>Copy this line.</strong> It is shown only now.</p><Copy text={made.line} label="the line" main /></div></li>
        <li><div><p><strong>Paste it in the environment variables</strong> of your cloud environment.</p><p className="quiet">In Claude Code on the web, open the settings of the environment.</p></div></li>
        <li><div><p><strong>Allow this address</strong> in the network access, on the same screen.</p><Copy text={made.host} label="the address" /></div></li>
      </ol>
      <p className="last">That is all. The next task of {names("or")} that runs there shows in <a href="#/history">History</a>.</p>
      <div className="row foot"><button type="button" className="outline" onClick={onDone}>Done</button></div>
    </div>
  );
}

type Editing = { id: string; was: string[]; marks: string[]; busy: boolean; problem: ReactNode };
/** The keys for machines in the cloud: one code each, for the projects the person marks. `projects` is null when they cannot be read today. */
export function CloudKeys({ keys, projects, maker, onKey, onGone, look, email }: { email: string; keys: CloudKey[]; projects: AccountProject[] | null; maker: KeyMaker; onKey: (key: CloudKey) => void; onGone: (id: string) => Promise<void>; /** Reads the account again. */ look: Look }) {
  const [editing, setEditing] = useState<Editing | null>(null), [problem, setProblem] = useState<ReactNode>("");
  const [back, setBack] = useState(""); // the button that a closed form gives the focus back to
  const inOrder = (marks: string[]) => (projects ?? []).filter(({ id }) => marks.includes(id)).map(({ id }) => id);
  const close = (to: string) => { setEditing(null); setBack(to); };
  const change = ({ id, projects: was }: CloudKey) => { maker.edit({ open: false, problem: "" }); setProblem(""); setEditing({ id, was, marks: inOrder(was), busy: false, problem: "" }); };
  const save = async ({ id, was, marks }: Editing) => {
    const ids = inOrder(marks);
    setEditing({ id, was, marks, busy: true, problem: "" });
    try { onKey(await api.changeKey(email, id, ids, was)); close(id); } catch (error) {
      const message = saidOf(error), fresh = isOld(error) ? await look() : null, key = fresh?.keys.find((one) => one.id === id);
      if (!fresh) setEditing({ id, was, marks, busy: false, problem: message });
      // It was done, and only the answer was lost.
      else if (key && sameSet(key.projects, ids)) close(id);
      else if (key && fresh.projects) setEditing({ id, was: key.projects, marks: rebase(marks, was, key.projects), busy: false, problem: message });
      else { close(""); setProblem(message); }
    }
  };
  if (maker.made) { const { key } = maker.made; return <Ready made={maker.made} onDone={() => { if (!keys.some(({ id }) => id === key.id)) onKey(key); maker.edit({ made: null }); setBack("new"); }} />; }
  const marked = inOrder(maker.marks ?? (projects?.length === 1 ? [projects[0].id] : [])), fresh = !keys.length;
  return (
    <>
      {keys.length > 0 && <ul>{keys.map((key) => (editing?.id === key.id && projects ? (
        <li key={key.id}><form className="cloud" onSubmit={(event) => { event.preventDefault(); save(editing); }}>
          <Picks label={`Projects of the key ${key.code}`} projects={projects} marks={editing.marks} busy={editing.busy} focus onChange={(marks) => setEditing({ ...editing, marks })} />
          <div className="row"><button className="solid" disabled={editing.busy || !inOrder(editing.marks).length}>Save</button><button type="button" className="outline" disabled={editing.busy} onClick={() => close(key.id)}>Cancel</button></div>
          <Problem>{editing.problem}</Problem>
          <p className="quiet after">The key stays the same. You change nothing in the cloud.</p>
        </form></li>
      ) : (
        <Entry key={key.id} name={projects ? namesOf(key.projects, projects) || "No project left" : key.name} about={`Key made ${dayOf(key.at)}`} code={key.code} onGone={async () => { await onGone(key.id); setProblem(""); }}>
          {projects && <button type="button" className="outline" autoFocus={back === key.id} disabled={editing?.busy || maker.busy} aria-label={`Change projects of ${namesOf(key.projects, projects) || "the key"}, code ${key.code}`} onClick={() => change(key)}>Change projects</button>}
        </Entry>
      )))}</ul>}
      <Problem>{problem}</Problem>
      {!projects ? <p className={fresh ? "cloud" : "quiet after"}>Your account did too much today, so its projects cannot be shown. Try again in a while.</p>
        : fresh || maker.open ? (
          <form className="cloud" onSubmit={(event) => { event.preventDefault(); setProblem(""); maker.make(marked, projects, look); }}>
            <Picks label="Which projects may use this key?" projects={projects} marks={marked} busy={maker.busy} focus={!fresh && back === "open"} onChange={(marks) => maker.edit({ marks })} />
            {projects.length > 0 && <div className={fresh ? undefined : "row"}><button className="solid" disabled={maker.busy || !marked.length}>Get the key</button>{!fresh && <button type="button" className="outline" disabled={maker.busy} onClick={() => { maker.edit({ open: false, problem: "" }); setBack("new"); }}>Cancel</button>}</div>}
            <Problem>{maker.problem}</Problem>
            {projects.length > 0 && <p className="quiet after">A project is missing? Run <code>toscanini init</code> in it, on a connected computer.</p>}
          </form>
        ) : !editing && <button type="button" className="outline" autoFocus={back === "new"} onClick={() => { setProblem(""); setBack("open"); maker.edit({ open: true, problem: "" }); }}>New key</button>}
      {!fresh && <p className="quiet after">A key only adds to the history of its projects. What it added stays when you change or disconnect it.</p>}
    </>
  );
}
