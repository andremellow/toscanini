// Runs the commands of one file, one after the other, and writes there how each one ended. It is started by checks.mjs and has
// no terminal: nobody can answer a question.

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { json, write } from "./common.mjs";

const [file] = process.argv.slice(2), KEEP = 12_000;
const run = JSON.parse(readFileSync(file, "utf8"));
/** Whoever waits sees that this one is alive. */
const save = () => write(file, json({ ...run, beat: Date.now() }));

function one({ command, cwd }) {
  return new Promise((done) => {
    const start = Date.now();
    let output = "", late = false, over = false;
    // Test tools that watch the files go on forever, unless they are told that nobody is there.
    const child = spawn(command, { cwd, shell: true, detached: process.platform !== "win32", windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: { CI: "true", ...process.env } });
    run.child = child.pid; save();
    const kill = () => { try { if (process.platform === "win32") child.kill(); else process.kill(-child.pid, "SIGKILL"); } catch { /* it is over */ } };
    const limit = setTimeout(() => { late = true; kill(); }, run.limit);
    const end = (code, more = "") => { if (over) return; over = true; clearTimeout(limit); kill(); done({ code: late ? null : code, late, seconds: Math.round((Date.now() - start) / 1000), output: (output + more).replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "").trim().slice(-KEEP) }); };
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (text) => { output = (output + text).slice(-KEEP * 4); });
    child.on("error", (error) => end(127, error.message));
    // Something it left running can hold its output open, so the end of the command counts, with a moment for the last lines.
    child.on("exit", (code) => { child.on("close", () => end(code ?? 1)); setTimeout(() => end(code ?? 1), 500); });
  });
}

run.pid = process.pid;
save();
const beat = setInterval(save, 4000);
for (const check of run.checks) { run.results.push(await one(check)); save(); }
clearInterval(beat);
