// Which tasks wait for the person, and which of them were not announced yet. It only reads.

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const needsPerson = (task) => task.status === "waiting" || (task.status === "open" && !!task.asking);
// The same step can ask more than once, and each time is another question.
const questionOf = (task) => JSON.stringify([task.asking, task.question?.step, task.answers?.length, task.history?.length]);

/** Each look says how many tasks wait now, and which are new since the last one. What cannot be used is told to `log`, once. */
export function createWatch(readTask, log) {
  const known = new Map(); // project → task → its question in the last look
  const told = new Set();
  return (projects) => {
    const fresh = [];
    let count = 0;
    for (const { id: project, name, path } of projects) {
      if (!path) continue; // a project from another computer has no folder here
      const folder = join(path, ".toscanini/runtime/tasks");
      let ids;
      try { ids = readdirSync(folder); } catch { continue; } // no task yet, or the project is gone
      const before = known.get(project), questions = new Map();
      for (const id of ids) {
        try {
          const task = readTask(path, id);
          if (!task && existsSync(join(folder, id, "task.json"))) throw new Error(`${join(folder, id, "task.json")} cannot be read`);
          if (!task || !needsPerson(task)) continue;
          questions.set(id, questionOf(task));
          count += 1;
          if (before?.get(id) !== questionOf(task)) fresh.push({ project: name, task: task.title });
        } catch (error) {
          // It says nothing about the other tasks. Its question is kept, so it is not new when the task is back.
          if (before?.has(id)) questions.set(id, before.get(id));
          const line = `${name}: ${error.message}`;
          if (!told.has(line)) log(line);
          told.add(line);
        }
      }
      known.set(project, questions);
    }
    return { count, fresh };
  };
}

export function noticeFor(fresh) {
  if (!fresh.length) return null;
  if (fresh.length > 1) return { title: "Toscanini Studio", body: `${fresh.length} tasks are waiting for you` };
  return { title: fresh[0].project, body: `${fresh[0].task} is waiting for you` };
}
