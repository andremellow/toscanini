import type { Area, CatalogSkill, Flow, Lesson, Member, Project, SavedFlow, Skill, SkillRef, WorkType } from "./model";

export type Shared = { id: string; example?: boolean; by: string; technologies: string[]; flow: Flow };
/** `texts`: the person said that titles, links and texts of the history go to the account too, of all projects. `textsOf`: only of these. `told`: they already chose.
    What keeps this place equal to the account. `changed` is another number when something arrived from elsewhere. `retry`: trying again may solve the problem. */
export type Sync = { on: boolean; kept?: boolean; email?: string; address?: string; changed: number; problem: string; retry: boolean; texts?: boolean; textsOf?: string[]; told?: boolean };
/** A project changed here and somewhere else at the same time. The shared one is in use, and the one from here waits for a choice. */
export type Kept = { id: string; project: string; name: string; at: string };
/** What lets this page hear Firestore. The key is public; the token is short and only for this account. */
export type Pass = { project: string; apiKey: string; path: string; token: string; emulator?: string; signInEmulator?: string };
export type State = {
  version: string; web: boolean; sync: Sync; folder: string; flows: SavedFlow[]; projects: Project[]; members: Member[]; lessons: Lesson[]; kept: Kept[]; problems: { name: string; message: string }[];
  skills: Skill[]; catalog: { checked: string; skills: CatalogSkill[] }; community: Shared[]; ready: { small: Flow; complete: Flow }; recommended: Record<string, string>;
};
export type FoundFolder = { name: string; path: string };
export type Inspection = { path: string; name: string; areas: Area[]; toscanini: boolean };
/** The repository runs other flows than the ones Studio has for the project. `flow` is the main one here, when there is an equal one, `flows` are
    the ones for some types of work, and `replaces` is what a yes takes from the project as it is now, `rev`. The answer is one for all of them. */
export type Repository = { name: string; mark: string; flow: string; flowRev: number; flows: { name: string; types: WorkType[]; flow: string; flowRev: number }[]; rev: number; replaces: string[] };
/** `unused` says, in whole sentences, what a person wrote in the project's types.json and does not count. It is only there when something does not. */
export type Activity = Record<string, { missing: boolean; installed: boolean; last: { role: string; state: string; summary: string; at: string } | null; repository?: Repository; unused?: string[] }>;
export type TaskStatus = "open" | "waiting" | "finished" | "cancelled";
/** One time the task was in a step. `back` went to the step `to`, and `state` is the status of the task in the step where it is now.
    One that is `waiting` without a `question` waits for the person to say if it goes on without an agent. When it is `asking`, it is in the
    middle of a step, where the main agent asked the person something.
    `heard` of an answer: whether Toscanini saw the person give it. An older record does not say. */
export type Visit = {
  step: string; state: "passed" | "back" | "open" | "waiting" | "cancelled"; to?: string; question?: "approval" | "rejected"; asking?: boolean; /** What sent it back, or stopped it, was something Toscanini ran, and not an agent. */ checked?: boolean; worked: number; waited: number;
  agents: { id: string; verdict: "approve" | "reject" | "working" | ""; accepted: boolean; /** It rejected only for a level that does not send the task back in that flow. */ below?: boolean; seen: boolean; text: string; took: number; tokens?: number; /** Why it joined, when something decided it. */ why?: string }[];
  out: { id: string; why: string }[]; answers: { words: string; go: string; heard?: boolean }[];
};
/** Where a task that is not over is: the step, its `number` from 1 (0 when it is not known), who joined it and gave no verdict yet, or who does the work in its place, and the date of
    the last `news`. `about`: the agent that the person is asked to go on without, empty when it is not known here. It has no `place` when nobody knows if it goes on. */
export type Now = { step: string; number: number; of: number; who: string[]; about?: string; news: string; place: "here" | "elsewhere" | "cloud" | "unknown" | "" };
/** `bare`: the title and the texts stayed on the computer that sent it. `unseen`: how many agents have a verdict that no hook saw. `byMain`: of how many the main agent did the work. `without`: the person left an agent out. `mixed`: an agent ran itself after the main agent got its work. */
export type PastTask = { id: string; project: string; title: string; type: string; status: TaskStatus; started: string; finished: string | null; marks: Visit["state"][]; unseen?: number; byMain?: number; without?: boolean; mixed?: boolean; bare?: boolean; now?: Now };
/** `learn` is there while the record of the task is on this computer: "ask" when nobody looked at what was stopped yet. So is `failedChecks`,
    how many checks sent it back, which no agent rejected. */
