// Makes "Toscanini Studio.app", or with --run opens the same thing without making it.
// What goes in is the package that people install, in a clean folder, so nothing from this checkout gets in by accident.

import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url)), root = join(here, "..");
const NAME = "Toscanini Studio", TARGET = { platform: "darwin", arch: "arm64" };
const version = readFileSync(join(root, "VERSION"), "utf8").trim();
const run = (command, args, cwd) => execFileSync(command, args, { cwd, stdio: ["ignore", "ignore", "inherit"] });

function prepare(work, { platform, arch }) {
  const app = join(work, "app");
  mkdirSync(app);
  run("npm", ["pack", "--loglevel=error", "--pack-destination", work], root);
  const pack = readdirSync(work).find((name) => name.endsWith(".tgz"));
  writeFileSync(join(app, "package.json"), JSON.stringify({ name: "toscanini-studio", productName: NAME, version, private: true, type: "module", main: "main.mjs", dependencies: { "maestro-toscanini": `file:../${pack}` } }, null, 2));
  for (const file of ["main.mjs", "waiting.mjs"]) cpSync(join(here, file), join(app, file));
  run("npm", ["install", `--os=${platform}`, `--cpu=${arch}`, "--loglevel=error", "--no-package-lock", "--no-audit", "--no-fund"], app);
  return app;
}

async function start(work) {
  const { default: electron } = await import("electron");
  const app = prepare(work, process);
  process.on("SIGINT", () => {}); // Ctrl+C reaches the app too. This waits for it, to clean up after.
  await new Promise((done, fail) => spawn(electron, [app, ...process.argv.slice(3)], { stdio: "inherit" }).on("error", fail).on("close", done));
}

async function build(work) {
  const { packager } = await import("@electron/packager");
  const app = prepare(work, TARGET);
  // npm says nothing when it leaves this one out, and the app would not open.
  if (!existsSync(join(app, "node_modules/@libsql", `${TARGET.platform}-${TARGET.arch}`, "index.node"))) throw new Error("The database for Apple silicon was not installed");
  const { electron: electronVersion } = JSON.parse(readFileSync(join(here, "package.json"), "utf8")).devDependencies;
  const [made] = await packager({ ...TARGET, dir: app, out: join(work, "out"), name: NAME, appBundleId: "dev.toscanini.studio", appVersion: version, electronVersion, icon: join(here, "icon.icns"), asar: false, prune: false, quiet: true });
  const bundle = join(made, `${NAME}.app`);
  // The licenses of Electron and of what is in it come beside the app, and have to go where the app goes. Before signing, which seals what is inside.
  for (const [from, to] of [["LICENSE", "LICENSE.electron"], ["LICENSES.chromium.html", "LICENSES.chromium.html"]]) cpSync(join(made, from), join(bundle, "Contents/Resources", to));
  if (process.platform === "darwin") {
    run("codesign", ["--force", "--deep", "--sign", "-", bundle]);
    run("codesign", ["--verify", "--deep", "--strict", bundle]);
  } else console.log("Not signed: only a Mac can sign it, and Apple silicon does not open an app without a signature.");
  // The last app stays until the new one is complete.
  const out = join(here, "out"), next = join(here, "out.new");
  rmSync(next, { recursive: true, force: true });
  cpSync(bundle, join(next, `${NAME}.app`), { recursive: true, verbatimSymlinks: true });
  rmSync(out, { recursive: true, force: true });
  renameSync(next, out);
  console.log(join(out, `${NAME}.app`));
}

const work = mkdtempSync(join(tmpdir(), "toscanini-app-"));
try { await (process.argv[2] === "--run" ? start : build)(work); } finally { rmSync(work, { recursive: true, force: true }); }
