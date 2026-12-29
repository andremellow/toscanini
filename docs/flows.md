# Using a flow in a project

A flow is designed once in Toscanini Studio and used by any number of projects. `toscanini init`, run inside a project, puts it there as text, for Claude Code and Codex.

## What goes into the project

| File | What it is |
| --- | --- |
| `.toscanini/flow.json`, `flow.md` | The flow of this project, for the tools and for people |
| `.toscanini/skills/` | A copy of the skills that count for the technologies of this project |
| `.claude/agents/toscanini-*.md`, `.codex/agents/toscanini-*.toml` | One file per agent |
| `AGENTS.md`, and `CLAUDE.md` when it exists | A marked section that tells the coding agent to follow the flow |
| `.claude/settings.json`, `.codex/hooks.json` | Toscanini's hooks, beside the ones that are already there. When both coding agents are used, these are always two files |
| `.toscanini/runtime/` | Tasks and reports. Never in Git |

In `.claude/settings.json`, Toscanini also allows its own `toscanini task` commands to run without asking. Commit everything else, and other developers and computers get the same flow. They need Toscanini installed for the checks to work; without it their agents still see the steps in `flow.md`.

## How a task runs

The coding agent starts a task with a title and a type of work. From then on Toscanini, not the agent, says what comes next: `toscanini task next` names the agents of the current step, who stays out and why. An agent for one technology joins when the task touches a folder with that technology, as listed in Studio in the project's settings, under "Technologies, by folder". The deepest folder counts. A planned folder with some of these folders inside stands for them and for the one around it. A file outside all of them is of no known technology: it brings the agents for any technology, and an agent for one technology only when one of its own file patterns matches it. Beside files in registered folders, only those folders say the technology. If a task touches only files outside and this leaves a step with nobody for the type of work, they count there as any technology, so the step is not passed over. In a "Pick one" step each folder the task touches gets one agent, whose brief says which folders are theirs, and files outside add nobody there. Toscanini first asks which files will change when a step depends on this and the project has more than one technology. With only one, it asks when that technology is not registered for the whole project and the step also has an agent for any technology. A path can be given from the top of the project or from the folder you are in. After the code is written, the files that really changed decide, and when the task goes back, the planned ones count too. When an agent rejects, the task goes back to the step chosen in Studio, stops for the person, or goes on with a warning. A step marked "Wait for my OK" in Studio stops the task after its agents finish, until the person approves or asks for something else. After three rejections in one step it stops for the person. The end is a report in `.toscanini/runtime/tasks/<id>/report.md`. History in Studio shows the same record as a drawing, for as long as the task is kept: about 30 days, or until its working copy is deleted.

In the first round the agents that check do not read what the others said. After a task comes back they do: the brief of each one says who found what since it last looked, and which files changed since then, with a `git diff` command that shows the difference, new files too. For an agent that joins only now, it counts from the last look of its step, or from the first time the task came back when the step never ran. In a "Pick one" step with an agent for each folder, the brief of the one that changes code separates what it must fix from what was found by who checks the folders of the others. There it still fixes whatever is about its own folders. A finding from an agent that checks none of their folders goes to all. When a rejection goes to a step after Build, the agents of that step read it as something they must answer, and the steps that run again after it only check it.

To compare, Toscanini keeps the changed files at the start and at the end of a step as loose objects in the project's Git folder. No branch names them, the files you prepared for a commit stay as they are, and Git deletes the objects by itself after some weeks. Of a changed file over 5 MB it keeps only the size and a fingerprint, so the difference says that it changed and not how. Changes inside another repository in the project cannot be compared, and the brief says so. Outside Git, or with more than 2,000 changed files or 50 MB of them, it keeps nothing, and the brief says that the changes are not known.

With the same copies, Toscanini sees when product code changed during a step where no agent changes code, for example by a shell command. The next `toscanini task next` tells the main agent once, with the files, and the report keeps it with the step. It is a notice and stops nothing: a build, the person or another conversation can change files too, and Toscanini does not say who did it. Documents and tests do not count, as in the edit hook. What changes while the task waits for the person is not counted in the next step. When the files cannot be compared, the report says that it is not known. It says the same, by name, of each repository inside the project, because Toscanini does not compare the files in it. `toscanini task next` does not repeat this at each step.

