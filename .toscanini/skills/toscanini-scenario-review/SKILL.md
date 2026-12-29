---
name: toscanini-scenario-review
description: Review a change by walking the situations it must survive - second runs, another computer, an answer that arrives late, two sources that disagree - instead of reading the diff line by line. Use after code is written and before a pull request, for command lines, sync, installers, saved state and interactive screens.
---

# Scenario review

Most serious review comments are not wrong lines. The line is right, and a situation nobody walked through breaks it. Find those situations and walk them. Read only: do not fix anything.

## 1. List what the change touches

Read the whole diff, then the callers of every function whose behavior, arguments or saved data changed. Write down:

- each piece of **state**, where it is kept, and who writes it: files in the repository, files on this computer, a database, memory of a screen;
- each **command, hook or event** that can start the changed code;
- each **wait**: a request, a prompt to the person, a child process, a lock;
- each **promise** in messages, documentation or comments, such as "it stays as it is" or "the choice holds".

## 2. Walk the situations that apply

For each one, follow the code step by step with concrete values and write what the person would see. Two steps in a row are where most defects hide, so always continue to the next command.

**State and sources**
- Two places hold the same thing and disagree. Each one changed alone, both changed, neither changed. Which one wins, and is that what the person was told?
- The person chose one side. Run the next command, the next session and the next update. Does the choice still hold? What finally ends it?
- What is remembered about "last time"? After every path that writes, is that memory right for each side, or does it describe only one of them?
- The same command twice in a row. The second time must change nothing.
- Something is shared and each user of it keeps a copy. One copy is a version behind, one has its own changes. Does what counts, lists, warns or deletes read what each one really uses?

**Where it starts**
- A new computer: the repository is there, everything kept outside it is not. And the opposite: the local data is there, the repository's part is not.
- A project made by the previous version. A person who edited the files by hand. A worktree, a subfolder, a path with spaces.
- Every entry to the same behavior, not only the one in the diff: command, hook, screen, automatic refresh.

**Time and screens**
- Something is awaited. Meanwhile the person picks another option, types, changes tab, closes the window or starts it again. When the answer arrives, does it replace a newer choice? Does the callback use values from when the wait started?
- Two answers arrive in the opposite order. The answer is an error. It never arrives.
- The same check or action runs at several moments. Try each case at every one of them, above all the last, also while it is still running: what comes after it to catch the error? A test for one moment proves nothing about the others.
- Two processes or windows save at the same time. One saves and the other only watches: does it follow, also after being idle?

**Edges**
- Nothing, one, many. Missing, empty, broken file. No permission, no network.
- It stops halfway. What is left, is what existed before still there, and does running it again repair it?
- It has several parts and a later one is refused, or its answer is lost. What did the first part already change, and what was the person told?
- A limit is reached. Who else is left out, does deleting give the place back, and does one refused item stop the others?
- A thousand of each thing, or one very large text. Measure it; reading does not show it.

**After a fix**
- The change corrects something a review found. Treat the lines of the fix as new code: repeat what showed the problem, make each new step fail, also halfway through, and ask who else used what changed.
- Text that comes from outside reaches a shell, a path, HTML or a prompt.

Skip what cannot happen here, and say in one line what you skipped.

## 3. Prove it

A suspicion is not a finding. For each one, name the exact steps, the lines they pass through and the wrong result. When it can be run safely, run it in a new temporary folder with its own data folder, never with the person's data. Drop what you cannot show, and drop problems that the change did not introduce.

## 4. Report

One entry per problem, the most serious first:

`[P1] What goes wrong - path/to/file:line`

Then the steps, what happens, what should happen, and the missing test in one sentence. Use `P0` for a release blocker, `P1` for lost work, a broken promise, a security hole or a broken main path, `P2` for an ordinary defect, `P3` for a small one worth fixing.

End with the situations you walked and found right, so the reader knows what was covered.
