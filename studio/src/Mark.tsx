import { useRef, type ReactNode, type SyntheticEvent } from "react";
import { Icon, pageScale } from "./ui";

/** How a verdict is known: Toscanini `seen` it, only the main agent `told` it, or it was `missed`, in a task where Toscanini saw others. `why` says
    it in words. */
export type Proof = { verdict: "approve" | "reject"; below?: boolean; kind: "seen" | "told" | "missed"; why: string };

/** A button that explains itself in a small box, with the mouse, the keyboard and a tap. The browser draws the box over the whole page, so nothing
    cuts it, and closes it with Escape or a tap elsewhere. What is around it must not take the click for its own. */
export function Tip({ label, tip, className, tab = true, children }: { label: string; tip: ReactNode; className?: string; /** Whether the Tab key stops here. */ tab?: boolean; children: ReactNode }) {
  const box = useRef<HTMLSpanElement>(null), stop = (event: SyntheticEvent) => event.stopPropagation(), hide = () => box.current?.togglePopover?.(false);
  const show = ({ currentTarget }: SyntheticEvent<HTMLElement>) => {
    const tip = box.current; if (!tip?.togglePopover) return;
    tip.togglePopover(true);
    const page = pageScale(document.body), at = currentTarget.getBoundingClientRect(), [fromX, fromY] = [scrollX, scrollY], [left, right, top, bottom, wide, high] = [at.left, at.right, at.top, at.bottom, document.documentElement.clientWidth, document.documentElement.clientHeight].map((size) => size / page);
    const { offsetWidth: width, offsetHeight: height } = tip, within = (from: number, size: number, room: number) => Math.max(12, Math.min(room - size - 12, from));
    // Beside the icon, so it does not cover the ones above and under it. Where neither side has the room, under it.
    const beside = right + width + 20 <= wide ? right + 8 : left - width - 20 >= 0 ? left - width - 8 : undefined, under = bottom + height + 20 <= high ? bottom + 8 : top - height - 8;
    tip.style.left = `${(beside ?? within((left + right - width) / 2, width, wide)) + scrollX / page}px`;
    tip.style.top = `${(beside === undefined ? under : within((top + bottom - height) / 2, height, high)) + scrollY / page}px`;
    tip.style.translate = "";
    // It goes along with the page by itself, but not with a panel that scrolls in it.
    const follow = () => {
      if (!tip.matches(":popover-open")) { removeEventListener("scroll", follow, true); return; }
      const now = currentTarget.getBoundingClientRect();
      tip.style.translate = `${(now.left - at.left + scrollX - fromX) / page}px ${(now.top - at.top + scrollY - fromY) / page}px`;
    };
    addEventListener("scroll", follow, true);
  };
  return (
    <span className="tip" onMouseMove={stop} onClick={stop} onMouseLeave={hide}>
      <button type="button" tabIndex={tab ? undefined : -1} className={className} aria-label={label} onMouseEnter={show} onFocus={show} onClick={show} onBlur={hide}>{children}</button>
      <span ref={box} popover="auto" aria-hidden="true" onClick={hide}>{tip}</span>
    </span>
  );
}

/** The icon of a verdict. Its shape says how the verdict is known, and not only its color. */
export function Mark({ proof: { verdict, below, kind, why }, tab }: { proof: Proof; tab?: boolean }) {
  const yes = verdict === "approve", word = yes ? "approved" : below ? "rejected, went on" : "rejected", first = word.charAt(0).toUpperCase() + word.slice(1), sign = (size: number) => <Icon name={yes ? "check" : "close"} size={size} />;
  return <Tip tab={tab} className={kind === "seen" ? undefined : `told${yes || below ? "" : " no"}`} label={`${first}. ${why}`} tip={<><strong>{first}.</strong> {why}</>}>
    {kind === "seen" ? <span className={`verdict ${yes ? "good" : below ? "low" : "bad"}`}>{sign(yes ? 10 : 8)}</span>
      : kind === "told" ? <span className="ring">{sign(yes ? 9 : 7)}</span> : <>{sign(8)}<svg width="18" height="16" viewBox="0 0 18 16" aria-hidden="true"><path d="M9 1.5L17 15H1Z" fill="#f2b705" stroke="#8a5a00" strokeWidth="1.2" strokeLinejoin="round" /><path d="M9 6V10.2M9 12.2V12.9" stroke="#3d2800" strokeWidth="1.7" strokeLinecap="round" /></svg></>}
  </Tip>;
}
