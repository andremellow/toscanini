// Copies the skills a flow uses into the project, so every developer and every coding agent reads the same version.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { eachOnce, skillKey, skillsFor, skillsOf } from "../studio/changes.mjs";
import { localSkills, parseLink } from "../studio/skills.mjs";
import { slugify } from "../studio/flow.mjs";
import { digest, packageRoot } from "./common.mjs";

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

// GitHub allows few requests an hour to its API, so skills of one repository share one look at it, or its one failure. `trees` keeps them.
async function gitHubFiles(skill, fetcher, trees) {
  const { repo } = parseLink(`github.com/${skill.repo}`);
  const api = async (path) => JSON.parse(await get(`https://api.github.com/repos/${repo}/${path}`, fetcher));
  const look = async (sha) => ({ sha, tree: (await api(`git/trees/${sha}?recursive=1`)).tree });
  const inside = skill.path ? `${skill.path}/` : "";
  const at = `${repo}@${skill.sha ?? ""}`;
  if (!trees.has(at)) trees.set(at, skill.sha ? look(skill.sha) : api("commits/HEAD").then((latest) => look(latest.sha)));
  const { sha, tree } = await trees.get(at);
  const entries = tree.filter((entry) => entry.type === "blob" && entry.mode !== "120000" && entry.path.startsWith(inside) && !entry.path.split("/").includes(".."));
  if (!entries.some((entry) => entry.path === `${inside}SKILL.md`)) throw new Error("GitHub no longer has it");
  // A skill at the top of a repository would bring the whole repository along, so only its text comes.
  const wanted = inside ? entries : entries.filter((entry) => entry.path === "SKILL.md" || /^(references|scripts|assets)\//.test(entry.path));
  if (wanted.length > LIMIT.files || wanted.reduce((sum, entry) => sum + (entry.size ?? 0), 0) > LIMIT.bytes) throw new Error("it is too large to copy into the project");
  const files = {};
  const bring = async (entry) => [entry.path.slice(inside.length), await get(`https://raw.githubusercontent.com/${repo}/${sha}/${entry.path.split("/").map(encodeURIComponent).join("/")}`, fetcher)];
  for (let from = 0; from < wanted.length; from += 8) Object.assign(files, Object.fromEntries(await Promise.all(wanted.slice(from, from + 8).map(bring))));
  return { files, sha };
}

/** Every skill once. With technologies, only what counts where they are, so a project gets no copy that nobody there reads.
    An empty list means they are not known, and that leaves no agent out. */
export const skillRefs = (flow, technologies) => {
  const here = ({ when }) => !technologies?.length || !when.technologies || when.technologies.some((id) => technologies.includes(id));
  return eachOnce(flow.steps.flatMap((step) => step.agents).filter(here).flatMap((agent) => (technologies ? skillsFor(agent, technologies) : skillsOf(agent).map(({ skill }) => skill))));
};

/** The name a skill has in every version. Some ids, and some keys of lock.json, end with the version. */
export const skillName = (key) => key.replace(/#\d+$/, "").replace(/@[0-9a-f]{12,40}$/, "");

const FOLDER = /^(\.toscanini\/(?:flows\/)?skills\/[\w-][\w.-]*)(?:\/(?!(?:.*\/)?\.\.\/)(.+))?$/;
/** What Toscanini wrote in each skill folder: what is still like that, what a person changed and what is not there anymore. */
function foldersOf(root, written) {
  const folders = {};
  for (const [path, hash] of Object.entries(written)) {
    const [, dir, file] = path.match(FOLDER) ?? [];
    if (!file) continue;
    const { own, edited, gone } = folders[dir] ??= { own: {}, edited: [], gone: [] }, content = existsSync(join(root, path)) && readFileSync(join(root, path));
    if (!content) gone.push(path); else if (digest(content) === hash) own[file] = content; else edited.push(path);
  }
  return folders;
}

/** Where each skill goes, and its files. One that cannot be copied is a problem to show, never a reason to stop.
    `written` has the hash of each file Toscanini wrote. A folder where a person changed one of them is frozen: nothing in it
    changes, and its entry in lock.json stays, until the change is taken back or `force` brings the origin again.
    `skills` is by version, for the agents, and `saved` is for lock.json, where a skill with only one version is under its plain
    id. `kept` has the files of frozen folders that are changed or missing: their hash stays the old one.
    `reading` has the folders that agents outside the flow still read, until their task ends. `folder` is where the copies go, and `trees` keeps
    what GitHub answered, for who copies more than once. */
export async function collectSkills(flow, { root, technologies, projects = [], previous = {}, written = {}, reading = [], force = false, fetcher = fetch, home, folder = ".toscanini/skills", trees = new Map() } = {}) {
  const local = localSkills(join(packageRoot, "skills"), projects, home), refs = skillRefs(flow, technologies), folders = foldersOf(root, written);
  const skills = {}, saved = {}, files = {}, problems = [], kept = [];
  const version = ({ sha }) => sha ?? "latest", alone = (ref) => refs.every((other) => other === ref || skillName(other.id) !== skillName(ref.id));
  const copies = Object.entries(previous).filter(([, entry]) => entry?.dir && FOLDER.exec(entry.dir)?.[1] === entry.dir).map(([key, entry]) => ({ key, entry, own: {}, edited: [], gone: [], ...folders[entry.dir], text: existsSync(join(root, entry.dir, "SKILL.md")) }));
  const of = (ref, frozen) => copies.filter((copy) => skillName(copy.key) === skillName(ref.id) && Boolean(copy.edited.length) === frozen);
  const has = (ref, { key, entry }) => key.replace(/#\d+$/, "") === skillKey(ref) || Boolean(ref.sha && entry.sha === ref.sha);

  // Who reads a frozen folder: the one it served last, then the one that follows its version, then one without a folder yet.
  const readers = new Map();
  for (const fits of [
    (ref, { entry }) => version(ref) === (entry.serves ?? version(entry)),
    (ref, { entry }) => version(ref) === version(entry),
    (ref) => !of(ref, false).some((copy) => has(ref, copy)),
  ]) for (const ref of refs) {
    const free = readers.has(ref) ? null : of(ref, true).find((copy) => (copy.text || force) && ![...readers.values()].includes(copy) && fits(ref, copy));
    if (free) readers.set(ref, free);
  }
  // With `force` only the ones with a reader are held, for when the origin cannot be reached.
  const held = new Map((force ? [...readers.values()] : copies.filter(({ edited }) => edited.length)).map((copy) => [copy.key, copy]));
  const taken = new Set(force ? [...held.values()].map(({ entry }) => entry.dir) : Object.keys(folders).filter((dir) => folders[dir].edited.length));
  const add = (dir, found) => { for (const [file, content] of Object.entries(found)) files[`${dir}/${file}`] = content; };
  const stay = (dir) => { add(dir, folders[dir].own); kept.push(...folders[dir].edited, ...folders[dir].gone); };
  const serve = (ref, { key, entry: { serves, ...entry } }) => { skills[skillKey(ref)] = entry; saved[key] = { ...entry, ...(version(ref) === version(entry) ? {} : { serves: version(ref) }) }; };
  if (!force) for (const dir of taken) stay(dir);
  const read = copies.filter(({ entry }) => reading.includes(entry.dir) && folders[entry.dir]), another = (ref, dir) => read.some(({ key, entry }) => entry.dir === dir && skillName(key) !== skillName(ref.id));

  for (const ref of refs) {
    const frozen = readers.get(ref), base = slugify(ref.path?.split("/").at(-1) || ref.id.split(/[:/]/).at(-1).split("@")[0], "skill");
    if (frozen && !force) { serve(ref, frozen); continue; }
    let dir = frozen?.entry.dir;
    for (let n = 1; !dir || (!frozen && (taken.has(dir) || another(ref, dir))); n += 1) dir = `${folder}/${base}${n > 1 ? `-${n}` : ""}`;
    taken.add(dir);
    const put = (found, { serves, ...info }) => {
      if (frozen) held.delete(frozen.key);
      let key = alone(ref) && !held.has(ref.id) ? ref.id : skillKey(ref);
      for (let n = 2; held.has(key); n += 1) key = `${skillKey(ref)}#${n}`;
      add(dir, found);
      skills[skillKey(ref)] = saved[key] = { ...info, dir, ...(ref.sha && info.sha && info.sha !== ref.sha ? { serves: ref.sha } : {}) };
    };
    // Its own copy first, and the one with its exact key before that. An only version can also stay at the one before it.
    const near = (copy) => (copy.key === skillKey(ref)) + has(ref, copy);
    const [before] = of(ref, false).filter((copy) => copy.own["SKILL.md"] && (alone(ref) || has(ref, copy))).sort((a, b) => near(b) - near(a));
    try {
      if (["github", "catalog"].includes(ref.source)) {
        if (before?.entry.sha && has(ref, before) && [undefined, before.entry.sha].includes(ref.sha) && !before.gone.length) { put(before.own, before.entry); continue; }
        const from = `${ref.repo}/${ref.path ?? ""}@${ref.sha ?? ""}`;
        if (!trees.has(from)) trees.set(from, gitHubFiles(ref, fetcher, trees));
        const found = await trees.get(from);
        put(found.files, { title: ref.title, dir, repo: ref.repo, sha: found.sha });
      } else {
        const here = local.find((item) => item.id === ref.id);
        if (!here) throw new Error("it is not on this computer");
        // SKILL.md can be a link of its own. Only its text comes then, never what is beside it there.
        put({ ...folderFiles(here.folder), "SKILL.md": readFileSync(here.file) }, { title: ref.title, dir });
      }
    } catch (error) {
      if (frozen) { stay(dir); if (frozen.text) serve(ref, frozen); }
      // With files missing it is not that version anymore, so the next update asks for it again.
      else if (before) put(before.own, { ...before.entry, ...(before.gone.length ? { sha: undefined } : {}) });
      if (skills[skillKey(ref)]) problems.push(`The skill "${ref.title}" stays at the version already in the project: ${error.message}.`);
      else problems.push(`The skill "${ref.title}" was not copied: ${error.message}. Its agent works without it for now. To try again, run 'toscanini update'.`);
    }
  }
  for (const [key, { entry }] of held) saved[key] ??= entry;
  for (const { key, entry } of read) {
    if (Object.values(saved).some(({ dir }) => dir === entry.dir)) continue;
    stay(entry.dir);
    let free = key;
    for (let n = 2; saved[free]; n += 1) free = `${key.replace(/#\d+$/, "")}#${n}`;
    saved[free] = entry;
  }
  return { skills, saved, files, kept, problems };
}