## Before and after

A step and an agent can each have something before and something after. Click the name of a step in Studio, or open "Before & after" in an agent. On each side there can be:

- an instruction, in Markdown. The agent reads it: the one of the step first, then its own. "Before" comes ahead of its instructions, and "after" is the last thing it reads before it says how it ended. An instruction is a request, and an agent can miss it.
- the project's tests. Your coding agent says the command of each folder, and Toscanini keeps it and runs it in the folders the task touches. A folder that nobody spoke of uses the closest one around it. "How the tests run", below, has the details.
- a command of yours, in one line. The one of a step runs at the top of the project, and the one of an agent in the folders that are its own, when there is one agent for each folder.

Toscanini runs the last two itself and reads how they ended, so no agent can say that tests pass when they do not. The flow that comes with Toscanini runs the project's tests after Build. A flow you already have does not change by itself: turn it on in its Build step.

- When a check before a step fails, the step does not start, and the task asks the person. A step the task comes back to, to solve something, starts without it, also when the person sent it back.
- When a check after a step fails, the task goes back to that step if someone in it edited code, or else to the closest one before it where someone did, with what the check said. It then comes through every step after that one again. The third time in the same step it asks the person. It also asks when a command does not end in 30 minutes, or when nobody edited code. What the person accepts as it is stays accepted until it passes.
- In the last step, what comes after the steps that edit code runs again if any file changed since, also while the person looked at it or while those checks ran. When files change each time, as with a command that writes in the project, it stops after the third time and the report says so. With the same files, what passed does not run twice. Files that Git ignores do not count as a change.
- All the checks that come after a step also run once before anyone changes the code, in the folders the task plans to touch. What already failed then does not stop the task, until it passes once: who reviews gets both results to compare, and the report says so. In a folder nobody planned that is not known, so a failure goes back, with a note that it may be older.
- When a program is missing, or nobody said how the tests run, nothing stops and the report says that nothing ran.

### How the tests run

Toscanini has no list of languages or of files to look for, so any project works the same way. It asks your coding agent, once:

```text
toscanini learn "/ | gleam | gleam test" "web | react, typescript | npm test" "docs | - | -"
```

Each text has the folder, its technologies, by any name, and the command of its tests, or `-` for what it does not have. `toscanini init` ends with the question, and in a project that never answered it comes in the next task. A task that touches a folder left out of the answer asks once more. The question never holds a task: without an answer it goes on, and the report says that nothing ran.

At the end of each task the agent gets the list again, to correct it when the task changed how the tests run. To do it at any time, ask your agent to run `toscanini learn`, which without a text shows the question. The answer is in `.toscanini/flow.json`, for everybody in the repository, and in Studio, in the settings of the project, where you can change it. What you corrected there stays: an agent can add folders and technologies and change a command, and it says which one it replaced. It cannot change the technology of a folder that has one, nor take a command away. A folder you take out there stays out, on every computer and branch, until somebody says something else of it. When the repository and Studio say different things of the same folder, each keeps its own and the repository's runs, as with the rest of the flow, until you choose with `toscanini update --from studio` or `--from project`. `toscanini init --flow` writes the ones of Studio.

A command can come with a repository, or with a flow from someone else. So Toscanini asks the person before it runs one for the first time on a computer, and again when the command, its folder or a script it names in the `package.json` or `composer.json` of that folder changes, with the scripts those name. A name with a pattern, such as `test:*`, and short forms, such as `npm t` and `npm ci`, count too. What another tool finds by itself does not. The yes is recorded with `toscanini task answer "<their words>" --go-on` and kept in `~/.toscanini/checks.json`, never in the project. With `--without` the task goes on, the command does not run, and the report says so. A yes covers the command and those scripts, not what the other files of the project do when it runs, so give it only in a project you trust. Without the hooks, for example in Codex before the person trusts them, Toscanini does not hear the person, and it records the yes that the main agent brings.

A check runs apart from the coding agent. `toscanini task next` waits for it up to a minute and a half, and then asks to be run again. Nobody edits with the edit tools while it runs, and `toscanini task cancel` stops it. The report has a part called "Checked by Toscanini", with each command and how it ended.

## The session of a task

