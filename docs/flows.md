# Using a flow in a project

A flow is designed once in Toscanini Studio and used by any number of projects. `toscanini init`, run inside a project, puts it there as text, for Claude Code and Codex.

## The flows that come ready

A Studio with no flow starts with two. **Small Team** has Developer, Code review and QA, for any type of work, with no plan to approve. **Toscanini Flow** is the complete one: a small fix brings four agents, a bug fix five, and a new feature seven, or ten when it changes a screen. In a phone app, App Journey joins every new feature, because not every screen can be known by the name of its file. Only a new feature has a plan, and waits for your OK on it.

A Studio that already has a flow gets nothing by itself, and a flow you have never changes with an upgrade. To get one of these, choose New flow in Studio. With an account, a new computer takes the flows of the account in place of the two it came with, unless you edited one or a project uses it.

`toscanini init` in a terminal asks which flow to use. Then it looks at the technologies of the project: for each one where the agent that writes the code has no skill, it names one from the community list, with its link, and asks if you want it. What you accept counts only for this project and this technology, beside the skills the agent has. Without a terminal, or with `--yes`, it takes the first flow and only names the skills. In Studio, the same suggestion is in the agent, when you open the flow of a project.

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

## The session of a task

A task belongs to one conversation, by its session id, and the hooks look for that id. Without `--session` the commands use the id of the conversation. When a task starts with another one, which no conversation here has, `toscanini task start` warns. When an edit or a command finds no task for its session, the refusal names the tasks open under other sessions. After a finished task, `toscanini task next` and the other commands name them too.

`toscanini task take <id>` gives an open or waiting task to this conversation, with everything that was done. Use it only for the conversation's own work, started under a wrong session or before the conversation was cleared. A task of another conversation that is working stays with it: start a new one. The old session cannot act on the task anymore, the report says who took it from whom, and Toscanini never does this by itself. A conversation with an open task cannot take a second one. One that left its task with `toscanini task skip` goes on with it the same way, and the flow applies again. The refusals name the task it left, to take only if the person asks. A task that waits for the person needs an answer given after `take`. `toscanini task list` shows the session of each task.

Claude Code loads the agents of a project when a conversation starts or is resumed. In a conversation older than `toscanini init` they may be missing, so `toscanini task start` warns when Toscanini did not see the conversation start. If the agents are not found, resume the conversation, or start a new one and take the task there.

## The history, and what got through

Studio shows in History every task that ran, step by step, with who ran, who stayed out and why, and how long each agent took. In Claude Code it also has the tokens each agent used: what it read for the first time and what it wrote, without what came again from the cache. Codex does not tell, so there they are not known. A copy stays in Studio after the record in the project is gone, for the newest 120. With `toscanini login`, verdicts, times and tokens are the same on every computer and on the web. Titles and texts stay where the task ran, until a person says that they go too. [Studio on the web](web.md) says what goes there.

A task that ran where there is no account, for example in the cloud, comes in with `toscanini history add <folder>`, with the folder copied from its `.toscanini/runtime/tasks`.

When something is found after the flow said the work was ready, such as a comment of a reviewer on the pull request, `toscanini history missed <task>` records it: what it was, why it got through, which agents should have seen it and why they did not, and what was learned. `toscanini history --help` has the options. The Toscanini skill tells the coding agent how, so it is enough to ask. The task shows it, and Eval in History has all of them together, with how often each agent ran, rejected and missed something. Toscanini gives no score: it has these numbers and does not know what nobody found.

## What the flow learns

When a task in which an agent rejected something, or a check failed, ends, also one that was cancelled, the coding agent is told to run `toscanini task learn`. It reads what was stopped and suggests up to three lessons, each for one agent, or says that nothing in it can happen again. For an older task, ask it: "Suggest what to learn from the task <id> in Toscanini". A lesson proposed for an agent with `toscanini history missed` is suggested too.

A suggestion changes nothing. It waits in Studio, in History, in the task and in Eval, where you choose: only this project, every project where that teammate works, edit it first, or discard it. No command can accept one. Suggestions stay on the computer where they were made, up to 200 for each project, also when you send titles and texts to your account. The words of a lesson proposed with `toscanini history missed` are also part of the texts of that problem, before you accept it, and go to your account only when you turned on titles and texts, so keep names and data out of them. Told again with other words, the problem takes the first ones back. When there are more, the oldest ones go, first those you already decided. What you accept goes to your account, as every lesson does, also one for only this project and when titles and texts stay here, so take out names and private details first. Studio says so when an account is connected. The next task has it in the brief of that agent.

