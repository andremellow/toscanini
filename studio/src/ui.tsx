import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

export { Face } from "./Face";

const ICONS = { out: "M3 1.5H8.5V7M8.5 1.5L1.5 8.5", check: "M1 5.5L4 8.5L9 2",  plus: "M5 1V9M1 5H9", minus: "M1 5H9", close: "M1 1L9 9M9 1L1 9", down: "M1 3.5L5 7L9 3.5", swap: "M1 3H8L6 1M9 7H2L4 9", flow: "M0.5 5H3M3 3.5H5V6.5H3ZM5 5C6 5 6 2 7 2M5 5C6 5 6 8 7 8M7 0.8H9.5V3.2H7ZM7 6.8H9.5V9.2H7Z", undo: "M3.5 1L1 3.5L3.5 6M1.5 3.5H6A2.500 2.500 0 0 1 6 8.500H4" };
export function Icon({ name, size = 10 }: { name: keyof typeof ICONS; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth={name === "plus" || name === "minus" ? 1.8 : 1.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]} /></svg>;
}

// The same widths as in styles.css: a phone, and where two columns become one.
const phone = matchMedia("(max-width: 700px)"), narrow = matchMedia("(max-width: 900px)");
const whether = (media: MediaQueryList) => { const onTurn = (tell: () => void) => { media.addEventListener("change", tell); return () => media.removeEventListener("change", tell); }; return () => useSyncExternalStore(onTurn, () => media.matches); };
export const usePhone = whether(phone), useNarrow = whether(narrow);
/** On a phone what was picked in a list opens below it, out of sight. */
export const showPicked = () => { if (phone.matches) setTimeout(() => document.querySelector(".reader, .teammate")?.scrollIntoView({ behavior: "smooth" }), 50); };

/** How much larger the page is drawn in a big window. */
export const largeFor = (width: number, height: number) => (width >= 2300 && height >= 1150 ? 1.2 : width >= 1800 && height >= 950 ? 1.1 : 1);
/** It goes by the outside of the window, which stays the same when the person zooms the page. By the inside, zooming in would make it small again. */
export function drawLarge() {
  const measure = () => document.documentElement.style.setProperty("--large", String(largeFor(outerWidth, outerHeight)));
  addEventListener("resize", measure);
  measure();
}
/** Where the pointer is comes in pixels of the screen, and how far something scrolled does not. */
export const pageScale = (element: HTMLElement) => element.getBoundingClientRect().width / element.offsetWidth || 1;

/** Asks before something is thrown away. */
export function Confirm({ title, action, onYes, onClose, children }: { title: string; action: string; onYes: () => void; onClose: () => void; children: ReactNode }) {
  return <Dialog title={title} onClose={onClose}><p>{children}</p><div className="row foot"><button type="button" className="danger" onClick={onYes}>{action}</button><button type="button" className="outline" autoFocus onClick={onClose}>Keep it</button></div></Dialog>;
}

/** The browser's own dialog: it traps focus, closes with Escape and gives focus back. It lives outside the page's boxes, so
    it looks the same no matter where it was opened from, like the colored top of an agent. React also
    tells a dialog about the ones opened from inside it, and Escape only closes the last one. */
export function Dialog({ title, wide = false, browse = false, full = false, onClose, children }: { title: string; wide?: boolean; browse?: boolean; full?: boolean; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = box.current; dialog?.showModal(); return () => dialog?.close(); }, []);
  return createPortal(
    <dialog ref={box} className={full ? "dialog full" : browse ? "dialog browse" : wide ? "dialog wide" : "dialog"} aria-label={title} onCancel={(event) => { if (event.target !== event.currentTarget) return; event.preventDefault(); onClose(); }}>
      <header><h2>{title}</h2><button type="button" className="round" aria-label="Close" onClick={onClose}><Icon name="close" size={12} /></button></header>
      {children}
    </dialog>, document.body);
}

/** What is chosen in a list: `beside` it, or in a panel over the page. It is the same place for both, so what is inside stays as it is when the window
    turns. The panel leaves a strip of the page in sight, and is the browser's own dialog, so what is behind it cannot be reached. `open` is what it
    shows, and nothing where it is closed. The button, Escape, the back gesture of a phone and a tap on the strip close it, and then `onClose` is told. */
