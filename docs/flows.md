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
| `.toscanini/flows/` | Only when some types of work use another flow: these flows in `types.json`, their steps in one `.md` file each, their skills and their own `lock.json` |
| `.claude/agents/toscanini-bug-fix--*.md`, `.codex/agents/toscanini-bug-fix--*.toml` | The agents of the flow for bug fixes. The name has the first type of work that uses the flow, and two hyphens |
| `AGENTS.md`, and `CLAUDE.md` when it exists | A marked section that tells the coding agent to follow the flow |
| `.claude/settings.json`, `.codex/hooks.json` | Toscanini's hooks, beside the ones that are already there. When both coding agents are used, these are always two files |
| `.toscanini/runtime/` | Tasks and reports. Never in Git |

In `.claude/settings.json`, Toscanini also allows its own `toscanini task` commands to run without asking. Commit everything else, and other developers and computers get the same flow. They need Toscanini installed for the checks to work; without it their agents still see the steps in `flow.md`.

## A flow for a type of work

A project has one main flow, and any type of work can use another one: for example, Bug fix and Production bug use Bug hunt, and all the others use the main flow. Choose them in Studio, in Projects, with "Different flow for a type". A type always has one flow, so you never choose between two when a task starts. Two types can share one, and then they share also what you change in it only for this project.

- The types are the ones of the main flow. When the flow you choose for a type does not have it, the flow runs anyway, with nobody left out for the type. When the main flow loses a type, its row goes away, and the flow it used stays in Studio. What you had changed in it only for this project waits there too, and counts again when the main flow gets that type back, whatever you choose for the other types meanwhile. Studio asks you before that happens. While it waits, Projects says so in one line, where "Discard" deletes those changes for good.
- A type can also be "Not used here". A task of that type does not start, and the coding agent asks you which other one to use. When the main flow has none of the types that are on, no task starts until you choose a flow for one of them in Projects.
- "Use one flow for everything" goes back to the main flow, for all types.
- The folders, their technologies and the test commands are of the project, the same for all its flows.

Your coding agent chooses the type when a task starts. The first lines of `toscanini task start` say the type and the flow, and ask the agent to tell you both. If it is another type, say so: the agent cancels the task with `toscanini task cancel` and starts it again with the right one. The cancelled task stays in History. Two things here are not enforced: Toscanini cannot see if the agent told you, and the agent does not wait for your answer. In a flow that starts with Build, code can be written before you say it. That code stays, and the new task counts it as there before.

Agents of two flows can have the same id with different texts. In a task only the agents of its own flow count, by their whole name: in a bug fix `toscanini-bug-fix--dev` changes code, and `toscanini-dev` cannot. Only a run of the first one counts, also with `--run`. In `toscanini task done`, `call` and `without`, name an agent by its id, `dev`, or by this whole name. If a flow you wrote by hand has an id that gives two agents the same file, `toscanini update` names both and writes nothing.

`toscanini init --flow` changes the main flow and keeps the others, for the types that the new one has too. An earlier version of Toscanini runs the main flow for every type and takes nothing of the others away. Its `toscanini update` takes the sentence about them out of `AGENTS.md`, until a newer version runs, and its `toscanini remove` leaves `.toscanini/flows` and the agents of these flows in the project.

## How a task runs

The coding agent starts a task with a title and a type of work. From then on Toscanini, not the agent, says what comes next: `toscanini task next` names the agents of the current step, who stays out and why. An agent for one technology joins when the task touches a folder with that technology, as listed in Studio in the project's settings, under "Technologies, by folder". The deepest folder counts. A planned folder with some of these folders inside stands for them and for the one around it. A file outside all of them is of no known technology: it brings the agents for any technology, and an agent for one technology only when one of its own file patterns matches it. Beside files in registered folders, only those folders say the technology. If a task touches only files outside and this leaves a step that edits code with nobody for the type of work, they count there as any technology, so somebody does the work. A step that edits no code, like Plan, Review or QA, brings no specialist for them: when it has only specialists, nobody joins and the task goes on. To have every change reviewed, documents too, keep in Review an agent for any technology. In a "Pick one" step each folder the task touches gets one agent, whose brief says which folders are theirs, and files outside add nobody there. Toscanini first asks which files will change when a step depends on this and the project has more than one technology. With only one, it asks when that technology is not registered for the whole project and the step also has an agent for any technology, or edits no code. A path can be given from the top of the project or from the folder you are in. After the code is written, the files that really changed decide, and when the task goes back, the planned ones count too. What came from the main branch during the task, by a merge, a pull or a rebase, is not a change of the task while it is the same as there. A commit made in this working copy is always of the task, also after a rebase, a push or a squash. The main branch is the one of `origin`, or without it the local `main` or `master`. When Git cannot tell who made something, it counts as of the task. When an agent rejects, the task goes back to the step chosen in Studio, stops for the person, or goes on with a warning. A step marked "Wait for my OK" in Studio stops the task after its agents finish, until the person approves or asks for something else. A flow says which problems send the task back, and how many times it goes back before it stops for the person: [What sends a task back](#what-sends-a-task-back). When an agent cannot run, it asks the person too (see "When an agent cannot run", below). The end is a report in `.toscanini/runtime/tasks/<id>/report.md`. History in Studio shows the same record as a drawing, for as long as the task is kept: about 30 days, or until its working copy is deleted.

