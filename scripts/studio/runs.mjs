// A task that ran, as it is kept in Studio and in the account of the person: who ran, what each one said, and how long it took.
// The code stays where the task ran. What agents wrote goes through `plain` before it is kept.
//
//   run    one task, with the flow as it was, without instructions, commands, rules and skills
//   miss   a problem the flow let through, who should have seen it, why nobody did, and what was learned
//
// Agents quote real things when they find a problem, so a text can have the data of somebody. Without the yes of the person only the
// `bare` record leaves the computer: verdicts, times, tokens, dates and the names of the flow, and no text that somebody wrote. The
// whole one stays in a place of its own (`words` in records.mjs), which nothing that arrives can change.
//
//   bare    true: the texts are only where the task ran
//   heard   of an answer: whether Toscanini saw the person give it. It goes like a number. An earlier version does not tell
//   below   of a rejection: its level is under the ones that send a task back in that flow, so it did not. It goes like a number too
//   texts   the mark of the account the person said yes for. `from` is the computer it came from, and its answer counts for no other
//   taken   which time the person took the texts out of the account on the web. Each computer that hears of a new one stops sending.
//           It is on every record that was there, also without texts, and on the one that takes the place of another
//   links   the pull requests and the conversation of a task, `{ what, address }`. They go with the texts, and an earlier version leaves them out
//   more    of an agent: what comes after the first 4,000 characters of its `text`, which then ends with "…". An earlier version refuses a
//           longer `text`, and passes this one on without showing it. `wholeText` joins the two

import { createHash, randomBytes } from "node:crypto";
import { cleanFlow, isId } from "./flow.mjs";

/** What `plain` writes in the place of what it takes out. */
export const TAKEN_OUT = /\[(?:code(?: left out)?|secret|email|number)\]/g;
const LEFT_OUT = "[code left out]";
const VISITS = 1000, AGENTS = 200, LONGEST = 4000;
/** The most of one text, as much as the task itself keeps, and of all of one task, in bytes: 120 tasks of this size, with what their steps and
    agents count, leave about 1 MB of the account for the flows (MOST_BYTES in hub.mjs). */
