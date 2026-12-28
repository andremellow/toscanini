import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

const skip = process.platform === "win32";
const read = (...path) => readFileSync(join(...path), "utf8");

test("the package has what a computer needs, and nothing of the server", { skip }, () => {
  const out = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  const [{ files, size }] = JSON.parse(out.stdout), packed = new Set(files.map((file) => file.path));
  assert.ok(size < 1_000_000, `${size} bytes`);
  for (const path of ["scripts/web.mjs", "scripts/check-release.mjs", "scripts/studio/account.mjs", "scripts/studio/firestore.mjs", "scripts/studio/hub.mjs", "scripts/studio/site.mjs", "docs/web.md", "docs/releasing.md", "brand/toscanini-maestro.png", "firestore.rules"]) assert.ok(!packed.has(path), path);
  assert.deepEqual([...packed].filter((path) => /^(tests|dashboard|site|studio\/src|\.toscanini|\.claude)\/|__pycache__|\.pyc$/.test(path)), []);
  const kept = spawnSync("git", ["ls-files", "skills", "templates", "scripts/flow", "studio/dist", "studio/data"], { encoding: "utf8" }).stdout.trim().split("\n");
  assert.ok(kept.some((path) => /^studio\/dist\/assets\/listen-.*\.js$/.test(path)), "login's page needs it");
  for (const path of [...kept, "scripts/web.json", "scripts/workflow.py", "scripts/doctor", "scripts/inspect-project", "scripts/install-project", "scripts/update-project", "scripts/verify", "brand/toscanini-workflow.svg", ".codex-plugin/plugin.json", "VERSION"]) assert.ok(packed.has(path), path);
  for (const path of packed) if (path.startsWith("scripts/") && path.endsWith(".mjs")) {
    for (const [, to] of read(path).matchAll(/(?:from|import\(|import)\s*"(\.[^"]+)"/g)) assert.ok(packed.has(join(dirname(path), to)), `${path} needs ${to}`);
  }
  for (const [, file] of read("studio/dist/index.html").matchAll(/(?:src|href)="\.?\/?(assets\/[^"]+)"/g)) assert.ok(packed.has(`studio/dist/${file}`), file);
  for (const [, address] of read("README.md").matchAll(/<img[^>]* src="([^"]+)"/g)) assert.match(address, /^https:/, "npm's page does not have the pictures of the repository");
});

test("npm checks the release before publishing, and Python's leftovers stay out", () => {
  const { scripts, files } = JSON.parse(read("package.json"));
  assert.equal(scripts.prepublishOnly, "node scripts/check-release.mjs");
  assert.ok(files.includes("!**/__pycache__"));
});

test("a release is refused until the versions agree, everything is committed and the page is built", { skip }, () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "toscanini-release-"))), root = join(top, "repo"), bin = join(top, "bin");
  const git = (...args) => { const out = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: root, encoding: "utf8" }); assert.equal(out.status, 0, out.stderr); };
  const put = (path, text) => { mkdirSync(join(root, path, ".."), { recursive: true }); writeFileSync(join(root, path), text); };
  const check = () => spawnSync(process.execPath, ["scripts/check-release.mjs"], { cwd: root, encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, npm_config_dry_run: "true" } });
  const refused = (why) => { const out = check(); assert.equal(out.status, 1, out.stdout); assert.match(out.stderr, why); };
  const back = () => { git("reset", "-q", "--hard"); git("clean", "-qfd"); };
  mkdirSync(bin);
  // Stands for the real build: the page is made from its source, and nothing happens in a dry run.
  writeFileSync(join(bin, "npm"), '#!/bin/sh\n[ "$*" = "run studio:build" ] || exit 2\n[ ! -e ../broken ] || exit 1\n[ -n "$npm_config_dry_run" ] || cp studio/src/page studio/dist/page\n', { mode: 0o755 });
  const versions = { "package.json": '{ "version": "1.0.0" }', "package-lock.json": '{ "version": "1.0.0", "packages": { "": { "version": "1.0.0" } } }', VERSION: "1.0.0\n", ".codex-plugin/plugin.json": '{ "version": "1.0.0" }' };
  for (const [path, text] of Object.entries({ ...versions, "studio/src/page": "one", "studio/dist/page": "one" })) put(path, text);
  assert.ok(existsSync("scripts/check-release.mjs"));
  cpSync("scripts/check-release.mjs", join(root, "scripts/check-release.mjs"));
  git("init", "-q"); git("add", "."); git("commit", "-qm", "first");
  for (const _ of [1, 2]) { const out = check(); assert.equal(out.status, 0, out.stderr); }
  for (const [path, text] of Object.entries(versions)) { put(path, text.replace("1.0.0", "1.0.1")); refused(new RegExp(`versions.*${path.replaceAll(".", "\\.")} 1\\.0\\.1`, "s")); back(); }
  put("package-lock.json", versions["package-lock.json"].replace('"": { "version": "1.0.0"', '"": { "version": "1.0.1"')); refused(/versions.*\(packages\) 1\.0\.1/s); back();
  writeFileSync(join(top, "broken"), ""); refused(/could not be built/); rmSync(join(top, "broken"));
  put("studio/src/page", "two"); refused(/not committed.*studio\/src\/page/s);
  git("commit", "-qam", "page"); refused(/studio\/dist.*studio\/dist\/page/s); back();
  put("new.txt", ""); refused(/not committed.*new\.txt/s); back();
  rmSync(join(root, ".git"), { recursive: true }); refused(/Git could not say/);
});
