// Runs before `npm publish`. What goes to npm must be what is in Git, with the page built from it.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "..", "..");
const read = (path) => readFileSync(join(root, path), "utf8");

function changed() {
  const result = spawnSync("git", ["-C", root, "status", "--porcelain", "--untracked-files=all"], { encoding: "utf8" });
  if (result.error || result.status) throw new Error("Git could not say what changed here. Publish from a clone of the repository.");
  return result.stdout.trimEnd();
}

function checkRelease() {
  const lock = JSON.parse(read("package-lock.json"));
  const versions = [["package.json", JSON.parse(read("package.json")).version], ["package-lock.json", lock.version], ["package-lock.json (packages)", lock.packages[""].version], ["VERSION", read("VERSION").trim()], [".codex-plugin/plugin.json", JSON.parse(read(".codex-plugin/plugin.json")).version]];
  if (new Set(versions.map(([, version]) => version)).size > 1) throw new Error(`The versions disagree. Write the same one in every file:\n${versions.map((pair) => pair.join(" ")).join("\n")}`);
  const before = changed();
  if (before) throw new Error(`There are files that are not committed. Commit them or take them away:\n${before}`);
  // `npm publish --dry-run` hands this on, and then the build would install nothing.
  const { npm_config_dry_run: _, ...env } = process.env;
  const build = spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "studio:build"], { cwd: root, env, stdio: "inherit" });
  if (build.error || build.status) throw new Error("Studio's page could not be built. Fix what npm says above.");
  const after = changed();
  if (after) throw new Error(`studio/dist was not built from the current studio/src. It is now: commit these files and publish again:\n${after}`);
  console.log(`Toscanini ${versions[0][1]} is ready to publish.`);
}

try { checkRelease(); } catch (error) {
  console.error(`Not published. ${error.message}`);
  process.exitCode = 1;
}