export function Side({ open, beside, title, from, onClose, onUse, children }: { open: string; beside: boolean; title: string; /** What is behind it, said at its top. */ from: string; onClose: () => void; /** Something was clicked inside. */ onUse: () => void; children: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null), onStrip = useRef(false), close = () => box.current?.close(), over = beside ? "" : open;
  useLayoutEffect(() => {
    const dialog = box.current; if (!over || !dialog) return;
    // The browser moves the focus when it opens and closes. Whoever was writing inside goes on.
    const keep = (act: () => void) => { const was = document.activeElement; act(); if (dialog.contains(was)) (was as HTMLElement).focus(); };
    keep(() => { dialog.showModal(); dialog.scrollTop = 0; });
    return () => keep(() => dialog.close());
  }, [over]);
  const outside = ({ target, currentTarget, clientX }: MouseEvent) => target === currentTarget && clientX < currentTarget.getBoundingClientRect().left;
  return (
    <dialog ref={box} className={beside ? "in-place" : "side"} role={beside ? "none" : undefined} aria-label={beside ? undefined : title} onPointerDown={(event) => { onStrip.current = outside(event); }} onClickCapture={onUse}
      onClick={(event) => { if (onStrip.current && outside(event)) close(); }} onClose={({ currentTarget: { open, isConnected } }) => { if (over && !open && isConnected) onClose(); }}>
      <header><span className="quiet">{from}</span><button type="button" className="round" aria-label="Close" onClick={close}><Icon name="close" size={12} /></button></header>
      <div tabIndex={beside ? -1 : undefined}>{children}</div>
    </dialog>
  );
}

export function Choices<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (value: T) => void }) {
  return <div className="choices" role="group" aria-label={label}>{options.map(([id, text]) => <button key={id} type="button" className="pill" aria-pressed={value === id} onClick={() => onChange(id)}>{text}</button>)}</div>;
}
export const Problem = ({ children }: { children: ReactNode }) => (children ? <p className="problem" role="alert">{children}</p> : null);
/** For what waits until the last edits are saved, when they could not be. */
export const NOT_SENT = "Your last changes could not be saved, so nothing else was done";
export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Whether the work is in the files yet. It shows at the top and next to what is being edited. */
export type Saving = { status: "" | "saving" | "saved" | "unsaved" | "failed"; auto: boolean; setAuto: (on: boolean) => void; save: () => void; discard: () => void };
const STATUS = { "": "", saving: "Saving…", saved: "Saved", unsaved: "Not saved yet", failed: "Could not save" };
export function SaveState({ saving, full = false }: { saving: Saving; full?: boolean }) {
  const { status, auto } = saving;
  return (
    <div className={full ? "save full" : "save"}>
      <span role="status" className={status === "unsaved" || status === "failed" ? "state wait" : "state"}>{status === "saved" && <Icon name="check" />}{STATUS[status]}</span>
      {!auto && status === "unsaved" && <><button type="button" className="solid" onClick={saving.save}>Save</button>{full && <button type="button" className="link" onClick={saving.discard}>Discard</button>}</>}
      {full && <label className="switch"><input type="checkbox" role="switch" checked={auto} onChange={(event) => saving.setAuto(event.target.checked)} />Auto save</label>}
    </div>
  );
}

const onResize = (tell: () => void) => { addEventListener("resize", tell); return () => removeEventListener("resize", tell); };
/** The same limit as in styles.css. */
const limit = () => Math.round((innerWidth * 0.6) / pageScale(document.body));
/** The panel's width, dragged by its edge or moved with the arrow keys. The browser remembers it. */
export function usePanelWidth(): [number, React.ReactNode] {
  const NARROW = 352, KEY = "toscanini.panel";
  const [width, setWidth] = useState(() => Number(localStorage.getItem(KEY)) || NARROW);
  const start = useRef<{ x: number; width: number } | null>(null);
  const widest = useSyncExternalStore(onResize, limit, limit);
  const resize = (to: number) => { const next = Math.max(NARROW, Math.min(widest, Math.round(to))); setWidth(next); localStorage.setItem(KEY, String(next)); };
  return [width, <div className="grip" role="separator" aria-orientation="vertical" aria-label="Panel width" aria-valuenow={Math.min(width, widest)} aria-valuemin={NARROW} aria-valuemax={widest} tabIndex={0} title="Drag to make the panel wider. Double-click to go back."
    onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); start.current = { x: event.clientX, width: Math.min(width, widest) }; }}
    onPointerMove={(event) => { if (start.current) resize(start.current.width + (start.current.x - event.clientX) / pageScale(event.currentTarget)); }}
    onPointerUp={() => { start.current = null; }} onPointerCancel={() => { start.current = null; }} onDoubleClick={() => resize(NARROW)}
    onKeyDown={(event) => { const by = { ArrowLeft: 24, ArrowRight: -24 }[event.key]; if (by) { event.preventDefault(); resize(Math.min(width, widest) + by); } }} />];
}
