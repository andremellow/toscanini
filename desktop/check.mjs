// Tries a made app before anyone gets it: node check.mjs "<path>/Toscanini Studio.app". It opens, says its version, and is closed again.

import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const TIME_TO_OPEN = 60_000, TIME_TO_CLOSE = 10_000;
const version = readFileSync(new URL("../VERSION", import.meta.url), "utf8").trim();

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return port;
}

/** Waits for the app to say its version. */
async function answers(port, stopped) {
  const until = performance.now() + TIME_TO_OPEN;
  while (performance.now() < until) {
    if (stopped()) throw new Error(`The app stopped by itself (${stopped()})`);
    const state = await fetch(`http://127.0.0.1:${port}/api/state`, { signal: AbortSignal.timeout(5000) }).then((answer) => answer.json()).catch(() => null);
    if (state?.version === version) return;
    if (state) throw new Error(`The app says it is version ${state.version}, and this is ${version}`);
    await sleep(500);
  }
  throw new Error(`The app did not answer in ${TIME_TO_OPEN / 1000} seconds`);
}

async function check(bundle) {
  execFileSync("codesign", ["--verify", "--deep", "--strict", bundle], { stdio: "inherit" });
  for (const file of ["LICENSE.electron", "LICENSES.chromium.html"]) if (!existsSync(join(bundle, "Contents/Resources", file))) throw new Error(`${file} is not in the app`);
  const home = mkdtempSync(join(tmpdir(), "toscanini-check-")), port = await freePort();
  let end;
  const app = spawn(join(bundle, "Contents/MacOS/Toscanini Studio"), { env: { ...process.env, TOSCANINI_HOME: home, TOSCANINI_APP_PORT: String(port) }, stdio: "inherit" });
  const closed = new Promise((done) => { app.on("error", (error) => done(end = error.message)); app.on("close", (code, signal) => done(end = signal ?? `code ${code}`)); });
  try { await answers(port, () => end); } finally {
    app.kill();
    const force = setTimeout(() => app.kill("SIGKILL"), TIME_TO_CLOSE);
    await closed;
    clearTimeout(force);
    rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  }
}

try {
  await check(resolve(process.argv[2] ?? ""));
  console.log(`The app opens, and is version ${version}.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
