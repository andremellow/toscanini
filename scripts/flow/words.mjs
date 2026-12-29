// What the person wrote in a prompt. In a conversation of a claude.ai project it can come inside a message of another Claude.

const NOTICES = "system-note|system-reminder|task-notification";
// These carry only another Claude's message, so they are like an envelope with no entry of the person.
const OTHERS = "cross-session-message|agent-message", ENVELOPES = `coordinator-relay|relay|wake|${OTHERS}`;
// Only at the start of a line, with no margin, or after a label like [Dana]. In the middle of a line, or in a code block, it is something the person shows.
const LABEL = String.raw`(?:\[[^\]\n]*\][ \t]*)*`;
const SPECIAL = new RegExp(`^(?: {0,3}(?:\`{3}|~{3})|(${LABEL})<(${NOTICES}|${ENVELOPES})(?=[\\s>])|(\\[[A-Z -]+ - NOT USER INPUT\\]))`, "m");
const CODE = /^ {0,3}(`{3,}|~{3,})[^`\n]*\n(?:[\s\S]*?\n)?? {0,3}\1[`~]*[ \t]*(?=\r?\n|$)/;
const ATTRS = String.raw`((?:\s+[\w:-]+="[^"]*")*)\s*`;
const attributes = (text) => Object.fromEntries([...text.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value]));

/** A closing tag of this name is left over in the text: more of them than were opened at the start of a line. What a code block
    opens counts only for what the same block closes. */
function leftOver(text, name) {
  const opened = (part) => part.match(new RegExp(`^${LABEL}<${name}(?=[\\s>])`, "gm"))?.length ?? 0;
  const closed = (part) => part.split(`</${name}>`).length - 1;
  const unused = (text.match(new RegExp(CODE, "gm")) ?? []).reduce((sum, code) => sum + Math.max(0, opened(code) - closed(code)), 0);
  return closed(text) > opened(text) - unused;
}

function dedent(lines) {
  const margin = Math.min(...lines.filter((line) => line.trim()).map((line) => line.match(/^\s*/)[0].length));
  return lines.map((line) => line.slice(margin)).join("\n").trim();
}

/** Each entry starts and ends in its own line, all with the same margin, and what it says is further in. So a tag inside an entry is
    only text. Null when a closing tag is left over: it is not known who wrote what. */
function cited(relay) {
  const lines = relay.split(/\r?\n/), said = [];
  let margin = null;
  for (let at = 0; at < lines.length; at += 1) {
    const [, indent, name, attrs] = lines[at].match(new RegExp(`^(\\s*)<(cited|note)${ATTRS}>\\s*$`)) ?? [];
    if (name) margin ??= indent;
    if (!name || indent !== margin) {
      if (/<\/(cited|note)>/.test(lines[at])) return null;
      continue;
    }
    const first = at + 1;
    at = lines.findIndex((line, index) => index >= first && line.trimEnd() === `${margin}</${name}>`);
    if (at < 0) return null;
    if (name === "cited" && attributes(attrs).author === "user") said.push(dedent(lines.slice(first, at)));
  }
  return said;
}

/** The message that woke the conversation, when a person wrote it. Null when there are two of them, or tags that do not match. */
function woken(wake) {
  const tags = [...wake.matchAll(new RegExp(`<message${ATTRS}>|</message>`, "g"))];
  if (tags.length % 2 || tags.some((tag, index) => (tag[0] === "</message>") !== (index % 2 === 1))) return null;
  const [trigger, another] = tags.filter((tag) => attributes(tag[1] ?? "").trigger === "true");
  if (another) return null;
  const { from, trust } = attributes(trigger?.[1] ?? "");
  return from === "human" && trust === "principal" ? [wake.slice(trigger.index + trigger[0].length, tags[tags.indexOf(trigger) + 1].index).trim()] : [];
}

/** The messages of the person in a prompt, each one apart. With an envelope only the entries of the person in it count, and nothing
    else of the prompt. Without one, all but the notices is theirs. When it is not clear, nothing is: they are asked again. */
export function personWords(prompt) {
  let rest = prompt.trim(), own = "", enveloped = false, theirs = true;
  const said = [];
  for (let found; (found = rest.match(SPECIAL));) {
    if (theirs) own += rest.slice(0, found.index);
    const [, label = "", name, mark] = found;
    rest = rest.slice(found.index + label.length);
    if (name && `${NOTICES}|${OTHERS}`.split("|").includes(name)) {
      // It ends at its first closing tag. Without one it goes to the end.
      const close = `</${name}>`, end = rest.indexOf(close);
      enveloped ||= OTHERS.split("|").includes(name);
      rest = end < 0 ? "" : rest.slice(end + close.length).trimStart();
    } else if (name) {
      // A wake can be all in one line. It goes to its last closing tag, so one inside a message does not end it.
      const wake = name === "wake", close = `${wake ? "" : "\n"}</${name}>`, end = wake ? rest.lastIndexOf(close) : rest.indexOf(close);
      const words = end < 0 ? null : (wake ? woken : cited)(rest.slice(0, end));
      if (!words) return [];
      enveloped = true;
      said.push(...words);
      rest = rest.slice(end + close.length).trimStart();
    } else if (mark) rest = rest.slice(mark.length);
    else {
      const code = rest.match(CODE)?.[0] ?? rest.match(/^.*/)[0];
      if (theirs) own += code;
      rest = rest.slice(code.length);
    }
    // The notice or envelope named its own closing tag, so it is not known where it ends.
    if (name && leftOver(rest, name)) return [];
    // What such a line speaks of goes to the next notice or envelope, with the code in it, and is not the person's.
    if (name || mark) theirs = !mark;
  }
  return (enveloped ? said : [(theirs ? own + rest : own).trim()]).filter(Boolean);
}