const WHOLE = 20_000, BIGGEST = 70_000;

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
  [/(\b(?:password|passwd|passphrase|passcode|senha)\s+)(?=[^\s"'`,]*\d)[^\s"'`,]{5,200}/gi, "$1[secret]"],
  // Data of people, as far as it has a form. A name has none.
  [/(?<![\w.+-])[\w.+-]{1,64}@[a-z0-9-]{1,60}(?:\.[a-z0-9-]{1,60}){0,5}\.[a-z]{2,20}(?![\w-])/gi, "[email]"],
  [/(?<![\w.-])(?:\d{3}\.\d{3}\.\d{3}-\d{2}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\d{3}-\d{2}-\d{4}|\d{4}([ -])\d{4}\1\d{4}\1\d{1,7}|\+\d{1,3}[ .-]?\(?\d{2,4}\)?[ .-]?\d{3,5}[ .-]?\d{4})(?![\w-])/g, "[number]"],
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
      // The secret can be the name itself, as in `?ghp_...`.
      for (const name of [...url.searchParams.keys()]) if (withoutSecrets(name) !== name) url.searchParams.delete(name);
      for (const [name, value] of [...url.searchParams]) if (withoutSecrets(`${name}=${value}`) !== `${name}=${value}`) url.searchParams.set(name, "secret");
      if (withoutSecrets(url.hash.slice(1)) !== url.hash.slice(1)) url.hash = "";
      return url.href;
    }
  } catch { /* not an address */ }
  throw new Error(NO_ADDRESS);
}
const NO_ADDRESS = "A link needs an address that starts with https://", ADDRESS = /^https:\/\/[^\s"'<>]{3,480}$/, LINKS = ["pr", "conversation"];
export const MOST_LINKS = 10;
/** The address of a link as it is kept, or an error that says why it cannot be. */
export function linkAddress(text) {
  const address = plainLink(text.trim()).replaceAll("'", "%27");
  if (!ADDRESS.test(address)) throw new Error(address.length > 480 ? "The address of a link can have up to 480 characters" : NO_ADDRESS);
  return address;
}
/** Two addresses of the same place: a / at the end of the path says nothing. */
export function sameAddress(one, other) {
  const [a, b] = [one, other].map((address) => { const url = new URL(address); url.pathname = url.pathname.replace(/\/+$/, ""); return url.href; });
  return a === b;
}
/** The links of a record that can come from anywhere: only the good ones, each once. A bad one does not hold the task. */
export function goodLinks(links) {
  const found = [];
  for (const one of Array.isArray(links) ? links : []) {
    if (found.length === MOST_LINKS) break;
    if (!LINKS.includes(one?.what) || typeof one.address !== "string" || one.address.length > 2000) continue;
    try { const address = linkAddress(one.address); if (!found.some((other) => sameAddress(other.address, address))) found.push({ what: one.what, address }); } catch { /* the next one */ }
  }
  return found;
}
/** What the person reads on a link. Every code host has the number of a pull request at the end of its address. */
export function linkName({ what, address }) {
  if (what === "conversation") return "Conversation";
  const last = new URL(address).pathname.split("/").filter(Boolean).at(-1) ?? "";
  return /^\d{1,12}$/.test(last) ? `Pull request ${last}` : "Pull request";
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

/** What an agent said, as the task keeps it. The task ends it at `WHOLE`, and there the last word can be half of a secret or of an address, which
    the filter does not know. */
export const ended = (text) => (text.length < WHOLE ? text : `${text.slice(0, Math.max(0, text.search(/\s\S*$/))).trimEnd()}…`);
/** The start of a text, where no character ends in two halves. */
const startOf = (text, length) => text.slice(0, /[\ud800-\udbff]/.test(text[length - 1] ?? "") ? length - 1 : length);
const cut = (text, longest) => (text.length > longest ? `${startOf(text, longest).trimEnd()}…` : text);
/** All that an agent said. What does not follow a full `text` is the end of another one. */
export const wholeText = ({ text, more }) => (more && text.endsWith("…") && text.length >= LONGEST ? text.slice(0, -1) + more : text);
/** The agent with this text, in its two parts. They are always in the same place, so the same record gives the same bytes. */
function saying({ more: _, ...agent }, whole) {
  const first = whole.length > LONGEST + 1 || (whole.length > LONGEST && !whole.endsWith("…")) ? startOf(whole, LONGEST) : whole;
  return Object.fromEntries(Object.entries(agent).flatMap(([field, value]) => (field !== "text" ? [[field, value]] : first === whole ? [[field, whole]] : [[field, `${first}…`], ["more", whole.slice(first.length)]])));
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
  return cut(text.replace(/\n{3,}/g, "\n\n").trim(), longest);
}

/** What history.mjs says of an agent that gave no verdict yet. Its work is done by the main agent, or the person is asked to go on without it,
    and then the reason comes after, or in what is kept and sent only where it is. Both are texts, so where the texts did not go nobody knows which agent it is. */
export const DOING = "the main agent does its work", ASKED = "asked to go on without it: ";
/** Whether these words, of one visit here, still count for the same visit with other numbers: they are about that moment only. The time that
    was worked does not go on while the person is asked about an agent, so another one is another question. The time of a
    file can be a few milliseconds before the one written in it. */
const stillSo = (why, mine, visit) => (why.startsWith(ASKED) ? visit.state === "waiting" && Math.abs(visit.worked - mine.worked) < 10 : !why.startsWith(DOING) || ["open", "waiting"].includes(visit.state));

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
    agents: ran.map((one) => ({ id: agent(one.id), verdict: oneOf(one.verdict, VERDICTS, "a verdict"), accepted: one.accepted === true, ...(one.below === true ? { below: true } : {}), seen: one.seen === true, text: words(one.text, "a text", LONGEST + 1), ...(one.more === undefined ? {} : { more: words(one.more, "a text", WHOLE) }), took: time(one.took, "a time"), ...(one.why === undefined ? {} : { why: words(one.why, "a reason", 500) }), ...(one.tokens === undefined ? {} : { tokens: time(one.tokens, "tokens") }) })),
    out: many(value.out, "who stayed out", 200).map((one) => ({ id: agent(one.id), why: words(one.why, "a reason", 500) })),
    answers: many(value.answers, "answers", VISITS).map((one) => ({ words: words(one.words, "an answer", LONGEST + 1), go: words(one.go, "an answer", 100), ...(one.heard === undefined ? {} : { heard: oneOf(one.heard, [true, false], "an answer") }) })),
  };
}
const said = ({ texts, from, bare, taken }) => ({ ...(texts !== undefined ? { texts: name(texts, "the account"), from: name(from, "the computer") } : bare === true ? { bare } : {}), ...(taken === undefined ? {} : { taken: name(taken, "when the texts were taken out") }) });
/** One that arrives from another place is checked before the page draws it. */
export function cleanRun(value) {
  if (value.flow.steps.reduce((sum, { agents }) => sum + agents.length, value.flow.steps.length) > AGENTS) refuse("the size of the flow");
  const flow = cleanFlow(value.flow), steps = new Set(flow.steps.map(({ id }) => id)), agents = new Set(flow.steps.flatMap((step) => step.agents.map(({ id }) => id)));
  const links = many(value.links ?? [], "the links", MOST_LINKS).map(({ what, address }) => ({ what: oneOf(what, LINKS, "a link"), address: ADDRESS.test(words(address, "a link", 500)) ? address : refuse("a link") })).filter(({ address }) => URL.canParse(address));
  return {
    task: name(value.task, "the task"), project: name(value.project, "the project"),
    title: words(value.title, "the title", 301), type: words(value.type, "the type of work", 200), status: oneOf(value.status, STATUS, "the status"),
    started: date(value.started, "the start"), finished: value.finished === null ? null : date(value.finished, "the end"), flow,
    visits: many(value.visits, "the steps", VISITS).map((visit) => cleanVisit(visit, steps, agents)),
    notes: many(value.notes, "the notes", 100).map((note) => words(note, "a note", 2001)), reason: words(value.reason, "the reason", 2001), ...(links.length ? { links } : {}), ...said(value),
  };
}
export function cleanMiss(value) {
  if (value.link && !ADDRESS.test(value.link)) refuse("the link");
  return {
    run: name(value.run, "the task"), project: name(value.project, "the project"), task: words(value.task, "the title of the task", 301),
    title: words(value.title, "the title", 301).trim() || refuse("the title"), level: oneOf(value.level, ["P1", "P2", "P3"], "the level"), by: words(value.by, "who found it", 100), link: value.link ?? "", at: date(value.at, "the date"), why: words(value.why, "why it got through", 2001),
    agents: many(value.agents, "who should have seen it", 40).map((one) => ({ id: name(one.id, "an agent"), name: words(one.name, "an agent", 200), why: words(one.why, "a reason", 1001) })),
    learned: many(value.learned, "what was learned", 40).map((one) => ({ text: words(one.text, "what was learned", 1001), done: one.done === true })),
    ...(value.key === undefined ? {} : { key: name(value.key, "the problem") }), ...said(value),
  };
}