A lesson belongs to a teammate. An agent that is not in your team joins it when you accept, and follows the same skills, rules and instructions as before. It joins only in the project of the task: "Everywhere" reaches every project where that teammate works, and not one where the agent is still an ordinary one. When the agent of the project stops being that teammate, Studio says that the lesson is not in use. To take a lesson back, press Forget in Team. Joining the team counts as a change of the flow in Studio, so the next task brings it into the project. If you had kept the repository's version with `toscanini update --from project`, Studio's comes in then, as with "Add to team".

## What is enforced, and what is not

With the hooks running:

- the order of the steps, who joins each one, and where a rejection leads;
- product code cannot be edited with the edit tools without a task, or outside the step that edits code. In Claude Code only the agent of that step can. When Toscanini cannot read the task of the conversation, the edit is refused with the reason;
- a verdict is read from the subagent's own last message, or from the report it hands back with Claude Code's `SubagentHandback` tool, so the main agent cannot give it for them. When both have a verdict, the first one counts;
- a task that waits for the person goes on only after a message from them;
- the main agent is sent back to work, up to three times in a row, when it tries to stop in the middle of a task.

Still up to the coding agent, or the person:

- files changed through shell commands are not stopped. In a step where no agent changes code they are noticed when it ends. In the Build step nobody can know who changed a file by the shell. The report also lists what changed after the last step that edits code;
- how well an agent works. Toscanini knows that it ran and what it said, not whether it was right;
- running the tests. An agent does it, when its instructions or its skill say so. Each agent is asked for evidence, but Toscanini does not check it: an approval without any still counts;
- the type of work, which the main agent chooses and tells the person;
- what the words of the person mean. An answer is accepted only after a message from the person, and the report keeps that message, but the main agent decides whether it was a yes;
- Codex does not say which subagent makes an edit, so there the step is checked and the agent is not;
- Codex ignores the agents and hooks of a project until the person trusts the project, and skips hooks until they are trusted with `/hooks`, again after they change. Without hooks, verdicts are only declared, and the report says so.

## Changes

Change flows in Studio. The next task brings the change into the project, and `toscanini update` does it at once. A task that is running keeps its steps and who joins them. Its agents always read their newest text, and an agent that the flow does not have anymore stays in the project, with its skill, until no open task needs it: the next task or update after that removes it. When another developer changed the flow in the repository, the repository's version stays; when both changed, `toscanini update --from studio` or `--from project` chooses. The choice holds until the flow changes again in Studio. On a new computer, `toscanini init` keeps the flow that came with the repository and adds the project to Studio, or connects it to the one that came from your other computer (`--project NAME`). Files changed by hand are kept, the copies of skills too, unless you add `--force`. When you change one file of a skill copy, its whole folder stays as it is, also when no agent uses the skill anymore: it gets no new versions, and the agent that read it keeps reading it. Take the change back, or use `--force`, and the right version comes. The flow in `flow.json` is used with your edits, and `toscanini update` writes the file again with only the fields Toscanini knows.

## Finding a skill

Ask your coding agent for a skill for one of the agents, like "is there a skill for our Swift tests?". It runs `toscanini skills search`, compares what each skill of the community list does, its license and its scripts, and suggests one with a reason. Nothing is added until you do it in Studio: open the agent, press "Pick a skill" or "Add another skill", find it in Community and press "Use this skill". It reaches the project with the next task or `toscanini update`.

- `toscanini skills search [words]` uses the technologies of the project, or the ones named in the words. `--for swift,kotlin` chooses them and `--for all` hides nothing. The list is in English.
- `toscanini skills show <name>` also gets the text of the skill from GitHub, at the version of the list.
- `toscanini skills list` gives the whole list. It is also at https://toscanini.dev/skills.txt, for a coding agent on a computer without Toscanini.

These commands only read, and search and list need no connection. A project that already has Toscanini tells its coding agent about them after the next `toscanini update` or task.

## The earlier version

Projects with fixed agents keep working, with the same commands. `toscanini init --classic` installs them, and [this page](earlier-version.md) explains them. `toscanini init --replace` changes such a project to a flow; it does not have the execution contract or the completion gate of the earlier version.
