/** One piece of a skill's text: heading, paragraph, line of a list, quote, or something kept as it was written (code, tables). */
export type Block = { kind: "h" | "p" | "l" | "q" | "c"; text: string; depth?: number; mark?: string };

/** Splits a SKILL.md in pieces that are easier to read. It is for reading before trusting, so nothing is left out: what it does
    not know, HTML and comments too, stays in sight as it was written. */
export function blocksOf(markdown: string): Block[] {
  const blocks: Block[] = [], lines = markdown.split(/\r?\n/);
  let open: Block | null = null; // what the next line may go on
  const add = (block: Block) => { blocks.push(block); return block; };
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at], fence = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
    if (fence) {
      const end = lines.findIndex((other, place) => place > at && new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`).test(other)), last = end < 0 ? lines.length : end;
      const name = line.trim().slice(fence.length).trim();
      add({ kind: "c", text: [...(name ? [name] : []), ...lines.slice(at + 1, last)].join("\n") });
      at = last; open = null;
      continue;
    }
    if (!line.trim()) { open = null; continue; }
    if (open?.kind === "c" && /^( {4}|\t)/.test(line)) { open.text += `\n${line}`; continue; }
    const heading = line.match(/^ {0,3}#{1,6}\s+(.*)$/), item = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/), quote = line.match(/^ {0,3}>\s?(.*)$/);
    if (heading) { add({ kind: "h", text: heading[1] }); open = null; }
    else if (item) open = add({ kind: "l", text: item[3], depth: Math.min(4, Math.floor(item[1].replaceAll("\t", "    ").length / 2)), mark: /\d/.test(item[2]) ? item[2] : "•" });
    else if (/^\s*\|/.test(line) || (!open && /^( {4}|\t)/.test(line))) { if (open?.kind === "c") open.text += `\n${line}`; else open = add({ kind: "c", text: line }); }
    else if (quote) { if (open?.kind === "q") open.text += ` ${quote[1]}`; else open = add({ kind: "q", text: quote[1] }); }
    else if (open && open.kind !== "c") open.text += ` ${line.trim()}`;
    else open = add({ kind: "p", text: line.trim() });
  }
  return blocks;
}

/** The pieces of a line: `code`, **strong**, _slanted_ or *slanted*, and the rest as it is. */
export const inline = (text: string) => text.split(/(`[^`]+`|\*\*[^*]+\*\*|(?<![\w_])_[^_`*]+_(?![\w_])|(?<![\w*])\*[\p{L}\p{N}"'](?:[^*`]*[^\s*`])?\*(?![\w*]))/u).flatMap((part, at): { kind: "text" | "code" | "strong" | "em"; text: string }[] => {
  if (at % 2 === 0) return part ? [{ kind: "text", text: part }] : []; // split puts what the pattern found in the odd places
  const kind = part.startsWith("`") ? "code" : part.startsWith("**") ? "strong" : "em", marks = kind === "strong" ? 2 : 1;
  return [{ kind, text: part.slice(marks, -marks) }];
});
