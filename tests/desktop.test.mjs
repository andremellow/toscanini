import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createWatch, noticeFor } from "../desktop/waiting.mjs";
import { readTask } from "../scripts/flow/task.mjs";

const folder = (t, id) => {
  const path = mkdtempSync(join(tmpdir(), "toscanini-desktop-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return { id, name: `The ${id}`, path };
};
const put = (project, id, values) => {
  const dir = join(project.path, ".toscanini/runtime/tasks", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "task.json"), JSON.stringify({ id, title: `Task ${id}`, status: "open", answers: [], history: [], at: 0, flow: { steps: [{ id: "plan", name: "Plan", agents: [] }] }, ...values }));
};
const waiting = { status: "waiting", question: { step: "plan" } };
const watching = () => createWatch(readTask, (line) => assert.fail(line));
const titles = ({ fresh }) => fresh.map(({ task }) => task);

test("a task that starts to wait is new only once", (t) => {
  const project = folder(t, "shop"), look = watching();
  put(project, "a", {});
  assert.deepEqual(look([project]), { count: 0, fresh: [] });
  put(project, "a", waiting);
  assert.deepEqual(look([project]), { count: 1, fresh: [{ project: "The shop", task: "Task a" }] });
  assert.deepEqual(look([project]), { count: 1, fresh: [] });
});

test("a question in the middle of a step counts, and an answered one leaves the number", (t) => {
  const project = folder(t, "shop"), look = watching();
  put(project, "a", { asking: "Blue?" });
  assert.equal(look([project]).count, 1);
  put(project, "a", { asking: "Red?" });
  assert.deepEqual(titles(look([project])), ["Task a"]);
  put(project, "a", { asking: null });
  assert.deepEqual(look([project]), { count: 0, fresh: [] });
  put(project, "a", { asking: "Red?" });
  assert.deepEqual(titles(look([project])), ["Task a"]);
});

test("the same step that waits again after an answer is new, also when nobody looked in between", (t) => {
  const project = folder(t, "shop"), look = watching();
  put(project, "a", waiting);
  look([project]);
  put(project, "a", { ...waiting, answers: [{}] });
  assert.equal(look([project]).fresh.length, 1);
  put(project, "a", { ...waiting, answers: [{}], history: [{}] });
  assert.equal(look([project]).fresh.length, 1);
  put(project, "a", { status: "finished", asking: "Blue?" });
  assert.equal(look([project]).count, 0);
});

test("two tasks at the same step of a project are two questions", (t) => {
  const project = folder(t, "shop"), look = watching();
  put(project, "a", waiting);
  look([project]);
  put(project, "b", waiting);
  assert.deepEqual(look([project]), { count: 2, fresh: [{ project: "The shop", task: "Task b" }] });
});

test("a task that cannot be used hides no other, is logged once, and does not repeat its notice when it is back", (t) => {
  const shop = folder(t, "shop"), good = folder(t, "good"), lines = [], look = createWatch(readTask, (line) => lines.push(line));
  put(shop, "a", waiting); put(shop, "b", waiting); put(good, "c", waiting);
  assert.deepEqual(titles(look([shop, good])).sort(), ["Task a", "Task b", "Task c"]);
  put(shop, "a", { ...waiting, id: "other" });
  put(shop, "d", waiting);
  assert.deepEqual(look([shop, good]), { count: 3, fresh: [{ project: "The shop", task: "Task d" }] });
  look([shop, good]);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /The shop.*tasks\/a\/task\.json cannot be used/);
  put(shop, "a", waiting);
  assert.deepEqual(look([shop, good]), { count: 4, fresh: [] });
  writeFileSync(join(shop.path, ".toscanini/runtime/tasks/a/task.json"), "{");
  look([shop, good]); look([shop, good]);
  assert.equal(lines.length, 2, "another reason is logged too");
});

test("a project whose folder is gone hides no other, nor repeats its notice when it is back", (t) => {
  const gone = folder(t, "gone"), good = folder(t, "good"), look = watching();
  put(gone, "a", waiting); put(good, "b", waiting);
  assert.equal(look([gone, good]).count, 2);
  rmSync(gone.path, { recursive: true });
  assert.deepEqual(look([gone, good]), { count: 1, fresh: [] });
  put(gone, "a", waiting);
  assert.deepEqual(look([gone, good]), { count: 2, fresh: [] });
});

test("a project without a folder on this computer is not looked for in the current one", (t) => {
  const here = folder(t, "here"), before = process.cwd(), asked = [];
  put(here, "a", waiting);
  t.after(() => process.chdir(before));
  process.chdir(here.path);
  const look = createWatch((root, id) => { asked.push(root); return readTask(root, id); }, () => {});
  assert.equal(look([{ id: "elsewhere", name: "Elsewhere", path: "" }, here]).count, 1);
  assert.deepEqual(asked, [here.path]);
});

test("one new task is named, and several are one notice with their number", () => {
  const one = { project: "Shop", task: "Fix the cart" };
  assert.equal(noticeFor([]), null);
  assert.deepEqual(noticeFor([one]), { title: "Shop", body: "Fix the cart is waiting for you" });
  assert.deepEqual(noticeFor([one, one, one]), { title: "Toscanini Studio", body: "3 tasks are waiting for you" });
});

test("the Mac app is not part of what is installed on a computer", () => {
  const out = execFileSync("npm", ["pack", "--dry-run", "--json"], { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  assert.match(out, /scripts\/studio\.mjs/);
  assert.doesNotMatch(out, /"desktop\//);
});
