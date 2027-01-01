import { Fragment, memo } from "react";

/** One piece of what an agent wrote. An item of a list has pieces of its own. `level` is the one that the agent gave to a problem. */
export type Piece = { kind: "p"; text: string; level: string } | { kind: "h"; text: string; level: string } | { kind: "code"; text: string } | { kind: "list"; numbers: boolean; items: { number: number; pieces: Piece[] }[] };

/** A level as agents write it in front of a problem: `[P1]`, `P2:`, `**P1**` or `**[P2] title**`. Followed by "and" or "is", it is only talked about. */
const LEVEL = String.raw`(\*\*)?(?:\[(P[0-4])\]|(P[0-4]))[:.,]?(\*\*)?[:.,]?(?=\s|$)(?!\s+(?:P[0-4]|and|or|to|is|was|are|were|has|have|solved)\b)`;
const STARTS = new RegExp(`^${LEVEL}`), NEXT = new RegExp(String.raw`(?<=[.!?:;…]["'”’)*\x60]{0,4})[ \t]+(?=${LEVEL})`, "g");
function levelOf(text: string) {
  const found = text.match(STARTS);
  if (!found || (found[4] && !found[1])) return { level: "", text };
  const rest = text.slice(found[0].length).trimStart();
  // In `**[P1] title**` the title is what stays bold.
  return { level: found[2] ?? found[3], text: found[1] && !found[4] ? `**${rest}` : rest };
}
/** A line with two or more problems in a row, one by one. With only one it is a sentence, and stays whole. A bold around them is given to each. */
function problemsIn(line: string) {
  let from = 0, ticks = 0, at = 0;
  const ends = [...line.matchAll(NEXT)].filter(({ index }) => { for (; at < index; at += 1) if (line[at] === "`") ticks += 1; return ticks % 2 === 0; });
  if (ends.length + Number(!!levelOf(line).level) < 2) return [line];
  const marks = marksIn(line); let mark = 0, open = "";
  return [...ends.map(({ 0: space, index }) => {
    while (mark < marks.length - 1 && marks[mark + 1].at <= index) mark += 1;
    const bold = marks[mark].bold ? "**" : "", part = open + line.slice(from, index) + bold;
    from = index + space.length; open = bold; return part;
  }), open + line.slice(from)];
}

const FENCE = /^\s*(`{3,}|~{3,})([^`]*)$/, ITEM = /^(\s*)([-*•]|\d{1,3}[.)])\s+(?=\S)/, HEADING = /^ {0,3}#{1,6}\s+(?=\S)/, TABLE = /^\s*\|.*\|\s*$/, DEEPEST = 6;
const indentOf = (line: string) => line.match(/^\s*/)![0].replaceAll("\t", "    ").length;
/** The pieces of a text, in its order. Agents write Markdown, and also plain text, so what is not clearly Markdown stays as it was written, and
    lines end where they ended. It goes once over the text, because a text can be very long. */
export function piecesOf(text: string): Piece[] {
  const all: Piece[] = [], lists: { indent: number; list: Extract<Piece, { kind: "list" }> }[] = [];
  let fence: { mark: string; indent: number; lines: string[]; into: Piece[] } | null = null, gap = true, table = false;
  const close = () => { if (fence) fence.into.push({ kind: "code", text: fence.lines.join("\n") }); fence = null; gap = true; };
  for (const whole of text.split(/\r?\n/)) {
    if (fence) {
      const end = whole.trim();
      if (end.length >= fence.mark.length && end === fence.mark[0].repeat(end.length)) close(); else fence.lines.push(whole.slice(Math.min(fence.indent, indentOf(whole))));
      continue;
    }
    if (!whole.trim()) { gap = true; continue; }
    const item = whole.match(ITEM), indent = indentOf(whole);
    let line = whole;
    // A line that is not further in than an item is not part of it.
    while (lists.length && (item ? lists.at(-1)!.indent > indent : lists.at(-1)!.indent >= indent)) lists.pop();
    const pieces = () => lists.at(-1)?.list.items.at(-1)!.pieces ?? all;
    if (item) {
      const numbers = /\d/.test(item[2]), last = lists.at(-1), same = !!last && (indent < last.indent + 2 || lists.length >= DEEPEST);
      if (same && last.list.numbers !== numbers) lists.pop();
      if (!same || last.list.numbers !== numbers) { const list = { kind: "list" as const, numbers, items: [] }; pieces().push(list); lists.push({ indent: same ? last.indent : indent, list }); }
      lists.at(-1)!.list.items.push({ number: parseInt(item[2], 10), pieces: [] });
      line = whole.slice(item[0].length); gap = true;
    } else if (lists.length) line = whole.trimStart();
    const into = pieces(), opens = line.match(FENCE), before = into.at(-1);
    if (opens) { const name = opens[2].trim(); fence = { mark: opens[1], indent: item ? item[0].length : indent, lines: name ? [name] : [], into }; continue; }
    if (TABLE.test(line)) { if (table && !gap && before?.kind === "code") before.text += `\n${line}`; else into.push({ kind: "code", text: line }); table = true; gap = false; continue; }
    const heading = line.match(HEADING);
    if (heading) { into.push({ kind: "h", ...levelOf(line.slice(heading[0].length)) }); gap = true; table = false; continue; }
    for (const [at, part] of problemsIn(line).entries()) {
      const { level, text } = levelOf(part);
      if (!at && !level && !gap && before?.kind === "p") before.text += `\n${text}`; else into.push({ kind: "p", level, text });
    }
    gap = table = false;
  }
  close();
  return all;
}