### What sends a task back

Two choices of each flow, in Studio, on the page of the flow:

- **What sends the task back.** Each problem has a level. P1 breaks what you asked, loses data or opens a security hole. P2 is a real error in a real case. P3 is style, wording, or something rare or cosmetic. Choose only P1, P1 and P2, or everything. A less serious problem does not hold the task: the report has it under "What was left", with who found it.
- **How many times it goes back before it asks you**, from 0 to 10, in the whole task and not in each step. A check that fails and sends the task back counts too. With 0 it asks each time. After you decide about a problem, the count starts again. An approval, or a yes to a command, does not start it again.

The agent gives the level: it ends with a line such as `WORST: P2`, just before the verdict, and Toscanini decides with it. It does not judge if a P3 is really a P1. An agent that leaves the line out is asked for it once, where the hooks run. A rejection without a level goes back, and an approval without one leaves nothing for the report. When an agent needs a decision from you, it rejects with `WORST: NONE`: the task stops and asks, also when it could still go back.

When a task goes back, Build gets only the rejections that sent it back, and is told which levels to fix and to leave the rest as it is. One that did not send it back never goes to Build. Under "What was left", the report has the last message of each agent that ended with something open, with the level of its `WORST` line. Toscanini reads only that line and does not pick the problems out of the message, so the message can also name one that is solved. A very long one is cut, and says so. An agent that ends with `WORST: NONE` is not there. One that looks again reads the message it left, to say again what is still open. What you accepted, and warnings, are there too. So is a rejection that sent the task back when its agent did not look again before the task finished, whatever the reason: you left it out, for example, or its files no longer match. The report says that it did not look again, so the problem may be solved.

The level counts only for an agent that checks and whose rejection goes to an earlier step. One set to ask you or only to warn does that at any level, one that changes code has no level, and a check that fails always goes back.

The two flows that come ready start with P1 and P2, and 3 times. A flow you already have stays as it was until you choose: every rejection goes back, and the third one in the same step asks you. After the first choice there is no way back to that. A task that is running keeps the choice it started with. An earlier version of Toscanini does not know these choices and runs the flow as before, so upgrade every computer that uses the same account, and your own server first. When an earlier version saves the flow, the account puts the choices back. It cannot when an earlier version edited the flow while another computer deleted or changed it: the flow that comes back, or the copy of the flow that Studio then makes, has no choice, so choose again there. If a project then has a choice that its flow does not, Studio goes on saying that the project is behind until you choose in the flow and update the project. When one wrote the files of a project without them, `toscanini update --from studio` brings them back.

### Screens, database and payments

An agent set in Studio to join if screens change, if the database changes or if payments change does not depend on the names of the files: a screen can be a PHP file. The task answers it, with a reason.

1. Before the code, the first agent of the flow that does not write code, normally the one of the spec, ends its message with a line like `SCREENS: NO - only the text of an email changes`. The answers are `YES`, `NO` and `NOT SURE`, and `NOT SURE` counts as a yes. Only what some agent of the flow depends on is asked. When no agent can answer before Build, the main agent does, with `toscanini task says screens no "<why>"`.
2. After the code, the first reviewer with no condition reads the change and says for each "no" if it agrees. If it does not, or does not say, the agents that were out join the same step, or the next one that has them. When a later step edits code again, the first reviewer after it looks once more. When the person left out everybody who depends on an answer, nobody is asked about it. A "yes" stays for the whole task, also when the spec is made again. The report names who was for it in a step that had already ended.
3. An agent can also call one that would stay out, with a line like `CALL: Security - it reads a token`. The main agent does it with `toscanini task call "Security" "<why>"`. This never brings an agent that writes code, nor one that is off for the type of work. Nobody can take out an agent that has no condition.