/** What a key of the history may send at once: so many records, in so many bytes. */
export const AT_ONCE = { many: 20, all: 1_000_000 };
/** The most one record of a key may take of the account (sizeOf). */
export const LARGEST = { run: 25_000, miss: 2000 };

const short = (text, length) => createHash("sha256").update(text).digest("hex").slice(0, length);
/** The id of a task has its title in it. This one says only when it started, and it is the same everywhere. */
export const refOf = (task) => (/^(?:\d{8}-\d{6}|task)-r-[0-9a-f]{4,8}$/.test(task) ? task : /^\d{8}-\d{6}-/.test(task) ? `${task.slice(0, 15)}-r-${short(task, 4)}` : `task-r-${short(task, 8)}`);
const missKey = (project, run, about) => `p-${short(`${project} ${refOf(run)} ${about}`, 12)}`;
/** What tells one problem from another without its words: its address, which is the same on every computer, or when it was told first. */
export const keyOf = ({ key, project, run, link, at }) => key ?? missKey(project, run, link || at);
export const freshKey = ({ project, run, link }) => missKey(project, run, link || randomBytes(12).toString("hex"));
/** The name of a record inside its project, the same with and without its texts. */
export const nameIn = (kind, body) => (kind === "run" ? refOf(body.task) : keyOf(body));
/** For the flag of a record with texts. The server knows the account only by its id, and a computer with the address before it. */
export const markFor = (account) => `a-${short(`texts of ${account.split(" ").at(-1)}`, 16)}`;

/** Which of two copies of the same task knows more: the one that ended, or else the one that went further. */
const reach = ({ status, visits }) => [["finished", "cancelled"].includes(status) ? 1 : 0, visits.length, visits.reduce((sum, { agents }) => sum + agents.filter(({ verdict }) => verdict === "approve" || verdict === "reject").length, 0)];
export const RECORDS = {
  run: { most: 120, date: ({ started }) => Date.parse(started), same: (a, b) => a.project === b.project && refOf(a.task) === refOf(b.task), ahead(a, b) { const x = reach(a), y = reach(b), at = x.findIndex((value, at) => value !== y[at]); return at >= 0 && x[at] > y[at]; } },
  miss: { most: 200, date: ({ at }) => Date.parse(at), same: (a, b) => a.project === b.project && keyOf(a) === keyOf(b), ahead: (a, b) => Date.parse(a.at) > Date.parse(b.at) },
};