/** The pieces of a line, and where each one starts: **bold**, `names`, and the rest as it is. The stars of a path, a mark that never closes and every other sign stay as written. */
export function marksIn(text: string) {
  type Part = { at: number; text: string; code?: boolean; bold?: boolean };
  const parts: Part[] = [], marks = [...text.matchAll(/`+|\*\*+/g)], next: Record<number, number[]> = {}, used: Record<number, number> = {};
  marks.forEach(({ 0: mark }, at) => { if (mark[0] === "`") (next[mark.length] ??= []).push(at); });
  let from = 0, open = -1;
  const add = (to: number) => { if (to > from) parts.push({ at: from, text: text.slice(from, to) }); };
  for (let at = 0; at < marks.length; at += 1) {
    const { 0: mark, index } = marks[at], end = index + mark.length;
    if (mark[0] === "`") {
      const same = next[mark.length]; let other = used[mark.length] ?? 0; while (same[other] <= at) other += 1;
      used[mark.length] = other;
      if (other === same.length) continue;
      const last = marks[same[other]], inside = text.slice(end, last.index);
      if (!inside.trim()) continue;
      add(index); parts.push({ at: index, text: inside.startsWith(" ") && inside.endsWith(" ") ? inside.slice(1, -1) : inside, code: true }); from = last.index + mark.length; at = same[other];
    } else if (mark === "**") {
      const left = text[index - 1] ?? " ", right = text[end] ?? " ";
      if (open >= 0 && /[^\s/]/.test(left) && /[^\p{L}\p{N}/]/u.test(right)) { add(index); for (let one = open; one < parts.length; one += 1) parts[one].bold = true; parts.splice(open - 1, 1); open = -1; from = end; }
      else if (/[^\p{L}\p{N}/]/u.test(left) && /[^\s/,;:)]/.test(right)) { add(index); parts.push({ at: index, text: "**" }); open = parts.length; from = end; }
    }
  }
  add(text.length);
  return parts;
}

/** What an agent wrote inside a sentence of the page. */
export const Line = memo(({ text }: { text: string }) => <>{marksIn(text).map(({ text, code, bold }, at) => { const words = code ? <code>{text}</code> : text; return bold ? <strong key={at}>{words}</strong> : <Fragment key={at}>{words}</Fragment>; })}</>);
const Words = ({ level, text }: { level: string; text: string }) => <>{level && <><b className="level">{level}</b> </>}<Line text={text} /></>;
const Pieces = ({ all }: { all: Piece[] }) => <>{all.map((piece, at) => {
  if (piece.kind === "code") return <pre key={at}>{piece.text}</pre>;
  if (piece.kind === "h") return <h4 key={at}><Words {...piece} /></h4>;
  if (piece.kind === "p") return <p key={at}><Words {...piece} /></p>;
  const items = piece.items.map(({ number, pieces }, at) => <li key={at} value={piece.numbers ? number : undefined}><Pieces all={pieces} /></li>);
  return piece.numbers ? <ol key={at}>{items}</ol> : <ul key={at}>{items}</ul>;
})}</>;
/** All that an agent wrote, with its Markdown shown. Nothing in it is ever taken as HTML, and a link stays in words. */
export const Wrote = memo(({ text }: { text: string }) => <div className="wrote"><Pieces all={piecesOf(text)} /></div>);