`toscanini task next`, the report and History say why each agent joined and why the others stayed out. When you wrote your own list of file patterns for an agent, the names of the files decide, as before. A flow with no reviewer free of conditions has nobody to check a "no", and the report says so.

In the first round the agents that check do not read what the others said. After a task comes back they do: the brief of each one says who found what since it last looked, and which files changed since then, with a `git diff` command that shows the difference, new files too. For an agent that joins only now, it counts from the last look of its step, or from the first time the task came back when the step never ran. In a "Pick one" step with an agent for each folder, the brief of the one that changes code separates what it must fix from what was found by who checks the folders of the others. There it still fixes whatever is about its own folders. A finding from an agent that checks none of their folders goes to all. When a rejection goes to a step after Build, the agents of that step read it as something they must answer, and the steps that run again after it only check it.

To compare, Toscanini keeps the changed files at the start and at the end of a step as loose objects in the project's Git folder. No branch names them, the files you prepared for a commit stay as they are, and Git deletes the objects by itself after some weeks. Of a changed file over 5 MB it keeps only the size and a fingerprint, so the difference says that it changed and not how. Changes inside another repository in the project cannot be compared, and the brief says so. Outside Git, or with more than 2,000 changed files or 50 MB of them, it keeps nothing, and the brief says that the changes are not known.

With the same copies, Toscanini sees when product code changed during a step where no agent changes code, for example by a shell command. The next `toscanini task next` tells the main agent once, with the files, and the report keeps it with the step. It is a notice and stops nothing: a build, the person or another conversation can change files too, and Toscanini does not say who did it. Documents and tests do not count, as in the edit hook. What changes while the task waits for the person is not counted in the next step. When the files cannot be compared, the report says that it is not known. It says the same, by name, of each repository inside the project, because Toscanini does not compare the files in it. `toscanini task next` does not repeat this at each step.

### When an agent cannot run

Only the person lets a task go on without an agent. The main agent runs `toscanini task without <agent> "<why>"`, and the task waits with the question. The answer is recorded with `toscanini task answer "<their words>"`:

- `--go-on` is a yes, for this agent and for the rest of the task. An agent that does not write code stays out, and nobody takes its place, also in a "Pick one" step. For an agent that writes code, the main agent writes it in that step, each time the task comes to it, and the edit hook lets it. Its part comes where the flow puts it, before, between or after the other agents that write code. What it says of this work is told as its own words, not as the ones of the agent. The checks and the OK of the step still count.
- `--again` is a no: the agent has to run. What the others of the step said stays.

When that leaves nobody in a step that waits for the OK of the person, there is nothing to run again. The person approves it, also with something to change, which who works next reads, or sends the task back to an earlier step.

While the person decides, the other agents of the step go on: they can edit what they could before, and end. If the agent does run after all, the question is gone, and what the person already wrote is kept. The report, and History on the computer where the task ran, have the reason and the words of the person. They come from the record of the task in the project. Studio's own copy, and what goes to the account also with the texts, do not have them, unless an agent repeats them in its own message, also when you stop the task in place of an answer: they say which agent it was, what was decided, and that the words stayed in the record of the task, on the computer where it ran. When no hook heard the person, every text says that it is the main agent who says so. The flow does not change, and there is no command to take a yes back.

### Where no hook sees the agents

In a conversation that Toscanini's hooks see, only an agent they saw run counts. Elsewhere the main agent says how each one ended, with the id of its own run: `toscanini task done <agent> approve|reject "<its final message>" --run <id>`. The id is what the coding agent shows for the subagent, such as the agentId in Claude Code or the thread in Codex. One run cannot stand for two agents of a task, and an agent that is continued keeps its id. The id stays in the record of the task and in its report. It does not go to Studio's copy or to the account. When a reviewer must check an earlier "no" and did not, `toscanini task done` refuses once and says what to ask it, because it can have started before the question was its own.

This is still only the word of the main agent. So `toscanini task start` says it, and the end of the task and the report say first how many agents have no proof that they ran, and which. An agent whose work the main agent did is not one of them, because nobody says that it ran: that is told apart. To have proof, open the conversation in the project's folder. In Codex, trust the project and then its hooks with `/hooks`.

