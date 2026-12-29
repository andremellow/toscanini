// A task that ran, as it is kept in Studio and in the account of the person: who ran, what each one said, and how long it took.
// The code stays where the task ran. What agents wrote goes through `plain` before it is kept.
//
//   run    one task, with the flow as it was, without instructions, commands, rules and skills
//   miss   a problem the flow let through, who should have seen it, why nobody did, and what was learned

import { cleanFlow, isId } from "./flow.mjs";

const LEFT_OUT = "[code left out]", BIGGEST = 40_000;
const VISITS = 1000, AGENTS = 200, LONGEST = 4000;

/** What is known to be a secret by its form, or by the name before it: `DB_PASSWORD=`, `"client_secret": "`, `**API key**: `, `--token `, `Bearer `. */
const NAMED = /(?<![\w-])(?:[\w-]{0,60}?(?:passw(?:or)?d|passphrase|passcode|senha|secret|token|credential|api[-_ ]?key|access[-_ ]?key|private[-_ ]?key)[\w-]{0,30}|[\w-]{1,60}[-_](?:pass|pwd|key)|pwd|pass(?==))/;
const PLAIN_WORD = /^(none|null|true|false|yes|no|missing|required|optional|empty|unknown|invalid|expired|wrong|ok)$/i;
const SECRETS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY[A-Z ]*-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY[A-Z ]*-----|$)/g, "[secret]"],
  [/(?<![\w-])(?:sk|pk|rk|gh[pousr]|github_pat|glpat|npm|xox[abprs]|hf|whsec|GOCSPX)[-_][-\w]{10,}|\bA[KS]IA[0-9A-Z]{12,}|\bAIza[\w-]{20,}|\beyJ[\w-]{8,}\.[\w-]+(\.[\w-]+)?/g, "[secret]"],
  [/(\bauthorization["'`*]{0,3}\s{0,3}[:=]["'`*]{0,3}\s{0,3}["'`]?)(?:(?:bearer|basic|token|digest|negotiate|api-?key)\s+[^\s"'`,]{4,}|(?:[\w-]{1,30}\s+)?(?=[^\s"'`,]*\d)[^\s"'`,]{6,}|[^\s"'`,]{16,})/gi, "$1[secret]"],
  [/((?:set-)?cookie["'`*]{0,3}\s{0,3}:["'`*]{0,3}\s{0,3})[^\s=]{1,100}=[^\n"'`]*/gi, "$1[secret]"],
  [/(\b(?:bearer|basic)\s+)(?=[^\s"'`,]*\d|[^\s"'`,]{16})[^\s"'`,]{8,}/gi, "$1[secret]"],
  [new RegExp(`(${NAMED.source}["'\`*]{0,3}(?:\\s{0,3}[:=]["'*]{0,3}\\s{0,3}|\\s+is\\s+(?=\\S*\\d)|\\s{0,3}\\|\\s{0,3}(?=\\S*\\d)))("[^"\\n]{3,300}"|'[^'\\n]{3,300}'|\`[^\`\\n]{3,300}\`|(?!\\[secret)[^\\s"'\`,;&]{3,})(?=([ \\t]+[a-z])?)`, "gi"), (all, name, value, more) => {
    // "Password: show an error" goes on as a sentence.
    const word = value.replace(/[.!?]+$/, "");
    return PLAIN_WORD.test(word) || (more && !name.includes("_") && /:["'*]{0,3}\s+$/.test(name) && /^[A-Z]?[a-z]+$/.test(word)) || (/tokens\W*$/i.test(name) && /^[\d.,]+k?$/.test(word)) ? all : `${name}${/^["']/.test(value) ? `${value[0]}[secret]${value[0]}` : "[secret]"}`;
  }],
  [/((?<!\S)--?[\w-]{0,40}(?:password|secret|token|key)\s+)(?=\S*\d)[^\s"'`]{6,}/gi, "$1[secret]"],
  [/((?<!\S)(?:-u|--user)\s+["']?[^\s:"']{1,100}:)[^\s"']{1,200}/g, "$1[secret]"],
  [/(\/\/[^\s/:@]{0,100}:)[^\s/@]{1,200}(?=@)/g, "$1[secret]"],
  // Long, with capitals, small letters and numbers mixed: no word and no Git id is like that.
  [/(?<![\w/.+=-])(?=[\w+=-]*\d)(?=[\w+=-]*[a-z])(?=[\w+=-]*[A-Z])[\w+=-]{28,}(?![\w/.])/g, "[secret]"],
];
export const withoutSecrets = (text) => SECRETS.reduce((left, [secret, instead]) => left.replace(secret, instead), text);
/** An address without who enters, and without what looks like a secret in it. The rest stays: it can be all that tells one comment from another. */
export function plainLink(link) {
  if (!link) return "";
  try {
    const url = new URL(link);
    if (url.protocol === "https:") {
      url.username = url.password = "";
      for (const [name, value] of [...url.searchParams]) if (withoutSecrets(`${name}=${value}`) !== `${name}=${value}`) url.searchParams.set(name, "secret");
      if (withoutSecrets(url.hash.slice(1)) !== url.hash.slice(1)) url.hash = "";
      return url.href;
    }
  } catch { /* not an address */ }
  throw new Error("--link needs an address that starts with https://");
}
const KEYWORD = /^(const|let|var|return|export|import|function|class|if|else|for|while|switch|case|public|private|protected|static|def|func|fn|new|await|async|throw|use|echo|print|select|insert|update|delete)$/i;
/** Names of files, functions and commands. Anything with more in it is a piece of code. */
const NAME = /^[\w@.$/:#*~+-]+(\(\))?( (?=[^ ]*\w)[\w@./:=#~+-]+){0,8}$/, isName = (text) => text.length <= 120 && NAME.test(text) && !(text.includes(" ") && KEYWORD.test(text.split(" ")[0]));
const CODE_LINE = [
  /^(diff --git|index [0-9a-f]{6,}|@@ |\+\+\+ |--- \S)/, /^[+-](?![ -])\s*\S/, /^[+-]\s+.*[{}]\s*$/, /[{}]\s*$/, /^(?=.*[()=]).*;\s*$/, /^\s*[)}\]]+[;,)]*\s*$/, /=>/, /^\s*<\/?[a-z][\w-]*[\s>/]/i, /^\s*<\?/,
  /^\s*(export\s+)?(const|let|var)\s+[\w$[{].*=/, /^\s*(export\s+(default\s+)?)?(async\s+)?function\b.*\(/, /^\s*import\b.*["']/, /^\s*(from\s+[\w.]+\s+import|import\s+[\w.]+$)/, /^\s*(def|func|fn)\s+\w+.*\(/, /^\s*(public|private|protected|static)\s.*[($;=]/, /^\s*(}\s*)?(if|for|while|switch|catch|elif|foreach)\s*\(.*\)\s*(\S+;?)?\s*$/,
  /^\s*return\b.*(;\s*$|\w\(|\s[*+/%-]\s|[=!]==)/, /^\s*(await\s+|new\s+|throw\s+)*[$\w][\w$.:>-]*\(.*\)[;,]?\s*$/,
  /^\s*[\w$.>[\]-]+\s*(\+|-|:|\?\?|\|\|)?=\s*\S*[;()[\]{}'"`$\d]/, /^\s*(?=\S*[$._[])[\w$.>[\]-]+\s*=\s*\S/, /^\s*(SELECT|INSERT INTO|UPDATE|DELETE FROM|CREATE|ALTER|DROP)\s.*\b(FROM|SET|TABLE|VALUES|INDEX|WHERE)\b/,
];
const isCode = (whole) => {
  // The start and the end tell. A long line would take long to look at.
  const line = whole.length > 400 ? whole.slice(0, 300) + whole.slice(-100) : whole;
  return (/^(\t| {4,})\S/.test(line) && !/^\s*([-*•]|\d+[.)])\s/.test(line)) || CODE_LINE.some((form) => form.test(line));
};
/** Of a full path only the end stays, and of a home folder not even the name. */
function lastPart(path) {
  if (!/^(file:|~|[A-Za-z]:|\/(Users|home|root|var|tmp|private|opt|mnt|Volumes|etc|srv|usr)\b)/.test(path)) return path;
  const parts = path.replace(/^file:/, "").split(/[\\/]/).filter((part) => part && !/^([A-Za-z]:|~)$/.test(part));
  if (/^(Users|home)$/.test(parts[0])) parts.splice(0, 2);
  return parts.at(-1) ?? "~";
}

/** What an agent wrote, without the code, the folders of the computer and what looks like a secret. It goes by the looks of each line, so a
    piece of code inside a sentence can still get through. */
export function plain(value, longest = LONGEST) {
  let text = withoutSecrets(String(value ?? "").replace(/\r\n?/g, "\n").slice(0, 40_000));
  // A block can open after some words, or in a list. One that never closes goes to the end.
  text = text.replace(/(?<![`~])(`{3,}|~{3,})(?![`~])[\s\S]*?(?:\1[`~]*|(?![\s\S]))/g, LEFT_OUT);
  text = text.replace(/(?<!`)(`+)(?!`)([\s\S]{0,2000}?[^`])\1(?!`)/g, (_, marks, inner) => (isName(inner.trim()) ? inner.trim() : "[code]"));
  const lines = [];
  for (const line of text.split("\n")) {
    const kept = line !== LEFT_OUT && isCode(line) ? LEFT_OUT : line;
    if (kept !== LEFT_OUT || lines.at(-1) !== LEFT_OUT) lines.push(kept);
  }
  // Addresses on the web are not paths.
  text = lines.join("\n").replace(/(?<![\w./:~-])(?:file:\/\/|~|[A-Za-z]:)?(?:[\\/][\w.@+-]+)+[\\/]?/g, lastPart);
  text = text.replace(/\n{3,}/g, "\n\n").trim();
  return text.length > longest ? `${text.slice(0, longest).trimEnd()}…` : text;
}

const VERDICTS = ["approve", "reject", "working", ""], STATES = ["passed", "back", "open", "waiting", "cancelled"], STATUS = ["open", "waiting", "finished", "cancelled"];
function refuse(what) { throw new Error(`${what} is not right`); }
const words = (value, what, longest) => (typeof value === "string" && value.length <= longest ? value : refuse(what));
const oneOf = (value, all, what) => (all.includes(value) ? value : refuse(what));
const many = (value, what, most) => (Array.isArray(value) && value.length <= most ? value : refuse(what));
const date = (value, what) => (typeof value === "string" && value.length <= 40 && Date.parse(value) ? value : refuse(what));
const time = (value, what) => (Number.isFinite(value) && value >= 0 ? Math.round(value) : refuse(what));
const name = (value, what) => (isId(value) ? value : refuse(what));

function cleanVisit(value, steps, agents) {
  const step = (id) => (steps.has(id) ? id : refuse("a step")), agent = (id) => (agents.has(id) ? id : refuse("an agent"));
  const state = oneOf(value.state, STATES, "a state"), ran = many(value.agents, "who ran", 200);
  if (new Set(ran.map(({ id }) => id)).size !== ran.length) refuse("who ran");
  return {
    step: step(value.step), state, ...(state === "back" ? { to: step(value.to) } : {}), ...(value.checked === true ? { checked: true } : {}), ...(value.question === undefined ? {} : { question: oneOf(value.question, ["approval", "rejected"], "a question") }),
    worked: time(value.worked, "a time"), waited: time(value.waited, "a time"),
    agents: ran.map((one) => ({ id: agent(one.id), verdict: oneOf(one.verdict, VERDICTS, "a verdict"), accepted: one.accepted === true, seen: one.seen === true, text: words(one.text, "a text", LONGEST + 1), took: time(one.took, "a time"), ...(one.why === undefined ? {} : { why: words(one.why, "a reason", 500) }), ...(one.tokens === undefined ? {} : { tokens: time(one.tokens, "tokens") }) })),
    out: many(value.out, "who stayed out", 200).map((one) => ({ id: agent(one.id), why: words(one.why, "a reason", 500) })),
    answers: many(value.answers, "answers", VISITS).map((one) => ({ words: words(one.words, "an answer", LONGEST + 1), go: words(one.go, "an answer", 100) })),
  };
}
/** One that arrives from another place is checked before the page draws it. */
export function cleanRun(value) {
  if (value.flow.steps.reduce((sum, { agents }) => sum + agents.length, value.flow.steps.length) > AGENTS) refuse("the size of the flow");
  const flow = cleanFlow(value.flow), steps = new Set(flow.steps.map(({ id }) => id)), agents = new Set(flow.steps.flatMap((step) => step.agents.map(({ id }) => id)));
  return {
    task: name(value.task, "the task"), project: name(value.project, "the project"),
    title: words(value.title, "the title", 301), type: words(value.type, "the type of work", 200), status: oneOf(value.status, STATUS, "the status"),
    started: date(value.started, "the start"), finished: value.finished === null ? null : date(value.finished, "the end"), flow,
    visits: many(value.visits, "the steps", VISITS).map((visit) => cleanVisit(visit, steps, agents)),
    notes: many(value.notes, "the notes", 100).map((note) => words(note, "a note", 2001)), reason: words(value.reason, "the reason", 2001),
  };
}
export function cleanMiss(value) {
  if (value.link && !/^https:\/\/[^\s"'<>]{3,480}$/.test(value.link)) refuse("the link");
  return {
    run: name(value.run, "the task"), project: name(value.project, "the project"), task: words(value.task, "the title of the task", 301),
    title: words(value.title, "the title", 301).trim() || refuse("the title"), level: oneOf(value.level, ["P1", "P2", "P3"], "the level"), by: words(value.by, "who found it", 100), link: value.link ?? "", at: date(value.at, "the date"), why: words(value.why, "why it got through", 2001),
    agents: many(value.agents, "who should have seen it", 40).map((one) => ({ id: name(one.id, "an agent"), name: words(one.name, "an agent", 200), why: words(one.why, "a reason", 1001) })),
    learned: many(value.learned, "what was learned", 40).map((one) => ({ text: words(one.text, "what was learned", 1001), done: one.done === true })),
  };
}

/** Which of two copies of the same task knows more: the one that ended, or else the one that went further. */
const reach = ({ status, visits }) => [["finished", "cancelled"].includes(status) ? 1 : 0, visits.length, visits.reduce((sum, { agents }) => sum + agents.filter(({ verdict }) => verdict === "approve" || verdict === "reject").length, 0)];
export const RECORDS = {
  run: { most: 120, date: ({ started }) => Date.parse(started), same: (a, b) => a.project === b.project && a.task === b.task, ahead(a, b) { const x = reach(a), y = reach(b), at = x.findIndex((value, at) => value !== y[at]); return at >= 0 && x[at] > y[at]; } },
  // The same address is the same problem, told again.
  miss: { most: 200, date: ({ at }) => Date.parse(at), same: (a, b) => a.project === b.project && a.run === b.run && (a.link || b.link ? a.link === b.link : a.title === b.title), ahead: (a, b) => Date.parse(a.at) > Date.parse(b.at) },
};

/** The flow as the drawing needs it. */
const slim = (flow) => {
  const bare = (agent) => ({ ...agent, about: "", skill: null, skills: {}, more: undefined, when: {}, instructions: "", rules: [], member: "", before: undefined, after: undefined });
  return cleanFlow({ ...flow, about: "", origin: "", steps: flow.steps.map((step) => ({ ...step, before: undefined, after: undefined, agents: step.agents.map(bare) })), bench: [], around: undefined });
};
/** What is kept of a task, from the detail that history.mjs reads. A long one gives up the end of its texts, never a verdict. */
export function runFrom(detail) {
  for (const longest of [LONGEST, 1200, 300, 0]) {
    const visits = detail.visits.map((visit) => ({ ...visit, agents: visit.agents.map((agent) => ({ ...agent, text: plain(agent.text, longest), ...(agent.why ? { why: plain(agent.why, 490) } : {}) })), out: visit.out.map(({ id, why }) => ({ id, why: plain(why, 490) })), answers: visit.answers.map(({ words, go }) => ({ words: plain(words, longest), go })) }));
    const run = cleanRun({ task: detail.id, project: detail.project, title: plain(detail.title, 300), type: detail.type.slice(0, 200), status: detail.status, started: detail.started, finished: detail.finished, flow: slim(detail.flow), visits, notes: detail.notes.slice(0, 20).map((note) => plain(note, longest ? 1000 : 200)), reason: plain(detail.reason, 1000) });
    if (!longest || Buffer.byteLength(JSON.stringify(run)) <= BIGGEST) return run;
  }
}
