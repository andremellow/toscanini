// Read-only looks at the folders on this computer: browsing, guessing technologies, and what Toscanini is doing there.

import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

const SKIP = new Set(["node_modules", "vendor", "build", "dist", "Pods", "target", "coverage", "tests", "test", "docs", "public", "storage"]);
const read = (path) => { try { return readFileSync(path, "utf8"); } catch { return ""; } };
const object = (path) => { try { return JSON.parse(read(path)) ?? {}; } catch { return {}; } };

function folders(path) {
  try {
    return readdirSync(path, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith(".")).map((entry) => entry.name).sort((a, b) => a.localeCompare(b));
  } catch { return []; }
}

export function resolveFolder(path) {
  const full = resolve(String(path || "~").trim().replace(/^~(?=$|[\\/])/, homedir()));
  if (!existsSync(full) || !statSync(full).isDirectory()) throw new Error("There is no folder with this name on this computer");
  return realpathSync(full);
}


export function technologiesIn(path) {
  const has = (name) => existsSync(join(path, name));
  const names = (() => { try { return readdirSync(path); } catch { return []; } })();
  if (has("pubspec.yaml")) return ["flutter"];
  const found = [];
  if (has("composer.json")) {
    const composer = object(join(path, "composer.json"));
    const needs = Object.keys(composer.require ?? {}), develops = Object.keys(composer["require-dev"] ?? {});
    // A package made for Laravel asks for parts of it, or tests with Testbench, and not for the whole framework.
    const laravel = [...needs, ...develops].includes("laravel/framework") || needs.some((name) => name.startsWith("illuminate/")) || develops.includes("orchestra/testbench");
    found.push(laravel ? "laravel" : "php");
  }
  if (has("package.json")) {
    const manifest = object(join(path, "package.json"));
    const packages = { ...manifest.dependencies, ...manifest.devDependencies };
    if (packages["react-native"]) return [...found, "react-native"];
    if (packages.next) found.push("nextjs");
    else if (packages.react) found.push("react");
    if (packages.vue) found.push("vue");
    if (packages.svelte) found.push("svelte");
    if (packages["@angular/core"]) found.push("angular");
    if (!found.length) found.push("node");
  }
  if (has("Package.swift") || names.some((name) => /\.(xcodeproj|xcworkspace)$/.test(name))) found.push("swift");
  const gradle = ["build.gradle.kts", "build.gradle", "app/build.gradle.kts", "app/build.gradle"].map((name) => read(join(path, name))).join("\n");
  if (/kotlin/i.test(gradle)) found.push("kotlin");
  else if (gradle.trim() || has("pom.xml")) found.push("java");
  if (has("manage.py")) found.push("django");
  else if (has("pyproject.toml") || has("requirements.txt")) found.push("python");
  if (has("Gemfile")) found.push(/['"]rails['"]/.test(read(join(path, "Gemfile"))) ? "rails" : "ruby");
  if (has("go.mod")) found.push("go");
  if (has("Cargo.toml")) found.push("rust");
  if (names.some((name) => /\.(slnx?|csproj)$/.test(name))) found.push("dotnet");
  if (has("mix.exs")) found.push("elixir");
  return found;
}

// A folder that follows a flow has flow.json. The ones from before that have manifest.json.
const hasToscanini = (path) => ["flow.json", "manifest.json"].some((name) => existsSync(join(path, ".toscanini", name)));

const SAMPLES = /^(examples?|samples?|demos?|fixtures|templates?|playgrounds?)$/i;
const OWN_BUILD = ["pom.xml", "settings.gradle", "settings.gradle.kts"];
export function inspectFolder(path) {
  const full = resolveFolder(path);
  const areas = technologiesIn(full).map((technology) => ({ dir: "/", technology }));
  const whole = (found) => found.some((technology) => ["flutter", "react-native"].includes(technology));
  const top = areas.map((area) => area.technology);
  // One level at a time, so that the many parts of one folder do not hide the next folder.
  const todo = whole(top) ? [] : [{ relative: "", level: 1, around: [], kotlin: top.includes("kotlin") }];
  for (const { relative, level, around, kotlin } of todo) {
    if (areas.length >= 20) break;
    for (const name of folders(join(full, relative))) {
      // An Xcode project looks like a folder, and has one more inside.
      if (SKIP.has(name) || /\.(xcodeproj|xcworkspace)$/.test(name) || areas.length >= 20) continue;
      const dir = relative ? `${relative}/${name}` : name;
      // A part of a Kotlin project may not say its language. One with a build of its own is another project.
      const part = kotlin && !OWN_BUILD.some((file) => existsSync(join(full, dir, file)));
      const found = technologiesIn(join(full, dir)).map((technology) => (part && technology === "java" ? "kotlin" : technology));
      // The parts of an app, such as app/ in an Android folder, are not folders of their own.
      // Three folders down, one that only repeats the top folder adds nothing.
      const above = level === 3 && !around.length ? top : around;
      const here = found.join() === above.join() ? [] : found;
      areas.push(...here.map((technology) => ({ dir: `${dir}/`, technology })));
      // The third level is only for folders that group others, such as sdk/laravel: inside packages/a there are its parts and samples.
      const deeper = level === 1 ? !whole(found) : level === 2 && !found.length && !dir.split("/").some((part) => SAMPLES.test(part));
      if (deeper) todo.push({ relative: dir, level: level + 1, around: found.length ? found : around, kotlin: found.length ? found.includes("kotlin") : kotlin });
    }
  }
  return { path: full, name: basename(full), areas, toscanini: hasToscanini(full) };
}

const WORKPLACES = ["Code", "code", "Projects", "projects", "Developer", "dev", "src", "Sites", "Herd", "repos", "workspace"];
// A second working copy of a repository has a file there, not a folder. The project is the repository itself.
const isWorktree = (path) => statSync(join(path, ".git"), { throwIfNoEntry: false })?.isFile() === true;
/** Folders where Toscanini is installed, beside the ones already known and in the usual places for code. */
export function installedIn(known, home = homedir()) {
  // The native call gives one name to a folder that a Mac answers to as both "Code" and "code".
  const places = new Set([...WORKPLACES.map((name) => join(home, name)), ...known.map((path) => dirname(path))].flatMap((path) => { try { return [realpathSync.native(path)]; } catch { return []; } }));
  const found = new Set();
  const look = (path, depth) => {
    for (const name of folders(path)) {
      if (SKIP.has(name)) continue;
      const full = join(path, name);
      if (isWorktree(full)) continue;
      if (hasToscanini(full)) found.add(full);
      else if (depth > 1 && !existsSync(join(full, ".git"))) look(full, depth - 1);
    }
  };
  for (const place of places) if (place !== realpathSync.native(home)) look(place, 2);
  return [...found].filter((path) => !known.includes(path)).sort().map((path) => ({ path, name: basename(path) }));
}

// Only the end of the log: it grows with every task.
function tail(path, bytes = 64 * 1024) {
  let file;
  try {
    file = openSync(path, "r");
    const { size } = fstatSync(file);
    const length = Math.min(size, bytes);
    const buffer = Buffer.alloc(length);
    readSync(file, buffer, 0, length, size - length);
    const lines = buffer.toString("utf8").split("\n").filter(Boolean);
    return size > length ? lines.slice(1) : lines;
  } catch { return []; } finally { if (file !== undefined) closeSync(file); }
}

export function activity(path) {
  if (!existsSync(path)) return { missing: true, installed: false, last: null };
  const events = tail(join(path, ".toscanini", "runtime", "events.jsonl")).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
  const event = events.at(-1);
  return {
    missing: false,
    installed: existsSync(join(path, ".toscanini")),
    last: event ? { role: String(event.role ?? "agent"), state: String(event.state ?? ""), summary: String(event.summary ?? "").slice(0, 300), at: String(event.timestamp ?? "") } : null,
  };
}