## Before and after

A step and an agent can each have something before and something after. Click the name of a step in Studio, or open "Before & after" in an agent. On each side there can be:

- an instruction, in Markdown. The agent reads it: the one of the step first, then its own. "Before" comes ahead of its instructions, and "after" is the last thing it reads before it says how it ended. An instruction is a request, and an agent can miss it.
- the project's tests. Your coding agent says the command of each folder, and Toscanini keeps it and runs it in the folders the task touches. A folder that nobody spoke of uses the closest one around it. "How the tests run", below, has the details.
- a command of yours, in one line. The one of a step runs at the top of the project, and the one of an agent in the folders that are its own, when there is one agent for each folder.

Toscanini runs the last two itself and reads how they ended, so no agent can say that tests pass when they do not. The two flows that come with Toscanini run the project's tests after Build. A flow you already have does not change by itself: in Studio, open its Build step and tick "Run the project's tests" under After. If Studio then shows "Apply to projects", press it too.

- When a check before a step fails, the step does not start, and the task asks the person. A step the task comes back to, to solve something, starts without it, also when the person sent it back.
- When a check after a step fails, the task goes back to that step if someone in it edited code, or else to the closest one before it where someone did, with what the check said. It then comes through every step after that one again. When the flow says how many times a task goes back, that is the limit, and if not, the third time in the same step it asks the person. It also asks when a command does not end in 30 minutes, or when nobody edited code. What the person accepts as it is stays accepted until it passes.
- In the last step, what comes after the steps that edit code runs again if any file changed since, also while the person looked at it or while those checks ran. When files change each time, as with a command that writes in the project, it stops after the third time and the report says so. With the same files, what passed does not run twice. Files that Git ignores do not count as a change.
- All the checks that come after a step also run once before anyone changes the code, in the folders the task plans to touch. What already failed then does not stop the task, until it passes once: who reviews gets both results to compare, and the report says so. In a folder nobody planned that is not known, so a failure goes back, with a note that it may be older.
- When a program is missing, or nobody said how the tests run, nothing stops and the report says that nothing ran.

### How the tests run

Toscanini has no list of languages or of files to look for, so any project works the same way. It asks your coding agent, once:

```text
toscanini tests "/ | gleam | gleam test" "web | react, typescript | npm test" "docs | - | -"
```

Each text has the folder, its technologies, by any name, and the command of its tests, or `-` for what it does not have. `toscanini init` ends with the question, and in a project that never answered it comes in the next task. A task that touches a folder left out of the answer asks once more. The question never holds a task: without an answer it goes on, and the report says that nothing ran.

At the end of each task the agent gets the list again, to correct it when the task changed how the tests run. To do it at any time, ask your agent to run `toscanini tests`, which without a text shows the question. The answer is in `.toscanini/flow.json`, for everybody in the repository, and in Studio, in the settings of the project, where you can change it. What you corrected there stays: an agent can add folders and technologies and change a command, and it says which one it replaced. It cannot change the technology of a folder that has one, nor take a command away. A folder you take out there stays out, on every computer and branch, until somebody says something else of it. When the repository and Studio say different things of the same folder, each keeps its own and the repository's runs, as with the rest of the flow, until you choose with `toscanini update --from studio` or `--from project`. `toscanini init --flow` writes the ones of Studio.

A command can come with a repository, or with a flow from someone else. So Toscanini asks the person before it runs one for the first time on a computer, and again when the command, its folder or a script it names in the `package.json` or `composer.json` of that folder changes, with the scripts those name. A name with a pattern, such as `test:*`, and short forms, such as `npm t` and `npm ci`, count too. What another tool finds by itself does not. The yes is recorded with `toscanini task answer "<their words>" --go-on` and kept in `~/.toscanini/checks.json`, never in the project. With `--without` the task goes on, the command does not run, and the report says so. A yes covers the command and those scripts, not what the other files of the project do when it runs, so give it only in a project you trust. Without the hooks, for example in Codex before the person trusts them, Toscanini does not hear the person, and it records the yes that the main agent brings.

A check runs apart from the coding agent. `toscanini task next` waits for it up to a minute and a half, and then asks to be run again. Nobody edits with the edit tools while it runs, and `toscanini task cancel` stops it. The report has a part called "Checked by Toscanini", with each command and how it ended.

## The session of a task

