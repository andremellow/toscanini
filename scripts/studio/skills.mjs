// Skills that exist: the ones Toscanini ships, the ones on this computer, and the ones on GitHub.

import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const MAX = 1024 * 1024;
const ALL = 4 * MAX; // everything one link may bring
const LONGEST_LINK = 2000;

export function frontMatter(markdown) {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return { name: "", description: "", body: markdown };
  const lines = match[1].split(/\r?\n/);
  const field = (key) => {
    const at = lines.findIndex((line) => line.startsWith(`${key}:`));
    if (at < 0) return "";
    const first = lines[at].slice(key.length + 1).trim();
    const more = [];
    for (const line of lines.slice(at + 1)) { if (!/^\s+\S/.test(line)) break; more.push(line.trim()); }
    return [/^[>|][+-]?$/.test(first) ? "" : first, ...more].filter(Boolean).join(" ").replace(/^(["'])(.*)\1$/, "$2");
  };
  return { name: field("name"), description: field("description"), body: markdown.slice(match[0].length) };
}

const titled = (name) => { const words = name.replace(/[-_]+/g, " ").trim(); return words.charAt(0).toUpperCase() + words.slice(1); };

function inFolder(folder, source, extra = {}) {
  if (!existsSync(folder)) return [];
  return readdirSync(folder).sort().flatMap((name) => {
    try {
      const file = realpathSync(join(folder, name, "SKILL.md"));
      if (statSync(file).size > MAX) return [];
      const { name: given, description } = frontMatter(readFileSync(file, "utf8"));
      return [{ id: `${source}:${extra.project ? `${extra.project}/` : ""}${name}`, title: titled(given || name), about: description, source, file, folder: realpathSync(join(folder, name)), ...extra }];
    } catch { return []; }
  });
}

/** Without a home, only the ones Toscanini ships and the projects have. */
export function localSkills(shipped, projects = [], home = homedir()) {
  const all = [
    ...inFolder(shipped, "toscanini"),
    ...(home === null ? [] : [".agents", ".claude", ".codex"]).flatMap((name) => inFolder(join(home, name, "skills"), "computer")),
    ...projects.flatMap((project) => [".agents", ".claude"].flatMap((name) => inFolder(join(project.path, name, "skills"), "project", { project: project.id, projectName: project.name }))),
  ];
  const files = new Set(), ids = new Set();
  return all.filter((skill) => {
    if (files.has(skill.file) || ids.has(skill.id)) return false;
    files.add(skill.file); ids.add(skill.id);
    return true;
  });
}

export function parseLink(link) {
  // A link has a limit, and no spaces.
  const text = String(link).trim(), match = text.length <= LONGEST_LINK && !/\s/.test(text) && text.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/(?:tree|blob)\/([^/\s]+)(?:\/([^\s?#]+))?)?\/?(?:[?#]\S*)?$/i);
  if (!match) throw new Error("Use a GitHub link, like github.com/owner/repository");
  return { repo: `${match[1]}/${match[2]}`, ref: match[3] || "HEAD", path: (match[4] || "").replace(/\/?(SKILL\.md|flow\.json)$/i, "").replace(/\/$/, "") };
}

/** Stops as soon as it is too much, so a huge file never fits in memory first. */
async function textOf(response, most) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? [Buffer.from(await response.text())]) {
    if ((size += chunk.length) > most) throw new Error("This is too large to open here");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
async function get(url, fetcher, most = 8 * MAX) {
  let response;
  try {
    response = await fetcher(url, { headers: { "User-Agent": "toscanini-studio", Accept: "application/vnd.github+json, text/plain" }, signal: AbortSignal.timeout(15_000) });
  } catch { throw new Error("GitHub could not be reached. Check your connection and try again."); }
  if (response.status === 404) throw new Error("GitHub did not find it. Private repositories do not work here yet.");
  if (response.status === 403 || response.status === 429) throw new Error("GitHub is limiting requests right now. Try again in a few minutes.");
  if (!response.ok) throw new Error(`GitHub answered with an error (${response.status})`);
  return textOf(response, most);
}
/** A few at a time, so a big repository does not come into memory all at once. */
async function each(items, work, together = 6) {
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(together, items.length) }, async () => { while (next < items.length) { const at = next++; results[at] = await work(items[at]); } }));
  return results;
}
/** Files of one link, which together have a limit. */
const files = (fetcher) => {
  let size = 0;
  return async (...where) => { const text = await raw(...where, fetcher); if ((size += text.length) > ALL) throw new Error("This is too large to open here"); return text; };
};
const encodePath = (path) => path.split("/").map(encodeURIComponent).join("/");
const raw = (repo, ref, path, fetcher) => get(`https://raw.githubusercontent.com/${repo}/${encodeURIComponent(ref)}/${encodePath(path)}`, fetcher, MAX);

async function tree(link, fetcher) {
  const at = parseLink(link);
  const commit = JSON.parse(await get(`https://api.github.com/repos/${at.repo}/commits/${encodeURIComponent(at.ref)}`, fetcher));
  const listing = JSON.parse(await get(`https://api.github.com/repos/${at.repo}/git/trees/${commit.commit.tree.sha}?recursive=1`, fetcher));
  const inside = (path) => !at.path || path === at.path || path.startsWith(`${at.path}/`);
  return { ...at, sha: commit.sha, files: listing.tree.filter((entry) => entry.type === "blob" && inside(entry.path)).map((entry) => entry.path) };
}

const MOST = 60;
/** The first ones of a repository, and how many it has. */
export async function skillsOnGitHub(link, fetcher = fetch) {
  const { repo, sha, files: names } = await tree(link, fetcher);
  const every = names.filter((path) => /(^|\/)SKILL\.md$/.test(path)), found = every.slice(0, MOST);
  if (!found.length) throw new Error("No skill in there. A skill is a folder with a SKILL.md file.");
  const open = files(fetcher);
  const skills = await each(found, async (file) => {
    const path = file.replace(/\/?SKILL\.md$/, "");
    const { name, description } = frontMatter(await open(repo, sha, file));
    return { id: `github:${repo}/${path}@${sha.slice(0, 12)}`, title: titled(name || path.split("/").at(-1) || repo.split("/")[1]), about: description, source: "github", repo, path, sha };
  });
  return { skills, total: every.length };
}

export async function skillText(skill, local, fetcher = fetch) {
  const here = local.find((item) => item.id === skill.id);
  if (here) return frontMatter(readFileSync(here.file, "utf8")).body.trim();
  if (!["github", "catalog"].includes(skill.source) || !skill.repo) throw new Error("This skill is not on this computer anymore");
  const { repo } = parseLink(`github.com/${skill.repo}`);
  const path = skill.path ? `${skill.path}/SKILL.md` : "SKILL.md";
  if (path.split("/").includes("..")) throw new Error("Unknown skill");
  return frontMatter(await raw(repo, skill.sha || "HEAD", path, fetcher)).body.trim();
}

export async function flowOnGitHub(link, fetcher = fetch) {
  const { repo, path, sha, files: names } = await tree(link, fetcher), open = files(fetcher);
  const at = (name) => (path ? `${path}/${name}` : name);
  if (!names.includes(at("flow.json"))) throw new Error("No flow in there. A shared flow has a flow.json file.");
  const flow = JSON.parse(await open(repo, sha, at("flow.json")));
  if ([...(flow.steps ?? []).flatMap((step) => step.agents ?? []), ...(flow.bench ?? [])].length > 200) throw new Error("This flow has too many agents");
  const fill = async (agent) => {
    const file = at(`agents/${agent.id}.md`);
    return { ...agent, instructions: names.includes(file) ? (await open(repo, sha, file)).trim() : agent.instructions ?? "" };
  };
  const agents = new Map(), bench = flow.bench ?? [], groups = [...(flow.steps ?? []).map((step) => step.agents ?? []), bench];
  await each(groups.flat(), async (agent) => { agents.set(agent, await fill(agent)); });
  const full = (group) => (group ?? []).map((agent) => agents.get(agent));
  return {
    flow: { ...flow, steps: (flow.steps ?? []).map((step) => ({ ...step, agents: full(step.agents) })), bench: full(bench), origin: `github.com/${repo}${path ? `/${path}` : ""}@${sha.slice(0, 12)}` },
    scripts: names.filter((file) => /\.(sh|bash|zsh|py|js|mjs|cjs|ts|rb|php|pl|ps1|bat|cmd|exe)$/i.test(file)),
  };
}