export type PastTaskDetail = PastTask & { flow: Flow; visits: Visit[]; notes: string[]; reason: string; links: { what: "pr" | "conversation"; name: string; address: string }[]; learn?: "ask" | "done" | "none"; failedChecks?: number };
/** A problem the flow let through: who should have seen it, why nobody did, and what was learned. */
export type Miss = { id: string; run: string; project: string; task: string; title: string; level: "P1" | "P2" | "P3"; by: string; link: string; at: string; why: string; agents: { id: string; name: string; why: string }[]; learned: { text: string; done: boolean }[]; bare?: boolean };
/** A lesson the coding agent suggested for one agent of a task, or that there is "nothing" to learn from it. `now` is the lesson it became, as it is
    today, and null when that was forgotten. It `works` where an agent is still the teammate who has it. `problem`: the words are also part of a problem
    that got through. */
export type Suggestion = { id: string; project: string; task: string; /** The type of work of the task, when it had one. */ type?: string; title: string; agent: string; name: string; face: string; color: string; text: string; why: string; at: string; state: "waiting" | "used" | "discarded" | "nothing"; used: string; now: { text: string; project: string; works: boolean } | null; problem: boolean };
/** What the person chose: to use it in one project, or everywhere with no `project`, to discard it, or to put it back. */
export type Decision = { action: "use"; text: string; project: string } | { action: "discard" | "back" };
export type AgentOver = { name: string; face: string; color: string; ran: number; unseen?: number; rejected: number; missed: number; took: number; tokens: number; counted: number };
/** `twin`: another project has the same name, so its id is shown too. */
export type AccountProject = { id: string; name: string; twin: boolean };
/** A key for machines in the cloud. `projects` has the ids, also of projects that are gone. `name` is only for when the projects cannot be read. */
export type CloudKey = { id: string; name: string; at: string; code: string; projects: string[] };
/** What is connected to the account of the web. `projects` is null when its reads of the day are used up. */
export type AccountPage = { email: string; computers: Omit<CloudKey, "projects">[]; keys: CloudKey[]; projects: AccountProject[] | null };
/** `line` has the secret, which no other answer has. */
export type NewKey = { key: CloudKey; line: string; host: string };
export type Incoming = { flow: Flow; scripts: string[] };

/** Studio answered, and the answer is no. Without one of these, nobody knows if what was asked was done. */
export class Refused extends Error { constructor(message: string, readonly status: number) { super(message); } }

/** Called with the number the state had before a save of this page, and the one it has now. */
export const saves = { heard: (_before: number, _now: number) => {} };

let leftAt = 0;
/** Signs in and comes back to Account. Two at the same time would take each other's place, and neither would end well. */
function signInAgain() { if (Date.now() - leftAt < 5000) return; leftAt = Date.now(); location.assign("/auth/computers"); }

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  } catch {
    throw new Error(location.protocol === "https:" ? "Studio could not be reached. Check your connection." : "Studio is not running anymore. Start it again with toscanini studio.");
  }
  const unread = "Studio gave an answer this page does not understand", result = await response.json().catch(() => ({ error: unread, cut: true }));
  // The address of the page goes to the login when nobody is signed in. It forgets where the person was, and Account has an address that does not.
  if (response.status === 401 && method === "GET" && (path === "/api/account" || (path === "/api/state" && location.hash.split("/")[1] === "account"))) signInAgain();
  else if (response.status === 401 && path === "/api/state") location.reload();
  if (!response.ok) throw new Refused(result.error, response.status);
  // It was done, and what came of it got lost on the way.
  if (result?.cut) throw new Error(unread);
  const [before, now] = (response.headers.get("Toscanini-Changed") ?? "").split(" ").map(Number);
  if (now) saves.heard(before, now);
  return result as T;
}