/** The flow as the drawing needs it. */
const slim = (flow) => {
  const thin = (agent) => ({ ...agent, about: "", skill: null, skills: {}, more: undefined, when: {}, instructions: "", rules: [], member: "", before: undefined, after: undefined });
  return cleanFlow({ ...flow, about: "", origin: "", steps: flow.steps.map((step) => ({ ...step, before: undefined, after: undefined, agents: step.agents.map(thin) })), bench: [], around: undefined, blocks: undefined, rounds: undefined });
};
const moment = (value) => (value === null ? null : new Date(value).toISOString());
/** The same record without any text somebody wrote. Every field is named here, so one that is new stays out until somebody puts it in. */
const BARE = {
  run: ({ task, project, type, status, started, finished, flow, visits }) => ({
    task: refOf(task), project, title: "Task", type, status, started: moment(started), finished: moment(finished), flow: slim(flow),
    visits: visits.map(({ step, state, to, checked, question, worked, waited, agents, out, answers }) => ({
      step, state, ...(to === undefined ? {} : { to }), ...(checked === true ? { checked } : {}), ...(question === undefined ? {} : { question }), worked, waited,
      agents: agents.map(({ id, verdict, accepted, below, seen, took, tokens }) => ({ id, verdict, accepted, ...(below === true ? { below } : {}), seen, text: "", took, ...(tokens === undefined ? {} : { tokens }) })),
      out: out.map(({ id }) => ({ id, why: "" })), answers: answers.map(({ go, heard }) => ({ words: "", go: isId(go) ? go : "", ...(heard === undefined ? {} : { heard }) })),
    })), notes: [], reason: "",
  }),
  miss: (miss) => ({
    run: refOf(miss.run), project: miss.project, task: "Task", title: "Problem", level: miss.level, by: "", link: "", at: moment(miss.at), why: "",
    agents: miss.agents.map(({ id, name }) => ({ id, name, why: "" })), learned: miss.learned.map(({ done }) => ({ text: "", done })), key: keyOf(miss),
  }),
};
export const bare = (kind, body) => ({ ...BARE[kind](body), bare: true, ...(body.taken ? { taken: body.taken } : {}) });
/** The text of a task as a version writes it that does not know `heard` or `below`. It does not know `more` either, but that stays here: who is
    compared with this never counts as the same without the rest of a text, and the whole one goes again. */
export function unheard(text) {
  const body = JSON.parse(text);
  for (const visit of body.visits) { for (const answer of visit.answers) delete answer.heard; for (const agent of visit.agents) delete agent.below; }
  return JSON.stringify(body);
}
/** The text of a task as a version writes it that does not know `links`. */
export function unlinked(text) { const { links, ...body } = JSON.parse(text); return JSON.stringify(body); }
/** The filter again over every text, for a record that an earlier version wrote with a shorter list of what to take out. */
export const filtered = (kind, body) => (kind === "miss"
  ? { ...body, task: plain(body.task, 300), title: plain(body.title, 300) || "Problem", by: plain(body.by, 100), link: plainLink(body.link), why: plain(body.why, 2000), agents: body.agents.map((agent) => ({ ...agent, why: plain(agent.why, 1000) })), learned: body.learned.map((lesson) => ({ ...lesson, text: plain(lesson.text, 1000) })) }
  : { ...body, title: plain(body.title, 300), notes: body.notes.map((note) => plain(note, 2000)), reason: plain(body.reason, 2000), ...(body.links ? { links: goodLinks(body.links) } : {}), visits: body.visits.map((visit) => ({ ...visit, agents: visit.agents.map((agent) => ({ ...saying(agent, plain(wholeText(agent), WHOLE)), ...(agent.why ? { why: plain(agent.why, 490) } : {}) })), out: visit.out.map((one) => ({ ...one, why: plain(one.why, 490) })), answers: visit.answers.map((answer) => ({ ...answer, words: plain(answer.words) })) })) });
/** What the account may have: with texts only when the person said yes for this very account. */
export const shared = (kind, body, account) => (body.texts === markFor(account) ? body : bare(kind, body));
/** For the server, which has them as text. An earlier version sends them whole without asking. */
export function sharedText(kind, text, account) {
  if (text === null || !Object.hasOwn(BARE, kind)) return text;
  const body = JSON.parse(text);
  return body.texts === markFor(account) ? text : JSON.stringify(bare(kind, body));
}
/** The lessons of a problem as this computer knows them. What another place counts as in use is known by its words when they came, and never
    by its place in the list: two computers may have told other lessons of the same problem. What came without words is only counted, up to what the record says: `counted` has its lessons. */