A task belongs to one conversation, by its session id, and the hooks look for that id. Without `--session` the commands use the id of the conversation. When a task starts with another one, which no conversation here has, `toscanini task start` warns. When an edit or a command finds no task for its session, the refusal names the tasks open under other sessions. After a finished task, `toscanini task next` and the other commands name them too.

`toscanini task take <id>` gives an open or waiting task to this conversation, with everything that was done. Use it only for the conversation's own work, started under a wrong session or before the conversation was cleared. A task of another conversation that is working stays with it: start a new one. The old session cannot act on the task anymore, the report says who took it from whom, and Toscanini never does this by itself. A conversation with an open task cannot take a second one. One that left its task with `toscanini task skip` goes on with it the same way, and the flow applies again. The refusals name the task it left, to take only if the person asks. A task that waits for the person needs an answer given after `take`. `toscanini task list` shows the session of each task.

Claude Code loads the agents of a project when a conversation starts or is resumed. In a conversation older than `toscanini init` they may be missing, so `toscanini task start` warns when Toscanini did not see the conversation start. If the agents are not found, resume the conversation, or start a new one and take the task there. A task taken to a conversation the hooks see keeps its old verdicts as not seen, and from then on only what they see counts.

## The history, and what got through

Studio shows in History every task that ran, step by step, with who ran, who stayed out and why, and how long each agent took. In Claude Code it also has the tokens each agent used: what it read for the first time and what it wrote, without what came again from the cache. Codex does not tell, so there they are not known. When no hook saw an agent run, the list says how many have no proof that they ran, and the task says which, why and what to do. Eval counts them too. When the main agent did the work of an agent, the list and the task say that, and Eval does not count it as a run of the agent. When you only let the main agent do that work, and the agent then ran itself, they say that the main agent may have done a part. The list also says when you left an agent out. Where the texts did not go, nobody can tell these apart: work of the main agent counts as one more agent with no proof that it ran, also in Eval, and an agent left out is told only when that left nobody in a step. A copy stays in Studio after the record in the project is gone, for the newest 120. With `toscanini login`, verdicts, times and tokens are the same on every computer and on the web. Titles, links and texts stay where the task ran, until a person says that they go too, for all projects or for one. A task that is not over says which step it is in, who is in it, when it was last heard of, and where it runs: on this computer, on another one or in the cloud. With news in the last 24 hours it is on top of the list, under "Running now". After one hour without news it says "No recent news" there, unless it waits for you. A question that the main agent asks you in the middle of a step, with `toscanini task ask`, counts as waiting too: History shows that it waits, and not the words of the question. While you decide if the task goes on without an agent, it names that agent and nobody else, and on the computer where the task runs the task has the reason too. Where the texts did not go, it only says that it is about an agent. When you let the main agent do the work of an agent, it says so in place of the name of that agent. Where the texts did not go, it cannot tell, and names the agent. An answer is told as yours only when Toscanini saw you give it. If not, History says that the main agent gave it. [Studio on the web](web.md) says what goes there.