export const api = {
  state: () => call<State>("GET", "/api/state"),
  /** What is new, up to a number of the account. Without it, whatever there is. */
  news: (seq?: number) => call<Sync>("GET", `/api/news${seq === undefined ? "" : `?seq=${seq}`}`),
  pass: () => call<{ pass: Pass | null }>("GET", "/api/listen"),
  account: () => call<AccountPage>("GET", "/api/account"),
  /** Each change says whose page it comes from: another account may be signed in meanwhile, in another window. */
  makeKey: (email: string, { secret, projects }: { secret: string; projects: string[] }) => call<NewKey>("POST", "/api/account", { email, secret, projects }),
  /** `was` is what this page had, as it came. */
  changeKey: (email: string, id: string, projects: string[], was: string[]) => call<CloudKey>("PUT", "/api/account", { email, id, projects, was }),
  disconnect: (email: string, id: string) => call("DELETE", "/api/account", { email, id }),
  activity: () => call<Activity>("GET", "/api/activity"),
  history: () => call<{ tasks: PastTask[]; misses: Miss[]; shared: number; suggestions: Suggestion[] }>("GET", "/api/history"),
  eval: (project: string) => call<{ tasks: number; agents: AgentOver[] }>("GET", `/api/eval?project=${encodeURIComponent(project)}`),
  pastTask: ({ id, project }: { id: string; project: string }) => call<PastTaskDetail>("GET", `/api/history/${encodeURIComponent(id)}?project=${encodeURIComponent(project)}`),
  /** Without a project it is for all of them. */
  texts: (on: boolean, project?: string) => call("PUT", "/api/texts", { on, project }),
  found: () => call<{ folders: FoundFolder[] }>("GET", "/api/found"),
  inspect: (path: string) => call<Inspection>("GET", `/api/inspect?path=${encodeURIComponent(path)}`),
  createFlow: (flow: Flow, project = "") => call<SavedFlow>("POST", "/api/flows", { flow, project }),
  saveFlow: (id: string, rev: number, flow: Flow) => call<SavedFlow>("PUT", `/api/flows/${id}`, { rev, flow, sides: true }),
  removeFlow: (id: string) => call("DELETE", `/api/flows/${id}`, {}),
  settleKept: (id: string, use: boolean) => call(use ? "PUT" : "DELETE", `/api/kept/${id}`, {}),
  createProject: (project: { name: string; path: string; areas: Area[] }) => call<Project>("POST", "/api/projects", { project }),
  saveProject: (project: Project) => call<Project>("PUT", `/api/projects/${project.id}`, { rev: project.rev, project, sides: true }),
  useRepository: (id: string, { rev, mark, replaces }: Repository) => call<Project>("PUT", `/api/repository/${id}`, { rev, mark, replaces }),
  shareFlow: (id: string) => call<SavedFlow>("PUT", `/api/shared/${id}`, {}),
  removeProject: (id: string) => call("DELETE", `/api/projects/${id}`, {}),
  createMember: (member: Omit<Member, "id" | "rev">) => call<Member>("POST", "/api/members", { member }),
  saveMember: ({ id, rev, ...member }: Member) => call<Member>("PUT", `/api/members/${id}`, { rev, member }),
  removeMember: (id: string) => call("DELETE", `/api/members/${id}`, {}),
  teach: (member: string, text: string, project: string) => call<Lesson>("POST", "/api/lessons", { lesson: { member, text, project } }),
  saveLesson: ({ id, rev, text, project }: Lesson) => call<Lesson>("PUT", `/api/lessons/${id}`, { rev, lesson: { text, project } }),
  forget: (id: string) => call("DELETE", `/api/lessons/${id}`, {}),
  decide: (id: string, decision: Decision) => call("PUT", `/api/suggestions/${id}`, decision),
  skillText: (skill: SkillRef) => call<{ text: string }>("POST", "/api/skill-text", { skill }),
  skillsOnGitHub: (link: string) => call<{ skills: Skill[]; total: number }>("POST", "/api/github/skills", { link }),
  flowOnGitHub: (link: string) => call<Incoming>("POST", "/api/github/flow", { link }),
  checkFlow: (flow: unknown) => call<Incoming>("POST", "/api/check-flow", { flow }),
};