function knownLessons(own, other, counted = other) {
  const all = own.filter(({ text }) => text).map((lesson) => ({ ...lesson })), used = (list, of = () => true) => list.filter((lesson) => lesson.done && of(lesson)).length;
  for (const { text, done } of other) {
    const alike = (lesson) => lesson.text === text;
    if (!done || !text || used(all, alike) >= used(other, alike)) continue;
    const same = all.find((lesson) => alike(lesson) && !lesson.done);
    if (same) same.done = true; else all.push({ text, done });
  }
  while (used(all) < used(counted)) all.push({ text: "", done: true });
  return all.slice(0, 40);
}
/** A record together with the words this computer has of it. The numbers are the ones of the record, unless the words went further: with
    its own numbers in a tie, each of two computers would answer the other for ever. So an answer without `heard` stays without it. */
export function withWords(kind, body, words) {
  if (!words) return body;
  if (RECORDS[kind].ahead(words, body)) return words;
  if (!body.bare && RECORDS[kind].ahead(body, words)) return kind === "miss" ? { ...body, learned: knownLessons(body.learned, words.learned, body.learned) } : body;
  const { bare: _, taken, texts, from, links: theirs, ...numbers } = body, textOf = (list, id) => list.find((one) => one.id === id);
  if (kind === "miss") return { ...numbers, run: words.run, task: words.task, title: words.title, by: words.by, link: words.link, why: words.why, agents: body.agents.map((agent) => ({ ...agent, why: textOf(words.agents, agent.id)?.why ?? "" })), learned: knownLessons(words.learned, body.learned) };
  const links = words.links ?? theirs;
  return {
    ...numbers, task: words.task, title: words.title, notes: words.notes, reason: words.reason, ...(links ? { links } : {}),
    visits: body.visits.map((visit, at) => {
      const mine = words.visits[at];
      if (mine?.step !== visit.step) return visit;
      return { ...visit, agents: visit.agents.map((agent) => { const own = textOf(mine.agents, agent.id); return own?.verdict === agent.verdict ? { ...saying(agent, wholeText(own)), ...(own.why && stillSo(own.why, mine, visit) ? { why: own.why } : {}) } : agent; }), out: visit.out.map((one) => ({ ...one, why: textOf(mine.out, one.id)?.why ?? "" })), answers: visit.answers.map((answer, turn) => ({ ...answer, words: mine.answers[turn]?.words ?? "" })) };
    }),
  };
}

const CUTS = [12_000, 8000, 5000, 3000, 2000, 1200, 600, 300];
/** The same task in at most `BIGGEST` bytes. What is longest gives up its end first: of who did not reject, and only when that is not enough, of
    the rejections and the answers of the person too. A verdict always stays. */
function fitted(run) {
  const fits = (one) => Buffer.byteLength(JSON.stringify(one)) <= BIGGEST;
  if (fits(run)) return run;
  const least = CUTS.at(-1), texts = new Map(run.visits.flatMap(({ agents }) => agents.map((agent) => [agent, wholeText(agent)])));
  for (const [others, rejected] of [...CUTS.map((length) => [length, WHOLE]), ...CUTS.map((length) => [least, length]), [0, 0]]) {
    const visits = run.visits.map((visit) => ({ ...visit, agents: visit.agents.map((agent) => saying(agent, cut(texts.get(agent), agent.verdict === "reject" ? rejected : others))), answers: visit.answers.map((answer) => ({ ...answer, words: cut(answer.words, rejected) })) }));
    const less = { ...run, visits, ...(rejected ? {} : { notes: run.notes.map((note) => cut(note, 200)) }) };
    if (!rejected || fits(less)) return less;
  }
}
/** What is kept of a task, from the detail that history.mjs reads. A text goes through the filter whole, and is cut after it: a secret can be where it is cut. */
export function runFrom(detail) {
  const visits = detail.visits.map((visit) => ({ ...visit, agents: visit.agents.map((agent) => ({ ...saying(agent, plain(agent.text, WHOLE)), ...(agent.why ? { why: plain(agent.why, 490) } : {}) })), out: visit.out.map(({ id, why }) => ({ id, why: plain(why, 490) })), answers: visit.answers.map((answer) => ({ ...answer, words: plain(answer.words) })) }));
  return fitted(cleanRun({ task: detail.id, project: detail.project, title: plain(detail.title, 300), type: detail.type.slice(0, 200), status: detail.status, started: detail.started, finished: detail.finished, flow: slim(detail.flow), visits, notes: detail.notes.slice(0, 20).map((note) => plain(note, 1000)), reason: plain(detail.reason, 1000), links: detail.links }));
}