A task belongs to one conversation, by its session id, and the hooks look for that id. Without `--session` the commands use the id of the conversation. When a task starts with another one, which no conversation here has, `toscanini task start` warns. When an edit or a command finds no task for its session, the refusal names the tasks open under other sessions. After a finished task, `toscanini task next` and the other commands name them too.

`toscanini task take <id>` gives an open or waiting task to this conversation, with everything that was done. Use it only for the conversation's own work, started under a wrong session or before the conversation was cleared. A task of another conversation that is working stays with it: start a new one. The old session cannot act on the task anymore, the report says who took it from whom, and Toscanini never does this by itself. A conversation with an open task cannot take a second one. One that left its task with `toscanini task skip` goes on with it the same way, and the flow applies again. The refusals name the task it left, to take only if the person asks. A task that waits for the person needs an answer given after `take`. `toscanini task list` shows the session of each task.

Claude Code loads the agents of a project when a conversation starts or is resumed. In a conversation older than `toscanini init` they may be missing, so `toscanini task start` warns when Toscanini did not see the conversation start. If the agents are not found, resume the conversation, or start a new one and take the task there.

## The history, and what got through

Studio shows in History every task that ran, step by step, with who ran, who stayed out and why, and how long each agent took. In Claude Code it also has the tokens each agent used: what it read for the first time and what it wrote, without what came again from the cache. Codex does not tell, so there they are not known. A copy stays in Studio after the record in the project is gone, for the newest 120. With `toscanini login`, verdicts, times and tokens are the same on every computer and on the web. Titles and texts stay where the task ran, until a person says that they go too. [Studio on the web](web.md) says what goes there.

A task that ran where there is no account, for example in the cloud, comes in with `toscanini history add <folder>`, with the folder copied from its `.toscanini/runtime/tasks`.

When something is found after the flow said the work was ready, such as a comment of a reviewer on the pull request, `toscanini history missed <task>` records it: what it was, why it got through, which agents should have seen it and why they did not, and what was learned. `toscanini history --help` has the options. The Toscanini skill tells the coding agent how, so it is enough to ask. The task shows it, and Eval in History has all of them together, with how often each agent ran, rejected and missed something. Toscanini gives no score: it has these numbers and does not know what nobody found.

## What is enforced, and what is not

With the hooks running:

- the order of the steps, who joins each one, and where a rejection leads;
- product code cannot be edited with the edit tools without a task, or outside the step that edits code. In Claude Code only the agent of that step can. When Toscanini cannot read the task of the conversation, the edit is refused with the reason;
- a verdict is read from the subagent's own last message, or from the report it hands back with Claude Code's `SubagentHandback` tool, so the main agent cannot give it for them. When both have a verdict, the first one counts;
- a task that waits for the person goes on only after a message from them;
- tests and commands set before or after a step are run by Toscanini, and a failure decides where the task goes, whatever the agents said;
- the main agent is sent back to work, up to three times in a row, when it tries to stop in the middle of a task.

Still up to the coding agent, or the person:

- files changed through shell commands are not stopped. In a step where no agent changes code they are noticed when it ends. In the Build step nobody can know who changed a file by the shell. The report also lists what changed after the last step that edits code;
- how well an agent works. Toscanini knows that it ran and what it said, not whether it was right. Each agent is asked for evidence, but Toscanini does not check it: an approval without any still counts;
- the type of work, which the main agent chooses and tells the person;
- what the words of the person mean. An answer is accepted only after a message from the person, and the report keeps that message, but the main agent decides whether it was a yes;
- Codex does not say which subagent makes an edit, so there the step is checked and the agent is not;
- Codex ignores the agents and hooks of a project until the person trusts the project, and skips hooks until they are trusted with `/hooks`, again after they change. Without hooks, verdicts are only declared, and the report says so.

## Changes

Change flows in Studio. The next task brings the change into the project, and `toscanini update` does it at once. A task that is running keeps its steps and who joins them. Its agents always read their newest text, and an agent that the flow does not have anymore stays in the project, with its skill, until no open task needs it: the next task or update after that removes it. When another developer changed the flow in the repository, the repository's version stays there and shows in Studio too; `toscanini update --from studio` or `--from project` chooses. The choice holds until the flow changes again in Studio. On a new computer, `toscanini init` keeps the flow that came with the repository and adds the project to Studio, or connects it to the one that came from your other computer (`--project NAME`). Files changed by hand are kept, the copies of skills too, unless you add `--force`. When you change one file of a skill copy, its whole folder stays as it is, also when no agent uses the skill anymore: it gets no new versions, and the agent that read it keeps reading it. Take the change back, or use `--force`, and the right version comes. The flow in `flow.json` is used with your edits, and `toscanini update` writes the file again with only the fields Toscanini knows.