A machine in the cloud has no login. Give it a key instead, made on the web, in Account, for the projects you choose, and their tasks go to your history by themselves, without titles, links or texts: [A key for the cloud](web.md#a-key-for-the-cloud). A task that ran without one comes in with `toscanini history add <folder>`, with the folder copied from its `.toscanini/runtime/tasks`. Its texts are then on the computer where it was added, also when the key sent the task before, but not what was written about [an agent that cannot run](#when-an-agent-cannot-run). Adding the same folder again changes only what is new in it.

A task can have links, to its pull request and to its conversation, and History opens them. The coding agent adds them with `toscanini task link <address>`, also after the task is over: at its start Toscanini asks for the address of the conversation, when there is one, and at its end for the one of the pull request. You can also ask it: "Link the task <id> in Toscanini to this pull request".

- `--conversation` says that it is the conversation, and not a pull request. `--task <id>` chooses another task than the last one of this conversation, also one in another working copy. `--remove` takes the link out.
- An address starts with `https://`, of any code host. A password in it is taken out, and so is what looks like a secret after the `?` or the `#`. A task has up to 10 links.
- Links stay in the record of the task and in Studio on this computer. They go to your account together with the titles and texts, and only when you turned those on.
- Toscanini does not look for the pull request by itself, and does not ask the code host about it. A conversation in a terminal has no address.

When something is found after the flow said the work was ready, such as a comment of a reviewer on the pull request, `toscanini history missed <task>` records it: what it was, why it got through, which agents should have seen it and why they did not, and what was learned. `toscanini history --help` has the options. The Toscanini skill tells the coding agent how, so it is enough to ask. The task shows it, and Eval in History has all of them together, with how often each agent ran, rejected and missed something. Toscanini gives no score: it has these numbers and does not know what nobody found.

## What the flow learns

When a task in which an agent rejected something, or a check failed, ends, also one that was cancelled, the coding agent is told to run `toscanini task learn`. It reads what was stopped and suggests up to three lessons, each for one agent, or says that nothing in it can happen again. A rejection only for a level that does not send the task back does not count here. For an older task, ask it: "Suggest what to learn from the task <id> in Toscanini". A lesson proposed for an agent with `toscanini history missed` is suggested too.

A suggestion changes nothing. It waits in Studio, in History, in the task and in Eval, where you choose: only this project, every project where that teammate works, edit it first, or discard it. No command can accept one. Suggestions stay on the computer where they were made, up to 200 for each project, also when you send titles, links and texts to your account. The words of a lesson proposed with `toscanini history missed` are also part of the texts of that problem, before you accept it, and go to your account only when you turned on titles, links and texts, so keep names and data out of them. Told again with other words, the problem takes the first ones back. When there are more, the oldest ones go, first those you already decided. What you accept goes to your account, as every lesson does, also one for only this project and when titles, links and texts stay here, so take out names and private details first. Studio says so when an account is connected. The next task has it in the brief of that agent.

A lesson belongs to a teammate. An agent that is not in your team joins it when you accept, and follows the same skills, rules and instructions as before. It joins only in the project of the task: "Everywhere" reaches every project where that teammate works, and not one where the agent is still an ordinary one. When the agent of the project stops being that teammate, Studio says that the lesson is not in use. To take a lesson back, press Forget in Team. Joining the team counts as a change of the flow in Studio, so the next task brings it into the project. If you had kept the repository's version with `toscanini update --from project`, Studio follows that one, so it stays and the agent joins the team in it.

## What is enforced, and what is not

Toscanini's hooks see a conversation that starts, or is resumed, in the project's folder. In Codex they run after the person trusts the project and the hooks. There:

- product code cannot be edited with the edit tools without a task, or outside the step that edits code. In Claude Code only the agent of that step can, or the main agent when the person decided that it does that work. When Toscanini cannot read the task of the conversation, the edit is refused with the reason;
- a verdict is read from the subagent's own last message, or from the report it hands back with Claude Code's `SubagentHandback` tool, so the main agent has no command to give it for them. When both have a verdict, the first one counts. An agent that ran and was not seen does not count: it runs again, or the person decides;
- a task that waits for the person goes on only after a message from them, also to go on without an agent;
- the main agent is sent back to work, up to three times in a row, when it tries to stop in the middle of a task.

In every conversation, also where no hook sees it:

- the order of the steps, who joins each one, and where a rejection leads;
- tests and commands set before or after a step are run by Toscanini, and a failure decides where the task goes, whatever the agents said.

Where no hook sees the conversation, such as one in the cloud that starts outside the project or Codex before the person trusts the hooks, each verdict needs the id of a run that no other agent of the task has, and the end of the task says first that nothing proves that these agents ran. Work that the person let the main agent do needs no id. Edits are not stopped, and whether an agent ran, what it said and what the person answered is only what the main agent says. An invented id passes, and so does an old result told again with the id of the same agent.

Still up to the coding agent, or the person:

- files changed through shell commands are not stopped. In a step where no agent changes code they are noticed when it ends. In the Build step nobody can know who changed a file by the shell. The report also lists what changed after the last step that edits code;
- how well an agent works. Where the hooks see it, Toscanini knows that it ran and what it said, not whether it was right. Each agent is asked for evidence, but Toscanini does not check it: an approval without any still counts;
- the type of work, which the main agent chooses and is asked to tell the person, and with it the flow, when types have different ones;
- what the words of the person mean. An answer is accepted only after a message from the person, and the report keeps that message, but the main agent decides whether it was a yes;
- Codex does not say which subagent makes an edit, so there the step is checked and the agent is not;
- Codex ignores the agents and hooks of a project until the person trusts the project, and skips hooks until they are trusted with `/hooks`, again after they change;
- working without the flow. `toscanini task skip` takes the word of the main agent that the person asked for it, also where the hooks run. No report then says that the flow passed;
- the record itself. A shell command can change the files in `.toscanini/runtime`, or call a hook with invented data;
- hooks that stop in the middle of a conversation. Then no answer of the person is heard: start a new conversation and take the task there.

## Changes

Change flows in Studio. A change in a shared flow waits for you, also with only one project: press "Apply to projects" in the flow, or "Update this project" in the project. With flows for some types, each one waits for its own. A change made in the project itself does not need that. Then the next task brings it into the repository, and `toscanini update` does it at once. A task that is running keeps its steps and who joins them. Its agents always read the newest text of that flow. When the project changes to another flow meanwhile, the task ends with the texts it started with, from a copy in its own folder, and a new task has the new ones. An agent that the flow does not have anymore stays in the project until no open task needs it, and so does a skill that such a task reads: the next task or update after that removes them. When another developer changed the flow in the repository, the repository's version stays there and shows in Studio too; `toscanini update --from studio` or `--from project` chooses. The choice holds until the flow changes again in Studio. On a new computer, `toscanini init` keeps the flow that came with the repository and adds the project to Studio, or connects it to the one that came from your other computer (`--project NAME`). Files changed by hand are kept, the copies of skills too, unless you add `--force`. When you change one file of a skill copy, its whole folder stays as it is, also when no agent uses the skill anymore: it gets no new versions, and the agent that read it keeps reading it. Take the change back, or use `--force`, and the right version comes. The flow in `flow.json` is used with your edits, and `toscanini update` writes the file again with only the fields Toscanini knows. The same goes for the flows in `flows/types.json`.

A flow or a type that you write in `flows/types.json` can count for nothing: the main flow has no such type, the type is turned off in the project, an entry earlier in the file already has it, the entry has no type, or it says the same as the main flow. The same goes for a field that Toscanini does not know, such as a note. Then Toscanini says which one and why, when a task or a conversation starts, in `toscanini update`, `init` and `doctor`, and in Studio, in Projects, on the computer with the folder. It stops nothing, and what you choose in Studio goes on reaching the project. The next change to that file, with `toscanini update` or when a task brings a change from Studio, takes that part out. Whatever you wrote there and is not in the new file or in Studio goes in the same way, also when it counted until then, or would count with what you just chose in Studio, and also with `--force`: Toscanini names it, and keeps the whole file as it was in `.toscanini/runtime/types.json`. That copy stays on your computer, and the next one takes its place. `toscanini remove` leaves the file when something of yours is in it. What Toscanini wrote there itself is not named when the main flow loses a type.

When the whole file cannot be used, for example because a comma is missing or a merge conflict was left in it, no new task starts, because it could run the wrong flow. Toscanini says what is wrong, and the line when the file is not valid JSON, in the task, when a conversation starts, in `toscanini update`, `init` and `doctor`, and in Projects. It does not change such a file. Only when `flow.json` is not there either, `toscanini init --force` writes both again, and keeps a copy of `types.json` in the same place. A `flow.json` that cannot be used stops the same commands and stays as it is too, only Projects does not show it.

## Where a flow lives

Every flow lives in Studio, and a project uses one of them, or one main flow and others for some types of work. They are also in the repository, the main one in `.toscanini/flow.json` and the others in `.toscanini/flows/types.json`, so they travel with the code. When a repository brings a flow that Studio does not have, Studio shows it:

- In a folder Studio does not know, the first task or conversation there adds the project, with its flow, folders, types of work and tests. "Bring in", in Projects, and `toscanini init` do the same. Nothing changes in the repository. A flow equal to one you have is not added twice, and when that one was only for another project, it becomes one for all.
- In a project Studio knows, a flow that arrives with Git comes in as a flow only for that project, with the next task or while Studio is open. The project stays with the flow it had in Studio, because another branch or working copy can have another one. The task uses the repository's, and says so. The next version from the same folder takes its place, unless you edited it or use it. When the folder goes back to the one before, as with two branches, that one shows again.

All the flows of a project are compared and chosen together. When only the one for Bug fix is different, the choice is about all of them, and the list of what is replaced names each one with its types, such as "flow for Bug fix: Bug hunt".

To choose, press "Use it here" in Projects or run `toscanini update --from project`, and both sides use the repository's flow. Its folders, types of work and test commands take the place of the ones in Studio. Studio asks first, with a list of what would be replaced, and the command prints that list, so you can put back what you need. On the computer where you chose, they return when you put them back in Studio, or when the repository gets them again in the flow you chose in place of another. On an older branch or working copy, or when the repository gets them again in the same flow, Toscanini cannot tell which side is newer: it changes neither and asks you to choose. Changes you made in Studio only for that project do not come along, and Studio asks about them too. What the project ran there until then is never lost: when no flow in Studio says the same, it stays as another flow of the project. `toscanini update --from studio` writes the one from Studio in the repository. `toscanini init --flow NAME` writes another flow over the one in the repository, and says which folders and test commands go away with it.

An agent in `flow.json` can be someone of the team of another person. When your Studio does not have that teammate, the flow is still the same one: nobody is asked to choose, and the teammate stays in `flow.json`, also after you edit the flow in Studio, until someone of your team takes that agent or you give the flow another name. When two flows of the project have the same name, they stay only while their flow serves one of the same types. In Studio it is an ordinary agent, with the same skills, rules and instructions. When your Studio does have that teammate, the agent goes on as them, also after "Use it here" or `toscanini update --from project`, and what you change in Team reaches it. If the repository says something else of them, its text stays, the agent is an ordinary one, and the list of what is replaced names the teammate.

Toscanini adds nothing by itself in these cases:

- You took the project out of Studio. `toscanini init` or "Bring in" adds it again.
- The folder is another clone of a project you have. Its flow shows as another one of that project.
- Studio has a project with the same name from another computer. The task says to run `toscanini init`, which asks if they are the same.
- The computer is connected to an account that cannot be reached. The next task tries again.
- The flow is an earlier version of the one your Studio has for the project, as in an older commit, or one that you deleted.

In a repository with several projects, `toscanini init` connects the one of the folder where you run it, when that folder, or one above it, has its own `.toscanini/flow.json`. Otherwise it works at the top of the repository.

In the cloud, on a machine where nobody ran `toscanini login`, a task runs with the repository's flow and Toscanini asks for no login. The Studio of that machine goes away with it, so with [a key for the cloud](web.md#a-key-for-the-cloud) a task does not add the project there. The key sends the history and not the flow. The flow shows in yours when your computer has that version of the repository, after the merge and a `git pull`.

"Use in other projects", in Flows, opens a flow of one project for all. After that, what you change in it reaches each project with "Update this project".

## Validate my flow

"Validate my flow", above the flow in Studio, writes a request for your own coding agent. Copy it and paste it in a conversation in the project's folder. It carries the steps, who joins when and the skills, and asks the agent to read the instructions, the skills and the reports of the last tasks. The agent then says who joined for nothing, who is missing, which skills do not fit and what makes the flow slow, with at most five changes.

What you change in Studio reaches the project with the next task or `toscanini update`, and a change in a shared flow only after "Apply to projects". So the request asks the agent to run `toscanini update --dry-run` first, which writes nothing in the project. When the project does not have this flow yet, the agent says so and does not judge the old texts: run `toscanini update` and ask again. A change made on the web or on another computer counts after it reached Studio on this one.

In a flow that only some types of a project use, the request says which types, and where its files are.

Toscanini calls no AI for this, and nothing changes by itself: you change what you want in Studio. The request leaves out your instructions and commands, and the folder of the project on your computer.

## Finding a skill

Ask your coding agent for a skill for one of the agents, like "is there a skill for our Swift tests?". It runs `toscanini skills search`, compares what each skill of the community list does, its license and its scripts, and suggests one with a reason. Nothing is added until you do it in Studio: open the agent, press "Pick a skill" or "Add another skill", find it in Community and press "Use this skill". It reaches the project with the next task or `toscanini update`.

- `toscanini skills search [words]` uses the technologies of the project, or the ones named in the words. `--for swift,kotlin` chooses them and `--for all` hides nothing. The list is in English.
- `toscanini skills show <name>` also gets the text of the skill from GitHub, at the version of the list.
- `toscanini skills list` gives the whole list. It is also at https://toscanini.dev/skills.txt, for a coding agent on a computer without Toscanini.

These commands only read, and search and list need no connection. A project that already has Toscanini tells its coding agent about them after the next `toscanini update` or task.

## The earlier version

Projects with fixed agents keep working, with the same commands. `toscanini init --classic` installs them, and [this page](earlier-version.md) explains them. `toscanini init --replace` changes such a project to a flow; it does not have the execution contract or the completion gate of the earlier version.
