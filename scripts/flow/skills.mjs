// Copies the skills a flow uses into the project, so every developer and every coding agent reads the same version.

import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { localSkills, parseLink } from "../studio/skills.mjs";
import { slugify } from "../studio/flow.mjs";
import { packageRoot } from "./common.mjs";

const LIMIT = { files: 200, bytes: 5 * 1024 * 1024 };

function folderFiles(folder) {
  const found = {};
  let bytes = 0;
  const look = (at) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      if ([".git", "node_modules", ".DS_Store", "__pycache__"].includes(entry.name) || entry.isSymbolicLink()) continue;
      const path = join(at, entry.name);
      if (entry.isDirectory()) { look(path); continue; }
      if (!entry.isFile()) continue;
      bytes += statSync(path).size;
      if (Object.keys(found).length >= LIMIT.files || bytes > LIMIT.bytes) throw new Error("it is too large to copy into the project");
      found[relative(folder, path).split(sep).join("/")] = readFileSync(path);
    }
  };
  look(folder);
  return found;
}

async function get(url, fetcher) {
  let response;
  try { response = await fetcher(url, { headers: { "User-Agent": "toscanini" }, signal: AbortSignal.timeout(20_000) }); } catch { throw new Error("GitHub could not be reached"); }
  if (!response.ok) throw new Error(response.status === 403 || response.status === 429 ? "GitHub is limiting requests, try again later" : `GitHub answered ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function gitHubFiles(skill, fetcher) {
  const { repo } = parseLink(`github.com/${skill.repo}`);
  const api = async (path) => JSON.parse(await get(`https://api.github.com/repos/${repo}/${path}`, fetcher));
  const sha = skill.sha || (await api("commits/HEAD")).sha;
  const inside = skill.path ? `${skill.path}/` : "";
  const entries = (await api(`git/trees/${sha}?recursive=1`)).tree.filter((entry) => entry.type === "blob" && entry.mode !== "120000" && entry.path.startsWith(inside) && !entry.path.split("/").includes(".."));
  if (!entries.some((entry) => entry.path === `${inside}SKILL.md`)) throw new Error("GitHub no longer has it");
  // A skill at the top of a repository would bring the whole repository along, so only its text comes.
  const wanted = inside ? entries : entries.filter((entry) => entry.path === "SKILL.md" || /^(references|scripts|assets)\//.test(entry.path));
  if (wanted.length > LIMIT.files || wanted.reduce((sum, entry) => sum + (entry.size ?? 0), 0) > LIMIT.bytes) throw new Error("it is too large to copy into the project");
  const files = {};
  for (const entry of wanted) files[entry.path.slice(inside.length)] = await get(`https://raw.githubusercontent.com/${repo}/${sha}/${entry.path.split("/").map(encodeURIComponent).join("/")}`, fetcher);
  return { files, sha };
}

export const skillRefs = (flow) => {
  const all = flow.steps.flatMap((step) => step.agents).flatMap((agent) => [agent.skill, ...Object.values(agent.skills)]).filter(Boolean);
  return all.filter((skill, at) => all.findIndex((other) => other.id === skill.id) === at);
};

/** Where each skill goes, and its files. One that cannot be copied is a problem to show, never a reason to stop. */
export async function collectSkills(flow, { root, projects = [], previous = {}, fetcher = fetch, home } = {}) {
  const local = localSkills(join(packageRoot, "skills"), projects, home);
  const skills = {}, files = {}, problems = [], taken = new Set();
  for (const ref of skillRefs(flow)) {
    const base = slugify(ref.path?.split("/").at(-1) || ref.id.split(/[:/]/).at(-1).split("@")[0], "skill");
    let name = base;
    for (let n = 2; taken.has(name); n += 1) name = `${base}-${n}`;
    taken.add(name);
    const dir = `.toscanini/skills/${name}`, before = previous[ref.id];
    const reuse = () => {
      if (!before || !existsSync(join(root, before.dir, "SKILL.md"))) return false;
      for (const [path, content] of Object.entries(folderFiles(join(root, before.dir)))) files[`${dir}/${path}`] = content;
      skills[ref.id] = { ...before, dir };
      return true;
    };
    try {
      if (["github", "catalog"].includes(ref.source)) {
        if (before && (!ref.sha || ref.sha === before.sha) && reuse()) continue;
        const found = await gitHubFiles(ref, fetcher);
        for (const [path, content] of Object.entries(found.files)) files[`${dir}/${path}`] = content;
        skills[ref.id] = { title: ref.title, dir, repo: ref.repo, sha: found.sha };
      } else {
        const here = local.find((item) => item.id === ref.id);
        if (!here) throw new Error("it is not on this computer");
        for (const [path, content] of Object.entries(folderFiles(dirname(realpathSync(here.file))))) files[`${dir}/${path}`] = content;
        skills[ref.id] = { title: ref.title, dir };
      }
    } catch (error) {
      if (!reuse()) problems.push(`The skill "${ref.title}" was not copied: ${error.message}. Its agent works without it for now.`);
      else problems.push(`The skill "${ref.title}" stays at the version already in the project: ${error.message}.`);
    }
  }
  return { skills, files, problems };
}