## Where a flow lives

Every flow lives in Studio, and a project uses one of them. The flow is also in the repository, in `.toscanini/flow.json`, so it travels with the code. When a repository brings a flow that Studio does not have, Studio shows it:

- In a folder Studio does not know, the first task or conversation there adds the project, with its flow, folders, types of work and tests. "Bring in", in Projects, and `toscanini init` do the same. Nothing changes in the repository. A flow equal to one you have is not added twice, and when that one was only for another project, it becomes one for all.
- In a project Studio knows, a flow that arrives with Git comes in as a flow only for that project, with the next task or while Studio is open. The project stays with the flow it had in Studio, because another branch or working copy can have another one. The task uses the repository's, and says so. The next version from the same folder takes its place, unless you edited it or use it. When the folder goes back to the one before, as with two branches, that one shows again.

To choose, press "Use it here" in Projects or run `toscanini update --from project`, and both sides use the repository's flow. Its folders, types of work and test commands take the place of the ones in Studio. Studio asks first, with a list of what would be replaced, and the command prints that list, so you can put back what you need. On the computer where you chose, they return when you put them back in Studio, or when the repository gets them again in the flow you chose in place of another. On an older branch or working copy, or when the repository gets them again in the same flow, Toscanini cannot tell which side is newer: it changes neither and asks you to choose. Changes you made in Studio only for that project do not come along, and Studio asks about them too. What the project ran there until then is never lost: when no flow in Studio says the same, it stays as another flow of the project. `toscanini update --from studio` writes the one from Studio in the repository. `toscanini init --flow NAME` writes another flow over the one in the repository, and says which folders and test commands go away with it.

Toscanini adds nothing by itself in these cases:

- You took the project out of Studio. `toscanini init` or "Bring in" adds it again.
- The folder is another clone of a project you have. Its flow shows as another one of that project.
- Studio has a project with the same name from another computer. The task says to run `toscanini init`, which asks if they are the same.
- The computer is connected to an account that cannot be reached. The next task tries again.
- The flow is an earlier version of the one your Studio has for the project, as in an older commit, or one that you deleted.

In a repository with several projects, `toscanini init` connects the one of the folder where you run it, when that folder, or one above it, has its own `.toscanini/flow.json`. Otherwise it works at the top of the repository.

In the cloud, on a machine where nobody ran `toscanini login`, a task runs with the repository's flow and Toscanini asks for no login. The Studio of that machine goes away with it. The flow shows in yours when your computer has that version of the repository, after the merge and a `git pull`.

"Use in other projects", in Flows, opens a flow of one project for all. After that, what you change in it reaches each project with "Update this project".

## Finding a skill

Ask your coding agent for a skill for one of the agents, like "is there a skill for our Swift tests?". It runs `toscanini skills search`, compares what each skill of the community list does, its license and its scripts, and suggests one with a reason. Nothing is added until you do it in Studio: open the agent, press "Pick a skill" or "Add another skill", find it in Community and press "Use this skill". It reaches the project with the next task or `toscanini update`.

- `toscanini skills search [words]` uses the technologies of the project, or the ones named in the words. `--for swift,kotlin` chooses them and `--for all` hides nothing. The list is in English.
- `toscanini skills show <name>` also gets the text of the skill from GitHub, at the version of the list.
- `toscanini skills list` gives the whole list. It is also at https://toscanini.dev/skills.txt, for a coding agent on a computer without Toscanini.

These commands only read, and search and list need no connection. A project that already has Toscanini tells its coding agent about them after the next `toscanini update` or task.

## The earlier version

Projects with fixed agents keep working, with the same commands. `toscanini init --classic` installs them, and [this page](earlier-version.md) explains them. `toscanini init --replace` changes such a project to a flow; it does not have the execution contract or the completion gate of the earlier version.
