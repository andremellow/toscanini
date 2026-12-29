// What the coding agent says about a project, folder by folder: the technologies in it and the command that runs its tests.
// Toscanini does not guess a command from the files, so any language works the same way. It asks, keeps the answer, and runs that.

import { statSync } from "node:fs";
import { cleanCommand, isId } from "../studio/flow.mjs";
import { withoutSecrets } from "../studio/runs.mjs";
import { inside, isHere } from "./common.mjs";
import { folder } from "./join.mjs";

const SPLIT = /\s*\|\s*/, NOTHING = /^(-|none)?$/i;
const place = (dir) => folder(String(dir));
export const shownDir = (dir) => place(dir) || "/";
/** The folders with a command, or with the answer that they have no tests, that a path is in. The closest one counts. */
const closest = (tests, path) => tests.filter(({ dir }) => path.startsWith(place(dir))).sort((a, b) => place(b.dir).length - place(a.dir).length)[0];

/** What to run for some files or folders, by what the agent said: the commands, the folders without tests, and what nobody spoke of. */
export function testsFor(tests, paths) {
  const found = new Set(), unknown = [];
  for (const named of paths) {
    const path = place(named), own = closest(tests, path), inner = tests.filter(({ dir }) => dir !== own?.dir && place(dir).startsWith(path));
    for (const one of [...(own ? [own] : []), ...inner]) found.add(one);
    if (!own && !inner.length) unknown.push(named);
  }
  return { tests: [...found], unknown };
}

/** One answer for each folder: "<folder> | <technologies> | <test command>". Only the first two bars count: a command can have more. */
export function parseAnswers(root, texts, known = []) {
  const answers = texts.map((text) => {
    const [dir, technologies, ...rest] = text.trim().split(SPLIT), command = text.trim().replace(/^[^|]*\|[^|]*\|?\s*/, "");
    if (!dir || technologies === undefined || !rest.length) throw new Error(`"${text}" needs three parts: "<folder> | <technologies> | <test command>". Use "/" for the whole project, and "-" for what it does not have.`);
    const path = place(dir);
    const listed = known.some((test) => place(test.dir) === path), name = path.slice(0, -1);
    if (path.split("/").includes("..") || (path && !(isHere(root, name) && statSync(inside(root, name), { throwIfNoEntry: false })?.isDirectory()))) {
      // One that was renamed or taken away, or became a link to another place, can still be in the list.
      if (listed) return { dir: path, gone: true };
      throw new Error(`There is no folder "${dir}" in this project`);
    }
    const named = NOTHING.test(technologies) ? [] : technologies.split(/[\s,]+/).filter(Boolean).map((name) => name.toLowerCase());
    for (const name of named) if (!isId(name)) throw new Error(`"${name}" is not a name for a technology: use lowercase letters, digits and "-", such as c-sharp`);
    // The name of a variable is not a secret: PASSWORD=$PASSWORD, --token "$(cat file)". What a command only says can be one.
    const bare = command.replace(/([\w-]+[=:\s])["']?\$(?:\w+|\{\w+(?::?[-=+](?:\$\w+)?|:?\?[^}]*)?\}|\(([^()]*)\))["']?/g, (_, name, inside = "") => {
      const [, word] = /(?:\b(?:echo|printf)|<<<)\s+(?:-\w+\s+)*["']?([^\s"'$]+)/.exec(inside) ?? [];
      return word ? `${name}${word} ` : ` ${inside.replace(/=(?=[\s"']|$)/g, " ")} `;
    });
    if (withoutSecrets(bare) !== bare) throw new Error(`This command seems to have a password or a key in it${((part) => (part ? `, in "${part}"` : ""))(bare.split(/\s+/).find((part) => withoutSecrets(part) !== part))}, and it goes into the repository. Use the name of a variable instead. If it is not a secret, the person can write the command in Studio, in the project's settings`);
    return { dir: path || "/", technologies: named, command: NOTHING.test(command) ? "" : cleanCommand(command) };
  });
  if (new Set(answers.map(({ dir }) => dir)).size !== answers.length) throw new Error("Say each folder only once. For two commands in one folder, join them with &&");
  return answers;
}

/** Puts the answers with what was known. The person may have corrected something in Studio, so a technology that is there stays, and so does
    a command that somebody says is not needed: otherwise an agent could turn the tests off by itself. */
export function learned({ areas, tests }, answers) {
  const kept = [], replaced = [], known = tests ?? [], next = { areas: [...areas], tests: [...known] };
  for (const { dir, technologies, command, gone } of answers) {
    if (gone) { next.tests = next.tests.filter((test) => place(test.dir) !== place(dir)); replaced.push(`\`${dir}\` is out of the list, because the folder is not there`); continue; }
    const here = areas.filter((area) => place(area.dir) === place(dir)).map(({ technology }) => technology).filter((name) => name !== "other");
    if (!here.length && technologies.length) next.areas = [...next.areas.filter((area) => place(area.dir) !== place(dir)), ...technologies.map((technology) => ({ dir, technology }))];
    else if (technologies.length && [...technologies].sort().join() !== [...here].sort().join()) kept.push(`\`${dir}\` stays as ${here.join(", ")}, and not ${technologies.join(", ")}`);
    const before = closest(known, place(dir));
    if (!command && before?.command) { kept.push(`the tests of \`${dir}\` stay as \`${before.command}\``); continue; }
    const old = known.find((test) => place(test.dir) === place(dir));
    if (old?.command && old.command !== command) replaced.push(`the tests of \`${dir}\` were \`${old.command}\``);
    next.tests = [...next.tests.filter((test) => place(test.dir) !== place(dir)), { dir, command }];
  }
  next.tests.sort((a, b) => place(a.dir).localeCompare(place(b.dir)));
  return { ...next, kept, replaced };
}

export const testLines = (tests) => tests.map(({ dir, command }) => `- \`${shownDir(dir)}\`: ${command ? `\`${command}\`` : "no tests"}`).join("\n");

/** The question for the coding agent. `run` is how it answers: inside a task the command is one it may already run. */
export function question({ areas, tests }, run = "toscanini learn") {
  const guess = [...new Set(areas.map(({ dir }) => shownDir(dir)))].map((dir) => `\`${dir}\` (${areas.filter((area) => shownDir(area.dir) === dir).map(({ technology }) => technology).join(", ")})`);
  return `Look at the project, without changing anything: its README, what runs on each pull request, and its own files. Find how its tests run, all of them, once, without waiting for changes. Do not guess, and do not run them. Then answer with one text for each folder that has its own way:
  ${run} "<folder> | <technologies> | <test command>" ["<folder> | ..." ...]

Use "/" for the whole project. The command runs inside that folder, and a folder that is not here uses the closest one around it. Technologies are plain names, for example "gleam". Put "-" where there are no tests or no technology. If a program is started another way on this computer, such as in a container, write the command that works here. No passwords, keys or full paths of this computer: this goes into the repository. Give each command to the folder it is about, and not with "cd" or "--prefix".${guess.length ? `\n\nFolders that Toscanini saw, to check: ${guess.join(", ")}.` : ""}${tests?.length ? `\n\nWhat it knows today:\n${testLines(tests)}` : ""}`;
}
